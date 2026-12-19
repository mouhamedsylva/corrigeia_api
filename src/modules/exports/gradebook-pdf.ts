import PDFDocument from 'pdfkit';
import {
  describeRow,
  frenchNumber,
  type Gradebook,
  percent,
  sheetDetails,
} from './gradebook-view.js';

const MARGIN = 48;
const ROW_HEIGHT = 20;
const WIDTH = 595.28 - 2 * MARGIN;
const BLUE = '#1F3A5F';
const GREY = '#5B6573';
const LINE = '#D5DBE3';

interface Column {
  title: string;
  width: number;
  align: 'left' | 'center' | 'right';
}

/** A4 mark sheet: the marks, the statistics, the success rate of each question. */
export function gradebookPdf(book: Gradebook): Promise<Buffer> {
  const { assessment, rows, stats, questions } = book;
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    bufferPages: true,
    info: { Title: `Relevé de notes : ${assessment.title}` },
  });
  const done = collect(doc);

  doc.font('Helvetica-Bold').fontSize(18).fillColor(BLUE);
  doc.text(assessment.title, MARGIN, MARGIN, { width: WIDTH });
  doc.font('Helvetica').fontSize(11).fillColor(GREY);
  doc.text(sheetDetails(book), { width: WIDTH });
  doc.moveDown(1);

  table(
    doc,
    [
      { title: 'N°', width: 32, align: 'right' },
      { title: 'Nom', width: 140, align: 'left' },
      { title: 'Prénom', width: 140, align: 'left' },
      {
        title: `Note / ${frenchNumber(assessment.maxScore)}`,
        width: 77,
        align: 'right',
      },
      { title: 'Remarque', width: WIDTH - 389, align: 'left' },
    ],
    rows.map((r, i) => [
      String(i + 1),
      r.lastName,
      r.firstName,
      r.score === null ? '' : frenchNumber(r.score),
      describeRow(r),
    ]),
  );

  title(doc, 'Statistiques de la classe');
  table(
    doc,
    ['Moyenne', 'Médiane', 'Min.', 'Max.', 'Ont la moyenne'].map((t) => ({
      title: t,
      width: WIDTH / 5,
      align: 'center' as const,
    })),
    [
      [
        frenchNumber(stats.mean),
        frenchNumber(stats.median),
        frenchNumber(stats.min),
        frenchNumber(stats.max),
        percent(stats.passRate),
      ],
    ],
  );
  doc.font('Helvetica').fontSize(9).fillColor(GREY);
  doc.text(
    `Calculées sur ${stats.count} copie(s) validée(s), pour ${stats.students} élève(s).`,
    MARGIN,
    doc.y + 6,
    { width: WIDTH },
  );

  if (stats.count > 0 && questions.length > 0) {
    title(doc, 'Réussite par question');
    table(
      doc,
      [
        { title: 'Question', width: WIDTH - 200, align: 'left' },
        { title: 'Points', width: 100, align: 'right' },
        { title: 'Réussite', width: 100, align: 'right' },
      ],
      questions.map((q) => [
        q.label,
        frenchNumber(q.maxPoints),
        percent(q.successRate),
      ]),
    );
  }

  numberPages(doc);
  doc.end();
  return done;
}

function title(doc: PDFKit.PDFDocument, text: string) {
  // Keeps a title with at least two rows of its table.
  if (doc.y + 5 * ROW_HEIGHT > bottom(doc)) doc.addPage();
  else doc.y += 22;
  doc.font('Helvetica-Bold').fontSize(13).fillColor(BLUE);
  doc.text(text, MARGIN, doc.y, { width: WIDTH });
  doc.y += 6;
}

/** Simple table; the header is repeated on each page. */
function table(
  doc: PDFKit.PDFDocument,
  columns: readonly Column[],
  rows: readonly string[][],
) {
  const line = (cells: readonly string[], font: string, color: string) => {
    const y = doc.y;
    let x = MARGIN;
    doc.font(font).fontSize(10).fillColor(color);
    columns.forEach((column, i) => {
      doc.text(cells[i] ?? '', x + 4, y + 5, {
        width: column.width - 8,
        height: ROW_HEIGHT - 8,
        align: column.align,
        ellipsis: true,
        lineBreak: true,
      });
      x += column.width;
    });
    doc.y = y + ROW_HEIGHT;
    doc
      .moveTo(MARGIN, doc.y)
      .lineTo(MARGIN + WIDTH, doc.y)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke();
  };
  const head = () =>
    line(
      columns.map((c) => c.title),
      'Helvetica-Bold',
      BLUE,
    );

  head();
  for (const row of rows) {
    if (doc.y + ROW_HEIGHT > bottom(doc)) {
      doc.addPage();
      head();
    }
    line(row, 'Helvetica', '#111111');
  }
}

const bottom = (doc: PDFKit.PDFDocument) => doc.page.height - MARGIN;

function numberPages(doc: PDFKit.PDFDocument) {
  const { start, count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    // Written inside the bottom margin: without this, PDFKit would add a page.
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor(GREY);
    doc.text(
      `CorrigeIA — page ${i + 1} / ${count}`,
      MARGIN,
      doc.page.height - 32,
      { width: WIDTH, align: 'center', lineBreak: false },
    );
  }
}

function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}
