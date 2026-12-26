/** 设置 → 联网搜索：服务商、高级模式、条数、密钥状态与测试连接。 */
import { useEffect, useMemo, useState, useSyncExternalStore, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type { RuntimeAdapter } from '@studianda/host';
import {
  WEB_SEARCH_PROVIDERS,
  type ModelApiType,
  type ModelCatalogRecord,
  type WebSearchConfigRecord,
  type WebSearchProviderId
} from '@studianda/shared';
import { notifyWebSearchConfigChanged } from './web-search-events.js';
import { getActiveChatModelProfileId, subscribeActiveChatModelProfileId } from './chat-model-selection.js';
import { ExperimentalMark } from '@studianda/ui';

type NativeProvider = 'deepseek' | 'mimo';

interface ChatModelInfo {
  providerName: string;
  model: string;
  baseUrl: string;
  apiType: ModelApiType;
  /** 官方 DeepSeek / MiMo（忽略协议）；null 表示当前对话模型不是这两家。 */
  officialNative: NativeProvider | null;
}

const API_TYPE_LABELS: Record<ModelApiType, string> = {
  openai: 'OpenAI Chat Completions',
  anthropic: 'Anthropic Messages',
  'openai-responses': 'OpenAI Responses'
};

function officialNativeProvider(baseUrl: string): NativeProvider | null {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (host === 'api.deepseek.com') return 'deepseek';
    if (host === 'api.xiaomimimo.com' || host.endsWith('.xiaomimimo.com')) return 'mimo';
  } catch { /* 非法地址按不支持处理 */ }
  return null;
}

function readChatModelInfo(catalog: ModelCatalogRecord | undefined, activeProfileId: string): ChatModelInfo | null {
  if (!catalog) return null;
  // 问答页输入框下方的会话模型优先；没有活动问答面板时才回退「用途分配 → 对话」。
  const profile = activeProfileId
    ? catalog.profiles.find((item) => item.id === activeProfileId && item.capabilities.includes('chat'))
    : catalog.profiles.find((item) => item.id === catalog.bindings.chat);
  if (!profile) return null;
  const provider = catalog.providers.find((item) => item.id === profile.provider_id);
  if (!provider) return null;
  return {
    providerName: provider.name,
    model: profile.model,
    baseUrl: provider.base_url,
    apiType: provider.api_type,
    officialNative: officialNativeProvider(provider.base_url)
  };
}

/** 当前会话模型不匹配所选服务商/协议时的说明；只是提示，不阻止保存高级模式偏好。 */
function nativeCompatibilityNoteFor(provider: WebSearchProviderId, chat: ChatModelInfo | null | undefined): string {
  if (provider !== 'deepseek' && provider !== 'mimo') return '';
  if (chat === undefined) return '正在读取当前会话模型…';
  if (chat === null) return '无法读取当前会话模型，无法判断高级模式是否适用于当前会话。';
  const label = provider === 'deepseek' ? 'DeepSeek' : 'MiMo';
  if (chat.officialNative === null) {
    return `当前会话使用的模型是 ${chat.providerName} · ${chat.model}，不是官方 DeepSeek / MiMo，高级模式在当前会话不会生效。`;
  }
  if (chat.officialNative !== provider) {
    return `当前会话使用的模型是 ${chat.providerName} · ${chat.model}，不是 ${label}，高级模式在当前会话不会生效。`;
  }
  if (provider === 'mimo' && chat.apiType !== 'openai') {
    return `当前会话模型使用 ${API_TYPE_LABELS[chat.apiType]}；MiMo 官方只支持在 OpenAI Chat Completions 下使用 web_search，高级模式在当前会话不会生效。`;
  }
  return '';
}

