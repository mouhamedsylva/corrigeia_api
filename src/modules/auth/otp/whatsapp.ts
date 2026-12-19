import { type OtpTransport, post } from './otp-sender.js';

export interface WhatsappOptions {
  phoneNumberId: string;
  accessToken: string;
  /** Approved "authentication" template with a copy-code button. */
  template: string;
  language: string;
  apiVersion: string;
}

/** WhatsApp Cloud API (Meta). */
export function whatsappTransport(options: WhatsappOptions): OtpTransport {
  const url = `https://graph.facebook.com/${options.apiVersion}/${options.phoneNumberId}/messages`;
  return async (destination, code) => {
    const parameters = [{ type: 'text', text: code }];
    await post(
      url,
      {
        Authorization: `Bearer ${options.accessToken}`,
        'Content-Type': 'application/json',
      },
      JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: destination.replace('+', ''),
        type: 'template',
        template: {
          name: options.template,
          language: { code: options.language },
          components: [
            { type: 'body', parameters },
            { type: 'button', sub_type: 'url', index: '0', parameters },
          ],
        },
      }),
    );
  };
}
