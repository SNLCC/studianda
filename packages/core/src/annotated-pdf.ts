import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  StandardFonts,
  decodePDFRawStream,
  degrees,
  rgb,
  type PDFPage
} from 'pdf-lib';
import {
  AI_LABEL_TEXT,
  annotationQuoteText,
  annotationSegmentsOf,
  buildAiMetadataJson,
  markdownPlainText,
  readAnnotationSegments,
  type AnnotationRecord,
  type AnnotationSegment
} from '@studianda/shared';

export interface AnnotatedPdfUnplacedDetail {
  id: string;
  page: number | null;
  reason: string;
  detail: string;
}

/** `buildAnnotatedPdf` 的可注入依赖（AI 移除后暂无注入项，保留类型以兼容调用方）。 */
export interface AnnotatedPdfOptions {}

export interface AnnotatedPdfResult {
  bytes: Uint8Array;
  placed: number;
  unplaced: number;
  unplacedReasons: Record<string, number>;
  /** 写入副本的批注按 style 计数（可选字段，兼容旧调用方）。 */
  byStyle?: Record<string, number>;
  /** 前 50 条未写入明细（不含正文），便于界面如实说明原因。 */
  unplacedDetails?: AnnotatedPdfUnplacedDetail[];
  /** 一句给用户看的中文结论；不含原文或批注文字。 */
  message?: string;
  /** 这份 PDF 里带 /Rotate 的页码（1 基）。 */
  pagesWithRotation?: number[];
  /** 非致命提示（例如 AIGC 元数据/页角标写入失败）；不含正文，便于调用方如实告知用户。 */
  warnings?: string[];
}

const COLORS: Record<string, [number, number, number]> = {
  yellow: [0.922, 0.78, 0.263],
  green: [0.455, 0.729, 0.416],
  blue: [0.4, 0.667, 0.859],
  pink: [0.898, 0.549, 0.675],
  purple: [0.69, 0.514, 0.824],
  orange: [0.937, 0.667, 0.341]
};
const DEFAULT_COLOR = COLORS.yellow!;
const KNOWN_STYLES = new Set(['highlight', 'underline', 'margin', 'region', 'page']);
const NOTE_SIZE = 20;
const NOTE_GAP = 8;
const POPUP_WIDTH = 320;
const POPUP_HEIGHT = 160;
const POPUP_GAP = 8;
const TITLE = '勘读 · Studianda';
const DETAIL_LIMIT = 50;

/**
 * 文件级失败（加密/损坏/占用/读写失败）统一包成中文：server 的 409 映射靠
 * `/未改动|写入|打开|占用|加密|锁定/` 识别，pdf-lib 的英文原文会漏判成 400。
 * 参数/批注级错误（某一条写不进去）仍按 unplaced 如实统计，不抛异常。
 */
const EXPORT_FAILURE_PREFIX = '导出批注 PDF 失败：原文件未改动';

function exportFailureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  if (lower.includes('encrypt') || lower.includes('password')) {
    return '文件已加密，无法写入批注副本';
  }
  if (
    lower.includes('no pdf header') ||
    lower.includes('invalid pdf') ||
    lower.includes('unexpected') ||
    lower.includes('parse')
  ) {
    return 'PDF 文件损坏或不是有效 PDF';
  }
  if (lower.includes('enoent') || lower.includes('no such file')) {
    return '找不到原文件';
  }
  if (
    lower.includes('eacces') ||
    lower.includes('eperm') ||
    lower.includes('ebusy') ||
    lower.includes('locked') ||
    lower.includes('permission')
  ) {
    return '文件被占用或没有读写权限';
  }
  return message.trim().slice(0, 200) || '无法读取或写入 PDF';
}

/** 把文件级失败包成中文错误；参数/内部错误仍走原样抛出。 */
function fileLevelExportError(error: unknown): Error {
  const wrapped = new Error(`${EXPORT_FAILURE_PREFIX}（${exportFailureReason(error)}）`);
  wrapped.name = 'AnnotatedPdfExportError';
  return wrapped;
}

/** 给用户看的未写入原因（REASON_TEXT）。 */
const REASON_TEXT: Record<string, string> = {
  rotated_page: '页面有旋转，归一化坐标与 PDF 用户空间对不上，未写入副本，请核对',
  page_out_of_range: '页码超出这份 PDF 的页数',
  invalid_page: '页码不是有效数字',
  invalid_rect: '批注位置无效（不是 0..1 内的矩形）',
  empty_annotation: '批注没有文字内容，便签没有正文可写',
  write_failed: '写入这一条时出错，已跳过'
};

