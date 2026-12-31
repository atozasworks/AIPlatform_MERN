import { z } from 'zod';

export const aiUsageSchema = {
  query: z.object({
    days: z.enum(['7', '30', '90']).default('7').transform(Number),
    /** The viewer's minutes ahead of UTC, so a "day" is the viewer's day. */
    offset: z.coerce.number().int().min(-840).max(840).default(0),
  }),
};
