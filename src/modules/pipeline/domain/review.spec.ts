import { type CopyReading, isUncertain, reviewReading } from './review.js';

const question = (id: string, extra = {}) => ({
  id,
  maxPoints: 4,
  isBonus: false,
  allowNegative: false,
  ...extra,
});
const answer = (number: number, extra = {}) => ({
  number,
  transcription: 'x = 2',
  legible: true,
  justification: 'Juste.',
  points: 4,
  confidence: 'high' as const,
  ...extra,
});
const reading = (...questions: CopyReading['questions']): CopyReading => ({
  studentName: null,
  questions,
});

describe('reviewReading', () => {
  it('accepts a sure answer as it is', () => {
    const scores = reviewReading(reading(answer(1)), [question('a')], 0.25);
    expect(scores).toEqual([
      {
        questionId: 'a',
        points: 4,
        transcription: 'x = 2',
        justification: 'Juste.',
        confidence: 'high',
        flagReason: null,
      },
    ]);
    expect(isUncertain(scores)).toBe(false);
  });

  it('rounds to the fraction of the rubric without raising a doubt', () => {
    const [score] = reviewReading(
      reading(answer(1, { points: 2.3 })),
      [question('a')],
      0.5,
    );
    expect(score).toMatchObject({ points: 2.5, flagReason: null });
  });

  it('brings impossible points back inside the limits and flags them', () => {
    const scores = reviewReading(
      reading(answer(1, { points: 20 }), answer(2, { points: -1 })),
      [question('a'), question('b')],
      0.25,
    );
    expect(scores.map((s) => s.points)).toEqual([4, 0]);
    expect(scores.every((s) => s.flagReason === 'points_adjusted')).toBe(true);
    expect(scores.every((s) => s.confidence === 'low')).toBe(true);
  });

  it('keeps negative points only where the rubric allows them', () => {
    const [score] = reviewReading(
      reading(answer(1, { points: -1 })),
      [question('a', { allowNegative: true })],
      0.25,
    );
    expect(score).toMatchObject({ points: -1, flagReason: null });
  });

  it('leaves illegible and forgotten questions to the teacher', () => {
    const scores = reviewReading(
      reading(answer(1, { legible: false, points: 3 })),
      [question('a'), question('b')],
      0.25,
    );
    expect(scores.map((s) => [s.points, s.flagReason])).toEqual([
      [null, 'illegible'],
      [null, 'missing'],
    ]);
    expect(isUncertain(scores)).toBe(true);
  });

  it('ignores answers to questions that do not exist', () => {
    expect(
      reviewReading(reading(answer(1), answer(9)), [question('a')], 0.25),
    ).toHaveLength(1);
  });
});
