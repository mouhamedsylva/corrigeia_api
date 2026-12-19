import {
  checkPoints,
  computeTotal,
  isMultipleOf,
  roundToStep,
  rubricTotal,
  type ScorableQuestion,
} from './scoring.js';

const q = (
  id: string,
  maxPoints: number,
  extra: Partial<ScorableQuestion> = {},
): ScorableQuestion => ({
  id,
  maxPoints,
  isBonus: false,
  allowNegative: false,
  ...extra,
});

describe('roundToStep', () => {
  it.each([
    [12.3, 0.25, 12.25],
    [12.375, 0.25, 12.5],
    [12.74, 0.5, 12.5],
    [12.75, 0.5, 13],
    [0.1 + 0.2, 0.1, 0.3],
    [17.4, 1, 17],
  ])('rounds %s to step %s → %s', (value, step, expected) => {
    expect(roundToStep(value, step)).toBe(expected);
  });

  it('rejects a non-positive step', () => {
    expect(() => roundToStep(1, 0)).toThrow(RangeError);
  });
});

describe('isMultipleOf', () => {
  it('accepts quarters for a 0.25 step and rejects them for 0.5', () => {
    expect(isMultipleOf(1.75, 0.25)).toBe(true);
    expect(isMultipleOf(1.75, 0.5)).toBe(false);
    expect(isMultipleOf(1.1, 0.25)).toBe(false);
  });
});

describe('checkPoints', () => {
  it('accepts valid points', () => {
    expect(checkPoints(q('a', 2), 1.5, 0.5)).toEqual({ ok: true });
  });
  it('rejects points off the step, above the max or negative', () => {
    expect(checkPoints(q('a', 2), 1.25, 0.5)).toEqual({
      ok: false,
      reason: 'step',
    });
    expect(checkPoints(q('a', 2), 2.5, 0.5)).toEqual({
      ok: false,
      reason: 'above_max',
    });
    expect(checkPoints(q('a', 2), -0.5, 0.5)).toEqual({
      ok: false,
      reason: 'negative',
    });
  });
  it('allows negative points only when the question allows them', () => {
    expect(checkPoints(q('a', 1, { allowNegative: true }), -0.5, 0.25)).toEqual(
      { ok: true },
    );
    expect(checkPoints(q('a', 1, { allowNegative: true }), -1.5, 0.25)).toEqual(
      {
        ok: false,
        reason: 'negative',
      },
    );
  });
});

describe('rubricTotal', () => {
  it('ignores bonus questions', () => {
    expect(
      rubricTotal([q('a', 12), q('b', 8), q('c', 2, { isBonus: true })]),
    ).toBe(20);
  });
});

describe('computeTotal', () => {
  const questions = [q('a', 12), q('b', 8), q('bonus', 2, { isBonus: true })];

  it('returns null while a question is ungraded', () => {
    const scores = new Map<string, number | null>([
      ['a', 10],
      ['b', null],
      ['bonus', 0],
    ]);
    expect(computeTotal(scores, questions, 20, 0.25)).toBeNull();
  });

  it('adds bonus points without exceeding the maximum', () => {
    const scores = new Map([
      ['a', 11],
      ['b', 8],
      ['bonus', 2],
    ]);
    expect(computeTotal(scores, questions, 20, 0.25)).toBe(20);
  });

  it('never goes below zero with negative points', () => {
    const neg = [q('a', 1, { allowNegative: true })];
    expect(computeTotal(new Map([['a', -1]]), neg, 20, 0.25)).toBe(0);
  });

  it('rounds the final mark to the final step', () => {
    const scores = new Map([
      ['a', 9.75],
      ['b', 4],
      ['bonus', 0],
    ]);
    expect(computeTotal(scores, questions, 20, 0.5)).toBe(14);
  });
});
