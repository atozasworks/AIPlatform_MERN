import { Folder } from '../models/Folder.js';
import { Conversation } from '../models/Conversation.js';
import { AppError } from '../utils/AppError.js';

/** A sidebar stays readable with a few dozen folders, not hundreds. */
export const MAX_FOLDERS_PER_USER = 50;

/**
 * Chat folders. Every query is scoped by `user`, so one user can never see,
 * change or file chats into another user's folder.
 */

function toItem(folder, count = 0) {
  return {
    id: String(folder._id),
    name: folder.name,
    count,
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
  };
}

/** Names are compared without regard to case or surrounding spaces. */
function nameKey(name) {
  return String(name || '').trim().toLowerCase();
}

async function assertNameFree(userId, name, exceptId = null) {
  const existing = await Folder.find({ user: userId }).select('name').lean();
  const taken = existing.some(
    (f) => nameKey(f.name) === nameKey(name) && String(f._id) !== String(exceptId),
  );
  if (taken) {
    throw AppError.conflict('You already have a folder with this name', {
      code: 'FOLDER_NAME_TAKEN',
    });
  }
  return existing.length;
}

export async function getOwnedFolder(userId, folderId) {
  const folder = await Folder.findOne({ _id: folderId, user: userId });
  if (!folder) throw AppError.notFound('Folder not found');
  return folder;
}

/**
 * The user's folders by name, each with the number of chats shown in it
 * (archived and deleted chats are not counted, as the sidebar does not list
 * them in the folder).
 */
export async function listFolders(userId) {
  const folders = await Folder.find({ user: userId }).lean();
  if (!folders.length) return [];

  const counts = await Conversation.aggregate([
    {
      $match: {
        user: folders[0].user,
        deletedAt: null,
        archived: { $ne: true },
        folder: { $in: folders.map((f) => String(f._id)) },
      },
    },
    { $group: { _id: '$folder', count: { $sum: 1 } } },
  ]);
  const countById = new Map(counts.map((c) => [String(c._id), c.count]));

  return folders
    .map((f) => toItem(f, countById.get(String(f._id)) || 0))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export async function createFolder(userId, name) {
  const total = await assertNameFree(userId, name);
  if (total >= MAX_FOLDERS_PER_USER) {
    throw AppError.badRequest(`You can have up to ${MAX_FOLDERS_PER_USER} folders.`, {
      code: 'FOLDER_LIMIT_REACHED',
    });
  }
  const folder = await Folder.create({ user: userId, name: String(name).trim() });
  return toItem(folder, 0);
}

export async function renameFolder(userId, folderId, name) {
  const folder = await getOwnedFolder(userId, folderId);
  await assertNameFree(userId, name, folder._id);
  folder.name = String(name).trim();
  await folder.save();
  const count = await Conversation.countDocuments({
    user: userId,
    deletedAt: null,
    archived: { $ne: true },
    folder: String(folder._id),
  });
  return toItem(folder, count);
}

/**
 * Deletes a folder. The chats in it are kept: they simply stop being in a
 * folder (archived ones too, so none is left pointing at a folder that is gone).
 */
export async function deleteFolder(userId, folderId) {
  const folder = await getOwnedFolder(userId, folderId);
  const { modifiedCount } = await Conversation.updateMany(
    { user: userId, folder: String(folder._id) },
    { folder: null },
  );
  await folder.deleteOne();
  return { id: String(folder._id), released: modifiedCount || 0 };
}

export default { listFolders, createFolder, renameFolder, deleteFolder, getOwnedFolder };
