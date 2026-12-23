import { describe, expect, it } from 'vitest';
import type { ArgumentRecord, ArgumentStep } from '@studianda/shared';
import { planArgumentChunks, type ArgumentChunkBlock } from '../src/argument-model/chunking.js';
import { mergeArgumentSegments, type ArgumentSegmentExtraction } from '../src/argument-model/merge.js';

/** 跨段合并：保守确定性去重与引用重映射（全部合成文本）。 */

const B1_TEXT = 'TEST_B1_ALPHA_0001';
const B2_TEXT = 'TEST_B2_DELTA_0011';
const blocks: ArgumentChunkBlock[] = [
  { id: 'b1', hash: 'hash-b1', page: 1, kind: 'paragraph', text: B1_TEXT },
  { id: 'b2', hash: 'hash-b2', page: 2, kind: 'paragraph', text: B2_TEXT }
];

function step(
  id: string,
  summary: string,
  anchor: { blockId: string; hash: string; page: number; quote: string },
  targets: ArgumentStep['targets'],
  extra: Partial<ArgumentStep> = {}
): ArgumentStep {
  return {
    id,
    anchors: [anchor],
    summary,
    targets,
    facets: {
      dialecticalFunction: ['给出理由或依据'],
      inferenceForm: ['因果推断'],
      materialKind: ['其他'],
      targetKind: ['规范或评价主张']
    },
    status: 'candidate',
    ...extra
  };
}

function baseRecord(): Pick<ArgumentRecord, 'documentId' | 'title' | 'status' | 'questions' | 'propositions' | 'materials'> {
  return {
    documentId: 'doc-merge',
    title: 'TEST_MERGE_DOCUMENT',
    status: 'candidate',
    questions: [],
    propositions: [],
    materials: []
  };
}

