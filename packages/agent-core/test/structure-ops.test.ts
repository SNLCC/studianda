import { describe, expect, it } from 'vitest';
import type { ArgumentAdviceLookup } from '@studianda/shared';
import { AgentScopeStore } from '../src/scope.js';
import { listCapabilities, runAgentTool } from '../src/registry.js';
import type { AgentDeps, AgentStore } from '../src/types.js';

/**
 * 结构库取用面（structure / library.blocks / library.references）的 op 行为。
 *
 * 这里不碰文件与 SQLite：store 是手搓的桩，测的是「op 分发 + scope 过滤 + 缺线时的错误」。
 * 真正的解析/索引/检索由 core 的 structure.test.ts 覆盖。
 */

const reports = [
  { slug: 'r1', documentId: 'd1', title: 'Allowed' } as never,
  { slug: 'r2', documentId: 'd2', title: 'Outside' } as never
];

const blocks = {
  documentId: 'd1',
  revision: 'rev-a',
  parserVersion: 'blocks/2',
  sections: [
    { id: 's0', index: 0, title: 'Intro', level: 1, kind: 'body', origin: 'heading', pageStart: 1, pageEnd: 2 },
    { id: 's1', index: 1, title: 'Later', level: 1, kind: 'body', origin: 'heading', pageStart: 9, pageEnd: 9 }
  ],
  blocks: [
    { id: 'b1', page: 1, kind: 'paragraph', section: 0, sectionId: 's0', text: 'page one text', bbox: [0, 0, 1, 1], lines: 1, lineStart: 1, lineEnd: 1, charStart: 0, charEnd: 13, hash: 'h1', precision: 'rect' },
    { id: 'b2', page: 9, kind: 'paragraph', section: 1, sectionId: 's1', text: 'page nine text', bbox: [0, 0, 1, 1], lines: 1, lineStart: 2, lineEnd: 2, charStart: 14, charEnd: 27, hash: 'h2', precision: 'rect' }
  ],
  stats: { pages: 9, blocks: 2, lines: 2, sections: 2, pagesWithoutText: 0 }
};

const references = {
  documentId: 'd1',
  version: 'v1',
  entries: [
    { id: 'r1', kind: 'end', source: 'recognized', label: '1', raw: 'A', authors: '', year: '', title: '', venue: '', page: 1, pageEnd: 1, blockId: 'b1', bbox: [0, 0, 1, 1], sectionTitle: '参考文献' },
    { id: 'r9', kind: 'end', source: 'recognized', label: '9', raw: 'B', authors: '', year: '', title: '', venue: '', page: 9, pageEnd: 9, blockId: 'b2', bbox: [0, 0, 1, 1], sectionTitle: '参考文献' }
  ],
  citations: { '1': [{ page: 1, text: '[1]', label: '1', entryIds: ['r1'], blockId: 'b1', bbox: [0, 0, 1, 1] }], '9': [] },
  stats: { pages: 9, endEntries: 2, footnoteEntries: 0, manualEntries: 0, editedEntries: 0, citations: 1, resolvedCitations: 1 }
};

