import { describe, expect, it } from 'vitest';
import { AgentScopeStore } from '../src/scope.js';
import { runAgentTool } from '../src/registry.js';
import type { AgentDeps, AgentScope, AgentStore } from '../src/types.js';

function fixture(currentPage: unknown, pages = 10): AgentDeps {
  const document: Record<string, unknown> = { id: 'd1', name: 'One', author: 'A', pages, tags: [] };
  if (currentPage !== undefined) document.currentPage = currentPage;
  const store = {
    listDocuments: () => [document],
    getDocument: (id: string) => (id === 'd1' ? document : null),
    getPageText: (_id: string, page: number) => 'page ' + page,
    getPageEdit: () => null,
  } as unknown as AgentStore;
  return { store, version: 'test' } as unknown as AgentDeps;
}

function readScope(documentIds: string[] = ['d1'], page?: number, pageEnd?: number): AgentScope {
  return new AgentScopeStore().request({
    agentName: 'dsh',
    documentIds,
    caps: ['read'],
    ...(page !== undefined ? { page, pageEnd: pageEnd ?? page } : {}),
  });
}

async function readPages(
  deps: AgentDeps,
  scope: AgentScope,
  args: Record<string, unknown>,
): Promise<{ pages: number[]; next: number | null; totalPages: number }> {
  const result = await runAgentTool(deps, scope, 'library', 'pages', { documentId: 'd1', ...args });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  const data = result.data as { pages: Array<{ page: number; text: string }>; next: number | null; totalPages: number };
  for (const item of data.pages) expect(item.text).toBe('page ' + item.page);
  return { pages: data.pages.map((item) => item.page), next: data.next, totalPages: data.totalPages };
}

describe('library.pages defaults to the current reading page', () => {
  it('starts at currentPage when page is omitted and keeps the default count of 3', async () => {
    const result = await readPages(fixture(4), readScope(), {});
    expect(result.pages).toEqual([4, 5, 6]);
    expect(result.next).toBe(7);
    expect(result.totalPages).toBe(10);
  });

  it('respects an explicit page over currentPage and keeps the default count unchanged', async () => {
    const deps = fixture(4);
    const scope = readScope();
    expect((await readPages(deps, scope, { page: 1 })).pages).toEqual([1, 2, 3]);
    expect((await readPages(deps, scope, { page: 2 })).pages).toEqual([2, 3, 4]);
    expect((await readPages(deps, scope, { page: 2, pages: 2 })).pages).toEqual([2, 3]);
    expect((await readPages(deps, scope, { pages: 1 })).pages).toEqual([4]);
  });

  it('still clamps to the scope page range; an out-of-range currentPage yields no pages', async () => {
    const deps = fixture(4);
    const scoped = readScope(['d1'], 2, 3);
    const omitted = await readPages(deps, scoped, {});
    expect(omitted.pages).toEqual([]);
    expect(omitted.next).toBeNull();

    // 显式 page 仍按原逻辑裁剪到 scope 2..3。
    expect((await readPages(deps, scoped, { page: 1 })).pages).toEqual([2, 3]);
    expect((await readPages(deps, scoped, { page: 2, pages: 3 })).pages).toEqual([2, 3]);
    expect((await readPages(deps, scoped, { page: 3 })).pages).toEqual([3]);
    expect((await readPages(deps, scoped, { page: 4 })).pages).toEqual([]);

    // currentPage 在 scope 内时从当前页开始，仍受 scope 上界裁剪。
    const inside = await readPages(fixture(3), scoped, {});
    expect(inside.pages).toEqual([3]);
    expect(inside.next).toBeNull();
  });

  it('falls back to page 1 when currentPage is missing or not a positive finite integer', async () => {
    for (const currentPage of [undefined, null, 0, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '4']) {
      const result = await readPages(fixture(currentPage), readScope(), {});
      expect(result.pages).toEqual([1, 2, 3]);
      expect(result.next).toBe(4);
    }
  });

  it('never reads past the end of the document when currentPage is near the last page', async () => {
    const result = await readPages(fixture(4, 5), readScope(), {});
    expect(result.pages).toEqual([4, 5]);
    expect(result.next).toBeNull();
    expect(result.totalPages).toBe(5);
  });
});
