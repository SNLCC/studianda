import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type {
  ArgumentClusterRecord,
  ArgumentRecord,
  ArgumentTaskStatus,
  DocumentBlocks
} from '@studianda/shared';
import { Store } from '../src/store.js';
import { createArgumentService } from '../src/argument-model/service.js';
import {
  ARGUMENT_GATE_THRESHOLDS,
  evaluateClusterPublishGate,
  evaluateRecordGate,
  evaluateRoutePublishGate
} from '../src/argument-model/gates.js';

/**
 * 健壮性与门槛验证（合成数据，无人工试用）：
 * - 门槛纯函数与存储强制（簇 ≥3 篇/3 实例；路线发布/可推荐 ≥3 篇证据）；
 * - 原文失效读取标记（由路由装饰；见 argument-routes.test 增补）；
 * - 任务持久化/中断标记、重新抽取归档历史（Store + 服务）。
 */

const blocks = {
  documentId: 'doc-demo',
  revision: 'rev-new',
  parserVersion: 'blocks/test',
  sections: [],
  blocks: [
    {
      id: 'b1', page: 1, kind: 'paragraph', section: 0, sectionId: 's0',
      text: 'TESTB1_ALPHA_0001_BRAVO_0002_END_X01',
      bbox: [0, 0, 1, 1], lines: 1, lineStart: 1, lineEnd: 1, hash: 'hb1'
    },
    {
      id: 'b2', page: 1, kind: 'paragraph', section: 0, sectionId: 's0',
      text: 'TESTB2_DELTA_0011_ECHO_0012_FOXTROT_END',
      bbox: [0, 0, 1, 1], lines: 1, lineStart: 2, lineEnd: 2, hash: 'hb2'
    },
    {
      id: 'b3', page: 2, kind: 'paragraph', section: 0, sectionId: 's0',
      text: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X',
      bbox: [0, 0, 1, 1], lines: 1, lineStart: 3, lineEnd: 3, hash: 'hb3'
    }
  ]
} as unknown as DocumentBlocks;

function makeRecord(documentId = 'doc-demo', title = 'TEST_DOCUMENT_TITLE_001'): ArgumentRecord {
  return {
    documentId,
    title,
    status: 'candidate',
    revision: 'rev-new',
    parserVersion: 'blocks/test',
    questions: [],
    propositions: [
      {
        id: 'p01', statement: 'TEST_PROPOSITION_P01_STATEMENT', role: 'core_thesis', basis: 'inferred',
        anchors: [{ blockId: 'b3', hash: 'hb3', page: 2, quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }]
      }
    ],
    materials: [],
    steps: [
      {
        id: 's01',
        anchors: [{ blockId: 'b1', hash: 'hb1', page: 1, quote: 'TESTB1_ALPHA_0001' }],
        summary: '提出正面理由',
        targets: [{ propositionId: 'p01', stance: 'establish', basis: 'inferred' }],
        facets: { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['其他'], targetKind: ['规范或评价主张'] },
        status: 'reviewed'
      }
    ]
  };
}

