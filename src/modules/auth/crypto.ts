import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

/** 6-digit code, uniformly drawn. */
export const generateOtpCode = (): string =>
  randomInt(0, 1_000_000).toString().padStart(6, '0');

/** HMAC with a server secret: a leaked table does not reveal the codes. */
export const hashOtp = (
  secret: string,
  challengeId: string,
  code: string,
): string =>
  createHmac('sha256', secret)
    .update(`${challengeId}:${code}`)
    .digest('base64url');

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Opaque refresh token (256 bits) and its stored SHA-256 digest. */
export const generateRefreshToken = (): string =>
  randomBytes(32).toString('base64url');

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('base64url');
