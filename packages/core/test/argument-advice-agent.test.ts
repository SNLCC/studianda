import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentScopeStore, runAgentTool } from '@studianda/agent-core';
import type { AgentDeps } from '@studianda/agent-core';
import type { ArgumentRecord, ArgumentStepStatus } from '@studianda/shared';
import { Store } from '../src/store.js';
import { lookupArgumentAdvice } from '../src/argument-model/advice.js';

/** G6 端到端（不含模型）：真实 Store → advice 守卫 → agent-core structure.advice → agent-routes 同款依赖。 */

const root = mkdtempSync(join(tmpdir(), 'studianda-argument-advice-agent-'));
const store = new Store(root);
afterAll(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

function step(id: string, summary: string, status: ArgumentStepStatus = 'reviewed') {
  return {
    id,
    anchors: [{ blockId: 'b1', hash: 'h', page: 1, quote: `${summary}的合成原文引文。` }],
    summary,
    targets: [],
    facets: { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['其他'], targetKind: ['规范或评价主张'] },
    status
  };
}
function rec(documentId: string, title: string): ArgumentRecord {
  return { documentId, title, status: 'candidate', questions: [], propositions: [], materials: [], steps: [step('s01', '先界定核心问题'), step('s02', '再给出因果机制')] };
}

let routeId = '';
beforeAll(() => {
  for (const [docId, title] of [['doc-a', '合成甲'], ['doc-b', '合成乙'], ['doc-c', '合成丙']] as Array<[string, string]>) {
    store.saveArgumentRecord(rec(docId, title));
  }
  const c1 = store.createArgumentCluster({
    name: '问题界定',
    definition: '在开头澄清问题与概念',
    profile: { criticalQuestions: ['概念边界是否过窄？'] },
    members: ['doc-a', 'doc-b', 'doc-c'].map((documentId) => ({ documentId, stepId: 's01' }))
  });
  const c2 = store.createArgumentCluster({
    name: '因果解释',
    definition: '给出因果机制',
    profile: { criticalQuestions: ['是否存在遗漏变量？'] },
    members: ['doc-a', 'doc-b', 'doc-c'].map((documentId) => ({ documentId, stepId: 's02' }))
  });
  store.updateArgumentCluster(c1.id, { status: 'reviewed' });
  store.updateArgumentCluster(c2.id, { status: 'reviewed' });
  const route = store.createArgumentRoute({
    name: '界定—机制路线',
    definition: '先界定问题，再给出机制',
    targetType: '解释性主张',
    nodes: [
      { id: 'n1', clusterId: c1.id, label: '界定问题' },
      { id: 'n2', clusterId: c2.id, label: '给出机制' }
    ],
    edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ' }],
    materials: ['需自备的材料'],
    criticalQuestions: ['机制有证据吗？'],
    evidence: { documentIds: ['doc-a', 'doc-b', 'doc-c'], clusterIds: [c1.id, c2.id] }
  });
  store.updateArgumentRoute(route.id, { status: 'reviewed' });
  store.createArgumentRouteEvaluation(route.id, { kind: 'holdout', decision: 'passed', holdoutPapers: 2, summary: '留出两篇主干可复现' });
  store.createArgumentRouteEvaluation(route.id, { kind: 'adoption', decision: 'passed', summary: '库主采纳，范围限合成测试' });
  store.updateArgumentRoute(route.id, { quality: 'recommended' });
  routeId = route.id;
});

describe('G6 实际工具链（无模型）端到端', () => {
  it('整库会话经 agent-core structure.advice 返回真实 Store 的命中包（含示例/迁移提示），不匹配返回 fallback', async () => {
    const deps: AgentDeps = {
      store: store as unknown as AgentDeps['store'],
      version: 'test',
      search: () => [],
      projectDocumentIds: () => [],
      argumentAdvice: { lookup: (options) => lookupArgumentAdvice(store, options ?? {}) }
    };
    const scopes = new AgentScopeStore();
    const broad = scopes.request({ agentName: 'advice-e2e', caps: ['read'] });
    const matched = await runAgentTool(deps, broad, 'structure', 'advice', { routeId, targetType: '解释性主张' });
    expect(matched.ok).toBe(true);
    const data = (matched as { data: { matched: boolean; contractVersion: string; route: { name: string; clusters: Array<{ name: string; examples: Array<{ anchorQuote: string }> }> }; transferNotice: string } }).data;
    expect(data.matched).toBe(true);
    expect(data.contractVersion).toBe('argument-advice-v0');
    expect(data.route.name).toBe('界定—机制路线');
    expect(data.route.clusters[0]?.name).toBe('问题界定');
    expect(data.route.clusters[0]?.examples.length).toBeGreaterThan(0);
    expect(data.route.clusters[0]?.examples[0]?.anchorQuote).toContain('合成原文引文');
    expect(data.transferNotice).toContain('agent 推断');

    const none = await runAgentTool(deps, broad, 'structure', 'advice', { targetType: '不存在的目标类型' });
    expect(none.ok).toBe(true);
    expect((none as { data: unknown }).data).toMatchObject({ matched: false, fallback: 'generalArgumentation', reason: 'no_eligible_route' });
    expect(JSON.stringify(none)).toContain('不得编造');
  });

  it('文献范围会话不能取得跨文献论证建议（not_in_scope）', async () => {
    const deps: AgentDeps = {
      store: store as unknown as AgentDeps['store'],
      version: 'test',
      search: () => [],
      projectDocumentIds: () => [],
      argumentAdvice: { lookup: (options) => lookupArgumentAdvice(store, options ?? {}) }
    };
    const scopes = new AgentScopeStore();
    const scoped = scopes.request({ agentName: 'advice-scoped', documentIds: ['doc-a'], caps: ['read'] });
    const denied = await runAgentTool(deps, scoped, 'structure', 'advice', {});
    expect(denied.ok).toBe(false);
    expect(JSON.stringify(denied)).toContain('not_in_scope');
  });
});
