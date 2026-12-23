import { describe, expect, it } from 'vitest';
import { AgentScopeStore } from '../src/scope.js';
import { applyChangeset, approvePendingChangeset, buildChangeset, undoChangeset } from '../src/changeset.js';
import type { AgentDeps, AgentStore } from '../src/types.js';

function makeStore() {
  const docs = new Map<string, Record<string, unknown>>([
    ['d1', { id: 'd1', name: 'One', author: 'A', pages: 2, tags: ['old'], folderId: 'f1' }],
  ]);
  const operations = new Map<string, Record<string, unknown>>();
  const store = {
    listDocuments: () => [...docs.values()],
    getDocument: (id: string) => docs.get(id) ?? null,
    setDocumentTags: (id: string, tags: string[]) => { docs.get(id)!.tags = tags; return tags; },
    updateDocument: (id: string, patch: Record<string, unknown>) => { Object.assign(docs.get(id)!, patch); return docs.get(id); },
    withTransaction: <T>(fn: () => T): T => fn(),
    recordAgentOperation: (input: Record<string, unknown>) => {
      const id = 'op1';
      operations.set(id, { id, agentName: input.agentName, tool: input.tool, status: input.status ?? 'pending', request: input.request, before: input.before, after: input.after });
      return { id };
    },
    getAgentOperation: (id: string) => operations.get(id) ?? null,
    markAgentOperationApplied: (id: string) => { operations.get(id)!.status = 'applied'; },
    markAgentOperationUndone: (id: string) => { operations.get(id)!.status = 'undone'; },
  } as unknown as AgentStore;
  const deps = {
    store,
    version: 'test',
    search: () => [],
    projectDocumentIds: () => [],
  } as AgentDeps;
  return { deps, docs, operations };
}

describe('changesets', () => {
  it('previews without writing', () => {
    const { deps, docs } = makeStore();
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], caps: ['organize'] });
    const preview = buildChangeset(deps, scope, 'tags', [{ documentId: 'd1', tags: ['new'] }]);
    expect(preview.changes[0].before).toEqual({ tags: ['old'] });
    expect(preview.changes[0].after).toEqual({ tags: ['new'] });
    expect(docs.get('d1')!.tags).toEqual(['old']);
  });

  it('keeps large changesets pending until approved', () => {
    const { deps, docs, operations } = makeStore();
    for (let index = 2; index <= 11; index += 1) {
      docs.set('d' + index, { id: 'd' + index, name: 'Doc ' + index, author: 'A', pages: 1, tags: ['old'], folderId: 'f1' });
    }
    const documentIds = [...docs.keys()];
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds, caps: ['organize'] });
    const targets = documentIds.map((documentId) => ({ documentId, tags: ['new'] }));
    const applied = applyChangeset(deps, scope, 'tags', targets);
    expect(applied.status).toBe('pending_review');
    expect(docs.get('d1')!.tags).toEqual(['old']);
    expect(operations.get(applied.operationId)?.status).toBe('pending_review');
    approvePendingChangeset(deps, applied.operationId);
    expect(docs.get('d1')!.tags).toEqual(['new']);
    expect(operations.get(applied.operationId)?.status).toBe('applied');
  });

  it('applies and undoes with an audit operation', () => {
    const { deps, docs, operations } = makeStore();
    const scope = new AgentScopeStore().request({ agentName: 'dsh', documentIds: ['d1'], caps: ['organize'] });
    const applied = applyChangeset(deps, scope, 'tags', [{ documentId: 'd1', tags: ['new'] }]);
    expect(docs.get('d1')!.tags).toEqual(['new']);
    expect(operations.get(applied.operationId)?.status).toBe('applied');
    const undone = undoChangeset(deps, scope, applied.operationId);
    expect(undone.restored).toBe(1);
    expect(docs.get('d1')!.tags).toEqual(['old']);
    expect(operations.get(applied.operationId)?.status).toBe('undone');
  });
});
