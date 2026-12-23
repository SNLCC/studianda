import { describe, expect, it, vi } from 'vitest';
import { AgentScopeStore } from '../src/scope.js';
import { listCapabilities, runAgentTool } from '../src/registry.js';
import type { AgentDeps, AgentScope, AgentStore } from '../src/types.js';

const docs = [
  { id: 'd1', name: 'One', author: 'A', pages: 5, tags: [] },
  { id: 'd2', name: 'Two', author: 'B', pages: 1, tags: [] },
] as unknown as ReturnType<AgentStore['listDocuments']>;

const store: AgentStore = {
  listDocuments: () => docs,
  getDocument: (id) => (id === 'd1' ? ({ id: 'd1', name: 'One', pages: 5, tags: [] } as unknown as ReturnType<AgentStore['getDocument']>) : null),
  getPageText: (_id, page) => 'page ' + page,
  // 模拟 OCR 覆盖：第 2 页已识别、第 3 页识别过但没文字、第 4 页是用户校订。
  getPageEdit: (_id, page) => {
    if (page === 2) return { text: 'ocr page', origin: 'ocr' };
    if (page === 3) return { text: '', origin: 'ocr' };
    if (page === 4) return { text: 'edited page', origin: 'user' };
    return null;
  },
  getStructure: async () => [{ title: 'Intro', page: 1 }],
  listAnnotations: () => [],
  listNotes: () => [],
  getNote: () => null,
  listAllNotes: () => [],
  createNote: (input) => ({ id: 'n1', documentId: input.documentId, page: input.page, quote: input.quote ?? '', content: input.content ?? '', created: '', origin: input.origin, agentName: input.agentName }),
  updateNote: (_id, input) => ({ id: 'n1', documentId: 'd1', page: 1, quote: '', content: input.content ?? '', created: '' }),
  deleteNote: () => undefined,
  restoreNote: () => undefined,
  setNoteTags: (_id, tags) => ({ ok: true, tags }),
  moveNoteToFolder: () => ({ ok: true }),
  createAnnotation: (input) => ({ id: 'a1', documentId: input.documentId, page: input.page, quote: input.quote ?? '', content: input.content ?? '', rects: '', color: '', style: '', created: '' }),
  updateAnnotation: () => null,
  deleteAnnotation: () => undefined,
  restoreAnnotation: () => undefined,
  updateDocument: () => null,
  moveDocument: () => ({}) as never,
  setDocumentTags: () => [],
  deleteDocument: () => undefined,
  restoreDocument: () => undefined,
  withTransaction: <T>(fn: () => T): T => fn(),
  listChatSessions: (documentId: string) => [{ id: 's1', documentId, scopeKind: 'document' as const, title: 'S', created: '', updated: '' }],
  listCorpusSessions: () => [],
  listCorpusSessionDocumentIds: () => [],
  listMessages: () => [
    { id: 1, documentId: 'd1', role: 'user', content: 'hi', created: '', sessionId: 's1', scopeKind: 'document' as const, sources: '{"version":1,"citations":[{"page":1,"quote":"Hello, World!","rects":"[[0.1,0.1,0.2,0.2]]"}]}', metadata: '{}' },
    { id: 2, documentId: 'd1', role: 'assistant', content: 'second', created: '', sessionId: 's1', scopeKind: 'document' as const, sources: '[{"page":2,"blockId":"b1","sectionTitle":"Intro","quote":"Second paragraph"}]', metadata: '{}' },
  ],
  listReadingTasks: () => [{ task: 't1', payload: '', documents: ['d1'], updated: 0 }],
  recordAgentOperation: () => ({ id: 'op1' }),
  getAgentOperation: () => null,
  markAgentOperationApplied: () => undefined,
  markAgentOperationUndone: () => undefined,
};

const deps: AgentDeps = {
  store,
  version: '0.1.4',
  search: (query) => [{ kind: 'chunk', id: 'h1', documentId: 'd1', documentName: 'One', page: 1, title: 'One', snippet: query } as never],
  projectDocumentIds: () => ['d1'],
  ocrStatuses: (documentIds) => documentIds
    .filter((id) => id === 'd1')
    .map((id) => ({ documentId: id, totalPages: 5, ocrPages: 2, blankPages: 1, pendingPages: 3, status: 'partial' })),
};

