export interface Summary {
  count: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function summarize(values: readonly number[]): Summary {
  if (values.length === 0) {
    return { count: 0, mean: null, median: null, min: null, max: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[mid - 1]! + sorted[mid]!) / 2
      : sorted[mid]!;
  return {
    count: sorted.length,
    mean: round2(sorted.reduce((s, v) => s + v, 0) / sorted.length),
    median: round2(median),
    min: sorted[0]!,
    max: sorted.at(-1)!,
  };
}

/**
 * Success rate of one question: average share of its points obtained,
 * between 0 and 1. Null when nobody was graded on it.
 */
export function successRate(
  points: readonly number[],
  maxPoints: number,
): number | null {
  if (points.length === 0 || maxPoints <= 0) return null;
  const avg = points.reduce((s, p) => s + Math.max(p, 0), 0) / points.length;
  return round2(avg / maxPoints);
}
