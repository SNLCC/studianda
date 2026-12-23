import type { ArgumentAdaptiveChunkSplitEvent } from '@studianda/shared';

/**
 * 论证抽取的确定性原文分块（长文全文覆盖 v1）。
 *
 * 口径：
 * - 只把非空、非 reference/noise 的原文块当作可用输入；块内连续空白规范化为单空格（与原提示词一致）；
 * - 按原文块顺序贪心装入分段，正常块必须整块进入且只进入一个分段，不跨段、不丢后段；
 * - 单块本身超过 maxInputChars 时，在该块内按句读/空白边界确定性二次切块，再退化为硬切：
 *   每片保留原 blockId/hash/page/kind，片内文字是原规范化文本的连续片段（只裁掉切点边界空白），
 *   每个片段单独成段并保证 `[[id|hash]]\n片段` 不超过预算（预算小到无法容纳标记行 + 1 字时不可切分，
 *   如实标为 oversized/unsplittable 告警）；
 * - 全部可用块都进入分段输入，split/deduped/边界空白规范化均写入覆盖元数据；
 * - fullCoverage 只描述“全部可用块是否整块进入分段输入（含可切分片）”，不代表模型标注完整或正确。
 */

export interface ArgumentChunkBlock {
  id: string;
  hash: string;
  page: number;
  kind: string;
  text: string;
  /** 本块是否为超大原块二次切出的片段（id/hash 仍为原块）。 */
  split?: boolean;
  pieceIndex?: number;
  pieceCount?: number;
}

export interface ArgumentBlockChunk {
  /** 1 起始。 */
  index: number;
  blocks: ArgumentChunkBlock[];
  /** 来源原块 id（二次切片的片仍为原块 id；同一原块的多片会出现在多个段里）。 */
  blockIds: string[];
  /** 规范化块文字字符数合计。 */
  inputChars: number;
  /** 带 [[blockId|hash]] 标记的输入字符数（含块间换行）。 */
  promptChars: number;
  /** 本段仍超过预算：只会在无法再切的极端预算下出现。 */
  oversized: boolean;
  /** 本段是超大原块二次切出的单片段。 */
  split: boolean;
  splitBlockId?: string;
  pieceIndex?: number;
  pieceCount?: number;
  /** 自适应超时再切分的树路径/本次预算/深度（仅自适应叶子携带）。 */
  adaptivePath?: string;
  adaptiveBudget?: number;
  adaptiveDepth?: number;
}

export interface ArgumentChunkPlan {
  maxInputChars: number;
  chunks: ArgumentBlockChunk[];
  totalBlocks: number;
  /** 去重后的来源原块数（二次切片的多个片段只计 1 个原块）。 */
  coveredBlocks: number;
  totalChars: number;
  coveredChars: number;
  fullCoverage: boolean;
  /** 原始整块超过单段预算的块（无论是否成功二次切块）。 */
  oversizedBlockIds: string[];
  /** 已成功二次切块的原块/片数。 */
  splitBlockIds: string[];
  splitPieces: number;
  /** 无法二次切分的超预算原块（如预算连输入标记行都容不下）。 */
  unsplittableBlockIds: string[];
  /** 切块切点被裁掉的边界空白字符数（规范化空白，不是语义内容）。 */
  boundaryWhitespaceNormalized: number;
  uncoveredReasons: string[];
  /** 自适应超时再切分事件（仅发生自适应后再切时携带）。 */
  adaptiveSplits?: number;
  maxAdaptiveDepth?: number;
  adaptiveEvents?: ArgumentAdaptiveChunkSplitEvent[];
}

export function normalizeArgumentBlockText(text: unknown): string {
  return (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim();
}

export function isUsableArgumentBlockKind(kind: unknown): boolean {
  return kind !== 'reference' && kind !== 'noise';
}

/** 过滤不可用块并返回规范化文本的副本（保持原文顺序；不包含 reference/noise/空块）。 */
export function selectUsableArgumentBlocks(
  blocks: ReadonlyArray<ArgumentChunkBlock>
): ArgumentChunkBlock[] {
  const out: ArgumentChunkBlock[] = [];
  for (const block of blocks) {
    if (!block || typeof block.id !== 'string' || !block.id.trim()) continue;
    if (!isUsableArgumentBlockKind(block.kind)) continue;
    const text = normalizeArgumentBlockText(block.text);
    if (!text) continue;
    out.push({
      id: block.id,
      hash: typeof block.hash === 'string' ? block.hash : '',
      page: typeof block.page === 'number' ? block.page : 0,
      kind: typeof block.kind === 'string' ? block.kind : 'paragraph',
      text
    });
  }
  return out;
}

function blockPiece(block: Pick<ArgumentChunkBlock, 'id' | 'hash' | 'text'>): string {
  return `[[${block.id}|${block.hash}]]\n${block.text}`;
}

function isSentenceEndChar(ch: string | undefined): boolean {
  return Boolean(ch && /[。！？；!?;]/.test(ch));
}

function isClosingQuote(ch: string | undefined): boolean {
  return Boolean(ch && /[”’」』）)】\]”"]/.test(ch));
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** 在 text[start, start+maxChars] 内选择不越过预算的尽量靠后的自然边界；找不到则硬切。 */
function chooseSplitEnd(text: string, start: number, maxChars: number): number {
  const length = text.length;
  const limit = Math.min(length, start + maxChars);
  if (limit >= length) return length;

  // 1) 句子/分号结束（连同紧随的闭引号/括号；不跨出预算）。
  for (let i = limit; i > start; i -= 1) {
    if (!isSentenceEndChar(text[i - 1])) continue;
    let end = i;
    while (end < limit && isClosingQuote(text[end])) end += 1;
    if (text.slice(start, end).trim()) return end;
  }
  // 2) 空白边界：切在空白前，下一片跳过该空白（计入边界空白规范化）。
  for (let i = limit - 1; i > start; i -= 1) {
    if (/\s/.test(text[i] ?? '')) {
      if (text.slice(start, i).trim()) return i;
    }
  }
  // 3) 硬切；避免把 UTF-16 代理对从中间切开。
  let end = limit;
  if (end > start + 1 && isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end))) {
    end -= 1;
  }
  return end;
}

