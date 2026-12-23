import type {
  CitationCheck,
  CitationRecord,
  ContentBlock,
  DocumentBlocks
} from '@studianda/shared';
import type { LayoutLine, LayoutPage } from './pdf-layout.js';
import { readingOrderLines, type PageMask } from './structure.js';

export interface LocatedQuote {
  bbox: [number, number, number, number];
  text: string;
}

const MIN_NEEDLE = 4;


function normalize(text: string): { chars: string; positions: number[] } {
  const chars: string[] = [];
  const positions: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (/\s/.test(char)) continue;
    chars.push(char);
    positions.push(index);
  }
  return { chars: chars.join(''), positions };
}

function lineParts(pageText: string, start: number, end: number): string[] {
  const parts: string[] = [];
  let offset = 0;
  for (const line of pageText.split('\n')) {
    const lineStart = offset;
    const lineEnd = offset + line.length;
    offset = lineEnd + 1;
    if (lineEnd <= start || lineStart >= end) continue;
    const piece = line.slice(
      Math.max(start, lineStart) - lineStart,
      Math.min(end, lineEnd) - lineStart
    );
    if (piece.trim()) parts.push(piece);
  }
  return parts;
}

function matchRank(needle: string, haystack: string): number {
  if (!needle) return 0;
  if (needle === haystack) return 2;
  if (haystack.includes(needle)) return 1;
  return 0;
}

/** 摘引必须在页文本中逐字找到，再映射到行框；找不到不猜位置。 */
export function locateQuote(
  pageText: string,
  quote: string,
  lines: LayoutLine[],
  minNeedle = MIN_NEEDLE
): LocatedQuote[] {
  const normalized = normalize(pageText);
  const { chars: needle } = normalize(quote);
  if (needle.length < minNeedle) return [];
  const index = normalized.chars.indexOf(needle);
  if (index < 0) return [];
  const start = normalized.positions[index]!;
  const end = normalized.positions[index + needle.length - 1]! + 1;

  const prepared = lines
    .map((line) => ({ line, text: normalize(line.text).chars }))
    .filter((entry) => entry.text);
  if (prepared.length === 0) return [];

  const boxes: LocatedQuote[] = [];
  let cursor = 0;
  for (const piece of lineParts(pageText, start, end)) {
    const target = normalize(piece).chars;
    if (target.length < minNeedle) continue;
    let best: LayoutLine | null = null;
    let bestRank = 0;
    let bestIndex = cursor;
    const positions = [
      ...Array.from({ length: prepared.length - cursor }, (_, offset) => cursor + offset),
      ...Array.from({ length: cursor }, (_, offset) => offset)
    ];
    for (const position of positions) {
      const entry = prepared[position]!;
      const rank = matchRank(target, entry.text);
      if (rank > bestRank) {
        best = entry.line;
        bestRank = rank;
        bestIndex = position;
        if (rank === 2) break;
      }
    }
    if (!best) continue;
    boxes.push({ bbox: best.bbox, text: piece.slice(0, 200) });
    cursor = bestIndex;
  }
  return boxes;
}

/** 把短语引文扩展到它所在的整句：用户点「个别词语」的引用时，高亮整句而不是一个词。 */
export function locateQuoteSentence(
  page: LayoutPage,
  quote: string,
  masks: PageMask[]
): LocatedQuote[] | null {
  const needle = normalize(quote).chars;
  if (needle.length === 0 || needle.length > 40) return null;
  // 本身已是整句/整段：不需要再扩。
  if (/[。！？；.!?;]/.test(quote)) return null;
  const lines = readingOrderLines(page, masks);
  const pageText = lines.map((line) => line.text).join('\n');
  const normalized = normalize(pageText);
  const index = normalized.chars.indexOf(needle);
  if (index < 0) return null;
  const start = normalized.positions[index]!;
  const end = normalized.positions[index + needle.length - 1]! + 1;
  let left = start;
  while (left > 0 && !/[。！？；.!?;\n]/.test(pageText[left - 1]!)) left -= 1;
  let right = end;
  while (right < pageText.length && !/[。！？；.!?;\n]/.test(pageText[right]!)) right += 1;
  if (right < pageText.length) right += 1;
  const sentence = pageText.slice(left, right).trim();
  if (sentence.length <= quote.length + 2 || sentence.length > 400) return null;
  const located = locateQuote(pageText, sentence, lines);
  return located.length > 0 ? located : null;
}

