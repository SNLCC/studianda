import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_OPS, listCapabilities, runAgentTool, type AgentOp } from '../../agent-core/src/registry.js';
import type { AgentScope } from '../../agent-core/src/types.js';
import { FILES_ACTIONS, FILES_TOOL } from '../src/files.js';
import { handleRpc } from '../src/mcp.js';
import {
  BRIDGE_LOCAL_TOOL_NAMES,
  BRIDGE_TOOLS,
  CAPABILITIES_ACTIONS,
  MEMORY_ACTIONS,
  MEMORY_TOOL,
  SCOPE_ACTIONS,
  SYSTEM_ACTIONS,
  TASK_ACTIONS,
  TASK_TOOL,
  WEB_ACTIONS,
  callBridgeTool,
  type BridgeDeps,
} from '../src/tools.js';
import { TYPESET_ACTIONS, TYPESET_TOOL } from '../src/typeset.js';
import { WORD_ADDIN_ACTIONS, WORD_ADDIN_TOOL } from '../src/word-addin.js';

/**
 * Agent 工具覆盖门禁（check:agent-coverage）。
 *
 * 单一真相：
 * - 通过 Core `/agent/tools` 执行的工具 action 由 bridge 声明的 inputSchema.action.enum 与
 *   Core `AGENT_OPS` 双向比对，不维护手写 registry.json 或映射副本（旧设计在此架构下必然腐化）；
 * - bridge 本地实现的工具由 BRIDGE_LOCAL_TOOL_NAMES 显式白名单列出，并逐个 action 验证不会误转发 Core；
 * - 内置助手专属工具（memory / jobs / files）同时校验 capabilities 与 MCP tools/list、tools/call 的可见面。
 */

interface ToolDeclaration {
  name: string;
  description: string;
  inputSchema: {
    properties?: {
      action?: { enum?: readonly string[] };
    };
  };
}

const declaredTools = [
  ...(BRIDGE_TOOLS as unknown as ToolDeclaration[]),
  FILES_TOOL as unknown as ToolDeclaration,
  MEMORY_TOOL as unknown as ToolDeclaration,
  TASK_TOOL as unknown as ToolDeclaration,
];
const localNames = new Set<string>(BRIDGE_LOCAL_TOOL_NAMES);

const LOCAL_ACTION_ENUMS: Record<string, readonly string[]> = {
  scope: SCOPE_ACTIONS,
  capabilities: CAPABILITIES_ACTIONS,
  web: WEB_ACTIONS,
  jobs: TASK_ACTIONS,
  files: FILES_ACTIONS,
  word_addin: WORD_ADDIN_ACTIONS,
  typeset: TYPESET_ACTIONS,
};

function actionsOf(tool: ToolDeclaration): string[] {
  const values = tool.inputSchema?.properties?.action?.enum;
  if (!Array.isArray(values)) throw new Error('missing action enum on tool: ' + tool.name);
  return [...values];
}

function createFakeClient() {
  const calls: Array<{ method: string; route: string; body?: unknown }> = [];
  const client = {
    request: async (method: string, route: string, body?: unknown) => {
      calls.push({ method, route, body });
      return fakeResponse(method, route);
    },
  };
  return { client, calls };
}

