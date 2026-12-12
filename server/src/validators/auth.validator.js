import { z } from 'zod';
import { PROFILE_IDS } from '../services/ai/prompts.js';

const email = z.string().trim().toLowerCase().email('A valid email is required');

export const otpRequestSchema = {
  body: z.object({
    email,
  }),
};

export const otpVerifySchema = {
  body: z.object({
    email,
    code: z
      .string()
      .trim()
      .regex(/^\d{4,8}$/, 'Enter the numeric code from your email'),
  }),
};

export const googleSchema = {
  body: z.object({
    credential: z.string().min(1, 'Missing Google credential'),
  }),
};

/**
 * PATCH /auth/me: the parts of the account its owner may change. Email, roles
 * and everything else are deliberately absent, and unknown keys are rejected
 * so a typo is an error instead of a silent no-op.
 */
export const updateMeSchema = {
  body: z
    .object({
      name: z
        .string()
        .trim()
        .min(1, 'Name is required')
        .max(120, 'Name must be 120 characters or fewer')
        // A name is shown in the sidebar and the greeting: one line of text.
        .refine((value) => !/[\u0000-\u001f\u007f<>]/.test(value), 'Name contains characters that are not allowed')
        .optional(),
      // '' clears the choice and goes back to the site default.
      defaultProfile: z
        .string()
        .trim()
        .refine((value) => value === '' || PROFILE_IDS.includes(value), 'Unknown answer mode')
        .optional(),
    })
    .strict()
    .refine((body) => body.name !== undefined || body.defaultProfile !== undefined, {
      message: 'Nothing to update',
    }),
};
