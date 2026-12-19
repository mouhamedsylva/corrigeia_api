import { z } from 'zod';

const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s.-]/g, ''))
  .pipe(
    z.string().regex(/^\+[1-9]\d{7,14}$/, {
      error: 'numéro au format international attendu, ex. +221771234567',
    }),
  );

export const requestOtpSchema = z.discriminatedUnion('channel', [
  z.object({ channel: z.literal('sms'), destination: phone }),
  z.object({ channel: z.literal('whatsapp'), destination: phone }),
  z.object({
    channel: z.literal('email'),
    destination: z
      .email({ error: 'adresse e-mail invalide' })
      .trim()
      .toLowerCase(),
  }),
]);
export type RequestOtpDto = z.infer<typeof requestOtpSchema>;

export const verifyOtpSchema = z.object({
  challengeId: z.uuid(),
  code: z.string().regex(/^\d{6}$/, { error: 'le code contient 6 chiffres' }),
});
export type VerifyOtpDto = z.infer<typeof verifyOtpSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(20).max(200),
});
export type RefreshDto = z.infer<typeof refreshSchema>;

export const tokenPairSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z
    .number()
    .describe('Durée de validité du jeton d’accès, en secondes'),
});
