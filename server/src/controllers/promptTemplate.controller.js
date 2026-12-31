import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import {
  listTemplates,
  createTemplate,
  updateTemplate,
  deleteTemplate,
} from '../services/promptTemplate.service.js';

/** GET /prompt-templates — the caller's own saved templates. */
export const list = asyncHandler(async (req, res) =>
  sendSuccess(res, { templates: await listTemplates(req.user._id) }),
);

/** POST /prompt-templates */
export const create = asyncHandler(async (req, res) =>
  sendSuccess(res, { template: await createTemplate(req.user._id, req.body) }, { status: 201 }),
);

/** PATCH /prompt-templates/:id — new name, new text, or both. */
export const update = asyncHandler(async (req, res) =>
  sendSuccess(res, { template: await updateTemplate(req.user._id, req.params.id, req.body) }),
);

/** DELETE /prompt-templates/:id */
export const remove = asyncHandler(async (req, res) =>
  sendSuccess(res, await deleteTemplate(req.user._id, req.params.id)),
);

export default { list, create, update, remove };
