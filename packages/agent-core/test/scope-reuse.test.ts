import { describe, expect, it, vi } from 'vitest';
import { AgentScopeStore } from '../src/scope.js';
import { runAgentTool } from '../src/registry.js';
import type { AgentDeps, AgentScope, AgentStore } from '../src/types.js';

function readingDeps(pages = 10): AgentDeps {
  const store = {
    getDocument: (id: string) => (id === 'd1' || id === 'd2' ? { id, name: id, pages, currentPage: 1, tags: [] } : null),
    getPageText: (_id: string, page: number) => 'page ' + page,
  } as unknown as AgentStore;
  return { store, version: 'test' } as unknown as AgentDeps;
}

function memoryRepository() {
  const rows = new Map<string, AgentScope>();
  const save = vi.fn((scope: AgentScope) => {
    rows.set(scope.agentName, scope);
  });
  const remove = vi.fn((agentName: string) => rows.delete(agentName));
  return {
    rows,
    save,
    remove,
    repository: {
      get: (agentName: string) => rows.get(agentName) ?? null,
      save,
      delete: remove,
      list: () => [...rows.values()],
      pruneExpired: () => 0,
    },
  };
}

describe('AgentScopeStore reuses an existing broader grant', () => {
  it('keeps a document grant when the same document is requested again by page/section/selection', async () => {
    const scopes = new AgentScopeStore();
    const granted = scopes.request({ agentName: 'dsh', documentIds: ['d1'], caps: ['read', 'write'] });
    expect(granted.locator).toEqual({ kind: 'document' });
    expect([granted.page, granted.pageEnd]).toEqual([null, null]);
    granted.created = '2020-01-01T00:00:00.000Z';
    granted.expiresAt = '2099-01-01T00:00:00.000Z';

    const pageRequest = scopes.request({ agentName: 'dsh', documentIds: ['d1'], caps: ['read'], page: 3 });
    expect(pageRequest).toBe(granted);
    expect(pageRequest.id).toBe(granted.id);
    expect(pageRequest.status).toBe('granted');
    expect(pageRequest.locator).toEqual({ kind: 'document' });
    expect([pageRequest.page, pageRequest.pageEnd]).toEqual([null, null]);
    expect(pageRequest.created).toBe('2020-01-01T00:00:00.000Z');
    expect(pageRequest.expiresAt).toBe('2099-01-01T00:00:00.000Z');

    const sectionRequest = scopes.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'section', title: 'Intro', startPage: 3, endPage: 4 },
    });
    expect(sectionRequest.id).toBe(granted.id);
    expect(sectionRequest.locator).toEqual({ kind: 'document' });

    const selectionRequest = scopes.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'selection', documentId: 'd1', page: 5, quote: 'hello world', rects: '' },
    });
    expect(selectionRequest.id).toBe(granted.id);
    expect(selectionRequest.locator).toEqual({ kind: 'document' });
    expect(selectionRequest.created).toBe('2020-01-01T00:00:00.000Z');
    expect(selectionRequest.expiresAt).toBe('2099-01-01T00:00:00.000Z');
    expect(scopes.get('dsh')?.id).toBe(granted.id);

    const pendingAttempt = scopes.requestPending({ agentName: 'dsh', documentIds: ['d1'], page: 6, caps: ['read'] });
    expect(pendingAttempt.id).toBe(granted.id);
    expect(pendingAttempt.status).toBe('granted');
    expect(scopes.current('dsh')?.status).toBe('granted');
    expect(scopes.get('dsh')?.id).toBe(granted.id);

    // 复用后仍保有整篇授权，可读取当前页之外的其它页。
    const deps = readingDeps(10);
    const result = await runAgentTool(deps, selectionRequest, 'library', 'pages', {
      documentId: 'd1',
      page: 8,
      pages: 2,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect((result.data as { pages: Array<{ page: number }> }).pages.map((item) => item.page)).toEqual([8, 9]);
  });

  it('covers page-bounded requests inside a granted page range without shrinking it', async () => {
    const scopes = new AgentScopeStore();
    const granted = scopes.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    expect(granted.locator).toEqual({ kind: 'pages', start: 2, end: 4 });

    const inside = scopes.request({ agentName: 'dsh', documentIds: ['d1'], page: 3, pageEnd: 4 });
    expect(inside.id).toBe(granted.id);
    expect(inside.locator).toEqual({ kind: 'pages', start: 2, end: 4 });
    expect([inside.page, inside.pageEnd]).toEqual([2, 4]);

    const singlePage = scopes.request({ agentName: 'dsh', documentIds: ['d1'], page: 2 });
    expect(singlePage.id).toBe(granted.id);
    expect(singlePage.locator).toEqual({ kind: 'pages', start: 2, end: 4 });

    const throughLocator = scopes.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'pages', start: 3, end: 3 },
    });
    expect(throughLocator.id).toBe(granted.id);
    expect(throughLocator.locator).toEqual({ kind: 'pages', start: 2, end: 4 });

    const sectionInside = scopes.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'section', title: 'Part', startPage: 3, endPage: 3 },
    });
    expect(sectionInside.id).toBe(granted.id);
    expect(sectionInside.locator).toEqual({ kind: 'pages', start: 2, end: 4 });

    const selectionInside = scopes.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'selection', documentId: 'd1', page: 3, quote: 'hello', rects: '' },
    });
    expect(selectionInside.id).toBe(granted.id);
    expect(selectionInside.locator).toEqual({ kind: 'pages', start: 2, end: 4 });

    const pendingInside = scopes.requestPending({ agentName: 'dsh', documentIds: ['d1'], page: 4, pageEnd: 4 });
    expect(pendingInside.id).toBe(granted.id);
    expect(pendingInside.status).toBe('granted');

    // 原限制仍在：读取被裁剪到 2..4，而不是整篇。
    const deps = readingDeps(10);
    const within = await runAgentTool(deps, inside, 'library', 'pages', { documentId: 'd1', page: 1, pages: 4 });
    expect(within.ok).toBe(true);
    if (within.ok) expect((within.data as { pages: Array<{ page: number }> }).pages.map((item) => item.page)).toEqual([2, 3, 4]);
    const beyond = await runAgentTool(deps, inside, 'library', 'pages', { documentId: 'd1', page: 9 });
    expect(beyond.ok).toBe(true);
    if (beyond.ok) expect((beyond.data as { pages: Array<{ page: number }> }).pages).toEqual([]);
  });

  it('does not treat requests outside a page range as covered and falls back to the old behavior', () => {
    const before = new AgentScopeStore();
    const granted = before.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    const outside = before.request({ agentName: 'dsh', documentIds: ['d1'], page: 5 });
    expect(outside.id).not.toBe(granted.id);
    expect(outside.locator).toEqual({ kind: 'pages', start: 5, end: 5 });
    expect(before.get('dsh')?.id).toBe(outside.id);

    const startsBefore = new AgentScopeStore();
    const grantedBefore = startsBefore.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    const earlier = startsBefore.request({ agentName: 'dsh', documentIds: ['d1'], page: 1, pageEnd: 2 });
    expect(earlier.id).not.toBe(grantedBefore.id);
    expect(earlier.locator).toEqual({ kind: 'pages', start: 1, end: 2 });

    const extendsEnd = new AgentScopeStore();
    const grantedEnd = extendsEnd.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    const wider = extendsEnd.request({ agentName: 'dsh', documentIds: ['d1'], page: 3, pageEnd: 5 });
    expect(wider.id).not.toBe(grantedEnd.id);
    expect(wider.locator).toEqual({ kind: 'pages', start: 3, end: 5 });

    const pendingStore = new AgentScopeStore();
    const grantedPending = pendingStore.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    const pendingOutside = pendingStore.requestPending({ agentName: 'dsh', documentIds: ['d1'], page: 5 });
    expect(pendingOutside.id).not.toBe(grantedPending.id);
    expect(pendingOutside.status).toBe('pending');
    expect(pendingOutside.locator).toEqual({ kind: 'pages', start: 5, end: 5 });
    expect(pendingStore.get('dsh')).toBeNull();

    // 请求整篇（无页限制）比页范围更宽，绝不能被页范围 scope 当作已覆盖。
    const whole = new AgentScopeStore();
    const pageOnly = whole.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    const documentRequest = whole.request({ agentName: 'dsh', documentIds: ['d1'], locator: { kind: 'document' } });
    expect(documentRequest.id).not.toBe(pageOnly.id);
    expect(documentRequest.locator).toEqual({ kind: 'document' });
    expect([documentRequest.page, documentRequest.pageEnd]).toEqual([null, null]);
  });

  it('reuses only when requested caps are a subset of the existing caps', () => {
    const scopes = new AgentScopeStore();
    const granted = scopes.request({ agentName: 'dsh', documentIds: ['d1'], caps: ['write'] });
    expect(granted.caps).toEqual(['read', 'write']);

    const readOnly = scopes.requestPending({ agentName: 'dsh', documentIds: ['d1'], caps: ['read'], page: 2 });
    expect(readOnly.id).toBe(granted.id);
    expect(readOnly.caps).toEqual(['read', 'write']);
    expect(readOnly.status).toBe('granted');
    expect(readOnly.page).toBeNull();

    const organized = scopes.request({ agentName: 'dsh', documentIds: ['d1'], caps: ['organize'], page: 2 });
    expect(organized.id).not.toBe(granted.id);
    expect(organized.caps).toEqual(['read', 'organize']);
    expect(scopes.get('dsh')?.id).toBe(organized.id);

    const narrow = new AgentScopeStore();
    const readGrant = narrow.request({ agentName: 'dsh', documentIds: ['d1'], caps: ['read'] });
    const readAgain = narrow.request({ agentName: 'dsh', documentIds: ['d1'], page: 2 });
    expect(readAgain.id).toBe(readGrant.id);
    // 从 read 扩到 write 不被复用，仍按旧逻辑处理（这里 requestPending 进入 pending）。
    const writeRequest = narrow.requestPending({ agentName: 'dsh', documentIds: ['d1'], caps: ['write'], page: 2 });
    expect(writeRequest.id).not.toBe(readGrant.id);
    expect(writeRequest.status).toBe('pending');
    expect(writeRequest.caps).toEqual(['read', 'write']);
    expect(narrow.get('dsh')).toBeNull();
  });

  it('does not reuse an expired grant', () => {
    const scopes = new AgentScopeStore();
    const granted = scopes.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    granted.expiresAt = new Date(Date.now() - 1000).toISOString();
    const pending = scopes.requestPending({ agentName: 'dsh', documentIds: ['d1'], page: 2 });
    expect(pending.id).not.toBe(granted.id);
    expect(pending.status).toBe('pending');
    expect(scopes.current('dsh')?.id).toBe(pending.id);

    const grantedStore = new AgentScopeStore();
    const oldGrant = grantedStore.request({ agentName: 'dsh', documentIds: ['d1'] });
    oldGrant.expiresAt = new Date(Date.now() - 1000).toISOString();
    const next = grantedStore.request({ agentName: 'dsh', documentIds: ['d1'], page: 3 });
    expect(next.id).not.toBe(oldGrant.id);
    expect(next.status).toBe('granted');
    expect(next.expiresAt && Date.parse(next.expiresAt) > Date.now()).toBe(true);
    expect(grantedStore.get('dsh')?.id).toBe(next.id);
  });

  it('covers identical selections only, and allows a page range to cover a selection inside it', () => {
    const selection = {
      kind: 'selection' as const,
      documentId: 'd1',
      page: 3,
      quote: 'hello world',
      rects: '[[0.1,0.1,0.3,0.3]]',
    };
    const scopes = new AgentScopeStore();
    const granted = scopes.request({ agentName: 'dsh', documentIds: ['d1'], locator: selection, selection: 'excerpt' });
    expect(granted.locator.kind).toBe('selection');

    const same = scopes.request({ agentName: 'dsh', documentIds: ['d1'], locator: { ...selection }, selection: 'excerpt' });
    expect(same.id).toBe(granted.id);
    expect(same.locator).toEqual(selection);
    const samePending = scopes.requestPending({ agentName: 'dsh', documentIds: ['d1'], locator: { ...selection }, selection: 'excerpt' });
    expect(samePending.id).toBe(granted.id);
    expect(samePending.status).toBe('granted');

    const quoteStore = new AgentScopeStore();
    const quoteGrant = quoteStore.request({ agentName: 'dsh', documentIds: ['d1'], locator: selection, selection: 'excerpt' });
    const quoteChange = quoteStore.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { ...selection, quote: 'other text' },
      selection: 'excerpt',
    });
    expect(quoteChange.id).not.toBe(quoteGrant.id);
    expect(quoteChange.locator.kind).toBe('selection');

    const pageStoreForSelection = new AgentScopeStore();
    const pageGrant = pageStoreForSelection.request({ agentName: 'dsh', documentIds: ['d1'], locator: selection, selection: 'excerpt' });
    const differentPage = pageStoreForSelection.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { ...selection, page: 4 },
      selection: 'excerpt',
    });
    expect(differentPage.id).not.toBe(pageGrant.id);

    const rectStore = new AgentScopeStore();
    const rectGrant = rectStore.request({ agentName: 'dsh', documentIds: ['d1'], locator: selection, selection: 'excerpt' });
    const differentRects = rectStore.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { ...selection, rects: '[[0.5,0.5,0.6,0.6]]' },
      selection: 'excerpt',
    });
    expect(differentRects.id).not.toBe(rectGrant.id);

    const metaStore = new AgentScopeStore();
    const metaGrant = metaStore.request({ agentName: 'dsh', documentIds: ['d1'], locator: selection, selection: 'excerpt' });
    const differentSelection = metaStore.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { ...selection },
      selection: 'other excerpt',
    });
    expect(differentSelection.id).not.toBe(metaGrant.id);

    // 现有 selection 不覆盖同页的 pages 请求（不是完全相同的选区）。
    const pageStore = new AgentScopeStore();
    const selectionGrant = pageStore.request({ agentName: 'dsh', documentIds: ['d1'], locator: selection });
    const pageRequest = pageStore.request({ agentName: 'dsh', documentIds: ['d1'], page: 3 });
    expect(pageRequest.id).not.toBe(selectionGrant.id);
    expect(pageRequest.locator).toEqual({ kind: 'pages', start: 3, end: 3 });

    // 反过来，现有 pages 2..4 比页 3 的选区更宽，可覆盖该选区请求。
    const pagesStore = new AgentScopeStore();
    const pagesGrant = pagesStore.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    const coveredSelection = pagesStore.request({ agentName: 'dsh', documentIds: ['d1'], locator: selection });
    expect(coveredSelection.id).toBe(pagesGrant.id);
    expect(coveredSelection.locator).toEqual({ kind: 'pages', start: 2, end: 4 });
  });

  it('uses a section grant as its page range and never covers a whole-document request', () => {
    const scopes = new AgentScopeStore();
    const section = scopes.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'section', title: 'Intro', startPage: 2, endPage: 4 },
    });
    const pageInside = scopes.request({ agentName: 'dsh', documentIds: ['d1'], page: 3, pageEnd: 4 });
    expect(pageInside.id).toBe(section.id);
    expect(pageInside.locator.kind).toBe('section');

    const pageOutside = scopes.request({ agentName: 'dsh', documentIds: ['d1'], page: 5 });
    expect(pageOutside.id).not.toBe(section.id);

    const wholeStore = new AgentScopeStore();
    const sectionGrant = wholeStore.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'section', title: 'Intro', startPage: 2, endPage: 4 },
    });
    const documentRequest = wholeStore.request({ agentName: 'dsh', documentIds: ['d1'], locator: { kind: 'document' } });
    expect(documentRequest.id).not.toBe(sectionGrant.id);
    expect(documentRequest.locator).toEqual({ kind: 'document' });
  });

  it('never treats wider document, project or restricted-anchor requests as covered', () => {
    const scoped = new AgentScopeStore();
    const first = scoped.request({ agentName: 'dsh', documentIds: ['d1'] });
    const newDoc = scoped.request({ agentName: 'dsh', documentIds: ['d2'], page: 2 });
    expect(newDoc.id).not.toBe(first.id);
    expect(newDoc.documentIds).toEqual(['d2']);

    const widerDocsStore = new AgentScopeStore();
    const oneDoc = widerDocsStore.request({ agentName: 'dsh', documentIds: ['d1'] });
    const moreDocs = widerDocsStore.request({ agentName: 'dsh', documentIds: ['d1', 'd2'], page: 2 });
    expect(moreDocs.id).not.toBe(oneDoc.id);
    expect(moreDocs.documentIds).toEqual(['d1', 'd2']);

    const selectionDocStore = new AgentScopeStore();
    const docGrant = selectionDocStore.request({ agentName: 'dsh', documentIds: ['d1'] });
    const otherDocSelection = selectionDocStore.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'selection', documentId: 'd2', page: 1, quote: 'q', rects: '' },
    });
    expect(otherDocSelection.id).not.toBe(docGrant.id);

    const projectStore = new AgentScopeStore();
    const project = projectStore.request({ agentName: 'dsh', projectId: 'p1', caps: ['read'] });
    const sameProject = projectStore.request({ agentName: 'dsh', projectId: 'p1', page: 2 });
    expect(sameProject.id).toBe(project.id);
    expect(sameProject.locator).toEqual({ kind: 'document' });

    const otherProjectStore = new AgentScopeStore();
    const projectGrant = otherProjectStore.request({ agentName: 'dsh', projectId: 'p1' });
    const otherProject = otherProjectStore.request({ agentName: 'dsh', projectId: 'p2', page: 2 });
    expect(otherProject.id).not.toBe(projectGrant.id);
    expect(otherProject.projectId).toBe('p2');

    const noProjectStore = new AgentScopeStore();
    const projectOnly = noProjectStore.request({ agentName: 'dsh', projectId: 'p1' });
    const noProject = noProjectStore.request({ agentName: 'dsh', documentIds: ['d1'], page: 2 });
    expect(noProject.id).not.toBe(projectOnly.id);

    // 项目成员无法在 scope store 内枚举：指定文献的请求不能证明属于项目，保守走原逻辑。
    const projectDocsStore = new AgentScopeStore();
    const projectWide = projectDocsStore.request({ agentName: 'dsh', projectId: 'p1' });
    const projectDoc = projectDocsStore.request({ agentName: 'dsh', projectId: 'p1', documentIds: ['d1'], page: 2 });
    expect(projectDoc.id).not.toBe(projectWide.id);

    // 文献列表优先于 projectId：相同 projectId 下仍要求文献是子集。
    const projectListStore = new AgentScopeStore();
    const listed = projectListStore.request({ agentName: 'dsh', projectId: 'p1', documentIds: ['d1'] });
    const listedSame = projectListStore.request({ agentName: 'dsh', projectId: 'p1', documentIds: ['d1'], page: 3 });
    expect(listedSame.id).toBe(listed.id);
    const listedOther = projectListStore.request({ agentName: 'dsh', projectId: 'p1', documentIds: ['d2'], page: 3 });
    expect(listedOther.id).not.toBe(listed.id);

    // 全库授权覆盖具体文献的窄请求，但不覆盖显式项目或其它项目。
    const wholeLibraryStore = new AgentScopeStore();
    const wholeLibrary = wholeLibraryStore.request({ agentName: 'dsh' });
    expect(wholeLibrary.locator).toEqual({ kind: 'document' });
    expect(wholeLibrary.documentIds).toEqual([]);
    const page = wholeLibraryStore.request({ agentName: 'dsh', documentIds: ['d1'], page: 2 });
    expect(page.id).toBe(wholeLibrary.id);
    expect(page.locator).toEqual({ kind: 'document' });
    const explicitProject = wholeLibraryStore.request({ agentName: 'dsh', projectId: 'p1', documentIds: ['d1'] });
    expect(explicitProject.id).not.toBe(wholeLibrary.id);
    expect(explicitProject.projectId).toBe('p1');

    const anchorStore = new AgentScopeStore();
    const anchored = anchorStore.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'document' },
      anchorQuote: 'anchored text',
    });
    const plain = anchorStore.request({ agentName: 'dsh', documentIds: ['d1'], page: 2 });
    expect(plain.id).not.toBe(anchored.id);
    const anchoredStore = new AgentScopeStore();
    const anchoredDoc = anchoredStore.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'document' },
      anchorQuote: 'anchored text',
    });
    const sameAnchor = anchoredStore.request({
      agentName: 'dsh',
      documentIds: ['d1'],
      locator: { kind: 'document' },
      anchorQuote: 'anchored text',
    });
    expect(sameAnchor.id).toBe(anchoredDoc.id);
  });

  it('returns the same grant for requestPending when covered, and does not touch the repository', () => {
    const { rows, save, repository } = memoryRepository();
    const scopes = new AgentScopeStore(repository);
    const first = scopes.request({ agentName: 'dsh', documentIds: ['d1'], page: 1, pageEnd: 3 });
    expect(save).toHaveBeenCalledTimes(1);
    const snapshot = JSON.stringify(first);

    const covered = scopes.requestPending({ agentName: 'dsh', documentIds: ['d1'], page: 2, caps: ['read'] });
    expect(covered.id).toBe(first.id);
    expect(covered.status).toBe('granted');
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(rows.get('dsh'))).toBe(snapshot);
    expect(scopes.get('dsh')?.status).toBe('granted');

    // 持久化在 repository 中的 granted scope 也能被新 store 复用，不重新保存。
    const reopened = new AgentScopeStore(repository);
    const fromRepository = reopened.requestPending({ agentName: 'dsh', documentIds: ['d1'], page: 2, caps: ['read'] });
    expect(fromRepository.id).toBe(first.id);
    expect(fromRepository.status).toBe('granted');
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(rows.get('dsh'))).toBe(snapshot);
  });

  it('replaces a persisted expired grant instead of reusing it', () => {
    const { rows, save, remove, repository } = memoryRepository();
    const scopes = new AgentScopeStore(repository);
    const granted = scopes.request({ agentName: 'dsh', documentIds: ['d1'], page: 2, pageEnd: 4 });
    granted.expiresAt = new Date(Date.now() - 1000).toISOString();
    const pending = scopes.requestPending({ agentName: 'dsh', documentIds: ['d1'], page: 3 });
    expect(pending.id).not.toBe(granted.id);
    expect(pending.status).toBe('pending');
    expect(save).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledWith('dsh');
    expect(rows.get('dsh')?.id).toBe(pending.id);
    expect(scopes.current('dsh')?.id).toBe(pending.id);
  });
});
