// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import type { ApiClient } from '@studianda/api-client';
import type { AgentPermissionEvaluateInput } from '@studianda/shared';
import { QaChatPanel } from '../src/QaChatPanel.js';
import { dismissAgentSetup, saveRuntimePreference } from '../src/agent-access/labels.js';
import { AGENT_PERMISSION_MODE_STORAGE_KEY } from '../src/agent-permissions.js';

type PiListener = (event: unknown) => void;

function makeAdapter(options: { grants?: Array<Record<string, unknown>> } = {}) {
  const piListeners = new Set<PiListener>();
  const grants = options.grants ?? [];
  const adapter = {
    getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
    getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
    getAgentConnectionState: vi.fn(async () => null),
    connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-1' })),
    promptPi: vi.fn(async () => ({ ok: true, text: '这是示例回答。' })),
    onPiUpdate: vi.fn((listener: PiListener) => {
      piListeners.add(listener);
      return () => piListeners.delete(listener);
    }),
    respondPiUi: vi.fn(async () => ({ ok: true })),
    cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
    disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
    generateSessionTitle: vi.fn(async () => ({ ok: true, title: '测试会话' })),
    listAgentGrants: vi.fn(async () => grants),
    approveAgentGrant: vi.fn(async () => ({ ok: true, message: '已批准' })),
    listAgentOcrRequests: vi.fn(async () => [])
  };
  return {
    adapter: adapter as unknown as RuntimeAdapter,
    emitPi: (event: unknown) => { for (const listener of piListeners) listener(event); }
  };
}

function makeApi(evaluate: ApiClient['evaluateAgentPermission']): ApiClient {
  return {
    getWebSearchConfig: vi.fn(async () => ({ enabled: false, has_key: false })),
    setAgentTurnContext: vi.fn(async () => ({ ok: true })),
    getChatHistory: vi.fn(async () => ({ messages: [] })),
    appendChatHistory: vi.fn(async () => ({ written: 0 })),
    evaluateAgentPermission: evaluate
  } as unknown as ApiClient;
}

beforeEach(() => {
  window.localStorage.clear();
  saveRuntimePreference('pi');
  dismissAgentSetup();
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(AGENT_PERMISSION_MODE_STORAGE_KEY);
});

