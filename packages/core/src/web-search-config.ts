/**
 * 联网搜索配置：provider、条数、密钥状态。
 *
 * 搜索地址固定：DeepSeek 复用「模型服务」中 DeepSeek 服务商的 Base URL，Tavily 用官方地址，
 * 不接受客户端自定义。密钥只进 SecretStore（DeepSeek 复用 `agent.provider.deepseek.api_key`，
 * 旧版 `web.search.api_key` 仅作回退），不写 settings；provider 调用与筛选在 web-search.ts。
 */
import {
  WEB_SEARCH_PROVIDERS,
  isWebSearchProviderId,
  type WebSearchConfigRecord,
  type WebSearchConfigUpdate,
  type WebSearchProviderId
} from '@studianda/shared';
import { PROVIDERS_SETTINGS_KEY, parseProviders, providerApiKey } from './model-providers.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';

export const WEB_SEARCH_SECRET = 'web.search.api_key';

export class WebSearchConfigError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'WebSearchConfigError';
    this.status = status;
  }
}

function readBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

function readProvider(value: string | undefined): WebSearchProviderId {
  return isWebSearchProviderId(value) ? value : 'deepseek';
}

function readMaxResults(value: string | undefined): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 8;
  return Math.min(12, Math.max(3, Math.trunc(parsed)));
}

/** 官方搜索地址；不再由用户填写，避免把搜索请求引到任意端点。 */
const TAVILY_BASE_URL = 'https://api.tavily.com';

function hostOf(raw: string): string {
  try { return new URL(raw).hostname.toLowerCase(); } catch { return ''; }
}

/**
 * DeepSeek 搜索与对话共用同一个 API：优先复用「模型服务」里配置的 DeepSeek 服务商
 * （id = deepseek，或 Base URL 指向 api.deepseek.com 的自定义服务商）的密钥与地址。
 * 找不到时回退旧版单独保存的搜索密钥，兼容升级前已经填过 Key 的用户。
 */
function deepseekModelProvider(
  store: Store,
  secrets: SecretStore
): { apiKey: string; baseUrl: string } | null {
  const providers = parseProviders(store.getSettings()[PROVIDERS_SETTINGS_KEY]);
  const candidates = [
    ...providers.filter((provider) => provider.id === 'deepseek'),
    ...providers.filter((provider) => provider.id !== 'deepseek' && hostOf(provider.base_url) === 'api.deepseek.com')
  ];
  for (const provider of candidates) {
    const apiKey = providerApiKey(secrets, provider.id);
    if (apiKey) return { apiKey, baseUrl: provider.base_url || 'https://api.deepseek.com' };
  }
  return null;
}

function searchApiKey(store: Store, secrets: SecretStore, provider: WebSearchProviderId): string {
  // MiMo 没有独立的搜索 API；它的联网能力只通过高级模式（服务端 web_search）使用。
  if (provider === 'mimo') return '';
  if (provider === 'deepseek') {
    const modelKey = deepseekModelProvider(store, secrets)?.apiKey;
    if (modelKey) return modelKey;
    // 兼容旧版：升级前单独保存的搜索密钥；记录过 Key 属于哪个服务商后，
    // 不再把 Tavily 的 Key 误用给 DeepSeek（反之亦然）。
    const keyProvider = store.getSettings()['web_search.key_provider'];
    if (keyProvider && keyProvider !== 'deepseek') return '';
  }
  return secrets.get(WEB_SEARCH_SECRET)?.trim() ?? '';
}

/** 搜索地址固定：DeepSeek 跟随模型服务里的服务商地址，Tavily 用官方地址，不允许用户改。 */
function searchBaseUrl(store: Store, secrets: SecretStore, provider: WebSearchProviderId): string {
  if (provider === 'mimo') return '';
  if (provider === 'deepseek') {
    return deepseekModelProvider(store, secrets)?.baseUrl ?? 'https://api.deepseek.com';
  }
  return TAVILY_BASE_URL;
}

export function getWebSearchConfig(store: Store, secrets: SecretStore): WebSearchConfigRecord {
  const settings = store.getSettings();
  const provider = readProvider(settings['web_search.provider']);
  // 旧版本曾允许 Tavily + native 并存；Tavily 没有服务端联网工具，读取时直接归一为普通模式。
  const storedNative = readBoolean(settings['web_search.native'], false);
  return {
    enabled: readBoolean(settings['web_search.enabled'], false),
    provider,
    base_url: searchBaseUrl(store, secrets, provider),
    max_results: readMaxResults(settings['web_search.max_results']),
    send_original_question: readBoolean(settings['web_search.send_original_question'], true),
    native: provider === 'tavily' ? false : storedNative,
    has_key: Boolean(searchApiKey(store, secrets, provider))
  };
}

