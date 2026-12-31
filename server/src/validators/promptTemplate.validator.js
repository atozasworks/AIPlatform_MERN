import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

const title = z
  .string()
  .trim()
  .min(1, 'Template name is required')
  .max(80, 'Template name is too long')
  .refine(
    (value) => !/[\u0000-\u001f\u007f]/.test(value),
    'Template name contains characters that are not allowed',
  );

// Line breaks and tabs are part of a prompt; other control characters are not.
const content = z
  .string()
  .trim()
  .min(1, 'Template text is required')
  .max(4000, 'Template text is too long')
  .refine(
    (value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),
    'Template text contains characters that are not allowed',
  );

export const createTemplateSchema = {
  body: z.object({ title, content }).strict(),
};

export const updateTemplateSchema = {
  params: z.object({ id: objectId }),
  body: z
    .object({ title: title.optional(), content: content.optional() })
    .strict()
    .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' }),
};

export const templateIdSchema = {
  params: z.object({ id: objectId }),
};