/** 二字片段的集合：用于“转述/概括”引文的近似定位（不要求逐字一致）。 */
function bigrams(value: string): Set<string> {
  const result = new Set<string>();
  for (let index = 0; index + 1 < value.length; index += 1) {
    result.add(value.slice(index, index + 2));
  }
  return result;
}

/**
 * 非逐字引文的区域定位：按二字片段重合度找页内最接近的一行。
 * 只用于“跳到页后给个大致区域”，不改变逐字核验口径；分数太低就不猜。
 */
export function fuzzyQuoteLines(
  page: LayoutPage,
  quote: string,
  masks: PageMask[],
  minScore = 0.3
): LocatedQuote[] {
  const raw = quote.trim();
  if (normalize(raw).chars.length < 8) return [];
  // 中文按二字片段比；英文按单词比——英文字符的二字片段全是 'go/th/er' 这类噪声，
  // 会把完全无关的英文行也匹配上（实测把跨页精确找回都抢掉了）。
  const latinOnly = /[A-Za-z]/.test(raw) && !/[\u4e00-\u9fff]/.test(raw);
  const tokensOf = (value: string): Set<string> => {
    if (latinOnly) {
      return new Set((value.toLowerCase().match(/[a-z]{2,}/g) ?? []));
    }
    return bigrams(normalize(value).chars);
  };
  const wanted = tokensOf(raw);
  if (wanted.size < 3) return [];
  const lines = readingOrderLines(page, masks);
  let best: { line: LayoutLine; score: number } | null = null;
  for (const line of lines) {
    const text = normalize(line.text).chars;
    if (text.length < 4) continue;
    const got = tokensOf(line.text);
    let shared = 0;
    for (const token of wanted) if (got.has(token)) shared += 1;
    const score = shared / wanted.size;
    if (!best || score > best.score) best = { line, score };
  }
  if (!best || best.score < minScore) return [];
  return [{ bbox: best.line.bbox, text: best.line.text.slice(0, 200) }];
}

export function locateQuoteOnPage(
  page: LayoutPage,
  quote: string,
  masks: PageMask[]
): LocatedQuote[] {
  const lines = readingOrderLines(page, masks);
  const pageText = lines.map((line) => line.text).join('\n');
  return locateQuote(pageText, quote, lines);
}

/**
 * 跨页找回的页序：从最近到最远、不含自身。
 * 只用于"记录页没找到"时按页查找已有文本，不改变逐字校验口径。
 */
export function searchOrder(page: number, total: number, maxPages = 60): number[] {
  const order: number[] = [];
  for (let candidate = 1; candidate <= total; candidate += 1) {
    if (candidate !== page) order.push(candidate);
  }
  order.sort((left, right) => Math.abs(left - page) - Math.abs(right - page) || left - right);
  return order.slice(0, Math.max(1, Math.min(maxPages, total)));
}
/* ------------------------------------------------------------------------- */
/* 引用记录：AI 引用与用户复制引用走同一条路                                  */
/* ------------------------------------------------------------------------- */

/** AI 回答里唯一允许出现的引用标记：`{{cite:blockId:hash前8位}}`。 */
const CITATION_TOKEN = /\{\{cite:([A-Za-z0-9_-]{1,64}):([0-9a-f]{4,16})\}\}/g;

/** 比较用的归一化：去掉所有空白并统一小写（跨行、多空格、全半角差异都不影响命中）。 */
function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase();
}

/** 由识别出的内容块直接构造引用记录（块必须来自同一份 `DocumentBlocks`）。 */
export function citationForBlock(
  blocks: DocumentBlocks,
  block: ContentBlock,
  quote?: string
): CitationRecord {
  const excerpt = quote?.trim() ?? '';
  return {
    documentId: blocks.documentId,
    revision: blocks.revision,
    parserVersion: blocks.parserVersion,
    blockId: block.id,
    sectionId: block.sectionId,
    page: block.page,
    bbox: block.bbox,
    lineStart: block.lineStart,
    lineEnd: block.lineEnd,
    charStart: block.charStart,
    charEnd: block.charEnd,
    hash: block.hash,
    precision: block.precision,
    ...(excerpt ? { quote: excerpt } : {})
  };
}

