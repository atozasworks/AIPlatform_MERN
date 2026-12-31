import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

const folderName = z
  .string()
  .trim()
  .min(1, 'Folder name is required')
  .max(60, 'Folder name is too long')
  .refine(
    (value) => !/[\u0000-\u001f\u007f<>]/.test(value),
    'Folder name contains characters that are not allowed',
  );

export const createFolderSchema = {
  body: z.object({ name: folderName }).strict(),
};

export const renameFolderSchema = {
  params: z.object({ id: objectId }),
  body: z.object({ name: folderName }).strict(),
};

export const folderIdSchema = {
  params: z.object({ id: objectId }),
};
