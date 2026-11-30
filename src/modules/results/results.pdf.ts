import type { PublicDisclosure } from '../../db/schema/index.js';
import {
  MARKS_MINT_MARK_HEIGHT,
  MARKS_MINT_MARK_JPEG_BASE64,
  MARKS_MINT_MARK_WIDTH,
} from './brand-logo.js';
import { chromeScale, densityScale, layoutScale } from './result-pdf-density.js';

export interface ResultPdfEvaluation {
  type: string;
  fullMarks: number;
  obtained: number | null;
}

export interface ResultPdfSubject {
  name: string;
  fullMarks: number;
  obtained: number | null;
  grade: string | null;
  outcome: string;
  includedInAggregate?: boolean;
  evaluations?: ResultPdfEvaluation[];
}

export interface ResultPdfGradeBand {
  grade: string;
  minPercentage: number;
  maxPercentage: number;
}

export interface ResultPdfInput {
  schoolName: string;
  schoolMotto?: string | null;
  branchName?: string | null;
  trustName?: string | null;
  affiliatedBoard?: string | null;
  registrationNumber?: string | null;
  udiseCode?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  district?: string | null;
  block?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  reportType?: 'EXAM' | 'OVERALL';
  examinationName: string;
  academicYearName: string;
  className: string;
  studentName: string;
  rollNumber: string;
  dateOfBirth?: string | null;
  guardianName?: string | null;
  address?: string | null;
  subjects: ResultPdfSubject[];
  totalObtained: number;
  totalFull: number;
  percentage: number;
  grade: string | null;
  resultStatus: string;
  rank: number | null;
  publishedDate: string | null;
  gradeBands?: ResultPdfGradeBand[];
  disclosure: PublicDisclosure;
  requestId: string;
}

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 36;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

/**
 * MarksMint lockup in the white foot of every A4 result page. The symbol is
 * the only image; "MarksMint" is drawn as Helvetica-Bold so the wordmark stays
 * vector-sharp instead of being baked into a raster logo.
 */
const BRAND_ICON_HEIGHT = 28;
const BRAND_ICON_WIDTH = BRAND_ICON_HEIGHT * (MARKS_MINT_MARK_WIDTH / MARKS_MINT_MARK_HEIGHT);
const BRAND_ICON_Y = 16;
const BRAND_GAP = 5;
const BRAND_WORD_SIZE = 14.5;
const BRAND_WORD_BASELINE = 35.5;
const BRAND_TAG_SIZE = 3.4;
const BRAND_TAG_BASELINE = 25;
const BRAND_TAG_TRACKING = 1;
const BRAND_NAVY = '0 0.22 0.451';
const BRAND_TEAL = '0.004 0.635 0.62';

const TEAL = '0.059 0.463 0.431';
const TEAL_DARK = '0.043 0.353 0.329';
const TEAL_LIGHT = '0.91 0.97 0.96';
const NAVY = '0.06 0.12 0.21';
const WHITE = '1 1 1';
const LIGHT = '0.97 0.98 0.99';
const BORDER = '0.82 0.86 0.92';
/** Print-safe branch chip: light fill, dark ink (no gradient dependency). */
const BRANCH_CHIP = '0.93 0.94 1';
const BRANCH_INK = '0.19 0.18 0.49';
const MUTED = '0.42 0.48 0.55';
const SUCCESS = '0.06 0.45 0.27';
const DANGER = '0.7 0.15 0.15';
const AMBER = '0.706 0.333 0.035';
const AMBER_DARK = '0.573 0.251 0.055';

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function ascii(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/[^\x20-\x7E]/g, '?');
}

function escapePdfText(value: string | null | undefined): string {
  return ascii(value)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function fit(value: string | null | undefined, maxChars: number): string {
  const clean = ascii(value).replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 1) return clean.slice(0, maxChars);
  return `${clean.slice(0, maxChars - 1)}.`;
}

function dashValue(value: string | null | undefined): string {
  const clean = ascii(value).replace(/\s+/g, ' ').trim();
  return clean || '-';
}

/** Return a sanitised value only when one is available, so its label can be hidden. */
function presentValue(value: string | null | undefined): string | null {
  const clean = ascii(value).replace(/\s+/g, ' ').trim();
  return clean || null;
}

function approximateWidth(value: string, size: number, bold = false): number {
  return ascii(value).length * size * (bold ? 0.56 : 0.52);
}

/** Point size rounded to one decimal, as used by the PDF content stream. */
function pt(value: number, scale: number): number {
  return Math.round(value * scale * 10) / 10;
}

