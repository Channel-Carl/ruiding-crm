const fs = require('fs');
const path = require('path');
const {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  PageBreak,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} = require('docx');

const root = path.resolve(__dirname, '..', '..');
const sourcePath = path.join(__dirname, '瑞顶科研仪器CRM网站使用指导手册.md');
const outputPath = path.join(__dirname, '瑞顶科研仪器CRM网站使用指导手册.docx');
const logoPath = path.join(root, 'web', 'public', 'brand', 'reading-enviro-logo.png');

const PAGE_WIDTH = 11906;
const PAGE_HEIGHT = 16838;
const MARGIN_X = 1080;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const FONT = 'Microsoft YaHei';
const INK = '172033';
const MUTED = '5B667A';
const BLUE = '195B9B';
const GREEN = '3F7D36';
const LIGHT_BLUE = 'EDF5FC';
const LIGHT_GREEN = 'EFF6EA';
const LINE = 'D7DEE8';

const markdown = fs.readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n');
const lines = markdown.split('\n');

function textRuns(text, options = {}) {
  const runs = [];
  const tokenRegex = /(\*\*[^*]+\*\*|https?:\/\/[^\s)]+)/g;
  let cursor = 0;
  for (const match of text.matchAll(tokenRegex)) {
    if (match.index > cursor) {
      runs.push(new TextRun({ text: text.slice(cursor, match.index), ...options }));
    }
    const token = match[0];
    if (token.startsWith('**')) {
      runs.push(new TextRun({ text: token.slice(2, -2), bold: true, ...options }));
    } else {
      runs.push(
        new ExternalHyperlink({
          link: token,
          children: [new TextRun({ text: token, style: 'Hyperlink', ...options })],
        }),
      );
    }
    cursor = match.index + token.length;
  }
  if (cursor < text.length) {
    runs.push(new TextRun({ text: text.slice(cursor), ...options }));
  }
  return runs.length ? runs : [new TextRun({ text: '', ...options })];
}

function callout(text) {
  return new Paragraph({
    spacing: { before: 100, after: 180, line: 340 },
    indent: { left: 260, right: 260 },
    shading: { fill: LIGHT_BLUE, type: ShadingType.CLEAR },
    border: {
      left: { style: BorderStyle.SINGLE, size: 18, color: BLUE, space: 10 },
    },
    children: [
      new TextRun({ text: '提示  ', bold: true, color: BLUE, font: FONT, size: 21 }),
      ...textRuns(text, { color: INK, font: FONT, size: 21 }),
    ],
  });
}

function tableFromRows(rows) {
  const columnCount = Math.max(...rows.map((row) => row.length));
  const base = Math.floor(CONTENT_WIDTH / columnCount);
  const widths = Array.from({ length: columnCount }, (_, index) =>
    index === columnCount - 1 ? CONTENT_WIDTH - base * (columnCount - 1) : base,
  );
  const border = { style: BorderStyle.SINGLE, size: 4, color: LINE };
  const borders = { top: border, bottom: border, left: border, right: border };

  return new Table({
    width: { size: CONTENT_WIDTH, type: WidthType.DXA },
    columnWidths: widths,
    rows: rows.map(
      (row, rowIndex) =>
        new TableRow({
          tableHeader: rowIndex === 0,
          cantSplit: true,
          children: widths.map(
            (width, columnIndex) =>
              new TableCell({
                width: { size: width, type: WidthType.DXA },
                borders,
                margins: { top: 90, bottom: 90, left: 110, right: 110 },
                verticalAlign: VerticalAlign.CENTER,
                shading:
                  rowIndex === 0
                    ? { fill: BLUE, type: ShadingType.CLEAR }
                    : rowIndex % 2 === 0
                      ? { fill: 'F7F9FC', type: ShadingType.CLEAR }
                      : undefined,
                children: [
                  new Paragraph({
                    spacing: { after: 0, line: 300 },
                    children: textRuns(row[columnIndex] || '', {
                      font: FONT,
                      size: 19,
                      bold: rowIndex === 0,
                      color: rowIndex === 0 ? 'FFFFFF' : INK,
                    }),
                  }),
                ],
              }),
          ),
        }),
    ),
  });
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{3,}/.test(line) && line.includes('|');
}

function parseTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

