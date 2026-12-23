import type { AgentCap, AgentScope, AgentScopeRepository, ScopeLocator } from '@studianda/agent-core';
import type { Store } from '../store.js';

function capsOf(values: string[]): AgentCap[] {
  return values.filter((value): value is AgentCap => value === 'read' || value === 'write' || value === 'organize');
}

function locatorOf(raw: string, page: number | null, pageEnd: number | null): ScopeLocator {
  try {
    const parsed = JSON.parse(raw) as ScopeLocator;
    if (parsed && typeof parsed === 'object' && typeof (parsed as { kind?: unknown }).kind === 'string') return parsed;
  } catch {
    // fall through
  }
  return page !== null ? { kind: 'pages', start: page, end: pageEnd ?? page } : { kind: 'document' };
}

/**
 * Core 侧的 scope 持久化适配器。
 * agent-core 只认识 AgentScopeRepository；这里才接触 SQLite，宿主（Electron / DSH）不需要知道存储细节。
 */
export function createStoreAgentScopeRepository(store: Store): AgentScopeRepository {
  return {
    get(agentName) {
      const row = store.getAgentGrant(agentName);
      if (!row) return null;
      return {
        id: row.id,
        agentName: row.agentName,
        projectId: row.projectId,
        documentIds: row.documentIds,
        page: row.page,
        pageEnd: row.pageEnd,
        locator: locatorOf(row.locatorJson, row.page, row.pageEnd),
        anchorQuote: row.anchorQuote,
        anchorRects: row.anchorRects,
        selection: row.selection,
        caps: capsOf(row.caps),
        status: row.kind === 'pending' ? 'pending' : 'granted',
        created: row.created,
        expiresAt: row.expiresAt,
      };
    },
    save(scope: AgentScope) {
      store.upsertAgentGrant({
        id: scope.id,
        agentName: scope.agentName,
        kind: scope.status,
        projectId: scope.projectId,
        documentIds: scope.documentIds,
        page: scope.page,
        pageEnd: scope.pageEnd,
        locatorJson: JSON.stringify(scope.locator),
        anchorQuote: scope.anchorQuote,
        anchorRects: scope.anchorRects,
        selection: scope.selection,
        caps: scope.caps,
        created: scope.created,
        expiresAt: scope.expiresAt,
      });
    },
    delete(agentName) { return store.deleteAgentGrant(agentName); },
    list() {
      return store.listAgentGrants().map((row) => ({
        id: row.id,
        agentName: row.agentName,
        projectId: row.projectId,
        documentIds: row.documentIds,
        page: row.page,
        pageEnd: row.pageEnd,
        locator: locatorOf(row.locatorJson, row.page, row.pageEnd),
        anchorQuote: row.anchorQuote,
        anchorRects: row.anchorRects,
        selection: row.selection,
        caps: capsOf(row.caps),
        status: row.kind === 'pending' ? 'pending' : 'granted',
        created: row.created,
        expiresAt: row.expiresAt,
      }));
    },
    pruneExpired(now) { return store.pruneAgentGrants(now); },
  };
}
