import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { API_PREFIX } from '@studianda/shared';
import type { ArgumentRecord, DocumentBlocks } from '@studianda/shared';
import { registerArgumentRoutes } from '../src/server/argument-routes.js';

/**
 * 论证 P1 路由（Fastify 注入，不触真实数据库/模型）：记录读写校验 + 抽取任务接口形状。
 * 相符的合成数据；真实实现见 store/argument.ts 与 argument-model/service.ts 的单测。
 */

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
    }
  ]
} as unknown as DocumentBlocks;

const validRecord: ArgumentRecord = {
  documentId: 'doc-demo',
  title: 'TEST_DOCUMENT_TITLE_001',
  status: 'candidate',
  questions: [],
  propositions: [],
  materials: [],
  steps: [
    {
      id: 's01',
      anchors: [{ blockId: 'b1', hash: 'hash-b1', page: 1, quote: 'TESTB1_ALPHA_0001' }],
      summary: '提出正面理由',
      targets: [],
      facets: { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['经验数据'], targetKind: ['规范或评价主张'] },
      status: 'candidate'
    }
  ]
};

async function buildApp() {
  let saved: ArgumentRecord | null = null;
  const routeRecord = {
    id: 'r-demo',
    name: '合成路线',
    definition: '用于路由测试的合成定义',
    questionType: '如何论证？',
    targetType: '规范或评价主张',
    scope: '合成测试',
    status: 'reviewed',
    quality: 'recommended',
    version: 3,
    nodes: [
      { id: 'n1', clusterId: 'c1', label: '起点', clusterName: '簇一', clusterStatus: 'reviewed' },
      { id: 'n2', clusterId: 'c2', label: '收束', clusterName: '簇二', clusterStatus: 'reviewed' }
    ],
    edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ', label: '随后' }],
    materials: ['TEST_MATERIAL_LABEL'],
    criticalQuestions: ['合成批评性问题？'],
    failureModes: [],
    conditions: [],
    evidence: { documentIds: ['doc-a', 'doc-b', 'doc-c'], clusterIds: ['c1', 'c2'] },
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z'
  };
  const store = {
    listArgumentRecords: () => [],
    getArgumentRecord: () => saved,
    saveArgumentRecord: (record: ArgumentRecord) => {
      saved = record;
      return record;
    },
    listArgumentRecordHistory: (documentId: string) =>
      documentId === 'doc-demo' && saved
        ? [
            {
              id: 5,
              documentId,
              status: 'reviewed',
              reason: '重新抽取替换旧记录',
              archived: '2026-12-18T00:00:00.000Z',
              payload: { ...saved, title: '历史标题', steps: saved.steps.map((step) => ({ ...step, status: 'reviewed' as const })) }
            }
          ]
        : [],
    restoreArgumentRecord: (documentId: string, historyId: number) => {
      if (documentId !== 'doc-demo' || historyId !== 5 || !saved) throw new Error('该文献的历史版本不存在');
      saved = { ...saved, title: '历史标题', status: 'candidate', steps: saved.steps.map((step) => ({ ...step, status: 'candidate' as const })) };
      return saved;
    },
    getDocument: (id: string) => (id === 'doc-demo' ? { id, name: 'TEST_DOCUMENT_TITLE_001' } : null),
    getDocumentBlocks: async () => blocks,
    getArgumentRoute: (id: string) => (id === 'r-demo' ? routeRecord : null),
    listArgumentRouteHistory: (routeId: string) =>
      routeId === 'r-demo'
        ? [{ id: 7, routeId, version: 2, action: 'update', archived: '2026-12-18T01:00:00.000Z', payload: { ...routeRecord, version: 2 } }]
        : [],
    restoreArgumentRouteVersion: (routeId: string, historyId: number) => {
      if (routeId !== 'r-demo' || historyId !== 7) throw new Error('该路线的历史版本不存在');
      return { ...routeRecord, version: 4, status: 'candidate', quality: 'recordOnly' };
    },
    getArgumentRouteEvaluationState: (routeId: string) => {
      if (routeId !== 'r-demo') throw new Error('论证路线不存在');
      return {
        items: [
          {
            id: 9,
            routeId,
            routeVersion: 3,
            contentKey: 'content-key-demo',
            kind: 'holdout',
            decision: 'passed',
            summary: '两篇留出文献可映射到路线主干',
            holdoutPapers: 2,
            evaluator: '测试复核',
            created: '2026-12-18T02:00:00.000Z'
          }
        ],
        readiness: { contentKey: 'content-key-demo', holdout: true, adoption: false, quality: false, recommendable: false }
      };
    },
    createArgumentRouteEvaluation: (routeId: string, input: { kind: string; decision: string; summary: string; holdoutPapers?: number; evaluator?: string }) => {
      if (routeId !== 'r-demo') throw new Error('论证路线不存在');
      if (!input.summary || !input.summary.trim()) throw new Error('请写明验证/采纳依据');
      if (input.kind === 'holdout' && input.decision === 'passed' && Number(input.holdoutPapers ?? 0) < 1) throw new Error('至少 1 篇留出文献');
      return {
        id: 10,
        routeId,
        routeVersion: 3,
        contentKey: 'content-key-demo',
        ...input,
        summary: input.summary.trim(),
        holdoutPapers: Number(input.holdoutPapers ?? 0),
        evaluator: input.evaluator ?? '本机库主',
        created: '2026-12-18T02:05:00.000Z'
      };
    }
  };
  const argument = {
    startExtract: (documentId: string) => {
      if (documentId !== 'doc-demo') throw new Error('文献不存在');
      return { taskId: 'task-demo' };
    },
    startClusterInduct: () => ({ taskId: 'task-clusters' }),
    startRouteInduct: () => ({ taskId: 'task-routes' }),
    getTask: (taskId: string) =>
      taskId === 'task-demo'
        ? { taskId, documentId: 'doc-demo', status: 'running' as const, stage: 'infer' as const, done: 0, total: 1 }
        : null
  };
  const app = Fastify();
  registerArgumentRoutes(app, { store: store as never, argument });
  await app.ready();
  return { app, snapshot: () => saved };
}

