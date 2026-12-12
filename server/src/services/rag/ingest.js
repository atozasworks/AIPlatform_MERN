import crypto from 'node:crypto';
import { Document } from '../../models/Document.js';
import { DocumentChunk } from '../../models/DocumentChunk.js';
import { AppError } from '../../utils/AppError.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { chunkText } from './chunker.js';
import { embedPassagesIfAvailable } from './embeddings.js';
import { bumpCorpusVersion } from './vectorStore.js';

/**
 * Document ingestion: hash → chunk → embed → persist → invalidate cache.
 *
 * Embedding is best-effort. If the embedding server is down the document is
 * still stored and searchable by keyword, and gets its vectors later (see
 * `backfillEmbeddings`). An upload only fails when the text cannot be stored.
 *
 * Ingestion runs inline on the API process rather than through the LLM queue.
 * That queue exists to protect llama-server's chat slots; embedding runs on a
 * separate llama-server instance, so routing imports through the same queue
 * would make document uploads wait behind user conversations for no benefit.
 */

export function hashContent(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Only administrators may publish content every user can retrieve. */
function assertVisibilityAllowed(visibility, user) {
  const isAdmin = user.roles?.includes('admin');
  if ((visibility === 'public' || visibility === 'organization') && !isAdmin) {
    throw AppError.forbidden('Only administrators can publish shared documents');
  }
}

/**
 * Indexes a document and makes it retrievable.
 *
 * @param {object} params
 * @param {object} params.user       Authenticated user document
 * @param {string} params.title
 * @param {string} params.content    Plain text or Markdown
 * @param {string} [params.sourceUri]
 * @param {string} [params.sourceType]
 * @param {string} [params.visibility]
 * @param {boolean} [params.verified]
 */
export async function ingestDocument({
  user,
  title,
  content,
  sourceUri = '',
  sourceType = 'user-upload',
  visibility = 'private',
  verified = false,
}) {
  assertVisibilityAllowed(visibility, user);

  const text = String(content || '').trim();
  if (!text) throw AppError.badRequest('Document content is empty');

  const byteSize = Buffer.byteLength(text, 'utf8');
  if (byteSize > env.rag.maxUploadBytes) {
    throw AppError.badRequest(
      `Document exceeds the ${Math.round(env.rag.maxUploadBytes / 1024)} KB limit`,
      { code: 'DOCUMENT_TOO_LARGE' },
    );
  }

  const contentHash = hashContent(text);
  const existing = await Document.findOne({
    owner: user._id,
    contentHash,
    deletedAt: null,
  });
  // A document whose indexing failed is not "already indexed": it has no
  // chunks. It is indexed again below, in the same row, instead of being
  // handed back as if it were usable.
  if (existing && existing.status !== 'failed') {
    return {
      document: existing,
      chunks: existing.chunkCount,
      reused: true,
      embedded: Boolean(existing.embeddingModel),
    };
  }

  // Failed attempts hold nothing retrievable, so they do not use up the quota.
  const owned = await Document.countDocuments({
    owner: user._id,
    deletedAt: null,
    status: { $ne: 'failed' },
  });
  if (owned >= env.rag.maxDocumentsPerUser) {
    throw AppError.badRequest(
      `You have reached the limit of ${env.rag.maxDocumentsPerUser} indexed documents.`,
      { code: 'DOCUMENT_LIMIT_REACHED' },
    );
  }

  const chunks = chunkText(text);
  if (!chunks.length) throw AppError.badRequest('Document produced no indexable content');

  let doc = existing;
  if (doc) {
    doc.title = String(title || doc.title || 'Untitled document').slice(0, 300);
    doc.status = 'indexing';
    doc.error = null;
    doc.chunkCount = 0;
    await doc.save();
  } else {
    doc = await Document.create({
      owner: user._id,
      organization: user.organization || null,
      title: String(title || 'Untitled document').slice(0, 300),
      sourceUri,
      sourceType,
      visibility,
      contentHash,
      byteSize,
      status: 'indexing',
      verified: Boolean(verified) && user.roles?.includes('admin'),
    });
  }

  try {
    // null = the embedding server cannot be used right now. The document is
    // then stored without vectors: keyword search finds it at once, and
    // `backfillEmbeddings` adds the vectors when the server is back.
    const vectors = await embedPassagesIfAvailable(chunks.map((c) => c.text));
    const embeddingModel = vectors ? env.ai.embeddings.model : '';

    await DocumentChunk.insertMany(
      chunks.map((chunk, i) => ({
        document: doc._id,
        owner: doc.owner,
        organization: doc.organization,
        visibility: doc.visibility,
        chunkIndex: chunk.index,
        text: chunk.text,
        heading: chunk.heading,
        tokenCount: chunk.tokenCount,
        ...(vectors ? { embedding: vectors[i] } : {}),
        embeddingModel,
        documentTitle: doc.title,
        sourceUri: doc.sourceUri,
        sourceType: doc.sourceType,
      })),
      { ordered: false },
    );

    doc.chunkCount = chunks.length;
    // An empty model name is the marker for "stored, not embedded yet".
    doc.embeddingModel = embeddingModel;
    doc.status = 'ready';
    await doc.save();

    await bumpCorpusVersion();
    logger.info(
      { documentId: String(doc._id), chunks: chunks.length, embedded: Boolean(vectors) },
      'Document indexed',
    );

    // The server just answered, so catch up on anything stored during an outage.
    if (vectors) {
      backfillEmbeddings().catch((err) =>
        logger.warn({ err: err.message }, 'Embedding backfill failed'),
      );
    }

    return { document: doc, chunks: chunks.length, reused: false, embedded: Boolean(vectors) };
  } catch (err) {
    // Leave no half-indexed document behind: a partial corpus produces
    // citations that point at content the answer never actually saw.
    await DocumentChunk.deleteMany({ document: doc._id }).catch(() => {});
    doc.status = 'failed';
    doc.error = err.message?.slice(0, 500) || 'Indexing failed';
    await doc.save().catch(() => {});
    throw err;
  }
}

let backfillRunning = false;

/**
 * Embeds documents that were stored without vectors during an embedding outage.
 *
 * Runs after any ingest that reached the embedding server, and from
 * `npm run rag:backfill`. One run at a time per process, a bounded number of
 * documents per run, and it stops at the first sign the server is gone again —
 * so it can never pile up work behind user chats.
 *
 * @returns {Promise<{ documents: number, chunks: number, remaining: number }>}
 */
export async function backfillEmbeddings({ maxDocuments = 20 } = {}) {
  const pendingFilter = { deletedAt: null, status: 'ready', embeddingModel: '' };
  if (backfillRunning || !env.ai.embeddings.enabled) {
    return { documents: 0, chunks: 0, remaining: await Document.countDocuments(pendingFilter) };
  }

  backfillRunning = true;
  let documents = 0;
  let chunkTotal = 0;

  try {
    const pending = await Document.find(pendingFilter).sort({ createdAt: 1 }).limit(maxDocuments);

    for (const doc of pending) {
      const chunks = await DocumentChunk.find({ document: doc._id, deletedAt: null })
        .select('_id text')
        .sort({ chunkIndex: 1 })
        .lean();

      if (chunks.length) {
        const vectors = await embedPassagesIfAvailable(chunks.map((c) => c.text));
        if (!vectors) break; // Down again; the next run picks up from here.

        await DocumentChunk.bulkWrite(
          chunks.map((chunk, i) => ({
            updateOne: {
              filter: { _id: chunk._id },
              update: { $set: { embedding: vectors[i], embeddingModel: env.ai.embeddings.model } },
            },
          })),
          { ordered: false },
        );
        chunkTotal += chunks.length;
      }

      // Not doc.save(): the document may have been deleted while it was being embedded.
      await Document.updateOne({ _id: doc._id }, { $set: { embeddingModel: env.ai.embeddings.model } });
      documents += 1;
    }

    if (documents) {
      await bumpCorpusVersion();
      logger.info({ documents, chunks: chunkTotal }, 'Embedded documents stored during an outage');
    }

    return { documents, chunks: chunkTotal, remaining: await Document.countDocuments(pendingFilter) };
  } finally {
    backfillRunning = false;
  }
}

/** Soft-deletes a document and its chunks, then refreshes the vector cache. */
export async function removeDocument(user, documentId) {
  const doc = await Document.findOne({ _id: documentId, deletedAt: null });
  if (!doc) throw AppError.notFound('Document not found');

  const isOwner = String(doc.owner) === String(user._id);
  const isAdmin = user.roles?.includes('admin');
  if (!isOwner && !isAdmin) throw AppError.forbidden('You cannot delete this document');

  const now = new Date();
  doc.deletedAt = now;
  await doc.save();
  await DocumentChunk.updateMany({ document: doc._id, deletedAt: null }, { deletedAt: now });
  await bumpCorpusVersion();

  return { id: String(doc._id) };
}

/**
 * Renames a document. The title is copied onto every chunk (it is shown in
 * citations and is part of the keyword index), so the chunks are updated too.
 */
export async function renameDocument(user, documentId, title) {
  const doc = await Document.findOne({ _id: documentId, deletedAt: null });
  if (!doc) throw AppError.notFound('Document not found');

  const isOwner = String(doc.owner) === String(user._id);
  const isAdmin = user.roles?.includes('admin');
  if (!isOwner && !isAdmin) throw AppError.forbidden('You cannot rename this document');

  const nextTitle = String(title || '').trim().slice(0, 300);
  if (!nextTitle) throw AppError.badRequest('Document name is required');

  if (nextTitle !== doc.title) {
    doc.title = nextTitle;
    await doc.save();
    await DocumentChunk.updateMany({ document: doc._id }, { documentTitle: nextTitle });
    await bumpCorpusVersion();
  }

  return toListItem(doc, user);
}

/** How much of the per-user document allowance is in use. */
export async function getDocumentUsage(user) {
  // Same filter as the quota check in `ingestDocument`, so the number shown to
  // the user is the number the limit is enforced against.
  const used = await Document.countDocuments({
    owner: user._id,
    deletedAt: null,
    status: { $ne: 'failed' },
  });
  return { used, limit: env.rag.maxDocumentsPerUser };
}

function toListItem(d, user) {
  const owned = String(d.owner) === String(user._id);
  return {
    id: String(d._id),
    title: d.title,
    sourceType: d.sourceType,
    sourceUri: d.sourceUri,
    visibility: d.visibility,
    verified: d.verified,
    status: d.status,
    // Why indexing failed is only the owner's business.
    error: owned && d.status === 'failed' ? d.error || null : null,
    chunkCount: d.chunkCount,
    byteSize: d.byteSize,
    // false = stored and found by keyword, vectors still to be added.
    embedded: Boolean(d.embeddingModel),
    owned,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

/**
 * Documents the caller may see: their own, plus shared content.
 * `mine: true` narrows it to the caller's own documents (the library page).
 */
export async function listDocuments(user, { limit = 50, mine = false } = {}) {
  const clauses = [{ owner: user._id }];
  if (!mine) {
    clauses.push({ visibility: 'public' });
    if (user.organization) {
      clauses.push({ visibility: 'organization', organization: user.organization });
    }
  }

  const docs = await Document.find({ deletedAt: null, $or: clauses })
    .sort({ createdAt: -1 })
    .limit(Math.min(limit, 200))
    .lean();

  return docs.map((d) => toListItem(d, user));
}

export default {
  ingestDocument,
  removeDocument,
  renameDocument,
  listDocuments,
  getDocumentUsage,
  hashContent,
};