function text(
  stream: string[],
  x: number,
  y: number,
  size: number,
  value: string | null | undefined,
  font = 'F1',
  rgb = NAVY,
): void {
  stream.push(`BT\n${rgb} rg /${font} ${size} Tf ${x} ${y} Td (${escapePdfText(value)}) Tj\nET`);
}

function rightText(
  stream: string[],
  rightX: number,
  y: number,
  size: number,
  value: string | null | undefined,
  font = 'F1',
  rgb = NAVY,
): void {
  const clean = ascii(value);
  text(stream, rightX - approximateWidth(clean, size, font === 'F2'), y, size, clean, font, rgb);
}

function centerText(
  stream: string[],
  centerX: number,
  y: number,
  size: number,
  value: string | null | undefined,
  font = 'F1',
  rgb = NAVY,
): void {
  const clean = ascii(value);
  text(stream, centerX - approximateWidth(clean, size, font === 'F2') / 2, y, size, clean, font, rgb);
}

function rect(
  stream: string[],
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  stroke?: string,
  strokeWidth = 0.6,
): void {
  stream.push(`${fill} rg\n${x} ${y} ${width} ${height} re f`);
  if (stroke) {
    stream.push(`${stroke} RG ${strokeWidth} w\n${x} ${y} ${width} ${height} re S`);
  }
}