/**
 * 把单个超大块按预算切成连续片段。正常返回至少 2 片；容量不足时返回 unsplittable。
 * 每片文字仍为原块规范化文本的连续片段（仅裁掉切点/首尾空白），可在最终原块上通过逐字锚点校验。
 */
export function splitOversizedBlock(
  block: ArgumentChunkBlock,
  maxInputChars: number
): { pieces: string[]; unsplittable: boolean; boundaryWhitespaceNormalized: number } {
  const markerLength = `[[${block.id}|${block.hash}]]\n`.length;
  const capacity = maxInputChars - markerLength;
  if (!Number.isFinite(capacity) || capacity < 1) {
    return { pieces: [block.text], unsplittable: true, boundaryWhitespaceNormalized: 0 };
  }
  const text = normalizeArgumentBlockText(block.text);
  if (!text) return { pieces: [], unsplittable: true, boundaryWhitespaceNormalized: 0 };
  const pieces: string[] = [];
  let position = 0;
  while (position < text.length) {
    while (position < text.length && /\s/.test(text[position] ?? '')) position += 1;
    if (position >= text.length) break;
    const end = chooseSplitEnd(text, position, capacity);
    if (end <= position) break;
    const piece = text.slice(position, end).trim();
    if (piece) pieces.push(piece);
    position = end;
  }
  if (pieces.length < 2) {
    return { pieces: [block.text], unsplittable: true, boundaryWhitespaceNormalized: 0 };
  }
  const coveredChars = pieces.reduce((sum, piece) => sum + piece.length, 0);
  return {
    pieces,
    unsplittable: false,
    boundaryWhitespaceNormalized: Math.max(0, text.length - coveredChars)
  };
}

/**
 * 确定性贪心分段：
 * - 段内 promptChars（各块标记行 + 块间换行）不超过预算；
 * - 超预算单块按句读/空白/硬切二次切块，每片单独成段；预算小到不可切时保留整块单独成段并标 oversized；
 * - 所有可用块（及其全部非空白字符）都会进入某个分段，不分段丢块。
 */