const numberingConfig = [
  {
    reference: 'bullets',
    levels: [
      {
        level: 0,
        format: LevelFormat.BULLET,
        text: '•',
        alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 520, hanging: 260 } } },
      },
    ],
  },
];
for (let i = 0; i < 80; i += 1) {
  numberingConfig.push({
    reference: `numbers-${i}`,
    levels: [
      {
        level: 0,
        format: LevelFormat.DECIMAL,
        text: '%1.',
        alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 560, hanging: 300 } } },
      },
    ],
  });
}

const children = [];
let numberListIndex = -1;
let inOrderedList = false;

function addBodyParagraph(text) {
  children.push(
    new Paragraph({
      spacing: { after: 120, line: 360 },
      widowControl: true,
      children: textRuns(text, { font: FONT, size: 21, color: INK }),
    }),
  );
}

let firstBreak = lines.findIndex((line) => line.trim() === '<!-- pagebreak -->');
if (firstBreak < 0) firstBreak = 0;

const coverTitle = lines.find((line) => line.startsWith('# '))?.slice(2).trim() || '使用指导手册';
const coverMeta = lines
  .slice(1, firstBreak)
  .filter((line) => line.trim() && !line.trim().startsWith('>'))
  .map((line) => line.trim().replace(/\s{2}$/, ''));
const coverNote = lines
  .slice(1, firstBreak)
  .find((line) => line.trim().startsWith('>'))
  ?.replace(/^>\s*/, '');

children.push(
  new Paragraph({ spacing: { before: 700, after: 500 }, alignment: AlignmentType.CENTER, children: [] }),
  new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 520 },
    children: [
      new ImageRun({
        type: 'png',
        data: fs.readFileSync(logoPath),
        transformation: { width: 320, height: 99 },
        altText: { title: '瑞顶环境', description: '瑞顶环境公司标志', name: '瑞顶环境标志' },
      }),
    ],
  }),
  new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 400, after: 220 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 18, color: GREEN, space: 12 } },
    children: [new TextRun({ text: coverTitle, font: FONT, size: 42, bold: true, color: INK })],
  }),
  new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 620 },
    children: [new TextRun({ text: '业务操作 · 数据规范 · 常见问题', font: FONT, size: 23, color: BLUE })],
  }),
);

for (const line of coverMeta) {
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 90 },
      children: textRuns(line, { font: FONT, size: 20, color: MUTED }),
    }),
  );
}
if (coverNote) {
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 380, after: 80, line: 320 },
      indent: { left: 650, right: 650 },
      shading: { fill: LIGHT_GREEN, type: ShadingType.CLEAR },
      children: textRuns(coverNote, { font: FONT, size: 18, color: MUTED }),
    }),
  );
}
children.push(new Paragraph({ children: [new PageBreak()] }));

for (let i = firstBreak + 1; i < lines.length; i += 1) {
  const raw = lines[i];
  const line = raw.trim();
  if (!line) {
    inOrderedList = false;
    continue;
  }
  if (line === '<!-- pagebreak -->') {
    children.push(new Paragraph({ children: [new PageBreak()] }));
    inOrderedList = false;
    continue;
  }
  if (line === '<!-- toc -->') {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: true,
        children: [new TextRun('目录')],
      }),
      new Paragraph({
        spacing: { after: 180 },
        children: [new TextRun({ text: '打开 Word 后如页码未刷新，请右键目录并选择“更新域”。', color: MUTED, italics: true, font: FONT, size: 18 })],
      }),
      new TableOfContents('', { hyperlink: true, headingStyleRange: '1-3' }),
    );
    continue;
  }
  const heading = line.match(/^(#{2,4})\s+(.+)$/);
  if (heading) {
    const depth = heading[1].length - 1;
    children.push(
      new Paragraph({
        heading:
          depth === 1
            ? HeadingLevel.HEADING_1
            : depth === 2
              ? HeadingLevel.HEADING_2
              : HeadingLevel.HEADING_3,
        pageBreakBefore: depth === 1,
        keepWithNext: true,
        children: [new TextRun(heading[2])],
      }),
    );
    inOrderedList = false;
    continue;
  }
  if (line.startsWith('>')) {
    const quoted = [];
    while (i < lines.length && lines[i].trim().startsWith('>')) {
      quoted.push(lines[i].trim().replace(/^>\s*/, ''));
      i += 1;
    }
    i -= 1;
    children.push(callout(quoted.join(' ')));
    inOrderedList = false;
    continue;
  }
  if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
    const rows = [parseTableRow(line)];
    i += 2;
    while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim()) {
      rows.push(parseTableRow(lines[i]));
      i += 1;
    }
    i -= 1;
    children.push(tableFromRows(rows));
    children.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
    inOrderedList = false;
    continue;
  }
  const ordered = line.match(/^\d+\.\s+(.+)$/);
  if (ordered) {
    if (!inOrderedList) {
      numberListIndex += 1;
      inOrderedList = true;
    }
    children.push(
      new Paragraph({
        numbering: { reference: `numbers-${numberListIndex}`, level: 0 },
        spacing: { after: 70, line: 330 },
        children: textRuns(ordered[1], { font: FONT, size: 21, color: INK }),
      }),
    );
    continue;
  }
  const bullet = line.match(/^[-*]\s+(.+)$/);
  if (bullet) {
    children.push(
      new Paragraph({
        numbering: { reference: 'bullets', level: 0 },
        spacing: { after: 70, line: 330 },
        children: textRuns(bullet[1], { font: FONT, size: 21, color: INK }),
      }),
    );
    inOrderedList = false;
    continue;
  }

  const paragraphLines = [line.replace(/\s{2}$/, '')];
  while (i + 1 < lines.length) {
    const next = lines[i + 1].trim();
    if (
      !next ||
      next.startsWith('#') ||
      next.startsWith('>') ||
      next.startsWith('- ') ||
      next.startsWith('* ') ||
      /^\d+\.\s+/.test(next) ||
      next.startsWith('<!--') ||
      (next.includes('|') && i + 2 < lines.length && isTableSeparator(lines[i + 2]))
    ) {
      break;
    }
    paragraphLines.push(next.replace(/\s{2}$/, ''));
    i += 1;
  }
  addBodyParagraph(paragraphLines.join(' '));
  inOrderedList = false;
}