function fakeResponse(method: string, route: string) {
  if (route.startsWith('/agent/scope/request')) {
    return { status: 200, data: { status: 'granted', scope: { status: 'granted', caps: ['read'] } } };
  }
  if (route.startsWith('/agent/scope?')) {
    return { status: 200, data: { status: 'granted', scope: { status: 'granted', caps: ['read', 'write', 'organize'] } } };
  }
  if (route === '/agent/scope/revoke') return { status: 200, data: { revoked: true } };
  if (route.startsWith('/agent/capabilities')) return { status: 200, data: { capabilities: [] } };
  if (route === '/agent/web/search') return { status: 200, data: { ok: true, data: { results: [] } } };
  if (route === '/agent/web/fetch') return { status: 200, data: { ok: true, data: { url: 'https://example.com/' } } };
  if (route === '/agent/tools') return { status: 200, data: { ok: true, data: { ok: true } } };
  if (route.startsWith('/agent/tasks')) return { status: 200, data: { ok: true, tasks: [] } };
  if (route === '/agent/ocr-attachment') return { status: 200, data: { ok: true, pages: [] } };
  if (route === '/health') {
    return { status: 200, data: { application: 'studianda', version: 'test', api_version: 1, closing: false } };
  }
  if (route === '/typeset/templates/import') return { status: 200, data: { template: { id: 'tpl-1' } } };
  if (route === '/typeset/templates') return { status: 200, data: { templates: [] } };
  if (route === '/typeset/profiles/extract') {
    return { status: 200, data: { profile: { schemaVersion: 1, warnings: [] }, settings: {} } };
  }
  if (route === '/typeset/profiles/import') return { status: 200, data: { saved: { id: 'p1' } } };
  if (route === '/typeset/profiles' && method === 'GET') return { status: 200, data: { profiles: [{ id: 'p1', name: 'n' }] } };
  if (route === '/typeset/profiles' && method === 'POST') return { status: 200, data: { saved: { id: 'p1' } } };
  if (route.startsWith('/typeset/profiles/')) return { status: 200, data: { ok: true } };
  if (route === '/citation-styles') return { status: 200, data: { styles: [] } };
  if (route === '/word-addin/actions') return { status: 200, data: { id: 'action-1' } };
  if (route === '/settings') return { status: 200, data: {} };
  return { status: 200, data: { ok: true } };
}

function localArgs(tool: string, action: string): Record<string, unknown> {
  if (tool === 'scope') return { action, documentIds: ['d1'], caps: ['read'] };
  if (tool === 'capabilities') return { action };
  if (tool === 'web') {
    return action === 'fetch' ? { action, url: 'https://example.com/page' } : { action, queries: ['x'] };
  }
  if (tool === 'jobs') {
    if (action === 'start') return { action, prompt: 'background task' };
    if (action === 'list') return { action };
    return { action, taskId: 'task-1' };
  }
  if (tool === 'files') {
    if (action === 'ocr') return { action, root: 'attachments', path: 'att-1/scan.pdf', page: 1 };
    if (action === 'list') return { action };
    if (action === 'read') return { action, path: 'note.md' };
    if (action === 'search') return { action, path: '.', query: 'needle' };
    return { action, path: 'draft.md', content: 'draft' };
  }
  return {
    action,
    id: 'id-1',
    path: 'C:\\tmp\\fixture.docx',
    name: 'fixture',
    fileName: 'fixture.docx',
    base64: Buffer.from('fixture-bytes').toString('base64'),
    csl: '<style xmlns="http://purl.org/net/xbiblio/csl"/>',
    styleId: 'style-1',
    locale: 'en-US',
    abbreviations: [{ full: 'Journal', abbreviation: 'J.' }],
    profileId: 'p1',
    profile: { schemaVersion: 1, name: 'fixture' },
  };
}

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

