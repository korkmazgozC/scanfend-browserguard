// Blocks -> PDF (A4) with pdfkit. Text only: no images, links, forms or JavaScript in the PDF.
// The DejaVu Sans font is embedded (subset) so Turkish characters render everywhere.
import PDFDocument from 'pdfkit';
import type { Block, Column } from './blocks.js';

/** Absolute paths of the TrueType files. */
export interface ReportFonts {
  regular: string;
  bold: string;
}

export interface PdfOptions {
  fonts: ReportFonts;
  title: string;
  author: string;
  /** Footer text for page i (1-based) of n. */
  footer: (page: number, pages: number) => string;
  /** Fixed creation date (deterministic output in tests). */
  creationDate: Date;
}

const COLOR = { text: '#0f172a', muted: '#475569', accent: '#1d4ed8', line: '#cbd5e1', header: '#eef2f7' };
const MARGIN = { top: 56, bottom: 64, left: 56, right: 56 };
const CELL_PAD = 4;
const MAX_CELL = 300;

export function renderPdf(blocks: readonly Block[], o: PdfOptions): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: MARGIN,
    bufferPages: true,
    font: o.fonts.regular,
    info: { Title: o.title, Author: o.author, Creator: o.author, Producer: o.author, CreationDate: o.creationDate },
  });
  doc.registerFont('R', o.fonts.regular);
  doc.registerFont('B', o.fonts.bold);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = MARGIN.left;
  const width = doc.page.width - MARGIN.left - MARGIN.right;
  const bottom = () => doc.page.height - MARGIN.bottom;
  const ensure = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };
  const text = (s: string, font: 'R' | 'B', size: number, color: string, opts: PDFKit.Mixins.TextOptions = {}) =>
    doc.font(font).fontSize(size).fillColor(color).text(s, { width, ...opts });

  for (const b of blocks) {
    switch (b.kind) {
      case 'pagebreak':
        doc.addPage();
        break;
      case 'title':
        text(b.text, 'B', 26, COLOR.text);
        doc.moveDown(0.3);
        break;
      case 'subtitle':
        text(b.text, 'R', 13, COLOR.muted);
        doc.moveDown(0.3);
        break;
      case 'heading':
        ensure(90);
        if (doc.y > MARGIN.top + 1) doc.moveDown(1);
        text(b.text, 'B', 15, COLOR.accent);
        doc
          .moveTo(left, doc.y + 2)
          .lineTo(left + width, doc.y + 2)
          .lineWidth(1)
          .strokeColor(COLOR.accent)
          .stroke();
        doc.moveDown(0.6);
        break;
      case 'subheading':
        ensure(50);
        doc.moveDown(0.5);
        text(b.text, 'B', 11, COLOR.text);
        doc.moveDown(0.3);
        break;
      case 'paragraph':
        text(b.text, 'R', 9.5, b.muted === true ? COLOR.muted : COLOR.text);
        doc.moveDown(0.5);
        break;
      case 'facts': {
        doc.moveDown(0.8);
        for (const [label, value] of b.rows) {
          ensure(22);
          const y = doc.y;
          doc.font('R').fontSize(10).fillColor(COLOR.muted).text(label, left, y, { width: width * 0.4 });
          doc.font('B').fontSize(12).fillColor(COLOR.text).text(value, left + width * 0.4, y, { width: width * 0.6 });
          doc.x = left;
          doc.moveDown(0.4);
        }
        doc.moveDown(0.8);
        break;
      }
      case 'bullets':
        for (const item of b.items) {
          doc.font('R').fontSize(10);
          ensure(doc.heightOfString(item, { width: width - 14 }) + 4);
          const y = doc.y;
          doc.fillColor(COLOR.accent).text('•', left, y, { width: 12 });
          doc.fillColor(COLOR.text).text(item, left + 14, y, { width: width - 14 });
          doc.x = left;
          doc.moveDown(0.35);
        }
        break;
      case 'table':
        drawTable(doc, b.columns, b.rows, b.empty, left, width, bottom);
        doc.moveDown(0.6);
        break;
    }
  }

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const saved = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // writing in the margin must not add a page
    doc
      .font('R')
      .fontSize(8)
      .fillColor(COLOR.muted)
      .text(o.footer(i + 1, range.count), left, doc.page.height - MARGIN.bottom + 24, { width, align: 'center', lineBreak: false });
    doc.page.margins.bottom = saved;
  }
  doc.end();
  return done;
}

function drawTable(
  doc: PDFKit.PDFDocument,
  columns: readonly Column[],
  rows: readonly string[][],
  empty: string,
  left: number,
  width: number,
  bottom: () => number,
): void {
  if (rows.length === 0) {
    if (empty !== '') doc.font('R').fontSize(9.5).fillColor(COLOR.muted).text(empty, left, doc.y, { width });
    return;
  }
  const total = columns.reduce((s, c) => s + c.width, 0);
  const widths = columns.map((c) => (c.width / total) * width);
  const xs = widths.map((_, i) => left + widths.slice(0, i).reduce((s, w) => s + w, 0));
  const cellHeight = (cells: readonly string[], font: 'R' | 'B') => {
    doc.font(font).fontSize(9);
    return Math.max(...cells.map((c, i) => doc.heightOfString(c.slice(0, MAX_CELL), { width: (widths[i] ?? 0) - 2 * CELL_PAD }))) + 2 * CELL_PAD;
  };
  const drawRow = (cells: readonly string[], font: 'R' | 'B', fill: string | null) => {
    const h = cellHeight(cells, font);
    const y = doc.y;
    if (fill !== null) doc.rect(left, y, width, h).fillColor(fill).fill();
    doc.font(font).fontSize(9).fillColor(COLOR.text);
    cells.forEach((c, i) => {
      doc.text(c.slice(0, MAX_CELL), (xs[i] ?? left) + CELL_PAD, y + CELL_PAD, {
        width: (widths[i] ?? 0) - 2 * CELL_PAD,
        align: columns[i]?.align ?? 'left',
      });
    });
    doc
      .moveTo(left, y + h)
      .lineTo(left + width, y + h)
      .lineWidth(0.5)
      .strokeColor(COLOR.line)
      .stroke();
    doc.x = left;
    doc.y = y + h;
  };
  const headers = columns.map((c) => c.header);
  const headerHeight = cellHeight(headers, 'B');
  if (doc.y + headerHeight + cellHeight(rows[0] ?? [], 'R') > bottom()) doc.addPage();
  drawRow(headers, 'B', COLOR.header);
  for (const r of rows) {
    if (doc.y + cellHeight(r, 'R') > bottom()) {
      doc.addPage();
      drawRow(headers, 'B', COLOR.header);
    }
    drawRow(r, 'R', null);
  }
}
