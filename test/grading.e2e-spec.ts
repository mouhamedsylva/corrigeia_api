import { createTestApp, login, type TestApp } from './test-app.js';

describe('Parcours de correction (e2e)', () => {
  let t: TestApp;
  let teacher: Awaited<ReturnType<typeof login>>;
  let classroomId: string;
  let assessmentId: string;
  let students: { id: string; firstName: string; lastName: string }[];

  beforeAll(async () => {
    t = await createTestApp();
    teacher = await login(t, '+221771234567');
  });
  afterAll(() => t.close());

  it('creates a class and refuses a duplicate', async () => {
    const res = await teacher
      .post('/classrooms', {
        name: '4e B',
        level: '4e',
        schoolYear: '2026-2027',
      })
      .expect(201);
    classroomId = res.body.id;

    const dup = await teacher
      .post('/classrooms', {
        name: '4e B',
        level: '4e',
        schoolYear: '2026-2027',
      })
      .expect(409);
    expect(dup.body.code).toBe('classroom_exists');
  });

  it('imports the class list and matches a name read on a copy', async () => {
    const res = await teacher
      .post(`/classrooms/${classroomId}/students/bulk`, {
        students: [
          { lastName: 'Diop', firstName: 'Awa' },
          { lastName: 'Diop', firstName: 'Aminata' },
          { lastName: 'Ndiaye', firstName: 'Moussa' },
        ],
      })
      .expect(201);
    students = res.body;
    expect(students).toHaveLength(3);

    const match = await teacher
      .post(`/classrooms/${classroomId}/students/match`, {
        name: 'NDIAYE Mousa',
      })
      .expect(200);
    expect(match.body).toMatchObject({
      kind: 'sure',
      studentId: students[2]!.id,
    });

    const ambiguous = await teacher
      .post(`/classrooms/${classroomId}/students/match`, { name: 'A. Diop' })
      .expect(200);
    expect(ambiguous.body.kind).toBe('ambiguous');
  });

  it('hides a class from another teacher', async () => {
    const other = await login(t, '+221760000000');
    await other.get(`/classrooms/${classroomId}`).expect(404);
    await other.get(`/classrooms/${classroomId}/students`).expect(404);
  });

  it('builds and locks the rubric only when its total matches the maximum', async () => {
    const res = await teacher
      .post(`/classrooms/${classroomId}/assessments`, {
        title: 'Devoir n°1',
        subject: 'Mathématiques',
        maxScore: 20,
        heldOn: '2026-12-10',
      })
      .expect(201);
    assessmentId = res.body.id;
    expect(res.body.status).toBe('draft');

    const empty = await teacher
      .post(`/assessments/${assessmentId}/rubric/lock`)
      .expect(422);
    expect(empty.body.code).toBe('rubric_empty');

    // Copies cannot be registered before the rubric is locked.
    await teacher
      .post(`/assessments/${assessmentId}/submissions`, {
        studentId: students[0]!.id,
      })
      .expect(422);

    const badSteps = await teacher
      .put(`/assessments/${assessmentId}/rubric`, {
        questions: [
          {
            label: '1',
            maxPoints: 4,
            steps: [{ label: 'Formule', points: 1 }],
          },
        ],
      })
      .expect(400);
    expect(badSteps.body.errors[0]).toContain('somme des étapes');

    await teacher
      .put(`/assessments/${assessmentId}/rubric`, {
        pointStep: 0.25,
        questions: [
          { exercise: 'Exercice 1', label: '1.a', maxPoints: 8 },
          { exercise: 'Exercice 1', label: '1.b', maxPoints: 8 },
        ],
      })
      .expect(200);
    const mismatch = await teacher
      .post(`/assessments/${assessmentId}/rubric/lock`)
      .expect(422);
    expect(mismatch.body.code).toBe('rubric_total_mismatch');

    const saved = await teacher
      .put(`/assessments/${assessmentId}/rubric`, {
        pointStep: 0.25,
        finalRoundingStep: 0.5,
        questions: [
          { exercise: 'Exercice 1', label: '1.a', maxPoints: 8 },
          {
            exercise: 'Exercice 2',
            label: '2',
            maxPoints: 12,
            steps: [
              { label: 'Formule', points: 4 },
              { label: 'Calcul', points: 4 },
              { label: 'Résultat avec unité', points: 4 },
            ],
          },
          { label: 'Bonus', maxPoints: 2, isBonus: true },
        ],
      })
      .expect(200);
    expect(saved.body).toMatchObject({
      total: 20,
      maxScore: 20,
      status: 'draft',
    });

    const locked = await teacher
      .post(`/assessments/${assessmentId}/rubric/lock`)
      .expect(200);
    expect(locked.body).toMatchObject({ status: 'locked', version: 1 });

    const relock = await teacher
      .put(`/assessments/${assessmentId}/rubric`, { questions: [] })
      .expect(409);
    expect(relock.body.code).toBe('rubric_locked');
  });

  let submissionId: string;
  let questionIds: string[];

  it('registers a copy from the name read on it, once per student', async () => {
    const res = await teacher
      .post(`/assessments/${assessmentId}/submissions`, {
        detectedName: 'moussa ndiaye',
      })
      .expect(201);
    submissionId = res.body.id;
    questionIds = res.body.scores.map(
      (s: { questionId: string }) => s.questionId,
    );
    expect(res.body).toMatchObject({
      studentId: students[2]!.id,
      status: 'pending',
      totalScore: null,
      pointStep: 0.25,
    });
    expect(res.body.scores).toHaveLength(3);

    const dup = await teacher
      .post(`/assessments/${assessmentId}/submissions`, {
        studentId: students[2]!.id,
      })
      .expect(409);
    expect(dup.body.code).toBe('duplicate_submission');
  });

  it('grades question by question with the rubric rules', async () => {
    const offStep = await teacher
      .put(`/submissions/${submissionId}/scores/${questionIds[0]}`, {
        points: 6.3,
      })
      .expect(400);
    expect(offStep.body.errors).toHaveLength(1);

    const aboveMax = await teacher
      .put(`/submissions/${submissionId}/scores/${questionIds[0]}`, {
        points: 9,
      })
      .expect(422);
    expect(aboveMax.body.code).toBe('points_above_max');

    await teacher
      .put(`/submissions/${submissionId}/scores/${questionIds[0]}`, {
        points: 6.75,
      })
      .expect(200);
    const early = await teacher
      .post(`/submissions/${submissionId}/validate`)
      .expect(422);
    expect(early.body.code).toBe('scores_incomplete');

    await teacher
      .put(`/submissions/${submissionId}/scores/${questionIds[1]}`, {
        points: 9.5,
      })
      .expect(200);
    const last = await teacher
      .put(`/submissions/${submissionId}/scores/${questionIds[2]}`, {
        points: 1,
      })
      .expect(200);
    // 6.75 + 9.5 + 1 = 17.25, rounded to the half point.
    expect(last.body).toMatchObject({ status: 'to_review', totalScore: 17.5 });
  });

  it('only counts a mark after the teacher validates it', async () => {
    let book = await teacher
      .get(`/assessments/${assessmentId}/gradebook`)
      .expect(200);
    expect(book.body.stats).toMatchObject({
      count: 0,
      students: 3,
      absent: 2,
      toValidate: 1,
    });

    await teacher.post(`/submissions/${submissionId}/validate`).expect(200);
    book = await teacher
      .get(`/assessments/${assessmentId}/gradebook`)
      .expect(200);
    expect(book.body.stats).toMatchObject({
      count: 1,
      mean: 17.5,
      passRate: 1,
    });
    const moussa = book.body.rows.find(
      (r: { studentId: string }) => r.studentId === students[2]!.id,
    );
    expect(moussa).toMatchObject({ status: 'validated', score: 17.5 });
    expect(book.body.questions[0]).toMatchObject({
      label: '1.a',
      graded: 1,
      successRate: 0.84,
    });
  });

  it('sends a changed copy back for validation', async () => {
    const res = await teacher
      .put(`/submissions/${submissionId}/scores/${questionIds[2]}`, {
        points: 0,
      })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'to_review',
      totalScore: 16.5,
      validatedAt: null,
    });
  });

  it('keeps copies without a sure match unassigned until the teacher chooses', async () => {
    const res = await teacher
      .post(`/assessments/${assessmentId}/submissions`, {
        detectedName: 'A. Diop',
      })
      .expect(201);
    expect(res.body.studentId).toBeNull();

    for (const s of res.body.scores) {
      await teacher
        .put(`/submissions/${res.body.id}/scores/${s.questionId}`, {
          points: 0,
        })
        .expect(200);
    }
    const noStudent = await teacher
      .post(`/submissions/${res.body.id}/validate`)
      .expect(422);
    expect(noStudent.body.code).toBe('student_missing');

    await teacher
      .patch(`/submissions/${res.body.id}`, { studentId: students[0]!.id })
      .expect(200);
    await teacher.post(`/submissions/${res.body.id}/validate`).expect(200);
  });

  it('gives an overview of the assessments with their progress', async () => {
    const res = await teacher.get('/assessments').expect(200);
    expect(res.body).toEqual([
      expect.objectContaining({
        id: assessmentId,
        classroomName: '4e B',
        students: 3,
        copies: 2,
        validated: 1,
        toReview: 1,
      }),
    ]);
    const other = await login(t, '+221760000007');
    expect((await other.get('/assessments').expect(200)).body).toEqual([]);
  });

  it('refuses to delete a class that has grades', async () => {
    const res = await teacher.delete(`/classrooms/${classroomId}`).expect(409);
    expect(res.body.code).toBe('classroom_has_grades');
  });
});