describe('论证 P1 路由', () => {
  const apps: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    while (apps.length > 0) await apps.pop()!.close();
  });

  it('PUT 校验锚点后保存；改写引文被 400 拒绝且不落库', async () => {
    const { app, snapshot } = await buildApp();
    apps.push(app as never);
    const ok = await app.inject({ method: 'PUT', url: `${API_PREFIX}/argument/records/doc-demo`, payload: validRecord });
    expect(ok.statusCode).toBe(200);
    expect(snapshot()?.steps[0]?.status).toBe('candidate');

    const broken = structuredClone(validRecord);
    broken.steps[0]!.anchors[0]!.quote = '这是被改写过的引文，不在原文里。';
    const rejected = await app.inject({ method: 'PUT', url: `${API_PREFIX}/argument/records/doc-demo`, payload: broken });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.body).toContain('锚点或引用校验未通过');
  });

  it('抽取与任务查询路由：不存在文献/任务返回 404，存在时按形状返回', async () => {
    const { app } = await buildApp();
    apps.push(app as never);
    const started = await app.inject({ method: 'POST', url: `${API_PREFIX}/argument/records/doc-missing/extract`, payload: {} });
    expect(started.statusCode).toBe(400);
    const task = await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/tasks/task-demo` });
    expect(task.statusCode).toBe(200);
    expect(task.json()).toMatchObject({ taskId: 'task-demo', status: 'running', stage: 'infer' });
    const missing = await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/tasks/nope` });
    expect(missing.statusCode).toBe(404);
    const list = await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/records` });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual([]);
  });

  it('原文 revision 变化：GET 详情标 stale 并带原因；PUT 拒绝对失效记录的修改', async () => {
    const { app } = await buildApp();
    apps.push(app as never);
    const oldRevision = { ...validRecord, revision: 'rev-old', parserVersion: 'blocks/test' };
    const put = await app.inject({ method: 'PUT', url: `${API_PREFIX}/argument/records/doc-demo`, payload: oldRevision });
    expect(put.statusCode).toBe(200);

    const detail = await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/records/doc-demo` });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ stale: true });
    expect(detail.body).toContain('revision');

    const blocked = await app.inject({
      method: 'PUT',
      url: `${API_PREFIX}/argument/records/doc-demo`,
      payload: { ...oldRevision, steps: oldRevision.steps.map((step) => ({ ...step, status: 'reviewed' })) }
    });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.body).toContain('已失效');
  });

  it('路线历史/恢复路由：历史只读返回、恢复为候选且非法 historyId 拒绝；不提供导出路由', async () => {
    const { app } = await buildApp();
    apps.push(app as never);
    const history = await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/routes/r-demo/history` });
    expect(history.statusCode).toBe(200);
    expect(history.json()[0]).toMatchObject({ id: 7, routeId: 'r-demo', version: 2 });
    expect((await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/routes/missing/history` })).statusCode).toBe(404);

    // 论证成果（含路线）为 AI 生成内容，只在应用内阅读，不提供任何导出接口。
    const exported = await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/routes/r-demo/export` });
    expect(exported.statusCode).toBe(404);

    const restored = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/argument/routes/r-demo/restore`,
      payload: { historyId: 7 }
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ version: 4, status: 'candidate', quality: 'recordOnly' });
    const invalid = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/argument/routes/r-demo/restore`,
      payload: { historyId: 'abc' }
    });
    expect(invalid.statusCode).toBe(400);
    const missingHistory = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/argument/routes/r-demo/restore`,
      payload: { historyId: 999 }
    });
    expect(missingHistory.statusCode).toBe(400);
  });

  it('路线验证/采纳路由：GET 就绪状态；POST 校验必填依据并按输入返回记录，缺路线/空 summary 返回 400', async () => {
    const { app } = await buildApp();
    apps.push(app as never);
    const state = await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/routes/r-demo/evaluations` });
    expect(state.statusCode).toBe(200);
    expect(state.json().readiness).toMatchObject({ holdout: true, adoption: false, recommendable: false });
    expect(state.json().items).toHaveLength(1);

    const created = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/argument/routes/r-demo/evaluations`,
      payload: { kind: 'adoption', decision: 'passed', summary: '库主确认采纳，范围限本机语料', evaluator: '测试复核' }
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ id: 10, routeId: 'r-demo', kind: 'adoption', decision: 'passed', evaluator: '测试复核' });

    const empty = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/argument/routes/r-demo/evaluations`,
      payload: { kind: 'holdout', decision: 'passed', summary: '   ', holdoutPapers: 2 }
    });
    expect(empty.statusCode).toBe(400);
    const noPapers = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/argument/routes/r-demo/evaluations`,
      payload: { kind: 'holdout', decision: 'passed', summary: '通过但没有留出篇数', holdoutPapers: 0 }
    });
    expect(noPapers.statusCode).toBe(400);
    const missing = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/argument/routes/missing/evaluations`,
      payload: { kind: 'adoption', decision: 'passed', summary: '不存在路线' }
    });
    expect(missing.statusCode).toBe(400);
    const missingState = await app.inject({ method: 'GET', url: `${API_PREFIX}/argument/routes/missing/evaluations` });
    expect(missingState.statusCode).toBe(404);
  });

  it('记录历史恢复路由：先按当前原文校验历史快照，再恢复为候选；不存在版本/文献返回 404、非法 id 400', async () => {
    const { app, snapshot } = await buildApp();
    apps.push(app as never);
    const put = await app.inject({ method: 'PUT', url: `${API_PREFIX}/argument/records/doc-demo`, payload: validRecord });
    expect(put.statusCode).toBe(200);
    const restored = await app.inject({ method: 'POST', url: `${API_PREFIX}/argument/records/doc-demo/history/5/restore` });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ title: '历史标题', status: 'candidate' });
    expect(restored.json().steps[0].status).toBe('candidate');
    expect(snapshot()?.title).toBe('历史标题');

    const badId = await app.inject({ method: 'POST', url: `${API_PREFIX}/argument/records/doc-demo/history/abc/restore` });
    expect(badId.statusCode).toBe(400);
    const missingVersion = await app.inject({ method: 'POST', url: `${API_PREFIX}/argument/records/doc-demo/history/999/restore` });
    expect(missingVersion.statusCode).toBe(404);
    const missingDoc = await app.inject({ method: 'POST', url: `${API_PREFIX}/argument/records/doc-missing/history/5/restore` });
    expect(missingDoc.statusCode).toBe(404);
  });
});
