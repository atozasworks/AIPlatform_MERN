import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import {
  createTemplateSchema,
  updateTemplateSchema,
  templateIdSchema,
} from '../../validators/promptTemplate.validator.js';
import * as promptTemplateController from '../../controllers/promptTemplate.controller.js';

/** Saved prompt templates of the signed-in user. */
const router = Router();

router.use(requireAuth);

router.get('/', promptTemplateController.list);
router.post('/', validate(createTemplateSchema), promptTemplateController.create);
router.patch('/:id', validate(updateTemplateSchema), promptTemplateController.update);
router.delete('/:id', validate(templateIdSchema), promptTemplateController.remove);

export default router;