describe('聊天权限模式', () => {
  it('默认手动审批；切换到自动批准/完全开放前必须阅读风险并确认，取消保持原模式', async () => {
    const { adapter } = makeAdapter();
    render(<QaChatPanel adapter={adapter} context={null} />);
    const select = await screen.findByLabelText('权限模式') as HTMLSelectElement;
    expect(select.value).toBe('manual');

    fireEvent.change(select, { target: { value: 'auto' } });
    const autoDialog = await screen.findByRole('dialog', { name: '权限模式风险确认' });
    expect(autoDialog.textContent).toContain('启用自动批准');
    expect(autoDialog.textContent).toContain('可能误判');
    expect(window.localStorage.getItem(AGENT_PERMISSION_MODE_STORAGE_KEY)).toBeNull();
    fireEvent.click(within(autoDialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '权限模式风险确认' })).toBeNull());
    expect(select.value).toBe('manual');
    expect(window.localStorage.getItem(AGENT_PERMISSION_MODE_STORAGE_KEY)).toBeNull();

    fireEvent.change(select, { target: { value: 'full' } });
    const fullDialog = await screen.findByRole('dialog', { name: '权限模式风险确认' });
    expect(fullDialog.textContent).toContain('完全开放');
    expect(fullDialog.textContent).toContain('不再逐项请求你确认');
    fireEvent.click(within(fullDialog).getByRole('button', { name: '确认完全开放' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '权限模式风险确认' })).toBeNull());
    expect(select.value).toBe('full');
    expect(window.localStorage.getItem(AGENT_PERMISSION_MODE_STORAGE_KEY)).toBe('full');

    // 切回手动审批无需风险确认。
    fireEvent.change(select, { target: { value: 'manual' } });
    await waitFor(() => expect(select.value).toBe('manual'));
    expect(window.localStorage.getItem(AGENT_PERMISSION_MODE_STORAGE_KEY)).toBe('manual');
  });

  it('手动审批不再按标题包含“读取”自动放行，而是等待用户点击', async () => {
    const { adapter, emitPi } = makeAdapter();
    render(<QaChatPanel adapter={adapter} context={null} />);
    await screen.findByLabelText('权限模式');
    emitPi({
      type: 'extension_ui_request', id: 'ui-manual', method: 'confirm',
      title: '读取文献前确认', message: '需要本次工具权限'
    });
    expect(await screen.findByRole('heading', { name: '读取文献前确认' })).toBeTruthy();
    expect(adapter.respondPiUi).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '允许（本会话免问）' }));
    await waitFor(() => expect(adapter.respondPiUi).toHaveBeenCalledWith('ui-manual', { confirmed: true }));
  });

  it('自动批准根据用户刚发的消息判断：理由充分则放行并自动续跑，无需用户再回复“已批准”', async () => {
    window.localStorage.setItem(AGENT_PERMISSION_MODE_STORAGE_KEY, 'auto');
    const evaluate = vi.fn(async (_input: AgentPermissionEvaluateInput) => ({
      ok: true, decision: 'approve' as const, reason: '已自动批准：用户要求整理本篇笔记'
    }));
    const api = makeApi(evaluate);
    const { adapter, emitPi } = makeAdapter();
    render(<QaChatPanel adapter={adapter} api={api} context={null} />);
    await screen.findByLabelText('权限模式');
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '请帮我整理这篇文献的笔记并写入' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(api.setAgentTurnContext).toHaveBeenCalled());

    emitPi({
      type: 'extension_ui_request', id: 'ui-auto-ok', method: 'confirm',
      title: '允许写入笔记？', message: '写入摘要笔记'
    });
    await waitFor(() => expect(evaluate).toHaveBeenCalledTimes(1));
    expect(evaluate.mock.calls[0]?.[0]).toMatchObject({
      userMessages: ['请帮我整理这篇文献的笔记并写入'],
      permission: { kind: 'pi', title: '允许写入笔记？' }
    });
    await waitFor(() => expect(adapter.respondPiUi).toHaveBeenCalledWith('ui-auto-ok', { confirmed: true }));
    expect(screen.queryByRole('heading', { name: '允许写入笔记？' })).toBeNull();
  });

  it('自动批准不通过时不放行：显示具体权限与不建议理由，由用户最终决定', async () => {
    window.localStorage.setItem(AGENT_PERMISSION_MODE_STORAGE_KEY, 'auto');
    const evaluate = vi.fn(async () => ({
      ok: true, decision: 'review' as const, reason: '你只要求阅读摘要，未要求运行终端命令'
    }));
    const api = makeApi(evaluate);
    const { adapter, emitPi } = makeAdapter();
    render(<QaChatPanel adapter={adapter} api={api} context={null} />);
    await screen.findByLabelText('权限模式');
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '帮我读一下摘要' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(api.setAgentTurnContext).toHaveBeenCalled());

    emitPi({
      type: 'extension_ui_request', id: 'ui-auto-review', method: 'confirm',
      title: '运行终端命令', message: '执行本地脚本'
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('未自动批准');
    expect(alert.textContent).toContain('你只要求阅读摘要，未要求运行终端命令');
    expect(alert.textContent).toContain('没有替你拒绝');
    expect(adapter.respondPiUi).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '允许（本会话免问）' }));
    await waitFor(() => expect(adapter.respondPiUi).toHaveBeenCalledWith('ui-auto-review', { confirmed: true }));
  });

  it('完全开放模式自动允许确认框，但仍保留风险提示后的用户最终控制路径', async () => {
    window.localStorage.setItem(AGENT_PERMISSION_MODE_STORAGE_KEY, 'full');
    const evaluate = vi.fn();
    const { adapter, emitPi } = makeAdapter();
    render(<QaChatPanel adapter={adapter} api={makeApi(evaluate)} context={null} />);
    await screen.findByLabelText('权限模式');
    emitPi({
      type: 'extension_ui_request', id: 'ui-full', method: 'confirm',
      title: '写入整理结果', message: '需要写入与整理'
    });
    await waitFor(() => expect(adapter.respondPiUi).toHaveBeenCalledWith('ui-full', { confirmed: true }));
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('自动批准模式对 scope 申请同样按用户要求判断；通过后直接批准，阻塞的 Agent 可继续', async () => {
    window.localStorage.setItem(AGENT_PERMISSION_MODE_STORAGE_KEY, 'auto');
    const grants: Array<Record<string, unknown>> = [];
    const evaluate = vi.fn(async () => ({
      ok: true, decision: 'approve' as const, reason: '已自动批准：用户要求写入并整理当前文献笔记'
    }));
    const api = makeApi(evaluate);
    const { adapter } = makeAdapter({ grants });
    const { rerender } = render(<QaChatPanel adapter={adapter} api={api} context={null} />);
    await screen.findByLabelText('权限模式');
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '请帮我在这篇文献里写入并整理笔记' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(api.setAgentTurnContext).toHaveBeenCalled());

    grants.push({
      id: 'grant-auto-1',
      agentName: 'pi',
      status: 'pending',
      caps: ['read', 'write'],
      projectId: null,
      documentIds: ['doc-1'],
      locator: { kind: 'document' },
      created: new Date().toISOString(),
      expiresAt: null
    });
    const approve = adapter.approveAgentGrant as ReturnType<typeof vi.fn>;
    approve.mockImplementation(async (id: unknown) => {
      const found = grants.find((grant) => grant.id === id);
      if (found) found.status = 'granted';
      return { ok: true, message: '已批准' };
    });
    rerender(
      <QaChatPanel
        adapter={adapter}
        api={api}
        context={{ documentId: 'doc-1', name: '示例文献', page: 1, quote: '' }}
      />
    );
    await waitFor(() => expect(approve).toHaveBeenCalledWith('grant-auto-1', ['read', 'write']));
    expect(evaluate).toHaveBeenCalledWith(expect.objectContaining({
      userMessages: ['请帮我在这篇文献里写入并整理笔记'],
      permission: expect.objectContaining({ kind: 'scope', caps: ['read', 'write'] })
    }));
  });

  it('原工具调用已因超时结束后，之后的批准会自动续跑，不需要用户再回复“已批准”', async () => {
    const grants: Array<Record<string, unknown>> = [{
      id: 'grant-late-1',
      agentName: 'pi',
      status: 'pending',
      caps: ['read', 'write'],
      projectId: null,
      documentIds: ['doc-1'],
      locator: { kind: 'document' },
      created: new Date().toISOString(),
      expiresAt: null
    }];
    const { adapter } = makeAdapter({ grants });
    (adapter.approveAgentGrant as ReturnType<typeof vi.fn>).mockImplementation(async (id: unknown) => {
      const found = grants.find((grant) => grant.id === id);
      if (found) found.status = 'granted';
      return { ok: true, message: '已批准' };
    });
    render(<QaChatPanel adapter={adapter} context={null} />);
    await screen.findByLabelText('权限模式');
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '请帮我整理这篇文献的笔记' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalledTimes(1));
    // 第一轮已经结束（模拟 MCP 工具超时返回 pending），此时才点批准。
    await waitFor(() => expect((adapter.promptPi as ReturnType<typeof vi.fn>).mock.calls[0]).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeTruthy());
    const allowedCards = await screen.findAllByRole('button', { name: '允许读取' });
    expect(allowedCards.length).toBeGreaterThan(0);
    fireEvent.click(allowedCards[0]!);
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalledTimes(2));
    const secondPrompt = (adapter.promptPi as ReturnType<typeof vi.fn>).mock.calls[1]?.[0] as string;
    expect(secondPrompt).toContain('【权限已批准 · 自动继续】');
    expect(secondPrompt).toContain('不要要求用户再回复“已批准”');
  });
});
