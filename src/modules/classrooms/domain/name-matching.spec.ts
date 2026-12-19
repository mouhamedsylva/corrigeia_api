import { matchName, nameSimilarity, normalizeName } from './name-matching.js';

const roster = [
  { id: 'awa', firstName: 'Awa', lastName: 'Diop' },
  { id: 'aminata', firstName: 'Aminata', lastName: 'Diop' },
  { id: 'moussa', firstName: 'Moussa', lastName: 'Ndiaye' },
  { id: 'fatou', firstName: 'Fatou Bintou', lastName: 'Sène' },
];

describe('normalizeName', () => {
  it('drops accents, case and punctuation', () => {
    expect(normalizeName('  SÈNE, Fatou-Bintou ')).toEqual([
      'sene',
      'fatou',
      'bintou',
    ]);
  });
});

describe('nameSimilarity', () => {
  it('ignores word order and case', () => {
    expect(nameSimilarity('DIOP Awa', roster[0]!)).toBe(1);
  });
  it('tolerates a typo', () => {
    expect(nameSimilarity('Mousa Ndiay', roster[2]!)).toBeGreaterThan(0.8);
  });
});

describe('matchName', () => {
  it('is sure for an exact name', () => {
    const result = matchName('Moussa NDIAYE', roster);
    expect(result).toMatchObject({ kind: 'sure', studentId: 'moussa' });
  });

  it('matches a compound first name without accents', () => {
    expect(matchName('fatou bintou sene', roster)).toMatchObject({
      kind: 'sure',
      studentId: 'fatou',
    });
  });

  it('is ambiguous when only an initial is given for two Diop', () => {
    const result = matchName('A. Diop', roster);
    expect(result.kind).toBe('ambiguous');
    expect(
      result.candidates
        .map((c) => c.studentId)
        .slice(0, 2)
        .sort(),
    ).toEqual(['aminata', 'awa']);
  });

  it('returns none for an unknown name', () => {
    expect(matchName('Ibrahima Fall', roster).kind).toBe('none');
  });
});
