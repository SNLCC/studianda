import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArgumentRecord, ArgumentStepStatus } from '@studianda/shared';
import { Store } from '../src/store.js';
import {
  ARGUMENT_ADVICE_CONTRACT_VERSION,
  ARGUMENT_ADVICE_NO_MATCH_DISCLAIMER,
  buildArgumentAdviceRoutePacket,
  checkArgumentRouteAdviceEligibility,
  listArgumentAdviceRoutePackets,
  lookupArgumentAdvice
} from '../src/argument-model/advice.js';

/** G6 交付契约 v0：只读取用守卫、分层出处与无匹配 fallback（合成数据）。 */

const root = mkdtempSync(join(tmpdir(), 'studianda-argument-advice-'));
const store = new Store(root);
afterAll(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

function step(id: string, summary: string, status: ArgumentStepStatus = 'reviewed') {
  return {
    id,
    anchors: [{ blockId: 'b1', hash: 'h', page: 2, quote: `合成引文：${summary}，用于验证取用守卫。` }],
    summary,
    targets: [],
    facets: { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['其他'], targetKind: ['规范或评价主张'] },
    status
  };
}
function rec(documentId: string, title: string, steps: ArgumentRecord['steps']): ArgumentRecord {
  return { documentId, title, status: 'candidate', questions: [], propositions: [], materials: [], steps };
}

describe('G6 论证建议交付契约 v0', () => {
  for (const [docId, title] of [['doc-a', '合成甲'], ['doc-b', '合成乙'], ['doc-c', '合成丙']] as Array<[string, string]>) {
    store.saveArgumentRecord(
      rec(docId, title, [step('s01', '先界定核心问题'), step('s02', '再给出因果机制')])
    );
  }
  const c1 = store.createArgumentCluster({
    name: '概念界定与定位',
    definition: '在论证开头澄清概念或问题边界',
    profile: { criticalQuestions: ['概念边界是否过窄？', '是否偷换了提问？'] },
    members: [
      { documentId: 'doc-a', stepId: 's01' },
      { documentId: 'doc-b', stepId: 's01' },
      { documentId: 'doc-c', stepId: 's01' }
    ]
  });
  const c2 = store.createArgumentCluster({
    name: '因果机制解释',
    definition: '给出因果机制以解释现象',
    profile: { criticalQuestions: ['是否存在共同原因？'] },
    members: [
      { documentId: 'doc-a', stepId: 's02' },
      { documentId: 'doc-b', stepId: 's02' },
      { documentId: 'doc-c', stepId: 's02' }
    ]
  });
  store.updateArgumentCluster(c1.id, { status: 'reviewed' });
  store.updateArgumentCluster(c2.id, { status: 'reviewed' });
  const route = store.createArgumentRoute({
    name: '界定—解释路线',
    definition: '先澄清问题边界，再给出因果解释',
    questionType: '如何解释一个社会现象？',
    targetType: '解释性主张',
    scope: '合成测试范围',
    nodes: [
      { id: 'n1', clusterId: c1.id, label: '界定问题', role: '起点' },
      { id: 'n2', clusterId: c2.id, label: '给出机制', role: '中段' }
    ],
    edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ', label: '随后' }],
    materials: ['可核对的案例材料'],
    criticalQuestions: ['机制是否有经验支持？'],
    failureModes: ['只给机制没有证据'],
    conditions: ['适用于解释性主张'],
    evidence: { documentIds: ['doc-a', 'doc-b', 'doc-c'], clusterIds: [c1.id, c2.id] }
  });
  store.updateArgumentRoute(route.id, { status: 'reviewed' });

  it('取用守门：候选/仅记录不进；已发布但无验证也不进；通过留出+采纳后才返回路线包', () => {
    expect(ARGUMENT_ADVICE_CONTRACT_VERSION).toBe('argument-advice-v0');
    // 新候选路线（另建一条）不可取
    const candidate = store.createArgumentRoute({
      name: '候选路线',
      definition: '尚未发布',
      nodes: [
        { id: 'n1', clusterId: c1.id, label: 'A' },
        { id: 'n2', clusterId: c2.id, label: 'B' }
      ],
      edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ' }]
    });
    expect(checkArgumentRouteAdviceEligibility(store, candidate.id)).toMatchObject({ eligible: false });
    expect(buildArgumentAdviceRoutePacket(store, candidate.id)).toBeNull();

    // 已发布但仅记录：不进
    expect(checkArgumentRouteAdviceEligibility(store, route.id)).toMatchObject({ eligible: false });
    expect(checkArgumentRouteAdviceEligibility(store, route.id).reason).toContain('不是可推荐');
    expect(listArgumentAdviceRoutePackets(store)).toEqual([]);

    // 只登记 holdout 还不够；补 adoption 后才可推荐，进而才进取用面
    store.createArgumentRouteEvaluation(route.id, { kind: 'holdout', decision: 'passed', holdoutPapers: 2, summary: '留出两篇主干可复现' });
    expect(checkArgumentRouteAdviceEligibility(store, route.id)).toMatchObject({ eligible: false });
    store.createArgumentRouteEvaluation(route.id, { kind: 'adoption', decision: 'passed', summary: '库主采纳，范围限合成范围' });
    store.updateArgumentRoute(route.id, { quality: 'recommended' });
    expect(checkArgumentRouteAdviceEligibility(store, route.id)).toEqual({ eligible: true });

    const packets = listArgumentAdviceRoutePackets(store);
    expect(packets).toHaveLength(1);
    const packet = packets[0]!;
    expect(packet).toMatchObject({
      routeId: route.id,
      name: '界定—解释路线',
      targetType: '解释性主张',
      provenance: { source: 'argument_route_library', routeId: route.id, clusterIds: [c1.id, c2.id] }
    });
    expect(packet.clusters.map((cluster) => cluster.name)).toEqual(['概念界定与定位', '因果机制解释']);
    expect(packet.clusters[0]?.criticalQuestions).toEqual(['概念边界是否过窄？', '是否偷换了提问？']);
    expect(packet.clusters[0]?.examples).toHaveLength(3);
    expect(packet.clusters[0]?.examples[0]).toMatchObject({ documentId: 'doc-a', stepId: 's01', anchorPage: 2 });
    expect(packet.clusters[0]?.examples[0]?.anchorQuote).toContain('合成引文');
    expect(packet.evidenceDocumentCount).toBe(3);
    expect(packet.provenance.instanceDocumentIds.sort()).toEqual(['doc-a', 'doc-b', 'doc-c']);

    const matched = lookupArgumentAdvice(store, { targetType: '解释性主张' });
    expect(matched.matched).toBe(true);
    if (matched.matched) {
      expect(matched.route.routeId).toBe(route.id);
      expect(matched.transferNotice).toContain('agent 推断');
      expect(matched.transferNotice).toContain('不是已证成的结论');
    }
  });

  it('无匹配明确返回 fallback；成员步骤退回候选即传播为簇/路线失效并停止可取', () => {
    const unmatched = lookupArgumentAdvice(store, { targetType: '不存在的目标类型' });
    expect(unmatched).toMatchObject({
      matched: false,
      contractVersion: 'argument-advice-v0',
      fallback: 'generalArgumentation',
      reason: 'no_eligible_route',
      disclaimer: ARGUMENT_ADVICE_NO_MATCH_DISCLAIMER
    });
    if (!unmatched.matched) expect(unmatched.disclaimer).toContain('不得编造');

    // 把 doc-a 的 s01 退回候选：簇的成员依赖立即失效，路线虽仍是 reviewed/recommended 也不得再取用
    const docA = store.getArgumentRecord('doc-a')!;
    store.saveArgumentRecord({
      ...docA,
      steps: docA.steps.map((item) => (item.id === 's01' ? { ...item, status: 'candidate' as const } : item))
    });
    expect(store.getArgumentCluster(c1.id)?.stale).toBe(true);
    expect(store.getArgumentRoute(route.id)?.stale).toBe(true);
    expect(checkArgumentRouteAdviceEligibility(store, route.id)).toMatchObject({ eligible: false });
    expect(checkArgumentRouteAdviceEligibility(store, route.id).reason).toContain('失效');
    expect(buildArgumentAdviceRoutePacket(store, route.id)).toBeNull();
    expect(listArgumentAdviceRoutePackets(store)).toEqual([]);

    // 受控簇被语义编辑 → 回到候选；路线虽仍是 reviewed/recommended，取用守卫必须拦截
    store.updateArgumentCluster(c2.id, { definition: '修改后的定义（回候选）' });
    expect(checkArgumentRouteAdviceEligibility(store, route.id)).toMatchObject({ eligible: false });
    expect(checkArgumentRouteAdviceEligibility(store, route.id).reason).toContain('失效');
    expect(listArgumentAdviceRoutePackets(store)).toEqual([]);
    const after = lookupArgumentAdvice(store);
    expect(after.matched).toBe(false);
  });
});
