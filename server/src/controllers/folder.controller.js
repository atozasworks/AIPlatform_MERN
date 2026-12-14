import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import {
  listFolders,
  createFolder,
  renameFolder,
  deleteFolder,
} from '../services/folder.service.js';

/** GET /folders — the caller's chat folders, with how many chats each holds. */
export const list = asyncHandler(async (req, res) =>
  sendSuccess(res, { folders: await listFolders(req.user._id) }),
);

/** POST /folders */
export const create = asyncHandler(async (req, res) =>
  sendSuccess(res, { folder: await createFolder(req.user._id, req.body.name) }, { status: 201 }),
);

/** PATCH /folders/:id — rename. */
export const rename = asyncHandler(async (req, res) =>
  sendSuccess(res, { folder: await renameFolder(req.user._id, req.params.id, req.body.name) }),
);

/** DELETE /folders/:id — the chats inside are kept and leave the folder. */
export const remove = asyncHandler(async (req, res) =>
  sendSuccess(res, await deleteFolder(req.user._id, req.params.id)),
);

export default { list, create, rename, remove };