interface VisibleBox {
  left: number;
  bottom: number;
  width: number;
  height: number;
}

type PdfRect = [number, number, number, number];

/** 一条批注在某一页的全部段（同页多段合并成一条原生批注）。 */
interface AnnotationPageGroup {
  /** 1 基页码。 */
  page: number;
  segments: AnnotationSegment[];
  /** 该页全部段的归一化矩形，按段顺序拼接。 */
  rects: number[][];
  /** 该页全部段的原文，段间缺口用「……」标出。 */
  quote: string;
}

/** 已通过全部校验、可以写入的页组及其页面上下文。 */
interface PageGroupPlan {
  group: AnnotationPageGroup;
  /** 0 基页索引。 */
  pageIndex: number;
  page: PDFPage;
  box: VisibleBox;
  /** 已按 0..1 严格校验的矩形（导出直接使用）。 */
  rects: PdfRect[];
}

function toHex(content: string): PDFHexString {
  return PDFHexString.fromText(content.slice(0, 4000));
}

/** 归一化矩形数组校验：四个有限数字、左上/右下有序、落在 0..1 内；坏数据返回 null。 */
function normalizedRectsOf(parsed: unknown): PdfRect[] | null {
  if (!Array.isArray(parsed)) return null;
  const rects: PdfRect[] = [];
  for (const item of parsed) {
    if (!Array.isArray(item) || item.length !== 4) return null;
    const values = item as unknown[];
    if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) return null;
    const [x0, y0, x1, y1] = values as [number, number, number, number];
    if (!(0 <= x0 && x0 < x1 && x1 <= 1 && 0 <= y0 && y0 < y1 && y1 <= 1)) return null;
    rects.push([x0, y0, x1, y1]);
  }
  return rects;
}

/** 把 rects 字符串解析成 0..1 的归一化矩形；坏数据返回 null（这一条不写入）。 */
function rectsOf(raw: string): PdfRect[] | null {
  if (!raw || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return normalizedRectsOf(parsed);
}

/**
 * 把一条批注的段按页分组：同一页的多段合并成该页一条原生批注，跨页则一页一条。
 *
 * 页组按页码升序（阅读顺序），同页内按段顺序拼 rects 与 quote，保证跨页批注的
 * 「续 N/M」与阅读顺序一致。旧数据/无 segments 时恒为单段单组，行为与改动前一致。
 */
function pageGroupsOf(segments: AnnotationSegment[]): AnnotationPageGroup[] {
  const byPage = new Map<number, AnnotationSegment[]>();
  for (const segment of segments) {
    const existing = byPage.get(segment.page);
    if (existing) existing.push(segment);
    else byPage.set(segment.page, [segment]);
  }
  return [...byPage.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([page, pageSegments]) => ({
      page,
      segments: pageSegments,
      rects: pageSegments.flatMap((segment) => segment.rects),
      quote: annotationQuoteText(pageSegments)
    }));
}

/** 老数据的 style 可能是空串或未知值：有位置按高亮、没位置按整页便签。 */
function effectiveStyle(style: string, rects: PdfRect[]): string {
  const value = style.trim().toLowerCase();
  if (KNOWN_STYLES.has(value)) return value;
  return rects.length > 0 ? 'highlight' : 'page';
}

function pageNumberOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  return null;
}

/**
 * 用户批注/笔记正文：存储是 Markdown（`**加粗**`、`# 标题` 等），写进 PDF 原生批注前
 * 清成纯文本，否则阅读器的注释面板会原样显示 Markdown 标记。原文 quote 是 PDF 原文，保持不动。
 */
function commentText(annotation: AnnotationRecord): string {
  return markdownPlainText(annotation.content ?? '').trim();
}

/** AI 生成的批注在正文里加显式提示。 */
function aiPrefixed(annotation: AnnotationRecord, text: string): string {
  if (annotation.origin !== 'ai' || !text) return text;
  return `【${AI_LABEL_TEXT}】${text}`;
}

/**
 * 页组正文：原文用该页组自己的段 quote（同页多段已用「……」拼好），批注文字每页都带。
 * 跨页时开头加「（续 N/M）」，阅读器注释列表里能看出这是同一条批注的不同页；
 * 单段批注 continuation 为空串，输出与原 `noteText` 完全一致。
 */
