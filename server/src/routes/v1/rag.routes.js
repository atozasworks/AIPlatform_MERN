import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ingestLimiter } from '../../middleware/rateLimit.js';
import { uploadSingleDocument } from '../../middleware/upload.js';
import {
  createDocumentSchema,
  documentIdSchema,
  listDocumentsSchema,
  searchSchema,
} from '../../validators/rag.validator.js';
import * as ragController from '../../controllers/rag.controller.js';
import { extensionOf } from '../../services/rag/extractText.js';
import { planGate } from '../../billing/plans.js';

const router = Router();

router.use(requireAuth);

// ATOZAS plan: a picture (read with OCR) counts as one "image_reading" use,
// any other file as one "file_uploads" use. Same split as extractText.js.
const OCR_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp']);
const OCR_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/bmp']);

function isPicture(file) {
  if (!file) return false;
  const ext = extensionOf(file.originalname);
  const mime = String(file.mimetype || '').toLowerCase();
  if (ext === 'pdf' || mime === 'application/pdf' || ext === 'svg' || mime === 'image/svg+xml') {
    return false;
  }
  return OCR_MIME_TYPES.has(mime) || OCR_EXTENSIONS.has(ext);
}

router.get('/documents', validate(listDocumentsSchema), ragController.list);
router.post(
  '/documents',
  ingestLimiter,
  validate(createDocumentSchema),
  // Administrators import the shared ATOZAS documents here; that is not personal use.
  planGate('file_uploads', { when: (req) => !req.user.roles?.includes('admin') }),
  ragController.create,
);
// Multipart upload: PDF / DOCX / Excel / text → extract → same ingest path.
router.post(
  '/documents/upload',
  ingestLimiter,
  uploadSingleDocument,
  planGate('file_uploads', { when: (req) => Boolean(req.file) && !isPicture(req.file) }),
  planGate('image_reading', { when: (req) => isPicture(req.file) }),
  ragController.upload,
);
router.delete('/documents/:id', validate(documentIdSchema), ragController.remove);

// Retrieval preview: shows exactly what the model would be given.
router.post('/search', validate(searchSchema), ragController.search);

export default router;