/** 按块 id 构造；块不存在返回 null（不编造位置）。 */
export function citationForBlockId(
  blocks: DocumentBlocks,
  blockId: string,
  quote?: string
): CitationRecord | null {
  const block = blocks.blocks.find((item) => item.id === blockId);
  return block ? citationForBlock(blocks, block, quote) : null;
}

/**
 * 用户复制一段文字：定位到包含它的内容块。
 *
 * 先按「去空白 + 小写」整段匹配；跨块选区（一直选到下一段）退化为用开头定位到起始块。
 * 引用始终落在真实块上，多块选区由调用方按块分别构造。太短的片段不猜。
 */
export function citationForText(
  blocks: DocumentBlocks,
  text: string,
  options: { minLength?: number } = {}
): CitationRecord | null {
  const raw = text.trim();
  const needle = normalizeForMatch(raw);
  const minLength = options.minLength ?? 8;
  if (needle.length < minLength) return null;
  for (const block of blocks.blocks) {
    if (normalizeForMatch(block.text).includes(needle)) {
      return citationForBlock(blocks, block, raw);
    }
  }
  const prefix = needle.slice(0, Math.min(32, needle.length));
  if (prefix.length >= minLength) {
    for (const block of blocks.blocks) {
      if (normalizeForMatch(block.text).includes(prefix)) {
        return citationForBlock(blocks, block, raw);
      }
    }
  }
  return null;
}

/**
 * 校验一条引用：文档 → 识别模型 → 原文版本 → 块是否存在 → 内容指纹。
 *
 * 任何一步不符都返回对应状态，不把「位置大概没变」当成「引用仍然成立」。
 */
export function verifyCitation(blocks: DocumentBlocks, citation: CitationRecord): CitationCheck {
  if (citation.documentId && blocks.documentId && citation.documentId !== blocks.documentId) {
    return { status: 'document_mismatch', message: '这条引用属于另一篇文献。' };
  }
  if (
    citation.parserVersion &&
    blocks.parserVersion &&
    citation.parserVersion !== blocks.parserVersion
  ) {
    return { status: 'parser_changed', message: '识别规则已升级，引用位置需要重新核对。' };
  }
  if (citation.revision && blocks.revision && citation.revision !== blocks.revision) {
    return { status: 'revision_changed', message: '原文或页校订已变更，这条引用需要重新核对。' };
  }
  const block = blocks.blocks.find((item) => item.id === citation.blockId);
  if (!block) {
    return { status: 'block_missing', message: '原文里已找不到这段内容（文献可能已重新识别）。' };
  }
  if (citation.hash && block.hash && citation.hash !== block.hash) {
    return { status: 'text_changed', message: '这段原文的文字已变化，引用内容不再一致。' };
  }
  return { status: 'ok', block, message: '' };
}

/** 引用标记（写进回答正文的短形式）：只带块 id 与指纹前 8 位。 */
export function citationToken(citation: Pick<CitationRecord, 'blockId' | 'hash'>): string {
  return `{{cite:${citation.blockId}:${citation.hash.slice(0, 8)}}}`;
}

export interface CapturedCitation {
  token: string;
  /** 解析并校验通过时的完整记录；失败为 null。 */
  citation: CitationRecord | null;
  check: CitationCheck;
}

/**
 * 从一段文本里取出全部引用标记并逐条校验。
 *
 * 这是 AI 回答进入界面的唯一入口：通过的才生成可跳转引用；不通过的原样报告
 * 失败原因（块不存在 / 指纹不符），绝不猜测它想引用哪一段。
 */
export function captureCitations(blocks: DocumentBlocks, text: string): CapturedCitation[] {
  const captured: CapturedCitation[] = [];
  for (const match of text.matchAll(CITATION_TOKEN)) {
    const token = match[0];
    const blockId = match[1]!;
    const shortHash = match[2]!;
    const block = blocks.blocks.find((item) => item.id === blockId);
    if (!block) {
      captured.push({
        token,
        citation: null,
        check: { status: 'block_missing', message: '回答引用了不存在的原文块，已丢弃该引用。' }
      });
      continue;
    }
    if (!block.hash.startsWith(shortHash)) {
      captured.push({
        token,
        citation: null,
        check: { status: 'text_changed', message: '回答引用的原文与当前文字不一致，已丢弃该引用。' }
      });
      continue;
    }
    captured.push({
      token,
      citation: citationForBlock(blocks, block),
      check: { status: 'ok', block, message: '' }
    });
  }
  return captured;
}