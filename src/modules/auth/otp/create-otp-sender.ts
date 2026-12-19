import type { AppConfig } from '../../../config/app-config.service.js';
import { emailTransport } from './email.js';
import { orangeSmsTransport } from './orange-sms.js';
import {
  ChannelOtpSender,
  consoleTransport,
  type OtpSender,
} from './otp-sender.js';
import { whatsappTransport } from './whatsapp.js';

/** Builds the sender from the environment. Missing credentials were refused at startup. */
export function createOtpSender(config: AppConfig): OtpSender {
  const ttlSeconds = config.get('OTP_TTL_SECONDS');
  const sms = {
    disabled: () => undefined,
    console: () => consoleTransport('sms'),
    orange: () =>
      orangeSmsTransport({
        authorization: config.get('ORANGE_SMS_AUTHORIZATION')!,
        senderAddress: config.get('ORANGE_SMS_SENDER_ADDRESS'),
        senderName: config.get('ORANGE_SMS_SENDER_NAME'),
        ttlSeconds,
      }),
  };
  const whatsapp = {
    disabled: () => undefined,
    console: () => consoleTransport('whatsapp'),
    meta: () =>
      whatsappTransport({
        phoneNumberId: config.get('WHATSAPP_PHONE_NUMBER_ID')!,
        accessToken: config.get('WHATSAPP_ACCESS_TOKEN')!,
        template: config.get('WHATSAPP_TEMPLATE'),
        language: config.get('WHATSAPP_LANGUAGE'),
        apiVersion: config.get('WHATSAPP_API_VERSION'),
      }),
  };
  const email = {
    disabled: () => undefined,
    console: () => consoleTransport('email'),
    smtp: () =>
      emailTransport({
        smtpUrl: config.get('SMTP_URL')!,
        from: config.get('MAIL_FROM')!,
        ttlSeconds,
      }),
  };
  return new ChannelOtpSender({
    sms: sms[config.get('OTP_SMS')](),
    whatsapp: whatsapp[config.get('OTP_WHATSAPP')](),
    email: email[config.get('OTP_EMAIL')](),
  });
}