export function WebSearchSettingsPanel({ api, adapter }: { api: ApiClient; adapter: RuntimeAdapter }): JSX.Element {
  const [config, setConfig] = useState<WebSearchConfigRecord | null>(null);
  const [provider, setProvider] = useState<WebSearchProviderId>('deepseek');
  const [maxResults, setMaxResults] = useState(8);
  const [sendOriginal, setSendOriginal] = useState(true);
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [native, setNative] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  /** undefined = 正在读取；null = 无法确定当前对话模型。 */
  const [catalog, setCatalog] = useState<ModelCatalogRecord | null | undefined>(undefined);
  // 输入框下方切换的是会话级模型，会覆盖「用途分配 → 对话」；这里订阅问答面板发布的当前模型。
  const activeChatModelId = useSyncExternalStore(subscribeActiveChatModelProfileId, getActiveChatModelProfileId, () => '');
  const chatModel = useMemo<ChatModelInfo | null | undefined>(
    () => catalog === undefined ? undefined : catalog === null ? null : readChatModelInfo(catalog, activeChatModelId),
    [catalog, activeChatModelId]
  );

  const apply = (next: WebSearchConfigRecord): void => {
    setConfig(next);
    setProvider(next.provider);
    setMaxResults(next.max_results);
    setSendOriginal(next.send_original_question);
    setEnabled(next.enabled);
    setNative(next.native);
  };

  useEffect(() => {
    let disposed = false;
    void api.getWebSearchConfig().then((next) => { if (!disposed) apply(next); }).catch(() => undefined);
    return () => { disposed = true; };
  }, [api]);

  useEffect(() => {
    let disposed = false;
    void adapter.getModelCatalog?.().then((result) => {
      if (disposed) return;
      setCatalog(result.ok && result.catalog ? result.catalog : null);
    }).catch(() => { if (!disposed) setCatalog(null); });
    return () => { disposed = true; };
  }, [adapter]);

  const isNativeProvider = provider === 'deepseek' || provider === 'mimo';
  const providerLabel = WEB_SEARCH_PROVIDERS.find((item) => item.id === provider)?.label ?? provider;
  const currentModelLabel = chatModel ? `${chatModel.providerName} · ${chatModel.model}` : '';
  const nativeCompatibilityNote = nativeCompatibilityNoteFor(provider, chatModel);
  const loadedKeyForProvider = Boolean(config && config.provider === provider && config.has_key);

  const changeProvider = (next: WebSearchProviderId): void => {
    setProvider(next);
    // 高级模式始终跟随所选服务商：Tavily 一律关闭；MiMo 只有高级模式可用；DeepSeek 保留已有偏好。
    if (next === 'tavily') setNative(false);
    else if (next === 'mimo') setNative(true);
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setMessage('');
    try {
      if (provider === 'mimo' && !native) {
        setMessage('MiMo 没有独立的搜索 API，只能开启高级模式。请勾选「开启高级模式」。');
        return;
      }
      // DeepSeek 复用「模型服务」里的 DeepSeek API Key，这里不再单独保存搜索密钥；
      // Tavily 的 Key 仍走宿主加密文件（重启后由主进程重新推给 Core）。
      const hostSecret = Boolean(adapter.setSecret || adapter.clearSecret);
      if (provider === 'tavily' && hostSecret) {
        if (clearKey && adapter.clearSecret) await adapter.clearSecret('web.search.api_key');
        else if (apiKey.trim() && adapter.setSecret) await adapter.setSecret('web.search.api_key', apiKey.trim());
      }
      const next = await api.saveWebSearchConfig({
        enabled,
        provider,
        max_results: maxResults,
        send_original_question: sendOriginal,
        native,
        ...(provider === 'tavily' && !hostSecret && (clearKey || apiKey.trim())
          ? clearKey ? { clear_api_key: true } : { api_key: apiKey.trim() }
          : {})
      });
      apply(next);
      setApiKey('');
      setClearKey(false);
      setMessage('已保存；联网设置已更新，问答页会自动重连');
      notifyWebSearchConfigChanged();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const test = async (): Promise<void> => {
    setBusy(true);
    setMessage('');
    try {
      const result = await api.testWebSearch();
      setMessage((result.ok ? '连接成功：' : '连接失败：') + result.message + (result.latency_ms ? '（' + result.latency_ms + ' ms）' : ''));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '测试失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="kr-web-search-settings">
      <p className="kr-muted">可选功能：启用后问答页会出现「联网」三态。选择服务商后，可用的联网方式会随该服务商显示。</p>
      <label className="kr-settings__check">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        <span>启用联网搜索</span>
      </label>
      <label className="kr-settings__field">
        服务商
        <select
          value={provider}
          onChange={(event) => changeProvider(event.target.value as WebSearchProviderId)}
        >
          {WEB_SEARCH_PROVIDERS.map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>
      </label>
      <label className="kr-settings__field">
        单次检索条数（3–12）
        <input type="number" min={3} max={12} value={maxResults} onChange={(event) => setMaxResults(Number(event.target.value))} />
      </label>
      <label className="kr-settings__check">
        <input type="checkbox" checked={sendOriginal} onChange={(event) => setSendOriginal(event.target.checked)} />
        <span>允许把用户问题原文作为检索上下文发给服务商</span>
      </label>

      {provider === 'deepseek' && !native ? (
        <p className="kr-muted">
          DeepSeek 独立搜索 API Key：{loadedKeyForProvider
            ? '已配置（复用「模型服务」里的 DeepSeek 密钥）。'
            : '未确认；保存时若未配置，请先到「模型服务」添加 DeepSeek 服务商并填写 API Key。'}
        </p>
      ) : null}
      {provider === 'tavily' ? (
        <>
          <label className="kr-settings__field">
            Tavily API Key {loadedKeyForProvider ? '（已保存；留空表示不修改）' : '（未保存）'}
            <input
              type="password"
              value={apiKey}
              onChange={(event) => { setApiKey(event.target.value); setClearKey(false); }}
              placeholder={loadedKeyForProvider ? '已保存' : '粘贴 API Key'}
              autoComplete="off"
            />
          </label>
          <label className="kr-settings__check">
            <input type="checkbox" checked={clearKey} onChange={(event) => setClearKey(event.target.checked)} />
            <span>清除已保存的 Tavily Key</span>
          </label>
        </>
      ) : null}

      {isNativeProvider ? (
        <div className="kr-web-search-native">
          <label className="kr-settings__check">
            <input
              type="checkbox"
              checked={native}
              onChange={(event) => setNative(event.target.checked)}
            />
            <span>
              开启高级模式：由 {providerLabel} 在服务端联网 <ExperimentalMark size={20} />
            </span>
          </label>
          {chatModel === undefined ? (
            <p className="kr-muted">正在读取当前会话模型…</p>
          ) : provider === 'deepseek' ? (
            !native ? null : nativeCompatibilityNote ? (
              <div className="kr-web-search-warning" role="alert">
                {nativeCompatibilityNote} 将自动回退到 DeepSeek 普通搜索（使用 DeepSeek API Key，按搜索用量计费），不会切换服务商；切回 DeepSeek 官方模型后自动恢复高级模式。
              </div>
            ) : (
              <p className="kr-muted">当前会话模型：{currentModelLabel}。DeepSeek 将使用 deepseek_web_search / deepseek_read_url 在服务端联网，支持 Anthropic Messages、OpenAI Responses 与 OpenAI Chat Completions；不需要单独的搜索 Key，按模型 Token 用量计费。</p>
            )
          ) : nativeCompatibilityNote ? (
            <div className="kr-web-search-warning" role="alert">
              MiMo 没有独立的搜索 API，无法回退到普通搜索。{nativeCompatibilityNote} 请切换到 MiMo 官方模型并使用 OpenAI Chat Completions；也可改选 DeepSeek / Tavily。
            </div>
          ) : (
            <div className="kr-web-search-warning" role="note">
              <strong>MiMo 需单独开通：</strong>请先在 MiMo 控制台开通「联网服务插件」。未开通时请求会失败、不会执行搜索；已发出的模型请求仍可能按 MiMo 规则计费。当前会话模型：{currentModelLabel}。
              {native ? null : ' MiMo 没有独立的搜索 API，联网必须开启高级模式。'}
            </div>
          )}
        </div>
      ) : (
        <p className="kr-muted">Tavily 只提供独立搜索 API，不支持高级模式。</p>
      )}

      <details className="kr-settings__details">
        <summary>说明：搜索地址、会发送什么、抓取限制</summary>
        <div className="kr-settings__details-body">
          <p className="kr-muted">普通搜索（未开启高级模式，或高级模式未生效而回退时）：DeepSeek 使用独立搜索 API，地址跟随「模型服务」中 DeepSeek 服务商，并复用该 Key；Tavily 使用官方地址并需单独填写 Key。搜索地址不能自定义。</p>
          <p className="kr-muted">高级模式：由所选服务商在其服务端联网，仅 DeepSeek 与 MiMo 支持。DeepSeek 使用 deepseek_web_search / deepseek_read_url，支持 Anthropic Messages、OpenAI Responses 与 OpenAI Chat Completions，按模型 Token 计费。MiMo 使用 web_search，官方只支持 OpenAI Chat Completions，且需先在 MiMo 控制台开通联网服务插件。</p>
          <p className="kr-muted">高级模式偏好会保留：当问答页输入框下方当前会话模型不是同一服务商官方模型（或 MiMo 协议不兼容）时，本次不会启用服务端联网。DeepSeek 会自动回退到联网设置所选 DeepSeek 的普通搜索 API（按搜索用量计费），不会切换到其他服务商；MiMo 没有独立搜索 API，无法回退，本次不会联网。切回匹配模型后下一次发送自动恢复高级模式。</p>
          <p className="kr-muted">MiMo 没有独立的搜索 API，只能使用高级模式。</p>
          <p className="kr-muted">问题与检索词等相关内容会发给服务商；关闭总开关即完全不联网。抓取会拒绝回环/内网/链路本地地址；回答只保留短引用与原始链接，抓取正文不写入应用问答记录（外部 Agent 的会话日志仍可能保存工具结果）。</p>
        </div>
      </details>
      <div className="kr-settings__actions">
        <button type="button" onClick={() => void save()} disabled={busy}>保存联网设置</button>
        <button type="button" onClick={() => void test()} disabled={busy || !config?.has_key || native} title={native ? '高级模式由对话模型服务商在服务端联网，不使用搜索连接测试' : undefined}>测试连接</button>
        {message ? <span role="status">{message}</span> : null}
      </div>
    </div>
  );
}
