// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ApiClient } from '@studianda/api-client';
import type { RuntimeAdapter } from '@studianda/host';
import type { ModelApiType, ModelCatalogRecord, WebSearchConfigRecord } from '@studianda/shared';
import { WebSearchSettingsPanel } from '../src/WebSearchSettingsPanel.js';
import { publishActiveChatModelProfileId } from '../src/chat-model-selection.js';

afterEach(() => {
  cleanup();
  publishActiveChatModelProfileId('');
});

const baseConfig: WebSearchConfigRecord = {
  enabled: true,
  provider: 'deepseek',
  base_url: '',
  max_results: 8,
  send_original_question: true,
  native: false,
  has_key: true
};

type ProviderInfo = { id: string; name: string; base_url: string; api_type: ModelApiType };

function catalogFor(provider: ProviderInfo): ModelCatalogRecord {
  return {
    providers: [{ ...provider, auth_type: 'api_key', headers: {}, models: [] }],
    profiles: [{ id: 'p1', name: 'p1', provider_id: provider.id, provider_name: provider.name, base_url: provider.base_url, model: 'test-model', capabilities: ['chat'], thinking_levels: [] }],
    bindings: { chat: 'p1' }
  };
}

function setup(provider: ProviderInfo, overrides: Partial<WebSearchConfigRecord> = {}) {
  const config: WebSearchConfigRecord = { ...baseConfig, provider: 'deepseek', ...overrides };
  const saveWebSearchConfig = vi.fn(async (input: Partial<WebSearchConfigRecord>) => ({ ...config, ...input }));
  const api = {
    getWebSearchConfig: vi.fn(async () => config),
    saveWebSearchConfig,
    testWebSearch: vi.fn(async () => ({ ok: true, provider: config.provider, message: 'ok' }))
  } as unknown as ApiClient;
  const adapter = { getModelCatalog: vi.fn(async () => ({ ok: true, catalog: catalogFor(provider) })) } as unknown as RuntimeAdapter;
  render(<WebSearchSettingsPanel api={api} adapter={adapter} />);
  return { saveWebSearchConfig, api };
}

const deepseek: ProviderInfo = { id: 'deepseek', name: 'DeepSeek', base_url: 'https://api.deepseek.com', api_type: 'openai' };
const mimo: ProviderInfo = { id: 'mimo', name: 'Xiaomi MiMo Token Plan', base_url: 'https://token-plan-cn.xiaomimimo.com/v1', api_type: 'openai' };
const mimoAnthropic: ProviderInfo = { ...mimo, api_type: 'anthropic' };
const custom: ProviderInfo = { id: 'custom', name: '自定义模型', base_url: 'https://api.example.test/v1', api_type: 'openai' };

