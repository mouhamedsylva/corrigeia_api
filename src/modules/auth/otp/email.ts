import { createTransport } from 'nodemailer';
import { otpMessage, type OtpTransport } from './otp-sender.js';

export interface EmailOptions {
  smtpUrl: string;
  from: string;
  ttlSeconds: number;
}

export function emailTransport(options: EmailOptions): OtpTransport {
  const mailer = createTransport(options.smtpUrl);
  return async (destination, code) => {
    await mailer.sendMail({
      from: options.from,
      to: destination,
      subject: `Votre code CorrigeIA : ${code}`,
      text: otpMessage(code, options.ttlSeconds),
    });
  };
}
