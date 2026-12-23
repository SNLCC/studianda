/**
 * 检索命中 → 页面行框（纯函数，无 IO）。
 *
 * 检索正文与页面行框可能来自两套识别（正文是 MinerU 等整页文字，行框是本机 Tesseract
 * 按页图补出来的），所以不能按字符下标硬对齐，必须靠**命中上下文**（命中词前后几十字）：
 * 1. 选行：上下文与每一行的二字组重合度；
 * 2. 选同词的第几次出现：把上下文按命中词的真实偏移锚到行文本上，算窗口相似度
 *    （同一行里同一个词出现多次时，长度归一化的 Dice 相似度能区分，而不是谁窗口大谁赢）；
 * 3. 算水平区间：有 Tesseract 单词框时直接用单词框（跨词取并集），没有时按字符比例估算。
 */
import type { LayoutLine } from './pdf-layout.js';

/** 去空白 + 小写：中文 PDF 的逐字空格、换行都不参与匹配。 */
export function compactSearchText(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

/** 二字组集合（中文短词/人名的主要证据）。 */
function bigrams(compact: string): Set<string> {
  const grams = new Set<string>();
  for (let index = 0; index + 1 < compact.length; index += 1) {
    grams.add(compact.slice(index, index + 2));
  }
  return grams;
}

/** 二字组重合度：命中上下文有多少落在这一行里（0..1）。 */
function overlapRatio(contextGrams: Set<string>, text: string): number {
  if (contextGrams.size === 0) return 0;
  const grams = bigrams(text);
  if (grams.size === 0) return 0;
  let shared = 0;
  for (const gram of contextGrams) {
    if (grams.has(gram)) shared += 1;
  }
  return shared / contextGrams.size;
}

/** 两段文字的 Dice 相似度（0..1）：对称、不受窗口长短影响。 */
function dice(left: string, right: string): number {
  const leftGrams = bigrams(left);
  const rightGrams = bigrams(right);
  if (leftGrams.size === 0 || rightGrams.size === 0) return 0;
  let shared = 0;
  for (const gram of leftGrams) {
    if (rightGrams.has(gram)) shared += 1;
  }
  return (2 * shared) / (leftGrams.size + rightGrams.size);
}

/** Tesseract 单词框（归一化 0..1）；行框里可选带上，用于精确到词。 */
export interface LineWord {
  text: string;
  bbox: [number, number, number, number];
}

/** 带单词框的行（page_edits.boxes 的补充定位行框会带 words）。 */
export type LocateLine = LayoutLine & { words?: LineWord[] };

export interface LineMatch {
  bbox: [number, number, number, number];
  line: LocateLine;
  /** 命中词是否逐字出现在这一行（false 时只按上下文定位，框整行）。 */
  exact: boolean;
  /** 命中词的区间是否由单词框算出（false = 按字符比例估算）。 */
  precise: boolean;
  score: number;
}

/** 行内没有单词框时的兜底：按字符数比例缩出区间。 */
function proportionalBBox(
  bbox: [number, number, number, number],
  start: number,
  end: number,
  length: number
): [number, number, number, number] {
  const [x0, y0, x1, y1] = bbox;
  const width = x1 - x0;
  const safeLength = Math.max(1, length);
  return [
    x0 + width * (Math.min(safeLength, Math.max(0, start)) / safeLength),
    y0,
    x0 + width * (Math.min(safeLength, Math.max(0, end)) / safeLength),
    y1
  ];
}

/**
 * 用行内单词框算命中词的真实水平区间；单词框与行文本对不上时退回比例估算。
 */
function wordBBox(
  line: LocateLine,
  compactLine: string,
  start: number,
  end: number
): [number, number, number, number] | null {
  const words = line.words;
  if (!words || words.length === 0) return null;
  const compactWords: string[] = [];
  const map: Array<{ word: number; offset: number }> = [];
  for (let index = 0; index < words.length; index += 1) {
    const text = compactSearchText(words[index]!.text);
    compactWords.push(text);
    for (let offset = 0; offset < text.length; offset += 1) {
      map.push({ word: index, offset });
    }
  }
  // 单词框拼起来必须和行文本一致，否则说明两者不是同一次识别，不能硬套。
  if (map.length !== compactLine.length) return null;
  const from = map[Math.max(0, Math.min(map.length - 1, start))];
  const to = map[Math.max(0, Math.min(map.length - 1, end - 1))];
  if (!from || !to) return null;
  if (from.word === to.word) {
    const word = words[from.word]!;
    const length = Math.max(1, compactWords[from.word]!.length);
    const [x0, y0, x1, y1] = word.bbox;
    const width = x1 - x0;
    return [
      x0 + width * (from.offset / length),
      y0,
      x0 + width * ((to.offset + 1) / length),
      y1
    ];
  }
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (let index = from.word; index <= to.word; index += 1) {
    const [wx0, wy0, wx1, wy1] = words[index]!.bbox;
    x0 = Math.min(x0, wx0);
    y0 = Math.min(y0, wy0);
    x1 = Math.max(x1, wx1);
    y1 = Math.max(y1, wy1);
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
}

/**
 * 在页面行框里定位命中。
 *
 * @param lines 该页的行框（归一化 0..1，行文本可带逐字空格；可带单词框）
 * @param context 命中词前后的原文（越长越能区分同一页的重复词）
 * @param query 命中词
 * @param contextOffset 命中词在 context 里的起始偏移（原文下标）
 */
export function locateLineBoxForMatch(
  lines: LocateLine[],
  context: string,
  query: string,
  contextOffset: number
): LineMatch | null {
  const needle = compactSearchText(query);
  if (!needle || lines.length === 0) return null;
  const compactContext = compactSearchText(context);
  const contextGrams = bigrams(compactContext);
  if (contextGrams.size === 0) return null;
  // 命中词在上下文里的真实位置：这是区分同一行里同一词多次出现的关键。
  const prefix = compactSearchText(context.slice(0, Math.max(0, contextOffset)));
  let contextAt = prefix.length;
  if (compactContext.slice(contextAt, contextAt + needle.length) !== needle) {
    const fallback = compactContext.indexOf(needle);
    if (fallback < 0) return null;
    contextAt = fallback;
  }
  const contextNeedleEnd = contextAt + needle.length;
  let best: { score: number; line: LocateLine; exact: boolean } | null = null;
  for (const line of lines) {
    const text = compactSearchText(line.text);
    if (!text) continue;
    const exact = text.includes(needle);
    // 命中词逐字出现的行直接加分；其余行只能靠上下文二字组。
    const score = overlapRatio(contextGrams, text) + (exact ? 0.35 : 0);
    if (!best || score > best.score) best = { score, line, exact };
  }
  if (best?.exact && best.score >= 0.24) {
    const text = compactSearchText(best.line.text);
    const positions: number[] = [];
    let from = 0;
    while (positions.length < 32) {
      const at = text.indexOf(needle, from);
      if (at < 0) break;
      positions.push(at);
      from = at + Math.max(1, needle.length);
    }
    const first = positions[0]!;
    let chosen = first;
    if (positions.length > 1) {
      let bestLocal = Number.NEGATIVE_INFINITY;
      for (const at of positions) {
        // 以命中词为锚，对上下文的同长度窗口做 Dice 比较（窗口会被行/上下文边界裁剪）。
        const before = Math.min(at, contextAt, 24);
        const afterLine = text.length - (at + needle.length);
        const afterContext = compactContext.length - contextNeedleEnd;
        const after = Math.min(Math.max(0, afterLine), Math.max(0, afterContext), 48);
        const lineWindow = text.slice(at - before, at + needle.length + after);
        const contextWindow = compactContext.slice(contextAt - before, contextNeedleEnd + after);
        const local = dice(lineWindow, contextWindow);
        if (local > bestLocal) {
          bestLocal = local;
          chosen = at;
        }
      }
    }
    const end = chosen + needle.length;
    const preciseBox = wordBBox(best.line, text, chosen, end);
    const bbox = preciseBox ?? proportionalBBox(best.line.bbox, chosen, end, text.length);
    return { bbox, line: best.line, exact: true, precise: preciseBox !== null, score: best.score };
  }
  // 整词没有落在任何一行：命中可能跨行（原文换行/两行拼接），或 OCR 有漏字。
  // 退一步找“命中词能对上的最长片段”，框住那一段——比整行/整段精确，也比不框有用。
  const partial = longestPartial(lines, needle);
  if (partial) {
    const text = compactSearchText(partial.line.text);
    const end = partial.start + partial.length;
    const preciseBox = wordBBox(partial.line, text, partial.start, end);
    const bbox = preciseBox ?? proportionalBBox(partial.line.bbox, partial.start, end, text.length);
    return {
      bbox,
      line: partial.line,
      exact: false,
      precise: preciseBox !== null,
      score: best?.score ?? 0
    };
  }
  // 连片段都对不上：上下文和这一行仍很像时框整行（单行，不是整段）。
  if (best && best.score >= 0.12) {
    return { bbox: best.line.bbox, line: best.line, exact: false, precise: false, score: best.score };
  }
  return null;
}

/**
 * 命中词与行文本的最长公共子串（至少 2 个字）：处理命中跨行、OCR 漏字/错字。
 * 行内位置以该子串在行文本里的起点为准。
 */
function longestPartial(
  lines: LocateLine[],
  needle: string
): { line: LocateLine; start: number; length: number } | null {
  let best: { line: LocateLine; start: number; length: number } | null = null;
  for (const line of lines) {
    const text = compactSearchText(line.text);
    if (!text) continue;
    // 经典 LCS 子串 DP：needle 作行、text 作列，只关心长度与结束位置。
    let previous = new Array<number>(text.length + 1).fill(0);
    let bestEnd = 0;
    let bestLength = 0;
    for (let i = 1; i <= needle.length; i += 1) {
      const current = new Array<number>(text.length + 1).fill(0);
      for (let j = 1; j <= text.length; j += 1) {
        if (needle[i - 1] === text[j - 1]) {
          const length = previous[j - 1]! + 1;
          current[j] = length;
          if (length > bestLength) {
            bestLength = length;
            bestEnd = j;
          }
        }
      }
      previous = current;
    }
    if (bestLength >= 2 && (!best || bestLength > best.length)) {
      best = { line, start: bestEnd - bestLength, length: bestLength };
    }
  }
  return best;
}