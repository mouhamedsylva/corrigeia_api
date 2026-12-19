import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { aiRuns, usageCounters, users } from '../src/database/schema/index.js';
import { AiUnavailableError } from '../src/modules/ai/ai-provider.js';
import { createTestApp, login, type TestApp } from './test-app.js';

type Teacher = Awaited<ReturnType<typeof login>>;

/** What the AI answers for one question. */
const answer = (number: number, points: number, extra = {}) => ({
  number,
  points,
  transcription: `réponse ${number}`,
  legible: true,
  justification: 'Conforme au corrigé.',
  confidence: 'high',
  ...extra,
});

describe('Photos, IA et exports (e2e)', () => {
  let t: TestApp;
  let teacher: Teacher;
  let photo: Buffer;
  let classroomId: string;
  let assessmentId: string;
  let students: { id: string }[];

  beforeAll(async () => {
    t = await createTestApp();
    teacher = await login(t, '+221771234567');
    photo = await sharp({
      create: { width: 800, height: 1100, channels: 3, background: '#eee' },
    })
      .jpeg()
      .toBuffer();

    const { body: classroom } = await teacher
      .post('/classrooms', {
        name: '4e B',
        level: '4e',
        schoolYear: '2026-2027',
      })
      .expect(201);
    classroomId = classroom.id;
    const { body: roster } = await teacher
      .post(`/classrooms/${classroomId}/students/bulk`, {
        students: [
          { lastName: 'Diop', firstName: 'Awa' },
          { lastName: 'Ndiaye', firstName: 'Moussa' },
          { lastName: 'Sarr', firstName: 'Ibrahima' },
          { lastName: 'Fall', firstName: 'Khady' },
        ],
      })
      .expect(201);
    students = roster;
    const { body: assessment } = await teacher
      .post(`/classrooms/${classroomId}/assessments`, {
        title: 'Devoir n°1 : équations',
        subject: 'Mathématiques',
        heldOn: '2026-12-10',
      })
      .expect(201);
    assessmentId = assessment.id;
  });
  afterAll(() => t.close());

  const used = async () =>
    (await teacher.get('/me/usage').expect(200)).body.used as number;

  const capture = async (fields: Record<string, string> = {}, pages = 1) => {
    const res = await teacher
      .upload(
        'post',
        `/assessments/${assessmentId}/captures`,
        Array.from({ length: pages }, () => photo),
        { captureId: crypto.randomUUID(), ...fields },
      )
      .expect(201);
    return res.body as {
      id: string;
      aiStatus: string;
      aiError: string | null;
      scores: { questionId: string }[];
    };
  };
  const copy = async (id: string) =>
    (await teacher.get(`/submissions/${id}`).expect(200)).body;

  describe('épreuve', () => {
    const question = (label: string, maxPoints: number, extra = {}) => ({
      exercise: 'Exercice 1',
      label,
      prompt: `Question ${label}`,
      expectedAnswer: 'x = 2',
      maxPoints,
      pointsOnSheet: true,
      steps: [],
      isBonus: false,
      ...extra,
    });

    it('refuses to read an exam that was not photographed', async () => {
      const res = await teacher
        .post(`/assessments/${assessmentId}/extraction`)
        .expect(422);
      expect(res.body.code).toBe('no_pages');
    });

    it('refuses a file that is not a photo, and keeps nothing', async () => {
      const res = await teacher
        .upload('put', `/assessments/${assessmentId}/exam-pages`, [
          photo,
          Buffer.from('%PDF-1.7'),
        ])
        .expect(422);
      expect(res.body.code).toBe('image_unreadable');
      expect(t.storage.files.size).toBe(0);
    });

    it('replaces the exam photos and gives temporary links', async () => {
      const url = `/assessments/${assessmentId}/exam-pages`;
      await teacher.upload('put', url, [photo, photo]).expect(200);
      const res = await teacher.upload('put', url, [photo]).expect(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].url).toContain('signature=');
      expect(t.storage.files.size).toBe(1);
    });

    it('drafts the rubric from the photos, for the teacher to check', async () => {
      t.ai.answers.push({
        value: {
          questions: [
            question('1', 12),
            question('2', 6, { pointsOnSheet: false }),
          ],
          remarks: [],
        },
      });
      const started = await teacher
        .post(`/assessments/${assessmentId}/extraction`)
        .expect(202);
      expect(started.body.extractionStatus).toBe('queued');
      const twice = await teacher
        .post(`/assessments/${assessmentId}/extraction`)
        .expect(409);
      expect(twice.body.code).toBe('extraction_in_progress');

      await t.queue.runAll();
      const { body } = await teacher.get(`/assessments/${assessmentId}`);
      expect(body.extractionStatus).toBe('done');
      expect(body.extractionNotes).toEqual([
        expect.stringContaining('Question 2 : points absents'),
        expect.stringContaining('total proposé est de 18'),
      ]);
      const rubric = await teacher.get(`/assessments/${assessmentId}/rubric`);
      expect(rubric.body).toMatchObject({ status: 'draft', total: 18 });
    });

    it('never replaces the teacher’s questions without being told to', async () => {
      await teacher
        .put(`/assessments/${assessmentId}/rubric`, {
          questions: [
            { label: '1', maxPoints: 12, expectedAnswer: 'x = 2' },
            { label: '2', maxPoints: 8, expectedAnswer: 'y = 3' },
          ],
        })
        .expect(200);
      const res = await teacher
        .post(`/assessments/${assessmentId}/extraction`)
        .expect(409);
      expect(res.body.code).toBe('rubric_not_empty');

      // Asked to replace, but the AI does not answer: the rubric is untouched.
      const down = { error: new AiUnavailableError('overloaded', true) };
      t.ai.answers.push(down, down, down);
      await teacher
        .post(`/assessments/${assessmentId}/extraction`, { replace: true })
        .expect(202);
      await t.queue.runAll();
      const { body } = await teacher.get(`/assessments/${assessmentId}`);
      expect(body).toMatchObject({
        extractionStatus: 'failed',
        extractionError: 'ai_unavailable',
      });
      const rubric = await teacher.get(`/assessments/${assessmentId}/rubric`);
      expect(rubric.body.total).toBe(20);
    });
  });

  describe('copies', () => {
    let awa: string;

    it('refuses a copy before the rubric is locked', async () => {
      const res = await teacher
        .upload('post', `/assessments/${assessmentId}/captures`, [photo], {
          captureId: crypto.randomUUID(),
        })
        .expect(422);
      expect(res.body.code).toBe('rubric_not_locked');
      await teacher
        .post(`/assessments/${assessmentId}/rubric/lock`)
        .expect(200);
    });

    it('creates one copy however many times the phone sends it', async () => {
      const captureId = crypto.randomUUID();
      const files = t.storage.files.size;
      const send = () =>
        teacher.upload(
          'post',
          `/assessments/${assessmentId}/captures`,
          [photo, photo],
          { captureId },
        );
      const [a, b] = await Promise.all([send(), send()]);
      const c = await send().expect(201);
      expect(new Set([a.body.id, b.body.id, c.body.id]).size).toBe(1);
      expect(t.queue.jobs).toHaveLength(1);
      expect(t.storage.files.size).toBe(files + 2);
      expect(c.body.aiStatus).toBe('queued');
      awa = c.body.id;
    });

    it('proposes marks, finds the student, and waits for the teacher', async () => {
      t.ai.requests.length = 0;
      t.ai.answers.push({
        value: {
          studentName: 'DIOP Awa',
          questions: [answer(1, 11.1), answer(2, 8)],
        },
      });
      await t.queue.runAll();

      const body = await copy(awa);
      expect(body).toMatchObject({
        aiStatus: 'done',
        status: 'to_review',
        studentId: students[0]!.id,
        detectedName: 'DIOP Awa',
        totalScore: 19,
        validatedAt: null,
      });
      expect(body.scores[0]).toMatchObject({
        proposedPoints: 11,
        points: 11,
        transcription: 'réponse 1',
        confidence: 'high',
        flagged: false,
      });
      // One cheap call was enough, with both pages, and the class list stayed home.
      expect(t.ai.requests).toHaveLength(1);
      expect(t.ai.requests[0]!.images).toHaveLength(2);
      expect(JSON.stringify(t.ai.requests[0])).not.toContain('Ndiaye');
      const book = await teacher.get(`/assessments/${assessmentId}/gradebook`);
      expect(book.body.stats).toMatchObject({ count: 0, toValidate: 1 });
    });

    it('gives the photos of a copy to its teacher only', async () => {
      const res = await teacher.get(`/submissions/${awa}/pages`).expect(200);
      expect(res.body.map((p: { position: number }) => p.position)).toEqual([
        0, 1,
      ]);
      const other = await login(t, '+221760000001');
      await other.get(`/submissions/${awa}/pages`).expect(404);
      await other.post(`/submissions/${awa}/grade`).expect(404);
      await other.get(`/assessments/${assessmentId}/export.pdf`).expect(404);
    });

    it('asks a stronger model when in doubt, and flags what stays doubtful', async () => {
      const { id } = await capture();
      t.ai.requests.length = 0;
      t.ai.answers.push(
        {
          value: {
            studentName: 'Moussa Ndiaye',
            questions: [answer(1, 12), answer(2, 4, { confidence: 'low' })],
          },
        },
        {
          value: {
            studentName: null,
            questions: [answer(1, 12), answer(2, 0, { legible: false })],
          },
        },
      );
      await t.queue.runAll();
      expect(t.ai.requests.map((r) => r.model)).toEqual([
        'claude-haiku-5-5',
        'claude-sonnet-5-5',
      ]);

      const body = await copy(id);
      expect(body).toMatchObject({
        aiStatus: 'done',
        status: 'pending',
        totalScore: null,
        studentId: students[1]!.id,
      });
      expect(body.scores[1]).toMatchObject({
        points: null,
        flagged: true,
        flagReason: 'illegible',
      });
      const runs = await t.db
        .select()
        .from(aiRuns)
        .where(eq(aiRuns.submissionId, id));
      expect(runs.map((r) => r.purpose).sort()).toEqual([
        'escalation',
        'grading',
      ]);

      // The teacher settles the doubt, then asks for a new reading.
      const question = body.scores[1].questionId;
      const settled = await teacher
        .put(`/submissions/${id}/scores/${question}`, { points: 5 })
        .expect(200);
      expect(settled.body).toMatchObject({
        status: 'to_review',
        totalScore: 17,
      });
      t.ai.answers.push({
        value: { studentName: null, questions: [answer(1, 10), answer(2, 8)] },
      });
      await teacher.post(`/submissions/${id}/grade`).expect(202);
      await t.queue.runAll();
      const again = await copy(id);
      expect(again.totalScore).toBe(15);
      expect(again.scores[1]).toMatchObject({
        points: 5,
        proposedPoints: 8,
        setByTeacher: true,
      });
    });

    it('does not touch a copy the teacher validated while the AI was working', async () => {
      const before = await used();
      await teacher.post(`/submissions/${awa}/grade`).expect(202);
      t.ai.meanwhile = () =>
        teacher.post(`/submissions/${awa}/validate`).expect(200);
      t.ai.answers.push({
        value: { studentName: null, questions: [answer(1, 0), answer(2, 0)] },
      });
      await t.queue.runAll();
      expect(await copy(awa)).toMatchObject({
        status: 'validated',
        totalScore: 19,
        aiStatus: 'none',
      });
      expect(await used()).toBe(before);

      const res = await teacher.post(`/submissions/${awa}/grade`).expect(409);
      expect(res.body.code).toBe('already_validated');
    });

    it('keeps the photos when the queue is down, and can start later', async () => {
      const before = await used();
      t.queue.down = true;
      const sent = await capture({ studentId: students[2]!.id });
      t.queue.down = false;
      expect(sent).toMatchObject({
        aiStatus: 'failed',
        aiError: 'queue_unavailable',
      });
      expect(await used()).toBe(before);

      // Both models give unusable answers: reported, refunded, and gradable by hand.
      t.ai.answers.push({ outcome: 'invalid' }, { outcome: 'truncated' });
      await teacher.post(`/submissions/${sent.id}/grade`).expect(202);
      expect(await used()).toBe(before + 1);
      await t.queue.runAll();
      expect(await copy(sent.id)).toMatchObject({
        aiStatus: 'failed',
        aiError: 'ai_unusable_answer',
        status: 'pending',
      });
      expect(await used()).toBe(before);
      await teacher
        .put(`/submissions/${sent.id}/scores/${sent.scores[0]!.questionId}`, {
          points: 3,
        })
        .expect(200);

      // Removing the copy also removes its photo.
      const files = t.storage.files.size;
      await teacher.delete(`/submissions/${sent.id}`).expect(204);
      expect(t.storage.files.size).toBe(files - 1);
    });

    it('stops at the monthly quota without losing the copy', async () => {
      const [me] = await t.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.phone, '+221771234567'));
      const before = await used();
      const setUsed = (copies: number) =>
        t.db
          .update(usageCounters)
          .set({ copies })
          .where(eq(usageCounters.userId, me!.id));
      await setUsed(30);
      const sent = await capture();
      expect(sent).toMatchObject({
        aiStatus: 'none',
        aiError: 'quota_exceeded',
      });
      const res = await teacher
        .post(`/submissions/${sent.id}/grade`)
        .expect(422);
      expect(res.body.code).toBe('quota_exceeded');
      const usage = await teacher.get('/me/usage').expect(200);
      expect(usage.body).toMatchObject({ limit: 30, remaining: 0 });
      await setUsed(before);
      await teacher.delete(`/submissions/${sent.id}`).expect(204);
    });

    it('grades the copies again on a new version of the rubric', async () => {
      await teacher
        .post(`/assessments/${assessmentId}/rubric/versions`)
        .expect(201);
      await teacher
        .put(`/assessments/${assessmentId}/rubric`, {
          questions: [
            { label: '1', maxPoints: 10 },
            { label: '2', maxPoints: 10 },
          ],
        })
        .expect(200);
      const locked = await teacher
        .post(`/assessments/${assessmentId}/rubric/lock`)
        .expect(200);
      expect(locked.body.submissionsOnPreviousVersions).toBe(2);

      const graded = (points: number) => ({
        value: {
          studentName: null,
          questions: [answer(1, points), answer(2, points)],
        },
      });
      t.ai.answers.push(graded(9), graded(7));
      const res = await teacher
        .post(`/assessments/${assessmentId}/regrade`)
        .expect(202);
      expect(res.body).toEqual({ outdated: 2, queued: 2 });
      await t.queue.runAll();

      // Even the validated copy needs the teacher's agreement on its new mark.
      expect(await copy(awa)).toMatchObject({
        status: 'to_review',
        totalScore: 18,
        rubricVersionId: locked.body.id,
        validatedAt: null,
      });
      await teacher.post(`/submissions/${awa}/validate`).expect(200);
    });
  });

  describe('exports', () => {
    const binary = (url: string) =>
      teacher
        .get(url)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);

    it('exports the mark sheet to Excel and PDF', async () => {
      const xlsx = await binary(`/assessments/${assessmentId}/export.xlsx`);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      expect(xlsx.headers['content-disposition']).toContain('.xlsx');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');

      const pdf = await binary(`/assessments/${assessmentId}/export.pdf`);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    });
  });

  it('says so when the AI is switched off, and still stores copies', async () => {
    t.ai.enabled = false;
    const sent = await capture();
    expect(sent.aiStatus).toBe('none');
    const res = await teacher.post(`/submissions/${sent.id}/grade`).expect(503);
    expect(res.body.code).toBe('ai_disabled');
    t.ai.enabled = true;
  });

  it('removes every photo of a deleted class', async () => {
    const other = await login(t, '+221760000002');
    const { body: room } = await other
      .post('/classrooms', {
        name: '3e A',
        level: '3e',
        schoolYear: '2026-2027',
      })
      .expect(201);
    const { body: test } = await other
      .post(`/classrooms/${room.id}/assessments`, {
        title: 'Test',
        subject: 'SVT',
      })
      .expect(201);
    const before = t.storage.files.size;
    await other
      .upload('put', `/assessments/${test.id}/exam-pages`, [photo, photo])
      .expect(200);
    await other.delete(`/classrooms/${room.id}`).expect(204);
    expect(t.storage.files.size).toBe(before);
  });
});
