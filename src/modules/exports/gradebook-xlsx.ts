import type { Row } from 'write-excel-file/node';
import writeXlsxFile from 'write-excel-file/node';
import { describeRow, type Gradebook, sheetDetails } from './gradebook-view.js';

const header = (value: string) =>
  ({ value, fontWeight: 'bold', backgroundColor: '#E8EEF7' }) as const;

/** Excel workbook: the marks, then the statistics. Cells are real numbers, ready for formulas. */
export function gradebookXlsx(book: Gradebook): Promise<Buffer> {
  const { assessment, rows, stats, questions } = book;

  const marks: Row[] = [
    [{ value: assessment.title, fontWeight: 'bold', fontSize: 14 }],
    [sheetDetails(book)],
    [],
    ['N°', 'Nom', 'Prénom', `Note / ${assessment.maxScore}`, 'Remarque'].map(
      header,
    ),
    ...rows.map((r, i) => [
      i + 1,
      r.lastName,
      r.firstName,
      r.score === null
        ? null
        : { value: r.score, type: Number, format: '0.00' },
      describeRow(r),
    ]),
  ];

  const number = (value: number | null) =>
    value === null ? '—' : { value, type: Number, format: '0.00' };
  const rate = (value: number | null) =>
    value === null ? '—' : { value, type: Number, format: '0%' };
  const statistics: Row[] = [
    [header('Classe'), header('')],
    ['Élèves', stats.students],
    ['Copies validées', stats.count],
    ['Sans copie', stats.absent],
    ['À valider', stats.toValidate],
    ['Moyenne', number(stats.mean)],
    ['Médiane', number(stats.median)],
    ['Note la plus basse', number(stats.min)],
    ['Note la plus haute', number(stats.max)],
    ['Élèves ayant la moyenne', rate(stats.passRate)],
    [],
    ['Question', 'Points', 'Réussite'].map(header),
    ...questions.map((q) => [q.label, q.maxPoints, rate(q.successRate)]),
  ];

  return writeXlsxFile([
    {
      sheet: 'Notes',
      data: marks,
      stickyRowsCount: 4,
      columns: [
        { width: 6 },
        { width: 24 },
        { width: 24 },
        { width: 12 },
        { width: 18 },
      ],
    },
    {
      sheet: 'Statistiques',
      data: statistics,
      columns: [{ width: 28 }, { width: 12 }, { width: 12 }],
    },
  ]).toBuffer();
}