const store = {
  listDocuments: () => [{ id: 'd1' }, { id: 'd2' }],
  getDocument: (id: string) => ({ id, name: id, pages: 9 }),
  getPageText: () => '',
  getStructure: async () => [],
  listAnnotations: () => [],
  listNotes: () => [],
  getNote: () => null,
  listAllNotes: () => [],
  listChatSessions: () => [],
  listCorpusSessions: () => [],
  listCorpusSessionDocumentIds: () => [],
  listMessages: () => [],
  listReadingTasks: () => [],
  createNote: () => ({}) as never,
  updateNote: () => ({}) as never,
  deleteNote: () => undefined,
  restoreNote: () => undefined,
  setNoteTags: () => ({ ok: true, tags: [] }),
  moveNoteToFolder: () => ({}),
  createAnnotation: () => ({}) as never,
  updateAnnotation: () => null,
  deleteAnnotation: () => undefined,
  restoreAnnotation: () => undefined,
  updateDocument: () => null,
  moveDocument: () => ({}) as never,
  setDocumentTags: () => [],
  deleteDocument: () => undefined,
  restoreDocument: () => undefined,
  withTransaction: <T>(fn: () => T): T => fn(),
  recordAgentOperation: () => ({ id: 'op1' }),
  getAgentOperation: () => null,
  markAgentOperationApplied: () => undefined,
  markAgentOperationUndone: () => undefined,
  listStructureReports: () => reports,
  getStructureReport: (slug: string) =>
    slug === 'r1'
      ? ({ slug: 'r1', documentId: 'd1', title: 'Allowed', content: 'body' } as never)
      : slug === 'r2'
        ? ({ slug: 'r2', documentId: 'd2', title: 'Outside', content: 'body' } as never)
        : null,
  structureOverview: () => ({ reports: 2, byStatus: { ok: 1, needs_review: 1, stale: 0 }, models: 0, anchors: 0, tags: 0, types: 0, pending: 0 }),
  listStructureModels: (typeName?: string) => [{ id: 'm1', typeName: typeName ?? '实验型', kind: 'type', version: 2, sampleSize: 5, generatedOn: '', path: '' }],
  searchStructure: (query: string) => ({
    query,
    tokens: [query],
    hits: [
      { kind: 'report', id: 'r1', title: 'Allowed', score: 3, hits: [{ line: 3, text: query }] },
      { kind: 'report', id: 'r2', title: 'Outside', score: 2, hits: [{ line: 4, text: query }] },
      { kind: 'model', id: 'm1', title: 'Model', score: 1, hits: [] }
    ]
  }),
  getDocumentBlocks: async () => blocks as never,
  getDocumentReferences: async () => references as never
} as unknown as AgentStore;

const adviceCalls: Array<{ routeId?: string; targetType?: string }> = [];
const advicePacket = (options: { routeId?: string; targetType?: string }) => ({
  matched: true as const,
  contractVersion: 'argument-advice-v0' as const,
  transferNotice: '库内路线是归纳性建议，迁移到用户话题属于 agent 推断，不是已证成结论。',
  route: {
    routeId: options.routeId ?? 'r-advice',
    version: 2,
    name: '界定—解释路线',
    definition: '先界定问题，再给出机制',
    questionType: '如何解释一个现象？',
    targetType: options.targetType ?? '解释性主张',
    scope: '测试范围',
    nodes: [{ id: 'n1', label: '界定问题', clusterId: 'c1', clusterName: '问题界定' }],
    edges: [],
    materials: ['需自备的经验材料'],
    criticalQuestions: ['路线级批评问题？'],
    failureModes: ['只给口号'],
    conditions: ['适用于解释性主张'],
    clusters: [
      {
        clusterId: 'c1',
        name: '问题界定',
        definition: '澄清问题边界',
        criticalQuestions: ['概念边界是否过窄？'],
        examples: [{ documentId: 'd1', stepId: 's1', stepSummary: '澄清问题', anchorQuote: '这是一条合成示例原文引文。' }]
      }
    ],
    evidenceDocumentCount: 3,
    provenance: {
      source: 'argument_route_library' as const,
      routeId: options.routeId ?? 'r-advice',
      routeVersion: 2,
      clusterIds: ['c1'],
      instanceDocumentIds: ['d1']
    }
  }
});
const noMatchAdvice: ArgumentAdviceLookup = {
  matched: false,
  contractVersion: 'argument-advice-v0',
  fallback: 'generalArgumentation',
  reason: 'no_eligible_route',
  disclaimer: '本机论证库中没有合格路线；必须明说没有库内匹配，不得编造路线、出处或材料。'
};

const deps: AgentDeps = {
  store,
  version: 'test',
  search: () => [],
  projectDocumentIds: () => [],
  argumentAdvice: {
    lookup: (options = {}) => {
      adviceCalls.push(options);
      if (options.routeId === 'missing') return noMatchAdvice;
      return advicePacket(options);
    }
  },
  structure: {
    extract: (documentId: string) => ({ taskId: 'task-' + documentId }),
    status: (taskId: string) =>
      taskId === 'task-d1'
        ? { taskId, status: 'done' as const, stage: 'done', done: 1, total: 1, slug: 's1' }
        : null
  }
};

const scopes = new AgentScopeStore();
const scopeFor = (caps: Array<'read' | 'write' | 'organize'> = ['read']) =>
  scopes.request({ agentName: 'test-' + Math.random(), documentIds: ['d1'], caps });

