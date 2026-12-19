import { z } from 'zod';

const secret = z.string().min(32, 'doit contenir au moins 32 caractères');

/** An empty variable in .env counts as absent. */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

const commaList = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    CORS_ORIGINS: commaList,

    DATABASE_URL: z.url(),

    JWT_ACCESS_SECRET: secret,
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

    OTP_SECRET: secret,
    OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),

    /**
     * Who delivers the login codes, per channel. "console" writes them to the
     * logs (development only); "disabled" refuses the channel.
     */
    OTP_SMS: z.enum(['disabled', 'console', 'orange']).default('console'),
    OTP_WHATSAPP: z.enum(['disabled', 'console', 'meta']).default('console'),
    OTP_EMAIL: z.enum(['disabled', 'console', 'smtp']).default('console'),

    /** Ready-made "Authorization" value from the Orange console ("Basic …"). */
    ORANGE_SMS_AUTHORIZATION: optionalText,
    ORANGE_SMS_SENDER_ADDRESS: z
      .string()
      .regex(/^\+\d+$/)
      .default('+2210000'),
    ORANGE_SMS_SENDER_NAME: optionalText,

    WHATSAPP_PHONE_NUMBER_ID: optionalText,
    WHATSAPP_ACCESS_TOKEN: optionalText,
    WHATSAPP_TEMPLATE: z.string().default('verification_code'),
    WHATSAPP_LANGUAGE: z.string().default('fr'),
    WHATSAPP_API_VERSION: z.string().default('v27.0'),

    /** e.g. smtps://user:password@smtp.example.com:465 */
    SMTP_URL: optionalText,
    MAIL_FROM: optionalText,

    REDIS_URL: z.url().default('redis://localhost:6379'),

    S3_ENDPOINT: optionalText,
    /** Storage address as seen by the phone, when it differs. */
    S3_PUBLIC_ENDPOINT: optionalText,
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET: z.string().default('corrigeia-pages'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),

    /** "disabled": copies are stored and graded by hand. */
    AI_PROVIDER: z.enum(['disabled', 'anthropic']).default('disabled'),
    ANTHROPIC_API_KEY: optionalText,
    AI_EXTRACTION_MODEL: z.string().default('claude-sonnet-5-5'),
    AI_GRADING_MODEL: z.string().default('claude-haiku-5-5'),
    /** Second reading of uncertain copies. */
    AI_ESCALATION_MODEL: z.string().default('claude-sonnet-5-5'),
    AI_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(4),
  })
  .superRefine((env, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });

    for (const key of ['OTP_SMS', 'OTP_WHATSAPP', 'OTP_EMAIL'] as const) {
      if (env.NODE_ENV === 'production' && env[key] === 'console') {
        issue(
          key,
          "'console' écrit les codes dans les logs : interdit en production",
        );
      }
    }
    const required = (when: boolean, keys: (keyof typeof env)[]) => {
      if (!when) return;
      for (const key of keys) if (!env[key]) issue(key, 'valeur requise');
    };
    required(env.OTP_SMS === 'orange', ['ORANGE_SMS_AUTHORIZATION']);
    required(env.OTP_WHATSAPP === 'meta', [
      'WHATSAPP_PHONE_NUMBER_ID',
      'WHATSAPP_ACCESS_TOKEN',
    ]);
    required(env.OTP_EMAIL === 'smtp', ['SMTP_URL', 'MAIL_FROM']);
    required(env.AI_PROVIDER === 'anthropic' && env.NODE_ENV === 'production', [
      'ANTHROPIC_API_KEY',
    ]);
  });

export type Env = z.infer<typeof envSchema>;

/** Used by ConfigModule: fails fast at boot with a readable message. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(
      `Configuration invalide :\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}