const doc = new Document({
  creator: '瑞顶环境',
  title: coverTitle,
  description: '瑞顶科研仪器 CRM 公司内部网站使用指导手册',
  subject: 'CRM 使用说明',
  keywords: '瑞顶 CRM 使用手册 客户 商机 合同 回款 设备 售后',
  numbering: { config: numberingConfig },
  settings: { updateFields: true },
  styles: {
    default: {
      document: { run: { font: FONT, size: 21, color: INK } },
    },
    paragraphStyles: [
      {
        id: 'Normal',
        name: 'Normal',
        run: { font: FONT, size: 21, color: INK },
        paragraph: { spacing: { after: 120, line: 360 } },
      },
      {
        id: 'Heading1',
        name: 'Heading 1',
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font: FONT, size: 31, bold: true, color: BLUE },
        paragraph: {
          spacing: { before: 180, after: 220 },
          outlineLevel: 0,
          border: { bottom: { style: BorderStyle.SINGLE, size: 10, color: GREEN, space: 8 } },
        },
      },
      {
        id: 'Heading2',
        name: 'Heading 2',
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font: FONT, size: 26, bold: true, color: INK },
        paragraph: { spacing: { before: 260, after: 120 }, outlineLevel: 1 },
      },
      {
        id: 'Heading3',
        name: 'Heading 3',
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font: FONT, size: 22, bold: true, color: GREEN },
        paragraph: { spacing: { before: 200, after: 100 }, outlineLevel: 2 },
      },
    ],
  },
  sections: [
    {
      properties: {
        titlePage: true,
        page: {
          size: { width: PAGE_WIDTH, height: PAGE_HEIGHT },
          margin: { top: 1080, right: MARGIN_X, bottom: 1080, left: MARGIN_X },
        },
      },
      headers: {
        first: new Header({ children: [new Paragraph('')] }),
        default: new Header({
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 5 } },
              children: [new TextRun({ text: '瑞顶科研仪器 CRM｜公司内部使用手册', font: FONT, size: 17, color: MUTED })],
            }),
          ],
        }),
      },
      footers: {
        first: new Footer({ children: [new Paragraph('')] }),
        default: new Footer({
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({ text: '内部资料  ·  第 ', font: FONT, size: 17, color: MUTED }),
                new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 17, color: MUTED }),
                new TextRun({ text: ' 页', font: FONT, size: 17, color: MUTED }),
              ],
            }),
          ],
        }),
      },
      children,
    },
  ],
});

Packer.toBuffer(doc).then((buffer) => {
  fs.writeFileSync(outputPath, buffer);
  process.stdout.write(`${outputPath}\n`);
});