describe('AgentScopeStore', () => {
  it('keeps requested caps, adds read for writes, and revokes', () => {
    const scopes = new AgentScopeStore();
    const scope = scopes.request({ agentName: 'dsh', documentIds: ['d1'], caps: ['read', 'write'] });
    expect(scope.caps).toEqual(['read', 'write']);
    expect(scopes.get('dsh')?.id).toBe(scope.id);
    expect(scopes.revoke('dsh')).toBe(true);
    expect(scopes.get('dsh')).toBeNull();
  });

  it('shows pending requests through current() but keeps get() granted-only', () => {
    const scopes = new AgentScopeStore();
    const pending = scopes.requestPending({ agentName: 'dsh', documentIds: ['d1'], caps: ['read', 'write'] });
    expect(scopes.get('dsh')).toBeNull();
    expect(scopes.current('dsh')?.status).toBe('pending');
    const approved = scopes.approve('dsh');
    expect(approved?.status).toBe('granted');
    expect(scopes.get('dsh')?.id).toBe(pending.id);
    expect(scopes.current('dsh')?.status).toBe('granted');
  });
});

describe('runAgentTool', () => {
  it('filters lists and searches by scope', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'] });
    const list = await runAgentTool(deps, scope, 'library', 'list', {});
    expect(list.ok && (list.data as Array<{ id: string }>).map((item) => item.id)).toEqual(['d1']);
    const hits = await runAgentTool(deps, scope, 'library', 'search', { query: 'x' });
    expect(hits.ok && (hits.data as Array<{ documentId: string }>).map((item) => item.documentId)).toEqual(['d1']);
  });

  it('rejects out-of-scope documents and unknown actions', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'] });
    const out = await runAgentTool(deps, scope, 'library', 'get', { documentId: 'd2' });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('not_in_scope');
    const unknown = await runAgentTool(deps, scope, 'library', 'nope', {});
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error.code).toBe('unknown_action');
  });

  it('exposes only read capabilities', () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh' });
    const caps = listCapabilities(scope);
    expect(caps.every((item) => item.capability === 'read')).toBe(true);
    expect(caps.some((item) => item.tool === 'library' && item.action === 'pages')).toBe(true);
  });
});

describe('write capabilities', () => {
  it('creates an AI note only with write cap', async () => {
    const readScope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'] });
    const denied = await runAgentTool(deps, readScope, 'notes', 'create', { documentId: 'd1', content: 'x' });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('scope_denied');

    const writeScope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], caps: ['write'] });
    const created = await runAgentTool(deps, writeScope, 'notes', 'create', { documentId: 'd1', content: 'x' });
    expect(created.ok).toBe(true);
    expect((created.data as { origin: string }).origin).toBe('ai');
    expect((created.data as { agentName: string }).agentName).toBe('dsh');
  });

  it('rejects organize actions for read/write scopes', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], caps: ['read', 'write'] });
    const result = await runAgentTool(deps, scope, 'organize', 'tags', { documentId: 'd1', tags: ['x'] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('scope_denied');
  });

});

describe('persisted scopes', () => {
  it('survives a new AgentScopeStore over the same repository', () => {
    const rows = new Map<string, AgentScope>();
    const repo = {
      get: (name: string) => rows.get(name) ?? null,
      save: (scope: AgentScope) => { rows.set(scope.agentName, scope); },
      delete: (name: string) => rows.delete(name),
      list: () => [...rows.values()],
      pruneExpired: () => 0,
    };
    const first = new AgentScopeStore(repo).request({ agentName: 'dsh', documentIds: ['d1'], caps: ['read'] });
    const second = new AgentScopeStore(repo);
    expect(second.get('dsh')?.id).toBe(first.id);
    expect(second.revoke('dsh')).toBe(true);
    expect(second.get('dsh')).toBeNull();
  });

describe('page-scoped grants', () => {
  it('clamps page reads and rejects writes outside the page range', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], caps: ['read', 'write'], page: 2, pageEnd: 3 });
    const pages = await runAgentTool(deps, scope, 'library', 'pages', { documentId: 'd1', page: 1, pages: 3 });
    expect(pages.ok).toBe(true);
    if (pages.ok) expect((pages.data as { pages: Array<{ page: number }> }).pages.map((item) => item.page)).toEqual([2, 3]);
    const denied = await runAgentTool(deps, scope, 'notes', 'create', { documentId: 'd1', page: 1, content: 'x' });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('not_in_scope');
    const allowed = await runAgentTool(deps, scope, 'notes', 'create', { documentId: 'd1', page: 2, content: 'x' });
    expect(allowed.ok).toBe(true);
  });
});

