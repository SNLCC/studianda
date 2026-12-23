import { describe, expect, it } from 'vitest';
import { AGENT_OPS, listCapabilities, runAgentTool } from '../src/registry.js';
import type { AgentDeps, AgentScope, AgentStore } from '../src/types.js';

function scope(agentName: string, caps: AgentScope['caps'] = ['read']): AgentScope {
  return {
    id: 'scope-' + agentName,
    agentName,
    projectId: null,
    documentIds: [],
    page: null,
    pageEnd: null,
    locator: { kind: 'document' },
    anchorQuote: '',
    anchorRects: '',
    selection: '',
    caps,
    status: 'granted',
    created: '2026-01-01T00:00:00.000Z',
    expiresAt: null,
  };
}

describe('agent tool surface and system health', () => {
  it('system.health reports only core health fields and requires read capability', async () => {
    const result = await runAgentTool(
      { version: '9.9.9', store: {} as AgentStore } as AgentDeps,
      scope('external'),
      'system',
      'health',
      {}
    );
    expect(result).toEqual({
      ok: true,
      data: { ok: true, application: 'studianda', version: '9.9.9', api_version: 1 },
    });
    expect(JSON.stringify(result)).not.toContain('scope');

    const denied = await runAgentTool(
      { version: '9.9.9', store: {} as AgentStore } as AgentDeps,
      { ...scope('external'), caps: [] },
      'system',
      'health',
      {}
    );
    expect(denied).toMatchObject({ ok: false, error: { code: 'scope_denied' } });
    expect(listCapabilities(scope('external')).some((cap) => cap.tool === 'system' && cap.action === 'health')).toBe(true);
  });

  it('hides internal memory ops from external capabilities and execution', async () => {
    const external = scope('external', ['read', 'write', 'organize']);
    expect(AGENT_OPS.some((op) => op.tool === 'memory' && op.internal === true)).toBe(true);
    const externalCaps = listCapabilities(external);
    expect(externalCaps.some((cap) => cap.tool === 'memory')).toBe(false);
    expect(externalCaps).toEqual(
      AGENT_OPS.filter((op) => !op.internal).map((op) => ({
        tool: op.tool,
        action: op.action,
        capability: op.capability,
      }))
    );
    const denied = await runAgentTool(
      { store: {} as AgentStore, version: 'test' } as AgentDeps,
      external,
      'memory',
      'search',
      { query: 'x' }
    );
    expect(denied).toMatchObject({ ok: false, error: { code: 'unknown_action' } });
  });

  it('exposes memory actions only to built-in assistant scopes', async () => {
    const rows = [
      {
        sessionId: 's1',
        sessionTitle: 'T',
        messageId: 'm1',
        role: 'assistant',
        text: 'font note',
        created: '2026-01-01T00:00:00.000Z',
      },
    ];
    const deps = {
      version: 'test',
      store: {
        searchAssistantChatMessages: (query: string) => rows.filter((row) => row.text.includes(query)),
        listAssistantChatSessions: () => [],
        listAssistantChatMessages: () => [],
      } as unknown as AgentStore,
    } as AgentDeps;
    const expectedActions = AGENT_OPS.filter((op) => op.tool === 'memory')
      .map((op) => op.action)
      .sort();
    for (const agentName of ['pi', 'pi-workspace']) {
      const internal = scope(agentName, ['read', 'write', 'organize']);
      expect(
        listCapabilities(internal)
          .filter((cap) => cap.tool === 'memory')
          .map((cap) => cap.action)
          .sort()
      ).toEqual(expectedActions);
      const found = await runAgentTool(deps, internal, 'memory', 'search', { query: 'font' });
      expect(found.ok).toBe(true);
      if (found.ok) {
        expect(found.data).toEqual([{ ...rows[0], citation: '[[chat:s1#m1]]' }]);
      }
    }
  });
});