export function saveWebSearchConfig(
  store: Store,
  secrets: SecretStore,
  input: WebSearchConfigUpdate
): WebSearchConfigRecord {
  const current = getWebSearchConfig(store, secrets);
  const provider = input.provider ?? current.provider;
  if (!isWebSearchProviderId(provider)) throw new WebSearchConfigError(400, '不支持的搜索服务');
  // 搜索地址固定（DeepSeek 跟随模型服务地址、Tavily 用官方地址）：忽略客户端传来的 base_url。
  const baseUrl = searchBaseUrl(store, secrets, provider);
  const maxResults = input.max_results === undefined ? current.max_results : input.max_results;
  if (!Number.isFinite(maxResults) || maxResults < 3 || maxResults > 12) {
    throw new WebSearchConfigError(400, '单次检索条数必须在 3–12 之间');
  }
  const apiKey = input.api_key?.trim() ?? '';
  if (apiKey.length > 8192) throw new WebSearchConfigError(400, '密钥过长');
  if (input.clear_api_key) {
    secrets.clear(WEB_SEARCH_SECRET);
    store.updateSettings({ 'web_search.key_provider': '' });
  } else if (apiKey) {
    secrets.set(WEB_SEARCH_SECRET, apiKey);
    // 记录密钥属于哪个服务商，避免切换服务商后把旧 Key 误用过去。
    store.updateSettings({ 'web_search.key_provider': provider });
  }
  const hasKey = Boolean(searchApiKey(store, secrets, provider));
  const enabled = input.enabled ?? current.enabled;
  const native = input.native ?? current.native;
  // 高级模式只能跟随所选服务商：DeepSeek / MiMo 有服务端联网工具，Tavily 没有。
  if (native && provider !== 'deepseek' && provider !== 'mimo') {
    throw new WebSearchConfigError(400, '高级模式只支持 DeepSeek 或 MiMo；Tavily 仅提供独立搜索 API');
  }
  if (provider === 'mimo' && !native) {
    throw new WebSearchConfigError(400, 'MiMo 没有独立的搜索 API，只能开启高级模式（由 MiMo 在服务端联网）；请勾选高级模式，或改选 DeepSeek / Tavily');
  }
  // 高级模式使用当前对话模型服务商的密钥；这里不需要（也不要求）搜索服务商 Key。
  if (enabled && !native && !hasKey) {
    throw new WebSearchConfigError(
      400,
      provider === 'deepseek'
        ? '启用联网搜索前，请先在「模型服务」中添加 DeepSeek 服务商并填写 API Key（联网搜索复用该密钥）'
        : '启用联网搜索前需要填写 Tavily API Key'
    );
  }
  store.updateSettings({
    'web_search.enabled': enabled ? 'true' : 'false',
    'web_search.provider': provider,
    'web_search.base_url': baseUrl,
    'web_search.max_results': String(Math.trunc(maxResults)),
    'web_search.send_original_question': (input.send_original_question ?? current.send_original_question) ? 'true' : 'false',
    'web_search.native': native ? 'true' : 'false'
  });
  return getWebSearchConfig(store, secrets);
}

/** 使用前校验：未启用/无密钥时抛 403，由路由转成可见错误。 */
function requireSearchKey(store: Store, secrets: SecretStore, config: WebSearchConfigRecord): string {
  const apiKey = searchApiKey(store, secrets, config.provider);
  if (!apiKey) {
    throw new WebSearchConfigError(
      400,
      config.provider === 'deepseek'
        ? '尚未配置 DeepSeek API Key：请先到「模型服务」添加 DeepSeek 服务商并填写密钥（联网搜索复用该密钥）'
        : '尚未填写 Tavily API Key'
    );
  }
  return apiKey;
}

export function webSearchConfigForUse(store: Store, secrets: SecretStore): WebSearchConfigRecord & { apiKey: string } {
  const config = getWebSearchConfig(store, secrets);
  if (!config.enabled) throw new WebSearchConfigError(403, '联网搜索未启用');
  // 高级模式配置下列表模型可能不匹配而回退到同一服务商的普通搜索 API；
  // 是否真的允许 web.search / web.fetch 由每轮 turn-context.nativeWeb 决定，而不是这里一刀切。
  if (config.provider === 'mimo') {
    throw new WebSearchConfigError(400, 'MiMo 没有独立的搜索 API，只能使用高级模式（服务端联网），不能调用 web.search / web.fetch');
  }
  return { ...config, apiKey: requireSearchKey(store, secrets, config) };
}

/** 测试连接：只要有 Key 就允许，不要求已经启用。 */
export function webSearchConfigForTest(store: Store, secrets: SecretStore): WebSearchConfigRecord & { apiKey: string } {
  const config = getWebSearchConfig(store, secrets);
  if (config.native) {
    throw new WebSearchConfigError(400, '高级模式由对话模型服务商在服务端联网，没有可单独测试的搜索接口；请直接在对话中验证');
  }
  if (config.provider === 'mimo') {
    throw new WebSearchConfigError(400, 'MiMo 没有独立的搜索 API，只能开启高级模式');
  }
  return { ...config, apiKey: requireSearchKey(store, secrets, config) };
}

/** 供设置页展示：不泄露密钥，只给 provider 列表与当前状态。 */
export { WEB_SEARCH_PROVIDERS };