describe('OCR visibility', () => {
  it('labels each page text source and includes OCR coverage', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'] });
    const pages = await runAgentTool(deps, scope, 'library', 'pages', { documentId: 'd1', pages: 5 });
    expect(pages.ok).toBe(true);
    if (!pages.ok) return;
    const data = pages.data as {
      pages: Array<{ page: number; textSource: string }>;
      ocr: { ocrPages: number; blankPages: number; pendingPages: number; status: string } | null;
    };
    expect(data.pages.map((item) => [item.page, item.textSource])).toEqual([
      [1, 'native'],
      [2, 'ocr'],
      [3, 'ocr'],
      [4, 'user'],
      [5, 'native'],
    ]);
    expect(data.ocr).toMatchObject({ ocrPages: 2, blankPages: 1, pendingPages: 3, status: 'partial' });

    const get = await runAgentTool(deps, scope, 'library', 'get', { documentId: 'd1' });
    expect(get.ok).toBe(true);
    if (get.ok) expect((get.data as { ocr: unknown }).ocr).toMatchObject({ pendingPages: 3 });
  });

  it('adds OCR coverage to library list without changing document ids', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'] });
    const list = await runAgentTool(deps, scope, 'library', 'list', {});
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const items = list.data as Array<{ id: string; ocr?: { ocrPages: number; pendingPages: number } | null }>;
    expect(items.map((item) => item.id)).toEqual(['d1']);
    expect(items[0]?.ocr).toMatchObject({ ocrPages: 2, pendingPages: 3 });
  });

  it('reports ocr: null when the host does not wire OCR coverage', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'] });
    const pages = await runAgentTool({ ...deps, ocrStatuses: undefined }, scope, 'library', 'pages', { documentId: 'd1' });
    expect(pages.ok).toBe(true);
    if (pages.ok) expect((pages.data as { ocr: unknown }).ocr).toBeNull();
  });

  it('rejects page OCR outside the granted page range', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 3 });
    const calls: Array<[number, number, string]> = [];
    const withCompute = {
      ...deps,
      compute: {
        ocrPages: async (_documentId: string, start: number, end: number, agentName: string) => {
          calls.push([start, end, agentName]);
          return { pageStart: start, pageEnd: end };
        },
      },
    };
    const denied = await runAgentTool(withCompute, scope, 'compute', 'ocr', { documentId: 'd1', page: 5 });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('not_in_scope');
    const outsideRange = await runAgentTool(withCompute, scope, 'compute', 'ocr', { documentId: 'd1', page: 2, pageEnd: 4 });
    expect(outsideRange.ok).toBe(false);
    if (!outsideRange.ok) expect(outsideRange.error.code).toBe('not_in_scope');
    expect(calls).toEqual([]);
    const allowed = await runAgentTool(withCompute, scope, 'compute', 'ocr', { documentId: 'd1', page: 2, pageEnd: 3 });
    expect(allowed.ok).toBe(true);
    expect(calls).toEqual([[2, 3, 'dsh']]);
  });

  it('caps a single OCR call at 8 pages and points whole-book work to the reader job', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'] });
    const wideDeps = {
      ...deps,
      store: {
        ...store,
        getDocument: (id: string) =>
          id === 'd1' ? ({ id: 'd1', name: 'One', pages: 20, tags: [] } as unknown as ReturnType<AgentStore['getDocument']>) : null,
      },
      compute: {
        ocrPages: async () => ({ ok: true }),
      },
    };
    const tooMany = await runAgentTool(wideDeps, scope, 'compute', 'ocr', { documentId: 'd1', page: 1, pageEnd: 20 });
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) {
      expect(tooMany.error.code).toBe('bad_request');
      expect(tooMany.error.message).toContain('整本 OCR');
    }
  });
});

