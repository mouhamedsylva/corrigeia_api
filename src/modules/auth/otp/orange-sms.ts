import { z } from 'zod';
import { unprocessable } from '../../../common/http/errors.js';
import {
  HttpStatusError,
  otpMessage,
  type OtpTransport,
  post,
} from './otp-sender.js';

const BASE_URL = 'https://api.orange.com';
/** The token is renewed a little before it expires. */
const MARGIN_MS = 60_000;
/** Senegalese mobile numbers. Anything else would be refused, or billed at a premium by fraudsters. */
const SENEGAL_MOBILE = /^\+2217\d{8}$/;

const tokenSchema = z.object({
  access_token: z.string(),
  expires_in: z.coerce.number(),
});

export interface OrangeSmsOptions {
  /** "Basic …", as given by the Orange developer console. */
  authorization: string;
  senderAddress: string;
  senderName: string | undefined;
  ttlSeconds: number;
}

/** Orange SMS API (Senegal). */
export function orangeSmsTransport(options: OrangeSmsOptions): OtpTransport {
  const sender = `tel:${options.senderAddress}`;
  const url = `${BASE_URL}/smsmessaging/v1/outbound/${encodeURIComponent(sender)}/requests`;
  let token: { value: string; expiresAt: number } | null = null;

  const getToken = async (): Promise<string> => {
    if (token && token.expiresAt > Date.now()) return token.value;
    const answer = tokenSchema.parse(
      await post(
        `${BASE_URL}/oauth/v3/token`,
        {
          Authorization: options.authorization,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        'grant_type=client_credentials',
      ),
    );
    token = {
      value: answer.access_token,
      expiresAt: Date.now() + answer.expires_in * 1000 - MARGIN_MS,
    };
    return token.value;
  };

  const send = async (destination: string, message: string) =>
    post(
      url,
      {
        Authorization: `Bearer ${await getToken()}`,
        'Content-Type': 'application/json',
      },
      JSON.stringify({
        outboundSMSMessageRequest: {
          address: `tel:${destination}`,
          senderAddress: sender,
          ...(options.senderName ? { senderName: options.senderName } : {}),
          outboundSMSTextMessage: { message },
        },
      }),
    );

  return async (destination, code) => {
    if (!SENEGAL_MOBILE.test(destination)) {
      throw unprocessable(
        'otp_destination_unsupported',
        'Les SMS sont réservés aux numéros mobiles du Sénégal. Choisissez WhatsApp ou l’e-mail.',
      );
    }
    const message = otpMessage(code, options.ttlSeconds);
    try {
      await send(destination, message);
    } catch (error) {
      if (!(error instanceof HttpStatusError && error.status === 401)) {
        throw error;
      }
      // The token was revoked before its end: ask for a new one, once.
      token = null;
      await send(destination, message);
    }
  };
}