describe('门槛纯函数（可执行口径）', () => {
  it('记录门禁：锚点/引文 100% + 引用闭合 + 1–12 环节；改动引文即失败', () => {
    const ok = evaluateRecordGate(makeRecord(), blocks);
    expect(ok.passed).toBe(true);
    expect(ok.checks.map((c) => c.id)).toEqual(expect.arrayContaining(['record.anchors', 'record.closure', 'record.stepCount']));
    const broken = makeRecord();
    broken.steps[0]!.anchors[0]!.quote = 'MUTATED_QUOTE_NOT_IN_BLOCK';
    const fail = evaluateRecordGate(broken, blocks);
    expect(fail.passed).toBe(false);
    expect(fail.checks.find((c) => c.id === 'record.anchors')?.pass).toBe(false);
    expect(ARGUMENT_GATE_THRESHOLDS.recordMaxSteps).toBe(12);
  });

  it('受控簇门槛：2 篇/2 实例不足；3 篇/3 实例通过', () => {
    const base: Pick<ArgumentClusterRecord, 'name' | 'definition' | 'members'> = {
      name: '功能簇',
      definition: '在论证中给出理由',
      members: [
        { documentId: 'a', stepId: 's1' },
        { documentId: 'b', stepId: 's1' }
      ]
    };
    expect(evaluateClusterPublishGate(base).passed).toBe(false);
    expect(evaluateClusterPublishGate({ ...base, members: [...base.members, { documentId: 'c', stepId: 's1' }] }).passed).toBe(true);
    const samePaper = evaluateClusterPublishGate({
      ...base,
      members: [
        { documentId: 'a', stepId: 's1' },
        { documentId: 'a', stepId: 's2' },
        { documentId: 'b', stepId: 's1' }
      ]
    });
    expect(samePaper.passed).toBe(false);
  });

  it('路线发布门槛：须引用受控簇且 ≥2 节点 ≥1 边；可推荐另需 ≥2 簇 ≥3 篇证据', () => {
    const route = {
      name: '路线',
      definition: '定义',
      nodes: [
        { id: 'n1', clusterId: 'c1', label: '第一步' },
        { id: 'n2', clusterId: 'c2', label: '第二步' }
      ],
      edges: [{ from: 'n1', to: 'n2', label: '随后', groupType: 'SEQ' }],
      evidence: { documentIds: ['a', 'b'], clusterIds: ['c1', 'c2'] }
    };
    expect(evaluateRoutePublishGate(route, { quality: 'recordOnly', reviewedClusterIds: ['c1'] }).passed).toBe(false);
    expect(evaluateRoutePublishGate(route, { quality: 'recordOnly', reviewedClusterIds: ['c1', 'c2'] }).passed).toBe(true);
    expect(evaluateRoutePublishGate(route, { quality: 'recommended', reviewedClusterIds: ['c1', 'c2'] }).passed).toBe(false);
    const withThree = { ...route, evidence: { ...route.evidence, documentIds: ['a', 'b', 'c'] } };
    expect(evaluateRoutePublishGate(withThree, { quality: 'recommended', reviewedClusterIds: ['c1', 'c2'] }).passed).toBe(true);
    const cyclic = {
      ...route,
      edges: [
        { from: 'n1', to: 'n2', groupType: 'SEQ' },
        { from: 'n2', to: 'n1', groupType: 'OR' }
      ]
    };
    const cyclicGate = evaluateRoutePublishGate(cyclic, { quality: 'recordOnly', reviewedClusterIds: ['c1', 'c2'] });
    expect(cyclicGate.passed).toBe(false);
    expect(cyclicGate.checks.find((c) => c.id === 'route.graph')?.pass).toBe(false);
    expect(cyclicGate.checks.find((c) => c.id === 'route.graph')?.detail).toContain('环');
    const badGroup = { ...route, edges: [{ from: 'n1', to: 'n2', groupType: 'XOR' }] };
    expect(evaluateRoutePublishGate(badGroup, { quality: 'recordOnly', reviewedClusterIds: ['c1', 'c2'] }).passed).toBe(false);
  });
});

