import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArgumentRecord, ArgumentTaskStatus, DocumentBlocks } from '@studianda/shared';
import { Store } from '../src/store.js';
import { createArgumentService } from '../src/argument-model/service.js';
import { sanitizeGeneratedRecord, validateRecordAgainstBlocks } from '../src/argument-model/sanitize.js';
import { ARGUMENT_PROMPT_VERSION } from '../src/argument-model/prompt.js';
import { planArgumentChunks } from '../src/argument-model/chunking.js';

/**
 * 论证建模 P1（探索性最小切片）：存储、净化/校验与抽取服务。
 * 全部使用合成文本与合成块，不含真实文献内容。
 */

const root = mkdtempSync(join(tmpdir(), 'studianda-argument-'));
const store = new Store(root);
afterAll(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

const blocks = {
  documentId: 'doc-demo',
  revision: 'rev-1',
  parserVersion: 'blocks/test',
  sections: [],
  blocks: [
    {
      id: 'b1',
      page: 1,
      kind: 'paragraph',
      section: 0,
      sectionId: 's0',
      text: 'TESTB1_ALPHA_0001_BRAVO_0002_END_X01',
      bbox: [0, 0, 1, 1],
      lines: 1,
      lineStart: 1,
      lineEnd: 1,
      hash: 'hash-b1'
    },
    {
      id: 'b2',
      page: 2,
      kind: 'paragraph',
      section: 0,
      sectionId: 's0',
      text: 'TESTB2_DELTA_0011_ECHO_0012_FOXTROT_END',
      bbox: [0, 0, 1, 1],
      lines: 1,
      lineStart: 2,
      lineEnd: 2,
      hash: 'hash-b2'
    },
    {
      id: 'b3',
      page: 3,
      kind: 'paragraph',
      section: 0,
      sectionId: 's0',
      text: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X',
      bbox: [0, 0, 1, 1],
      lines: 1,
      lineStart: 3,
      lineEnd: 3,
      hash: 'hash-b3'
    }
  ],
  stats: {
    pages: 3,
    blocks: 3,
    lines: 3,
    pagesWithoutText: 0,
    headings: 0,
    paragraphs: 3,
    lists: 0,
    tables: 0,
    captions: 0,
    formulas: 0,
    footnotes: 0,
    references: 0,
    sections: 0,
    basis: 'none'
  }
} as unknown as DocumentBlocks;

function validRecord(): ArgumentRecord {
  return {
    documentId: 'doc-demo',
    title: 'TEST_DOCUMENT_TITLE_001',
    status: 'candidate',
    paperSummary: 'TEST_PAPER_SUMMARY_PLACEHOLDER',
    questions: [],
    propositions: [
      {
        id: 'p01',
        statement: 'TEST_PROPOSITION_P01_STATEMENT',
        role: 'core_thesis',
        basis: 'inferred',
        anchors: [{ blockId: 'b3', hash: 'hash-b3', page: 3, quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }]
      }
    ],
    materials: [],
    steps: [
      {
        id: 's01',
        anchors: [{ blockId: 'b1', hash: 'hash-b1', page: 1, quote: 'TESTB1_ALPHA_0001' }],
        summary: 'TEST_STEP_SUMMARY_S01',
        targets: [{ propositionId: 'p01', stance: 'establish', basis: 'inferred' }],
        facets: {
          dialecticalFunction: ['给出理由或依据'],
          inferenceForm: ['因果推断'],
          materialKind: ['其他'],
          targetKind: ['规范或评价主张']
        },
        status: 'candidate'
      },
      {
        id: 's02',
        anchors: [{ blockId: 'b2', hash: 'hash-b2', page: 2, quote: 'TESTB2_DELTA_0011' }],
        summary: 'TEST_STEP_SUMMARY_S02',
        targets: [{ propositionId: 'p01', stance: 'attack', basis: 'inferred' }],
        facets: {
          dialecticalFunction: ['回应反例或竞争解释'],
          inferenceForm: ['反驳'],
          materialKind: ['先前研究或理论'],
          targetKind: ['因果主张']
        },
        status: 'candidate'
      }
    ]
  };
}

describe('论证记录存储（schema 55）', () => {
  it('保存/读取/列出摘要，并按步骤状态推导记录状态', () => {
    const saved = store.saveArgumentRecord(validRecord());
    expect(saved.status).toBe('candidate');
    expect(store.getArgumentRecord('doc-demo')?.steps).toHaveLength(2);
    let summary = store.listArgumentRecords().find((item) => item.documentId === 'doc-demo');
    expect(summary).toMatchObject({ status: 'candidate', stepCount: 2, candidateCount: 2, reviewedCount: 0 });

    const reviewedSteps = saved.steps.map((step) => ({ ...step, status: 'reviewed' as const }));
    const reviewed = store.saveArgumentRecord({ ...saved, steps: reviewedSteps });
    expect(reviewed.status).toBe('reviewed');
    summary = store.listArgumentRecords().find((item) => item.documentId === 'doc-demo');
    expect(summary).toMatchObject({ status: 'reviewed', reviewedCount: 2, candidateCount: 0 });

    failed: {
      try {
        store.saveArgumentRecord({ ...saved, documentId: '../bad' });
        expect.unreachable('非法 documentId 应被拒绝');
      } catch (error) {
        expect(String(error)).toContain('documentId 非法');
        break failed;
      }
    }
    expect(store.deleteArgumentRecord('doc-demo')).toBe(true);
    expect(store.getArgumentRecord('doc-demo')).toBeNull();
  });
});

describe('模型输出净化与完整性校验', () => {
  it('只保留锚点有效的步骤与材料，丢弃伪造引文，并统一编号', () => {
    const { record, issues } = sanitizeGeneratedRecord({
      documentId: 'doc-demo',
      title: 'TEST_DOCUMENT_TITLE_001',
      blocks,
      model: 'test-model',
      promptVersion: 'test-prompt',
      raw: {
        paperSummary: 'TEST_SUMMARY_PLACEHOLDER',
        questions: [{ id: 'q1', text: 'TEST_QUESTION_WHY_Q01', basis: 'inferred' }],
        propositions: [
          {
            id: 'raw-p1',
            statement: 'TEST_PROPOSITION_P01_STATEMENT',
            role: 'core_thesis',
            basis: 'inferred',
            anchors: [{ blockId: 'b3', hash: 'hash-b3', quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }]
          }
        ],
        materials: [
          { id: 'raw-m1', label: 'TEST_MATERIAL_LABEL', anchor: { blockId: 'b1', hash: 'hash-b1', quote: 'TESTB1_ALPHA_0001' } },
          { id: 'raw-m2', label: 'TEST_FORGED_MATERIAL_LABEL', anchor: { blockId: 'b1', hash: 'hash-b1', quote: 'MISSING_QUOTE_TOKEN_001' } }
        ],
        steps: [
          {
            id: 'raw-s1',
            anchors: [{ blockId: 'b-missing', hash: 'wrong-hash', quote: 'UNAVAILABLE_QUOTE_TOKEN_001' }],
            summary: 'TEST_INVALID_ANCHOR_STEP_SUMMARY',
            targets: [{ propositionId: 'raw-p1', stance: 'establish', basis: 'inferred' }]
          },
          {
            id: 'raw-s2',
            anchors: [{ blockId: 'b1', hash: 'hash-b1', quote: 'TESTB1_ALPHA_0001' }],
            summary: 'TEST_VALID_STEP_SUMMARY',
            targets: [{ propositionId: 'raw-p1', stance: 'establish', basis: 'inferred' }],
            offers: [{ materialId: 'raw-m1', basis: 'stated', label: 'TEST_OFFER_MATERIAL_LABEL' }],
            facets: { dialecticalFunction: [], inferenceForm: [], materialKind: [], targetKind: [] }
          }
        ]
      }
    });
    expect(record.steps).toHaveLength(1);
    expect(record.steps[0]).toMatchObject({ id: 's01', status: 'candidate', summary: 'TEST_VALID_STEP_SUMMARY' });
    expect(record.steps[0]?.targets[0]?.propositionId).toBe('p01');
    expect(record.steps[0]?.offers?.[0]?.materialId).toBe('m01');
    expect(record.propositions[0]?.id).toBe('p01');
    expect(record.materials).toHaveLength(1);
    expect(record.materials[0]?.id).toBe('m01');
    expect(record.questions[0]?.id).toBe('q01');
    // 空分面被填成「未识别」；无效锚点的步骤与材料被丢弃并记录 issue
    expect(record.steps[0]?.facets.targetKind).toEqual(['未识别']);
    expect(issues.some((issue) => issue.path.includes('materials[1]') && issue.message.includes('逐字'))).toBe(true);
    expect(issues.some((issue) => issue.path.includes('steps[0]') && issue.message.includes('不存在'))).toBe(true);
  });

  it('真实模型兼容：生成输出容忍错 hash 并回填；OCR 空白/标点差异按紧凑序列定位并回填原文片段；单字符串分面归一为数组', () => {
    const { record } = sanitizeGeneratedRecord({
      documentId: 'doc-demo',
      title: 'TEST_DOCUMENT_TITLE_001',
      blocks,
      model: 'test',
      promptVersion: 'test',
      raw: {
        propositions: [
          {
            id: 'p1',
            statement: 'TEST_PROPOSITION_P01_STATEMENT',
            basis: 'inferred',
            anchors: [{ blockId: 'b3', hash: 'WRONG_HASH_MODEL_1', quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }]
          }
        ],
        steps: [
          {
            id: 's1',
            anchors: [{ blockId: 'b1', hash: 'WRONG_HASH_MODEL_2', quote: 'TESTB1 ALPHA_0001' }],
            summary: 'TEST_STEP_SUMMARY_S01',
            targets: [{ propositionId: 'p1', stance: 'establish', basis: 'inferred' }],
            facets: {
              dialecticalFunction: '给出理由或依据',
              inferenceForm: '因果推断',
              materialKind: '经验数据',
              targetKind: '规范或评价主张'
            }
          }
        ]
      }
    });
    expect(record.steps[0]?.anchors[0]?.hash).toBe('hash-b1');
    expect(record.steps[0]?.anchors[0]?.quote).toBe('TESTB1_ALPHA_0001');
    expect(blocks.blocks[0]!.text.includes(record.steps[0]!.anchors[0]!.quote)).toBe(true);
    expect(record.propositions[0]?.anchors[0]?.hash).toBe('hash-b3');
    expect(record.steps[0]?.facets.inferenceForm).toEqual(['因果推断']);
    expect(record.steps[0]?.facets.targetKind).toEqual(['规范或评价主张']);
  });

  it('结构偏差修复：引文所在块与所标 blockId 不一致时唯一跨块定位并纠正；step 顶层透镜字段并入 lenses', () => {
    const out = sanitizeGeneratedRecord({
      documentId: 'doc-demo',
      title: 'TEST_DOCUMENT_TITLE_001',
      blocks,
      model: 'test',
      promptVersion: 'test',
      raw: {
        propositions: [
          {
            id: 'p1',
            statement: 'TEST_PROPOSITION_P01_STATEMENT',
            basis: 'inferred',
            // 真实块是 b3，模型误标 b1
            anchors: [{ blockId: 'b1', hash: 'hash-b1', quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }]
          }
        ],
        steps: [
          {
            id: 's1',
            // 真实块是 b1，模型误标 b2 且给了错 hash
            anchors: [{ blockId: 'b2', hash: 'wrong', quote: 'TESTB1_ALPHA_0001' }],
            summary: 'TEST_STEP_SUMMARY_S01',
            targets: [{ propositionId: 'p1', stance: 'establish', basis: 'inferred' }],
            // pro 曾把 pragma 放在 step 顶层而非 lenses 内
            pragma: { commitment: 'TEST_PRAGMA_COMMITMENT_01', burden: 'TEST_PRAGMA_BURDEN_01' }
          }
        ]
      }
    });
    expect(out.record.propositions[0]?.anchors[0]).toMatchObject({ blockId: 'b3', hash: 'hash-b3' });
    expect(out.record.steps[0]?.anchors[0]).toMatchObject({ blockId: 'b1', hash: 'hash-b1' });
    expect((out.record.steps[0]?.lenses?.pragma as { commitment?: string } | null)?.commitment).toBe('TEST_PRAGMA_COMMITMENT_01');
    expect(out.issues.some((issue) => issue.message.includes('锚点块归属已纠正') && issue.message.includes('b1 → b3'))).toBe(true);
    expect(out.issues.some((issue) => issue.message.includes('锚点块归属已纠正') && issue.message.includes('b2 → b1'))).toBe(true);
    expect(out.record.generationWarnings).toBeUndefined();
  });

  it('没有任何有效步骤时拒绝生成记录', () => {
    expect(() =>
      sanitizeGeneratedRecord({
        documentId: 'doc-demo',
        title: '空',
        blocks,
        model: 'test',
        promptVersion: 'test',
        raw: { steps: [{ anchors: [{ blockId: 'b1', hash: 'hash-b1', quote: 'UNAVAILABLE_QUOTE_TOKEN_002' }], summary: 'x' }] }
      })
    ).toThrow('没有可用的论证环节');
  });

  it('保存编辑的完整性校验：逐字引文、引用闭合与状态合法性', () => {
    const record = validRecord();
    expect(validateRecordAgainstBlocks(record, blocks)).toEqual([]);
    const broken = structuredClone(record);
    broken.steps[0]!.anchors[0]!.quote = 'MUTATED_QUOTE_TOKEN_002';
    expect(validateRecordAgainstBlocks(broken, blocks).join('；')).toContain('逐字');
    const dangling = structuredClone(record);
    dangling.steps[0]!.targets[0]!.propositionId = 'p99';
    expect(validateRecordAgainstBlocks(dangling, blocks).join('；')).toContain('不存在的命题');
  });
});

describe('论证抽取服务（探索性 P1）', () => {
  const blocksFixture = blocks;
  type FakeDocument = { id: string; name: string; docCategory: string; pages: number };

  function fakeStore(
    docOverrides: Partial<Omit<FakeDocument, 'id'>> = {},
    initialRecord: ArgumentRecord | null = null
  ) {
    let saved: ArgumentRecord | null = initialRecord;
    const recordSaves: ArgumentRecord[] = [];
    const archived: ArgumentRecord[] = [];
    const snapshots: ArgumentTaskStatus[] = [];
    const tasks = new Map<string, ArgumentTaskStatus>();
    return {
      getDocument: (id: string): FakeDocument | null =>
        id === 'doc-demo'
          ? { id, name: 'TEST_DOCUMENT_TITLE_001', docCategory: 'paper', pages: 3, ...docOverrides }
          : null,
      getArgumentRecord: () => saved,
      saveArgumentRecord: (record: ArgumentRecord) => {
        recordSaves.push(record);
        saved = record;
        return record;
      },
      getDocumentBlocks: async () => blocksFixture,
      snapshot: () => saved,
      recordSaves: () => recordSaves,
      archivedRecords: () => archived,
      saveArgumentTask: (task: ArgumentTaskStatus) => {
        const copy = { ...task };
        snapshots.push(copy);
        tasks.set(task.taskId, copy);
        return copy;
      },
      getArgumentTask: (taskId: string) => tasks.get(taskId) ?? null,
      listArgumentTasks: (
        options: { kind?: 'extract' | 'cluster-induct' | 'route-induct'; status?: 'running' | 'done' | 'failed' } = {}
      ) =>
        [...tasks.values()].filter(
          (task) =>
            (!options.kind || (task.kind ?? 'extract') === options.kind) &&
            (!options.status || task.status === options.status)
        ),
      interruptRunningArgumentTasks: () => 0,
      pruneArgumentTasks: () => 0,
      archiveArgumentRecord: (record: ArgumentRecord) => {
        archived.push(record);
      },
      taskSnapshots: () => snapshots
    };
  }

  function trackTasks(fake: ReturnType<typeof fakeStore>): ArgumentTaskStatus[] {
    return fake.taskSnapshots();
  }

  const okRaw = {
    paperSummary: 'TEST_SUMMARY_PLACEHOLDER',
    propositions: [
      {
        id: 'p1',
        statement: 'TEST_PROPOSITION_P01_STATEMENT',
        role: 'core_thesis',
        anchors: [{ blockId: 'b3', hash: 'hash-b3', quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }]
      }
    ],
    steps: [
      {
        id: 's1',
        anchors: [{ blockId: 'b1', hash: 'hash-b1', quote: 'TESTB1_ALPHA_0001' }],
        summary: 'TEST_STEP_SUMMARY_S01',
        targets: [{ propositionId: 'p1', stance: 'establish', basis: 'inferred' }]
      },
      {
        id: 's2',
        anchors: [{ blockId: 'b2', hash: 'hash-b2', quote: 'TESTB2_DELTA_0011' }],
        summary: 'TEST_STEP_SUMMARY_S02',
        targets: [{ propositionId: 'p1', stance: 'attack', basis: 'inferred' }]
      }
    ]
  };

  const segmentRawOne = {
    paperSummary: 'TEST_SEGMENT_1_SUMMARY',
    questions: [{ id: 'q1', text: 'TEST_GENERIC_QUESTION_Q01', basis: 'inferred' }],
    propositions: [
      {
        id: 'prop-a',
        statement: 'TEST_SEGMENT_1_PROPOSITION',
        anchors: [{ blockId: 'b1', hash: 'hash-b1', quote: 'TESTB1_ALPHA_0001' }]
      }
    ],
    materials: [
      {
        id: 'mat-a',
        label: 'TEST_MATERIAL_SEG1',
        anchor: { blockId: 'b1', hash: 'hash-b1', quote: 'TESTB1_ALPHA_0001' }
      }
    ],
    steps: [
      {
        id: 'step-a',
        anchors: [{ blockId: 'b1', hash: 'hash-b1', quote: 'TESTB1_ALPHA_0001' }],
        summary: 'TEST_SEGMENT_1_STEP_1',
        targets: [{ propositionId: 'prop-a', stance: 'establish', basis: 'inferred' }],
        question: 'q1',
        offers: [{ materialId: 'mat-a', basis: 'stated', label: 'TEST_OFFER_LABEL_SEG1' }]
      },
      {
        id: 'step-b',
        anchors: [{ blockId: 'b2', hash: 'hash-b2', quote: 'TESTB2_DELTA_0011' }],
        summary: 'TEST_SEGMENT_1_STEP_2',
        targets: [{ propositionId: 'prop-a', stance: 'attack', basis: 'inferred' }],
        buildsOn: [{ stepId: 'step-a', propositionId: 'prop-a', basis: 'inferred' }]
      }
    ]
  };

  const segmentRawTwo = {
    paperSummary: 'TEST_SEGMENT_2_SUMMARY',
    questions: [{ id: 'q1', text: 'TEST_GENERIC_QUESTION_Q02', basis: 'stated' }],
    propositions: [
      {
        id: 'prop-b',
        statement: 'TEST_SEGMENT_2_PROPOSITION',
        anchors: [{ blockId: 'b3', hash: 'hash-b3', quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }]
      }
    ],
    materials: [
      {
        id: 'mat-b',
        label: 'TEST_MATERIAL_SEG2',
        anchor: { blockId: 'b3', hash: 'hash-b3', quote: 'TESTB3_GOLF_0021' }
      }
    ],
    steps: [
      {
        id: 'step-c',
        anchors: [{ blockId: 'b3', hash: 'hash-b3', quote: 'TESTB3_GOLF_0021_HOTEL_0022' }],
        summary: 'TEST_SEGMENT_2_STEP_1',
        targets: [{ propositionId: 'prop-b', stance: 'establish', basis: 'inferred' }],
        question: 'q1',
        offers: [{ materialId: 'mat-b', basis: 'stated', label: 'TEST_OFFER_LABEL_SEG2' }]
      },
      {
        id: 'step-d',
        anchors: [{ blockId: 'b3', hash: 'hash-b3', quote: 'TESTB3_GOLF_0021' }],
        summary: 'TEST_SEGMENT_2_STEP_2',
        targets: [{ propositionId: 'prop-b', stance: 'qualify', basis: 'inferred' }],
        buildsOn: [{ stepId: 'step-c', propositionId: 'prop-b', basis: 'inferred' }]
      },
      {
        id: 'bad-cross-segment',
        anchors: [{ blockId: 'b1', hash: 'hash-b1', quote: 'TESTB1_ALPHA_0001' }],
        summary: 'TEST_CROSS_SEGMENT_INVALID_STEP',
        targets: [{ propositionId: 'prop-b', stance: 'other', basis: 'inferred' }]
      }
    ]
  };

  async function waitForTask(service: ReturnType<typeof createArgumentService>, taskId: string) {
    for (let i = 0; i < 50; i += 1) {
      const task = service.getTask(taskId);
      if (task && task.status !== 'running') return task;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('task timeout');
  }

  it('抽取成功后写入 candidate 记录；同篇已有记录或正在运行则拒绝再次发起', async () => {
    const fake = fakeStore();
    let capturedSystem = '';
    let capturedUser = '';
    const service = createArgumentService({
      store: fake as never,
      infer: async (system, user) => {
        capturedSystem = system;
        capturedUser = user;
        return JSON.stringify(okRaw);
      }
    });
    const { taskId } = service.startExtract('doc-demo');
    expect(() => service.startExtract('doc-demo')).toThrow('正在抽取');
    const task = await waitForTask(service, taskId);
    expect(task.status, JSON.stringify(task)).toBe('done');
    expect(task.stage).toBe('done');
    expect(capturedSystem).toContain('论证拆解');
    expect(capturedUser).toContain('[[b1|hash-b1]]');
    expect(capturedUser).toContain('TEST_DOCUMENT_TITLE_001');
    const saved = fake.snapshot();
    expect(saved?.status).toBe('candidate');
    expect(saved?.steps.map((step) => step.summary)).toEqual(['TEST_STEP_SUMMARY_S01', 'TEST_STEP_SUMMARY_S02']);
    expect(saved?.steps.every((step) => step.status === 'candidate')).toBe(true);
    expect(() => service.startExtract('doc-demo')).toThrow('已有论证记录');
  });

  it('准入校验：著作（docCategory=book）与超过 50 页的文献同步拒绝，不建任务、不写记录、不调用模型', () => {
    for (const docOverrides of [
      { docCategory: 'book', pages: 12 },
      { docCategory: 'paper', pages: 51 }
    ]) {
      const fake = fakeStore(docOverrides);
      let inferCalls = 0;
      const service = createArgumentService({
        store: fake as never,
        infer: async () => {
          inferCalls += 1;
          return JSON.stringify(okRaw);
        }
      });
      expect(() => service.startExtract('doc-demo')).toThrow(
        '论证拆解只拆论文：著作与超过 50 页的文献不参与拆解'
      );
      expect(inferCalls).toBe(0);
      expect(fake.listArgumentTasks()).toEqual([]);
      expect(fake.listArgumentTasks({ status: 'running' })).toEqual([]);
      expect(fake.taskSnapshots()).toEqual([]);
      expect(fake.recordSaves()).toEqual([]);
      expect(fake.snapshot()).toBeNull();
    }
  });

  it('force=true 重新抽取同样受准入校验：被拒时旧记录原样保留、不归档、不建任务、不调用模型', () => {
    const existing: ArgumentRecord = {
      ...validRecord(),
      status: 'reviewed',
      paperSummary: 'TEST_EXISTING_PAPER_SUMMARY',
      steps: validRecord().steps.map((step) => ({ ...step, status: 'reviewed' as const }))
    };
    for (const docOverrides of [
      { docCategory: 'book', pages: 12 },
      { docCategory: 'paper', pages: 51 }
    ]) {
      const fake = fakeStore(docOverrides, existing);
      let inferCalls = 0;
      const service = createArgumentService({
        store: fake as never,
        infer: async () => {
          inferCalls += 1;
          return JSON.stringify(okRaw);
        }
      });
      expect(() => service.startExtract('doc-demo', { force: true })).toThrow(
        '论证拆解只拆论文：著作与超过 50 页的文献不参与拆解'
      );
      expect(inferCalls).toBe(0);
      expect(fake.listArgumentTasks()).toEqual([]);
      expect(fake.listArgumentTasks({ status: 'running' })).toEqual([]);
      expect(fake.taskSnapshots()).toEqual([]);
      expect(fake.archivedRecords()).toEqual([]);
      expect(fake.recordSaves()).toEqual([]);
      expect(fake.snapshot()).toBe(existing);
      expect(fake.getArgumentRecord()).toBe(existing);
    }
  });

  it('准入边界：pages=50 的论文仍可正常启动抽取并完成任务', async () => {
    const fake = fakeStore({ docCategory: 'paper', pages: 50 });
    let inferCalls = 0;
    const service = createArgumentService({
      store: fake as never,
      infer: async () => {
        inferCalls += 1;
        return JSON.stringify(okRaw);
      }
    });
    const { taskId } = service.startExtract('doc-demo');
    expect(taskId).toMatch(/^argument-/);
    expect(fake.listArgumentTasks({ kind: 'extract' })).toHaveLength(1);
    expect(fake.listArgumentTasks({ kind: 'extract', status: 'running' })).toHaveLength(1);
    const task = await waitForTask(service, taskId);
    expect(task.status).toBe('done');
    expect(inferCalls).toBe(1);
    expect(fake.snapshot()?.status).toBe('candidate');
    expect(fake.listArgumentTasks({ kind: 'extract', status: 'done' })).toHaveLength(1);
  });

  it('不可解析的输出使任务失败，不写入记录', async () => {
    const fake = fakeStore();
    const service = createArgumentService({
      store: fake as never,
      infer: async () => '不是 JSON'
    });
    const { taskId } = service.startExtract('doc-demo');
    const task = await waitForTask(service, taskId);
    expect(task.status).toBe('failed');
    expect(task.error).toBeTruthy();
    expect(fake.snapshot()).toBeNull();
  });

  it('没有可用文字块时失败并给出可读原因', async () => {
    const fake = fakeStore();
    (fake as unknown as { getDocumentBlocks: () => Promise<DocumentBlocks> }).getDocumentBlocks = async () =>
      ({ ...blocksFixture, blocks: [] } as unknown as DocumentBlocks);
    const service = createArgumentService({ store: fake as never, infer: async () => '{}' });
    const { taskId } = service.startExtract('doc-demo');
    const task = await waitForTask(service, taskId);
    expect(task.status).toBe('failed');
    expect(task.error).toContain('没有可用的原文文字块');
  });

  it('输出为空/不可解析时自动重试一次；内容安全拒绝不重试', async () => {
    const fake = fakeStore();
    let calls = 0;
    const service = createArgumentService({
      store: fake as never,
      infer: async () => {
        calls += 1;
        if (calls === 1) throw new Error('模型返回了空内容（finish_reason=length，可能推理耗尽输出预算）');
        return JSON.stringify(okRaw);
      }
    });
    const { taskId } = service.startExtract('doc-demo');
    const task = await waitForTask(service, taskId);
    expect(task.status).toBe('done');
    expect(calls).toBe(2);
    expect(fake.snapshot()?.steps.length).toBe(2);

    const fake2 = fakeStore();
    let rejectedCalls = 0;
    const service2 = createArgumentService({
      store: fake2 as never,
      infer: async () => {
        rejectedCalls += 1;
        throw new Error('模型返回了空内容（content_filter/内容安全拒绝）');
      }
    });
    const second = await waitForTask(service2, service2.startExtract('doc-demo').taskId);
    expect(second.status).toBe('failed');
    expect(rejectedCalls).toBe(1);
  });

  it('净化器丢弃的无效输出记录在 generationWarnings 中，随候选记录保存供审阅提醒', async () => {
    const fake = fakeStore();
    const withBadStep = {
      ...okRaw,
      steps: [
        ...okRaw.steps,
        {
          id: 's3',
          anchors: [{ blockId: 'b1', hash: 'hash-b1', quote: 'UNAVAILABLE_QUOTE_TOKEN_001' }],
          summary: 'TEST_BAD_ANCHOR_STEP',
          targets: [{ propositionId: 'p1', stance: 'establish', basis: 'inferred' }]
        }
      ]
    };
    const service = createArgumentService({ store: fake as never, infer: async () => JSON.stringify(withBadStep) });
    const task = await waitForTask(service, service.startExtract('doc-demo').taskId);
    expect(task.status).toBe('done');
    const saved = fake.snapshot();
    expect(saved?.steps).toHaveLength(2);
    expect(saved?.generationWarnings?.length).toBeGreaterThan(0);
    expect(saved?.generationWarnings?.[0]?.message).toContain('逐字');
  });

  it('长文按原文块分段抽取：逐段调用、全局重编号合并、保留摘要/段前缀警告与输入覆盖元数据', async () => {
    const fake = fakeStore();
    const taskSnapshots = trackTasks(fake);
    const calls: Array<{ system: string; user: string }> = [];
    const service = createArgumentService({
      store: fake as never,
      maxInputChars: 110,
      infer: async (system, user) => {
        calls.push({ system, user });
        if (user.includes('[[b1|hash-b1]]')) return JSON.stringify(segmentRawOne);
        if (user.includes('[[b3|hash-b3]]')) return JSON.stringify(segmentRawTwo);
        throw new Error('不应出现的分段输入');
      }
    });
    const task = await waitForTask(service, service.startExtract('doc-demo').taskId);
    expect(task.status).toBe('done');
    expect(task).toMatchObject({ done: 2, total: 2, stage: 'done' });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.system).toContain('分段抽取说明（本次只读第 1/2 段）');
    expect(calls[1]!.system).toContain('分段抽取说明（本次只读第 2/2 段）');
    expect(calls[0]!.user).toContain('原文分段 1/2');
    expect(calls[0]!.user).toContain('[[b1|hash-b1]]');
    expect(calls[0]!.user).toContain('[[b2|hash-b2]]');
    expect(calls[0]!.user).not.toContain('[[b3|hash-b3]]');
    expect(calls[0]!.user).not.toContain('上一段末尾步骤摘要');
    expect(calls[1]!.user).toContain('原文分段 2/2');
    expect(calls[1]!.user).toContain('[[b3|hash-b3]]');
    expect(calls[1]!.user).not.toContain('[[b1|hash-b1]]');
    expect(calls[1]!.user).toContain('上一段末尾步骤摘要');
    expect(calls[1]!.user).toContain('TEST_SEGMENT_1_STEP_2');
    expect(calls[1]!.user).toContain('不得当作原文引用或填入 anchors');
    expect(calls[1]!.system).toContain('上一段末尾步骤摘要');
    // 持久化任务进度：第 1 段完成后 running, done=1/total=2
    expect(
      taskSnapshots.some(
        (snapshot) => snapshot.taskId === task.taskId && snapshot.status === 'running' && snapshot.total === 2 && snapshot.done === 1
      )
    ).toBe(true);

    const saved = fake.snapshot()!;
    expect(saved.status).toBe('candidate');
    expect(saved.revision).toBe('rev-1');
    expect(saved.parserVersion).toBe('blocks/test');
    expect(saved.promptVersion).toBe(ARGUMENT_PROMPT_VERSION);
    expect(saved.questions.map((item) => item.id)).toEqual(['q01', 'q02']);
    expect(saved.propositions.map((item) => item.id)).toEqual(['p01', 'p02']);
    expect(saved.materials.map((item) => item.id)).toEqual(['m01', 'm02']);
    expect(saved.steps.map((item) => item.id)).toEqual(['s01', 's02', 's03', 's04']);
    expect(saved.steps.map((item) => item.summary)).toEqual([
      'TEST_SEGMENT_1_STEP_1',
      'TEST_SEGMENT_1_STEP_2',
      'TEST_SEGMENT_2_STEP_1',
      'TEST_SEGMENT_2_STEP_2'
    ]);
    expect(saved.steps.every((item) => item.status === 'candidate')).toBe(true);
    expect(saved.steps[0]).toMatchObject({
      targets: [{ propositionId: 'p01' }],
      question: 'q01',
      offers: [{ materialId: 'm01' }]
    });
    expect(saved.steps[1]?.buildsOn?.[0]).toMatchObject({ stepId: 's01', propositionId: 'p01' });
    expect(saved.steps[2]).toMatchObject({
      targets: [{ propositionId: 'p02' }],
      question: 'q02',
      offers: [{ materialId: 'm02' }]
    });
    expect(saved.steps[3]?.buildsOn?.[0]).toMatchObject({ stepId: 's03', propositionId: 'p02' });
    expect(saved.steps[3]?.anchors[0]?.blockId).toBe('b3');
    expect(saved.paperSummary).toContain('【第 1 段】TEST_SEGMENT_1_SUMMARY');
    expect(saved.paperSummary).toContain('【第 2 段】TEST_SEGMENT_2_SUMMARY');
    // 越段锚点（第 2 段却引用 b1）按分段块校验被丢弃，warning 标注所属段
    expect(
      saved.generationWarnings?.some(
        (warning) => warning.message.includes('[第 2/2 段]') && warning.message.includes('锚点块不存在：b1')
      )
    ).toBe(true);
    expect(saved.generationWarnings?.some((warning) => warning.path.startsWith('segment[2].'))).toBe(true);
    expect(validateRecordAgainstBlocks(saved, blocks)).toEqual([]);
    expect(saved.extractionCoverage).toEqual({
      version: 'argument-coverage-v1',
      maxInputChars: 110,
      chunkCount: 2,
      completedChunks: 2,
      totalBlocks: 3,
      coveredBlocks: 3,
      totalChars: 113,
      coveredChars: 113,
      fullCoverage: true,
      oversizedBlocks: 0,
      oversizedBlockIds: [],
      splitBlocks: 0,
      splitBlockIds: [],
      splitPieces: 0,
      unsplittableBlocks: 0,
      unsplittableBlockIds: [],
      boundaryWhitespaceNormalized: 0,
      dedupedSteps: 0,
      dedupedPropositions: 0,
      dedupedMaterials: 0,
      dedupedQuestions: 0,
      uncoveredReasons: [],
      chunks: [
        {
          index: 1,
          blockCount: 2,
          blockIds: ['b1', 'b2'],
          inputChars: 75,
          promptChars: 106,
          steps: 2,
          oversized: false
        },
        {
          index: 2,
          blockCount: 1,
          blockIds: ['b3'],
          inputChars: 38,
          promptChars: 53,
          steps: 2,
          oversized: false
        }
      ]
    });
  });

  it('任一分段最终失败则整次原子失败：不写部分记录，任务保留进度并标明出错段', async () => {
    const fake = fakeStore();
    const taskSnapshots = trackTasks(fake);
    let calls = 0;
    const service = createArgumentService({
      store: fake as never,
      maxInputChars: 110,
      infer: async (_system, user) => {
        calls += 1;
        if (user.includes('[[b1|hash-b1]]')) return JSON.stringify(segmentRawOne);
        throw new Error('模型返回了空内容（content_filter/内容安全拒绝）');
      }
    });
    const task = await waitForTask(service, service.startExtract('doc-demo').taskId);
    expect(task.status).toBe('failed');
    expect(task).toMatchObject({ done: 1, total: 2, stage: 'failed' });
    expect(task.error).toContain('第 2/2 段');
    expect(task.error).toContain('内容安全');
    // 第 2 段内容安全拒绝：不重试；总调用 = 第 1 段 1 次 + 第 2 段 1 次
    expect(calls).toBe(2);
    expect(fake.snapshot()).toBeNull();
    expect(
      taskSnapshots.some(
        (snapshot) => snapshot.status === 'running' && snapshot.total === 2 && snapshot.done === 1
      )
    ).toBe(true);
    expect(taskSnapshots[taskSnapshots.length - 1]).toMatchObject({ status: 'failed', done: 1, total: 2 });
  });

  it('每段独立重试 1 次：第 2 段首轮空正文后重试成功，仍合并为全文覆盖记录', async () => {
    const fake = fakeStore();
    let calls = 0;
    const service = createArgumentService({
      store: fake as never,
      maxInputChars: 110,
      infer: async (_system, user) => {
        calls += 1;
        if (user.includes('[[b1|hash-b1]]')) return JSON.stringify(segmentRawOne);
        if (calls === 2) throw new Error('模型返回了空内容（finish_reason=length，可能推理耗尽输出预算）');
        return JSON.stringify(segmentRawTwo);
      }
    });
    const task = await waitForTask(service, service.startExtract('doc-demo').taskId);
    expect(task.status).toBe('done');
    expect(task).toMatchObject({ done: 2, total: 2 });
    // 第 1 段 1 次 + 第 2 段失败 1 次 + 重试 1 次
    expect(calls).toBe(3);
    const saved = fake.snapshot()!;
    expect(saved.steps.map((item) => item.id)).toEqual(['s01', 's02', 's03', 's04']);
    expect(saved.extractionCoverage?.fullCoverage).toBe(true);
    expect(saved.extractionCoverage?.completedChunks).toBe(2);
  });

  it('单块超预算二次切块：逐片调用（原 blockId/hash）、不截断不丢字、整篇校验与覆盖/切块元数据如实', async () => {
    const hugeSentence = 'TESTHUGE_SENT01;';
    const hugeText = `${blocks.blocks[1]!.text} ${hugeSentence.repeat(20)}`;
    const longBlocks = {
      ...blocks,
      blocks: blocks.blocks.map((block, index) => (index === 1 ? { ...block, text: hugeText } : block))
    } as unknown as DocumentBlocks;
    const planned = planArgumentChunks(longBlocks.blocks, { maxChars: 120 });
    const plannedPieces = planned.chunks.filter((chunk) => chunk.split);
    expect(planned.splitPieces).toBeGreaterThan(1);
    expect(plannedPieces).toHaveLength(planned.splitPieces);
    const fake = fakeStore();
    Object.assign(fake, { getDocumentBlocks: async () => longBlocks });
    const calls: Array<{ system: string; user: string }> = [];
    let b2PieceCalls = 0;
    const rawFor = (summary: string, blockId: string, quote: string) =>
      JSON.stringify({
        steps: [
          {
            id: 's-local',
            anchors: [{ blockId, hash: `hash-${blockId}`, quote }],
            summary,
            targets: []
          }
        ]
      });
    const service = createArgumentService({
      store: fake as never,
      maxInputChars: 120,
      infer: async (system, user) => {
        calls.push({ system, user });
        if (user.includes('[[b1|hash-b1]]')) return rawFor('TEST_PIECE_PRE', 'b1', 'TESTB1_ALPHA_0001');
        if (user.includes('[[b2|hash-b2]]')) {
          b2PieceCalls += 1;
          // 每片都包含完整的重复合成句；片内模型只引用本片原块 id/hash。
          return rawFor(`TEST_OVERSIZED_PIECE_${b2PieceCalls}`, 'b2', hugeSentence);
        }
        if (user.includes('[[b3|hash-b3]]')) {
          return rawFor('TEST_PIECE_POST', 'b3', 'TESTB3_GOLF_0021');
        }
        throw new Error('不应出现的分段输入');
      }
    });
    const task = await waitForTask(service, service.startExtract('doc-demo').taskId);
    expect(task.status).toBe('done');
    expect(task).toMatchObject({ done: planned.chunks.length, total: planned.chunks.length });
    expect(calls).toHaveLength(planned.chunks.length);
    expect(b2PieceCalls).toBe(planned.splitPieces);
    const firstB2Call = calls.find((call) => call.user.includes('[[b2|hash-b2]]'))!;
    expect(firstB2Call.system).toContain('分段抽取说明');
    expect(firstB2Call.user).toContain('原文分段');
    expect(firstB2Call.user).toContain(hugeSentence);
    // 第 2 段起 user 含上一段末尾摘要提示；第一段不含。
    expect(calls[0]!.user).not.toContain('上一段末尾步骤摘要');
    expect(calls[1]!.user).toContain('上一段末尾步骤摘要');
    expect(calls[1]!.user).toContain('TEST_PIECE_PRE');
    // 所有片段都不超过预算（原文未截断，是确定性二次切片）。
    expect(calls.every((call) => call.user.length < 2000)).toBe(true);
    expect(calls.every((call) => !call.user.includes('已截到预算上限'))).toBe(true);

    const saved = fake.snapshot()!;
    expect(saved.steps.map((item) => item.summary)).toEqual([
      'TEST_PIECE_PRE',
      ...Array.from({ length: planned.splitPieces }, (_, index) => `TEST_OVERSIZED_PIECE_${index + 1}`),
      'TEST_PIECE_POST'
    ]);
    // 每片引文仍能在原完整块中逐字通过校验；合并后的整篇记录也必须通过。
    expect(validateRecordAgainstBlocks(saved, longBlocks)).toEqual([]);
    const coverage = saved.extractionCoverage!;
    expect(coverage).toMatchObject({
      version: 'argument-coverage-v1',
      chunkCount: planned.chunks.length,
      completedChunks: planned.chunks.length,
      totalBlocks: 3,
      coveredBlocks: 3,
      totalChars: planned.totalChars,
      coveredChars: planned.coveredChars,
      fullCoverage: true,
      oversizedBlocks: 1,
      oversizedBlockIds: ['b2'],
      splitBlocks: 1,
      splitBlockIds: ['b2'],
      splitPieces: planned.splitPieces,
      unsplittableBlocks: 0,
      unsplittableBlockIds: [],
      boundaryWhitespaceNormalized: planned.boundaryWhitespaceNormalized,
      dedupedSteps: 0,
      dedupedPropositions: 0,
      dedupedMaterials: 0,
      dedupedQuestions: 0,
      uncoveredReasons: []
    });
    expect(coverage.coveredChars + coverage.boundaryWhitespaceNormalized).toBe(coverage.totalChars);
    expect(coverage.chunks[0]).toMatchObject({ index: 1, blockIds: ['b1'], oversized: false });
    expect(coverage.chunks[coverage.chunks.length - 1]).toMatchObject({
      index: planned.chunks.length,
      blockIds: ['b3'],
      oversized: false
    });
    const splitCoverageChunks = coverage.chunks.filter((chunk) => chunk.split);
    expect(splitCoverageChunks.map((chunk) => chunk.pieceIndex)).toEqual(
      Array.from({ length: planned.splitPieces }, (_, index) => index + 1)
    );
    expect(splitCoverageChunks.every((chunk) => chunk.pieceCount === planned.splitPieces)).toBe(true);
    expect(splitCoverageChunks.every((chunk) => chunk.splitBlockId === 'b2' && !chunk.oversized)).toBe(true);
    expect(splitCoverageChunks.map((chunk) => chunk.steps)).toEqual(
      Array.from({ length: planned.splitPieces }, () => 1)
    );
    expect(coverage.chunks.every((chunk) => chunk.promptChars <= 120)).toBe(true);
    expect(
      saved.generationWarnings?.some(
        (warning) =>
          warning.path === '文档覆盖' &&
          warning.message.includes('二次切块') &&
          warning.message.includes('切成') &&
          warning.message.includes('b2')
      )
    ).toBe(true);
  });
});
