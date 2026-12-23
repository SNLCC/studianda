// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import type {
  ModelCatalogRecord,
  ModelProviderRecord,
  ModelTaskId
} from '@studianda/shared';
import { ProviderSettingsPanel } from '../src/ProviderSettingsPanel.js';
import { SettingsFeedbackProvider } from '../src/SettingsFeedback.js';

afterEach(cleanup);

function baseCatalog(): ModelCatalogRecord {
  return {
    providers: [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        base_url: 'https://api.deepseek.com',
        api_type: 'openai',
        auth_type: 'api_key',
        headers: {},
        models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat', capabilities: ['chat'] }],
        has_key: true
      }
    ],
    profiles: [],
    bindings: { chat: 'deepseek|deepseek-chat' }
  };
}

function makeAdapter(overrides: Partial<Record<string, unknown>> = {}) {
  let catalog = baseCatalog();
  const saved: ModelProviderRecord[][] = [];
  const secrets = new Map<string, string>();
  const adapter = {
    getModelCatalog: vi.fn(async () => ({ ok: true, catalog })),
    saveModelProviders: vi.fn(
      async (
        next: ModelProviderRecord[]
      ): Promise<{ ok: true; catalog: ModelCatalogRecord } | { ok: false; message?: string }> => {
      saved.push(next);
      catalog = { ...catalog, providers: next };
      return { ok: true, catalog };
      }
    ),
    setModelTask: vi.fn(async (task: ModelTaskId, profileId: string | null) => {
      catalog = {
        ...catalog,
        bindings: { ...catalog.bindings, [task]: profileId ?? undefined }
      };
      return { ok: true, catalog };
    }),
    fetchProviderModels: vi.fn(async () => ({
      ok: true,
      models: [
        { id: 'model-a', name: 'Model A', capabilities: ['chat'] },
        {
          id: 'model-b',
          name: 'Model B',
          capabilities: ['chat', 'reasoning'],
          thinking_levels: ['off', 'high']
        }
      ]
    })),
    probeModelThinkingLevels: vi.fn(async () => ({ ok: true, levels: [] })),
    setSecret: vi.fn(async (name: string, value: string) => {
      secrets.set(name, value);
      return { encryptionAvailable: true, configured: [...secrets.keys()] };
    }),
    clearSecret: vi.fn(async () => ({ encryptionAvailable: true, configured: [] })),
    ...overrides
  };
  return { adapter: adapter as unknown as RuntimeAdapter, mocks: adapter, saved, secrets };
}

function renderPanel(adapter: RuntimeAdapter): void {
  render(
    <SettingsFeedbackProvider>
      <ProviderSettingsPanel adapter={adapter} />
    </SettingsFeedbackProvider>
  );
}

describe('ProviderSettingsPanel：保存失败回滚（P0 卡死修复）', () => {
  it('保存被 Core 拒绝时回滚服务商列表，不留下幽灵条目', async () => {
    const { adapter, mocks } = makeAdapter();
    mocks.saveModelProviders.mockResolvedValueOnce({ ok: false, message: '保存失败：模拟 Core 拒绝' });
    renderPanel(adapter);
    const nameInput = (await screen.findByDisplayValue('DeepSeek')) as HTMLInputElement;
    await waitFor(() => expect((screen.getByLabelText('模型服务商') as HTMLSelectElement).value).toBe('deepseek'));
    fireEvent.change(nameInput, { target: { value: '改名失败测试' } });
    fireEvent.click(screen.getByRole('button', { name: '保存服务商' }));
    await waitFor(() => expect(mocks.saveModelProviders).toHaveBeenCalledTimes(1));
    const select = screen.getByLabelText('模型服务商') as HTMLSelectElement;
    await waitFor(() => {
      const options = Array.from(select.options).map((option) => option.textContent ?? '');
      expect(options.some((text) => text.includes('DeepSeek'))).toBe(true);
      expect(options.some((text) => text.includes('改名失败测试'))).toBe(false);
    });
    expect(select.options).toHaveLength(1);
  });
});

