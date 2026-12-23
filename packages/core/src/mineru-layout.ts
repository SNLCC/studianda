/**
 * 从 MinerU 精准解析的结果包（zip 里的 `*_middle.json`）读页面行框。
 *
 * 为什么需要它：MinerU **轻量解析（agent）**接口只返回 Markdown 正文，没有任何坐标，
 * 扫描页的检索命中只能跳到页；而精准解析（在线 zip）里带 `middle.json`，
 * 逐行给出 bbox 与文本，导入后检索跳转就能直接精确到行/词，不必再用本机 OCR 补坐标。
 *
 * 本模块只做纯解析（JSON 字符串 → 归一化行框），不碰网络/zip/Store，便于单测。
 */
import type { LayoutLine } from './pdf-layout.js';

/** 行内单词/文字片段框（归一化 0..1）：用于把命中缩到词一级。 */
export interface MineruLineWord {
  text: string;
  bbox: [number, number, number, number];
}

/** 行框（可带单词框）。 */
export type MineruLine = LayoutLine & { words?: MineruLineWord[] };

type Bbox = [number, number, number, number];

function asBbox(raw: unknown, width: number, height: number): Bbox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const numbers = raw.map((value) => Number(value));
  if (!numbers.every((value) => Number.isFinite(value))) return null;
  const [x0, y0, x1, y1] = numbers as Bbox;
  if (x1 <= x0 || y1 <= y0) return null;
  return [
    Math.max(0, Math.min(1, x0 / width)),
    Math.max(0, Math.min(1, y0 / height)),
    Math.max(0, Math.min(1, x1 / width)),
    Math.max(0, Math.min(1, y1 / height))
  ];
}

function spanText(span: Record<string, unknown>): string {
  if (typeof span.content === 'string') return span.content;
  if (typeof span.text === 'string') return span.text;
  return '';
}

/**
 * 解析 MinerU `middle.json`：`pdf_info[0]` 的 `para_blocks[].lines[]`（兼容旧版 `blocks[]`）。
 *
 * @param raw middle.json 文本
 * @param fallbackSize 没有 `page_size` 时的页面尺寸（渲染像素/PDF 点）
 */
export function parseMineruMiddleJson(
  raw: string,
  fallbackSize: { width: number; height: number }
): MineruLine[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const pdfInfo = (parsed as { pdf_info?: unknown }).pdf_info;
  if (!Array.isArray(pdfInfo) || pdfInfo.length === 0) return [];
  const lines: MineruLine[] = [];
  for (const page of pdfInfo) {
    if (!page || typeof page !== 'object') continue;
    const pageInfo = page as {
      page_size?: unknown;
      para_blocks?: unknown;
      blocks?: unknown;
    };
    // 单页解析：page_size 为 [宽, 高]，坐标就是这套像素坐标。
    let width = Math.max(1, Number(fallbackSize.width) || 1);
    let height = Math.max(1, Number(fallbackSize.height) || 1);
    if (Array.isArray(pageInfo.page_size) && pageInfo.page_size.length >= 2) {
      const pageWidth = Number(pageInfo.page_size[0]);
      const pageHeight = Number(pageInfo.page_size[1]);
      if (Number.isFinite(pageWidth) && pageWidth > 0) width = pageWidth;
      if (Number.isFinite(pageHeight) && pageHeight > 0) height = pageHeight;
    }
    const blocks = Array.isArray(pageInfo.para_blocks)
      ? pageInfo.para_blocks
      : Array.isArray(pageInfo.blocks)
        ? pageInfo.blocks
        : [];
    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue;
      const blockLines = (block as { lines?: unknown }).lines;
      if (!Array.isArray(blockLines)) continue;
      for (const line of blockLines) {
        if (!line || typeof line !== 'object') continue;
        const lineInfo = line as { bbox?: unknown; spans?: unknown };
        const bbox = asBbox(lineInfo.bbox, width, height);
        if (!bbox) continue;
        const spans = Array.isArray(lineInfo.spans) ? lineInfo.spans : [];
        let text = '';
        const words: MineruLineWord[] = [];
        for (const span of spans) {
          if (!span || typeof span !== 'object') continue;
          const spanInfo = span as Record<string, unknown>;
          const content = spanText(spanInfo);
          if (!content.trim()) continue;
          text += content;
          const spanBox = asBbox(spanInfo.bbox, width, height);
          if (spanBox) words.push({ text: content, bbox: spanBox });
        }
        const trimmed = text.trim();
        if (!trimmed) continue;
        // 单词框必须能拼回行文本，否则不存（定位会退回按字符比例，不会用错坐标）。
        const wordsText = words
          .map((word) => word.text.replace(/\s+/g, ''))
          .join('');
        const compactLine = trimmed.replace(/\s+/g, '');
        lines.push({
          text: trimmed,
          bbox,
          ...(words.length > 0 && wordsText === compactLine ? { words } : {})
        });
      }
    }
  }
  // 阅读顺序：先按行中心 y，再按 x；MinerU 的块顺序通常已是阅读顺序，这里再兜一层。
  return lines.sort((left, right) => {
    const leftY = (left.bbox[1] + left.bbox[3]) / 2;
    const rightY = (right.bbox[1] + right.bbox[3]) / 2;
    if (Math.abs(leftY - rightY) > 0.004) return leftY - rightY;
    return left.bbox[0] - right.bbox[0];
  });
}

/** 在 zip 条目里找 `*_middle.json`/`middle.json`，解码文本（超过上限视为不可用）。 */
export function findMineruMiddleJson(
  entries: Iterable<[string, Uint8Array]>,
  decode: (bytes: Uint8Array) => string,
  maxBytes = 20 * 1024 * 1024
): string | null {
  for (const [name, bytes] of entries) {
    const base = name.split('/').pop() ?? name;
    if (!base.endsWith('middle.json')) continue;
    if (bytes.byteLength > maxBytes) return null;
    try {
      return decode(bytes);
    } catch {
      return null;
    }
  }
  return null;
}