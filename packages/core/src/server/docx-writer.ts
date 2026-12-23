import { strToU8, zipSync } from 'fflate';
import type {
  TypesetProfileAlign,
  TypesetProfilePageSetup,
  TypesetProfileParagraphFormat,
  TypesetProfileFontFormat
} from '@studianda/shared';

/**
 * 最小可用 .docx 生成器（Node 侧，不引第三方 docx 库）。
 *
 * 目的：
 * 1. P1「按规格排版」——把 TypesetProfile 物化成一个临时模板，交给 Word 端已有的
 *    「复制节/复制样式」通道应用（复用已验证的 VBA，不新增 Word 端代码）；
 * 2. 后续「Markdown 写论文 → 按格式导出 docx」复用同一个写出器（样式 + 段落 + 页眉页脚）；
 * 3. 写作导出需要的富内容：表格、图片、OMML 公式、脚注 / 尾注与分页；
 * 4. v0.1.50「向 Word 看齐」：目录域（跨段落 TOC field）、分节 / 分栏、批注、修订标记。
 *
 * 只写「Word 一定会读」的部分：document / styles / 页眉页脚 / 脚注尾注 / 批注 / 图片 / 核心属性；
 * 不写 docProps 之外的扩展、不写编号（P1 不需要）。
 */

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CONTENT_TYPE = {
  footnotes: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml',
  endnotes: 'application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml',
  comments: 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml',
  settings: 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml',
  header: 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml',
  footer: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml',
  document: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  styles: 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml'
} as const;

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  tif: 'image/tiff'
};

export interface DocxTextRunSpec {
  /** 缺省即普通文字；保留可选判别字段，方便与图片 / 公式 / 分页 run 组成联合类型。 */
  type?: 'text';
  text: string;
  bold?: boolean;
  italic?: boolean;
  superscript?: boolean;
  subscript?: boolean;
  underline?: boolean;
  strike?: boolean;
  /**
   * 字号（磅，v0.1.53 新增，可选）。写 `<w:sz w:val="磅×2"/>`（half-points）。
   * 旧调用不传时 run 的 rPr 与以前逐字节一致（完全继承段落样式 / Word 默认）。
   */
  sizePt?: number;
  /**
   * 修订标记：insert 包进 `<w:ins>`；delete 包进 `<w:del>` 且文字写 `<w:delText>`。
   * 相邻且修订属性相同的文字 run 会合并成一个 w:ins / w:del，避免碎片化。
   */
  revision?: 'insert' | 'delete';
  /** 修订作者；缺省「Studianda」。 */
  revisionAuthor?: string;
  /** 修订时间（ISO 8601）；缺省导出时间。 */
  revisionDate?: string;
}

/** 图片 run：字节由调用方解析（dataDir 内文件或 data URL），这里只负责写 OOXML。 */
export interface DocxImageRunSpec {
  type: 'image';
  data: Uint8Array;
  /** 原文件名，用于 media 扩展名与 pic:cNvPr@name。 */
  fileName: string;
  mime: string;
  /** 目标显示尺寸（EMU）。 */
  widthEmu: number;
  heightEmu: number;
  /** 替代文字（无障碍与图片说明）。 */
  alt?: string;
  /**
   * 按原图比例裁切四条边（0–1 的比例，v0.1.52）：只写 `<a:srcRect>`，
   * 不改变图片字节与导出像素；尺寸由调用方按裁切后的比例算好。
   */
  crop?: { left?: number; top?: number; right?: number; bottom?: number };
  /**
   * 文字环绕（v0.1.52）：缺省 / block 仍是原来的 `<wp:inline>`；
   * square / topAndBottom 写浮动 `<wp:anchor>` + `<wp:wrapSquare>` / `<wp:wrapTopAndBottom>`。
   */
  wrap?: 'block' | 'square' | 'topAndBottom';
  /** 浮动图片的水平基准（`positionH relativeFrom="column"` 的 `wp:align`）；缺省 center。 */
  anchorAlign?: 'left' | 'center' | 'right';
  /** 浮动图片与正文的距离（EMU）；缺省 0。inline 路径不使用。 */
  distT?: number;
  distB?: number;
  distL?: number;
  distR?: number;
}

/** OMML 公式 run：`omml` 是完整的 `<m:oMath>…</m:oMath>` 片段。 */
export interface DocxMathRunSpec {
  type: 'math';
  omml: string;
}

/** 真正的分页符（`<w:br w:type="page"/>`）。 */
export interface DocxPageBreakRunSpec {
  type: 'pageBreak';
}

/** 脚注 / 尾注引用标记。 */
export interface DocxNoteReferenceRunSpec {
  type: 'noteReference';
  /** Word 注释 id（footnotes.xml / endnotes.xml 中的 w:id）。 */
  noteId: number;
  noteKind: 'footnote' | 'endnote';
}

/** 制表符 run（目录项里标题与页码之间的右对齐制表位）。 */
export interface DocxTabRunSpec {
  type: 'tab';
}

/**
 * 复合域（field）run：Word 的 begin / instrText / separate / 结果 / end。
 *
 * - 目录域：`instruction = 'TOC \o "1-3" \h \z \u'`；
 * - 页码域：`instruction = 'PAGE'`；目录项页码 `PAGEREF _StudyToc1 \h`。
 *
 * `openOnly` 用于跨段落的域（TOC 的结果是多段）：只写 begin + instrText + separate，
 * 结果段落由后续段落承载，最后由 `DocxParagraphSpec.fieldEnd` 收尾。
 */
export interface DocxFieldRunSpec {
  type: 'field';
  /** 域指令（不含首尾空格）。 */
  instruction: string;
  /** 域的缓存结果（纯文字）；空字符串 / 省略表示「更新域后才显示」（不伪造结果）。 */
  result?: string;
  /** `w:fldChar begin w:dirty="true"`：Word 打开文档时更新该域。 */
  dirty?: boolean;
  /** 只写域的开头（跨段落域）。 */
  openOnly?: boolean;
}

export type DocxRunSpec =
  | DocxTextRunSpec
  | DocxImageRunSpec
  | DocxMathRunSpec
  | DocxPageBreakRunSpec
  | DocxNoteReferenceRunSpec
  | DocxTabRunSpec
  | DocxFieldRunSpec;

export type DocxAlign = TypesetProfileAlign;

/** 段落的制表位（twips）。 */
export interface DocxTabStopSpec {
  /** 位置（twips，相对左页边距）。 */
  positionTw: number;
  align?: 'left' | 'center' | 'right';
  leader?: 'none' | 'dot' | 'hyphen' | 'underscore';
}

export interface DocxParagraphSpec {
  styleId?: string;
  align?: DocxAlign;
  runs?: DocxRunSpec[];
  /**
   * 独占一段的显示公式：完整的 `<m:oMath>…</m:oMath>`。
   * 与 runs 同时给出时先输出公式（用于公式编号紧跟在右侧的场景）。
   */
  displayMath?: string;
  /** 段前分页（等价于在本段前插入分页符）。 */
  pageBreakBefore?: boolean;
  /** 目录书签：段落文字外包 `<w:bookmarkStart>/<w:bookmarkEnd>`，供目录项的超链接 / PAGEREF 指向。 */
  bookmark?: string;
  /** 段级批注 id（必须出现在 DocxDocumentSpec.comments 里）：整段包进 commentRange，段末写 commentReference。 */
  commentIds?: number[];
  /** 制表位：目录项用它把页码推到行尾（点线引导）。 */
  tabStops?: DocxTabStopSpec[];
  /** 收尾一个跨段落的域（只写 `w:fldChar w:fldCharType="end"`）。 */
  fieldEnd?: boolean;
  /** 把本段文字包进 `<w:hyperlink w:anchor="…">`（目录项点击跳转到标题书签）。 */
  hyperlinkAnchor?: string;
}

