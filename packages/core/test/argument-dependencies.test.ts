import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArgumentClusterRecord, ArgumentRecord, ArgumentRouteRecord } from '@studianda/shared';
import { Store } from '../src/store.js';
import { BLOCKS_PARSER_VERSION } from '../src/blocks.js';
import {
  buildArgumentAdviceRoutePacket,
  checkArgumentRouteAdviceEligibility,
  listArgumentAdviceRoutePackets
} from '../src/argument-model/advice.js';

const root = mkdtempSync(join(tmpdir(), 'studianda-argument-dependencies-'));
const store = new Store(root);
afterAll(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

function step(id: string, status: 'candidate' | 'reviewed', summary: string) {
  return {
    id,
    anchors: [{ blockId: 'b1', hash: 'h', page: 1, quote: '这是一段用于测试依赖传播的合成引文，长度足够。' }],
    summary,
    targets: [],
    facets: {
      dialecticalFunction: ['给出理由或依据'],
      inferenceForm: ['因果推断'],
      materialKind: ['其他'],
      targetKind: ['规范或评价主张']
    },
    status
  };
}

function record(
  documentId: string,
  title: string,
  steps: ArgumentRecord['steps'],
  extra: Partial<ArgumentRecord> = {}
): ArgumentRecord {
  return { documentId, title, status: 'candidate', questions: [], propositions: [], materials: [], steps, ...extra };
}

function seedThreeDocs(prefix: string, extra: Partial<ArgumentRecord> = {}): void {
  for (const suffix of ['a', 'b', 'c']) {
    const documentId = `${prefix}-${suffix}`;
    store.saveArgumentRecord(
      record(
        documentId,
        `合成${suffix}`,
        [step('s01', 'reviewed', `理由一-${suffix}`), step('s02', 'reviewed', `理由二-${suffix}`)],
        extra
      )
    );
  }
}

function seedControlledRoute(prefix: string): {
  route: ArgumentRouteRecord;
  c1: ArgumentClusterRecord;
  c2: ArgumentClusterRecord;
  docIds: string[];
} {
  const docIds = [`${prefix}-a`, `${prefix}-b`, `${prefix}-c`];
  const c1 = store.createArgumentCluster({
    name: `${prefix}-簇一`,
    definition: '定义一',
    members: docIds.map((documentId) => ({ documentId, stepId: 's01' }))
  });
  const c2 = store.createArgumentCluster({
    name: `${prefix}-簇二`,
    definition: '定义二',
    members: docIds.map((documentId) => ({ documentId, stepId: 's02' }))
  });
  store.updateArgumentCluster(c1.id, { status: 'reviewed' });
  store.updateArgumentCluster(c2.id, { status: 'reviewed' });
  const route = store.createArgumentRoute({
    name: `${prefix}-路线`,
    definition: '先一后二',
    questionType: '如何论证？',
    targetType: '规范或评价主张',
    scope: '合成范围',
    nodes: [
      { id: 'n1', clusterId: c1.id, label: '节点一', role: '起点' },
      { id: 'n2', clusterId: c2.id, label: '节点二', role: '收束' }
    ],
    edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ', label: '随后' }],
    materials: ['TEST_MATERIAL_LABEL'],
    criticalQuestions: ['有反例吗？'],
    failureModes: ['只有断言'],
    conditions: ['合成条件'],
    evidence: { documentIds: docIds, clusterIds: [c1.id, c2.id] }
  });
  const published = store.updateArgumentRoute(route.id, { status: 'reviewed' });
  store.createArgumentRouteEvaluation(published.id, {
    kind: 'holdout',
    decision: 'passed',
    holdoutPapers: 2,
    summary: '合成留出验证'
  });
  store.createArgumentRouteEvaluation(published.id, {
    kind: 'adoption',
    decision: 'passed',
    summary: '合成库主采纳'
  });
  const recommended = store.updateArgumentRoute(published.id, { quality: 'recommended' });
  return { route: recommended, c1, c2, docIds };
}

describe('论证依赖失效传播（G8）', () => {
  it('成员步骤退回候选：受控簇与依赖路线立即 stale，阻止通过/推荐/验证通过与 agent 取用；恢复后清除', () => {
    seedThreeDocs('dep');
    const { route, c1, c2, docIds } = seedControlledRoute('dep');
    expect(store.getArgumentCluster(c1.id)?.stale).toBeUndefined();
    expect(store.getArgumentRoute(route.id)?.stale).toBeUndefined();
    expect(checkArgumentRouteAdviceEligibility(store, route.id)).toEqual({ eligible: true });
    expect(buildArgumentAdviceRoutePacket(store, route.id)).not.toBeNull();

    // 仅把第一篇的步骤退回候选 → 记录仍是 candidate；簇 c1 与路线必须级联失效
    const first = store.getArgumentRecord(docIds[0]!)!;
    store.saveArgumentRecord({
      ...first,
      steps: first.steps.map((item) => (item.id === 's01' ? { ...item, status: 'candidate' as const } : item))
    });

    const staleCluster = store.getArgumentCluster(c1.id)!;
    expect(staleCluster.status).toBe('reviewed');
    expect(staleCluster.stale).toBe(true);
    expect(staleCluster.staleReason).toContain('成员步骤已不再通过');
    expect(store.getArgumentCluster(c2.id)?.stale).toBeUndefined();
    const staleRoute = store.getArgumentRoute(route.id)!;
    expect(staleRoute.status).toBe('reviewed');
    expect(staleRoute.stale).toBe(true);
    expect(staleRoute.staleReason).toContain('依赖已失效');
    const summary = store.listArgumentRoutes().find((item) => item.id === route.id);
    expect(summary?.stale).toBe(true);
    expect(summary?.staleReason).toContain('失效');
    expect(store.listArgumentClusters().find((item) => item.id === c1.id)?.stale).toBe(true);
    expect(store.listReviewedArgumentSteps().some((item) => item.documentId === docIds[0] && item.stepId === 's01')).toBe(false);

    expect(checkArgumentRouteAdviceEligibility(store, route.id)).toMatchObject({ eligible: false });
    expect(checkArgumentRouteAdviceEligibility(store, route.id).reason).toContain('失效');
    expect(buildArgumentAdviceRoutePacket(store, route.id)).toBeNull();
    expect(listArgumentAdviceRoutePackets(store)).toEqual([]);
    expect(() => store.createArgumentRouteEvaluation(route.id, { kind: 'quality', decision: 'passed', summary: '不应登记' })).toThrow(
      '依赖已失效'
    );

    // 重新通过 c1 门槛：成员依赖未就绪必须拒绝（即使簇持久状态仍为 reviewed）
    expect(() => store.updateArgumentCluster(c1.id, { status: 'reviewed' })).toThrow('成员依赖未就绪');

    // 原始步骤重新通过 → 依赖恢复，无需伪造持久状态；路线可再次取用
    const editedRecord = store.getArgumentRecord(docIds[0]!)!;
    store.saveArgumentRecord({
      ...editedRecord,
      steps: editedRecord.steps.map((item) => (item.id === 's01' ? { ...item, status: 'reviewed' as const } : item))
    });
    expect(store.getArgumentCluster(c1.id)?.stale).toBeUndefined();
    expect(store.getArgumentRoute(route.id)?.stale).toBeUndefined();
    expect(store.getArgumentRoute(route.id)?.status).toBe('reviewed');
    expect(checkArgumentRouteAdviceEligibility(store, route.id)).toEqual({ eligible: true });
    expect(buildArgumentAdviceRoutePacket(store, route.id)).not.toBeNull();
  });

  it('原文签名/解析版本变化：成员来源失效传播到簇与路线；版本恢复一致时恢复', () => {
    const stamps: Record<string, string | null> = {
      'src-a': 'rev-1',
      'src-b': 'rev-1',
      'src-c': 'rev-1'
    };
    const originalStamp = store.getArgumentSourceStamp.bind(store);
    (store as unknown as { getArgumentSourceStamp: (id: string) => string | null }).getArgumentSourceStamp = (id) =>
      Object.prototype.hasOwnProperty.call(stamps, id) ? (stamps[id] ?? null) : originalStamp(id);
    try {
      seedThreeDocs('src', { revision: 'rev-1', parserVersion: BLOCKS_PARSER_VERSION });
      const { route, c1 } = seedControlledRoute('src');
      expect(store.getArgumentCluster(c1.id)?.stale).toBeUndefined();
      expect(store.getArgumentRoute(route.id)?.stale).toBeUndefined();

      stamps['src-b'] = 'rev-2';
      const staleCluster = store.getArgumentCluster(c1.id)!;
      expect(staleCluster.stale).toBe(true);
      expect(staleCluster.staleReason).toContain('revision 与当前不一致');
      expect(store.getArgumentRoute(route.id)?.stale).toBe(true);
      expect(checkArgumentRouteAdviceEligibility(store, route.id)).toMatchObject({ eligible: false });
      expect(store.listReviewedArgumentSteps().some((item) => item.documentId === 'src-b')).toBe(false);

      // 来源不可读同样算失效（不因读取失败而当有效）
      stamps['src-b'] = null;
      expect(store.getArgumentCluster(c1.id)?.staleReason).toContain('当前不可读');

      // 恢复原签名 → 依赖恢复
      stamps['src-b'] = 'rev-1';
      expect(store.getArgumentCluster(c1.id)?.stale).toBeUndefined();
      expect(store.getArgumentRoute(route.id)?.stale).toBeUndefined();
      expect(checkArgumentRouteAdviceEligibility(store, route.id)).toEqual({ eligible: true });
    } finally {
      (store as unknown as { getArgumentSourceStamp: (id: string) => string | null }).getArgumentSourceStamp = originalStamp;
    }
  });

  it('簇合并自动迁移路线引用并降为候选待审；拆分使引用源簇的路线 stale', () => {
    seedThreeDocs('merge');
    const { route, c1, c2, docIds } = seedControlledRoute('merge');
    const merged = store.mergeArgumentClusters(c1.id, c2.id);
    expect(merged.status).toBe('candidate');
    expect(store.getArgumentCluster(c1.id)?.status).toBe('merged');

    const migrated = store.getArgumentRoute(route.id)!;
    expect(migrated.status).toBe('candidate');
    expect(migrated.quality).toBe('recordOnly');
    expect(migrated.version).toBe(route.version + 1);
    expect(migrated.nodes.map((node) => node.clusterId)).toEqual([c2.id, c2.id]);
    expect(migrated.evidence.clusterIds).toEqual([c2.id]);
    expect(migrated.stale).toBeUndefined();
    const history = store.listArgumentRouteHistory(route.id);
    expect(history[0]?.action).toBe('migrate-cluster-merge');
    expect(history[0]?.payload.nodes[0]?.clusterId).toBe(c1.id);
    const log = store.getArgumentClusterLog(c2.id);
    expect(log[0]?.detail).toContain('已将 1 条路线的簇引用迁移到本簇');
    expect(store.getArgumentRouteEvaluationState(route.id).readiness.recommendable).toBe(false);

    // 新目标簇重新通过后，路线才能重新发布（旧验证记录仍保留但已不匹配当前内容）
    store.updateArgumentCluster(c2.id, { status: 'reviewed' });
    const republished = store.updateArgumentRoute(route.id, { status: 'reviewed' });
    expect(republished.status).toBe('reviewed');
    expect(republished.quality).toBe('recordOnly');
    expect(republished.stale).toBeUndefined();
    expect(() => store.updateArgumentRoute(route.id, { quality: 'recommended' })).toThrow('未达门槛');

    // 拆分场景（另一批合成簇）：源簇回到候选 → 引用它的已发布路线立即 stale
    seedThreeDocs('split');
    const second = seedControlledRoute('split');
    const split = store.splitArgumentCluster(second.c1.id, {
      name: '拆出的候选簇',
      definition: '只取一条',
      members: [{ documentId: second.docIds[0]!, stepId: 's01' }]
    });
    expect(split.status).toBe('candidate');
    expect(store.getArgumentCluster(second.c1.id)?.status).toBe('candidate');
    const affected = store.getArgumentRoute(second.route.id)!;
    expect(affected.status).toBe('reviewed');
    expect(affected.stale).toBe(true);
    expect(affected.staleReason).toContain('当前未受控');
    expect(checkArgumentRouteAdviceEligibility(store, second.route.id)).toMatchObject({ eligible: false });
    // 已失效路线不能通过“设为可推荐”绕过依赖守卫
    expect(() => store.updateArgumentRoute(second.route.id, { quality: 'recommended' })).toThrow();
  });
});

describe('论证任务 TTL 清理（G8）', () => {
  it('只清理超过保留期的 done/failed 任务，running 任务不被清理', () => {
    const done = {
      taskId: 'task-ttl-done',
      documentId: 'ttl-doc',
      status: 'done' as const,
      stage: 'done' as const,
      done: 1,
      total: 1
    };
    const running = {
      taskId: 'task-ttl-running',
      documentId: 'ttl-doc',
      status: 'running' as const,
      stage: 'infer' as const,
      done: 0,
      total: 1
    };
    store.saveArgumentTask(done);
    store.saveArgumentTask(running);
    const removed = store.pruneArgumentTasks({
      olderThanDays: 30,
      now: new Date(Date.now() + 31 * 24 * 60 * 60 * 1000)
    });
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(store.getArgumentTask('task-ttl-done')).toBeNull();
    expect(store.getArgumentTask('task-ttl-running')?.status).toBe('running');
    // 清理后仍可读写新任务
    store.saveArgumentTask({ ...done, taskId: 'task-ttl-new' });
    expect(store.getArgumentTask('task-ttl-new')?.status).toBe('done');
  });
});
