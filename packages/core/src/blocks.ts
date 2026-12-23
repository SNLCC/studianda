/**
 * 文献内容块 / 章节识别。
 *
 * 目的：把"按行切出来的文本"还原成**可引用的单位**——章节标题、自然段、列表项、
 * 图表题注、公式、脚注、参考文献条目——供导航、引用锚定与问答索引使用。
 *
 * 与 `structure.ts` 的分工：
 * - `structure.documentStructure` 只给"标题在**哪一页**"（页码粒度的目录/章节树）；
 * - 这里给出"标题在页面的**哪个位置**、正文被切成哪些块、块属于哪一节"（版面粒度）。
 *
 * 段落边界复用 `@studianda/shared` 的 `paragraphGroups`（阅读区批注也用同一套规则），
 * 所以界面里选中的"一段"与问答索引里的"一块"是同一段文字。
 *
 * 全部是纯函数：输入 `PdfLayout`（页面行 + 归一化 bbox）与页遮罩，输出内容块与章节；
 * 不读数据库、不调模型、不联网。识别结果**不是**新的原文证据：块的 text 就是版面上
 * 同一段文字，块只是给它一个可引用的单位与位置。
 */
import { createHash } from 'node:crypto';
import { paragraphGroups, type ParagraphLine } from '@studianda/shared';
import type {
  ContentBlock,
  ContentBlockKind,
  DocumentBlocks,
  DocumentBlocksStats,
  DocumentLine,
  DocumentNoiseLine,
  DocumentSection,
  DocumentSectionKind,
} from '@studianda/shared';
import type { LayoutLine, PdfLayout } from './pdf-layout.js';
import {
  documentBodySize,
  endsSentenceLine,
  heading,
  readingOrderLines,
  repeatedMarginTexts,
  type PageMask
} from './structure.js';
import { looksLikeReferenceEntry, looksLikeReferenceText } from './references.js';

/**
 * 识别模型版本。字段语义或判定规则变化时 +1：Store 的结构缓存版本与接口返回的
 * `parserVersion` 都跟它走，旧缓存与旧引用不会悄悄沿用新语义。
 */
export const BLOCKS_PARSER_VERSION = 'blocks/5';

/** 块内容指纹：规范化空白后的 sha256 前 16 位。只用于发现「原文变了」，不做安全校验。 */
export function blockContentHash(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\s+/g, ' ').trim(), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

export interface RecognizeOptions {
  documentId?: string;
  /** 原文版本（Store 的结构缓存 stamp）；引用带上它判断原文是否已变。 */
  revision?: string;
  /** 文档标题：仅用于没有标题的"前置部分"（封面/版权页等）的展示，不参与判定。 */
  title?: string;
  /**
   * 已判定为"文献自带目录页"的页码。
   *
   * 目录页上的行也会被识别成标题块，若拿它们当章节边界，一本 300 页的书会在目录页上
   * 凭空长出十几节，`:decompose` 于是把目录条目当正文单元去读——既浪费又让真节的层级错位。
   * 这些页的标题**不开启新节**，其块并入前面那一节（通常是题名/前置部分）。
   * 判定由 `toc-pages.detectTocPages` 完成（见那里的实测裕度）。
   */
  tocPages?: readonly number[];
}

/** 列表项起始标记：项目符号，或"编号/字母 + 大写字母/汉字的后续内容"（避免把句中 "(3) write…" 当列表）。 */
const LIST_MARKER =
  /^(?:[•·▪◦‣※*+\-–—]\s+|(?:[\[(]?[0-9]{1,3}[.)\]]|[a-zA-Z][.)])\s+(?:[A-Z\u4e00-\u9fff]))/;

/** 图表题注 / 数据来源行。 */
const CAPTION_LABEL =
  /^(?:fig(?:ure)?\.?|table|图|表)\s*[0-9IVXLC一二三四五六七八九十]+(?=\s|[.:：、—–-]|$)/i;
/** 题注标签后的分隔符：有分隔符基本可确认是题注（"Table I. 标题"）。 */
const CAPTION_SEPARATOR = /^[\s:：.．、—–-]+/;
/** 数据来源行（题注/表注的一部分）。 */
const SOURCE_LINE = /^(?:source|资料来源|数据来源)\s*[:：]/i;

/** 作者/单位/邮箱这类首页装饰行：即使居中、字号偏大也不该当成章节标题。 */
const AUTHOR_OR_AFFILIATION =
  /(?:\bauthors?\b|\bcorresponding\s+author\b|作者|@|大学|学院|研究院|研究所|university|college|institute|department|laborator|school\s+of)/i;

/** 明显的数学/公式符号（带 g，用于数符号个数；非 g 的 match().length 恒为 1）。 */
const FORMULA_SYMBOL = /[=∑∫√≈≤≥∞∂∇±×÷≠∈⊂⊆∪∩∀∃→←↔]/g;

const REFERENCE_TITLE =
  /^(?:references?|bibliography|works\s+cited|literature\s+cited|参考文献|引用文献|参考资料)$/i;
const APPENDIX_TITLE = /^(?:appendix|appendices|附录)$/i;
const ABSTRACT_TITLE = /^(?:abstract|摘要)$/i;