describe('structure ops', () => {
  it('serves the guide without needing a store', async () => {
    const result = await runAgentTool(deps, scopeFor(), 'structure', 'guide', {});
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).toContain('回溯不到就说没有');
    expect(JSON.stringify(result)).toContain('structure.advice');
  });

  it('serves argument advice only on whole-library scope, forwards filters and returns explicit fallback', async () => {
    const denied = await runAgentTool(deps, scopeFor(), 'structure', 'advice', { targetType: '解释性主张' });
    expect(denied.ok).toBe(false);
    expect(JSON.stringify(denied)).toContain('not_in_scope');
    expect(adviceCalls).toHaveLength(0);

    const broad = scopes.request({ agentName: 'advice-broad', caps: ['read'] });
    adviceCalls.length = 0;
    const matched = await runAgentTool(deps, broad, 'structure', 'advice', { routeId: 'r-advice', targetType: '解释性主张' });
    expect(matched.ok).toBe(true);
    expect(adviceCalls[0]).toEqual({ routeId: 'r-advice', targetType: '解释性主张' });
    expect((matched as { data?: unknown }).data).toMatchObject({ matched: true, contractVersion: 'argument-advice-v0' });
    expect(JSON.stringify(matched)).toContain('agent 推断');
    expect(JSON.stringify(matched)).toContain('这是一条合成示例原文引文');
    expect(JSON.stringify(matched)).toContain('需自备的经验材料');

    const none = await runAgentTool(deps, broad, 'structure', 'advice', { routeId: 'missing' });
    expect(none.ok).toBe(true);
    expect((none as { data?: unknown }).data).toMatchObject({ matched: false, fallback: 'generalArgumentation', reason: 'no_eligible_route' });
    expect(JSON.stringify(none)).toContain('不得编造');

    const unwired = await runAgentTool({ ...deps, argumentAdvice: undefined }, broad, 'structure', 'advice', {});
    expect(unwired.ok).toBe(false);
    expect(JSON.stringify(unwired)).toContain('core_error');
  });

  it('serves the library overview', async () => {
    const result = await runAgentTool(deps, scopeFor(), 'structure', 'library', {});
    expect(result).toEqual({ ok: true, data: expect.objectContaining({ reports: 2 }) });
  });

  it('filters search hits down to the documents in scope', async () => {
    const result = await runAgentTool(deps, scopeFor(), 'structure', 'search', { query: '编码' });
    expect(result.ok).toBe(true);
    const data = (result as { data: { hits: Array<{ id: string; kind: string }> } }).data;
    // r2 属于 d2，不在本次授权的 d1 范围内；model 是跨篇聚合，保留。
    expect(data.hits.map((hit) => hit.id)).toEqual(['r1', 'm1']);
  });

  it('rejects an empty query and a missing query', async () => {
    expect((await runAgentTool(deps, scopeFor(), 'structure', 'search', {})).ok).toBe(false);
    expect((await runAgentTool(deps, scopeFor(), 'structure', 'search', { query: '   ' })).ok).toBe(false);
  });

  it('guards report reads against documents outside scope', async () => {
    const allowed = await runAgentTool(deps, scopeFor(), 'structure', 'report', { slug: 'r1' });
    expect(allowed.ok).toBe(true);

    const denied = await runAgentTool(deps, scopeFor(), 'structure', 'report', { slug: 'r2' });
    expect(denied.ok).toBe(false);
    expect(JSON.stringify(denied)).toContain('not_in_scope');

    const missing = await runAgentTool(deps, scopeFor(), 'structure', 'report', { slug: 'nope' });
    expect(missing.ok).toBe(false);
    expect(JSON.stringify(missing)).toContain('not_found');
  });

  it('lists models, optionally filtered by type', async () => {
    const all = await runAgentTool(deps, scopeFor(), 'structure', 'models', {});
    expect(all.ok).toBe(true);
    const typed = await runAgentTool(deps, scopeFor(), 'structure', 'models', { typeName: '理论型' });
    const data = (typed as { data: Array<{ typeName: string }> }).data;
    expect(data[0]!.typeName).toBe('理论型');
  });

  it('returns blocks clipped to the page range in scope', async () => {
    const scoped = scopes.request({ agentName: 'paged', documentIds: ['d1'], page: 1, pageEnd: 1, caps: ['read'] });
    const result = await runAgentTool(deps, scoped, 'library', 'blocks', { documentId: 'd1' });
    expect(result.ok).toBe(true);
    const data = (result as { data: { blocks: Array<{ id: string }>; sections: Array<{ id: string }> } }).data;
    expect(data.blocks.map((block) => block.id)).toEqual(['b1']);
    expect(data.sections.map((section) => section.id)).toEqual(['s0']);
  });

  it('omits block text when text=false', async () => {
    const result = await runAgentTool(deps, scopeFor(), 'library', 'blocks', { documentId: 'd1', text: false });
    const data = (result as { data: { blocks: Array<{ text: string }> } }).data;
    expect(data.blocks.every((block) => block.text === '')).toBe(true);
  });

  it('clips references to the page range', async () => {
    const scoped = scopes.request({ agentName: 'refpage', documentIds: ['d1'], page: 1, pageEnd: 2, caps: ['read'] });
    const result = await runAgentTool(deps, scoped, 'library', 'references', { documentId: 'd1' });
    const data = (result as { data: { entries: Array<{ id: string }>; citations: Record<string, unknown> } }).data;
    expect(data.entries.map((entry) => entry.id)).toEqual(['r1']);
    expect(Object.keys(data.citations)).toEqual(['1']);
  });

  it('exposes structure actions by capability', () => {
    const readActions = listCapabilities(scopeFor(['read']))
      .filter((cap) => cap.tool === 'structure')
      .map((cap) => cap.action)
      .sort();
  expect(readActions).toEqual(['advice', 'guide', 'library', 'models', 'report', 'search', 'status']);

    const withWrite = listCapabilities(scopeFor(['read', 'write']));
    const write = withWrite.filter((cap) => cap.tool === 'structure' && cap.capability !== 'read');
    // 只有 extract 是写；建模与裁决类写操作不在工具面。
    expect(write.map((cap) => cap.action)).toEqual(['extract']);
    expect(withWrite.map((cap) => cap.action)).not.toContain('commit');
    expect(withWrite.map((cap) => cap.action)).not.toContain('apply_tag_merge');
  });

  it('extract needs write capability and a whole-document scope', async () => {
    const readOnly = await runAgentTool(deps, scopeFor(['read']), 'structure', 'extract', { documentId: 'd1' });
    expect(readOnly.ok).toBe(false);
    expect(JSON.stringify(readOnly)).toContain('scope_denied');

    const pageScope = scopes.request({ agentName: 'pages-only', documentIds: ['d1'], page: 1, pageEnd: 1, caps: ['read', 'write'] });
    const partial = await runAgentTool(deps, pageScope, 'structure', 'extract', { documentId: 'd1' });
    expect(partial.ok).toBe(false);
    expect(JSON.stringify(partial)).toContain('not_in_scope');

    const whole = scopes.request({ agentName: 'whole-doc', documentIds: ['d1'], caps: ['read', 'write'] });
    const ok = await runAgentTool(deps, whole, 'structure', 'extract', { documentId: 'd1' });
    expect(ok).toEqual({ ok: true, data: { taskId: 'task-d1' } });
  });

  it('extract refuses a document outside the granted scope', async () => {
    const whole = scopes.request({ agentName: 'other-doc', documentIds: ['d1'], caps: ['read', 'write'] });
    const denied = await runAgentTool(deps, whole, 'structure', 'extract', { documentId: 'd2' });
    expect(denied.ok).toBe(false);
    expect(JSON.stringify(denied)).toContain('not_in_scope');
  });

  it('reports task status and 404s unknown tasks', async () => {
    const done = await runAgentTool(deps, scopeFor(), 'structure', 'status', { taskId: 'task-d1' });
    expect(done.ok).toBe(true);
    expect((done as { data: { status: string } }).data.status).toBe('done');

    const missing = await runAgentTool(deps, scopeFor(), 'structure', 'status', { taskId: 'nope' });
    expect(missing.ok).toBe(false);
    expect(JSON.stringify(missing)).toContain('not_found');
  });
});
