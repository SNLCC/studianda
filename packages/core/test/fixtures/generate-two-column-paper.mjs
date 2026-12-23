import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';

/**
 * 重新生成 two-column-paper.pdf：全部为合成占位文本，使用 PDF 标准字体
 * （Helvetica 不嵌入字形），不包含任何第三方论文、个人数据或专有字体。
 * 运行：node packages/core/test/fixtures/generate-two-column-paper.mjs
 */
const pdf = await PDFDocument.create();
const bodyFont = await pdf.embedFont(StandardFonts.Helvetica);
const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
const PAGE = [595, 842];
const LEFT = 56;
const RIGHT = 306;
const COL_WIDTH = 236;

const sections = [
  ['I. INTRODUCTION', 'Placeholder introduction text for two-column layout and heading merge tests.'],
  ['II. RELATED WORK', 'Placeholder related-work text for two-column layout and heading merge tests.'],
  ['III. METHODOLOGY', 'Placeholder methodology text for two-column layout and heading merge tests.'],
  ['IV. SYSTEM OVERVIEW', 'Placeholder system-overview text for two-column layout and heading merge tests.'],
  ['V. EXPERIMENTAL RESULTS', 'Placeholder results text for two-column layout and heading merge tests.'],
  ['VI. DISCUSSION', 'Placeholder discussion text for two-column layout and heading merge tests.'],
  ['VII. LIMITATIONS', 'Placeholder limitations text for two-column layout and heading merge tests.'],
  ['VIII. CONCLUSION', 'Placeholder conclusion text for two-column layout and heading merge tests.']
];

function wrap(text, font, size, width) {
  const words = text.split(/\s+/);
  const out = [];
  let line = '';
  for (const word of words) {
    const next = line ? line + ' ' + word : word;
    if (font.widthOfTextAtSize(next, size) > width && line) {
      out.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
}

function drawColumn(page, x, yStart, entries) {
  let y = yStart;
  for (const [heading, text] of entries) {
    page.drawText(heading, { x, y, size: 12, font: boldFont });
    y -= 17;
    for (const line of wrap(text, bodyFont, 10, COL_WIDTH)) {
      page.drawText(line, { x, y, size: 10, font: bodyFont });
      y -= 13;
    }
    y -= 9;
  }
  return y;
}

const first = pdf.addPage(PAGE);
let y = 790;
first.drawText('A Sample Two-Column Academic Paper', { x: LEFT, y, size: 16, font: boldFont });
y -= 24;
first.drawText('Author One, Author Two, and Author One', { x: LEFT, y, size: 10, font: bodyFont });
y -= 14;
first.drawText('Department of Sample Studies, Example University', { x: LEFT, y, size: 10, font: bodyFont });
y -= 22;
for (const line of [
  'Abstract—This synthetic document demonstrates a two-column academic layout. It is',
  'intended solely for automated parser tests and contains only placeholder text.',
  'Index Terms—sample fixture, two-column layout, parser regression.'
]) {
  first.drawText(line, { x: LEFT, y, size: 9, font: bodyFont });
  y -= 12;
}
y -= 14;
for (const line of wrap(
  'This file is synthetic test data: no third-party paper text, figures, personal data or proprietary fonts are included. It exists to make heading-merge and two-column parsing tests reproducible in a clean clone.',
  bodyFont,
  10,
  480
)) {
  first.drawText(line, { x: LEFT, y, size: 10, font: bodyFont });
  y -= 13;
}
drawColumn(first, LEFT, y - 24, sections.slice(0, 2));
drawColumn(first, RIGHT, y - 24, sections.slice(2, 4));

const second = pdf.addPage(PAGE);
second.drawText('[3] Placeholder top-margin reference for layout tests. 2026.', {
  x: LEFT,
  y: 818,
  size: 9,
  font: bodyFont
});
drawColumn(second, LEFT, 780, sections.slice(4, 6));
const rightEnd = drawColumn(second, RIGHT, 780, sections.slice(6, 8));
second.drawText('REFERENCES', { x: RIGHT, y: rightEnd - 12, size: 12, font: boldFont });
second.drawText('Placeholder reference entry for layout tests. 2026.', {
  x: RIGHT,
  y: rightEnd - 30,
  size: 10,
  font: bodyFont
});

const bytes = await pdf.save();
writeFileSync(new URL('./two-column-paper.pdf', import.meta.url), bytes);
console.log('generated two-column-paper.pdf', bytes.byteLength, 'bytes');