const DEFAULT_BODY_SIZE = 0.012;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * 标题层级：`2.1 Methods` → 2，`第三章`/`Chapter 3`/`I.` → 1，`A.`/`一、` → 2，`（一）` → 3。
 *
 * 只按文字编号判断，不看字号；字号只影响"是不是标题"（见 `heading` 与居中/放大规则）。
 */
export function headingLevel(text: string): number {
  const line = text.trim();
  const numbered = line.match(/^(\d+(?:[.．]\d+){0,3})[.)、．）]?[\s、]+/);
  if (numbered?.[1]) return Math.min(4, numbered[1].split(/[.．]/).length);
  const chapter = line.match(/^第[一二三四五六七八九十百千\d]+([章节节篇部])/);
  if (chapter) return chapter[1] === '章' ? 1 : 2;
  if (/^(?:chapter\s+[ivxlcdm\d]+|section\s+[ivxlcdm\d]+|part\s+[ivxlcdm\d]+)/i.test(line)) return 1;
  if (/^[IVXLC]{1,6}\.\s+\S/.test(line)) return 1;
  if (/^[A-Z]\.\s+[A-Z][a-z]/.test(line)) return 2;
  if (/^[（(][一二三四五六七八九十百千]{1,4}[)）]/.test(line)) return 3;
  if (/^[一二三四五六七八九十]{1,4}[、.)）]\s*/.test(line)) return 2;
  return 1;
}

/**
 * 章节标题匹配用的归一化。
 *
 * 中文 PDF 常见逐字空格（`参 考 文 献`），标题/章节判定前先去掉汉字之间的空白；
 * 英文仍保留词间空格。
 */
