import { z } from 'zod';

export const uuidParam = z.uuid({ error: 'identifiant invalide' });

/** Points are entered as multiples of 0.25 at most. */
export const pointsValue = z
  .number()
  .multipleOf(0.25, { error: 'les points vont par quart de point au plus fin' })
  .min(-100)
  .max(1000);

export const nonEmptyText = (max = 200) => z.string().trim().min(1).max(max);
