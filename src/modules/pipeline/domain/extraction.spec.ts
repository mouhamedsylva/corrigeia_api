import { saveRubricSchema } from '../../assessments/assessments.schemas.js';
import { type ExamReading, toDraftRubric } from './extraction.js';

const question = (extra: Partial<ExamReading['questions'][number]> = {}) => ({
  exercise: 'Exercice 1',
  label: '1.a',
  prompt: 'Résoudre x + 1 = 3',
  expectedAnswer: 'x = 2',
  maxPoints: 10,
  pointsOnSheet: true,
  steps: [],
  isBonus: false,
  ...extra,
});

describe('toDraftRubric', () => {
  it('builds a valid rubric without remarks when everything is on the sheet', () => {
    const { rubric, notes } = toDraftRubric(
      { questions: [question(), question({ label: '1.b' })], remarks: [] },
      20,
    );
    expect(notes).toEqual([]);
    expect(rubric.questions.map((q) => q.maxPoints)).toEqual([10, 10]);
    expect(saveRubricSchema.safeParse(rubric).success).toBe(true);
  });

  it('always gives the editor a valid rubric, and tells what to check', () => {
    const { rubric, notes } = toDraftRubric(
      {
        questions: [
          question({ label: ' '.repeat(3), maxPoints: 0 }),
          question({ label: 'x'.repeat(60), maxPoints: 3.1 }),
          question({
            label: '3',
            pointsOnSheet: false,
            steps: [{ label: 'Formule', points: 1 }],
          }),
        ],
        remarks: ['Bas de page illisible'],
      },
      20,
    );
    expect(saveRubricSchema.safeParse(rubric).success).toBe(true);
    expect(rubric.questions[0]).toMatchObject({ label: '1', maxPoints: 0.25 });
    expect(rubric.questions[2]?.steps).toBeUndefined();
    const text = notes.join('\n');
    expect(text).toContain('points absents');
    expect(text).toContain('étapes retirées');
    expect(text).toContain('total proposé est de 13.25');
    expect(text).toContain('Bas de page illisible');
  });

  it('keeps the steps when their sum is right', () => {
    const steps = [
      { label: 'Formule', points: 4 },
      { label: 'Calcul', points: 6 },
    ];
    const { rubric } = toDraftRubric(
      { questions: [question({ steps })], remarks: [] },
      10,
    );
    expect(rubric.questions[0]?.steps).toEqual(steps);
  });
});