export function planArgumentChunks(
  blocks: ReadonlyArray<ArgumentChunkBlock>,
  options: { maxChars?: number } = {}
): ArgumentChunkPlan {
  const rawMax = options.maxChars ?? 36000;
  const maxInputChars = Number.isFinite(rawMax) ? Math.max(1, Math.floor(rawMax)) : 36000;
  const usable = selectUsableArgumentBlocks(blocks);
  const chunks: ArgumentBlockChunk[] = [];
  const oversizedBlockIds: string[] = [];
  const splitBlockIds: string[] = [];
  const unsplittableBlockIds: string[] = [];
  let splitPieces = 0;
  let boundaryWhitespaceNormalized = 0;
  let current: { blocks: ArgumentChunkBlock[]; promptChars: number; inputChars: number } | null = null;

  const emit = (): void => {
    if (!current || current.blocks.length === 0) return;
    chunks.push({
      index: chunks.length + 1,
      blocks: current.blocks,
      blockIds: current.blocks.map((block) => block.id),
      inputChars: current.inputChars,
      promptChars: current.promptChars,
      oversized: false,
      split: false
    });
    current = null;
  };

  for (const block of usable) {
    const pieceLength = blockPiece(block).length;
    if (pieceLength > maxInputChars) {
      oversizedBlockIds.push(block.id);
      emit();
      const split = splitOversizedBlock(block, maxInputChars);
      if (split.unsplittable) {
        unsplittableBlockIds.push(block.id);
        chunks.push({
          index: chunks.length + 1,
          blocks: [block],
          blockIds: [block.id],
          inputChars: block.text.length,
          promptChars: pieceLength,
          oversized: true,
          split: false
        });
        continue;
      }
      splitBlockIds.push(block.id);
      splitPieces += split.pieces.length;
      boundaryWhitespaceNormalized += split.boundaryWhitespaceNormalized;
      const markerLength = `[[${block.id}|${block.hash}]]\n`.length;
      for (let index = 0; index < split.pieces.length; index += 1) {
        const pieceText = split.pieces[index]!;
        const pieceBlock: ArgumentChunkBlock = {
          ...block,
          text: pieceText,
          split: true,
          pieceIndex: index + 1,
          pieceCount: split.pieces.length
        };
        chunks.push({
          index: chunks.length + 1,
          blocks: [pieceBlock],
          blockIds: [block.id],
          inputChars: pieceText.length,
          promptChars: markerLength + pieceText.length,
          oversized: false,
          split: true,
          splitBlockId: block.id,
          pieceIndex: index + 1,
          pieceCount: split.pieces.length
        });
      }
      continue;
    }
    if (current) {
      const nextPromptChars = current.promptChars + 1 + pieceLength;
      if (nextPromptChars > maxInputChars) emit();
    }
    if (!current) {
      current = { blocks: [block], promptChars: pieceLength, inputChars: block.text.length };
    } else {
      current.blocks.push(block);
      current.promptChars += 1 + pieceLength;
      current.inputChars += block.text.length;
    }
  }
  emit();

  const totalBlocks = usable.length;
  const totalChars = usable.reduce((sum, block) => sum + block.text.length, 0);
  const coveredBlocks = new Set(chunks.flatMap((chunk) => chunk.blocks.map((block) => block.id))).size;
  const coveredChars = chunks.reduce((sum, chunk) => sum + chunk.inputChars, 0);
  const uncoveredReasons: string[] = [];
  if (coveredBlocks !== totalBlocks) {
    uncoveredReasons.push(`有 ${totalBlocks - coveredBlocks} 个可用原文块未进入分段输入`);
  }
  const unaccountedChars = totalChars - coveredChars - boundaryWhitespaceNormalized;
  if (unaccountedChars !== 0) {
    uncoveredReasons.push(`有 ${Math.max(0, unaccountedChars)} 个原文输入字符未进入分段输入`);
  }
  return {
    maxInputChars,
    chunks,
    totalBlocks,
    coveredBlocks,
    totalChars,
    coveredChars,
    fullCoverage:
      totalBlocks > 0 &&
      coveredBlocks === totalBlocks &&
      unaccountedChars === 0 &&
      uncoveredReasons.length === 0,
    oversizedBlockIds,
    splitBlockIds,
    splitPieces,
    unsplittableBlockIds,
    boundaryWhitespaceNormalized,
    uncoveredReasons
  };
}

/**
 * 某叶子段在当前预算下超时后，按更低预算再切成 >=2 个子叶子段。
 * - 子段仍保原 blockId/hash/page/kind；复用确定性切块（含单块二次切块）；
 * - 任一片仍超过目标预算（例如标记行已容不下）或结果不足 2 段时返回 null（由调用方按不可再切处理）；
 * - 返回的 chunk 尚未分配最终 index（由 rebuildAdaptiveChunkPlan 统一重编号），但带 adaptivePath/Budget/Depth。
 */
export function splitChunkForAdaptiveRetry(
  chunk: ArgumentBlockChunk,
  options: { budget: number; parentPath: string; parentDepth: number }
): ArgumentBlockChunk[] | null {
  const budget = Math.floor(options.budget);
  if (!Number.isFinite(budget) || budget < 1 || chunk.blocks.length === 0) return null;
  const childPlan = planArgumentChunks(chunk.blocks, { maxChars: budget });
  if (childPlan.chunks.length < 2) return null;
  if (childPlan.chunks.some((child) => child.promptChars > budget || child.oversized)) return null;
  return childPlan.chunks.map((child, index) => ({
    ...child,
    adaptivePath: `${options.parentPath}.${index + 1}`,
    adaptiveBudget: budget,
    adaptiveDepth: options.parentDepth + 1
  }));
}

/** 把已完成叶子段与待执行叶子段按顺序重编号，重建带自适应事件的有效覆盖计划（根覆盖统计保持不变）。 */
export function rebuildAdaptiveChunkPlan(
  rootPlan: ArgumentChunkPlan,
  chunks: ArgumentBlockChunk[],
  events: ArgumentAdaptiveChunkSplitEvent[]
): ArgumentChunkPlan {
  const indexed = chunks.map((chunk, index) => ({ ...chunk, index: index + 1 }));
  if (events.length === 0) return { ...rootPlan, chunks: indexed };
  const maxAdaptiveDepth = indexed.reduce((max, chunk) => Math.max(max, chunk.adaptiveDepth ?? 0), 0);
  return {
    ...rootPlan,
    chunks: indexed,
    adaptiveSplits: events.length,
    maxAdaptiveDepth,
    adaptiveEvents: events.map((event) => ({
      ...event,
      childPaths: [...event.childPaths],
      childBudgets: [...event.childBudgets],
      childBlockIds: event.childBlockIds.map((ids) => [...ids]),
      childPromptChars: [...event.childPromptChars]
    }))
  };
}
