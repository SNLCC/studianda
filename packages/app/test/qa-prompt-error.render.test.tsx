// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import type { ApiClient } from '@studianda/api-client';
import { QaChatPanel } from '../src/QaChatPanel.js';
import { dismissAgentSetup, saveRuntimePreference } from '../src/agent-access/labels.js';
import { getActiveChatModelProfileId, publishActiveChatModelProfileId } from '../src/chat-model-selection.js';

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
  saveRuntimePreference('pi');
  dismissAgentSetup();
});
afterEach(() => { cleanup(); publishActiveChatModelProfileId(''); });

describe('研究助手模型请求失败', () => {
  it('把思考/联网/回答/权限收进带标签的对话设置浮层', async () => {
    const adapter = {
      getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
      getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
      getAgentConnectionState: vi.fn(async () => null),
      connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-1' })),
      onPiUpdate: vi.fn(() => () => {}),
      cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
      disconnectPi: vi.fn(async () => ({ ok: true, message: '' }))
    } as unknown as RuntimeAdapter;
    render(<div className="kr-agent-page"><QaChatPanel adapter={adapter} context={null} /></div>);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    const summary = screen.getByText('对话设置');
    const details = summary.closest('details') as HTMLDetailsElement;
    expect(details.className).toContain('kr-qa__tuning');
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    await waitFor(() => expect(details.open).toBe(true));
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(details.open).toBe(false));
    fireEvent.click(summary);
    await waitFor(() => expect(details.open).toBe(true));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(details.open).toBe(false));
    expect(screen.getByText('回答')).toBeTruthy();
    expect(screen.getByText('权限')).toBeTruthy();
    expect(screen.getByLabelText('本会话回答模式')).toBeTruthy();
    expect(screen.getByLabelText('权限模式')).toBeTruthy();
  });

  it('把输入框下方选中的会话模型发布给联网设置页', async () => {
    const catalog = {
      providers: [
        { id: 'ds', name: 'DeepSeek', base_url: 'https://api.deepseek.com', api_type: 'openai', auth_type: 'api_key', headers: {}, models: [] },
        { id: 'mm', name: 'MiMo', base_url: 'https://token-plan-cn.xiaomimimo.com/v1', api_type: 'openai', auth_type: 'api_key', headers: {}, models: [] }
      ],
      profiles: [
        { id: 'p-ds', name: 'DeepSeek · deepseek-chat', provider_id: 'ds', provider_name: 'DeepSeek', base_url: 'https://api.deepseek.com', model: 'deepseek-chat', capabilities: ['chat'], thinking_levels: [] },
        { id: 'p-mm', name: 'MiMo · mimo-v2.6-flash', provider_id: 'mm', provider_name: 'MiMo', base_url: 'https://token-plan-cn.xiaomimimo.com/v1', model: 'mimo-v2.6-flash', capabilities: ['chat'], thinking_levels: [] }
      ],
      bindings: { chat: 'p-ds' }
    };
    const adapter = {
      getModelCatalog: vi.fn(async () => ({ ok: true, catalog })),
      getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
      getAgentConnectionState: vi.fn(async () => null),
      connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-1', nativeWeb: false })),
      onPiUpdate: vi.fn(() => () => {}),
      cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
      disconnectPi: vi.fn(async () => ({ ok: true, message: '' }))
    } as unknown as RuntimeAdapter;
    render(<div className="kr-agent-page"><QaChatPanel adapter={adapter} context={null} /></div>);
    await waitFor(() => expect(getActiveChatModelProfileId()).toBe('p-ds'));
    fireEvent.change(screen.getByLabelText('当前会话模型'), { target: { value: 'p-mm' } });
    await waitFor(() => expect(getActiveChatModelProfileId()).toBe('p-mm'));
  });

  it('从 DeepSeek 切到 MiMo 后立即提示并回退同一服务商普通搜索，提示可关闭', async () => {
    const catalog = {
      providers: [
        { id: 'ds', name: 'DeepSeek', base_url: 'https://api.deepseek.com', api_type: 'openai', auth_type: 'api_key', headers: {}, models: [] },
        { id: 'mm', name: 'MiMo', base_url: 'https://token-plan-cn.xiaomimimo.com/v1', api_type: 'openai', auth_type: 'api_key', headers: {}, models: [] }
      ],
      profiles: [
        { id: 'p-ds', name: 'DeepSeek · deepseek-chat', provider_id: 'ds', provider_name: 'DeepSeek', base_url: 'https://api.deepseek.com', model: 'deepseek-chat', capabilities: ['chat'], thinking_levels: [] },
        { id: 'p-mm', name: 'MiMo · mimo-v2.6-flash', provider_id: 'mm', provider_name: 'MiMo', base_url: 'https://token-plan-cn.xiaomimimo.com/v1', model: 'mimo-v2.6-flash', capabilities: ['chat'], thinking_levels: [] }
      ],
      bindings: { chat: 'p-ds' }
    };
    const setAgentTurnContext = vi.fn(async () => ({ ok: true }));
    const api = {
      getWebSearchConfig: vi.fn(async () => ({ enabled: true, provider: 'deepseek', base_url: '', max_results: 8, send_original_question: true, native: true, has_key: true })),
      getChatHistory: vi.fn(async () => ({ messages: [] })),
      appendChatHistory: vi.fn(async () => ({ ok: true })),
      setAgentTurnContext
    } as unknown as ApiClient;
    const adapter = {
      getModelCatalog: vi.fn(async () => ({ ok: true, catalog })),
      getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
      getAgentConnectionState: vi.fn(async () => null),
      connectPi: vi.fn(async (_sessionId?: string, modelProfileId?: string) => ({ ok: true, message: '已连接', sessionId: 'sess-1', nativeWeb: !modelProfileId || modelProfileId === 'p-ds' })),
      promptPi: vi.fn(async () => ({ ok: true, text: 'ok' })),
      onPiUpdate: vi.fn(() => () => {}),
      cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
      disconnectPi: vi.fn(async () => ({ ok: true, message: '' }))
    } as unknown as RuntimeAdapter;
    render(<div className="kr-agent-page"><QaChatPanel adapter={adapter} api={api} context={null} /></div>);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('当前会话模型'), { target: { value: 'p-mm' } });
    const warning = await screen.findByRole('alert');
    expect(warning.textContent).toContain('高级模式未生效');
    expect(warning.textContent).toContain('MiMo · mimo-v2.6-flash');
    expect(warning.textContent).toContain('自动回退到 DeepSeek 普通搜索');
    expect(warning.textContent).toContain('仍使用所选 DeepSeek 服务商，不切换服务商');
    // 回退到同一服务商的普通搜索后，本会话联网控制仍然可用。
    expect(screen.getByLabelText('本会话联网')).toBeTruthy();
    // 没有发送消息，因此未触发任何搜索/模型调用。
    expect(adapter.promptPi).not.toHaveBeenCalled();
    // 提示可以关闭；切回兼容模型再切回 MiMo 后重新提示。
    fireEvent.click(screen.getByRole('button', { name: '关闭高级模式提示' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    const modelSelect = screen.getByLabelText('当前会话模型');
    fireEvent.change(modelSelect, { target: { value: 'p-ds' } });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    fireEvent.change(modelSelect, { target: { value: 'p-mm' } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('自动回退到 DeepSeek 普通搜索'));
    // 发送时按普通搜索指令与 turn-context 回退；不会传 nativeWeb 选项给 PI。
    fireEvent.change(document.querySelector('.kr-qa__input') as HTMLTextAreaElement, { target: { value: '你好' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalledTimes(1));
    const promptCall = (adapter.promptPi as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]!;
    expect(String(promptCall[0])).toContain('web.search');
    expect(String(promptCall[0])).toContain('[[cite:<anchorId>]]');
    expect(promptCall[2]).toBeUndefined();
    expect(setAgentTurnContext).toHaveBeenCalledWith(expect.objectContaining({ searchEnabled: true, nativeWeb: false }));
  });

  it('当前连接未启用高级模式但配置了同一服务商普通搜索 Key 时，提示已回退且联网可用', async () => {
    const config = { enabled: true, provider: 'deepseek', base_url: '', max_results: 8, send_original_question: true, native: true, has_key: true };
    const api = {
      getWebSearchConfig: vi.fn(async () => config),
      getChatHistory: vi.fn(async () => ({ messages: [] })),
      appendChatHistory: vi.fn(async () => ({ ok: true }))
    } as unknown as ApiClient;
    const adapter = {
      getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
      getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
      getAgentConnectionState: vi.fn(async () => null),
      connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-1', nativeWeb: false })),
      onPiUpdate: vi.fn(() => () => {}),
      cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
      disconnectPi: vi.fn(async () => ({ ok: true, message: '' }))
    } as unknown as RuntimeAdapter;
    render(<div className="kr-agent-page"><QaChatPanel adapter={adapter} api={api} context={null} /></div>);
    const warning = await screen.findByRole('alert');
    expect(warning.textContent).toContain('高级模式未生效');
    expect(warning.textContent).toContain('DeepSeek 服务端联网');
    expect(warning.textContent).toContain('已自动回退到 DeepSeek 普通搜索');
    expect(screen.getByLabelText('本会话联网')).toBeTruthy();
  });

  it('显示服务端错误，不把失败误报为“只调用工具”或做引用核验', async () => {
    const adapter = {
      getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
      getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
      getAgentConnectionState: vi.fn(async () => null),
      connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-1' })),
      promptPi: vi.fn(async () => ({ ok: false, message: '模型服务请求失败：404 Not Found' })),
      onPiUpdate: vi.fn(() => () => {}),
      cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
      disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
      generateSessionTitle: vi.fn(async () => ({ ok: true, title: '测试会话' }))
    } as unknown as RuntimeAdapter;
    render(<div className="kr-agent-page"><QaChatPanel adapter={adapter} context={null} /></div>);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '验证错误提示' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(screen.getByText(/模型服务请求失败：404 Not Found/)).toBeTruthy());
    expect(screen.queryByText(/本轮模型只返回了内部标记/)).toBeNull();
    expect(screen.queryByText(/引用核验/)).toBeNull();
    expect(adapter.promptPi).toHaveBeenCalledTimes(1);
  });
});