function normalizeSectionTitle(title: string): string {
  // 中文 PDF 常见全角字母/数字/括号（"［参考文献］"、"ＲＥＦＥＲＥＮＣＥＳ"），
  // 先按 NFKC 归一，再处理逐字空格；原文标题仍按 block.text 返回，不改写。
  return title
    .normalize('NFKC')
    .replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 小节标题的"可比较形式"：去包裹括号与尾部标点（"参考文献："、"［参考文献］"）。 */
function normalizeSectionToken(title: string): string {
  return normalizeSectionTitle(title)
    .replace(/^[\s\[【（(「『《]+/, '')
    .replace(/[\s\]】）)」』》:：.。、,，;；—–-]+$/, '');
}

/** 一行是否本身就是章节标题（即使字号普通、没被识别成 heading，如逐字空格的「参 考 文 献」）。 */
function isSectionTitleLine(text: string): boolean {
  const normalized = normalizeSectionTitle(text);
  if (normalized.length > 40) return false;
  return sectionKindOf(normalized) !== 'body';
}

/** 小节类别：摘要 / 参考文献 / 附录 / 正文（空标题视为前置部分）。 */
export function sectionKindOf(title: string): DocumentSectionKind {
  const text = normalizeSectionToken(title);
  if (!text) return 'front';
  if (ABSTRACT_TITLE.test(text)) return 'abstract';
  if (REFERENCE_TITLE.test(text)) return 'references';
  if (APPENDIX_TITLE.test(text)) return 'appendix';
  if (/^(?:appendix|appendices|附录)\b/i.test(text)) return 'appendix';
  if (/^(?:references?|bibliography|works\s+cited|参考文献)\b/i.test(text)) return 'references';
  return 'body';
}

/**
 * 归一化标题文本，用于把 PDF 目录项与版面上的标题行对上：
 * 去编号、去标点空白、统一大小写。
 */
export function normalizeHeadingTitle(text: string): string {
  return text
    .toLowerCase()
    .replace(
      /^(?:第[一二三四五六七八九十百千\d]+[章节节]|chapter\s+[ivxlcdm\d]+|section\s+[ivxlcdm\d]+|part\s+[ivxlcdm\d]+)/i,
      ''
    )
    .replace(/^[\s\d.)、:：\-–—]+/, '')
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

function isListLine(text: string): boolean {
  return LIST_MARKER.test(text.trim());
}

function isCaptionLine(text: string): boolean {
  const line = text.trim();
  if (!line) return false;
  if (SOURCE_LINE.test(line)) return true;
  const label = line.match(CAPTION_LABEL);
  if (!label) return false;
  const rest = line.slice(label[0].length);
  const separator = rest.match(CAPTION_SEPARATOR)?.[0] ?? '';
  const body = rest.slice(separator.length).trim();
  if (!body) return true; // 只有 "Table 1" / "图 2"
  const hasDelimiter = /[:：.．、—–-]/.test(separator);
  // 「Table I lists the approximate point sizes…」「Figure 3 shows that…」是正文句子（小写动词开头），
  // 没有题注分隔符时不能当题注——实测里整段正文会被误标成 caption。
  // 中文同理：「图1显示了…。」这类带句末标点的行是正文引用，不是题注。
  if (!hasDelimiter && /^[a-z]/.test(body)) return false;
  if (!hasDelimiter && /[。！？；]$/.test(line)) return false;
  // 题注是短标签行（可跨 1–3 行），超过 240 字符的按正文处理。
  if (line.length > 240) return false;
  return true;
}

function isFormulaLine(text: string): boolean {
  const line = text.trim();
  if (!line || line.length > 160) return false;
  const symbols = line.match(FORMULA_SYMBOL)?.length ?? 0;
  if (symbols < 2) return false;
  // 正文句子也可能含 1–2 个数学符号；要求符号密度高、连续词少。
  const words = line.match(/[A-Za-z\u4e00-\u9fff]{2,}/g)?.length ?? 0;
  return symbols >= 2 && words <= 6;
}

interface Geometry {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** 归一化字号（页面高度占比）。 */
  size: number;
  /** 行内最大空白（表格列间距），无则 0。 */
  gap: number;
}

/**
 * 把一组行拆成多个块：
 * - 列表项必须各自成块，不能把后面正文并进列表里；
 * - 标题行（文字规则命中）也要单独成块——中文「（一）」这类编号在段落几何规则里
 *   可能被判成上一段的续行，不拆出来会被并进正文、StructurePanel 里看不到层级。
 */
function splitGroup(group: ParagraphLine[], bodySize: number): ParagraphLine[][] {
  const parts: ParagraphLine[][] = [];
  let current: ParagraphLine[] = [];
  for (const line of group) {
    const startsHeading = heading(line.text, line.size, bodySize) !== null;
    if (current.length > 0 && (isListLine(line.text) || startsHeading)) {
      parts.push(current);
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

function groupText(lines: ParagraphLine[]): string {
  let output = '';
  for (const line of lines) {
    const text = line.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (!output) {
      output = text;
      continue;
    }
    const previous = output.slice(-1);
    const next = text.charAt(0);
    const cjk = /[\u2e80-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
    output +=
      output.endsWith('-') || cjk.test(previous) || cjk.test(next) ? text : ` ${text}`;
  }
  return output.trim();
}

function classifyGroup(
  lines: ParagraphLine[],
  gaps: number[],
  bodySize: number,
  pageMaxSize: number
): { kind: ContentBlockKind; level?: number } {
  const text = groupText(lines);
  if (!text) return { kind: 'paragraph' };
  const first = lines[0] as ParagraphLine;
  const last = lines[lines.length - 1] as ParagraphLine;
  const single = lines.length === 1;

  // 0) 作者/单位行：居中、字号偏大也排除，不当作章节起点。
  const comma = text.includes(',') || text.includes('，');
  const authorWord = /\bauthors?\b|corresponding\s+author|@|作者/i.test(text);
  const smallSize = bodySize > 0 && first.size <= bodySize * 1.06;
  const explicitNumber = /^\d+(?:\.\d+){0,3}[.)]/.test(text);
  if (
    single &&
    !explicitNumber &&
    AUTHOR_OR_AFFILIATION.test(text) &&
    (comma || authorWord || smallSize)
  ) {
    return { kind: 'paragraph' };
  }

  // 1) 标题：文字规则（`heading`）或版面迹象（字号明显大、居中短行）。
  const strongHeading = heading(text, first.size, bodySize);
  if (single) {
    const centered =
      first.right - first.left < 0.55 &&
      Math.abs((first.left + first.right) / 2 - 0.5) < 0.055;
    // 居中短行只有在"本页最大字号"量级时才是标题（避免作者/副标题/页眉被当成章节）。
    const titleSized = pageMaxSize <= 0 || first.size >= pageMaxSize * 0.98;
    // 纯页码（"４０１"）与纯标点行没有词，字号偏大也不能当标题/章节边界。
    const hasWord = /[\p{L}\u3400-\u9fff]/u.test(text);
    const looksHeading =
      hasWord &&
      (strongHeading !== null ||
        (centered && titleSized && first.size >= bodySize * 1.18) ||
        first.size > bodySize * 1.3);
    // 带书目标志的长行（"1. Smith, J. Journal A, 2020…"）是页下注引用，不是章节标题。
    const citationLine = looksLikeReferenceText(text) && text.length > 30;
    if (looksHeading && !citationLine) {
      return { kind: 'heading', level: strongHeading?.level ?? headingLevel(text) };
    }
  }

  // 2) 题注 / 公式：即使多行也各自独立。
  if (isCaptionLine(text)) return { kind: 'caption' };
  if (single && isFormulaLine(text)) return { kind: 'formula' };

  // 3) 表格行：行内出现明显列间距（`LayoutLine.gap` 记录行内最大空白宽度）。
  if (gaps.some((gap) => gap >= 0.03)) {
    const tableLike = single || gaps.filter((gap) => gap >= 0.03).length >= lines.length / 2;
    if (tableLike) return { kind: 'table' };
  }

  // 4) 页下注的书目式引用：编号 + 书目内容，先于"列表项"识别（否则 "1. Smith…" 会被当列表）。
  if (single && looksLikeReferenceText(text) && first.size < bodySize * 0.92 && last.bottom > 0.7) {
    return { kind: 'footnote' };
  }

  // 5) 列表项：以项目符号/编号开头（编号标题已在上面识别掉了）。
  if (isListLine(text)) return { kind: 'list' };

  // 6) 脚注：字号明显小于正文、贴近页底、且是短块。
  if (lines.length <= 3 && bodySize > 0 && first.size < bodySize * 0.88 && last.bottom > 0.8) {
    return { kind: 'footnote' };
  }

  return { kind: 'paragraph' };
}

interface Boundary {
  block: number;
  title: string;
  level: number;
}

/** 用 PDF 书签目录生成章节边界：把每个目录项落到页面上最像它的块。 */
function outlineBoundaries(layout: PdfLayout, blocks: ContentBlock[]): Boundary[] {
  if (layout.outline.length === 0 || blocks.length === 0) return [];
  const byPage = new Map<number, number[]>();
  blocks.forEach((block, index) => {
    const list = byPage.get(block.page);
    if (list) list.push(index);
    else byPage.set(block.page, [index]);
  });
  const used = new Set<number>();
  const boundaries: Boundary[] = [];
  for (const entry of layout.outline) {
    const candidates = byPage.get(entry.page) ?? [];
    if (candidates.length === 0) continue;
    const wanted = normalizeHeadingTitle(entry.title);
    let found = -1;
    if (wanted) {
      found =
        candidates.find((index) => normalizeHeadingTitle(blocks[index]!.text) === wanted) ?? -1;
      if (found < 0) {
        found =
          candidates.find((index) => {
            const current = normalizeHeadingTitle(blocks[index]!.text);
            if (!current || current.length < 2) return false;
            return current.includes(wanted) || wanted.includes(current);
          }) ?? -1;
      }
    }
    if (found < 0) {
      found = candidates.find((index) => blocks[index]!.kind === 'heading') ?? candidates[0]!;
    }
    if (used.has(found)) continue;
    used.add(found);
    boundaries.push({
      block: found,
      title: entry.title.trim() || blocks[found]!.text,
      level: Math.max(1, Math.trunc(entry.level ?? 1))
    });
  }
  return boundaries.sort((left, right) => left.block - right.block);
}

/** 没有目录时，用识别出的标题块当章节边界。`skipPages` 里的页（目录页）不产生边界。 */
function headingBoundaries(
  blocks: ContentBlock[],
  skipPages?: ReadonlySet<number>
): Boundary[] {
  const boundaries: Boundary[] = [];
  let inReferences = false;
  blocks.forEach((block, index) => {
    const heading = block.kind === 'heading';
    const sectionTitle = isSectionTitleLine(block.text);
    if (!heading && !sectionTitle) return;
    // 参考文献区里的"标题"多数是被误判的条目（"1. Smith, J. …"），不当章节边界。
    if (inReferences) return;
    // 目录页上的标题是目录条目，不是正文章节。
    if (skipPages?.has(block.page)) return;
    boundaries.push({
      block: index,
      title: block.text.trim(),
      level: heading ? Math.max(1, Math.trunc(block.level ?? 1)) : 1
    });
    if (sectionKindOf(block.text) === 'references') inReferences = true;
  });
  return boundaries;
}

function sectionsFromBoundaries(
  blocks: ContentBlock[],
  boundaries: Boundary[],
  origin: 'outline' | 'heading',
  fallbackTitle: string,
  tocPages: readonly number[] = []
): DocumentSection[] {
  if (boundaries.length === 0) return [];
  const sections: DocumentSection[] = [];
  // 首个标题之前的块（封面、版权页、题名/摘要）单独成"前置部分"。
  if (boundaries[0]!.block > 0) {
    sections.push({
      index: 0,
      id: 's0',
      title: fallbackTitle.trim(),
      level: 0,
      kind: 'front',
      origin,
      pageStart: blocks[0]!.page,
      pageEnd: blocks[boundaries[0]!.block - 1]!.page,
      blockStart: 0,
      blockEnd: boundaries[0]!.block - 1,
      parent: null,
      parentId: null,
      titleBlockId: '',
      lineStart: 0,
      lineEnd: 0,
      charStart: 0,
      charEnd: 0
    });
  }
  const stack: number[] = [];
  boundaries.forEach((boundary, position) => {
    const nextBlock =
      position + 1 < boundaries.length ? boundaries[position + 1]!.block : blocks.length;
    while (stack.length > 0) {
      const top = sections[stack[stack.length - 1]!];
      if (!top || top.level < boundary.level) break;
      stack.pop();
    }
    const index = sections.length;
    const parentIndex = stack.length > 0 ? stack[stack.length - 1]! : null;
    sections.push({
      index,
      id: `s${index}`,
      title: boundary.title,
      level: boundary.level,
      kind: sectionKindOf(boundary.title),
      origin,
      pageStart: blocks[boundary.block]!.page,
      pageEnd: blocks[Math.max(boundary.block, nextBlock - 1)]!.page,
      blockStart: boundary.block,
      blockEnd: nextBlock - 1,
      parent: parentIndex,
      parentId: parentIndex === null ? null : `s${parentIndex}`,
      titleBlockId: '',
      lineStart: 0,
      lineEnd: 0,
      charStart: 0,
      charEnd: 0
    });
    stack.push(index);
  });
  // 吞并了目录页的那一节（通常是题名页 + 目录）整段都是前置材料，标成 front：
  // 这样结构性排除（references / appendix / front）会跳过它，不会把目录条目当正文读。
  // 只在「这一节结束于目录页」时改标——若真节一路跨过目录页，宁可保留 body，不吞掉正文。
  if (tocPages.length > 0) {
    const lastTocPage = Math.max(...tocPages);
    for (const section of sections) {
      if (section.kind !== 'body') continue;
      if (section.pageStart <= lastTocPage && section.pageEnd <= lastTocPage) {
        section.kind = 'front';
      }
    }
  }
  return sections;
}

/**
 * 栏/页断点处的续段合并：上一块收在页面或栏底部、末尾没有句末标点，
 * 下一块从顶部开始且首字符不是大写/数字（即上一句的继续），就把两块接回一段。
 *
 * 典型的错误切分：双栏论文左栏最后一句被栏沟硬切开，右栏顶部接着 "moderate gutter. …"，
 * 段落识别会因为左右栏几何不同把后半句单独成块。
 */
/**
 * 合并两块时把下一块的行归属接到上一块后面。合并只发生在相邻块之间，
 * 所以行序号区间天然连续，不需要重排。
 */
function absorbMembers(
  members: Map<ContentBlock, number[]>,
  upper: ContentBlock,
  lower: ContentBlock
): void {
  const head = members.get(upper);
  const tail = members.get(lower);
  if (head && tail) members.set(upper, [...head, ...tail]);
  members.delete(lower);
}

function mergeColumnContinuations(
  blocks: ContentBlock[],
  members: Map<ContentBlock, number[]>
): void {
  const CJK = /[\u2e80-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
  const glue = (upper: string, lower: string): string => {
    if (upper.endsWith('-')) return upper + lower;
    if (CJK.test(upper.slice(-1)) || CJK.test(lower.charAt(0))) return upper + lower;
    return `${upper} ${lower}`;
  };
  for (let index = 0; index + 1 < blocks.length; ) {
    const upper = blocks[index]!;
    const lower = blocks[index + 1]!;
    const continues =
      upper.kind === 'paragraph' &&
      lower.kind === 'paragraph' &&
      (lower.page === upper.page || lower.page === upper.page + 1) &&
      // 上一块收在页/栏底部、下一块从页/栏顶部开始。
      upper.bbox[3] >= 0.72 &&
      lower.bbox[1] <= 0.35 &&
      // 上一块没写完（末尾没有句末标点），下一块不是大写/数字开头（新句/编号）。
      !endsSentenceLine(upper.text) &&
      /^[a-z\u3400-\u9fff]/.test(lower.text.trim());
    if (!continues) {
      index += 1;
      continue;
    }
    upper.text = glue(upper.text.trim(), lower.text.trim());
    upper.bbox = [
      Math.min(upper.bbox[0], lower.bbox[0]),
      Math.min(upper.bbox[1], lower.bbox[1]),
      Math.max(upper.bbox[2], lower.bbox[2]),
      Math.max(upper.bbox[3], lower.bbox[3])
    ];
    upper.lines += lower.lines;
    absorbMembers(members, upper, lower);
    blocks.splice(index + 1, 1);
  }
}

/**
 * 跨行标题合并：版面把一条长标题折成两三行时，每一行都会被识别成独立 heading 块，
 * 于是同一页上凭空多出「录」「为例」「社会史考察」这种一节。
 *
 * 只合并**看起来是同一句被折断**的情况，判据全部是版面/文本形状，不含语义猜测：
 * - 同页、同层级、垂直相邻（下一块紧贴上一块下方，不在另一栏或另一处）；
 * - 两块高度接近（同一字号），下一块不以编号/章节标记开头（"I." "一、" "Chapter" 都是新标题）；
 * - 下一块很短（≤24 字）且不以大写拉丁字母/数字/项目符号开头；
 * - 上一块"看起来没说完"：长度 > 12 字，或以连接词/冒号/破折号收尾。
 *
 * 反例保护：论文里 `ABSTRACT` + `Keywords` 这种相邻同级标题不会被合并（上块 8 字且不以连接词结尾）。
 */
const HEADING_CONTINUATION_MAX = 24;
const HEADING_OPEN_ENDED_MIN = 12;
/** 新标题/新章节的起始标记：出现在下一块开头就说明它不是上一句的续行。 */
const HEADING_START_MARKER =
  /^(?:第\s*[0-9一二三四五六七八九十百]+\s*[章节節篇部]|[0-9]+(?:\.[0-9]+)*[.．、)）]?\s|[（(]?[0-9一二三四五六七八九十百]+[)）.．、]\s?|[IVXLC]{1,6}[.．]\s|[A-Z][.．]\s|(?:chapter|section|part|appendix)\b|附\s*录|参考\s*文献|参考\s*书目|abstract\b|摘\s*要|keywords?\b|关键\s*词|目\s*录|contents\b)/i;
/** 上一块以这些结尾时几乎肯定是断在中间的标题。 */
const HEADING_OPEN_END =
  /[的与和及、:：,，;；\-–—]$/;

function mergeSplitHeadings(
  blocks: ContentBlock[],
  members: Map<ContentBlock, number[]>
): void {
  const CJK = /[\u2e80-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
  for (let index = 0; index + 1 < blocks.length; ) {
    const upper = blocks[index]!;
    const lower = blocks[index + 1]!;
    if (upper.kind !== 'heading' || lower.kind !== 'heading') {
      index += 1;
      continue;
    }
    const upperHeight = upper.bbox[3] - upper.bbox[1];
    const lowerHeight = lower.bbox[3] - lower.bbox[1];
    const lowerText = lower.text.trim();
    const upperText = upper.text.trim();
    const sameBlockFlow =
      upper.page === lower.page &&
      (upper.level ?? 1) === (lower.level ?? 1) &&
      lower.bbox[1] >= upper.bbox[3] - 0.005 &&
      lower.bbox[1] - upper.bbox[3] <= Math.max(0.03, upperHeight * 1.2) &&
      upperHeight > 0 &&
      lowerHeight / upperHeight >= 0.7 &&
      lowerHeight / upperHeight <= 1.4;
    const looksLikeContinuation =
      lowerText.length > 0 &&
      lowerText.length <= HEADING_CONTINUATION_MAX &&
      !HEADING_START_MARKER.test(lowerText) &&
      !/^[A-Z0-9•·▪◦‣※*+\-–—]/.test(lowerText);
    const upperOpenEnded =
      upperText.length > HEADING_OPEN_ENDED_MIN || HEADING_OPEN_END.test(upperText);
    if (!sameBlockFlow || !looksLikeContinuation || !upperOpenEnded) {
      index += 1;
      continue;
    }
    const joiner =
      CJK.test(upperText.slice(-1)) || CJK.test(lowerText.charAt(0)) ? '' : ' ';
    upper.text = `${upperText}${joiner}${lowerText}`;
    upper.bbox = [
      Math.min(upper.bbox[0], lower.bbox[0]),
      Math.min(upper.bbox[1], lower.bbox[1]),
      Math.max(upper.bbox[2], lower.bbox[2]),
      Math.max(upper.bbox[3], lower.bbox[3])
    ];
    upper.lines += lower.lines;
    absorbMembers(members, upper, lower);
    blocks.splice(index + 1, 1);
  }
}

/**
 * 表格行合并：段落识别按左边界/缩进把同一张表的每一行切成独立块，
 * 这里把同页、垂直相邻、水平重叠的连续 table 块合回一张表。
 */
function mergeTableRows(
  blocks: ContentBlock[],
  members: Map<ContentBlock, number[]>
): void {
  const ROW_GAP = 0.03;
  for (let index = 0; index + 1 < blocks.length; ) {
    const upper = blocks[index]!;
    const lower = blocks[index + 1]!;
    const sameTable =
      upper.kind === 'table' &&
      lower.kind === 'table' &&
      upper.page === lower.page &&
      lower.bbox[1] - upper.bbox[3] <= ROW_GAP &&
      upper.bbox[0] <= lower.bbox[2] &&
      lower.bbox[0] <= upper.bbox[2];
    if (!sameTable) {
      index += 1;
      continue;
    }
    upper.text = `${upper.text.trim()}\n${lower.text.trim()}`;
    upper.bbox = [
      Math.min(upper.bbox[0], lower.bbox[0]),
      Math.min(upper.bbox[1], lower.bbox[1]),
      Math.max(upper.bbox[2], lower.bbox[2]),
      Math.max(upper.bbox[3], lower.bbox[3])
    ];
    upper.lines += lower.lines;
    absorbMembers(members, upper, lower);
    blocks.splice(index + 1, 1);
  }
}

/** 页边纯页码/罗马数字：只从内容块识别中排除，不改页文本与证据。 */
function isMarginPageNumber(line: LayoutLine, pageHeight: number): boolean {
  const text = line.text.replace(/\s+/g, '');
  if (!/^(?:[-–—]?\d{1,4}|[ivxlcdmIVXLCDM]{1,7}|第?\d{1,4}页?)[-–—]?$/.test(text)) {
    return false;
  }
  const nearTop = line.bbox[1] < 0.08;
  const nearBottom = line.bbox[3] > 0.92;
  return nearTop || nearBottom;
}
/**
 * 识别整篇文献的内容块与章节。
 *
 * 输入 `masks` 与 `getStructure` 同口径：遮罩掉的区域不参与识别，也不会出现在块文本里。
 * 行序与 `structure.readingOrderLines` 一致：双栏页按"左栏整栏 → 右栏"识别，
 * 因此段落不会横跨两栏串行。
 */
export function recognizeBlocks(
  layout: PdfLayout,
  masks: PageMask[] = [],
  options: RecognizeOptions = {}
): DocumentBlocks {
  const marginNoise = repeatedMarginTexts(layout);
  // 全篇正文字号中位数（pt）：单页中位数在封面/整页标题页会偏大，
  // 用它当分类基准才能把「正文字号」判准（字号以页面高度占比传给分类器）。
  const layoutBodySizePt = documentBodySize(layout, masks, marginNoise);
  const blocks: ContentBlock[] = [];
  // 逐行记录（文档级行序号 1 起）与「块 → 行」归属。行归属必须跟着块跨越合并走，
  // 否则合并之后块的 lineStart/lineEnd 会指到别的块用的行上。
  const linesOut: DocumentLine[] = [];
  const members = new Map<ContentBlock, number[]>();
  // 页眉/页脚/页边页码的框：它们只从内容块里排除，同时留给阅读页选区/复制过滤，
  // 否则会出现「识别不认这段文字，用户拖选却照样复制走」的口径分叉。
  const noise: DocumentNoiseLine[] = [];
  let pagesWithoutText = 0;

  for (const page of layout.pages) {
    const pageHeight = page.height > 0 ? page.height : 1;
    const pageLines = readingOrderLines(page, masks).filter((line) => {
      const text = line.text.replace(/\s+/g, ' ').trim();
      if (marginNoise.has(text)) {
        noise.push({
          page: page.page,
          bbox: [line.bbox[0], line.bbox[1], line.bbox[2], line.bbox[3]],
          kind: 'margin'
        });
        return false;
      }
      if (isMarginPageNumber(line, page.height)) {
        noise.push({
          page: page.page,
          bbox: [line.bbox[0], line.bbox[1], line.bbox[2], line.bbox[3]],
          kind: 'page-number'
        });
        return false;
      }
      return true;
    });
    if (pageLines.length === 0) {
      pagesWithoutText += 1;
      continue;
    }
    const firstLineIndex = linesOut.length;
    for (const line of pageLines) {
      linesOut.push({
        line: linesOut.length + 1,
        page: page.page,
        text: line.text,
        bbox: [line.bbox[0], line.bbox[1], line.bbox[2], line.bbox[3]],
        blockId: ''
      });
    }
    const lines = pageLines;

    const geometries = new Map<LayoutLine, Geometry>();
    const paragraphLines: ParagraphLine[] = [];
    for (const line of lines) {
      const size =
        typeof line.size === 'number' && line.size > 0 ? line.size / pageHeight : 0;
      const geometry: Geometry = {
        left: line.bbox[0],
        top: line.bbox[1],
        right: line.bbox[2],
        bottom: line.bbox[3],
        size,
        gap: line.gap ?? 0
      };
      geometries.set(line, geometry);
      paragraphLines.push({
        text: line.text,
        left: geometry.left,
        top: geometry.top,
        right: geometry.right,
        bottom: geometry.bottom,
        size
      });
    }
    const pageBodySize =
      median(
        [...geometries.values()]
          .filter((geometry) => geometry.right - geometry.left > 0.12 && geometry.size > 0)
          .map((geometry) => geometry.size)
      ) || 0;
    // 优先用全篇中位数（换算成当前页的高度占比）；全篇没有字号信息时退回本页中位数。
    const documentBodySizeRatio =
      layoutBodySizePt != null && layoutBodySizePt > 0 ? layoutBodySizePt / pageHeight : 0;
    const bodySize = documentBodySizeRatio > 0 ? documentBodySizeRatio : pageBodySize || DEFAULT_BODY_SIZE;
    // 缺字号的行（OCR 页可能没有字号）用页面正文字号兜底，避免整页被判成"小字脚注"。
    for (const geometry of geometries.values()) {
      if (geometry.size <= 0) geometry.size = bodySize;
    }
    for (const line of paragraphLines) {
      if (line.size <= 0) line.size = bodySize;
    }

    const aspect = page.height > 0 && page.width > 0 ? page.height / page.width : 1.414;
    const pageMaxSize = Math.max(
      0,
      ...[...geometries.values()].map((geometry) => geometry.size)
    );
    const groups = paragraphGroups(paragraphLines, aspect);
    const lineIndex = new Map<ParagraphLine, number>();
    paragraphLines.forEach((line, index) => lineIndex.set(line, index));
    // paragraphAt 可能从当前行向上走到已被上一组用掉的行（例如标题行紧贴上一段）：
    // 这里按「行只归一个块」过滤，避免同一行被两块重复收进去（内容块/统计会重复）。
    const usedLines = new Set<ParagraphLine>();

    for (const group of groups) {
      const fresh = group.lines.filter((line) => !usedLines.has(line));
      if (fresh.length === 0) continue;
      for (const line of fresh) usedLines.add(line);
      for (const part of splitGroup(fresh, bodySize)) {
        const text = groupText(part);
        if (!text) continue;
        const gaps = part.map((line) => {
          const index = lineIndex.get(line);
          const original = index === undefined ? undefined : lines[index];
          return original ? (geometries.get(original)?.gap ?? 0) : 0;
        });
        const classified = classifyGroup(part, gaps, bodySize, pageMaxSize);
        const block: ContentBlock = {
          id: `b${blocks.length}`,
          page: page.page,
          kind: classified.kind,
          ...(classified.level !== undefined ? { level: classified.level } : {}),
          section: -1,
          sectionId: '',
          text,
          bbox: [
            Math.min(...part.map((line) => line.left)),
            Math.min(...part.map((line) => line.top)),
            Math.max(...part.map((line) => line.right)),
            Math.max(...part.map((line) => line.bottom))
          ],
          lines: part.length,
          lineStart: 0,
          lineEnd: 0,
          charStart: 0,
          charEnd: 0,
          hash: '',
          precision: 'rect'
        };
        blocks.push(block);
        members.set(
          block,
          part.map((line) => firstLineIndex + (lineIndex.get(line) ?? 0))
        );
      }
    }
  }

  // 段落/表格/标题的跨块修补：都必须发生在章节边界之前（边界用块下标）。
  // members 跟着合并走：合并后的块仍要能说出自己由哪几行组成。
  mergeColumnContinuations(blocks, members);
  mergeTableRows(blocks, members);
  mergeSplitHeadings(blocks, members);
  // 修补后重排 id，保持「阅读顺序 b0..bn」的契约（同一版面重算结果一致）。
  blocks.forEach((block, index) => {
    block.id = `b${index}`;
  });

  // 章节边界：优先 PDF 目录；目录为空/对不上时退回版面标题规则。
  const tocPageSet =
    options.tocPages && options.tocPages.length > 0 ? new Set(options.tocPages) : undefined;
  const outline = outlineBoundaries(layout, blocks);
  const basis: 'outline' | 'heading' | 'none' =
    outline.length > 0
      ? 'outline'
      : blocks.some((block) => block.kind === 'heading')
        ? 'heading'
        : 'none';
  const boundaries = outline.length > 0 ? outline : headingBoundaries(blocks, tocPageSet);
  // PDF 书签目录可能没有「参考文献」：文末印刷的「参 考 文 献」即使没被识别成 heading，
  // 也要补一条章节边界，否则整段参考文献不会标成 reference，识别结果为空。
  if (!boundaries.some((boundary) => sectionKindOf(boundary.title) === 'references')) {
    const referenceIndex = blocks.findIndex(
      (block) =>
        !tocPageSet?.has(block.page) &&
        isSectionTitleLine(block.text) &&
        sectionKindOf(block.text) === 'references'
    );
    if (referenceIndex >= 0) {
      boundaries.push({
        block: referenceIndex,
        title: blocks[referenceIndex]!.text.trim(),
        level: 1
      });
      boundaries.sort((left, right) => left.block - right.block);
    }
  }
  const sections = sectionsFromBoundaries(
    blocks,
    boundaries,
    basis === 'outline' ? 'outline' : 'heading',
    options.title ?? '',
    options.tocPages ?? []
  );

  // 回填每块所属章节；参考文献小节里的正文块改标为 reference。
  sections.forEach((section) => {
    // 参考文献小节按位置切到文末，后面可能跟着责任编辑、英文标题/摘要等非条目内容：
    // 只标"像条目"或"上一段条目没收尾的续行"的块，别的块保持原类别。
    let previousReferenceOpen = false;
    for (let index = section.blockStart; index <= section.blockEnd; index += 1) {
      const block = blocks[index];
      if (!block) continue;
      block.section = section.index;
      block.sectionId = section.id;
      if (section.kind !== 'references') continue;
      // 小节的第一个块是「参考文献」标题本身：标题规则可能没把它判成 heading
      // （如全角括号的「［参考文献］」、带冒号的「参考文献：」），这里统一按 heading 保留，
      // 不能当条目；其余块（含被误判成标题的条目）都算条目。
      if (index === section.blockStart) {
        if (block.kind !== 'heading') {
          block.kind = 'heading';
          block.level = 1;
        }
        previousReferenceOpen = false;
        continue;
      }
      if (block.kind === 'caption') {
        previousReferenceOpen = false;
        continue;
      }
      const text = block.text.trim();
      const entryLike = looksLikeReferenceEntry(text);
      const continuation = previousReferenceOpen && !/^[［\[（(]?\s*\d{1,3}\s*[\]］)）.．、]/.test(text);
      if (entryLike || continuation) {
        // 被误判成标题的条目也改成条目；真正的标题（含"参考文献"本身）不动。
        if (block.kind !== 'heading') block.kind = 'reference';
        previousReferenceOpen = !/[。．.！？!?]\s*$/.test(text);
      } else {
        previousReferenceOpen = false;
      }
    }
  });

  // 块位置：行区间来自成员行，字符区间来自规范化全文（各块 text 以换行连接），
  // 指纹来自块文本。三者都在合并与章节回填之后计算，保证和最终块序一致。
  let textOffset = 0;
  for (const block of blocks) {
    const member = members.get(block);
    if (member && member.length > 0) {
      block.lineStart = member[0]! + 1;
      block.lineEnd = member[member.length - 1]! + 1;
      for (const position of member) {
        const line = linesOut[position];
        if (line) line.blockId = block.id;
      }
    }
    block.charStart = textOffset;
    block.charEnd = textOffset + block.text.length;
    textOffset = block.charEnd + 1;
    block.hash = blockContentHash(block.text);
  }

  // 章节区间由它覆盖的首末块给出；标题块只认首块本身是标题块的情况。
  for (const section of sections) {
    if (section.blockEnd < section.blockStart) continue;
    const first = blocks[section.blockStart];
    const last = blocks[section.blockEnd];
    if (!first || !last) continue;
    section.lineStart = first.lineStart;
    section.lineEnd = last.lineEnd;
    section.charStart = first.charStart;
    section.charEnd = last.charEnd;
    section.titleBlockId = first.kind === 'heading' ? first.id : '';
  }

  const stats: DocumentBlocksStats = {
    pages: layout.pages.length,
    blocks: blocks.length,
    lines: linesOut.length,
    pagesWithoutText,
    headings: 0,
    paragraphs: 0,
    lists: 0,
    tables: 0,
    captions: 0,
    formulas: 0,
    footnotes: 0,
    references: 0,
    sections: sections.length,
    basis
  };
  for (const block of blocks) {
    if (block.kind === 'heading') stats.headings += 1;
    else if (block.kind === 'paragraph') stats.paragraphs += 1;
    else if (block.kind === 'list') stats.lists += 1;
    else if (block.kind === 'table') stats.tables += 1;
    else if (block.kind === 'caption') stats.captions += 1;
    else if (block.kind === 'formula') stats.formulas += 1;
    else if (block.kind === 'footnote') stats.footnotes += 1;
    else if (block.kind === 'reference') stats.references += 1;
  }

  return {
    documentId: options.documentId ?? '',
    revision: options.revision ?? '',
    parserVersion: BLOCKS_PARSER_VERSION,
    sections,
    blocks,
    stats,
    lines: linesOut,
    noise
  };
}
