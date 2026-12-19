import { orangeSmsTransport } from './orange-sms.js';
import { ChannelOtpSender } from './otp-sender.js';
import { whatsappTransport } from './whatsapp.js';

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const token = (value: string) =>
  json({ access_token: value, expires_in: '3600' });
const call = (index: number) => {
  const [url, init] = fetchMock.mock.calls[index]!;
  return {
    url: url as string,
    headers: init!.headers as Record<string, string>,
    body: init!.body as string,
  };
};

describe('orangeSmsTransport', () => {
  const create = () =>
    orangeSmsTransport({
      authorization: 'Basic abc',
      senderAddress: '+2210000',
      senderName: undefined,
      ttlSeconds: 300,
    });

  it('gets a token, sends the SMS, and reuses the token', async () => {
    fetchMock
      .mockResolvedValueOnce(token('t1'))
      .mockResolvedValueOnce(json({}, 201))
      .mockResolvedValueOnce(json({}, 201));
    const send = create();
    await send('+221771234567', '123456');
    await send('+221771234567', '654321');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(call(0).headers.Authorization).toBe('Basic abc');
    expect(call(1).url).toBe(
      'https://api.orange.com/smsmessaging/v1/outbound/tel%3A%2B2210000/requests',
    );
    expect(call(1).headers.Authorization).toBe('Bearer t1');
    expect(JSON.parse(call(1).body)).toEqual({
      outboundSMSMessageRequest: {
        address: 'tel:+221771234567',
        senderAddress: 'tel:+2210000',
        outboundSMSTextMessage: {
          message: expect.stringContaining('123456') as string,
        },
      },
    });
  });

  it('renews a revoked token once', async () => {
    fetchMock
      .mockResolvedValueOnce(token('old'))
      .mockResolvedValueOnce(json({ code: 42 }, 401))
      .mockResolvedValueOnce(token('new'))
      .mockResolvedValueOnce(json({}, 201));
    await create()('+221771234567', '123456');
    expect(call(3).headers.Authorization).toBe('Bearer new');
  });

  it('refuses foreign numbers without calling Orange', async () => {
    await expect(create()('+33612345678', '123456')).rejects.toMatchObject({
      status: 422,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a failure without leaking the code', async () => {
    fetchMock
      .mockResolvedValueOnce(token('t'))
      .mockResolvedValueOnce(json({ message: 'no balance' }, 403));
    const error: Error = await create()('+221771234567', '123456').then(
      () => expect.unreachable(),
      (e: Error) => e,
    );
    expect(error.message).toContain('403');
    expect(error.message).not.toContain('123456');
  });
});

describe('whatsappTransport', () => {
  it('sends the authentication template', async () => {
    fetchMock.mockResolvedValueOnce(json({ messages: [{ id: 'x' }] }));
    await whatsappTransport({
      phoneNumberId: '42',
      accessToken: 'secret',
      template: 'verification_code',
      language: 'fr',
      apiVersion: 'v27.0',
    })('+221771234567', '123456');
    expect(call(0).url).toBe('https://graph.facebook.com/v27.0/42/messages');
    const parameters = [{ type: 'text', text: '123456' }];
    expect(JSON.parse(call(0).body)).toMatchObject({
      to: '221771234567',
      template: {
        name: 'verification_code',
        language: { code: 'fr' },
        components: [
          { type: 'body', parameters },
          { type: 'button', sub_type: 'url', index: '0', parameters },
        ],
      },
    });
  });
});

describe('ChannelOtpSender', () => {
  it('refuses a disabled channel', async () => {
    await expect(
      new ChannelOtpSender({}).send('sms', '+221771234567', '123456'),
    ).rejects.toMatchObject({ status: 422 });
  });
});
