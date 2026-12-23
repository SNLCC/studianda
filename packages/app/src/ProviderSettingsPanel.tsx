/**
 * 设置 → 模型服务：服务商注册表 + 用途分配。
 *
 * 交互原则：少解释、少占空间；先填 Key 再读取模型，模型由用户从下拉框选择启用。
 * 能力用原创小图标表示（对话/视觉/语音/推理/向量），点击切换；「全模态」一次勾三项。
 * 密钥只经宿主加密保存（agent.provider.<id>.api_key），界面只显示「已保存/未保存」。
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { RuntimeAdapter } from '@studianda/host';
import type {
  ModelCapability,
  ModelApiType,
  ModelCatalogRecord,
  ModelProviderModelRecord,
  ModelProviderRecord,
  ModelTaskId
} from '@studianda/shared';
import { persistHostSecretChanges } from './host-secrets.js';
import { useSettingsFeedback } from './SettingsFeedback.js';

type FetchedModel = {
  id: string;
  name: string;
  capabilities?: ModelCapability[];
  thinking_levels?: string[];
};

const THINKING_LEVEL_IDS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

const THINKING_LABELS: Record<string, string> = {
  off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高'
};

const CAPABILITIES: Array<{ id: ModelCapability; label: string }> = [
  { id: 'chat', label: '对话' },
  { id: 'vision', label: '视觉' },
  { id: 'audio', label: '语音' },
  { id: 'reasoning', label: '推理' },
  { id: 'embedding', label: '向量' }
];

const TASKS: Array<{
  id: ModelTaskId;
  label: string;
  capability: ModelCapability;
  hint: string;
}> = [
  {
    id: 'chat',
    label: '对话',
    capability: 'chat',
    hint: '问答页与研究助手的默认模型；切换后下一条消息生效。'
  },
  {
    id: 'translation',
    label: '翻译',
    capability: 'chat',
    hint: '只发送已识别的页文字、标题与目标语言。'
  },
  {
    id: 'vision',
    label: '整页识别',
    capability: 'vision',
    hint: '「PDF 与文字识别」选择「模型视觉识别」时使用，发送整页图像。'
  },
  {
    id: 'region',
    label: '选区识别',
    capability: 'vision',
    hint: '框选批注/框选提问使用，发送选区图像；只在「PDF 与文字识别 → 选区识别」选「自动」时生效（选 DeepSeek OCR 时忽略此模型）；未指定时用本机 Tesseract，不会走 MinerU。'
  },
  {
    id: 'audio',
    label: '语音',
    capability: 'audio',
    hint: '语音转写/合成预留，当前版本还没有语音入口；选择会保存。'
  },
  {
    id: 'safety',
    label: '安全审核',
    capability: 'chat',
    hint: '本机规则命中后的内容安全复核模型（用于内置助手对话、机器译文与 AI 写入的笔记/批注；需自行配置模型端点，应用不内置；如本地部署的 Qwen3Guard/ShieldLM）。未指定时使用业务服务商的 moderation，不可用再用该业务模型做语义复核；绑定后与 moderation 同时复核。'
  }
];

const PRESETS: ModelProviderRecord[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    base_url: 'https://api.deepseek.com',
    api_type: 'openai',
    auth_type: 'api_key',
    headers: {},
    models: []
  },
  {
    id: 'mimo',
    name: 'Xiaomi MiMo',
    base_url: 'https://api.xiaomimimo.com/v1',
    api_type: 'openai',
    auth_type: 'api_key',
    headers: {},
    models: []
  },
  {
    id: 'mimo-plan',
    name: 'Xiaomi MiMo Token Plan',
    base_url: 'https://token-plan-cn.xiaomimimo.com/v1',
    api_type: 'openai',
    auth_type: 'plan',
    headers: {},
    models: []
  },
  {
    id: 'ollama',
    name: 'Ollama（本机）',
    base_url: 'http://127.0.0.1:11434/v1',
    api_type: 'openai',
    auth_type: 'api_key',
    headers: {},
    models: []
  }
];

/** 添加服务商向导的草稿（只在弹窗里存活，点「完成并保存」之前不落库）。 */
interface ProviderWizardDraft {
  /** 预设 id；自定义服务商为 'custom'（真正保存时再生成不冲突的 custom-N）。 */
  sourceId: string;
  name: string;
  baseUrl: string;
  apiType: ModelApiType;
  authType: 'api_key' | 'plan';
  apiKey: string;
  headers: Record<string, string>;
}

function secretName(providerId: string): string {
  return 'agent.provider.' + providerId + '.api_key';
}

/** 给自定义服务商找一个未被占用的 id（与已有/预设/草稿都不冲突）。 */
function nextCustomProviderId(providers: readonly ModelProviderRecord[]): string {
  let index = providers.length + 1;
  let id = 'custom-' + index;
  while (providers.some((item) => item.id === id)) {
    index += 1;
    id = 'custom-' + index;
  }
  return id;
}

/** 读取不到官方档位时的保守回退：只有支持推理的模型才有档位。 */
function fallbackThinkingLevels(capabilities: ModelCapability[]): string[] | undefined {
  return capabilities.includes('reasoning') ? ['off', 'low', 'medium', 'high'] : undefined;
}

function inferCapabilities(id: string): ModelCapability[] {
  const value = id.toLowerCase();
  if (/embed/.test(value)) return ['embedding'];
  if (/asr|tts|whisper|audio|speech/.test(value)) return ['audio'];
  if (/^mimo-v2\.6/.test(value)) return ['chat', 'vision', 'reasoning'];
  if (/^deepseek-flash/.test(value)) return ['chat', 'vision', 'reasoning'];
  if (/^deepseek-v4-pro/.test(value)) return ['chat', 'reasoning'];
  if (/vision|vl|image|omni|multimodal|flash/.test(value)) return ['chat', 'vision'];
  if (/reason|r1|thinking|pro/.test(value)) return ['chat', 'reasoning'];
  return ['chat'];
}