describe('分段合并：保守确定性去重与引用重映射', () => {
  it('只合并规范化签名完全相同的命题/材料/问题/步骤；同文本不同锚点或不同 targets 不合并', () => {
    const plan = planArgumentChunks(blocks, { maxChars: 40 });
    expect(plan.chunks).toHaveLength(2);
    expect(plan.chunks.map((chunk) => chunk.blockIds)).toEqual([['b1'], ['b2']]);

    const a1 = { blockId: 'b1', hash: 'hash-b1', page: 1, quote: B1_TEXT };
    const a2 = { blockId: 'b2', hash: 'hash-b2', page: 2, quote: B2_TEXT };
    const seg1: ArgumentRecord = {
      ...baseRecord(),
      questions: [{ id: 'q1', text: 'TEST_GENERIC_QUESTION_Q01' }],
      propositions: [
        { id: 'p1', statement: 'TEST_MERGE_PROPOSITION_1', anchors: [a1] },
        { id: 'p2', statement: 'TEST_MERGE_PROPOSITION_2', anchors: [a1] }
      ],
      materials: [
        { id: 'm1', label: 'TEST_MATERIAL_M1', kindFree: '案例', anchor: a1 },
        { id: 'm2', label: 'TEST_MATERIAL_M2_ALT', kindFree: '测试类别', anchor: a1 }
      ],
      steps: [
        step('s1', 'TEST_MERGE_STEP_SUMMARY_1', a1, [{ propositionId: 'p1', stance: 'establish', basis: 'inferred' }], {
          question: 'q1',
          offers: [{ materialId: 'm1', basis: 'stated', label: 'TEST_OFFER_LABEL' }]
        }),
        step('s2', 'TEST_STEP_SUMMARY_S02', a1, [{ propositionId: 'p2', stance: 'qualify', basis: 'inferred' }], {
          buildsOn: [{ stepId: 's1', propositionId: 'p1', basis: 'inferred' }]
        })
      ]
    };
    const seg2: ArgumentRecord = {
      ...baseRecord(),
      questions: [{ id: 'qd', text: 'TEST_GENERIC_QUESTION_Q01' }],
      propositions: [
        // 与第一段 p1 的 statement + anchor 完全相同 → 去重并映射到 p01
        { id: 'pd', statement: 'TEST_MERGE_PROPOSITION_1', anchors: [a1] },
        // 同 statement 但锚点不同 → 不合并
        { id: 'p-anchor', statement: 'TEST_MERGE_PROPOSITION_1', anchors: [a2] },
        { id: 'p-new', statement: 'TEST_MERGE_PROPOSITION_3', anchors: [a2] }
      ],
      materials: [
        { id: 'md', label: 'TEST_MATERIAL_M1', kindFree: '案例', anchor: a1 },
        { id: 'm-anchor', label: 'TEST_MATERIAL_M1', kindFree: '案例', anchor: a2 }
      ],
      steps: [
        // 与第一段 s1 完全相同（映射后的 targets 也相同）→ 去重到 s01
        step('step-dup', 'TEST_MERGE_STEP_SUMMARY_1', a1, [{ propositionId: 'pd', stance: 'establish', basis: 'inferred' }], {
          question: 'qd',
          offers: [{ materialId: 'md', basis: 'stated', label: 'TEST_OFFER_LABEL' }]
        }),
        // 同摘要同锚点但 targets 不同 → 不合并
        step('step-target', 'TEST_MERGE_STEP_SUMMARY_1', a1, [{ propositionId: 'pd', stance: 'attack', basis: 'inferred' }]),
        // 同摘要同 targets 但锚点不同 → 不合并
        step('step-anchor', 'TEST_MERGE_STEP_SUMMARY_1', a2, [{ propositionId: 'pd', stance: 'establish', basis: 'inferred' }]),
        // 引用重复的局部步骤/命题/问题/材料 → 应映射到保留的全局 id
        step('step-after', 'TEST_STEP_SUMMARY_S03', a2, [{ propositionId: 'p-new', stance: 'establish', basis: 'inferred' }], {
          question: 'qd',
          offers: [{ materialId: 'md', basis: 'stated' }],
          buildsOn: [{ stepId: 'step-dup', propositionId: 'pd', basis: 'inferred' }]
        })
      ]
    };
    const segments: ArgumentSegmentExtraction[] = [
      { chunk: plan.chunks[0]!, record: seg1, issues: [] },
      { chunk: plan.chunks[1]!, record: seg2, issues: [] }
    ];
    const result = mergeArgumentSegments(plan, segments, {
      documentId: 'doc-merge',
      title: 'TEST_MERGE_DOCUMENT',
      revision: 'rev-1',
      parserVersion: 'blocks/test',
      model: 'test',
      promptVersion: 'test-prompt'
    });
    const record = result.record;
    expect(result.warnings).toEqual([]);
    expect(record.questions.map((item) => item.id)).toEqual(['q01']);
    expect(record.propositions.map((item) => item.id)).toEqual(['p01', 'p02', 'p03', 'p04']);
    expect(record.materials.map((item) => item.id)).toEqual(['m01', 'm02', 'm03']);
    expect(record.steps.map((item) => item.id)).toEqual(['s01', 's02', 's03', 's04', 's05']);

    // 同文本不同锚点/不同 targets 的步骤与命题/材料被保留
    expect(record.steps[2]).toMatchObject({
      summary: 'TEST_MERGE_STEP_SUMMARY_1',
      targets: [{ propositionId: 'p01', stance: 'attack', basis: 'inferred' }]
    });
    expect(record.steps[3]?.anchors[0]).toMatchObject({ blockId: 'b2', hash: 'hash-b2' });
    expect(record.steps[4]).toMatchObject({
      summary: 'TEST_STEP_SUMMARY_S03',
      targets: [{ propositionId: 'p04', stance: 'establish', basis: 'inferred' }],
      question: 'q01',
      offers: [{ materialId: 'm01', basis: 'stated' }],
      buildsOn: [{ stepId: 's01', propositionId: 'p01', basis: 'inferred' }]
    });
    expect(record.propositions[2]).toMatchObject({
      statement: 'TEST_MERGE_PROPOSITION_1',
      anchors: [{ blockId: 'b2', hash: 'hash-b2' }]
    });
    expect(record.materials[2]).toMatchObject({
      label: 'TEST_MATERIAL_M1',
      anchor: { blockId: 'b2', hash: 'hash-b2' }
    });

    expect(record.extractionCoverage).toMatchObject({
      version: 'argument-coverage-v1',
      chunkCount: 2,
      completedChunks: 2,
      totalBlocks: 2,
      coveredBlocks: 2,
      fullCoverage: true,
      oversizedBlocks: 0,
      splitBlocks: 0,
      splitPieces: 0,
      unsplittableBlocks: 0,
      boundaryWhitespaceNormalized: 0,
      dedupedSteps: 1,
      dedupedPropositions: 1,
      dedupedMaterials: 1,
      dedupedQuestions: 1
    });
    expect(record.extractionCoverage?.chunks.map((chunk) => chunk.steps)).toEqual([2, 3]);
  });

  it('分段结果缺少任一段时合并失败（不产出部分记录）', () => {
    const plan = planArgumentChunks(blocks, { maxChars: 40 });
    expect(() =>
      mergeArgumentSegments(plan, [{ chunk: plan.chunks[0]!, record: { ...baseRecord(), steps: [] } as ArgumentRecord, issues: [] }], {
        documentId: 'doc-merge',
        title: 'TEST_MERGE_DOCUMENT',
        revision: 'rev-1',
        parserVersion: 'blocks/test',
        model: 'test',
        promptVersion: 'test-prompt'
      })
    ).toThrow('分段抽取结果不完整');
  });
});
