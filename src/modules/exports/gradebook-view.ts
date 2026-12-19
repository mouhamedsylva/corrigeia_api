import type { GradebookService } from '../grading/gradebook.service.js';

export type Gradebook = Awaited<ReturnType<GradebookService['get']>>;

const STATUS = {
  absent: 'Pas de copie',
  pending: 'À corriger',
  to_review: 'À valider',
  validated: '',
} as const;

export const describeRow = (row: Gradebook['rows'][number]): string =>
  STATUS[row.status];

/** "2026-12-10" → "10/12/2026" */
const frenchDate = (iso: string) => iso.split('-').reverse().join('/');

/** e.g. "Mathématiques — 4e B — 10/12/2026" */
export const sheetDetails = ({ assessment }: Gradebook): string =>
  [
    assessment.subject,
    assessment.classroom,
    assessment.heldOn && frenchDate(assessment.heldOn),
  ]
    .filter(Boolean)
    .join(' — ');

/** 12.5 → "12,5" */
export const frenchNumber = (value: number | null): string =>
  value === null ? '—' : String(value).replace('.', ',');

export const percent = (value: number | null): string =>
  value === null ? '—' : `${Math.round(value * 100)} %`;

/** File name without characters that a file system would refuse. */
export function fileName(book: Gradebook, extension: string): string {
  const name = `Notes ${book.assessment.classroom} ${book.assessment.title}`
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${name}.${extension}`;
}