describe('reading sessions and tasks', () => {
  it('lists scoped sessions, messages and tasks', async () => {
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'] });
    const sessions = await runAgentTool(deps, scope, 'reading', 'sessions', { documentId: 'd1' });
    expect(sessions.ok).toBe(true);
    if (sessions.ok) expect((sessions.data as { sessions: unknown[] }).sessions).toHaveLength(1);
    const messages = await runAgentTool(deps, scope, 'reading', 'messages', { sessionId: 's1' });
    expect(messages.ok).toBe(true);
    const tasks = await runAgentTool(deps, scope, 'reading', 'tasks', {});
    expect(tasks.ok).toBe(true);
    if (tasks.ok) expect((tasks.data as { tasks: unknown[] }).tasks).toHaveLength(1);
  });

  it('filters sessions and messages by the page range', async () => {
    const page1 = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], page: 1 });
    const visible = await runAgentTool(deps, page1, 'reading', 'sessions', { documentId: 'd1' });
    expect(visible.ok).toBe(true);
    if (visible.ok) expect((visible.data as { sessions: unknown[] }).sessions).toHaveLength(1);
    const visibleMessages = await runAgentTool(deps, page1, 'reading', 'messages', { sessionId: 's1' });
    expect(visibleMessages.ok).toBe(true);
    if (visibleMessages.ok) expect((visibleMessages.data as { messages: unknown[] }).messages).toHaveLength(1);

    const page3 = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], page: 3 });
    const hidden = await runAgentTool(deps, page3, 'reading', 'sessions', { documentId: 'd1' });
    expect(hidden.ok).toBe(true);
    if (hidden.ok) expect((hidden.data as { sessions: unknown[] }).sessions).toHaveLength(0);
    const hiddenMessages = await runAgentTool(deps, page3, 'reading', 'messages', { sessionId: 's1' });
    expect(hiddenMessages.ok).toBe(true);
    if (hiddenMessages.ok) expect((hiddenMessages.data as { messages: unknown[] }).messages).toHaveLength(0);

    const section = new AgentScopeStore().request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'section', title: 'Intro', startPage: 2, endPage: 2, blockIds: ['b1'] },
    });
    const sectionMessages = await runAgentTool(deps, section, 'reading', 'messages', { sessionId: 's1' });
    expect(sectionMessages.ok).toBe(true);
    if (sectionMessages.ok) {
      const items = (sectionMessages.data as { messages: Array<{ id: number }> }).messages;
      expect(items.map((item) => item.id)).toEqual([2]);
    }

    const selection = new AgentScopeStore().request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'selection', documentId: 'd1', page: 1, quote: 'hello world', rects: '' },
    });
    const selectionMessages = await runAgentTool(deps, selection, 'reading', 'messages', { sessionId: 's1' });
    expect(selectionMessages.ok).toBe(true);
    if (selectionMessages.ok) {
      const items = (selectionMessages.data as { messages: Array<{ id: number }> }).messages;
      expect(items.map((item) => item.id)).toEqual([1]);
    }
  });
});

describe('scope locators', () => {
  it('normalizes pages/section/selection locators into page fields', () => {
    const scopes = new AgentScopeStore();
    const pages = scopes.request({ agentName: 'dsh', documentIds: ['d1'], locator: { kind: 'pages', start: 2, end: 4 } });
    expect(pages.locator).toEqual({ kind: 'pages', start: 2, end: 4 });
    expect([pages.page, pages.pageEnd]).toEqual([2, 4]);
    const section = scopes.request({ agentName: 'dsh2', documentIds: ['d1'], locator: { kind: 'section', title: 'Intro', startPage: 3, endPage: 5 } });
    expect(section.locator.kind).toBe('section');
    expect([section.page, section.pageEnd]).toEqual([3, 5]);
    const selection = scopes.request({ agentName: 'dsh3', documentIds: ['d1'], locator: { kind: 'selection', documentId: 'd1', page: 1, quote: 'Hello, World', rects: '' } });
    expect(selection.locator.kind).toBe('selection');
    expect(selection.page).toBe(1);
  });
});

  it('rejects selection citations whose rects do not overlap the anchor', async () => {
    const scope = new AgentScopeStore().request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'selection', documentId: 'd1', page: 1, quote: 'hello world', rects: '[[0.8,0.8,0.9,0.9]]' },
    });
    const result = await runAgentTool(deps, scope, 'reading', 'messages', { sessionId: 's1' });
    expect(result.ok).toBe(true);
    if (result.ok) expect((result.data as { messages: unknown[] }).messages).toHaveLength(0);
  });
});
