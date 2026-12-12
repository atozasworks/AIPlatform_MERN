/**
 * Helpers for the "My documents" library and for file uploads in general.
 *
 * A library document is the text the server extracted from an uploaded file
 * (or read from an image by OCR). The original file is not kept, so sizes
 * here are the size of that text, not of the file that was uploaded.
 */

/**
 * Broad picker list. Final acceptance is decided server-side after text
 * extraction (PDF / DOCX / Excel / text) or OCR (images). Images are listed so
 * the picker opens freely in the Pictures/Screenshots folders; the API returns
 * a clear error for formats it cannot read.
 */
export const ACCEPTED_UPLOAD_TYPES =
  '.pdf,.docx,.doc,.xlsx,.xls,.xlsm,.ods,.txt,.md,.markdown,.csv,.tsv,.json,.html,.htm,.log,.xml,.yaml,.yml,.rtf,.js,.ts,.jsx,.tsx,.py,.java,.c,.cpp,.h,.css,.sql,.ini,.conf,.env,.sh,.bat,.ps1,.go,.rs,.php,.rb,.swift,.kt,.tex,.png,.jpg,.jpeg,.webp,.bmp,.svg';

/** Matches the server's RAG_MAX_UPLOAD_BYTES default. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

const KIND_BY_EXTENSION = {
  pdf: 'PDF',
  docx: 'Word',
  doc: 'Word',
  rtf: 'Word',
  xlsx: 'Spreadsheet',
  xls: 'Spreadsheet',
  xlsm: 'Spreadsheet',
  ods: 'Spreadsheet',
  csv: 'Spreadsheet',
  tsv: 'Spreadsheet',
  png: 'Image',
  jpg: 'Image',
  jpeg: 'Image',
  webp: 'Image',
  bmp: 'Image',
  svg: 'Image',
  txt: 'Text',
  md: 'Text',
  markdown: 'Text',
  log: 'Text',
  tex: 'Text',
  html: 'Web page',
  htm: 'Web page',
  json: 'Data',
  xml: 'Data',
  yaml: 'Data',
  yml: 'Data',
};

/** Lower-case extension of a file name, or '' when it has none. */
export function extensionOf(name = '') {
  const value = String(name || '').trim();
  const dot = value.lastIndexOf('.');
  if (dot <= 0 || dot === value.length - 1) return '';
  const ext = value.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : '';
}

/** A short, plain label for what a document is, taken from its name. */
export function documentKind(title = '') {
  const ext = extensionOf(title);
  if (!ext) return 'Document';
  return KIND_BY_EXTENSION[ext] || ext.toUpperCase();
}

/** 1536 → "1.5 KB". Sizes below 1 KB are shown in bytes. */
export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${trimZero((value / 1024).toFixed(1))} KB`;
  return `${trimZero((value / (1024 * 1024)).toFixed(1))} MB`;
}

function trimZero(text) {
  return text.endsWith('.0') ? text.slice(0, -2) : text;
}

/**
 * What to show for a document's state.
 *
 * `tone` drives the colour: 'ok' (usable), 'busy' (still being prepared) or
 * 'failed'. A document that is stored but has no vectors yet is fully usable
 * by keyword, so it is 'ok' with a note rather than a warning.
 */
export function documentStatus(doc) {
  const status = doc?.status;
  if (status === 'failed') {
    return {
      tone: 'failed',
      label: 'Failed',
      hint: doc?.error || 'This file could not be prepared. Delete it and upload it again.',
    };
  }
  if (status === 'pending' || status === 'indexing') {
    return { tone: 'busy', label: 'Preparing', hint: 'This file is still being prepared.' };
  }
  if (doc?.embedded === false) {
    return {
      tone: 'ok',
      label: 'Ready',
      hint: 'Found by matching words for now. Search by meaning is added automatically later.',
    };
  }
  return { tone: 'ok', label: 'Ready', hint: 'Answers can use this file.' };
}

/** Case-insensitive match on the document name. An empty query keeps all. */
export function filterDocuments(documents, query) {
  const list = Array.isArray(documents) ? documents : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((d) => String(d?.title || '').toLowerCase().includes(q));
}

/**
 * Share of the document allowance in use.
 * @returns {{ used: number, limit: number, percent: number, full: boolean, nearlyFull: boolean }}
 */
export function describeUsage(usage) {
  const used = Math.max(0, Number(usage?.used) || 0);
  const limit = Math.max(0, Number(usage?.limit) || 0);
  if (!limit) return { used, limit: 0, percent: 0, full: false, nearlyFull: false };
  const percent = Math.min(100, Math.round((used / limit) * 100));
  return { used, limit, percent, full: used >= limit, nearlyFull: used >= limit * 0.9 };
}

/** "12 Dec 2026"-style date; '' for a missing or invalid value. */
export function formatDocumentDate(value, locale) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Checks a file before it is sent, so an obviously too-large file fails at
 * once instead of after an upload.
 * @returns {string|null} a message for the user, or null when the file may be sent
 */
export function uploadProblem(file) {
  if (!file) return 'Choose a file to upload.';
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > MAX_UPLOAD_BYTES) {
    return `"${file.name}" exceeds the ${formatBytes(MAX_UPLOAD_BYTES)} upload limit.`;
  }
  return null;
}