describe('agent tool coverage gate', () => {
  it('declares unique tools with explicit action enums and partitions bridge-local tools', () => {
    const names = declaredTools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(Object.keys(LOCAL_ACTION_ENUMS).sort()).toEqual([...BRIDGE_LOCAL_TOOL_NAMES].sort());
    expect(names).toEqual(expect.arrayContaining([...BRIDGE_LOCAL_TOOL_NAMES]));
    for (const tool of declaredTools) {
      const actions = actionsOf(tool);
      expect(actions.length, tool.name).toBeGreaterThan(0);
      expect(new Set(actions).size, tool.name).toBe(actions.length);
      if (localNames.has(tool.name)) {
        expect(actions, tool.name).toEqual([...LOCAL_ACTION_ENUMS[tool.name]!]);
      }
    }
    expect(actionsOf(declaredTools.find((tool) => tool.name === 'system')!)).toEqual([...SYSTEM_ACTIONS]);
  });

  it('aligns every Core-forwarded bridge action with AGENT_OPS in both directions', () => {
    const forwarded = declaredTools.filter((tool) => !localNames.has(tool.name));
    expect(forwarded.map((tool) => tool.name).sort()).toEqual([...new Set(AGENT_OPS.map((op) => op.tool))].sort());
    for (const tool of forwarded) {
      const declaredActions = actionsOf(tool).sort();
      const coreActions = AGENT_OPS.filter((op) => op.tool === tool.name)
        .map((op) => op.action)
        .sort();
      expect(coreActions, tool.name).toEqual(declaredActions);
    }
  });

  it('keeps AGENT_OPS unique, capability-valid and runnable', () => {
    const allowedCaps = new Set(['read', 'write', 'organize']);
    const keys = AGENT_OPS.map((op) => op.tool + '.' + op.action);
    expect(new Set(keys).size).toBe(keys.length);
    for (const op of AGENT_OPS) {
      expect(allowedCaps.has(op.capability), op.tool + '.' + op.action).toBe(true);
      expect(typeof op.run, op.tool + '.' + op.action).toBe('function');
    }
  });

  it('forwards every Core-backed action to POST /agent/tools', async () => {
    for (const tool of declaredTools.filter((item) => !localNames.has(item.name))) {
      for (const action of actionsOf(tool)) {
        const { client, calls } = createFakeClient();
        const result = await callBridgeTool(tool.name, { action }, {
          client: client as unknown as BridgeDeps['client'],
          agentName: 'coverage',
        });
        expect(result.isError, tool.name + '.' + action).toBeFalsy();
        const forwarded = calls.filter((call) => call.route === '/agent/tools');
        expect(forwarded, tool.name + '.' + action).toHaveLength(1);
        expect(forwarded[0]?.body).toMatchObject({ agentName: 'coverage', tool: tool.name, action });
      }
    }
  });

  it('handles every bridge-local action without forwarding to Core /agent/tools', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'agent-coverage-'));
    try {
      const workspace = path.join(root, 'workspace');
      const attachmentsDir = path.join(root, 'attachments');
      mkdirSync(workspace, { recursive: true });
      mkdirSync(path.join(attachmentsDir, 'att-1'), { recursive: true });
      writeFileSync(path.join(workspace, 'note.md'), 'needle here\nsecond line', 'utf8');
      writeFileSync(path.join(attachmentsDir, 'att-1', 'scan.pdf'), '%PDF-1.4 fixture', 'utf8');
      writeFileSync(
        path.join(attachmentsDir, 'index.json'),
        JSON.stringify([{ id: 'att-1', fileName: 'scan.pdf', kind: 'pdf', size: 17, sessionId: 'session-1' }]),
        'utf8'
      );
      for (const tool of declaredTools.filter((item) => localNames.has(item.name))) {
        for (const action of actionsOf(tool)) {
          const { client, calls } = createFakeClient();
          const deps: BridgeDeps = {
            client: client as unknown as BridgeDeps['client'],
            agentName: 'pi',
            internal: true,
            workspace,
            attachmentsDir,
            sessionId: 'session-1',
          } as BridgeDeps;
          const result = await callBridgeTool(tool.name, localArgs(tool.name, action), deps);
          expect(result.isError, tool.name + '.' + action + ': ' + result.content[0]?.text).toBeFalsy();
          expect(
            calls.some((call) => call.route === '/agent/tools'),
            tool.name + '.' + action
          ).toBe(false);
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects actions outside a bridge-local tool enum without touching Core', async () => {
    for (const tool of Object.keys(LOCAL_ACTION_ENUMS)) {
      const { client, calls } = createFakeClient();
      const result = await callBridgeTool(tool, { action: '__undeclared__' }, {
        client: client as unknown as BridgeDeps['client'],
        agentName: 'pi',
      });
      expect(result.isError, tool).toBe(true);
      expect(calls.some((call) => call.route === '/agent/tools'), tool).toBe(false);
    }
  });

  it('exposes internal tools only on internal bridges and enforces the same surface for tools/call', async () => {
    const { client } = createFakeClient();
    const bridgeClient = client as unknown as BridgeDeps['client'];
    const listTools = async (deps: BridgeDeps) => {
      const response = await handleRpc({ id: 1, method: 'tools/list' }, deps);
      return (response as { result: { tools: Array<{ name: string }> } }).result.tools.map((tool) => tool.name);
    };
    const publicNames = BRIDGE_TOOLS.map((tool) => tool.name);
    expect(await listTools({ client: bridgeClient, agentName: 'external' })).toEqual(publicNames);
    // 外部宿主即使误传 workspace，也不能看到内置助手专用的 files。
    expect(await listTools({ client: bridgeClient, agentName: 'external', workspace: 'C:\\ws' })).toEqual(publicNames);
    expect(publicNames).not.toContain('memory');
    expect(publicNames).not.toContain('jobs');
    expect(publicNames).not.toContain('files');

    const internalNoWorkspace = await listTools({ client: bridgeClient, agentName: 'pi', internal: true });
    expect(internalNoWorkspace).toEqual(expect.arrayContaining(['memory', 'jobs']));
    expect(internalNoWorkspace).not.toContain('files');
    const internal = await listTools({ client: bridgeClient, agentName: 'pi', internal: true, workspace: 'C:\\ws' });
    expect(new Set(internal)).toEqual(new Set(declaredTools.map((tool) => tool.name)));
    expect(internal).toHaveLength(declaredTools.length);

    const deniedMemory = await handleRpc(
      { id: 2, method: 'tools/call', params: { name: 'memory', arguments: { action: 'search', query: 'x' } } },
      { client: bridgeClient, agentName: 'external' }
    );
    expect(deniedMemory).toMatchObject({ error: { code: -32602 } });

    const deniedFilesFake = createFakeClient();
    const deniedFiles = await handleRpc(
      { id: 3, method: 'tools/call', params: { name: 'files', arguments: { action: 'list' } } },
      { client: deniedFilesFake.client as unknown as BridgeDeps['client'], agentName: 'pi', internal: true }
    );
    expect(deniedFiles).toMatchObject({ error: { code: -32602 } });
    expect(deniedFilesFake.calls).toHaveLength(0);

    const internalFake = createFakeClient();
    const internalResult = await handleRpc(
      { id: 4, method: 'tools/call', params: { name: 'memory', arguments: { action: 'search', query: 'x' } } },
      { client: internalFake.client as unknown as BridgeDeps['client'], agentName: 'pi', internal: true }
    );
    expect(internalResult).toMatchObject({ id: 4, result: { isError: false } });
    expect(internalFake.calls.filter((call) => call.route === '/agent/tools')).toHaveLength(1);
  });

  it('keeps internal Core ops out of external capabilities and execution', async () => {
    const externalCaps = listCapabilities(scope('external', ['read', 'write', 'organize']));
    expect(externalCaps.some((cap) => cap.tool === 'memory')).toBe(false);
    expect(externalCaps).toEqual(
      AGENT_OPS.filter((op) => !op.internal).map((op) => ({
        tool: op.tool,
        action: op.action,
        capability: op.capability,
      }))
    );
    const internalCaps = listCapabilities(scope('pi', ['read', 'write', 'organize']));
    expect(internalCaps.some((cap) => cap.tool === 'memory' && cap.action === 'search')).toBe(true);
    const denied = await runAgentTool(
      { version: 'test', store: {} } as never,
      scope('external'),
      'memory',
      'search',
      { query: 'x' }
    );
    expect(denied).toMatchObject({ ok: false, error: { code: 'unknown_action' } });
  });

  it('keeps high-risk domains covered and mutations capability-gated from AGENT_OPS', () => {
    const byTool = new Map<string, AgentOp[]>();
    for (const op of AGENT_OPS) {
      const list = byTool.get(op.tool) ?? [];
      list.push(op);
      byTool.set(op.tool, list);
    }
    for (const tool of ['library', 'workspace', 'notes', 'annotations', 'reading', 'compute', 'structure', 'system', 'memory']) {
      expect(byTool.get(tool)?.some((op) => op.capability === 'read'), tool).toBe(true);
    }
    for (const tool of ['notes', 'annotations', 'organize', 'reading', 'compute', 'structure']) {
      expect(
        byTool.get(tool)?.some((op) => op.capability === 'write' || op.capability === 'organize'),
        tool
      ).toBe(true);
    }
    for (const tool of ['library', 'workspace', 'system', 'memory']) {
      expect(byTool.get(tool)?.every((op) => op.capability === 'read'), tool).toBe(true);
    }
  });
});