export interface DocxTableCellSpec {
  runs?: DocxRunSpec[];
  align?: DocxAlign;
  colspan?: number;
  rowspan?: number;
}

export interface DocxTableRowSpec {
  cells: DocxTableCellSpec[];
  /** 表头行：写 `<w:tblHeader/>`，跨页重复。 */
  header?: boolean;
}

export interface DocxTableSpec {
  rows: DocxTableRowSpec[];
  /** 参考 ManuscriptTableBlock.tableStyle：网格 / 三线 / 无框线。 */
  style?: 'grid' | 'three-line' | 'plain';
  /**
   * 各网格列的宽度权重（与 ManuscriptTableBlock.columnWidths 同形）：
   * 写 0–100 的百分数或 0–1 的比例都可以，导出层只按相对权重归一化；
   * 缺省、长度不足或含非法值时，按其余有效列的平均权重补齐，全缺省时等分。
   */
  columnWidths?: number[];
}

/** 文档正文块：段落与表格按顺序混排。 */
export type DocxBodyBlock =
  | { type: 'paragraph'; paragraph: DocxParagraphSpec }
  | { type: 'table'; table: DocxTableSpec }
  /**
   * 分节符：结束当前节，把 `section`（当前节的属性，含随后的 startType）写进一个只含
   * `<w:pPr><w:sectPr>…</w:sectPr></w:pPr></w:p>` 的段落；其后正文属于下一节。
   * 最后一节的属性仍由 DocxDocumentSpec.section 给出。
   */
  | { type: 'sectionBreak'; section: DocxSectionSpec };

export interface DocxNoteSpec {
  /** 脚注 / 尾注 id（从 1 开始，由调用方按引用顺序分配）。 */
  id: number;
  paragraphs: DocxParagraphSpec[];
}

export interface DocxNotesSpec {
  footnotes?: DocxNoteSpec[];
  endnotes?: DocxNoteSpec[];
}

/** Word 批注正文（word/comments.xml 里的一条）。 */
export interface DocxCommentSpec {
  /** 批注 id（与段落 commentIds / w:commentReference 对应）。 */
  id: number;
  author: string;
  text: string;
  /** ISO 8601；缺省用导出时间。 */
  date?: string;
}

export interface DocxStyleSpec {
  styleId: string;
  /** Word 内置样式的英文名（Normal / heading 1 / caption）或自定义名（参考文献）。 */
  name: string;
  defaultParagraph?: boolean;
  basedOn?: string;
  qFormat?: boolean;
  font?: TypesetProfileFontFormat;
  para?: TypesetProfileParagraphFormat;
  /** 段落左缩进（twips）；目录分级样式 TOC2 / TOC3 用它做逐级缩进。 */
  leftIndentTw?: number;
}

export interface DocxSectionSpec {
  pageSetup?: TypesetProfilePageSetup;
  /** 默认（奇数页）页眉文字；undefined = 不写该引用，空字符串 = 写一个空页眉部件以显式清空（不继承上一节）。 */
  headerText?: string;
  /** 默认页脚文字；`footerText === undefined` 且没有 pageNumber 时不写页脚。 */
  footerText?: string;
  /** 偶数页页眉 / 页脚（`evenAndOdd` 为 true 时生效）；缺省回退到默认（奇数页）文字。 */
  evenHeaderText?: string;
  evenFooterText?: string;
  /** 首页页眉 / 页脚（`titlePage` 为 true 时生效）；缺省回退到默认（奇数页）文字。 */
  firstHeaderText?: string;
  firstFooterText?: string;
  /** 首页不同：在节属性里写 `<w:titlePg/>`。 */
  titlePage?: boolean;
  /** 奇偶页不同：文档级开关，任一节为 true 时写 settings.xml 的 `<w:evenAndOddHeaders/>`。 */
  evenAndOdd?: boolean;
  /** 页眉对齐（缺省左对齐）；写作导出默认页眉用居中。 */
  headerAlign?: DocxAlign;
  /** 页脚对齐（缺省左对齐）；写作导出默认页脚用居中。 */
  footerAlign?: DocxAlign;
  /** 分栏数 1/2/3：写 `<w:cols w:num="N"/>`。 */
  columns?: 1 | 2 | 3;
  /**
   * 新节起始方式：写 `<w:type w:val="…"/>`。
   * nextPage / continuous / evenPage / oddPage 对应 Word 的下一页 / 连续 / 偶数页 / 奇数页分节符；
   * 值由调用方校验，这里原样写入（OOXML 的 ST_SectionMark 正是这四个值）。
   */
  startType?: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage';
  /** 有页码时在页脚写 PAGE 域；`footerText` 里的 X / x 是页码占位。 */
  pageNumber?: { style?: 'decimal' | 'lowerRoman' | 'upperRoman'; start?: number };
}

export interface DocxDocumentSpec {
  styles: DocxStyleSpec[];
  /** 简单段落文档（旧调用方）。与 blocks 二选一，blocks 优先。 */
  paragraphs?: DocxParagraphSpec[];
  /** 富内容正文：段落 / 表格混排。 */
  blocks?: DocxBodyBlock[];
  /** 脚注 / 尾注正文。 */
  notes?: DocxNotesSpec;
  /** 批注正文；段落用 commentIds 引用这里的 id。 */
  comments?: DocxCommentSpec[];
  section?: DocxSectionSpec;
  title?: string;
  creator?: string;
  /** 写作导出：不注入默认字体 / 字号 / 段落间距，全部继承模板或 Word 默认。 */
  omitDefaultRunFormatting?: boolean;
}

