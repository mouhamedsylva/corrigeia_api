import request from 'supertest';
import { createTestApp, login, type TestApp } from './test-app.js';

describe('Authentification (e2e)', () => {
  let t: TestApp;
  const server = () => t.app.getHttpServer();

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it('exposes a public health check', async () => {
    const res = await request(server()).get('/api/v1/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('closes the API by default, with an RFC 9457 error', async () => {
    const res = await request(server()).get('/api/v1/me').expect(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ status: 401, code: 'unauthorized' });
  });

  it('rejects a malformed phone number with the list of errors', async () => {
    const res = await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ channel: 'sms', destination: '77 123 45 67' })
      .expect(400);
    expect(res.body.errors).toEqual([
      expect.stringContaining('format international'),
    ]);
  });

  it('refuses a wrong code, then logs in with the right one', async () => {
    const phone = '+221771112233';
    const { body: challenge } = await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ channel: 'sms', destination: '+221 77 111 22 33' })
      .expect(202);
    const code = t.otp.codes.get(phone)!;
    const wrong = code === '000000' ? '111111' : '000000';

    await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: challenge.challengeId, code: wrong })
      .expect(401);
    const res = await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: challenge.challengeId, code })
      .expect(200);
    expect(res.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });

    // A code works only once.
    await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: challenge.challengeId, code })
      .expect(401);
  });

  it('locks a code after too many wrong attempts', async () => {
    const phone = '+221770000001';
    const { body: challenge } = await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ channel: 'sms', destination: phone })
      .expect(202);
    const code = t.otp.codes.get(phone)!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ challengeId: challenge.challengeId, code: wrong })
        .expect(401);
    }
    await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: challenge.challengeId, code })
      .expect(401);
  });

  it('rotates refresh tokens and revokes the session when an old one is replayed', async () => {
    const teacher = await login(t, '+221775556677');
    const first = teacher.tokens.refreshToken;

    const { body: second } = await request(server())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: first })
      .expect(200);
    expect(second.refreshToken).not.toBe(first);

    // Replay of the used token: refused, and the whole family is revoked.
    await request(server())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: first })
      .expect(401);
    await request(server())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: second.refreshToken })
      .expect(401);
  });

  it('creates the account on first login and lets the teacher edit the profile', async () => {
    const teacher = await login(t, '+221778889900');
    const me = await teacher.get('/me').expect(200);
    expect(me.body).toMatchObject({
      phone: '+221778889900',
      plan: 'discovery',
      fullName: null,
    });

    const updated = await teacher
      .patch('/me', { fullName: 'Mme Awa Ndiaye' })
      .expect(200);
    expect(updated.body.fullName).toBe('Mme Awa Ndiaye');
  });

  it('logs in to the same account by SMS and by WhatsApp', async () => {
    const phone = '+221774443322';
    const bySms = await login(t, phone);
    const { body: challenge } = await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ channel: 'whatsapp', destination: phone })
      .expect(202);
    const res = await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({
        challengeId: challenge.challengeId,
        code: t.otp.codes.get(phone),
      })
      .expect(200);
    const me = await bySms.get('/me').expect(200);
    const same = await request(server())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${res.body.accessToken}`)
      .expect(200);
    expect(same.body.id).toBe(me.body.id);
  });

  it('does not count codes that could not be sent', async () => {
    const phone = '+221773332211';
    t.otp.down = true;
    for (let i = 0; i < 6; i++) {
      const res = await request(server())
        .post('/api/v1/auth/otp/request')
        .send({ channel: 'sms', destination: phone })
        .expect(503);
      expect(res.body.code).toBe('otp_send_failed');
    }
    t.otp.down = false;
    await login(t, phone);
  });

  it('logs out', async () => {
    const teacher = await login(t, '+221779990000');
    await request(server())
      .post('/api/v1/auth/logout')
      .send({ refreshToken: teacher.tokens.refreshToken })
      .expect(204);
    await request(server())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: teacher.tokens.refreshToken })
      .expect(401);
  });
});