describe('WebSearchSettingsPanel 服务商与高级模式', () => {
  it('服务商只有三级选择，不再出现旧的联网方式分区与说明标签', async () => {
    setup(deepseek);
    const select = await screen.findByRole('combobox', { name: '服务商' });
    expect(Array.from(select.querySelectorAll('option')).map((item) => [item.value, item.textContent])).toEqual([
      ['deepseek', 'DeepSeek'], ['tavily', 'Tavily'], ['mimo', 'MiMo']
    ]);
    await waitFor(() => expect((screen.getByRole('checkbox', { name: /开启高级模式：由 DeepSeek 在服务端联网/ }) as HTMLInputElement).disabled).toBe(false));
    const advancedLabel = screen.getByRole('checkbox', { name: /开启高级模式：由 DeepSeek 在服务端联网/ }).closest('label');
    expect(within(advancedLabel as HTMLElement).getByRole('img', { name: '实验性功能' }).textContent).toBe('实验');
    expect(advancedLabel?.textContent).not.toContain('（实验）');
    expect(screen.queryByRole('checkbox', { name: /MiMo 在服务端联网/ })).toBeNull();
    expect(screen.queryByText(/内置助手（PI）联网方式/)).toBeNull();
    expect(screen.queryByText(/普通模式 \/ 其他 AI 应用 MCP/)).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('选择 DeepSeek 时只出现 DeepSeek 高级模式；当前会话模型不是 DeepSeek 时提示回退同一服务商普通搜索', async () => {
    const { saveWebSearchConfig } = setup(mimo, { provider: 'deepseek', native: true });
    const checkbox = await screen.findByRole('checkbox', { name: /开启高级模式：由 DeepSeek 在服务端联网/ }) as HTMLInputElement;
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('不是 DeepSeek'));
    expect(checkbox.disabled).toBe(false);
    expect(checkbox.checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: /MiMo 在服务端联网/ })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('自动回退到 DeepSeek 普通搜索');
    expect(screen.getByRole('alert').textContent).toContain('不会切换服务商');
    // 高级模式偏好仍然可以保存，不会因为当前会话模型不匹配而被迫取消。
    fireEvent.click(screen.getByRole('button', { name: '保存联网设置' }));
    await waitFor(() => expect(saveWebSearchConfig).toHaveBeenCalledWith(expect.objectContaining({ provider: 'deepseek', native: true })));
  });

  it('把服务商切换到 MiMo 后只出现 MiMo 高级模式，并提示需单独开通联网插件', async () => {
    setup(mimo, { provider: 'deepseek' });
    const select = await screen.findByRole('combobox', { name: '服务商' });
    fireEvent.change(select, { target: { value: 'mimo' } });
    const checkbox = await screen.findByRole('checkbox', { name: /开启高级模式：由 MiMo 在服务端联网/ }) as HTMLInputElement;
    expect(checkbox.disabled).toBe(false);
    expect(checkbox.checked).toBe(true);
    expect(screen.getByRole('note').textContent).toContain('MiMo 需单独开通');
    expect(screen.queryByRole('checkbox', { name: /DeepSeek 在服务端联网/ })).toBeNull();
    fireEvent.change(select, { target: { value: 'tavily' } });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: /开启高级模式/ })).toBeNull());
    expect(screen.getByText('Tavily 只提供独立搜索 API，不支持高级模式。')).toBeTruthy();
  });

  it('MiMo 在 Anthropic 协议下提示高级模式无法生效且不能回退；偏好可保存，取消勾选则不能保存', async () => {
    const { saveWebSearchConfig } = setup(mimoAnthropic, { provider: 'deepseek' });
    fireEvent.change(await screen.findByRole('combobox', { name: '服务商' }), { target: { value: 'mimo' } });
    const checkbox = await screen.findByRole('checkbox', { name: /开启高级模式：由 MiMo 在服务端联网/ }) as HTMLInputElement;
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('MiMo 官方只支持在 OpenAI Chat Completions 下使用 web_search'));
    expect(checkbox.disabled).toBe(false);
    expect(checkbox.checked).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('MiMo 没有独立的搜索 API，无法回退到普通搜索');
    fireEvent.click(screen.getByRole('button', { name: '保存联网设置' }));
    await waitFor(() => expect(saveWebSearchConfig).toHaveBeenCalledWith(expect.objectContaining({ provider: 'mimo', native: true })));
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '保存联网设置' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('MiMo 没有独立的搜索 API'));
  });

  it.each<ModelApiType>(['anthropic', 'openai-responses'])('DeepSeek 官方模型使用 %s 时也能开启高级模式并保存', async (apiType) => {
    const { saveWebSearchConfig } = setup({ ...deepseek, api_type: apiType });
    const checkbox = await screen.findByRole('checkbox', { name: /开启高级模式：由 DeepSeek 在服务端联网/ }) as HTMLInputElement;
    await waitFor(() => expect(checkbox.disabled).toBe(false));
    fireEvent.click(checkbox);
    expect(screen.getAllByText(/支持 Anthropic Messages、OpenAI Responses 与 OpenAI Chat Completions/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '保存联网设置' }));
    await waitFor(() => expect(saveWebSearchConfig).toHaveBeenCalledWith(expect.objectContaining({ provider: 'deepseek', native: true })));
  });

  it('非 DeepSeek / MiMo 的会话模型在 DeepSeek 高级模式下提示回退普通搜索', async () => {
    setup(custom, { provider: 'deepseek', native: true });
    const checkbox = await screen.findByRole('checkbox', { name: /开启高级模式：由 DeepSeek 在服务端联网/ }) as HTMLInputElement;
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('不是官方 DeepSeek / MiMo'));
    expect(checkbox.disabled).toBe(false);
    expect(checkbox.checked).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('自动回退到 DeepSeek 普通搜索');
  });

  it('Tavily 服务商不显示高级模式选框，保存时 native 为 false', async () => {
    const { saveWebSearchConfig } = setup(deepseek, { provider: 'tavily' });
    await screen.findByLabelText(/Tavily API Key/);
    expect(screen.queryByRole('checkbox', { name: /开启高级模式/ })).toBeNull();
    expect(screen.queryByText(/MiMo 在服务端联网/)).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /由 DeepSeek 在服务端联网/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '保存联网设置' }));
    await waitFor(() => expect(saveWebSearchConfig).toHaveBeenCalledWith(expect.objectContaining({ provider: 'tavily', native: false })));
  });

  it('输入框下方切换的会话模型优先于全局对话绑定，并会实时更新高级模式可用性', async () => {
    const catalog: ModelCatalogRecord = {
      providers: [
        { id: 'ds', name: 'DeepSeek', base_url: 'https://api.deepseek.com', api_type: 'openai', auth_type: 'api_key', headers: {}, models: [] },
        { id: 'mm', name: 'Xiaomi MiMo Token Plan', base_url: 'https://token-plan-cn.xiaomimimo.com/v1', api_type: 'openai', auth_type: 'api_key', headers: {}, models: [] }
      ],
      profiles: [
        { id: 'p-ds', name: 'DeepSeek · deepseek-chat', provider_id: 'ds', provider_name: 'DeepSeek', base_url: 'https://api.deepseek.com', model: 'deepseek-chat', capabilities: ['chat'], thinking_levels: [] },
        { id: 'p-mm', name: 'MiMo · mimo-v2.6-flash', provider_id: 'mm', provider_name: 'Xiaomi MiMo Token Plan', base_url: 'https://token-plan-cn.xiaomimimo.com/v1', model: 'mimo-v2.6-flash', capabilities: ['chat'], thinking_levels: [] }
      ],
      bindings: { chat: 'p-ds' }
    };
    // 全局「对话」仍绑定 DeepSeek，但问答页输入框下方已经切到 MiMo；高级模式偏好已保存。
    const config = { ...baseConfig, native: true };
    publishActiveChatModelProfileId('p-mm');
    const api = {
      getWebSearchConfig: vi.fn(async () => ({ ...config })),
      saveWebSearchConfig: vi.fn(async (input: Partial<WebSearchConfigRecord>) => ({ ...config, ...input })),
      testWebSearch: vi.fn(async () => ({ ok: true, provider: 'deepseek', message: 'ok' }))
    } as unknown as ApiClient;
    const adapter = { getModelCatalog: vi.fn(async () => ({ ok: true, catalog })) } as unknown as RuntimeAdapter;
    render(<WebSearchSettingsPanel api={api} adapter={adapter} />);
    const checkbox = await screen.findByRole('checkbox', { name: /开启高级模式：由 DeepSeek 在服务端联网/ }) as HTMLInputElement;
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('当前会话使用的模型是 Xiaomi MiMo Token Plan · mimo-v2.6-flash'));
    expect(screen.getByRole('alert').textContent).toContain('自动回退到 DeepSeek 普通搜索');
    expect(checkbox.checked).toBe(true);
    // 用户在输入框下方切回 DeepSeek：不必保存设置，设置页就应更新兼容性提示。
    act(() => { publishActiveChatModelProfileId('p-ds'); });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    // 再切回 MiMo：回退提示再次出现，高级模式偏好仍保持勾选。
    act(() => { publishActiveChatModelProfileId('p-mm'); });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('自动回退到 DeepSeek 普通搜索'));
    expect(checkbox.checked).toBe(true);
  });
});
