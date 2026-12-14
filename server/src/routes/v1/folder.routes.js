import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import {
  createFolderSchema,
  renameFolderSchema,
  folderIdSchema,
} from '../../validators/folder.validator.js';
import * as folderController from '../../controllers/folder.controller.js';

/** Chat folders of the signed-in user. Chats are filed with PATCH /conversations/:id. */
const router = Router();

router.use(requireAuth);

router.get('/', folderController.list);
router.post('/', validate(createFolderSchema), folderController.create);
router.patch('/:id', validate(renameFolderSchema), folderController.rename);
router.delete('/:id', validate(folderIdSchema), folderController.remove);

export default router;
