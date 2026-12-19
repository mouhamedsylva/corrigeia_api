import { Logger } from '@nestjs/common';
import { unprocessable } from '../../../common/http/errors.js';

export type OtpChannel = 'sms' | 'whatsapp' | 'email';

/** Delivers the login codes, whatever the channel. */
export abstract class OtpSender {
  abstract send(
    channel: OtpChannel,
    destination: string,
    code: string,
  ): Promise<void>;
}

/** Delivers a code on one channel. */
export type OtpTransport = (destination: string, code: string) => Promise<void>;

/** Hands each code to the provider configured for its channel. */
export class ChannelOtpSender extends OtpSender {
  constructor(
    private readonly transports: Partial<Record<OtpChannel, OtpTransport>>,
  ) {
    super();
  }

  async send(
    channel: OtpChannel,
    destination: string,
    code: string,
  ): Promise<void> {
    const transport = this.transports[channel];
    if (!transport) {
      throw unprocessable(
        'otp_channel_disabled',
        'Ce mode d’envoi n’est pas disponible. Choisissez-en un autre.',
      );
    }
    await transport(destination, code);
  }
}

/** Development only: writes the code to the logs. Refused in production by config validation. */
export function consoleTransport(channel: OtpChannel): OtpTransport {
  const logger = new Logger('OTP');
  return (destination, code) => {
    logger.warn(`[${channel}] code ${code} pour ${destination}`);
    return Promise.resolve();
  };
}

export const otpMessage = (code: string, ttlSeconds: number): string =>
  `CorrigeIA : votre code est ${code}. Il expire dans ${Math.round(ttlSeconds / 60)} min. Ne le partagez pas.`;

const TIMEOUT_MS = 10_000;

/** POST that fails on any non-2xx answer. The error never contains the request, hence never the code. */
export async function post(
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new HttpStatusError(new URL(url).host, response.status, text);
  }
  return text ? JSON.parse(text) : null;
}

export class HttpStatusError extends Error {
  constructor(
    host: string,
    readonly status: number,
    body: string,
  ) {
    super(`${host} answered ${status}: ${body.slice(0, 300)}`);
  }
}
