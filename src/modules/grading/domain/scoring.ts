/**
 * Pure marking rules. No I/O: everything here is unit-tested.
 */

export interface ScorableQuestion {
  id: string;
  maxPoints: number;
  isBonus: boolean;
  allowNegative: boolean;
}

/** Rounds to the nearest multiple of `step` (halves round up). */
export function roundToStep(value: number, step: number): number {
  if (step <= 0) throw new RangeError('step must be positive');
  // Work in integer hundredths to avoid binary drift (e.g. 0.1 + 0.2).
  const v = Math.round(value * 100);
  const s = Math.round(step * 100);
  return (Math.round(v / s) * s) / 100;
}

export function isMultipleOf(value: number, step: number): boolean {
  const v = Math.round(value * 100);
  const s = Math.round(step * 100);
  return Math.abs(value * 100 - v) < 1e-6 && v % s === 0;
}

export type PointsCheck =
  { ok: true } | { ok: false; reason: 'step' | 'above_max' | 'negative' };

/** Checks one question's points against the rubric rules. */
export function checkPoints(
  question: ScorableQuestion,
  value: number,
  pointStep: number,
): PointsCheck {
  if (!isMultipleOf(value, pointStep)) return { ok: false, reason: 'step' };
  if (value > question.maxPoints) return { ok: false, reason: 'above_max' };
  if (value < 0 && !question.allowNegative) {
    return { ok: false, reason: 'negative' };
  }
  if (value < -question.maxPoints) return { ok: false, reason: 'negative' };
  return { ok: true };
}

/** Sum of the non-bonus questions: must equal the assessment's maximum. */
export function rubricTotal(questions: readonly ScorableQuestion[]): number {
  return roundToStep(
    questions.filter((q) => !q.isBonus).reduce((s, q) => s + q.maxPoints, 0),
    0.01,
  );
}

/**
 * Final mark: sum of the points, clamped to [0, maxScore] (bonus included,
 * so bonus never pushes above the maximum), then rounded to the final step.
 * Returns null while a question is still ungraded.
 */
export function computeTotal(
  scores: ReadonlyMap<string, number | null>,
  questions: readonly ScorableQuestion[],
  maxScore: number,
  finalRoundingStep: number,
): number | null {
  let sum = 0;
  for (const q of questions) {
    const p = scores.get(q.id);
    if (p === null || p === undefined) return null;
    sum += p;
  }
  const clamped = Math.min(Math.max(sum, 0), maxScore);
  return Math.min(roundToStep(clamped, finalRoundingStep), maxScore);
}