function pageGroupText(quote: string, content: string, continuation: string): string {
  if (quote && content) return `${continuation}原文：${quote}\n\n批注：${content}`;
  if (quote) return `${continuation}原文：${quote}`;
  // 只有批注文字时不加「批注：」前缀，与改动前 /Contents 的口径一致（/RC 才加）。
  return content ? `${continuation}${content}` : '';
}

/** 归一化页码的 /Rotate 角度；读不出来按"旋转未知"返回 null。 */
function rotationOf(page: PDFPage): number | null {
  try {
    const rotation = page.getRotation();
    const angle = rotation.type === 'degrees' ? rotation.angle : (rotation.angle * 180) / Math.PI;
    const normalized = Math.round(angle) % 360;
    return normalized < 0 ? normalized + 360 : normalized;
  } catch {
    return null;
  }
}

/** 页面可见区域：用 CropBox（与 pdfium get_size 一致），坏页面框返回 null。 */
function visibleBoxOf(page: PDFPage): VisibleBox | null {
  try {
    const crop = page.getCropBox();
    const { x, y, width, height } = crop;
    if (![x, y, width, height].every((value) => Number.isFinite(value))) return null;
    if (width <= 0 || height <= 0) return null;
    return { left: x, bottom: y, width, height };
  } catch {
    return null;
  }
}

/** 归一化矩形（左上原点）→ PDF 用户空间 [left, bottom, right, top]。 */
function pdfRect(box: VisibleBox, rect: PdfRect): PdfRect {
  const [x0, y0, x1, y1] = rect;
  return [
    box.left + x0 * box.width,
    box.bottom + (1 - y1) * box.height,
    box.left + x1 * box.width,
    box.bottom + (1 - y0) * box.height
  ];
}

function quadPoints(rect: PdfRect): number[] {
  const [left, bottom, right, top] = rect;
  return [left, top, right, top, left, bottom, right, bottom];
}

function noteRect(box: VisibleBox): PdfRect {
  return [
    box.left + box.width - NOTE_GAP - NOTE_SIZE,
    box.bottom + box.height - NOTE_GAP - NOTE_SIZE,
    box.left + box.width - NOTE_GAP,
    box.bottom + box.height - NOTE_GAP
  ];
}

/**
 * 段落批注（margin）的便签锚点。
 *
 * PDF 没有「段落批注」这种原生标注类型，最接近的做法仍是用 /Text 便签，但把它锚定在
 * 段落首行右侧的页边距内，而不是永远画在页面右上角。有 rects 时用第一行（段落首行）
 * 的 PDF 矩形定位；没有 rects 时由调用方回退到右上角 noteRect()。
 * 返回值始终是页面内的正尺寸矩形。
 */
function anchoredNoteRect(box: VisibleBox, line: PdfRect): PdfRect {
  const pageRight = box.left + box.width;
  const pageTop = box.bottom + box.height;
  const maxLeft = Math.max(box.left, pageRight - NOTE_GAP - NOTE_SIZE);
  const left = Math.min(Math.max(line[2] + NOTE_GAP, box.left), maxLeft);
  const maxBottom = Math.max(box.bottom, pageTop - NOTE_GAP - NOTE_SIZE);
  const bottom = Math.min(Math.max(line[3] - NOTE_SIZE, box.bottom), maxBottom);
  return [left, bottom, left + NOTE_SIZE, bottom + NOTE_SIZE];
}

/**
 * /Popup 弹出框：优先贴在命中区域右侧；右边放不下就挪到左侧，再不行贴页面边缘，
 * 始终是页面内一个正尺寸矩形（部分阅读器对越界/零尺寸 popup 直接不显示）。
 */
function popupRect(box: VisibleBox, bounds: PdfRect): PdfRect {
  const pageLeft = box.left;
  const pageBottom = box.bottom;
  const pageRight = box.left + box.width;
  const pageTop = box.bottom + box.height;
  const width = Math.min(POPUP_WIDTH, box.width);
  const height = Math.min(POPUP_HEIGHT, box.height);
  let left = bounds[2] + POPUP_GAP;
  if (left + width > pageRight) left = bounds[0] - POPUP_GAP - width;
  if (left < pageLeft) left = Math.max(pageLeft, pageRight - width);
  let bottom = bounds[3] - height;
  if (bottom < pageBottom) bottom = pageBottom;
  if (bottom + height > pageTop) bottom = Math.max(pageBottom, pageTop - height);
  return [left, bottom, Math.min(left + width, pageRight), Math.min(bottom + height, pageTop)];
}

