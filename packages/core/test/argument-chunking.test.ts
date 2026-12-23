import { describe, expect, it } from 'vitest';
import {
  normalizeArgumentBlockText,
  planArgumentChunks,
  selectUsableArgumentBlocks,
  splitOversizedBlock,
  type ArgumentChunkBlock
} from '../src/argument-model/chunking.js';

/** 论证长文分段纯函数测试（全部合成块，不含真实文献内容）。 */

function block(id: string, text: string, kind = 'paragraph', page = 1): ArgumentChunkBlock {
  return { id, hash: `hash-${id}`, page, kind, text };
}

describe('论证抽取：确定性原文分块（长文全文覆盖 v1）', () => {
  it('过滤 reference/noise/空块；正常块整块进入顺序一致的分段且每段不超预算', () => {
    const input: ArgumentChunkBlock[] = [
      { ...block('b1', '  TESTA_0101  '), hash: 'hash-b1' },
      block('b-ref', 'TEST_REFERENCE_IGNORED', 'reference'),
      block('b-noise', 'TEST_NOISE_IGNORED', 'noise'),
      block('b-empty', ' \n\t '),
      block('b2', 'TESTB_002'),
      block('b3', 'TESTC_003')
    ];
    expect(normalizeArgumentBlockText('  TESTA_0101  ')).toBe('TESTA_0101');
    expect(selectUsableArgumentBlocks(input).map((item) => item.id)).toEqual(['b1', 'b2', 'b3']);

    // 规范化后占位块长度 10/9/9，标记行 25/24/24 字符；max=60 → [b1+b2]=50，b3=24。
    const plan = planArgumentChunks(input, { maxChars: 60 });
    expect(plan.chunks).toHaveLength(2);
    expect(plan.chunks[0]).toMatchObject({
      index: 1,
      blockIds: ['b1', 'b2'],
      inputChars: 10 + 9,
      promptChars: 50,
      oversized: false,
      split: false
    });
    expect(plan.chunks[0]!.promptChars).toBeLessThanOrEqual(60);
    expect(plan.chunks[1]).toMatchObject({
      index: 2,
      blockIds: ['b3'],
      inputChars: 9,
      promptChars: 24,
      oversized: false,
      split: false
    });
    expect(plan).toMatchObject({
      maxInputChars: 60,
      totalBlocks: 3,
      coveredBlocks: 3,
      totalChars: 10 + 9 + 9,
      coveredChars: 10 + 9 + 9,
      fullCoverage: true,
      oversizedBlockIds: [],
      splitBlockIds: [],
      splitPieces: 0,
      unsplittableBlockIds: [],
      boundaryWhitespaceNormalized: 0,
      uncoveredReasons: []
    });
    // 确定性：重复规划结果逐字段一致
    expect(planArgumentChunks(input, { maxChars: 60 })).toEqual(plan);
  });

  it('密集预算下正常超预算块按文字二次切块（保留原 blockId/hash，不丢字、不超预算）', () => {
    const input = [
      block('b1', 'TESTB1_DATA_001'),
      block('b2', 'TESTB2_DATA_002'),
      block('b3', 'TESTB3_DATA_003')
    ];
    const plan = planArgumentChunks(input, { maxChars: 20 });
    // 每块 15 标记字符 + 15 字 → 容量 5，各切成 3 片；每个切片自成一个非 oversized 分段。
    expect(plan.chunks.length).toBeGreaterThan(3);
    expect(plan.chunks.every((chunk) => chunk.split && !chunk.oversized)).toBe(true);
    expect(plan.chunks.every((chunk) => chunk.promptChars <= 20)).toBe(true);
    expect(plan.splitBlockIds).toEqual(['b1', 'b2', 'b3']);
    expect(plan.splitPieces).toBe(plan.chunks.length);
    expect(plan.oversizedBlockIds).toEqual(['b1', 'b2', 'b3']);
    expect(plan.unsplittableBlockIds).toEqual([]);
    expect(plan.fullCoverage).toBe(true);
    expect(plan.coveredBlocks).toBe(3);
    expect(plan.coveredChars + plan.boundaryWhitespaceNormalized).toBe(plan.totalChars);
    for (const original of input) {
      const pieces = plan.chunks
        .filter((chunk) => chunk.splitBlockId === original.id)
        .map((chunk) => chunk.blocks[0]!.text);
      expect(pieces.length).toBeGreaterThan(1);
      expect(pieces.join('')).toBe(normalizeArgumentBlockText(original.text));
    }
  });

  it('单块超预算优先按句读边界切分；前后正常块不与该块混段，覆盖/切块元数据如实', () => {
    const hugeText = 'TESTHUGE_SENT01;'.repeat(12);
    const input = [block('b1', 'TPRE_01'), block('b2', hugeText), block('b3', 'TPST_01')];
    const plan = planArgumentChunks(input, { maxChars: 80 });
    const splitChunks = plan.chunks.filter((chunk) => chunk.split);
    expect(plan.chunks[0]).toMatchObject({ blockIds: ['b1'], split: false, oversized: false });
    expect(plan.chunks[plan.chunks.length - 1]).toMatchObject({ blockIds: ['b3'], split: false, oversized: false });
    expect(splitChunks.length).toBeGreaterThan(1);
    expect(splitChunks.map((chunk) => chunk.index)).toEqual(splitChunks.map((chunk, i) => i + 2));
    for (const [index, chunk] of splitChunks.entries()) {
      expect(chunk).toMatchObject({
        blockIds: ['b2'],
        split: true,
        splitBlockId: 'b2',
        pieceIndex: index + 1,
        pieceCount: splitChunks.length,
        oversized: false
      });
      expect(chunk.blocks).toHaveLength(1);
      expect(chunk.blocks[0]).toMatchObject({ id: 'b2', hash: 'hash-b2', split: true });
      expect(chunk.promptChars).toBeLessThanOrEqual(80);
      // 占位句读边界：除最后一片外都以分号结束。
      if (index < splitChunks.length - 1) expect(chunk.blocks[0]!.text.endsWith(';')).toBe(true);
    }
    expect(splitChunks.map((chunk) => chunk.blocks[0]!.text).join('')).toBe(hugeText);
    expect(plan.chunks.every((chunk) => chunk.promptChars <= 80)).toBe(true);
    expect(plan).toMatchObject({
      totalBlocks: 3,
      coveredBlocks: 3,
      totalChars: 7 + hugeText.length + 7,
      coveredChars: 7 + hugeText.length + 7,
      fullCoverage: true,
      oversizedBlockIds: ['b2'],
      splitBlockIds: ['b2'],
      splitPieces: splitChunks.length,
      unsplittableBlockIds: [],
      boundaryWhitespaceNormalized: 0,
      uncoveredReasons: []
    });
    expect(splitOversizedBlock(block('b2', hugeText), 80)).toMatchObject({
      unsplittable: false,
      boundaryWhitespaceNormalized: 0
    });
  });

  it('空白边界切块：只丢失/规范化切点空白并可还原，边界空白计入覆盖', () => {
    const text = Array.from({ length: 8 }, (_, index) => `TSEG_${index + 1}`).join(' ');
    const result = splitOversizedBlock(block('b1', text), 50);
    expect(result.unsplittable).toBe(false);
    expect(result.pieces.length).toBeGreaterThan(1);
    expect(result.pieces.join(' ')).toBe(text);
    expect(result.boundaryWhitespaceNormalized).toBe(result.pieces.length - 1);
    const plan = planArgumentChunks([block('b1', text), block('b3', 'TBLOCK_END')], { maxChars: 50 });
    expect(plan.fullCoverage).toBe(true);
    expect(plan.splitBlockIds).toEqual(['b1']);
    expect(plan.boundaryWhitespaceNormalized).toBe(result.boundaryWhitespaceNormalized);
    expect(plan.coveredChars + plan.boundaryWhitespaceNormalized).toBe(plan.totalChars);
    expect(plan.chunks.every((chunk) => chunk.promptChars <= 50)).toBe(true);
  });

  it('预算小到无法容纳输入标记时如实标 unsplittable，不假装已二次切分', () => {
    const plan = planArgumentChunks([block('b1', 'TEST_UNSPLITTABLE_BLOCK')], { maxChars: 5 });
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]).toMatchObject({
      blockIds: ['b1'],
      oversized: true,
      split: false
    });
    expect(plan.chunks[0]!.promptChars).toBeGreaterThan(5);
    expect(plan.oversizedBlockIds).toEqual(['b1']);
    expect(plan.splitBlockIds).toEqual([]);
    expect(plan.splitPieces).toBe(0);
    expect(plan.unsplittableBlockIds).toEqual(['b1']);
    expect(plan.unsplittableBlockIds).not.toEqual(expect.arrayContaining(['b2']));
    // 原文块文字全部保留，fullCoverage 仅描述块是否全部进入分段输入，不代表模型正确。
    expect(plan.coveredBlocks).toBe(1);
    expect(plan.coveredChars).toBe(plan.totalChars);
    expect(plan.fullCoverage).toBe(true);
  });

  it('硬切不拆 UTF-16 代理对且不丢字符；没有可用块时返回空计划', () => {
    const emoji = '😀'.repeat(8);
    const result = splitOversizedBlock(block('b1', emoji), 20);
    expect(result.unsplittable).toBe(false);
    expect(result.pieces.join('')).toBe(emoji);
    expect(result.pieces.every((piece) => !/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(piece))).toBe(true);

    const empty = planArgumentChunks(
      [block('ref', 'TEST_REFERENCE_BLOCK', 'reference'), block('empty', '   '), block('noise', 'TEST_NOISE_BLOCK', 'noise')],
      { maxChars: 80 }
    );
    expect(empty.chunks).toEqual([]);
    expect(empty.totalBlocks).toBe(0);
    expect(empty.coveredBlocks).toBe(0);
    expect(empty.fullCoverage).toBe(false);
  });
});