/** 渲染上下文：分配图片关系 id 与 docPr id。 */
interface DocxRenderContext {
  imageRelId: (run: DocxImageRunSpec) => string;
  nextDocPrId: () => number;
  /** 书签 id（w:bookmarkStart/@w:id 必须唯一）。 */
  nextBookmarkId: () => number;
  /** 修订 id（w:ins / w:del 的 @w:id）。 */
  nextRevisionId: () => number;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function attrValue(value: number): string {
  return String(Math.round(value));
}

/** 字号 → `<w:sz w:val>`（half-points，Word 直接用这个值）。 */
function sz(value: number): string {
  return `<w:sz w:val="${attrValue(value)}"/><w:szCs w:val="${attrValue(value)}"/>`;
}

function rFonts(font: TypesetProfileFontFormat | undefined): string {
  if (!font) return '';
  const eastAsia = font.eastAsia ? ` w:eastAsia="${escapeXml(font.eastAsia)}"` : '';
  const latin = font.latin ?? font.eastAsia;
  const ascii = latin ? ` w:ascii="${escapeXml(latin)}" w:hAnsi="${escapeXml(latin)}"` : '';
  if (!eastAsia && !ascii) return '';
  return `<w:rFonts${ascii}${eastAsia}/>`;
}

function runProps(font: TypesetProfileFontFormat | undefined): string {
  if (!font) return '';
  const parts: string[] = [rFonts(font)];
  if (font.bold === true) parts.push('<w:b/><w:bCs/>');
  if (font.bold === false) parts.push('<w:b w:val="0"/><w:bCs w:val="0"/>');
  if (font.italic === true) parts.push('<w:i/><w:iCs/>');
  if (font.italic === false) parts.push('<w:i w:val="0"/><w:iCs w:val="0"/>');
  if (font.sizeHalfPt !== undefined && font.sizeHalfPt > 0) parts.push(sz(font.sizeHalfPt));
  const xml = parts.join('');
  return xml ? `<w:rPr>${xml}</w:rPr>` : '';
}

function alignValue(align: DocxAlign): string {
  if (align === 'justify') return 'both';
  if (align === 'center') return 'center';
  if (align === 'right') return 'right';
  return 'left';
}

function paragraphProps(
  format: TypesetProfileParagraphFormat | undefined,
  defaultSizeHalfPt: number,
  forceOutlineLevel?: number,
  leftIndentTw?: number
): string {
  if (!format && forceOutlineLevel === undefined && leftIndentTw === undefined) return '';
  const parts: string[] = [];
  const para = format ?? {};
  const spacing: string[] = [];
  if (para.lineRule === 0) spacing.push('w:line="240"', 'w:lineRule="auto"');
  else if (para.lineRule === 1) spacing.push('w:line="360"', 'w:lineRule="auto"');
  else if (para.lineRule === 2) spacing.push('w:line="480"', 'w:lineRule="auto"');
  else if (para.lineTw !== undefined && para.lineTw > 0) {
    spacing.push(`w:line="${attrValue(para.lineTw)}"`, 'w:lineRule="exact"');
  }
  if (para.spaceBeforePt !== undefined) spacing.push(`w:before="${attrValue(para.spaceBeforePt * 20)}"`);
  if (para.spaceAfterPt !== undefined) spacing.push(`w:after="${attrValue(para.spaceAfterPt * 20)}"`);
  // 一个 pPr 只能有一个 w:spacing：行距与段前段后必须合并写。
  if (spacing.length > 0) parts.push(`<w:spacing ${spacing.join(' ')}/>`);
  const indentAttrs: string[] = [];
  if (leftIndentTw !== undefined && leftIndentTw > 0) indentAttrs.push(`w:left="${attrValue(leftIndentTw)}"`);
  if (para.indentChars !== undefined && para.indentChars > 0) {
    // 首行缩进写「字符数换算后的 twips」而不是 firstLineChars：
    // Word 端按名复制样式时只复制 FirstLineIndent（磅值），字符单位不会跟着走；
    // 写成固定磅值才能让「按规格排版」得到 2 字符 = 2 × 字号 的缩进。
    const sizeHalfPt = para.font?.sizeHalfPt ?? defaultSizeHalfPt;
    const firstLineTw = Math.round(para.indentChars * (sizeHalfPt / 2) * 20);
    indentAttrs.push(`w:firstLine="${attrValue(firstLineTw)}"`);
  }
  if (indentAttrs.length > 0) parts.push(`<w:ind ${indentAttrs.join(' ')}/>`);
  if (para.align) parts.push(`<w:jc w:val="${alignValue(para.align)}"/>`);
  const level = forceOutlineLevel ?? (para.outlineLevel !== undefined ? para.outlineLevel - 1 : undefined);
  if (level !== undefined && level >= 0 && level <= 8) {
    parts.push(`<w:outlineLvl w:val="${attrValue(level)}"/>`);
  }
  const xml = parts.join('');
  return xml ? `<w:pPr>${xml}</w:pPr>` : '';
}

function styleXml(style: DocxStyleSpec, defaultSizeHalfPt: number): string {
  const attrs = [
    'w:type="paragraph"',
    `w:styleId="${escapeXml(style.styleId)}"`,
    style.defaultParagraph ? 'w:default="1"' : ''
  ]
    .filter(Boolean)
    .join(' ');
  const parts: string[] = [`<w:name w:val="${escapeXml(style.name)}"/>`];
  if (style.basedOn) parts.push(`<w:basedOn w:val="${escapeXml(style.basedOn)}"/>`);
  if (style.qFormat !== false) parts.push('<w:qFormat/>');
  // CT_Style 里 pPr 在 rPr 之前。
  parts.push(paragraphProps(style.para, style.font?.sizeHalfPt ?? defaultSizeHalfPt, undefined, style.leftIndentTw));
  parts.push(runProps(style.font));
  return `<w:style ${attrs}>${parts.join('')}</w:style>`;
}

function textRunXml(run: DocxTextRunSpec, deleted = false): string {
  const props: string[] = [];
  if (run.bold) props.push('<w:b/>');
  if (run.italic) props.push('<w:i/>');
  if (run.strike) props.push('<w:strike/>');
  // 字号（half-points）：放在 b / i / strike 之后、u / vertAlign 之前，符合 CT_RPr 子元素顺序。
  if (typeof run.sizePt === 'number' && Number.isFinite(run.sizePt) && run.sizePt > 0) {
    const halfPoints = Math.max(1, Math.round(run.sizePt * 2));
    props.push(sz(halfPoints));
  }
  if (run.underline) props.push('<w:u w:val="single"/>');
  if (run.superscript) props.push('<w:vertAlign w:val="superscript"/>');
  else if (run.subscript) props.push('<w:vertAlign w:val="subscript"/>');
  const rPr = props.length > 0 ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  // 修订里「删除的文字」必须写 w:delText，Word 才会按删除内容渲染（w:t 会被当成未接受的新文字）。
  const tag = deleted ? 'w:delText' : 'w:t';
  return `<w:r>${rPr}<${tag} xml:space="preserve">${escapeXml(run.text)}</${tag}></w:r>`;
}

/** 复合域 run：begin / instrText / separate / 结果 / end。 */
function fieldRunXml(run: DocxFieldRunSpec): string {
  const dirty = run.dirty ? ' w:dirty="true"' : '';
  const begin =
    `<w:r><w:fldChar w:fldCharType="begin"${dirty}/></w:r>` +
    `<w:r><w:instrText xml:space="preserve"> ${escapeXml(run.instruction)} </w:instrText></w:r>` +
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
  if (run.openOnly) return begin;
  // 没有缓存结果时不留占位数字：Word 更新域后才显示（不伪造页码）。
  const result = run.result ? `<w:r><w:t xml:space="preserve">${escapeXml(run.result)}</w:t></w:r>` : '';
  return `${begin}${result}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
}

function noteReferenceRunXml(run: DocxNoteReferenceRunSpec): string {
  const tag = run.noteKind === 'endnote' ? 'w:endnoteReference' : 'w:footnoteReference';
  return `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><${tag} w:id="${attrValue(run.noteId)}"/></w:r>`;
}

/** 裁切比例 → `<a:srcRect>` 的 1/1000 百分比（0.1 → 10000），并夹到合法区间。 */
function cropValue(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(100000, Math.max(0, Math.round(value * 100000)));
}

/**
 * `<pic:blipFill>` 里的 `<a:srcRect>`：只有真的裁了（至少一条边 > 0）才写，
 * 这样旧稿件没有 crop 时输出的 XML 与以前逐字节一致。
 */
function srcRectXml(crop: DocxImageRunSpec['crop']): string {
  if (!crop) return '';
  const l = cropValue(crop.left);
  const t = cropValue(crop.top);
  const r = cropValue(crop.right);
  const b = cropValue(crop.bottom);
  if (l === 0 && t === 0 && r === 0 && b === 0) return '';
  return `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
}

function imageRunXml(run: DocxImageRunSpec, ctx: DocxRenderContext): string {
  const relId = ctx.imageRelId(run);
  const cx = Math.max(1, Math.round(run.widthEmu));
  const cy = Math.max(1, Math.round(run.heightEmu));
  const docPrId = ctx.nextDocPrId();
  const name = escapeXml(run.fileName || '图片');
  const alt = escapeXml(run.alt ?? '');
  // inline 与 anchor 共用的三块：docPr / 图形框锁 / a:graphic。
  const docPrXml = `<wp:docPr id="${docPrId}" name="${name}" descr="${alt}"/>`;
  const framePrXml = `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`;
  const graphicXml =
    `<a:graphic><a:graphicData uri="${PIC_NS}">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/>${srcRectXml(run.crop)}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>`;
  const wrap = run.wrap ?? 'block';
  // 缺省仍是嵌入型（inline）：这条路径一个字节都不要改。
  if (wrap !== 'square' && wrap !== 'topAndBottom') {
    return (
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
      `<wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      docPrXml +
      framePrXml +
      graphicXml +
      `</wp:inline></w:drawing></w:r>`
    );
  }
  const anchorAlign = escapeXml(run.anchorAlign ?? 'center');
  const dist = (value: number | undefined): string => attrValue(value ?? 0);
  // 浮动锚点：水平按栏对齐，垂直锚在段落顶部；relativeHeight 用 docPr id 递增保证唯一。
  return (
    `<w:r><w:drawing><wp:anchor distT="${dist(run.distT)}" distB="${dist(run.distB)}"` +
    ` distL="${dist(run.distL)}" distR="${dist(run.distR)}" simplePos="0"` +
    ` relativeHeight="${docPrId}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/>` +
    `<wp:positionH relativeFrom="column"><wp:align>${anchorAlign}</wp:align></wp:positionH>` +
    `<wp:positionV relativeFrom="paragraph"><wp:align>top</wp:align></wp:positionV>` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    (wrap === 'square' ? `<wp:wrapSquare wrapText="bothSides"/>` : `<wp:wrapTopAndBottom/>`) +
    docPrXml +
    framePrXml +
    graphicXml +
    `</wp:anchor></w:drawing></w:r>`
  );
}

function runXml(run: DocxRunSpec, ctx: DocxRenderContext): string {
  if (run.type === 'image') return imageRunXml(run, ctx);
  // OMML 公式是 w:p 的直接子元素，不能再包 w:r。
  if (run.type === 'math') return run.omml;
  if (run.type === 'pageBreak') return '<w:r><w:br w:type="page"/></w:r>';
  if (run.type === 'noteReference') return noteReferenceRunXml(run);
  if (run.type === 'tab') return '<w:r><w:tab/></w:r>';
  if (run.type === 'field') return fieldRunXml(run);
  return textRunXml(run);
}

/**
 * 渲染段落里的 run 序列。
 *
 * 修订（w:ins / w:del）只能包文字 run：这里把相邻、同修订属性（类型 / 作者 / 时间）的
 * 文字 run 合成一个 w:ins / w:del，图片、公式、域、制表符等 run 原样输出。
 */
function runsXml(runs: readonly DocxRunSpec[], ctx: DocxRenderContext): string {
  const parts: string[] = [];
  let index = 0;
  while (index < runs.length) {
    const run = runs[index]!;
    const revision = run.type === undefined || run.type === 'text' ? (run as DocxTextRunSpec).revision : undefined;
    if (!revision) {
      parts.push(runXml(run, ctx));
      index += 1;
      continue;
    }
    const first = run as DocxTextRunSpec;
    let end = index + 1;
    while (end < runs.length) {
      const next = runs[end]!;
      if (next.type !== undefined && next.type !== 'text') break;
      const candidate = next as DocxTextRunSpec;
      if (candidate.revision !== revision) break;
      if ((candidate.revisionAuthor ?? '') !== (first.revisionAuthor ?? '')) break;
      if ((candidate.revisionDate ?? '') !== (first.revisionDate ?? '')) break;
      end += 1;
    }
    const group = runs.slice(index, end) as DocxTextRunSpec[];
    const revisionId = ctx.nextRevisionId();
    // OOXML 元素名是 w:ins / w:del（不是 w:insert / w:delete）。
    const element = revision === 'delete' ? 'w:del' : 'w:ins';
    const author = escapeXml(first.revisionAuthor?.trim() || '');
    const date = escapeXml(first.revisionDate?.trim() || new Date().toISOString());
    const inner = group.map((item) => textRunXml(item, revision === 'delete')).join('');
    parts.push(`<${element} w:id="${revisionId}" w:author="${author}" w:date="${date}">${inner}</${element}>`);
    index = end;
  }
  return parts.join('');
}

function tabStopsXml(tabStops: readonly DocxTabStopSpec[]): string {
  const stops = tabStops
    .map((stop) => {
      const align = stop.align ?? 'right';
      const leader = stop.leader && stop.leader !== 'none' ? ` w:leader="${stop.leader}"` : '';
      return `<w:tab w:val="${align}"${leader} w:pos="${attrValue(stop.positionTw)}"/>`;
    })
    .join('');
  return stops ? `<w:tabs>${stops}</w:tabs>` : '';
}

function paragraphXml(paragraph: DocxParagraphSpec, ctx: DocxRenderContext): string {
  const parts: string[] = [];
  const pPr: string[] = [];
  if (paragraph.styleId) pPr.push(`<w:pStyle w:val="${escapeXml(paragraph.styleId)}"/>`);
  // OOXML 的 pPr 子元素顺序有约束：pageBreakBefore → tabs → jc。
  if (paragraph.pageBreakBefore) pPr.push('<w:pageBreakBefore/>');
  if (paragraph.tabStops && paragraph.tabStops.length > 0) pPr.push(tabStopsXml(paragraph.tabStops));
  if (paragraph.align) pPr.push(`<w:jc w:val="${alignValue(paragraph.align)}"/>`);
  if (pPr.length > 0) parts.push(`<w:pPr>${pPr.join('')}</w:pPr>`);
  // 批注范围与书签都包住整段文字：start 在 runs 前，end 在 runs 后。
  const commentIds = paragraph.commentIds ?? [];
  for (const id of commentIds) parts.push(`<w:commentRangeStart w:id="${attrValue(id)}"/>`);
  const bookmarkId = paragraph.bookmark ? ctx.nextBookmarkId() : undefined;
  if (bookmarkId !== undefined) {
    parts.push(`<w:bookmarkStart w:id="${bookmarkId}" w:name="${escapeXml(paragraph.bookmark ?? '')}"/>`);
  }
  if (paragraph.displayMath) parts.push(`<m:oMathPara>${paragraph.displayMath}</m:oMathPara>`);
  const content = runsXml(paragraph.runs ?? [], ctx);
  if (paragraph.hyperlinkAnchor) {
    parts.push(`<w:hyperlink w:anchor="${escapeXml(paragraph.hyperlinkAnchor)}" w:history="1">${content}</w:hyperlink>`);
  } else if (content) {
    parts.push(content);
  }
  if (bookmarkId !== undefined) parts.push(`<w:bookmarkEnd w:id="${bookmarkId}"/>`);
  // 批注收尾：rangeEnd 之后必须跟一个带 commentReference 的 run，Word 才显示批注。
  for (const id of [...commentIds].reverse()) {
    parts.push(`<w:commentRangeEnd w:id="${attrValue(id)}"/>`);
    parts.push(`<w:r><w:commentReference w:id="${attrValue(id)}"/></w:r>`);
  }
  if (paragraph.fieldEnd) parts.push('<w:r><w:fldChar w:fldCharType="end"/></w:r>');
  return `<w:p>${parts.join('')}</w:p>`;
}

interface NormalizedCell {
  runs: DocxRunSpec[];
  align?: DocxAlign;
  gridColumn: number;
  gridSpan: number;
  verticalMerge?: 'restart' | 'continue';
}

/**
 * 把 rowspan / colspan 展开成网格：跨行的后续行补 `<w:vMerge/>` 空单元格，
 * 这样 Word 才会把合并区域画对，而不是把后面的单元格整体错位。
 */
function normalizeTableRows(table: DocxTableSpec): NormalizedCell[][] {
  const pending = new Map<number, number>();
  const rows: NormalizedCell[][] = [];
  for (const row of table.rows) {
    const cells: NormalizedCell[] = [];
    let column = 0;
    let index = 0;
    while (index < row.cells.length || pending.has(column)) {
      const remaining = pending.get(column);
      if (remaining !== undefined) {
        cells.push({ runs: [], gridColumn: column, gridSpan: 1, verticalMerge: 'continue' });
        if (remaining <= 1) pending.delete(column);
        else pending.set(column, remaining - 1);
        column += 1;
        continue;
      }
      const source = row.cells[index]!;
      index += 1;
      const span = Math.max(1, Math.min(1000, source.colspan ?? 1));
      const rowSpan = Math.max(1, Math.min(1000, source.rowspan ?? 1));
      if (rowSpan > 1) {
        for (let offset = 0; offset < span; offset += 1) pending.set(column + offset, rowSpan - 1);
      }
      cells.push({
        runs: source.runs ?? [],
        ...(source.align ? { align: source.align } : {}),
        gridColumn: column,
        gridSpan: span,
        ...(rowSpan > 1 ? { verticalMerge: 'restart' as const } : {})
      });
      column += span;
    }
    rows.push(cells);
  }
  return rows;
}

function tableBordersXml(style: DocxTableSpec['style']): string {
  const single = (side: string, size: number): string =>
    `<w:${side} w:val="single" w:sz="${size}" w:space="0" w:color="auto"/>`;
  if (style === 'plain') {
    const nil = (side: string): string => `<w:${side} w:val="nil"/>`;
    return `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(nil).join('')}</w:tblBorders>`;
  }
  if (style === 'three-line') {
    return (
      `<w:tblBorders>${single('top', 12)}${single('bottom', 12)}` +
      `<w:left w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>` +
      `</w:tblBorders>`
    );
  }
  return `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => single(side, 4))
    .join('')}</w:tblBorders>`;
}

/**
 * 归一化表格列宽权重（与编辑器 PaperEditor.normalizeTableColumnWidths 同一口径）：
 * - 只认正数；全列都有值时按相对权重折算（百分数 20/80 或比例 0.2/0.8 都行）；
 * - 缺省 / 全非法 → 等分；
 * - 只写了一部分列 → 显式值按百分数理解（总和 ≤ 1 视为比例），缺失列等分剩余宽度；
 *   显式值总和已经 ≥ 100 时按有效列平均值补齐缺失列后再整体归一化。
 * 返回长度固定为 columnCount、总和为 1 的权重数组。
 */
function normalizeTableColumnWeights(columnWidths: number[] | undefined, columnCount: number): number[] {
  const count = Math.max(1, Math.floor(columnCount));
  const source: readonly number[] = Array.isArray(columnWidths) ? columnWidths : [];
  const valid = Array.from({ length: count }, (_value, index) => {
    const width = source[index];
    return typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : 0;
  });
  const filled = valid.filter((width) => width > 0).length;
  if (filled === 0) return Array.from({ length: count }, () => 1 / count);
  const toWeights = (weights: number[]): number[] => {
    const total = weights.reduce((sum, width) => sum + width, 0);
    return weights.map((width) => width / total);
  };
  if (filled === count) return toWeights(valid);
  let providedTotal = valid.reduce((sum, width) => sum + width, 0);
  if (providedTotal <= 1) {
    for (let index = 0; index < count; index += 1) {
      if (valid[index]! > 0) valid[index] = valid[index]! * 100;
    }
    providedTotal = valid.reduce((sum, width) => sum + width, 0);
  }
  const missing = count - filled;
  if (providedTotal < 100) {
    const remaining = (100 - providedTotal) / missing;
    return valid.map((width) => (width > 0 ? width : remaining)).map((width) => width / 100);
  }
  const average = providedTotal / filled;
  return toWeights(valid.map((width) => (width > 0 ? width : average)));
}

function tableXml(table: DocxTableSpec, ctx: DocxRenderContext, contentWidthTw: number): string {
  const normalized = normalizeTableRows(table);
  const columnCount = Math.max(
    1,
    ...normalized.map((row) => row.reduce((max, cell) => Math.max(max, cell.gridColumn + cell.gridSpan), 0))
  );
  // 源数据不是严格矩形时（例如跨行后漏写单元格），补空单元格，避免 w:tr 覆盖不满 w:tblGrid。
  for (const row of normalized) {
    const last = row.reduce((max, cell) => Math.max(max, cell.gridColumn + cell.gridSpan), 0);
    for (let column = last; column < columnCount; column += 1) {
      row.push({ runs: [], gridColumn: column, gridSpan: 1 });
    }
  }
  // 列宽用百分比：Word 的 pct 单位是 1/50 百分点，5000 = 100%。
  // 有 columnWidths（编辑器里拖出来的列宽）就按权重分配；每列向下取整、尾差补到最后一列，
  // 保证 w:tcW 的 pct 与 w:gridCol 的 twips 各自总和不变（100% / 正文宽度）。
  // 用 floor 而不是 round：缺省等分时与旧实现（1666/1666/1668）完全一致，旧稿导出结果不变。
  const weights = normalizeTableColumnWeights(table.columnWidths, columnCount);
  const columnPct: number[] = [];
  let usedPct = 0;
  for (let column = 0; column < columnCount; column += 1) {
    if (column === columnCount - 1) {
      columnPct.push(Math.max(1, 5000 - usedPct));
      break;
    }
    const remainingColumns = columnCount - 1 - column;
    const rounded = Math.floor((weights[column] ?? 0) * 5000);
    const pct = Math.min(5000 - usedPct - remainingColumns, Math.max(1, rounded));
    columnPct.push(pct);
    usedPct += pct;
  }
  const columnTw: number[] = [];
  let usedTw = 0;
  for (let column = 0; column < columnCount; column += 1) {
    if (column === columnCount - 1) {
      columnTw.push(Math.max(1, contentWidthTw - usedTw));
      break;
    }
    const remainingColumns = columnCount - 1 - column;
    const rounded = Math.floor((weights[column] ?? 0) * contentWidthTw);
    const tw = Math.min(contentWidthTw - usedTw - remainingColumns, Math.max(1, rounded));
    columnTw.push(tw);
    usedTw += tw;
  }
  const widthPct = (start: number, span: number): number => {
    let total = 0;
    for (let offset = 0; offset < span; offset += 1) total += columnPct[start + offset] ?? 0;
    return total;
  };
  const style = table.style ?? 'grid';
  const rowsXml = normalized
    .map((row, rowIndex) => {
      const header = table.rows[rowIndex]?.header === true;
      const trPr: string[] = [];
      // trPr 的顺序：cantSplit 在 tblHeader 之前。
      trPr.push('<w:cantSplit/>');
      if (header) trPr.push('<w:tblHeader/>');
      const cellsXml = row
        .map((cell) => {
          const tcPr: string[] = [`<w:tcW w:w="${widthPct(cell.gridColumn, cell.gridSpan)}" w:type="pct"/>`];
          if (cell.gridSpan > 1) tcPr.push(`<w:gridSpan w:val="${cell.gridSpan}"/>`);
          if (cell.verticalMerge === 'restart') tcPr.push('<w:vMerge w:val="restart"/>');
          else if (cell.verticalMerge === 'continue') tcPr.push('<w:vMerge/>');
          if (header && style === 'three-line') {
            tcPr.push('<w:tcBorders><w:bottom w:val="single" w:sz="6" w:space="0" w:color="auto"/></w:tcBorders>');
          }
          tcPr.push('<w:vAlign w:val="center"/>');
          const paragraph = paragraphXml(
            {
              runs: cell.runs,
              ...(cell.align ? { align: cell.align } : {})
            },
            ctx
          );
          return `<w:tc><w:tcPr>${tcPr.join('')}</w:tcPr>${paragraph}</w:tc>`;
        })
        .join('');
      return `<w:tr>${trPr.length > 0 ? `<w:trPr>${trPr.join('')}</w:trPr>` : ''}${cellsXml}</w:tr>`;
    })
    .join('');
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:jc w:val="center"/>` +
    `${tableBordersXml(style)}<w:tblLayout w:type="autofit"/></w:tblPr>` +
    `<w:tblGrid>${columnTw.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>` +
    `${rowsXml}</w:tbl>`
  );
}

/**
 * 页脚段落：没有页码域时就是一行文字；有页码域时把 `X` / `x` 换成 PAGE 域。
 * 传了 `align` 就写 w:jc（写作导出默认居中，与 Word 的页脚页码一致）。
 */
function footerParagraphXml(text: string, withPageField: boolean, align?: DocxAlign): string {
  const pPr = align ? `<w:pPr><w:jc w:val="${alignValue(align)}"/></w:pPr>` : '';
  const pageField = '<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>';
  if (!withPageField) {
    return `<w:p>${pPr}${text ? `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>` : ''}</w:p>`;
  }
  // 没有页脚文字时只写一个居中 PAGE 域（写作导出的默认页脚）。
  if (!text.trim()) return `<w:p>${pPr}${pageField}</w:p>`;
  const segments = text.split(/[Xx]/);
  // 模板/稿件给的页脚文字没有 X 占位：文字优先，不额外插页码。
  if (segments.length === 1) {
    return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  }
  const runs: string[] = [];
  for (const [index, segment] of segments.entries()) {
    if (index > 0) runs.push(pageField);
    if (segment) runs.push(`<w:r><w:t xml:space="preserve">${escapeXml(segment)}</w:t></w:r>`);
  }
  return `<w:p>${pPr}${runs.join('')}</w:p>`;
}

type HeaderFooterVariant = 'default' | 'even' | 'first';

/** 一节引用到的页眉 / 页脚部件关系 id（按变体）。 */
interface SectionPartRefs {
  headers: Partial<Record<HeaderFooterVariant, string>>;
  footers: Partial<Record<HeaderFooterVariant, string>>;
}

function sectPrXml(section: DocxSectionSpec | undefined, relIds: SectionPartRefs): string {
  const page = section?.pageSetup ?? {};
  const parts: string[] = [];
  for (const variant of ['default', 'even', 'first'] as const) {
    const id = relIds.headers[variant];
    if (id) parts.push(`<w:headerReference w:type="${variant}" r:id="${id}"/>`);
  }
  for (const variant of ['default', 'even', 'first'] as const) {
    const id = relIds.footers[variant];
    if (id) parts.push(`<w:footerReference w:type="${variant}" r:id="${id}"/>`);
  }
  // CT_SectPr 的子元素顺序：references → type → pgSz → pgMar → pgNumType → cols。
  if (section?.startType) parts.push(`<w:type w:val="${section.startType}"/>`);
  const width = page.widthTw ?? 11906;
  const height = page.heightTw ?? 16838;
  parts.push(`<w:pgSz w:w="${attrValue(width)}" w:h="${attrValue(height)}"/>`);
  const top = page.topMarginTw ?? 1440;
  const bottom = page.bottomMarginTw ?? 1440;
  const left = page.leftMarginTw ?? 1800;
  const right = page.rightMarginTw ?? 1800;
  const header = page.headerTw ?? 851;
  const footer = page.footerTw ?? 992;
  const gutter = page.gutterTw ?? 0;
  parts.push(
    `<w:pgMar w:top="${attrValue(top)}" w:right="${attrValue(right)}" w:bottom="${attrValue(bottom)}" ` +
      `w:left="${attrValue(left)}" w:header="${attrValue(header)}" w:footer="${attrValue(footer)}" w:gutter="${attrValue(gutter)}"/>`
  );
  if (section?.pageNumber) {
    const fmt = section.pageNumber.style ?? 'decimal';
    const start = section.pageNumber.start;
    parts.push(
      `<w:pgNumType w:fmt="${fmt}"${start !== undefined ? ` w:start="${attrValue(start)}"` : ''}/>`
    );
  }
  if (section?.columns !== undefined) {
    // 分栏数只允许 1–3；w:cols 必须排在 pgNumType 之后。
    const columns = Math.min(3, Math.max(1, Math.round(section.columns)));
    parts.push(`<w:cols w:num="${columns}"/>`);
  }
  // CT_SectPr 顺序：… → pgNumType → cols → … → titlePg（首页不同）。
  if (section?.titlePage) parts.push('<w:titlePg/>');
  return `<w:sectPr>${parts.join('')}</w:sectPr>`;
}

/** 正文可用宽度（twips）：页面宽度减去左右边距。 */
function contentWidthTw(section: DocxSectionSpec | undefined): number {
  const page = section?.pageSetup ?? {};
  return Math.max(1, (page.widthTw ?? 11906) - (page.leftMarginTw ?? 1800) - (page.rightMarginTw ?? 1800));
}

/** 正文可用高度（twips）：页面高度减去上下边距。 */
function contentHeightTw(section: DocxSectionSpec | undefined): number {
  const page = section?.pageSetup ?? {};
  return Math.max(1, (page.heightTw ?? 16838) - (page.topMarginTw ?? 1440) - (page.bottomMarginTw ?? 1440));
}

function notesPartXml(
  kind: 'footnotes' | 'endnotes',
  notes: DocxNoteSpec[],
  ctx: DocxRenderContext
): string {
  const item = kind === 'footnotes' ? 'footnote' : 'endnote';
  // Word 约定：-1 是分隔线，0 是续页分隔线；没有它们时部分 Word 版本会报错。
  const separator =
    `<w:${item} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:${item}>` +
    `<w:${item} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:${item}>`;
  const body = notes
    .map((note) => {
      const paragraphs =
        note.paragraphs.length > 0 ? note.paragraphs.map((paragraph) => paragraphXml(paragraph, ctx)).join('') : '<w:p/>';
      return `<w:${item} w:id="${attrValue(note.id)}">${paragraphs}</w:${item}>`;
    })
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:${kind} xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:m="${M_NS}">${separator}${body}</w:${kind}>`
  );
}

/**
 * word/comments.xml：批注正文。
 *
 * 只写作者 / 时间 / 文字：锚点（commentRangeStart/End + commentReference）在 document.xml 里，
 * 这里不做位置推断；id 必须与正文引用一致。
 */
function commentsPartXml(comments: readonly DocxCommentSpec[]): string {
  const body = comments
    .map((comment) => {
      const authorName = comment.author.trim();
      const author = escapeXml(authorName);
      const initials = escapeXml(authorName ? authorName.slice(0, 1) : '');
      const date = escapeXml(comment.date?.trim() || new Date().toISOString());
      return (
        `<w:comment w:id="${attrValue(comment.id)}" w:author="${author}" w:date="${date}" w:initials="${initials}">` +
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(comment.text)}</w:t></w:r></w:p>` +
        `</w:comment>`
      );
    })
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:comments xmlns:w="${W_NS}" xmlns:r="${R_NS}">${body}</w:comments>`
  );
}

function settingsXml(notes: DocxNotesSpec, evenAndOddHeaders = false): string {
  const footnotePr =
    (notes.footnotes?.length ?? 0) > 0
      ? '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/><w:numFmt w:val="decimal"/><w:numRestart w:val="continuous"/></w:footnotePr>'
      : '';
  const endnotePr =
    (notes.endnotes?.length ?? 0) > 0
      ? '<w:endnotePr><w:endnote w:id="-1"/><w:endnote w:id="0"/><w:numFmt w:val="decimal"/><w:numRestart w:val="continuous"/></w:endnotePr>'
      : '';
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    // CT_Settings 顺序：evenAndOddHeaders 在 footnotePr / endnotePr 之前。
    `<w:settings xmlns:w="${W_NS}" xmlns:m="${M_NS}">` +
    `${evenAndOddHeaders ? '<w:evenAndOddHeaders/>' : ''}${footnotePr}${endnotePr}</w:settings>`
  );
}

/** 生成 .docx 字节（最小包：关系 + document + styles + 页眉页脚 + 脚注尾注 + 图片 + 核心属性）。 */
export function buildDocx(spec: DocxDocumentSpec): Uint8Array {
  // 节序列：每个 sectionBreak 块结束一节并携带该节属性；最后一节的属性由 spec.section 给出。
  const sectionBreaks = (spec.blocks ?? [])
    .filter((block): block is Extract<DocxBodyBlock, { type: 'sectionBreak' }> => block.type === 'sectionBreak')
    .map((block) => block.section);
  const finalSection: DocxSectionSpec = spec.section ?? {};
  const sectionList: DocxSectionSpec[] = [...sectionBreaks, finalSection];
  // 奇偶页不同是文档级开关（Word 的 evenAndOddHeaders），任一节打开即全局生效。
  const evenAndOddHeaders = sectionList.some((item) => item.evenAndOdd === true);
  const footnotes = spec.notes?.footnotes ?? [];
  const endnotes = spec.notes?.endnotes ?? [];
  const hasNotes = footnotes.length > 0 || endnotes.length > 0;
  const comments = (spec.comments ?? []).filter((comment) => Number.isFinite(comment.id));
  const hasComments = comments.length > 0;
  const hasSettings = hasNotes || evenAndOddHeaders;

  const files: Record<string, Uint8Array> = {};
  const documentRels: string[] = [
    `<Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/>`
  ];

  // 图片在渲染段落时才分配关系 id；先渲染正文 / 页眉页脚 / 注释，最后统一写 media 与关系。
  const images: Array<{ relId: string; mediaPath: string; data: Uint8Array; mime: string }> = [];
  const imageRelIds = new Map<DocxImageRunSpec, string>();
  let docPrCounter = 0;
  let bookmarkCounter = 0;
  let revisionCounter = 0;
  const ctx: DocxRenderContext = {
    imageRelId: (run) => {
      const existing = imageRelIds.get(run);
      if (existing) return existing;
      const index = images.length + 1;
      const extension = imageExtension(run.fileName, run.mime);
      const relId = `rIdImage${index}`;
      images.push({ relId, mediaPath: `media/image${index}.${extension}`, data: run.data, mime: run.mime });
      imageRelIds.set(run, relId);
      return relId;
    },
    nextDocPrId: () => {
      docPrCounter += 1;
      return docPrCounter;
    },
    nextBookmarkId: () => {
      // Word 约定：书签 id 从 0 起，正文里唯一即可。
      bookmarkCounter += 1;
      return bookmarkCounter;
    },
    nextRevisionId: () => {
      revisionCounter += 1;
      return revisionCounter;
    }
  };

  // 页眉 / 页脚部件：每节按 default（奇数页）/ even / first 变体引用；同变体同文字跨节复用同一部件。
  const sectionRefs: SectionPartRefs[] = sectionList.map(() => ({ headers: {}, footers: {} }));
  const hfParts: Array<{ relId: string; kind: 'header' | 'footer'; partName: string; xml: string }> = [];
  const hfPartByKey = new Map<string, string>();
  let headerPartCount = 0;
  let footerPartCount = 0;
  const registerHeaderFooterPart = (
    kind: 'header' | 'footer',
    variant: HeaderFooterVariant,
    text: string,
    withPageField: boolean,
    align: DocxAlign | undefined
  ): string => {
    const key = [kind, variant, text, withPageField ? '1' : '0', align ?? ''].join('\u0000');
    const existing = hfPartByKey.get(key);
    if (existing) return existing;
    const index = kind === 'header' ? ++headerPartCount : ++footerPartCount;
    const relId = kind === 'header' ? `rIdHeader${index}` : `rIdFooter${index}`;
    const partName = kind === 'header' ? `word/header${index}.xml` : `word/footer${index}.xml`;
    const partBody =
      kind === 'header'
        ? `<w:hdr xmlns:w="${W_NS}" xmlns:r="${R_NS}">` +
          paragraphXml({ runs: text ? [{ text }] : [], ...(align ? { align } : {}) }, ctx) +
          `</w:hdr>`
        : `<w:ftr xmlns:w="${W_NS}" xmlns:r="${R_NS}">` +
          footerParagraphXml(text, withPageField, align) +
          `</w:ftr>`;
    hfParts.push({
      relId,
      kind,
      partName,
      xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${partBody}`
    });
    hfPartByKey.set(key, relId);
    return relId;
  };
  for (const [index, item] of sectionList.entries()) {
    const refs = sectionRefs[index]!;
    const defaultHeader = item.headerText;
    const defaultFooter = item.footerText !== undefined ? item.footerText : item.pageNumber ? '' : undefined;
    const variants: Array<{ variant: HeaderFooterVariant; header: string | undefined; footer: string | undefined }> = [
      { variant: 'default', header: defaultHeader, footer: defaultFooter }
    ];
    if (evenAndOddHeaders) {
      variants.push({
        variant: 'even',
        header: item.evenHeaderText ?? defaultHeader,
        footer: item.evenFooterText ?? defaultFooter
      });
    }
    if (item.titlePage) {
      variants.push({
        variant: 'first',
        header: item.firstHeaderText ?? defaultHeader,
        footer: item.firstFooterText ?? defaultFooter
      });
    }
    for (const { variant, header, footer } of variants) {
      if (header !== undefined) {
        refs.headers[variant] = registerHeaderFooterPart('header', variant, header, false, item.headerAlign);
      }
      if (footer !== undefined) {
        refs.footers[variant] = registerHeaderFooterPart(
          'footer',
          variant,
          footer,
          Boolean(item.pageNumber),
          item.footerAlign
        );
      }
    }
  }

  const bodyXml: string[] = [];
  if (spec.blocks && spec.blocks.length > 0) {
    let sectionIndex = 0;
    for (const block of spec.blocks) {
      if (block.type === 'paragraph') bodyXml.push(paragraphXml(block.paragraph, ctx));
      else if (block.type === 'sectionBreak') {
        // 分节符：上一节的 sectPr 放进一个只含 pPr 的段落（OOXML 的标准做法）。
        bodyXml.push(
          `<w:p><w:pPr>${sectPrXml(sectionList[sectionIndex], sectionRefs[sectionIndex]!)}</w:pPr></w:p>`
        );
        sectionIndex = Math.min(sectionIndex + 1, sectionList.length - 1);
      } else bodyXml.push(tableXml(block.table, ctx, contentWidthTw(sectionList[sectionIndex])));
    }
  } else {
    for (const paragraph of spec.paragraphs ?? []) bodyXml.push(paragraphXml(paragraph, ctx));
  }
  if (bodyXml.length === 0) bodyXml.push('<w:p/>');

  for (const part of hfParts) {
    documentRels.push(
      `<Relationship Id="${part.relId}" Type="${REL}/${part.kind}" Target="${part.partName.replace(/^word\//, '')}"/>`
    );
    files[part.partName] = strToU8(part.xml);
  }
  if (hasComments) {
    documentRels.push(`<Relationship Id="rIdComments" Type="${REL}/comments" Target="comments.xml"/>`);
    files['word/comments.xml'] = strToU8(commentsPartXml(comments));
  }
  if (footnotes.length > 0) {
    documentRels.push(`<Relationship Id="rIdFootnotes" Type="${REL}/footnotes" Target="footnotes.xml"/>`);
    files['word/footnotes.xml'] = strToU8(notesPartXml('footnotes', footnotes, ctx));
  }
  if (endnotes.length > 0) {
    documentRels.push(`<Relationship Id="rIdEndnotes" Type="${REL}/endnotes" Target="endnotes.xml"/>`);
    files['word/endnotes.xml'] = strToU8(notesPartXml('endnotes', endnotes, ctx));
  }
  if (hasSettings) {
    documentRels.push(`<Relationship Id="rIdSettings" Type="${REL}/settings" Target="settings.xml"/>`);
    files['word/settings.xml'] = strToU8(settingsXml(spec.notes ?? {}, evenAndOddHeaders));
  }
  for (const image of images) {
    documentRels.push(`<Relationship Id="${image.relId}" Type="${REL}/image" Target="${image.mediaPath}"/>`);
    files[`word/${image.mediaPath}`] = image.data;
  }

  files['word/document.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:m="${M_NS}" ` +
      `xmlns:wp="${WP_NS}" xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}"><w:body>` +
      bodyXml.join('') +
      sectPrXml(finalSection, sectionRefs[sectionRefs.length - 1]!) +
      `</w:body></w:document>`
  );

  const defaultFont = spec.styles.find((style) => style.defaultParagraph)?.font;
  const defaultSizeHalfPt = defaultFont?.sizeHalfPt ?? 21;
  const docDefaults = [rFonts(defaultFont), sz(defaultSizeHalfPt)].join('');
  const docDefaultsXml = spec.omitDefaultRunFormatting
    ? ''
    : `<w:docDefaults><w:rPrDefault><w:rPr>${docDefaults}</w:rPr></w:rPrDefault>` +
      `<w:pPrDefault><w:pPr><w:spacing w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`;
  files['word/styles.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:styles xmlns:w="${W_NS}">` +
      docDefaultsXml +
      spec.styles.map((style) => styleXml(style, defaultSizeHalfPt)).join('') +
      `</w:styles>`
  );

  files['word/_rels/document.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      documentRels.join('') +
      `</Relationships>`
  );

  files['_rels/.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rIdDoc" Type="${REL}/officeDocument" Target="word/document.xml"/>` +
      `<Relationship Id="rIdCore" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
      `</Relationships>`
  );

  const title = spec.title?.trim() ? escapeXml(spec.title.trim()) : '';
  const creator = spec.creator?.trim() ? escapeXml(spec.creator.trim()) : '';
  files['docProps/core.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
      `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ` +
      `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      (title ? `<dc:title>${title}</dc:title>` : '') +
      (creator
        ? `<dc:creator>${creator}</dc:creator><cp:lastModifiedBy>${creator}</cp:lastModifiedBy>`
        : '') +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>` +
      `</cp:coreProperties>`
  );

  const imageExtensions = [...new Set(images.map((image) => imageExtension(image.mediaPath, image.mime)))];
  const overrides = [
    ['/word/document.xml', CONTENT_TYPE.document],
    ['/word/styles.xml', CONTENT_TYPE.styles],
    ...hfParts
      .filter((part) => part.kind === 'header')
      .map((part): [string, string] => [`/${part.partName}`, CONTENT_TYPE.header]),
    ...hfParts
      .filter((part) => part.kind === 'footer')
      .map((part): [string, string] => [`/${part.partName}`, CONTENT_TYPE.footer]),
    ...(footnotes.length > 0 ? [['/word/footnotes.xml', CONTENT_TYPE.footnotes]] : []),
    ...(endnotes.length > 0 ? [['/word/endnotes.xml', CONTENT_TYPE.endnotes]] : []),
    ...(hasComments ? [['/word/comments.xml', CONTENT_TYPE.comments]] : []),
    ...(hasSettings ? [['/word/settings.xml', CONTENT_TYPE.settings]] : []),
    ['/docProps/core.xml', CONTENT_TYPE.core]
  ] as Array<[string, string]>;
  files['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      imageExtensions
        .map((extension) => `<Default Extension="${extension}" ContentType="${IMAGE_CONTENT_TYPES[extension] ?? 'image/png'}"/>`)
        .join('') +
      overrides.map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join('') +
      `</Types>`
  );

  return zipSync(files);
}

/** 媒体扩展名：优先按 mime 判断，其次按原文件名。 */
function imageExtension(fileName: string, mime: string): string {
  const byMime: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpeg',
    'image/jpg': 'jpeg',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/x-ms-bmp': 'bmp',
    'image/tiff': 'tiff'
  };
  const fromMime = byMime[mime.toLowerCase()];
  if (fromMime) return fromMime;
  const match = /\.([A-Za-z0-9]+)$/.exec(fileName);
  const fromName = match?.[1]?.toLowerCase();
  return fromName && IMAGE_CONTENT_TYPES[fromName] ? fromName : 'png';
}