describe('ProviderSettingsPanel：添加服务商向导', () => {
  it('自定义服务商：弹窗内测试读取（不落库）→ 多选模型 → 一次保存并设为对话模型', async () => {
    const { adapter, mocks, saved, secrets } = makeAdapter();
    renderPanel(adapter);
    await screen.findByDisplayValue('DeepSeek');

    fireEvent.click(screen.getByRole('button', { name: '+ 添加服务商' }));
    const dialog = screen.getByRole('dialog', { name: '添加模型服务商' });
    expect(within(dialog).getByText(/第 1 步 \/ 3/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: '自定义服务商' }));
    expect(within(dialog).getByText(/第 2 步 \/ 3/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('服务商名称'), { target: { value: '我的中转服务' } });
    fireEvent.change(within(dialog).getByLabelText('Base URL'), {
      target: { value: 'https://api.example.com/v1/' }
    });
    fireEvent.change(within(dialog).getByLabelText('API Key'), { target: { value: 'sk-test-123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '测试并读取模型' }));

    await waitFor(() => expect(within(dialog).getByText(/第 3 步 \/ 3/)).toBeTruthy());
    expect(mocks.fetchProviderModels).toHaveBeenCalledWith({
      base_url: 'https://api.example.com/v1',
      api_key: 'sk-test-123',
      api_type: 'openai',
      auth_type: 'api_key',
      provider_id: 'custom-2',
      headers: {}
    });
    // 测试/读取阶段不落库、不写密钥。
    expect(mocks.saveModelProviders).not.toHaveBeenCalled();
    expect(mocks.setSecret).not.toHaveBeenCalled();

    // 多选两个模型（复选框顺序：model-a、model-b、设为对话用途）。
    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    expect(within(dialog).getByText('已选 2 个')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '完成并保存' }));

    await waitFor(() => expect(mocks.saveModelProviders).toHaveBeenCalledTimes(1));
    const added = saved[0]!.find((item) => item.id === 'custom-2');
    expect(added).toBeTruthy();
    expect(added!.name).toBe('我的中转服务');
    expect(added!.base_url).toBe('https://api.example.com/v1');
    expect(added!.models_fetched).toBe(true);
    expect(added!.models.map((model) => model.id)).toEqual(['model-a', 'model-b']);
    expect(added!.models[1]!.thinking_levels).toEqual(['off', 'high']);
    expect(secrets.get('agent.provider.custom-2.api_key')).toBe('sk-test-123');
    await waitFor(() =>
      expect(mocks.setModelTask).toHaveBeenCalledWith('chat', 'custom-2|model-a')
    );
    expect(screen.queryByRole('dialog', { name: '添加模型服务商' })).toBeNull();

    // 保存后仍可继续编辑：面板显示新服务商信息，且保留保存/读取模型/自定义模型入口。
    await waitFor(() => expect(screen.getByDisplayValue('我的中转服务')).toBeTruthy());
    expect(screen.getByDisplayValue('https://api.example.com/v1')).toBeTruthy();
    expect(screen.getByRole('button', { name: '保存服务商' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '读取模型' })).toBeTruthy();

    // 添加后还能继续加模型：自定义模型弹窗添加 extra-model → 整表保存包含 3 个模型。
    fireEvent.click(screen.getByRole('button', { name: '自定义模型' }));
    const modelDialog = screen.getByRole('dialog', { name: '添加自定义模型' });
    const modelInput = within(modelDialog).getByRole('textbox');
    fireEvent.change(modelInput, { target: { value: 'extra-model' } });
    fireEvent.click(within(modelDialog).getByRole('button', { name: '添加' }));
    await waitFor(() => expect(mocks.saveModelProviders).toHaveBeenCalledTimes(2));
    const afterAdd = saved[1]!.find((item) => item.id === 'custom-2')!;
    expect(afterAdd.models.map((model) => model.id)).toEqual(['model-a', 'model-b', 'extra-model']);
  });

  it('读取失败只在弹窗内提示，不落库也不污染列表', async () => {
    const { adapter, mocks, saved } = makeAdapter({
      fetchProviderModels: vi.fn(async () => ({ ok: false, message: '读取模型失败：HTTP 401' }))
    });
    renderPanel(adapter);
    await screen.findByDisplayValue('DeepSeek');
    fireEvent.click(screen.getByRole('button', { name: '+ 添加服务商' }));
    const dialog = screen.getByRole('dialog', { name: '添加模型服务商' });
    fireEvent.click(within(dialog).getByRole('button', { name: '自定义服务商' }));
    fireEvent.change(within(dialog).getByLabelText('服务商名称'), { target: { value: '测试端点' } });
    fireEvent.change(within(dialog).getByLabelText('Base URL'), {
      target: { value: 'https://api.example.com/v1' }
    });
    fireEvent.change(within(dialog).getByLabelText('API Key'), { target: { value: 'sk-bad' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '测试并读取模型' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('alert').textContent).toContain('读取失败')
    );
    expect(within(dialog).getByRole('alert').textContent).toContain('HTTP 401');
    expect(mocks.saveModelProviders).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
    // 仍在第 2 步，可改完重试；取消后原服务商列表不变。
    expect(within(dialog).getByText(/第 2 步 \/ 3/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog', { name: '添加模型服务商' })).toBeNull();
    expect((screen.getByLabelText('模型服务商') as HTMLSelectElement).options).toHaveLength(1);
  });

  it('添加向导不内置 OpenAI / Anthropic / OpenRouter 厂商预设，只按接口协议自定义', async () => {
    const { adapter } = makeAdapter();
    renderPanel(adapter);
    await screen.findByDisplayValue('DeepSeek');
    fireEvent.click(screen.getByRole('button', { name: '+ 添加服务商' }));
    const dialog = screen.getByRole('dialog', { name: '添加模型服务商' });
    expect(within(dialog).queryByRole('button', { name: /^OpenAI/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /^Anthropic/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /^OpenRouter/i })).toBeNull();
    expect(within(dialog).getByRole('button', { name: /^DeepSeek（已添加）/ })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /^Xiaomi MiMo https/ })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '自定义服务商' }));
    const apiTypeSelect = within(dialog).getByLabelText('API 类型') as HTMLSelectElement;
    expect(Array.from(apiTypeSelect.options).map((option) => option.textContent)).toEqual([
      'OpenAI Compatible',
      'Anthropic Messages',
      'OpenAI Responses API（支持文件输入）'
    ]);
  });

  it('跳过读取也能手动填模型 ID 保存；空 Base URL 不允许测试', async () => {
    const { adapter, mocks, saved } = makeAdapter();
    renderPanel(adapter);
    await screen.findByDisplayValue('DeepSeek');
    fireEvent.click(screen.getByRole('button', { name: '+ 添加服务商' }));
    const dialog = screen.getByRole('dialog', { name: '添加模型服务商' });
    fireEvent.click(within(dialog).getByRole('button', { name: '自定义服务商' }));
    fireEvent.change(within(dialog).getByLabelText('服务商名称'), { target: { value: '本地模型' } });
    fireEvent.change(within(dialog).getByLabelText('Base URL'), { target: { value: 'http://127.0.0.1:11434/v1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '跳过读取' }));
    await waitFor(() => expect(within(dialog).getByText(/第 3 步 \/ 3/)).toBeTruthy());
    const manualInput = within(dialog).getByLabelText('手动添加模型 ID');
    fireEvent.change(manualInput, { target: { value: 'qwen3:8b' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '添加模型' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '完成并保存' }));
    await waitFor(() => expect(mocks.saveModelProviders).toHaveBeenCalledTimes(1));
    const added = saved[0]!.find((item) => item.id === 'custom-2');
    expect(added!.models.map((model) => model.id)).toEqual(['qwen3:8b']);
    expect(mocks.fetchProviderModels).not.toHaveBeenCalled();
  });
});
