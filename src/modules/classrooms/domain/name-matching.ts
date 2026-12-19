/**
 * Matches a name read on a copy ("DIOP Awa", "awa diop", "A. Diop"…) against
 * the class list. Accent-, case- and order-insensitive, tolerant to typos.
 */

export interface NamedStudent {
  id: string;
  firstName: string;
  lastName: string;
}

export interface NameCandidate {
  studentId: string;
  score: number;
}

export type MatchResult =
  | { kind: 'sure'; studentId: string; candidates: NameCandidate[] }
  | { kind: 'ambiguous'; candidates: NameCandidate[] }
  | { kind: 'none'; candidates: NameCandidate[] };

const SURE_SCORE = 0.85;
const SURE_MARGIN = 0.1;
const MIN_SCORE = 0.5;

export function normalizeName(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z\s.-]/g, ' ')
    .split(/[\s.-]+/)
    .filter(Boolean);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = curr;
  }
  return prev[b.length]!;
}

/** Similarity of two tokens in [0, 1]; an initial ("a") matches "awa". */
function tokenSimilarity(read: string, known: string): number {
  if (read.length === 1) return known.startsWith(read) ? 0.9 : 0;
  const distance = levenshtein(read, known);
  return 1 - distance / Math.max(read.length, known.length);
}

/**
 * Each known token is paired with its best read token; the score is the
 * average, penalised when the copy carries extra unmatched tokens.
 */
export function nameSimilarity(read: string, student: NamedStudent): number {
  const readTokens = normalizeName(read);
  const knownTokens = normalizeName(`${student.firstName} ${student.lastName}`);
  if (readTokens.length === 0 || knownTokens.length === 0) return 0;

  const used = new Set<number>();
  let total = 0;
  for (const known of knownTokens) {
    let best = 0;
    let bestIndex = -1;
    readTokens.forEach((token, index) => {
      if (used.has(index)) return;
      const s = tokenSimilarity(token, known);
      if (s > best) {
        best = s;
        bestIndex = index;
      }
    });
    if (bestIndex >= 0) used.add(bestIndex);
    total += best;
  }
  const extra = readTokens.length - used.size;
  const score = total / (knownTokens.length + extra * 0.5);
  return Math.round(score * 100) / 100;
}

export function matchName(
  read: string,
  roster: readonly NamedStudent[],
  limit = 5,
): MatchResult {
  const candidates = roster
    .map((s) => ({ studentId: s.id, score: nameSimilarity(read, s) }))
    .filter((c) => c.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const [first, second] = candidates;
  if (!first) return { kind: 'none', candidates };
  const margin = first.score - (second?.score ?? 0);
  if (first.score >= SURE_SCORE && margin >= SURE_MARGIN) {
    return { kind: 'sure', studentId: first.studentId, candidates };
  }
  return { kind: 'ambiguous', candidates };
}