describe('健壮性存储：任务持久化、中断标记与重新抽取归档', () => {
  const root = mkdtempSync(join(tmpdir(), 'studianda-argument-robust-'));
  const store = new Store(root);
  afterAll(() => {
    store.close?.();
    rmSync(root, { recursive: true, force: true });
  });

  it('任务存表、可列 running；重启中断标记为 failed + 原因', () => {
    const task: ArgumentTaskStatus = {
      taskId: 't-run', documentId: 'doc-demo', kind: 'extract', status: 'running', stage: 'infer', done: 0, total: 1
    };
    store.saveArgumentTask(task);
    expect(store.getArgumentTask('t-run')).toMatchObject({ status: 'running', kind: 'extract', stage: 'infer' });
    expect(store.listArgumentTasks({ kind: 'extract', status: 'running' }).map((t) => t.taskId)).toContain('t-run');
    expect(store.interruptRunningArgumentTasks('服务重启中断')).toBe(1);
    const after = store.getArgumentTask('t-run');
    expect(after?.status).toBe('failed');
    expect(after?.error).toBe('服务重启中断');
  });

  it('归档旧记录只增：历史保留旧内容与原因', () => {
    const old = makeRecord('doc-demo', '旧标题');
    store.saveArgumentRecord(old);
    store.archiveArgumentRecord(old, '重新抽取替换旧记录');
    const history = store.listArgumentRecordHistory('doc-demo');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ documentId: 'doc-demo', reason: '重新抽取替换旧记录' });
    expect(history[0]?.payload.title).toBe('旧标题');
    expect(history[0]?.payload.steps[0]?.summary).toBe('提出正面理由');
  });

  it('恢复历史版本：旧快照写回为候选（步骤重置 candidate），恢复前当前记录先归档，历史只增', () => {
    const old = makeRecord('doc-restore', '旧标题');
    old.steps[0]!.status = 'reviewed';
    store.saveArgumentRecord(old);
    store.archiveArgumentRecord(old, '归档旧版本');
    const current = makeRecord('doc-restore', '当前标题');
    current.steps[0]!.status = 'candidate';
    store.saveArgumentRecord(current);
    const before = store.listArgumentRecordHistory('doc-restore');
    expect(before).toHaveLength(1);
    const restored = store.restoreArgumentRecord('doc-restore', before[0]!.id);
    expect(restored.title).toBe('旧标题');
    expect(restored.status).toBe('candidate');
    expect(restored.steps[0]?.status).toBe('candidate');
    const after = store.listArgumentRecordHistory('doc-restore');
    expect(after).toHaveLength(2);
    expect(after[0]?.reason).toBe('恢复历史版本前归档');
    expect(after[0]?.payload.title).toBe('当前标题');
  });

  it('重新抽取：默认拒绝覆盖；force=true 成功时归档旧记录并写新候选；任务持久化到 done', async () => {
    const tasks = new Map<string, ArgumentTaskStatus>();
    const history: Array<{ payload: ArgumentRecord; reason: string }> = [];
    let current: ArgumentRecord | null = makeRecord('doc-demo', '旧标题');
    const fakeStore = {
      getDocument: (id: string) => (id === 'doc-demo' ? { id, name: '合成文献', docCategory: 'paper', pages: 3 } : null),
      getDocumentBlocks: async () => blocks,
      getArgumentRecord: () => current,
      saveArgumentRecord: (record: ArgumentRecord) => {
        current = record;
        return record;
      },
      archiveArgumentRecord: (record: ArgumentRecord, reason: string) => {
        history.push({ payload: record, reason });
      },
      saveArgumentTask: (task: ArgumentTaskStatus) => {
        tasks.set(task.taskId, { ...task, ...(tasks.get(task.taskId)?.created ? { created: tasks.get(task.taskId)!.created } : {}) });
        return tasks.get(task.taskId)!;
      },
      getArgumentTask: (taskId: string) => tasks.get(taskId) ?? null,
      interruptRunningArgumentTasks: () => 0
    };
    const okRaw = {
      paperSummary: 'TEST_NEW_SUMMARY_PLACEHOLDER',
      propositions: [
        { id: 'p1', statement: 'TEST_PROPOSITION_P01_STATEMENT', role: 'core_thesis', basis: 'inferred', anchors: [{ blockId: 'b3', hash: 'hb3', quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }] }
      ],
      steps: [
        {
          id: 's1',
          anchors: [{ blockId: 'b1', hash: 'hb1', quote: 'TESTB1_ALPHA_0001' }],
          summary: '新抽取的步骤',
          targets: [{ propositionId: 'p1', stance: 'establish', basis: 'inferred' }]
        }
      ]
    };
    const service = createArgumentService({
      store: fakeStore as never,
      infer: async () => JSON.stringify(okRaw)
    });
    expect(() => service.startExtract('doc-demo')).toThrow('已有论证记录');
    const { taskId } = service.startExtract('doc-demo', { force: true });
    let task = service.getTask(taskId);
    for (let i = 0; i < 80 && task && task.status === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      task = service.getTask(taskId);
    }
    expect(task?.status).toBe('done');
    expect(tasks.get(taskId)?.status).toBe('done');
    expect(history).toHaveLength(1);
    expect(history[0]?.reason).toContain('重新抽取');
    expect(history[0]?.payload.title).toBe('旧标题');
    expect(current?.paperSummary).toBe('TEST_NEW_SUMMARY_PLACEHOLDER');
    expect(current?.steps[0]?.summary).toBe('新抽取的步骤');
    expect(current?.status).toBe('candidate');
  });
});