/** annotation.created（ISO 或 SQLite 的 UTC 时间串）→ PDF 日期 D:YYYYMMDDHHmmss；解析失败返回 null。 */
function pdfDateOf(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  // SQLite CURRENT_TIMESTAMP 是 "YYYY-MM-DD HH:MM:SS"（UTC，无时区标记），先转成 ISO 再按 UTC 解析。
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw)
    ? raw.replace(' ', 'T')
    : raw;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
  const time = Date.parse(hasZone ? normalized : `${normalized}Z`);
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  const pad = (part: number): string => String(part).padStart(2, '0');
  return `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(
    date.getUTCHours()
  )}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

/**
 * /T、/NM、/M、/CreationDate：阅读器注释列表里的作者、唯一名与时间。
 * 跨页批注会拆成多条原生批注，/NM 必须唯一：首条保持原 id，后续加 #2、#3 后缀。
 */
function identityOf(annotation: AnnotationRecord, suffix = ''): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    T: toHex(TITLE),
    NM: toHex(suffix ? `${annotation.id}${suffix}` : annotation.id)
  };
  const date = pdfDateOf(annotation.created ?? '');
  if (date) {
    fields.M = toHex(date);
    fields.CreationDate = toHex(date);
  }
  return fields;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** /RC 简单 XHTML 富文本：段落与 /Contents 的「原文 / 批注」一致；无文字返回 null。 */
function richTextOf(annotation: AnnotationRecord, quote: string, continuation = ''): string | null {
  const content = commentText(annotation);
  const paragraphs: string[] = [];
  if (annotation.origin === 'ai' && (quote || content)) paragraphs.push(`【${AI_LABEL_TEXT}】`);
  if (quote) paragraphs.push(`原文：${quote}`);
  if (content) paragraphs.push(`批注：${content}`);
  if (paragraphs.length === 0) return null;
  // 跨页时 /RC 文本开头同样带「（续 N/M）」；单段批注 continuation 为空，输出不变。
  if (continuation) paragraphs[0] = `${continuation}${paragraphs[0]}`;
  const html = paragraphs
    .map((paragraph) => `<p>${escapeXml(paragraph).replace(/\r?\n/g, '<br />')}</p>`)
    .join('');
  return `<body xmlns="http://www.w3.org/1999/xhtml">${html}</body>`;
}

function messageOf(
  placed: number,
  unplaced: number,
  total: number,
  reasons: Record<string, number>
): string {
  if (!total) return '这份文献还没有批注；已生成一份未改动的副本，原文件未改动。';
  if (!unplaced) return `已把 ${placed} 条批注写入副本；原文件未改动。`;
  const detail = Object.entries(reasons)
    .map(([key, count]) => `${REASON_TEXT[key] ?? key} ${count} 条`)
    .join('、');
  if (placed) {
    return `已写入 ${placed} 条批注；${unplaced} 条未写入（${detail}）；原文件未改动。`;
  }
  return `没有批注能写入副本：${unplaced} 条未写入（${detail}）；原文件未改动。`;
}

/** 文件信息字典里是否已有任何形式的 AIGC/旧版 AI 生成标记（键名按 PDF 规范大小写敏感，但兼容常见变体）。 */
function infoDictHasAigcMarker(info: PDFDict): boolean {
  for (const key of info.keys()) {
    const name = key.toString();
    if (/^\/+aigc$/i.test(name) || /^\/+aigenerated$/i.test(name)) return true;
  }
  return false;
}

/** 读取 Catalog /Metadata 的 XMP 文本；解码失败返回空串（不影响后续导出）。 */
function xmpMetadataText(pdf: PDFDocument): string {
  let metadata: unknown;
  try {
    metadata = pdf.catalog.lookup(PDFName.of('Metadata'));
  } catch {
    return '';
  }
  if (!metadata) return '';
  let bytes: Uint8Array | null = null;
  try {
    if (metadata instanceof PDFRawStream) bytes = decodePDFRawStream(metadata).decode();
    else if (metadata instanceof PDFStream) bytes = metadata.getContents();
  } catch {
    try { bytes = (metadata as PDFStream).getContents(); } catch { bytes = null; }
  }
  if (!bytes) return '';
  try {
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return Buffer.from(bytes).toString('utf8');
  }
}

/**
 * 文件级是否已有 AI 生成合成标识。除 Info 字典的键外，还要看 Catalog /Metadata 的 XMP：
 * 第三方工具可能只在 XMP 写 AIGC Label/ContentProducer，若只看 Info 就会写出第二份文件级标识。
 * 这里只读不清理；取证宜宽不宜窄，命中任一形式即原样保留整个文件。
 */
function hasExistingFileLevelAigcMarker(pdf: PDFDocument): boolean {
  const infoRef = pdf.context.trailerInfo.Info;
  if (infoRef) {
    try {
      if (infoDictHasAigcMarker(pdf.context.lookup(infoRef, PDFDict))) return true;
    } catch {
      // Info 损坏/不是字典时继续检查 XMP；不阻断导出。
    }
  }
  const xmp = xmpMetadataText(pdf);
  return /aigc/i.test(xmp) || /contentproducer|produceid/i.test(xmp);
}

/**
 * 在导出副本的文档信息里写入 AIGC 元数据。
 *
 * ContentProducer/ContentPropagator 是本机导出工具 Studianda，
 * ProduceID/PropagateID 是本次本地导出记录编号；字段语义为项目自定义，
 * 不代表备案名称或上游生成任务编号。
 *
 * 只在实际写入了 AI 批注后调用；已有任意文件级 AIGC 标识（Info 或 XMP）时原样保留，
 * 不覆盖、不追加第二份。没有 Info 字典时新建一个，避免元数据因缺字典而丢失。
 * 返回是否新写入了元数据。
 */
function appendAigcMetadata(pdf: PDFDocument): boolean {
  if (hasExistingFileLevelAigcMarker(pdf)) return false;
  const context = pdf.context;
  let info: PDFDict;
  if (context.trailerInfo.Info) {
    info = context.lookup(context.trailerInfo.Info, PDFDict);
  } else {
    info = context.obj({});
    context.trailerInfo.Info = context.register(info);
  }
  // 默认的「时间戳 + 随机后缀」是本次本地导出记录编号（不是内容级稳定编号，也不是上游生成任务编号）。
  const payload = buildAiMetadataJson();
  info.set(PDFName.of('AIGC'), PDFHexString.fromText(payload));
  return true;
}

/** 生成带批注的 PDF 副本；原文件字节不改。文件级失败包成中文 409 话术。 */
export async function buildAnnotatedPdf(
  original: Uint8Array | null | undefined,
  annotations: AnnotationRecord[],
  options: AnnotatedPdfOptions = {}
): Promise<AnnotatedPdfResult> {
  if (!original || !(original instanceof Uint8Array) || original.byteLength === 0) {
    throw fileLevelExportError(new Error('没有读到原文件内容'));
  }
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(original, { updateMetadata: false });
  } catch (error) {
    throw fileLevelExportError(error);
  }
  const context = pdf.context;
  const pages = pdf.getPages();
  const reasons: Record<string, number> = {};
  const byStyle: Record<string, number> = {};
  const unplacedDetails: AnnotatedPdfUnplacedDetail[] = [];
  let placed = 0;
  let unplaced = 0;
  /** 写入过 AI 批注的页（0 基）：导出副本在这些页角上加「AI」角标。 */
  const aiPlacedPages = new Set<number>();
  /** 非致命提示（例如隐式标识写入失败）；不含用户正文。 */
  const warnings: string[] = [];

  /** 把一个已登记的间接对象追加进页面 /Annots。 */
  const appendAnnot = (pageIndex: number, ref: PDFRef): void => {
    const page = pages[pageIndex];
    if (!page) throw new Error('page');
    const existing = page.node.lookup(PDFName.of('Annots'));
    if (existing instanceof PDFArray) existing.push(ref);
    else page.node.set(PDFName.of('Annots'), context.obj([ref]));
  };

  /** 从页面 /Annots 里移除一条批注：写入中途失败时回滚，不留下半条跨页批注。 */
  const removeAnnot = (pageIndex: number, ref: PDFRef): void => {
    const page = pages[pageIndex];
    if (!page) return;
    const existing = page.node.lookup(PDFName.of('Annots'));
    if (!(existing instanceof PDFArray)) return;
    for (let index = existing.size() - 1; index >= 0; index -= 1) {
      if (existing.get(index) === ref) existing.remove(index);
    }
  };

  /**
   * 写一条 /Text 便签（整页/段落/无位置批注）；返回登记的批注引用，供写入失败时回滚。
   * 跨页纯标记组可能没有文字：此时不写 Contents/RC，只留便签图标（与高亮的纯标记一致）。
   */
  const writeTextNote = (
    plan: PageGroupPlan,
    color: [number, number, number],
    text: string,
    rc: string | null,
    identity: Record<string, unknown>
  ): PDFRef => {
    // 段落批注：PDF 没有原生「段落批注」类型，带 rects 时把 /Text 便签锚在段落首行
    // 右侧页边距内（最接近的原生效果）；page 批注或没有 rects 时才回退右上角。
    const anchor =
      plan.rects.length > 0 ? anchoredNoteRect(plan.box, pdfRect(plan.box, plan.rects[0]!)) : null;
    // 字段顺序与改动前保持一致（单段批注的输出逐字节兼容依赖它）。
    const dictionary: Record<string, unknown> = {
      Type: 'Annot',
      Subtype: 'Text',
      Rect: anchor ?? noteRect(plan.box)
    };
    if (text) dictionary.Contents = toHex(text);
    dictionary.C = color;
    dictionary.Name = 'Note';
    dictionary.F = 4;
    // Edge/PDFium 及部分阅读器按 /P 把批注挂到页面上；缺了它个别阅读器会忽略批注。
    dictionary.P = plan.page.ref;
    Object.assign(dictionary, identity);
    if (rc) dictionary.RC = toHex(rc);
    const ref = context.register(
      context.obj(dictionary as unknown as Parameters<typeof context.obj>[0])
    );
    appendAnnot(plan.pageIndex, ref);
    return ref;
  };

  /**
   * 写一条高亮 / 下划线批注（有文字时含 /Popup）；返回登记的批注引用，供写入失败时回滚。
   */
  const writeMark = (
    plan: PageGroupPlan,
    style: string,
    color: [number, number, number],
    text: string,
    rc: string | null,
    identity: Record<string, unknown>
  ): PDFRef[] => {
    // 高亮 / 下划线 / 区域框选：该页**全部** rects 合成一条标注的 /QuadPoints
    // （只用 rects[0] 会让多行高亮缺段）。
    const converted = plan.rects.map((rect) => pdfRect(plan.box, rect));
    const bounds: PdfRect = [
      Math.min(...converted.map((rect) => rect[0])),
      Math.min(...converted.map((rect) => rect[1])),
      Math.max(...converted.map((rect) => rect[2])),
      Math.max(...converted.map((rect) => rect[3]))
    ];
    const quad = converted.flatMap((rect) => quadPoints(rect));
    const subtype = style === 'underline' ? 'Underline' : 'Highlight';
    const dictionary: Record<string, unknown> = {
      Type: 'Annot',
      Subtype: subtype,
      Rect: bounds,
      QuadPoints: quad,
      C: color,
      CA: subtype === 'Underline' ? 0.8 : 0.4,
      F: 4,
      // 原生批注应带 /P 页面引用；Edge/PDFium 等按它确认批注归属页。
      P: plan.page.ref
    };
    Object.assign(dictionary, identity);
    if (text) {
      dictionary.Contents = toHex(text);
      if (rc) dictionary.RC = toHex(rc);
    }
    // 有文字时补一个 /Popup 弹出批注：批注 /Popup 指向它、它 /Parent 回指批注，
    // 两者都登记进页面 /Annots。缺了它，很多阅读器只会画出高亮/下划线，点开没有内容。
    const markRef = context.register(
      context.obj(dictionary as unknown as Parameters<typeof context.obj>[0])
    );
    if (text) {
      const popupRef = context.register(
        context.obj({
          Type: 'Annot',
          Subtype: 'Popup',
          Rect: popupRect(plan.box, bounds),
          Open: false,
          Parent: markRef,
          // popup 同样需要 /P；页面 /Annots 里也保留它（PDF 规范要求页面上所有批注都在 /Annots 中）。
          P: plan.page.ref
        } as unknown as Parameters<typeof context.obj>[0])
      );
      context.lookup(markRef, PDFDict).set(PDFName.of('Popup'), popupRef);
      appendAnnot(plan.pageIndex, markRef);
      appendAnnot(plan.pageIndex, popupRef);
      return [markRef, popupRef];
    }
    appendAnnot(plan.pageIndex, markRef);
    return [markRef];
  };

  const skip = (annotation: AnnotationRecord, reason: string, detail: string): void => {
    unplaced += 1;
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    if (unplacedDetails.length < DETAIL_LIMIT) {
      unplacedDetails.push({
        id: annotation.id,
        page: pageNumberOf(annotation.page),
        reason,
        detail
      });
    }
  };

  const pagesWithRotation: number[] = [];
  pages.forEach((page, index) => {
    const rotation = rotationOf(page);
    if (rotation) pagesWithRotation.push(index + 1);
  });

  for (const annotation of annotations) {
    // 段是导出位置与原文的唯一来源：没有 segments 的旧数据由 annotationSegmentsOf 合成单段。
    const segments = annotationSegmentsOf(annotation);
    // 只有「存储的 segments 有效且非空」才按段拆页。segments 为空/坏数据时
    // annotationSegmentsOf 会回退旧字段，此时仍按旧口径严格校验 annotation.rects，
    // 不能改用段解析的宽松回退，否则旧数据的 invalid_rect 判定会丢。
    const storedSegments = readAnnotationSegments(annotation.segments ?? '');
    const fromSegments = storedSegments !== null && storedSegments.length > 0;
    const groups = pageGroupsOf(segments);

    // 先把所有页组校验一遍再写：跨页批注只要有一页无效就整条不写，避免半条落进副本。
    const plans: PageGroupPlan[] = [];
    let failure: { reason: string; detail: string } | null = null;
    for (const group of groups) {
      // 旧数据沿用 annotation.page（无效页码仍要报 invalid_page）；段数据用该段自己的页码。
      const pageNumber = fromSegments ? pageNumberOf(group.page) : pageNumberOf(annotation.page);
      if (pageNumber === null) {
        failure = { reason: 'invalid_page', detail: '页码字段不是整数' };
        break;
      }
      if (pageNumber < 1 || pageNumber > pages.length) {
        failure = {
          reason: 'page_out_of_range',
          detail: `第 ${pageNumber} 页不在 1..${pages.length} 之间`
        };
        break;
      }
      const page = pages[pageNumber - 1]!;
      const rotation = rotationOf(page);
      if (rotation === null) {
        failure = {
          reason: 'rotated_page',
          detail: `第 ${pageNumber} 页的旋转信息无法读取，无法确认坐标方向`
        };
        break;
      }
      // 旋转页的归一化坐标来自"视觉方向"，与 PDF 用户空间对不上，硬画会错位：
      // 不写入，如实计入 unplaced。
      if (rotation !== 0) {
        failure = {
          reason: 'rotated_page',
          detail: `第 ${pageNumber} 页旋转了 ${rotation}°，归一化坐标无法可靠映射`
        };
        break;
      }
      const box = visibleBoxOf(page);
      if (!box) {
        failure = { reason: 'write_failed', detail: `第 ${pageNumber} 页的页面尺寸不合法` };
        break;
      }
      // 段矩形已由存储层严格解析；这里按导出口径再过一遍，任一页组的 rect 坏了整条不写。
      // 旧数据仍校验 annotation.rects，与改动前完全一致（含 invalid_rect 判定）。
      const rects = fromSegments ? normalizedRectsOf(group.rects) : rectsOf(annotation.rects ?? '');
      if (rects === null) {
        failure = { reason: 'invalid_rect', detail: '位置数据不是 0..1 内的有效矩形' };
        break;
      }
      plans.push({ group, pageIndex: pageNumber - 1, page, box, rects });
    }
    if (failure) {
      skip(annotation, failure.reason, failure.detail);
      continue;
    }

    // placed / byStyle 仍按「一条批注」计一次：跨页拆成多条原生批注也只是同一条。
    const style = effectiveStyle(
      annotation.style ?? '',
      plans.flatMap((plan) => plan.rects)
    );
    const color = COLORS[(annotation.color ?? '').trim().toLowerCase()] ?? DEFAULT_COLOR;
    const content = commentText(annotation);
    const groupCount = plans.length;
    const prepared = plans.map((plan, index) => {
      // 跨页时每页正文都标「续 N/M」，/Contents 与 /RC 开头一致。
      const continuation = groupCount > 1 ? `（续 ${index + 1}/${groupCount}）` : '';
      // /NM 必须唯一：第一条保持原 id，后续页组加 #2、#3 后缀（仍 toHex）。
      const identity = identityOf(annotation, index > 0 ? `#${index + 1}` : '');
      const text = aiPrefixed(annotation, pageGroupText(plan.group.quote, content, continuation));
      return { plan, continuation, identity, text };
    });

    // 单页组保留旧口径：便签路径没有文字时按 empty_annotation 整条跳过，不写空白便签。
    // 跨页批注没有任何文字时按「纯标记」处理（不写 Contents/RC/Popup），与高亮纯标记一致。
    if (groupCount === 1) {
      const only = prepared[0]!;
      const isNoteStyle = style === 'page' || style === 'margin' || only.plan.rects.length === 0;
      if (isNoteStyle && !only.text) {
        skip(annotation, 'empty_annotation', '没有原文也没有批注文字');
        continue;
      }
    }

    const written: Array<{ pageIndex: number; ref: PDFRef }> = [];
    try {
      for (const item of prepared) {
        const { plan } = item;
        const rc = richTextOf(annotation, plan.group.quote, item.continuation);
        // 整页批注、段落侧线，以及"有文字但没位置"的批注：写成便签（Text）。
        if (style === 'page' || style === 'margin' || plan.rects.length === 0) {
          written.push({
            pageIndex: plan.pageIndex,
            ref: writeTextNote(plan, color, item.text, rc, item.identity)
          });
          continue;
        }
        written.push(
          ...writeMark(plan, style, color, item.text, rc, item.identity).map((ref) => ({
            pageIndex: plan.pageIndex,
            ref
          }))
        );
      }
    } catch (error) {
      // 写入中途失败：撤掉这条批注已追加过的对象，整条按 unplaced 计一次，
      // 不让「半条跨页批注」留在副本里还被误计为 placed。
      for (const entry of written) removeAnnot(entry.pageIndex, entry.ref);
      skip(annotation, 'write_failed', `写入时出错（${errorName(error)}）`);
      continue;
    }
    placed += 1;
    // AI 批注写到的每一页都要加页角标识（跨页时可能多页）。
    if (annotation.origin === 'ai') {
      for (const plan of plans) aiPlacedPages.add(plan.pageIndex);
    }
    byStyle[style] = (byStyle[style] ?? 0) + 1;
  }

  // 只有实际写入了至少一条 AI 批注，导出副本才含 AI 生成内容：
  // 此时才写文件级自写 AIGC 元数据，避免全部 AI 批注都因越界/失败未写入时仍误标 Label=1。
  // 已有第三方 AIGC（Info 或 XMP）时原样保留，不覆盖、不追加第二份。
  if (aiPlacedPages.size > 0) {
    try {
      appendAigcMetadata(pdf);
    } catch (error) {
      warnings.push('AI 生成内容的 AIGC 元数据未能写入（' + errorName(error) + '）；批注正文仍有显式标识。');
    }
  }

  // 页角显式提示：只标在含 AI 批注的页，避免改动其他页版面。
  if (aiPlacedPages.size > 0) {
    try {
      const font = await pdf.embedFont(StandardFonts.HelveticaBold);
      for (const index of aiPlacedPages) {
        const page = pages[index];
        if (!page || rotationOf(page) !== 0) continue;
        const size = 9;
        const text = 'AI';
        const textWidth = font.widthOfTextAtSize(text, size);
        const { width, height } = page.getSize();
        const x = Math.max(2, width - textWidth - 10);
        const y = Math.max(2, height - size - 8);
        page.drawRectangle({
          x: x - 3,
          y: y - 2,
          width: textWidth + 6,
          height: size + 4,
          color: rgb(1, 1, 1),
          opacity: 0.85,
          borderColor: rgb(0.55, 0.15, 0.15),
          borderWidth: 0.6
        });
        page.drawText(text, { x, y, size, font, color: rgb(0.55, 0.15, 0.15) });
      }
    } catch (error) {
      // 角标失败不影响导出：批注正文里的显式标识仍在。
      warnings.push('页角 AI 角标未能写入（' + errorName(error) + '）；批注正文仍有显式标识。');
    }
  }

  let bytes: Uint8Array;
  try {
    bytes = await pdf.save({ useObjectStreams: false });
  } catch (error) {
    throw fileLevelExportError(error);
  }
  return {
    bytes,
    placed,
    unplaced,
    unplacedReasons: reasons,
    byStyle,
    unplacedDetails,
    message: messageOf(placed, unplaced, annotations.length, reasons),
    pagesWithRotation,
    ...(warnings.length > 0 ? { warnings } : {})
  };
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
