/**
 * Embeds documents that were uploaded while the embedding server was down.
 *
 * Such documents are stored and already found by keyword search; this adds the
 * vectors so semantic search finds them too. It happens by itself after the
 * next successful upload — run this to do it right away, for example after
 * bringing `atozas-llama-embed` back up.
 *
 * Usage (from the server/ directory):
 *
 *   npm run rag:backfill
 *
 * Safe to run at any time and more than once: it only touches documents that
 * have no vectors yet, and stops if the embedding server is not reachable.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

// Scripts run from server/ and from the repo root; point dotenv at server/.env
// explicitly rather than relying on the current working directory.
dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const { connectDatabase } = await import('../src/config/db.js');
const { closeRedis } = await import('../src/config/redis.js');
const { checkEmbeddingHealth } = await import('../src/services/rag/embeddings.js');
const { backfillEmbeddings } = await import('../src/services/rag/ingest.js');

let exitCode = 0;

try {
  await connectDatabase();

  const health = await checkEmbeddingHealth();
  if (!health.ok) {
    console.error(
      `Embedding server is not available (${health.reason || health.error || `status ${health.status}`}). ` +
        'Start it first:  sudo systemctl start atozas-llama-embed',
    );
    exitCode = 1;
  } else {
    let documents = 0;
    let chunks = 0;
    let remaining = Infinity;

    // Each pass handles a bounded batch; loop until nothing is left or a pass
    // makes no progress (the server went away again).
    while (remaining > 0) {
      const pass = await backfillEmbeddings({ maxDocuments: 50 });
      documents += pass.documents;
      chunks += pass.chunks;
      remaining = pass.remaining;
      if (!pass.documents) break;
    }

    console.log(`Embedded ${documents} document(s), ${chunks} chunk(s). Still waiting: ${remaining}.`);
    if (remaining > 0) exitCode = 1;
  }
} catch (err) {
  console.error(`Backfill failed: ${err.message}`);
  exitCode = 1;
} finally {
  await mongoose.disconnect().catch(() => {});
  await closeRedis().catch(() => {});
}

process.exit(exitCode);
