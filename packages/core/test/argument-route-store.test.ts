import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArgumentRecord, ArgumentRouteRecord } from '@studianda/shared';
import { Store } from '../src/store.js';
import { createArgumentService } from '../src/argument-model/service.js';

/** 论证 P3 路线层：存储状态机、受控簇门槛与质量等级、候选路线归纳过滤（合成数据）。 */

const root = mkdtempSync(join(tmpdir(), 'studianda-argument-routes-'));
const store = new Store(root);
afterAll(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

function step(id: string, status: 'reviewed' | 'candidate', summary: string) {
  return {
    id,
    anchors: [{ blockId: 'b1', hash: 'h', page: 1, quote: '这是一段用于测试的合成引文，长度足够。' }],
    summary,
    targets: [],
    facets: { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['其他'], targetKind: ['规范或评价主张'] },
    status
  };
}
function record(documentId: string, title: string, steps: ArgumentRecord['steps']): ArgumentRecord {
  return { documentId, title, status: 'candidate', questions: [], propositions: [], materials: [], steps };
}

describe('论证路线存储（schema 57）', () => {
  it('受控簇门槛、通过发布、质量等级切换与语义编辑回到候选', () => {
    store.saveArgumentRecord(
      record('doc-a', '合成甲', [step('s01', 'reviewed', '甲一'), step('s02', 'reviewed', '甲二')])
    );
    store.saveArgumentRecord(
      record('doc-b', '合成乙', [step('s01', 'reviewed', '乙一'), step('s02', 'reviewed', '乙二')])
    );
    store.saveArgumentRecord(record('doc-c', '合成丙', [step('s01', 'reviewed', '丙一'), step('s02', 'reviewed', '丙二')]));
    const c1 = store.createArgumentCluster({
      name: '簇一',
      definition: '定义一',
      members: [
        { documentId: 'doc-a', stepId: 's01' },
        { documentId: 'doc-b', stepId: 's01' },
        { documentId: 'doc-c', stepId: 's01' }
      ]
    });
    const c2 = store.createArgumentCluster({
      name: '簇二',
      definition: '定义二',
      members: [
        { documentId: 'doc-a', stepId: 's02' },
        { documentId: 'doc-b', stepId: 's02' },
        { documentId: 'doc-c', stepId: 's02' }
      ]
    });
    const nodes = [
      { id: 'n1', clusterId: c1.id, label: '先做簇一', role: '起点' },
      { id: 'n2', clusterId: c2.id, label: '再做簇二', role: '收束' }
    ];
    const edges = [{ from: 'n1', to: 'n2', label: '随后', groupType: 'SEQ' }];
    const route = store.createArgumentRoute({
      name: '合成路线',
      definition: '合成定义',
      questionType: '如何论证一个合成主张？',
      targetType: '规范或评价主张',
      nodes,
      edges,
      materials: ['材料甲'],
      criticalQuestions: ['问题甲？'],
      failureModes: ['失效甲'],
      conditions: ['条件甲'],
      evidence: { documentIds: ['doc-a', 'doc-b', 'doc-c'], clusterIds: [c1.id, c2.id] }
    });
    expect(route.status).toBe('candidate');
    expect(route.quality).toBe('recordOnly');
    expect(route.version).toBe(1);
    expect(route.nodes[0]?.clusterName).toBe('簇一');
    expect(route.nodes[0]?.clusterStatus).toBe('candidate');

    // 簇尚未受控：不能发布路线
    expect(() => store.updateArgumentRoute(route.id, { status: 'reviewed' })).toThrow('受控');

    store.updateArgumentCluster(c1.id, { status: 'reviewed' });
    store.updateArgumentCluster(c2.id, { status: 'reviewed' });
    const published = store.updateArgumentRoute(route.id, { status: 'reviewed' });
    expect(published.status).toBe('reviewed');
    expect(published.quality).toBe('recordOnly');
    expect(published.version).toBe(2);

    // 可推荐新门槛：结构门槛之外，当前路线内容必须有 passed 的留出验证 + 库主采纳；结构达标但无验证时不可推荐。
    expect(store.getArgumentRouteEvaluationState(route.id).readiness.recommendable).toBe(false);
    expect(() => store.updateArgumentRoute(route.id, { quality: 'recommended' })).toThrow('当前路线内容缺少');
    expect(() =>
      store.createArgumentRouteEvaluation(route.id, { kind: 'holdout', decision: 'passed', summary: '未给篇数', holdoutPapers: 0 })
    ).toThrow('至少 1 篇');
    expect(() => store.createArgumentRouteEvaluation(route.id, { kind: 'quality', decision: 'passed', summary: '   ' })).toThrow('依据');
    const failedHoldout = store.createArgumentRouteEvaluation(route.id, {
      kind: 'holdout', decision: 'failed', summary: '留出两篇无法覆盖路线后段', holdoutPapers: 2
    });
    expect(failedHoldout.decision).toBe('failed');
    expect(store.getArgumentRouteEvaluationState(route.id).readiness.holdout).toBe(false);
    store.createArgumentRouteEvaluation(route.id, {
      kind: 'holdout', decision: 'passed', summary: '两篇留出文献的主干环节均可映射到路线节点', holdoutPapers: 2, evaluator: '测试复核'
    });
    expect(store.getArgumentRouteEvaluationState(route.id).readiness).toMatchObject({ holdout: true, adoption: false, recommendable: false });
    store.createArgumentRouteEvaluation(route.id, {
      kind: 'adoption', decision: 'passed', summary: '库主确认纳入本机路线库，范围限中文伦理学论文'
    });
    expect(store.getArgumentRouteEvaluationState(route.id).readiness).toMatchObject({ holdout: true, adoption: true, recommendable: true });

    const recommended = store.updateArgumentRoute(route.id, { quality: 'recommended' });
    expect(recommended.quality).toBe('recommended');
    expect(recommended.status).toBe('reviewed');
    expect(recommended.version).toBe(3);

    // 已发布路线语义编辑：回到候选、重置为仅记录、版本 +1
    const edited = store.updateArgumentRoute(route.id, { definition: '修订定义', materials: ['材料甲', '材料乙'] });
    expect(edited.status).toBe('candidate');
    expect(edited.quality).toBe('recordOnly');
    expect(edited.version).toBe(4);
    // 语义修改改变内容指纹：旧验证记录仍保留，但不再计入可推荐就绪。
    expect(store.getArgumentRouteEvaluationState(route.id).items.length).toBeGreaterThanOrEqual(3);
    expect(store.getArgumentRouteEvaluationState(route.id).readiness.recommendable).toBe(false);
    expect(() => store.updateArgumentRoute(route.id, { quality: 'recommended' })).toThrow('已通过发布');

    // 重新发布后废弃
    const republished = store.updateArgumentRoute(route.id, { status: 'reviewed' });
    expect(() => store.updateArgumentRoute(route.id, { quality: 'recommended' })).toThrow('当前路线内容缺少');
    const deprecated = store.updateArgumentRoute(route.id, { status: 'deprecated' });
    expect(republished.status).toBe('reviewed');
    expect(deprecated.status).toBe('deprecated');

    // 历史归档：每次更新前保存旧版本（v1→v6 共 5 条旧版本）；恢复旧版本作为新候选版本，历史只增。
    const history = store.listArgumentRouteHistory(route.id);
    expect(history).toHaveLength(5);
    expect(history[history.length - 1]?.version).toBe(1);
    const recEntry = history.find((entry) => entry.version === 3);
    expect(recEntry?.payload.quality).toBe('recommended');
    const restored = store.restoreArgumentRouteVersion(route.id, recEntry!.id);
    expect(restored.version).toBe(7);
    expect(restored.status).toBe('candidate');
    expect(restored.quality).toBe('recordOnly');
    expect(restored.definition).toBe('合成定义');
    const historyAfterRestore = store.listArgumentRouteHistory(route.id);
    expect(historyAfterRestore).toHaveLength(6);
    expect(historyAfterRestore[0]?.version).toBe(6);
    expect(historyAfterRestore[0]?.payload.status).toBe('deprecated');

    // 图结构：有环路线拒绝；非法边组语义（XOR）丢弃；缺省组语义默认 SEQ。
    expect(() =>
      store.createArgumentRoute({
        name: '环形路线',
        definition: 'x',
        nodes: [
          { id: 'n1', clusterId: c1.id, label: 'A' },
          { id: 'n2', clusterId: c2.id, label: 'B' }
        ],
        edges: [
          { from: 'n1', to: 'n2', groupType: 'SEQ' },
          { from: 'n2', to: 'n1', groupType: 'OR' }
        ]
      })
    ).toThrow('存在环');
    const grouped = store.createArgumentRoute({
      name: '组语义校验',
      definition: 'x',
      nodes: [
        { id: 'n1', clusterId: c1.id, label: 'A' },
        { id: 'n2', clusterId: c2.id, label: 'B' }
      ],
      edges: [
        { from: 'n1', to: 'n2', groupType: 'xor' },
        { from: 'n1', to: 'n2' }
      ]
    });
    expect(grouped.edges).toHaveLength(1);
    expect(grouped.edges[0]?.groupType).toBe('SEQ');
    expect(restored.name).toBe('合成路线');
    expect(restored.nodes).toHaveLength(2);
    expect(restored.edges).toHaveLength(1);
    expect(restored.edges[0]).toMatchObject({ from: 'n1', to: 'n2' });

    // 节点引用不存在的簇被拒绝；边引用不存在节点被过滤；通过发布要求至少 2 节点 + 1 边
    expect(() =>
      store.createArgumentRoute({ name: '坏路线', nodes: [{ id: 'n1', clusterId: 'missing', label: '坏' }] })
    ).toThrow('不存在的类型簇');
    const bad = store.createArgumentRoute({
      name: '单节点',
      definition: 'x',
      nodes: [{ id: 'n1', clusterId: c1.id, label: '唯一' }, { id: 'n2', label: '说明节点无簇' }],
      edges: [{ from: 'n1', to: 'nope' }]
    });
    expect(bad.edges).toHaveLength(0);
    expect(() => store.updateArgumentRoute(bad.id, { status: 'reviewed' })).toThrow();
  });
});

describe('候选路线归纳服务', () => {
  it('只接受节点均引用受控簇、至少 2 节点 1 边的候选；不合格路线丢弃', async () => {
    const cluster = {
      id: 'c1',
      name: '簇一',
      definition: '定义一',
      inclusion: '',
      exclusion: '',
      profile: {},
      scope: '',
      status: 'reviewed' as const,
      version: 1,
      aliases: [],
      members: [{ documentId: 'doc-a', stepId: 's01', paperTitle: '甲', stepSummary: '甲一' }],
      updatedAt: ''
    };
    const created: Array<{ name: string; nodes: unknown[]; edges: unknown[]; evidence: { documentIds: string[]; clusterIds: string[] } }> = [];
    const fake = {
      listArgumentClusters: () => [{ id: 'c1', status: 'reviewed' }],
      getArgumentCluster: () => cluster,
      createArgumentRoute: (input: { name: string; nodes: unknown[]; edges: unknown[]; evidence: { documentIds: string[]; clusterIds: string[] } }) => {
        created.push(input);
        return { id: `r-${created.length}`, ...input, status: 'candidate', version: 1 } as unknown as ArgumentRouteRecord;
      }
    };
    // 需要 2 个受控簇才能发起：用一个“两个受控簇”的假 store，但成员只有 c1
    const c2 = { ...cluster, id: 'c2', name: '簇二', definition: '定义二', members: [{ documentId: 'doc-b', stepId: 's02', paperTitle: '乙', stepSummary: '乙二' }] };
    const fakeStore = {
      ...fake,
      listArgumentClusters: () => [{ id: 'c1', status: 'reviewed' }, { id: 'c2', status: 'reviewed' }],
      getArgumentCluster: (id: string) => (id === 'c1' ? cluster : id === 'c2' ? c2 : null),
      createArgumentRoute: fake.createArgumentRoute
    };
    const service = createArgumentService({
      store: fakeStore as never,
      infer: async () =>
        JSON.stringify({
          routes: [
            {
              name: '合规路线',
              definition: '两节点一边',
              questionType: '问题',
              nodes: [
                { id: 'n1', clusterId: 'c1', label: '第一步' },
                { id: 'n2', clusterId: 'c2', label: '第二步' }
              ],
              edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ', label: '随后' }],
              materials: ['材料'],
              criticalQuestions: ['问题？'],
              failureModes: ['失效'],
              conditions: ['条件']
            },
            { name: '单节点路线', definition: '不足', nodes: [{ id: 'n1', clusterId: 'c1', label: '唯一' }], edges: [] },
            { name: '无受控簇路线', definition: '引用别的簇', nodes: [{ id: 'n1', clusterId: 'c-other', label: 'a' }, { id: 'n2', clusterId: 'c2', label: 'b' }], edges: [{ from: 'n1', to: 'n2' }] },
            {
              name: '有环路线',
              definition: 'n1→n2→n1',
              nodes: [{ id: 'n1', clusterId: 'c1', label: 'a' }, { id: 'n2', clusterId: 'c2', label: 'b' }],
              edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ' }, { from: 'n2', to: 'n1', groupType: 'OR' }]
            },
            {
              name: '非法组语义路线',
              definition: 'XOR 不允许',
              nodes: [{ id: 'n1', clusterId: 'c1', label: 'a' }, { id: 'n2', clusterId: 'c2', label: 'b' }],
              edges: [{ from: 'n1', to: 'n2', groupType: 'XOR' }]
            }
          ]
        })
    });
    const { taskId } = service.startRouteInduct();
    let task = service.getTask(taskId);
    for (let i = 0; i < 60 && task && task.status === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      task = service.getTask(taskId);
    }
    expect(task?.status).toBe('done');
    expect(task?.createdRouteIds).toEqual(['r-1']);
    expect(created).toHaveLength(1);
    expect(created[0]?.name).toBe('合规路线');
    expect(created[0]?.evidence.clusterIds.sort()).toEqual(['c1', 'c2']);
    expect(created[0]?.evidence.documentIds.sort()).toEqual(['doc-a', 'doc-b']);
  });
});