function rule(
  stream: string[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke = BORDER,
  strokeWidth = 0.6,
): void {
  stream.push(`${stroke} RG ${strokeWidth} w\n${x1} ${y1} m ${x2} ${y2} l S`);
}

function circle(
  stream: string[],
  cx: number,
  cy: number,
  radius: number,
  stroke: string,
  strokeWidth = 1,
): void {
  const k = radius * 0.5523;
  stream.push(
    `${stroke} RG ${strokeWidth} w\n` +
    `${cx - radius} ${cy} m ` +
    `${cx - radius} ${cy + k} ${cx - k} ${cy + radius} ${cx} ${cy + radius} c ` +
    `${cx + k} ${cy + radius} ${cx + radius} ${cy + k} ${cx + radius} ${cy} c ` +
    `${cx + radius} ${cy - k} ${cx + k} ${cy - radius} ${cx} ${cy - radius} c ` +
    `${cx - k} ${cy - radius} ${cx - radius} ${cy - k} ${cx - radius} ${cy} c S`,
  );
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '-';
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return ascii(value);
  return `${day} ${MONTHS[month - 1] ?? ''} ${year}`.trim();
}

function initials(value: string | null | undefined, max = 2): string {
  const words = ascii(value).split(/\s+/).filter((word) => /[A-Za-z]/.test(word));
  if (words.length === 0) return 'MM';
  return words
    .slice(0, max)
    .map((word) => word[0]!.toUpperCase())
    .join('');
}

function statusLabel(outcome: string | null | undefined): string {
  const value = ascii(outcome).toUpperCase();
  if (value === 'ABSENT') return 'ABSENT';
  if (value === 'EXEMPT' || value === 'EXEMPTED') return 'EXEMPT';
  return 'PRESENT';
}

const EVALUATION_ORDER: Record<string, number> = {
  WRITTEN: 0,
  ORAL: 1,
  THEORY: 2,
  PRACTICAL: 3,
  INTERNAL: 4,
  TOTAL: 5,
  OTHER: 6,
};

function evaluationLabel(type: string | null | undefined): string {
  const value = ascii(type).toUpperCase();
  const labels: Record<string, string> = {
    WRITTEN: 'Written',
    ORAL: 'Oral',
    THEORY: 'Theory',
    PRACTICAL: 'Practical',
    INTERNAL: 'Internal',
    TOTAL: 'Total',
    OTHER: 'Other',
  };
  return labels[value] ?? (value.charAt(0) + value.slice(1).toLowerCase());
}

function numberLabel(value: number | null | undefined): string {
  return value === null || value === undefined ? '-' : String(value);
}

export function buildResultPdf(data: ResultPdfInput): Buffer {
  const pages: string[][] = [];
  let stream: string[] = [];
  let y = 0;

  function beginPage(continued: boolean): void {
    stream = [];
    pages.push(stream);
    y = continued ? 752 : 606;

    // The branch label is a compact identifier, never a separate heading. Keep
    // it on the school-name line and shrink the name only when needed so the
    // chip cannot overlap the logo, name or the address strip.
    const branchLabel = fit(data.branchName, 24);
    const chipWidth = branchLabel ? approximateWidth(branchLabel, 8, true) + 12 : 0;
    let schoolName = fit(data.schoolName.toUpperCase(), 54);
    while (
      schoolName.length > 2 &&
      approximateWidth(schoolName, 15, true) + chipWidth > CONTENT_WIDTH - 24
    ) {
      schoolName = fit(schoolName, schoolName.length - 1);
    }
    const addressLine = [
      data.addressLine1,
      data.addressLine2,
      data.block,
      data.city,
      data.district,
      data.state,
      data.postalCode,
      data.country,
    ]
      .map((part) => ascii(part).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(', ');
    const udiseCode = presentValue(data.udiseCode);
    const badges = [
      `Run by ${dashValue(data.trustName)}`,
      `Board ${dashValue(data.affiliatedBoard)}`,
      `Reg. no. ${dashValue(data.registrationNumber)}`,
      ...(udiseCode ? [`UDISE ${udiseCode}`] : []),
    ].join('    ');

    rect(stream, MARGIN, 773, CONTENT_WIDTH, 52, TEAL);
    text(stream, MARGIN + 10, 807, 15, schoolName, 'F2', WHITE);
    if (branchLabel) {
      const chipX = MARGIN + 10 + approximateWidth(schoolName, 15, true) + 7;
      rect(stream, chipX, 803, chipWidth, 11, BRANCH_CHIP);
      text(stream, chipX + 5, 806, 8, branchLabel, 'F2', BRANCH_INK);
    }
    if (!continued) {
      text(stream, MARGIN + 10, 792, 7.2, fit(addressLine, 112), 'F1', '0.85 0.98 0.95');
      text(stream, MARGIN + 10, 780, 7, fit(badges, 116), 'F1', '0.85 0.98 0.95');
    } else {
      text(stream, MARGIN + 10, 791, 7.5, 'OFFICIAL ACADEMIC RECORD  /  CONTINUED', 'F1', '0.85 0.98 0.95');
    }

    if (continued) {
      text(
        stream,
        MARGIN,
        758,
        8.5,
        `${fit(data.studentName, 40)}  |  Roll ${data.rollNumber}  |  ${data.className}`,
        'F1',
        MUTED,
      );
      rule(stream, MARGIN, 752, PAGE_WIDTH - MARGIN, 752, BORDER, 0.8);
      return;
    }

    rect(stream, MARGIN, 746, CONTENT_WIDTH, 22, TEAL_LIGHT, BORDER, 0.6);
    const reportLabel =
      data.reportType === 'OVERALL'
        ? 'OVERALL (ANNUAL)'
        : ascii(data.examinationName).toUpperCase() || 'EXAMINATION';
    text(stream, MARGIN + 10, 753, 9.5, `PROGRESS REPORT  /  ${reportLabel}`, 'F2', TEAL_DARK);
    rightText(
      stream,
      PAGE_WIDTH - MARGIN - 10,
      753,
      7.8,
      `SESSION ${data.academicYearName}  |  ISSUED ${formatDate(data.publishedDate)}`,
      'F1',
      MUTED,
    );

    drawStudentParticulars();
  }

  function ensureSpace(needed: number): void {
    if (y - needed < 112) beginPage(true);
  }

  function sectionTitle(title: string): void {
    ensureSpace(28);
    rect(stream, MARGIN, y - 18, CONTENT_WIDTH, 18, TEAL);
    text(stream, MARGIN + 9, y - 12.5, 8.5, title, 'F2', WHITE);
    y -= 22;
  }

  function drawStudentParticulars(): void {
    rect(stream, MARGIN, 620, CONTENT_WIDTH, 88, LIGHT, BORDER, 0.8);
    text(stream, MARGIN + 10, 700, 8, 'STUDENT PARTICULARS', 'F2', TEAL_DARK);
    rule(stream, MARGIN + 10, 696, PAGE_WIDTH - MARGIN - 10, 696, BORDER, 0.6);

    const rows: Array<{ label: string; value: string | null | undefined; max: number }> = [
      { label: 'STUDENT NAME', value: data.studentName, max: 25 },
      { label: 'CLASS & SECTION', value: data.className, max: 18 },
      { label: 'ROLL NUMBER', value: data.rollNumber, max: 18 },
      { label: 'PARENT / GUARDIAN', value: data.guardianName, max: 18 },
      { label: 'DATE OF BIRTH', value: data.dateOfBirth ? formatDate(data.dateOfBirth) : '-', max: 18 },
      { label: 'ADDRESS', value: data.address, max: 42 },
    ];

    const columns = [
      { x: MARGIN + 10, valueX: MARGIN + 108, items: rows.slice(0, 3) },
      { x: 312, valueX: 405, items: rows.slice(3, 5) },
    ];
    columns.forEach((column) => {
      column.items.forEach((item, index) => {
        const rowY = 683 - index * 17;
        text(stream, column.x, rowY, 7.5, item.label, 'F2', MUTED);
        text(stream, column.valueX, rowY, 9, fit(item.value, item.max), 'F1', NAVY);
      });
    });
    text(stream, 312, 649, 7.5, 'ADDRESS', 'F2', MUTED);
    text(stream, 405, 649, 9, fit(data.address, 18), 'F1', NAVY);

    const photoX = PAGE_WIDTH - MARGIN - 52;
    rect(stream, photoX, 634, 46, 54, WHITE, BORDER, 0.7);
    circle(stream, photoX + 23, 661, 15, BORDER, 0.7);
    centerText(stream, photoX + 23, 657, 10, initials(data.studentName), 'F2', MUTED);
    centerText(stream, photoX + 23, 638, 6.5, 'PHOTO', 'F1', MUTED);
  }

  beginPage(false);

  const showMarks = data.disclosure.showSubjectMarks;
  const showGrade = data.disclosure.showGrade;

  const evaluationTypes = Array.from(
    new Set(data.subjects.flatMap((subject) => (subject.evaluations ?? []).map((item) => item.type))),
  ).sort(
    (a, b) =>
      (EVALUATION_ORDER[ascii(a).toUpperCase()] ?? 99) -
        (EVALUATION_ORDER[ascii(b).toUpperCase()] ?? 99) ||
      evaluationLabel(a).localeCompare(evaluationLabel(b)),
  );
  // Sparse records change the main table's vertical rhythm, not the type
  // size. The school band, particulars and footer stay at their base size.
  const density = densityScale(
    data.subjects.length + evaluationTypes.length + (data.reportType === 'OVERALL' ? 1 : 0),
  );
  const textScale = chromeScale(density);
  const subjectRowHeight = 17 * layoutScale(density, data.subjects.length, 8);
  const rowBaseline = subjectRowHeight * 0.6;
  const summaryHeight = 58 * Math.min(1.25, density);

  const groupTypes = [...evaluationTypes, 'TOTAL'];
  const numericStart = 168;
  const numericEnd = 398;
  const subWidth = (numericEnd - numericStart) / (groupTypes.length * 2);
  const evalRight = numericStart + evaluationTypes.length * 2 * subWidth;
  const subCenter = (index: number): number => numericStart + (index + 0.5) * subWidth;
  const groupCenter = (groupIndex: number): number =>
    numericStart + (groupIndex * 2 + 1) * subWidth;

  function evaluationOf(subject: ResultPdfSubject, type: string): ResultPdfEvaluation | undefined {
    return (subject.evaluations ?? []).find(
      (item) => ascii(item.type).toUpperCase() === ascii(type).toUpperCase(),
    );
  }

  function subjectTableHeader(): void {
    rect(stream, MARGIN, y - 30, CONTENT_WIDTH, 30, TEAL_DARK);
    if (evaluationTypes.length > 0) {
      rect(stream, numericStart, y - 15, evalRight - numericStart, 15, TEAL);
    }
    rect(stream, evalRight, y - 15, numericEnd - evalRight, 15, AMBER);
    rect(stream, evalRight, y - 30, numericEnd - evalRight, 15, AMBER_DARK);
    rule(stream, MARGIN, y - 15, PAGE_WIDTH - MARGIN, y - 15, '0.32 0.44 0.54', 0.5);

    text(stream, MARGIN + 9, y - 18, pt(8, textScale), 'SUBJECT', 'F2', WHITE);
    groupTypes.forEach((type, groupIndex) => {
      centerText(
        stream,
        groupCenter(groupIndex),
        y - 10,
        pt(8, textScale),
        type === 'TOTAL' ? 'TOTAL' : evaluationLabel(type),
        'F2',
        WHITE,
      );
    });
    if (showGrade) centerText(stream, 445, y - 18, pt(8, textScale), 'GRADE', 'F2', WHITE);
    centerText(stream, 525, y - 18, pt(8, textScale), 'STATUS', 'F2', WHITE);

    groupTypes.forEach((type, groupIndex) => {
      centerText(stream, subCenter(groupIndex * 2), y - 24, pt(7.2, textScale), type === 'TOTAL' ? 'FULL' : 'F.M.', 'F1', WHITE);
      centerText(stream, subCenter(groupIndex * 2 + 1), y - 24, pt(7.2, textScale), type === 'TOTAL' ? 'OBT.' : 'O.M.', 'F1', WHITE);
    });
    y -= 32;
  }

  if (showMarks) {
    ensureSpace(28 + 32 + subjectRowHeight);
    sectionTitle('SUBJECT PERFORMANCE');
    subjectTableHeader();

    data.subjects.forEach((subject, index) => {
      if (y - subjectRowHeight < 112) {
        beginPage(true);
        subjectTableHeader();
      }
      if (index % 2 === 1) {
        rect(stream, MARGIN, y - subjectRowHeight + 1, CONTENT_WIDTH, subjectRowHeight, LIGHT);
      }
      const subjectName = fit(
        `${subject.name}${subject.includedInAggregate === false ? ' (excl.)' : ''}`,
        38,
      );
      text(stream, MARGIN + 9, y - rowBaseline, 8.7, subjectName, 'F2', NAVY);
      groupTypes.forEach((type, groupIndex) => {
        const evaluation = type === 'TOTAL' ? undefined : evaluationOf(subject, type);
        const full = type === 'TOTAL' ? subject.fullMarks : evaluation?.fullMarks;
        const obtained = type === 'TOTAL' ? subject.obtained : evaluation?.obtained;
        const total = type === 'TOTAL';
        centerText(
          stream,
          subCenter(groupIndex * 2),
          y - rowBaseline,
          8.3,
          numberLabel(full),
          total ? 'F2' : 'F1',
          total ? AMBER_DARK : NAVY,
        );
        centerText(
          stream,
          subCenter(groupIndex * 2 + 1),
          y - rowBaseline,
          8.3,
          numberLabel(obtained),
          total ? 'F2' : 'F1',
          total ? AMBER_DARK : NAVY,
        );
      });
      if (showGrade) centerText(stream, 445, y - rowBaseline, 8.7, fit(subject.grade ?? '-', 6), 'F2', TEAL);
      const outcome = statusLabel(subject.outcome);
      centerText(
        stream,
        525,
        y - rowBaseline,
        8.2,
        outcome,
        'F2',
        outcome === 'PRESENT' ? SUCCESS : DANGER,
      );
      rule(stream, MARGIN, y - subjectRowHeight, PAGE_WIDTH - MARGIN, y - subjectRowHeight, '0.91 0.93 0.96', 0.4);
      y -= subjectRowHeight;
    });
    y -= 8;
  } else {
    ensureSpace(36);
    rect(stream, MARGIN, y - 30, CONTENT_WIDTH, 30, LIGHT, BORDER, 0.6);
    centerText(stream, PAGE_WIDTH / 2, y - 18, 9, 'Subject-wise details are withheld for this publication.', 'F2', MUTED);
    y -= 36;
  }

  const summaryLabelY = y - summaryHeight * 0.31;
  const summaryValueY = y - summaryHeight * 0.67;
  ensureSpace(summaryHeight + 8);
  rect(stream, MARGIN, y - summaryHeight, CONTENT_WIDTH, summaryHeight, LIGHT, BORDER, 0.8);
  const dividerXs = [MARGIN + 130, MARGIN + 260, MARGIN + 390];
  dividerXs.forEach((x) => rule(stream, x, y - summaryHeight + 6, x, y - 6, BORDER, 0.6));

  const summaryCells: Array<{ label: string; value: string; color?: string }> = [
    { label: 'MARKS SECURED', value: `${data.totalObtained} / ${data.totalFull}`, color: TEAL_DARK },
    { label: 'PERCENTAGE', value: `${data.percentage.toFixed(2)}%`, color: TEAL_DARK },
    { label: 'FINAL GRADE', value: showGrade ? data.grade ?? '-' : '-', color: TEAL_DARK },
    {
      label: 'CLASS RANK',
      value: data.disclosure.showRank && data.rank ? `#${data.rank}` : '-',
      color: TEAL_DARK,
    },
  ];
  summaryCells.forEach((cell, index) => {
    const cellX = MARGIN + index * 130;
    centerText(stream, cellX + 65, summaryLabelY, 7.5, cell.label, 'F2', MUTED);
    centerText(stream, cellX + 65, summaryValueY, 13, cell.value, 'F2', cell.color ?? NAVY);
  });
  y -= summaryHeight + 10;

  if (data.gradeBands && data.gradeBands.length > 0) {
    const bands = [...data.gradeBands]
      .sort((a, b) => b.minPercentage - a.minPercentage)
      .map((band) => `${band.grade}: ${band.minPercentage}-${band.maxPercentage}`)
      .join('    ');
    ensureSpace(30);
    text(stream, MARGIN, y, 8, 'GRADE KEY', 'F2', TEAL_DARK);
    text(stream, MARGIN, y - 12, 7.8, fit(bands, 108), 'F1', MUTED);
    y -= 26;
  }

  pages.forEach((pageStream, index) => {
    rule(pageStream, MARGIN, 94, PAGE_WIDTH - MARGIN, 94, BORDER, 0.6);
    text(
      pageStream,
      MARGIN,
      80,
      7.2,
      `Verified academic record  |  Issued ${formatDate(data.publishedDate)}  |  ${data.requestId}`,
      'F1',
      MUTED,
    );
    rightText(
      pageStream,
      PAGE_WIDTH - MARGIN,
      80,
      7.2,
      `MarksMint  |  Page ${index + 1} of ${pages.length}`,
      'F1',
      MUTED,
    );

    // Icon + live dual-colour wordmark, centered in the white strip below the
    // footer text. Only the icon is an image.
    const wordWidth = approximateWidth('MarksMint', BRAND_WORD_SIZE, true);
    const lockupWidth = BRAND_ICON_WIDTH + BRAND_GAP + wordWidth;
    const iconX = (PAGE_WIDTH - lockupWidth) / 2;
    const textX = iconX + BRAND_ICON_WIDTH + BRAND_GAP;

    pageStream.push('q');
    pageStream.push(`${BRAND_ICON_WIDTH} 0 0 ${BRAND_ICON_HEIGHT} ${iconX} ${BRAND_ICON_Y} cm`);
    pageStream.push('/Im1 Do');
    pageStream.push('Q');

    const marksWidth = approximateWidth('Marks', BRAND_WORD_SIZE, true);
    text(pageStream, textX, BRAND_WORD_BASELINE, BRAND_WORD_SIZE, 'Marks', 'F2', BRAND_NAVY);
    text(
      pageStream,
      textX + marksWidth,
      BRAND_WORD_BASELINE,
      BRAND_WORD_SIZE,
      'Mint',
      'F2',
      BRAND_TEAL,
    );
    pageStream.push(
      `BT\n${MUTED} rg /F2 ${BRAND_TAG_SIZE} Tf ${BRAND_TAG_TRACKING} Tc ` +
        `${textX} ${BRAND_TAG_BASELINE} Td (ACADEMIC RECORDS) Tj 0 Tc\nET`,
    );
  });

  const pageCount = pages.length;
  const fontStart = 3 + pageCount * 2;
  const imageObjectNumber = fontStart + 3;
  const objects: string[] = [];

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = Array.from({ length: pageCount }, (_, index) => `${3 + index} 0 R`).join(' ');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);

  for (let index = 0; index < pageCount; index += 1) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /Font << /F1 ${fontStart} 0 R /F2 ${fontStart + 1} 0 R /F3 ${fontStart + 2} 0 R >> ` +
        `/XObject << /Im1 ${imageObjectNumber} 0 R >> >> ` +
        `/Contents ${3 + pageCount + index} 0 R >>`,
    );
  }

  for (let index = 0; index < pageCount; index += 1) {
    const pageContent = pages[index]!.join('\n');
    objects.push(`<< /Length ${Buffer.byteLength(pageContent, 'latin1')} >>\nstream\n${pageContent}\nendstream`);
  }

  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');

  const brandMarkJpeg = Buffer.from(MARKS_MINT_MARK_JPEG_BASE64, 'base64');
  objects.push(
    `<< /Type /XObject /Subtype /Image /Width ${MARKS_MINT_MARK_WIDTH} /Height ${MARKS_MINT_MARK_HEIGHT} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${brandMarkJpeg.length} >>\n` +
      `stream\n${brandMarkJpeg.toString('latin1')}\nendstream`,
  );

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  let body = '';
  const offsets: number[] = [];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(header + body, 'latin1'));
    body += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const startXref = Buffer.byteLength(header + body, 'latin1');
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (const offset of offsets) {
    xref.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`;
  return Buffer.from(header + body + xref.join('') + trailer, 'latin1');
}