function CapabilityIcon({ kind }: { kind: ModelCapability | 'modal' }): JSX.Element {
  const common = { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (kind === 'chat') {
    return (
      <svg {...common}>
        <path d="M3 3.8h10v6.4H7.2L4.2 12.8v-2.6H3z" />
        <path d="M5.5 6.3h5M5.5 8.3h3" />
      </svg>
    );
  }
  if (kind === 'vision') {
    return (
      <svg {...common}>
        <path d="M1.8 8s2.2-3.6 6.2-3.6S14.2 8 14.2 8s-2.2 3.6-6.2 3.6S1.8 8 1.8 8z" />
        <circle cx="8" cy="8" r="1.7" />
      </svg>
    );
  }
  if (kind === 'audio') {
    return (
      <svg {...common}>
        <path d="M2.4 6.4v3.2M5.1 4.6v6.8M7.9 3.4v9.2M10.7 5.2v5.6M13.4 6.8v2.4" />
      </svg>
    );
  }
  if (kind === 'reasoning') {
    return (
      <svg {...common}>
        <path d="M8 2.2v2.1M8 11.7v2.1M2.2 8h2.1M11.7 8h2.1M3.9 3.9l1.5 1.5M10.6 10.6l1.5 1.5M12.1 3.9l-1.5 1.5M5.4 10.6l-1.5 1.5" />
        <circle cx="8" cy="8" r="2" />
      </svg>
    );
  }
  if (kind === 'embedding') {
    return (
      <svg {...common}>
        <circle cx="4" cy="4" r=".9" /><circle cx="8" cy="4" r=".9" /><circle cx="12" cy="4" r=".9" />
        <circle cx="4" cy="8" r=".9" /><circle cx="8" cy="8" r=".9" /><circle cx="12" cy="8" r=".9" />
        <circle cx="4" cy="12" r=".9" /><circle cx="8" cy="12" r=".9" /><circle cx="12" cy="12" r=".9" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="2.2" y="5" width="8.4" height="8.4" rx="1.4" />
      <path d="M5.4 5V3.6A1.4 1.4 0 0 1 6.8 2.2h6.4A1.4 1.4 0 0 1 14.6 3.6v6.4a1.4 1.4 0 0 1-1.4 1.4H11.8" />
    </svg>
  );
}

export function ProviderSettingsPanel({ adapter }: { adapter: RuntimeAdapter }): JSX.Element {
  const { notify } = useSettingsFeedback();
  const [providers, setProviders] = useState<ModelProviderRecord[]>([]);
  const providersRef = useRef<ModelProviderRecord[]>([]);
  const [bindings, setBindings] = useState<Partial<Record<ModelTaskId, string>>>({});
  const [available, setAvailable] = useState<Record<string, FetchedModel[]>>({});
  const [selectedId, setSelectedId] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiType, setApiType] = useState<ModelApiType>('openai');
  const [authType, setAuthType] = useState<'api_key' | 'plan'>('api_key');
  const [apiKey, setApiKey] = useState('');
  const [fetching, setFetching] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 思考档位编辑弹窗：档位优先从服务商/模型 API 探测，读不到时允许手动勾选覆盖。 */
  const [levelEditor, setLevelEditor] = useState<{ model: ModelProviderModelRecord } | null>(null);
  const [levelDraft, setLevelDraft] = useState<string[]>([]);
  const [levelProbe, setLevelProbe] = useState<{ status: 'idle' | 'loading' | 'error' | 'done'; message?: string }>({
    status: 'idle'
  });
  /** 自定义模型 ID 用应用内弹窗（项目规范禁用 window.prompt）。 */
  const [customModelOpen, setCustomModelOpen] = useState(false);
  const [customModelId, setCustomModelId] = useState('');
  /** 添加服务商向导：choose（选预设/自定义）→ config（填连接信息并测试读取）→ models（多选模型并保存）。 */
  const [wizard, setWizard] = useState<ProviderWizardDraft | null>(null);
  const [wizardStep, setWizardStep] = useState<'choose' | 'config' | 'models'>('choose');
  const [wizardFetching, setWizardFetching] = useState(false);
  const [wizardFetched, setWizardFetched] = useState<FetchedModel[]>([]);
  const [wizardSelected, setWizardSelected] = useState<Record<string, boolean>>({});
  const [wizardExtraModels, setWizardExtraModels] = useState<FetchedModel[]>([]);
  const [wizardExtraModel, setWizardExtraModel] = useState('');
  const [wizardSetChat, setWizardSetChat] = useState(true);
  const [wizardSaving, setWizardSaving] = useState(false);
  const [wizardError, setWizardError] = useState('');
  const provider = providers.find((item) => item.id === selectedId) ?? providers[0] ?? null;

  const applyCatalog = (catalog: ModelCatalogRecord): void => {
    providersRef.current = catalog.providers;
    setProviders(catalog.providers);
    setBindings(catalog.bindings);
    setLoaded(true);
  };

  const loadCatalog = async (): Promise<void> => {
    if (!adapter.getModelCatalog) return;
    try {
      const result = await adapter.getModelCatalog();
      if (result.ok && result.catalog) applyCatalog(result.catalog);
      else if (result.message) notify(result.message, 'error');
    } catch (error) {
      notify('读取模型服务失败：' + (error instanceof Error ? error.message : String(error)), 'error');
    }
  };

  useEffect(() => {
    void loadCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter]);

  useEffect(() => {
    if (!provider) return;
    setSelectedId(provider.id);
    setName(provider.name);
    setBaseUrl(provider.base_url);
    setApiType(provider.api_type);
    setAuthType(provider.auth_type);
    setApiKey('');
  }, [provider?.id]);

  const saveProviders = async (next: ModelProviderRecord[]): Promise<boolean> => {
    if (!adapter.saveModelProviders) {
      notify('当前宿主不支持模型服务配置。', 'error');
      return false;
    }
    // 乐观更新失败必须回滚：否则一条被 Core 拒绝的记录会留在 providersRef/下拉里，
    // 后续所有整表保存都会连带给它校验并一起失败（面板被「卡死」）。
    const previous = providersRef.current;
    providersRef.current = next;
    setProviders(next);
    setBusy(true);
    try {
      const result = await adapter.saveModelProviders(next);
      if (!result.ok || !result.catalog) {
        providersRef.current = previous;
        setProviders(previous);
        notify(result.message ?? '保存服务商失败', 'error');
        return false;
      }
      applyCatalog(result.catalog);
      return true;
    } catch (error) {
      providersRef.current = previous;
      setProviders(previous);
      notify('保存服务商失败：' + (error instanceof Error ? error.message : String(error)), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** 把编辑器里的名称/地址/协议写回 providers 列表（不落盘）。 */
  const editedProvider = (): ModelProviderRecord | null => {
    if (!provider) return null;
    return {
      ...provider,
      name: name.trim() || provider.name,
      base_url: baseUrl.trim().replace(/\/+$/, ''),
      api_type: apiType,
      auth_type: authType
    };
  };

  const saveProvider = async (): Promise<void> => {
    if (!provider) return;
    if (!name.trim() || !baseUrl.trim()) {
      notify('请填写服务商名称与 Base URL。', 'error');
      return;
    }
    const edited = editedProvider();
    if (!edited) return;
    const next = providersRef.current.map((item) => (item.id === provider.id ? edited : item));
    if (!(await saveProviders(next))) return;
    if (apiKey.trim()) {
      try {
        await persistHostSecretChanges(adapter, [
          { name: secretName(provider.id), value: apiKey.trim() }
        ]);
        setApiKey('');
      } catch (error) {
        notify('API Key 保存失败：' + (error instanceof Error ? error.message : String(error)), 'error');
        return;
      }
    }
    await loadCatalog();
    notify('服务商已保存。');
  };

  const updateWizard = (patch: Partial<ProviderWizardDraft>): void => {
    setWizard((current) => (current ? { ...current, ...patch } : current));
  };

  /** 向导草稿最终落库时使用的服务商 id（自定义服务商此时才分配不冲突的 custom-N）。 */
  const wizardTargetId = (draft: ProviderWizardDraft): string =>
    draft.sourceId === 'custom' ? nextCustomProviderId(providersRef.current) : draft.sourceId;

  const openWizard = (preset?: ModelProviderRecord | 'custom'): void => {
    const chosen = preset && preset !== 'custom' ? preset : null;
    setWizard(
      chosen
        ? {
            sourceId: chosen.id,
            name: chosen.name,
            baseUrl: chosen.base_url,
            apiType: chosen.api_type,
            authType: chosen.auth_type,
            apiKey: '',
            headers: { ...(chosen.headers ?? {}) }
          }
        : {
            sourceId: 'custom',
            name: '',
            baseUrl: '',
            apiType: 'openai',
            authType: 'api_key',
            apiKey: '',
            headers: {}
          }
    );
    setWizardStep(preset ? 'config' : 'choose');
    setWizardFetched([]);
    setWizardSelected({});
    setWizardExtraModels([]);
    setWizardExtraModel('');
    setWizardSetChat(true);
    setWizardSaving(false);
    setWizardFetching(false);
    setWizardError('');
  };

  const closeWizard = (): void => {
    if (wizardSaving || wizardFetching) return;
    setWizard(null);
    setWizardError('');
  };

  /**
   * 「测试并读取模型」：直接用弹窗里的表单值（Base URL / API Key / 协议）探测 /models，
   * 不落库、不写密钥；失败只改弹窗内错误，不会污染已有服务商列表。
   */
  const wizardFetch = async (): Promise<void> => {
    if (!wizard || wizardFetching) return;
    const baseUrl = wizard.baseUrl.trim().replace(/\/+$/, '');
    const name = wizard.name.trim();
    const apiKey = wizard.apiKey.trim();
    if (!name) {
      setWizardError('请填写服务商名称。');
      return;
    }
    if (!/^https?:\/\//i.test(baseUrl)) {
      setWizardError('Base URL 需以 http:// 或 https:// 开头（例如 https://api.example.com/v1）。');
      return;
    }
    if (!apiKey) {
      setWizardError('请填写 API Key，用于这次测试并读取模型列表；点「完成并保存」之前不会落库。');
      return;
    }
    if (!adapter.fetchProviderModels) {
      setWizardError('当前宿主不支持读取模型列表。');
      return;
    }
    setWizardFetching(true);
    setWizardError('');
    try {
      const result = await adapter.fetchProviderModels({
        base_url: baseUrl,
        api_key: apiKey,
        api_type: wizard.apiType,
        auth_type: wizard.authType,
        provider_id: wizardTargetId(wizard),
        headers: wizard.headers
      });
      if (!result.ok || !result.models) {
        setWizardError(
          '读取失败：' + (result.message ?? '无法获取模型列表') +
            '。请检查 Base URL（按接口协议填写：OpenAI Compatible 端点通常填到 /v1，Anthropic Messages 填服务地址）与 API Key 后重试；' +
            '也可以直接进入下一步手动填写模型 ID。'
        );
        return;
      }
      setWizardFetched(result.models);
      setWizardSelected({});
      setWizardExtraModels([]);
      setWizardStep('models');
      if (result.models.length === 0) {
        setWizardError('服务商返回了空模型列表；可在下方手动输入模型 ID 添加。');
      }
    } catch (error) {
      setWizardError('读取失败：' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setWizardFetching(false);
    }
  };

  const wizardAllModels = [...wizardFetched, ...wizardExtraModels];
  const wizardSelectedCount = wizardAllModels.filter((model) => wizardSelected[model.id]).length;

  const wizardAddExtraModel = (): void => {
    const id = wizardExtraModel.trim();
    if (!id) return;
    if (wizardAllModels.some((model) => model.id === id)) {
      setWizardSelected((current) => ({ ...current, [id]: true }));
      setWizardExtraModel('');
      return;
    }
    const capabilities = inferCapabilities(id);
    const levels = fallbackThinkingLevels(capabilities);
    setWizardExtraModels((current) => [
      ...current,
      { id, name: id, capabilities, ...(levels ? { thinking_levels: levels } : {}) }
    ]);
    setWizardSelected((current) => ({ ...current, [id]: true }));
    setWizardExtraModel('');
    setWizardError('');
  };

  const wizardToggleAll = (checked: boolean): void => {
    setWizardSelected(
      checked ? Object.fromEntries(wizardAllModels.map((model) => [model.id, true])) : {}
    );
  };

  /** 「完成并保存」：一次落库服务商 + 勾选的模型 + API Key（可选设为对话模型）。 */
  const wizardFinish = async (): Promise<void> => {
    if (!wizard || wizardSaving) return;
    const name = wizard.name.trim();
    const baseUrl = wizard.baseUrl.trim().replace(/\/+$/, '');
    if (!name || !baseUrl) {
      setWizardError('请填写服务商名称与 Base URL。');
      return;
    }
    const chosen = wizardAllModels.filter((model) => wizardSelected[model.id]);
    const targetId = wizardTargetId(wizard);
    const record: ModelProviderRecord = {
      id: targetId,
      name,
      base_url: baseUrl,
      api_type: wizard.apiType,
      auth_type: wizard.authType,
      headers: wizard.headers,
      models: chosen.map((model) => {
        const capabilities =
          model.capabilities && model.capabilities.length > 0
            ? model.capabilities
            : inferCapabilities(model.id);
        const levels = model.thinking_levels ?? fallbackThinkingLevels(capabilities);
        return {
          id: model.id,
          name: model.name,
          capabilities,
          ...(levels ? { thinking_levels: levels } : {})
        };
      }),
      models_fetched: true
    };
    const exists = providersRef.current.some((item) => item.id === targetId);
    const nextProviders = exists
      ? providersRef.current.map((item) => (item.id === targetId ? record : item))
      : [...providersRef.current, record];
    setWizardSaving(true);
    setWizardError('');
    try {
      const saved = await saveProviders(nextProviders);
      if (!saved) {
        setWizardError('保存服务商失败，请查看提示后重试。');
        return;
      }
      if (wizard.apiKey.trim()) {
        try {
          await persistHostSecretChanges(adapter, [
            { name: secretName(targetId), value: wizard.apiKey.trim() }
          ]);
          await loadCatalog();
        } catch (error) {
          notify(
            '服务商已保存，但 API Key 保存失败：' +
              (error instanceof Error ? error.message : String(error)) +
              '。请在面板里重新填写 API Key 并点「保存服务商」。',
            'error'
          );
        }
      }
      setSelectedId(targetId);
      if (wizardSetChat) {
        const chatModel =
          record.models.find((model) => model.capabilities.includes('chat')) ?? record.models[0];
        if (chatModel) await assignTask('chat', targetId + '|' + chatModel.id);
      }
      const modelCount = record.models.length;
      setWizard(null);
      setWizardError('');
      notify(
        '服务商「' + name + '」已保存' +
          (modelCount > 0 ? '，启用 ' + modelCount + ' 个模型。' : '；还没有启用模型，可在面板里继续添加。')
      );
    } finally {
      setWizardSaving(false);
    }
  };

  const removeProvider = async (): Promise<void> => {
    if (!provider) return;
    const removedId = provider.id;
    if (!(await saveProviders(providersRef.current.filter((item) => item.id !== removedId)))) return;
    try {
      await adapter.clearSecret?.(secretName(removedId));
    } catch {
      // 密钥文件不可用时忽略：服务商已删除，密钥不会再有入口。
    }
    for (const task of TASKS) {
      const current = bindings[task.id];
      if (current && current.startsWith(removedId + '|')) {
        const result = await adapter.setModelTask?.(task.id, null);
        if (result?.catalog) applyCatalog(result.catalog);
      }
    }
    setAvailable((current) => {
      const next = { ...current };
      delete next[removedId];
      return next;
    });
    setSelectedId('');
    await loadCatalog();
    notify('服务商已删除。');
  };

  /** 设置阶段探测一次官方思考档位；失败时用保守档位，避免会话里反复查询。 */
  const probeThinkingLevels = async (
    target: ModelProviderRecord,
    modelId: string,
    metadata?: { capabilities?: ModelCapability[]; thinkingLevels?: string[] }
  ): Promise<string[] | undefined> => {
    if (adapter.probeModelThinkingLevels) {
      try {
        const result = await adapter.probeModelThinkingLevels({
          provider_id: target.id,
          base_url: target.base_url,
          api_type: target.api_type,
          auth_type: target.auth_type,
          headers: target.headers,
          model_id: modelId,
          api_key: apiKey.trim() || undefined,
          ...(metadata?.capabilities ? { supports_reasoning: metadata.capabilities.includes('reasoning') } : {}),
          ...(metadata?.thinkingLevels ? { thinking_levels: metadata.thinkingLevels } : {})
        });
        const levels = result.ok && Array.isArray(result.levels)
          ? result.levels.filter((level): level is string => typeof level === 'string')
          : [];
        // 自定义兼容端点通常没有可查询的官方元数据；PI 可能只返回 ["off"]，此时不要覆盖回退档位。
        if (levels.some((level) => level !== 'off')) return levels;
      } catch {
        // 探测失败不阻止添加模型，使用下面的保守档位。
      }
    }
    return undefined;
  };

  const openLevelEditor = (model: ModelProviderModelRecord): void => {
    setLevelDraft(
      model.thinking_levels?.length
        ? [...model.thinking_levels]
        : fallbackThinkingLevels(model.capabilities) ?? []
    );
    setLevelProbe({ status: 'idle' });
    setLevelEditor({ model });
  };

  /** 从服务商/模型 API 探测可用档位；失败时保留当前勾选，提示可手动覆盖。 */
  const refreshLevelsFromApi = async (): Promise<void> => {
    if (!provider || !levelEditor) return;
    setLevelProbe({ status: 'loading' });
    const probed = await probeThinkingLevels(provider, levelEditor.model.id, {
      capabilities: levelEditor.model.capabilities,
      thinkingLevels: levelEditor.model.thinking_levels
    });
    if (probed && probed.length > 0) {
      setLevelDraft([...new Set(probed)]);
      setLevelProbe({ status: 'done', message: `已从 API 读取 ${probed.length} 个档位。` });
      return;
    }
    setLevelProbe({
      status: 'error',
      message: '没有从 API 读到官方档位（需要已安装 PI 运行时，且该端点提供模型元数据）。可手动勾选后保存。'
    });
  };

  const saveLevelEditor = async (): Promise<void> => {
    if (!levelEditor) return;
    const model = levelEditor.model;
    const unique = [
      ...new Set(
        levelDraft
          .map((level) => level.trim().toLowerCase())
          .filter((level): level is string =>
            (THINKING_LEVEL_IDS as readonly string[]).includes(level)
          )
      )
    ];
    const capabilities =
      unique.some((level) => level !== 'off') && !model.capabilities.includes('reasoning')
        ? [...model.capabilities, 'reasoning' as ModelCapability]
        : model.capabilities;
    await patchModel(model.id, {
      capabilities,
      thinking_levels: unique.length ? unique : undefined
    });
    setLevelEditor(null);
  };

  const fetchModels = async (): Promise<void> => {
    if (!provider) return;
    if (!adapter.fetchProviderModels) {
      notify('当前宿主不支持自动读取模型。', 'error');
      return;
    }
    if (!provider.has_key && !apiKey.trim()) {
      notify('请先填写并保存 API Key，再读取该服务商的模型列表。', 'error');
      return;
    }
    setFetching(true);
    try {
      const edited = editedProvider();
      if (!edited) return;
      const saved = await saveProviders(
        providersRef.current.map((item) => (item.id === provider.id ? edited : item))
      );
      if (!saved) return;
      if (apiKey.trim()) {
        await persistHostSecretChanges(adapter, [
          { name: secretName(provider.id), value: apiKey.trim() }
        ]);
        setApiKey('');
      }
      const result = await adapter.fetchProviderModels({
        base_url: edited.base_url,
        api_key: apiKey.trim() || undefined,
        api_type: edited.api_type,
        auth_type: edited.auth_type,
        provider_id: edited.id
      });
      if (!result.ok || !result.models) {
        notify(result.message ?? '读取模型失败。', 'error');
        return;
      }
      setAvailable((current) => ({ ...current, [edited.id]: result.models ?? [] }));
      notify('已获取 ' + result.models.length + ' 个模型，请从下拉框选择要启用的模型。');
    } catch (error) {
      notify('读取模型失败：' + (error instanceof Error ? error.message : String(error)), 'error');
    } finally {
      setFetching(false);
    }
  };

  const patchModel = async (
    modelId: string,
    patch: Partial<ModelProviderModelRecord>
  ): Promise<void> => {
    if (!provider) return;
    const next = providersRef.current.map((item) =>
      item.id === provider.id
        ? {
            ...item,
            models: item.models.map((model) => (model.id === modelId ? { ...model, ...patch } : model))
          }
        : item
    );
    await saveProviders(next);
  };

  const removeModel = async (modelId: string): Promise<void> => {
    if (!provider) return;
    const next = providersRef.current.map((item) =>
      item.id === provider.id
        ? { ...item, models: item.models.filter((model) => model.id !== modelId) }
        : item
    );
    if (!(await saveProviders(next))) return;
    for (const task of TASKS) {
      if (bindings[task.id] === provider.id + '|' + modelId) {
        const result = await adapter.setModelTask?.(task.id, null);
        if (result?.catalog) applyCatalog(result.catalog);
      }
    }
  };

  const addModelFromFetch = async (modelId: string): Promise<void> => {
    if (!provider || !modelId) return;
    const fetched = available[provider.id]?.find((item) => item.id === modelId);
    if (!fetched) return;
    if (provider.models.some((model) => model.id === modelId)) return;
    const capabilities = fetched.capabilities ?? inferCapabilities(fetched.id);
    const fallbackLevels = fallbackThinkingLevels(capabilities);
    const probed = await probeThinkingLevels(provider, fetched.id, {
      capabilities,
      thinkingLevels: fetched.thinking_levels ?? fallbackLevels
    });
    const thinkingLevels = fetched.thinking_levels ?? probed ?? fallbackLevels;
    const next = providersRef.current.map((item) =>
      item.id === provider.id
        ? {
            ...item,
            models_fetched: true,
            models: [
              ...item.models,
              {
                id: fetched.id,
                name: fetched.name,
                capabilities,
                ...(thinkingLevels ? { thinking_levels: thinkingLevels } : {})
              }
            ]
          }
        : item
    );
    await saveProviders(next);
  };

  const addCustomModel = async (rawId: string): Promise<void> => {
    if (!provider) return;
    const id = rawId.trim();
    if (!id) return;
    if (provider.models.some((model) => model.id === id)) {
      notify('该模型已在列表里。');
      return;
    }
    const capabilities = inferCapabilities(id);
    const fallbackLevels = fallbackThinkingLevels(capabilities);
    const probed = await probeThinkingLevels(provider, id, { capabilities, thinkingLevels: fallbackLevels });
    const thinkingLevels = probed ?? fallbackLevels;
    const next = providersRef.current.map((item) =>
      item.id === provider.id
        ? {
            ...item,
            models_fetched: true,
            models: [
              ...item.models,
              { id, name: id, capabilities, ...(thinkingLevels ? { thinking_levels: thinkingLevels } : {}) }
            ]
          }
        : item
    );
    await saveProviders(next);
  };

  const assignTask = async (task: ModelTaskId, profileId: string): Promise<void> => {
    if (!adapter.setModelTask) {
      notify('当前宿主不支持用途分配。', 'error');
      return;
    }
    const result = await adapter.setModelTask(task, profileId || null);
    if (!result.ok) {
      notify(result.message ?? '保存用途分配失败', 'error');
      return;
    }
    if (result.catalog) applyCatalog(result.catalog);
  };

  const optionsFor = (capability: ModelCapability) =>
    providers.flatMap((item) =>
      item.models
        .filter((model) => model.capabilities.includes(capability))
        .map((model) => ({
          id: item.id + '|' + model.id,
          label: item.name + ' · ' + model.name
        }))
    );

  const fetchedOptions = provider
    ? (available[provider.id] ?? []).filter(
        (item) => !provider.models.some((model) => model.id === item.id)
      )
    : [];

  if (!adapter.getModelCatalog) {
    return <p className="kr-muted">当前宿主不支持模型服务配置。</p>;
  }

  return (
    <div className="kr-model-service">
      <div className="kr-ms-head">
        <select
          className="kr-ms-provider"
          value={provider?.id ?? ''}
          onChange={(event) => setSelectedId(event.target.value)}
          aria-label="模型服务商"
        >
          {providers.length === 0 ? <option value="">还没有服务商</option> : null}
          {providers.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.has_key ? '（已保存密钥）' : '（未保存密钥）'}
            </option>
          ))}
        </select>
        <button type="button" className="kr-ms-add" onClick={() => openWizard()}>
          + 添加服务商
        </button>
        {provider ? (
          <button type="button" disabled={busy} onClick={() => void removeProvider()}>
            删除
          </button>
        ) : null}
      </div>

      {provider ? (
        <div className="kr-ms-card">
          <div className="kr-ms-grid">
            <label className="kr-ms-field is-2">
              <span>名称</span>
              <input value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="kr-ms-field is-4">
              <span>Base URL</span>
              <input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} spellCheck={false} />
            </label>
            <label className="kr-ms-field is-3">
              <span>API 类型</span>
              <select value={apiType} onChange={(event) => setApiType(event.target.value as ModelApiType)}>
                <option value="openai">OpenAI Compatible</option>
                <option value="anthropic">Anthropic Messages</option>
                <option value="openai-responses">OpenAI Responses API（支持文件输入）</option>
              </select>
            </label>
            <label className="kr-ms-field is-3">
              <span>鉴权方式</span>
              <select value={authType} onChange={(event) => setAuthType(event.target.value as 'api_key' | 'plan')}>
                <option value="api_key">API Key / 按量</option>
                <option value="plan">Token Plan / 订阅</option>
              </select>
            </label>
            <label className="kr-ms-field">
              <span>
                API Key
                <em className={'kr-ms-key-state ' + (provider.has_key ? 'is-ok' : 'is-warn')}>
                  {provider.has_key ? '已保存' : apiKey.trim() ? '待保存' : '未保存'}
                </em>
                {provider.has_key ? (
                  <button
                    type="button"
                    className="kr-ms-key-clear"
                    onClick={async () => {
                      try {
                        await adapter.clearSecret?.(secretName(provider.id));
                        await loadCatalog();
                        notify('已清除该服务商的 API Key。');
                      } catch (error) {
                        notify('清除密钥失败：' + (error instanceof Error ? error.message : String(error)), 'error');
                      }
                    }}
                  >
                    清除
                  </button>
                ) : null}
              </span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={provider.has_key ? '留空表示不修改' : authType === 'plan' ? 'tp-… / ttp-…' : 'sk-…'}
                autoComplete="off"
              />
            </label>
          </div>

          <div className="kr-ms-actions">
            <button type="button" disabled={busy} onClick={() => void saveProvider()}>
              保存服务商
            </button>
            <button
              type="button"
              disabled={fetching || busy || (!provider.has_key && !apiKey.trim())}
              onClick={() => void fetchModels()}
              title={!provider.has_key && !apiKey.trim() ? '先填写并保存 API Key' : undefined}
            >
              {fetching ? '读取中…' : '读取模型'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setCustomModelId('');
                setCustomModelOpen(true);
              }}
            >
              自定义模型
            </button>
            <div className="kr-ms-pick">
              <select
                value=""
                disabled={fetchedOptions.length === 0}
                onChange={(event) => void addModelFromFetch(event.target.value)}
                aria-label="选择要启用的模型"
              >
                <option value="">
                  {fetchedOptions.length > 0 ? '选择模型添加…' : '读取模型后在这里选择'}
                </option>
                {fetchedOptions.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="kr-ms-models">
            {provider.models.map((model) => (
              <div className="kr-ms-model" key={model.id}>
                <input
                  defaultValue={model.name}
                  key={model.id + ':' + model.name}
                  onBlur={(event) => {
                    const value = event.target.value.trim();
                    if (value && value !== model.name) void patchModel(model.id, { name: value });
                  }}
                  aria-label="模型显示名"
                />
                <span className="kr-ms-model-id">{model.id}</span>
                {model.thinking_levels?.length ? (
                  <span className="kr-ms-model-levels" title="官方思考档位">
                    {model.thinking_levels.map((level) => THINKING_LABELS[level] ?? level).join(' / ')}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="kr-ms-levels-edit"
                  title="查看/设置该模型官方支持的思考档位（优先从 API 读取）"
                  onClick={() => openLevelEditor(model)}
                >
                  档位
                </button>
                <div className="kr-ms-caps">
                  <button
                    type="button"
                    className={'kr-ms-cap' + (['chat', 'vision', 'audio'].every((item) => model.capabilities.includes(item as ModelCapability)) ? ' is-active' : '')}
                    title="全模态（对话+视觉+语音）"
                    aria-label="全模态"
                    aria-pressed={['chat', 'vision', 'audio'].every((item) => model.capabilities.includes(item as ModelCapability))}
                    onClick={() => {
                      const modals: ModelCapability[] = ['chat', 'vision', 'audio'];
                      const active = ['chat', 'vision', 'audio'].every((item) =>
                        model.capabilities.includes(item as ModelCapability)
                      );
                      const next = active
                        ? model.capabilities.filter((item) => !modals.includes(item))
                        : [...new Set([...model.capabilities, ...modals])];
                      void patchModel(model.id, { capabilities: next });
                    }}
                  >
                    <CapabilityIcon kind="modal" />
                  </button>
                  {CAPABILITIES.map((capability) => (
                    <button
                      key={capability.id}
                      type="button"
                      className={'kr-ms-cap' + (model.capabilities.includes(capability.id) ? ' is-active' : '')}
                      title={capability.label}
                      aria-label={capability.label}
                      aria-pressed={model.capabilities.includes(capability.id)}
                      onClick={() => {
                        const next = model.capabilities.includes(capability.id)
                          ? model.capabilities.filter((item) => item !== capability.id)
                          : [...model.capabilities, capability.id];
                        const patch: Partial<ModelProviderModelRecord> = { capabilities: next };
                        if (next.includes('reasoning') && !model.thinking_levels?.length) {
                          const fallback = fallbackThinkingLevels(next);
                          if (fallback) patch.thinking_levels = fallback;
                        }
                        void patchModel(model.id, patch);
                      }}
                    >
                      <CapabilityIcon kind={capability.id} />
                    </button>
                  ))}
                  <button
                    type="button"
                    className="kr-ms-cap is-remove"
                    title="移除模型"
                    aria-label="移除模型"
                    onClick={() => void removeModel(model.id)}
                  >
                    ×
                  </button>
                </div>
              </div>
            ))}
            {provider.models.length === 0 ? (
              <p className="kr-ms-empty">还没有启用的模型：填写 API Key 并保存后，点「读取模型」再选择。</p>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="kr-ms-empty">还没有服务商：从上方「+ 添加服务商」开始。</p>
      )}

      {loaded && providers.length > 0 ? (
        <div className="kr-ms-card kr-ms-tasks">
          <div className="kr-ms-subhead">
            用途分配
            <span>图标表示能力；下拉只列出对应能力的模型。</span>
          </div>
          {TASKS.map((task) => {
            const options = optionsFor(task.capability);
            const value = bindings[task.id] ?? '';
            const bound = providers
              .flatMap((item) => item.models.map((model) => ({ provider: item, model })))
              .find((entry) => entry.provider.id + '|' + entry.model.id === value);
            return (
              <div className="kr-ms-task" key={task.id}>
                <span>{task.label}</span>
                <select
                  value={value}
                  onChange={(event) => void assignTask(task.id, event.target.value)}
                >
                  <option value="">
                    {task.id === 'safety' ? '未指定（跟随对话模型）' : '未指定'}
                  </option>
                  {options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                  {value && !bound ? <option value={value}>（服务商或模型已删除）</option> : null}
                </select>
                <p>
                  {task.hint}
                  {task.capability !== 'chat' && options.length === 0 ? '（暂无具备该能力的模型）' : ''}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}
      {wizard ? (
        <div
          className="kr-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) closeWizard();
          }}
        >
          <div
            className="kr-modal kr-ms-wizard-modal"
            role="dialog"
            aria-modal="true"
            aria-label="添加模型服务商"
          >
            <div className="kr-ms-wizard-head">
              <h2>添加模型服务商</h2>
              <span className="kr-ms-wizard-steps" aria-hidden="true">
                {wizardStep === 'choose'
                  ? '第 1 步 / 3 · 选择'
                  : wizardStep === 'config'
                    ? '第 2 步 / 3 · 连接'
                    : '第 3 步 / 3 · 选择模型'}
              </span>
            </div>

            {wizardStep === 'choose' ? (
              <>
                <p className="kr-ms-levels-hint">
                  选择下方已内置的服务商，或新建自定义服务商按接口协议接入（当前支持 OpenAI Compatible 与 Anthropic Messages）。
                  弹窗里可以先测试连接、读取模型；点「完成并保存」之前不会写入配置或保存密钥。
                </p>
                <div className="kr-ms-wizard-presets">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="kr-ms-wizard-preset"
                      onClick={() => {
                        if (providersRef.current.some((item) => item.id === preset.id)) {
                          setSelectedId(preset.id);
                          setWizard(null);
                          notify(
                            preset.name +
                              ' 已添加，已切换到该服务商；可在面板里修改信息或继续添加模型。'
                          );
                        } else {
                          openWizard(preset);
                        }
                      }}
                    >
                      <strong>
                        {preset.name}
                        {providersRef.current.some((item) => item.id === preset.id)
                          ? '（已添加）'
                          : ''}
                      </strong>
                      <small>{preset.base_url}</small>
                    </button>
                  ))}
                </div>
                <div className="kr-modal__actions">
                  <button type="button" onClick={closeWizard}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="kr-primary"
                    onClick={() => openWizard('custom')}
                  >
                    自定义服务商
                  </button>
                </div>
              </>
            ) : null}

            {wizardStep === 'config' ? (
              <div className="kr-ms-grid">
                <label className="kr-ms-field is-2">
                  <span>名称</span>
                  <input
                    aria-label="服务商名称"
                    value={wizard.name}
                    placeholder="例如 我的中转服务"
                    onChange={(event) => updateWizard({ name: event.target.value })}
                  />
                </label>
                <label className="kr-ms-field is-4">
                  <span>Base URL</span>
                  <input
                    aria-label="Base URL"
                    value={wizard.baseUrl}
                    placeholder="https://api.example.com/v1"
                    spellCheck={false}
                    onChange={(event) => updateWizard({ baseUrl: event.target.value })}
                  />
                </label>
                <label className="kr-ms-field is-3">
                  <span>API 类型</span>
                  <select
                    aria-label="API 类型"
                    value={wizard.apiType}
                    onChange={(event) =>
                      updateWizard({ apiType: event.target.value as ModelApiType })
                    }
                  >
                    <option value="openai">OpenAI Compatible</option>
                    <option value="anthropic">Anthropic Messages</option>
                    <option value="openai-responses">OpenAI Responses API（支持文件输入）</option>
                  </select>
                </label>
                <label className="kr-ms-field is-3">
                  <span>鉴权方式</span>
                  <select
                    aria-label="鉴权方式"
                    value={wizard.authType}
                    onChange={(event) =>
                      updateWizard({ authType: event.target.value as 'api_key' | 'plan' })
                    }
                  >
                    <option value="api_key">API Key / 按量</option>
                    <option value="plan">Token Plan / 订阅</option>
                  </select>
                </label>
                <label className="kr-ms-field">
                  <span>API Key（只用于本次测试，保存前不落库）</span>
                  <input
                    aria-label="API Key"
                    type="password"
                    autoComplete="off"
                    value={wizard.apiKey}
                    placeholder={wizard.authType === 'plan' ? 'tp-… / ttp-…' : 'sk-…'}
                    onChange={(event) => updateWizard({ apiKey: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void wizardFetch();
                      }
                    }}
                  />
                </label>
              </div>
            ) : null}

            {wizardStep === 'config' ? (
              <p className="kr-ms-levels-hint">
                Base URL 填接口地址；OpenAI Compatible 端点通常需要以 /v1 结尾
                （读取时会自动尝试 /models 与 /v1/models）。点「测试并读取模型」会直接向该地址发请求，
                不保存任何配置；失败可改完重试，或点「跳过读取」手动填写模型 ID。
              </p>
            ) : null}

            {wizardStep === 'models' ? (
              <>
                <p className="kr-ms-levels-hint">
                  {wizardFetched.length > 0
                    ? `已从服务商读取到 ${wizardFetched.length} 个模型。勾选要启用的模型（可多选）；没列出的可在下方手动填写 ID。`
                    : '还没有读取到模型列表。可直接在下方手动填写模型 ID。'}
                  保存后仍可在此面板里随时修改服务商信息、继续添加或移除模型。
                </p>
                <div className="kr-ms-wizard-tools">
                  <button type="button" onClick={() => wizardToggleAll(true)}>
                    全选
                  </button>
                  <button type="button" onClick={() => wizardToggleAll(false)}>
                    清空
                  </button>
                  <span>已选 {wizardSelectedCount} 个</span>
                </div>
                <div className="kr-ms-wizard-models" role="group" aria-label="可用模型">
                  {wizardAllModels.map((model) => {
                    const caps = model.capabilities ?? inferCapabilities(model.id);
                    return (
                      <label
                        key={model.id}
                        className={
                          'kr-ms-wizard-model' + (wizardSelected[model.id] ? ' is-selected' : '')
                        }
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(wizardSelected[model.id])}
                          onChange={() =>
                            setWizardSelected((current) => ({
                              ...current,
                              [model.id]: !current[model.id]
                            }))
                          }
                        />
                        <span className="kr-ms-wizard-model-name">
                          <strong>{model.name}</strong>
                          <small>{model.id}</small>
                        </span>
                        <span className="kr-ms-wizard-model-caps">
                          {caps
                            .map(
                              (cap) =>
                                CAPABILITIES.find((item) => item.id === cap)?.label ?? cap
                            )
                            .join(' · ')}
                        </span>
                      </label>
                    );
                  })}
                  {wizardAllModels.length === 0 ? (
                    <p className="kr-ms-empty">还没有可选模型，可在下方手动添加模型 ID。</p>
                  ) : null}
                </div>
                <div className="kr-ms-wizard-extra">
                  <input
                    aria-label="手动添加模型 ID"
                    value={wizardExtraModel}
                    placeholder="手动填写模型 ID，例如 deepseek-chat"
                    onChange={(event) => setWizardExtraModel(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        wizardAddExtraModel();
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={wizardAddExtraModel}
                    disabled={!wizardExtraModel.trim()}
                  >
                    添加模型
                  </button>
                </div>
                <label className="kr-ms-wizard-chat">
                  <input
                    type="checkbox"
                    checked={wizardSetChat}
                    onChange={(event) => setWizardSetChat(event.target.checked)}
                  />
                  保存后把勾选的第一个对话模型设为「对话」用途（可稍后在下方用途分配里修改）
                </label>
              </>
            ) : null}

            {wizardError ? (
              <p className="kr-ms-levels-status is-error" role="alert">
                {wizardError}
              </p>
            ) : null}

            <div className="kr-modal__actions">
              {wizardStep === 'config' ? (
                <button
                  type="button"
                  onClick={() => setWizardStep('choose')}
                  disabled={wizardFetching}
                >
                  上一步
                </button>
              ) : null}
              {wizardStep === 'models' ? (
                <button
                  type="button"
                  onClick={() => setWizardStep('config')}
                  disabled={wizardSaving}
                >
                  上一步
                </button>
              ) : null}
              {wizardStep === 'choose' ? null : (
                <button type="button" onClick={closeWizard} disabled={wizardFetching || wizardSaving}>
                  取消
                </button>
              )}
              {wizardStep === 'config' ? (
                <>
                  <button
                    type="button"
                    title="跳过在线读取，直接进入模型勾选并手动填写模型 ID"
                    disabled={wizardFetching}
                    onClick={() => {
                      if (!wizard.name.trim() || !wizard.baseUrl.trim()) {
                        setWizardError('请先填写服务商名称与 Base URL。');
                        return;
                      }
                      setWizardError('');
                      setWizardFetched([]);
                      setWizardStep('models');
                    }}
                  >
                    跳过读取
                  </button>
                  <button
                    type="button"
                    className="kr-primary"
                    disabled={wizardFetching}
                    onClick={() => void wizardFetch()}
                  >
                    {wizardFetching ? '测试并读取中…' : '测试并读取模型'}
                  </button>
                </>
              ) : null}
              {wizardStep === 'models' ? (
                <button
                  type="button"
                  className="kr-primary"
                  disabled={wizardSaving}
                  onClick={() => void wizardFinish()}
                >
                  {wizardSaving ? '保存中…' : '完成并保存'}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {customModelOpen ? (
        <div
          className="kr-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setCustomModelOpen(false);
          }}
        >
          <div
            className="kr-modal kr-ms-custom-model-modal"
            role="dialog"
            aria-modal="true"
            aria-label="添加自定义模型"
          >
            <h2>添加自定义模型</h2>
            <p className="kr-ms-levels-hint">
              填写服务商文档里的模型 ID（例如 deepseek-flash 或本机模型名）；添加后可单独设置能力与思考档位。
            </p>
            <label className="kr-modal__field">
              <span>模型 ID</span>
              <input
                autoFocus
                value={customModelId}
                placeholder="例如 deepseek-flash"
                onChange={(event) => setCustomModelId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && customModelId.trim()) {
                    event.preventDefault();
                    void addCustomModel(customModelId).finally(() => setCustomModelOpen(false));
                  }
                }}
              />
            </label>
            <div className="kr-modal__actions">
              <button type="button" onClick={() => setCustomModelOpen(false)}>取消</button>
              <button
                type="button"
                className="kr-primary"
                disabled={!customModelId.trim()}
                onClick={() => {
                  if (!customModelId.trim()) return;
                  void addCustomModel(customModelId).finally(() => setCustomModelOpen(false));
                }}
              >
                添加
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {levelEditor ? (
        <div
          className="kr-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setLevelEditor(null);
          }}
        >
          <div
            className="kr-modal kr-ms-levels-modal"
            role="dialog"
            aria-modal="true"
            aria-label="思考档位"
          >
            <h2>思考档位</h2>
            <p className="kr-muted">{levelEditor.model.id}</p>
            <p className="kr-ms-levels-hint">
              档位以服务商 API 返回的模型元数据为准。点「从 API 读取」探测该模型支持的档位；
              端点读不到时可手动勾选（作为本地覆盖）。
            </p>
            <div className="kr-ms-levels-options" role="group" aria-label="模型支持的思考档位">
              {[
                ...THINKING_LEVEL_IDS,
                ...levelDraft.filter(
                  (level) => !(THINKING_LEVEL_IDS as readonly string[]).includes(level)
                )
              ].map((level) => (
                <label key={level} className="kr-ms-levels-option">
                  <input
                    type="checkbox"
                    checked={levelDraft.includes(level)}
                    onChange={() =>
                      setLevelDraft((current) =>
                        current.includes(level)
                          ? current.filter((item) => item !== level)
                          : [...current, level]
                      )
                    }
                  />
                  <span>{THINKING_LABELS[level] ?? level}</span>
                </label>
              ))}
            </div>
            {levelProbe.status === 'loading' ? (
              <p className="kr-ms-levels-status" role="status">正在从 API 读取可用档位…</p>
            ) : levelProbe.status === 'error' ? (
              <p className="kr-ms-levels-status is-error" role="alert">{levelProbe.message}</p>
            ) : levelProbe.status === 'done' ? (
              <p className="kr-ms-levels-status" role="status">{levelProbe.message}</p>
            ) : null}
            <div className="kr-modal__actions">
              <button
                type="button"
                onClick={() => void refreshLevelsFromApi()}
                disabled={levelProbe.status === 'loading'}
              >
                {levelProbe.status === 'loading' ? '读取中…' : '从 API 读取'}
              </button>
              <button type="button" onClick={() => setLevelEditor(null)}>取消</button>
              <button type="button" className="kr-primary" onClick={() => void saveLevelEditor()}>
                保存
              </button>
            </div>
          </div>
        </div>
      ) : null}

    </div>
  );
}
