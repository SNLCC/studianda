/**
 * 模型服务商注册表与「用途 → 模型」绑定。
 *
 * 设计取舍：
 * - 服务商与模型列表存在 settings 的 `agent.providers`（非敏感 JSON），不经过
 *   `/settings` 通用写接口，而由 `/model/providers` 校验后写入。
 * - 每个服务商的 API Key 单独加密保存为 `agent.provider.<id>.api_key`，与
 *   Zotero/翻译密钥共用同一条 safeStorage 落盘链路；服务商删除时界面负责清密钥。
 * - 用途绑定只存 profile id（`providerId|modelId`），不复制端点/密钥；翻译、视觉、
 *   Agent 计算在运行时按绑定解析，避免「改一次服务商要改四处配置」。
 * - 旧版 `translation.config` / `agent.compute.*` 保留为未绑定时的回退，升级后
 *   不会突然不能翻译/提问。
 */
import type {
  ModelCapability,
  ModelCatalogRecord,
  ModelProfileRecord,
  ModelProviderModelRecord,
  ModelProviderRecord,
  ModelTaskId
} from '@studianda/shared';
import { assertEndpointTransport, assertPlainEndpointUrl } from './net-policy.js';
import { isMiMoEndpoint } from './model-client.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';

export const PROVIDERS_SETTINGS_KEY = 'agent.providers';
export const PROVIDERS_REVISION_KEY = 'agent.providers.revision';
export const PROVIDERS_REVISION = '2';
export const MODEL_TASKS_SETTINGS_KEY = 'agent.model.tasks';
export const ACTIVE_MODEL_SETTINGS_KEY = 'agent.model.active';

export const MODEL_TASKS: readonly ModelTaskId[] = ['chat', 'translation', 'vision', 'region', 'audio', 'safety'];

/** 每个用途需要模型具备的能力标记（界面据此过滤，解析时不再强校验）。 */
export const TASK_CAPABILITY: Record<ModelTaskId, ModelCapability> = {
  chat: 'chat',
  translation: 'chat',
  vision: 'vision',
  region: 'vision',
  audio: 'audio',
  // 安全审核模型（如本地 Qwen3Guard）按对话协议调用，用来做内容安全复核。
  safety: 'chat'
};

const CAPABILITIES: readonly ModelCapability[] = [
  'chat',
  'vision',
  'audio',
  'reasoning',
  'embedding'
];

/** 服务商 id 只允许安全字符：它同时是加密密钥名的一部分。 */
const PROVIDER_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function isModelTaskId(value: unknown): value is ModelTaskId {
  return typeof value === 'string' && (MODEL_TASKS as readonly string[]).includes(value);
}

export function isSafeProviderId(value: unknown): value is string {
  return typeof value === 'string' && PROVIDER_ID.test(value);
}

export function providerSecretName(providerId: string): string {
  return 'agent.provider.' + providerId + '.api_key';
}

export function profileIdOf(providerId: string, modelId: string): string {
  return providerId + '|' + modelId;
}

export function parseProfileId(value: string): { providerId: string; modelId: string } | null {
  const index = value.indexOf('|');
  if (index <= 0 || index === value.length - 1) return null;
  const providerId = value.slice(0, index);
  const modelId = value.slice(index + 1);
  if (!isSafeProviderId(providerId) || !modelId.trim()) return null;
  return { providerId, modelId };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseCapabilities(value: unknown): ModelCapability[] {
  if (!Array.isArray(value)) return ['chat'];
  const result = value.filter(
    (item): item is ModelCapability =>
      typeof item === 'string' && (CAPABILITIES as readonly string[]).includes(item)
  );
  return result.length > 0 ? [...new Set(result)] : ['chat'];
}

const THINKING_LEVELS: readonly string[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

function parseThinkingLevels(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const levels = value.filter(
    (item): item is string => typeof item === 'string' && THINKING_LEVELS.includes(item)
  );
  return levels.length > 0 ? [...new Set(levels)] : undefined;
}

function parseModels(value: unknown): ModelProviderModelRecord[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const models: ModelProviderModelRecord[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = text(record.id);
    if (!id || id.length > 200 || seen.has(id)) continue;
    seen.add(id);
    const thinkingLevels = parseThinkingLevels(record.thinking_levels);
    models.push({
      id,
      name: text(record.name) || id,
      capabilities: parseCapabilities(record.capabilities),
      ...(thinkingLevels ? { thinking_levels: thinkingLevels } : {})
    });
  }
  return models;
}

function parseHeaders(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const headers: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const name = key.trim();
    if (!name || /[\r\n:]/.test(name)) continue;
    if (typeof item !== 'string' || /[\r\n]/.test(item)) continue;
    headers[name] = item;
  }
  return headers;
}

/** 宽容解析 settings 里的服务商 JSON：坏条目丢弃，不让整个列表不可用。 */
export function parseProviders(raw: unknown): ModelProviderRecord[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const providers: ModelProviderRecord[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    if (!isSafeProviderId(id) || seen.has(id)) continue;
    seen.add(id);
    const apiType: 'openai' | 'anthropic' | 'openai-responses' =
      record.api_type === 'anthropic'
        ? 'anthropic'
        : record.api_type === 'openai-responses'
          ? 'openai-responses'
          : 'openai';
    const authType = record.auth_type === 'plan' ? 'plan' : 'api_key';
    providers.push({
      id,
      name: text(record.name) || id,
      base_url: text(record.base_url).replace(/\/+$/, ''),
      api_type: apiType,
      auth_type: authType,
      headers: parseHeaders(record.headers),
      models: parseModels(record.models),
      ...(record.models_fetched === true ? { models_fetched: true } : {})
    });
  }
  return providers;
}

/** 校验并规范化界面保存的服务商列表；错误信息直接给用户看。 */
export function validateProviders(raw: unknown): ModelProviderRecord[] {
  const providers = parseProviders(raw);
  if (!Array.isArray(raw) && typeof raw !== 'object') throw new Error('服务商列表格式不正确');
  const inputLength = Array.isArray(raw) ? raw.length : 0;
  if (inputLength > providers.length) {
    throw new Error('有服务商缺少合法 id（只能用小写字母、数字、下划线、短横线）或 id 重复。');
  }
  const ids = new Set<string>();
  for (const provider of providers) {
    if (ids.has(provider.id)) throw new Error('服务商 id 重复：' + provider.id);
    ids.add(provider.id);
    if (!provider.name) throw new Error('服务商名称不能为空');
    if (!provider.base_url) throw new Error(provider.name + ' 缺少 Base URL');
    assertEndpointTransport(provider.base_url, provider.name + ' 的 Base URL');
    assertPlainEndpointUrl(new URL(provider.base_url), provider.name + ' 的 Base URL');
    provider.models.forEach((model, index) => {
      if (!model.id) throw new Error(provider.name + ' 第 ' + (index + 1) + ' 个模型缺少 id');
    });
  }
  return providers;
}

/** 宽容解析用途绑定：坏值丢弃，未绑定返回空对象。 */
export function parseTaskBindings(raw: unknown): Partial<Record<ModelTaskId, string>> {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const result: Partial<Record<ModelTaskId, string>> = {};
  for (const task of MODEL_TASKS) {
    const value = (parsed as Record<string, unknown>)[task];
    if (typeof value !== 'string' || !parseProfileId(value)) continue;
    result[task] = value;
  }
  return result;
}

export function readTaskBindings(settings: Record<string, string>): Partial<Record<ModelTaskId, string>> {
  return parseTaskBindings(settings[MODEL_TASKS_SETTINGS_KEY]);
}

export function findProvider(providers: ModelProviderRecord[], id: string): ModelProviderRecord | null {
  return providers.find((provider) => provider.id === id) ?? null;
}

export function findModel(
  provider: ModelProviderRecord,
  modelId: string
): ModelProviderModelRecord | null {
  return provider.models.find((model) => model.id === modelId) ?? null;
}

function hydrate(
  providers: ModelProviderRecord[],
  idValue: string | undefined
): { provider: ModelProviderRecord; model: ModelProviderModelRecord } | null {
  if (!idValue) return null;
  const parsed = parseProfileId(idValue);
  if (!parsed) return null;
  const provider = findProvider(providers, parsed.providerId);
  if (!provider) return null;
  const model = findModel(provider, parsed.modelId);
  if (!model) return null;
  return { provider, model };
}

export function listProfiles(providers: ModelProviderRecord[]): ModelProfileRecord[] {
  return providers.flatMap((provider) =>
    provider.models.map((model) => ({
      id: profileIdOf(provider.id, model.id),
      name: provider.name + ' · ' + model.name,
      provider_id: provider.id,
      provider_name: provider.name,
      base_url: provider.base_url,
      model: model.id,
      capabilities: model.capabilities,
      thinking_levels: model.thinking_levels ?? []
    }))
  );
}

export function buildModelCatalog(
  settings: Record<string, string>,
  secrets?: SecretStore
): ModelCatalogRecord {
  const providers = parseProviders(settings[PROVIDERS_SETTINGS_KEY]).map((provider) => ({
    ...provider,
    ...(secrets ? { has_key: Boolean(providerApiKey(secrets, provider.id)) } : {})
  }));
  return {
    providers,
    profiles: listProfiles(providers),
    bindings: readTaskBindings(settings)
  };
}

export function providerApiKey(secrets: SecretStore, providerId: string): string | undefined {
  const value = secrets.get(providerSecretName(providerId));
  return value?.trim() ? value.trim() : undefined;
}

export interface ResolvedTaskModel {
  task: ModelTaskId;
  providerId: string;
  providerName: string;
  modelId: string;
  modelName: string;
  baseUrl: string;
  apiType: 'openai' | 'anthropic' | 'openai-responses';
  authType: 'api_key' | 'plan';
  headers: Record<string, string>;
  apiKey?: string;
  capabilities: ModelCapability[];
}

/**
 * 按用途解析当前绑定的模型；没有绑定 / 绑定失效时返回 null。
 *
 * 不在这里校验能力标签：用户可能在自动识别后手动取消勾选，仍希望继续用；
 * 界面负责在分配时过滤，运行时只保证模型存在。
 */
export function resolveTaskModel(
  settings: Record<string, string>,
  secrets: SecretStore,
  task: ModelTaskId
): ResolvedTaskModel | null {
  const providers = parseProviders(settings[PROVIDERS_SETTINGS_KEY]);
  const bindings = readTaskBindings(settings);
  const hydrated = hydrate(providers, bindings[task]);
  if (!hydrated) return null;
  return {
    task,
    providerId: hydrated.provider.id,
    providerName: hydrated.provider.name,
    modelId: hydrated.model.id,
    modelName: hydrated.model.name,
    baseUrl: hydrated.provider.base_url,
    apiType: hydrated.provider.api_type,
    authType: hydrated.provider.auth_type,
    headers: hydrated.provider.headers,
    apiKey: providerApiKey(secrets, hydrated.provider.id),
    capabilities: hydrated.model.capabilities
  };
}

/** 生成请求头：按鉴权类型选择 Bearer / api-key / x-api-key，再合并用户自定义头。 */
export function authHeaders(
  provider: Pick<ModelProviderRecord, 'api_type' | 'auth_type' | 'headers'> & { base_url?: string },
  apiKey?: string
): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...provider.headers };
  if (!apiKey) return headers;
  // MiMo 官方支持 api-key 与 Bearer；统一用 api-key（含 Anthropic Messages，官方未列 x-api-key）。
  if (provider.auth_type === 'plan' || isMiMoEndpoint(provider.base_url)) headers['api-key'] = apiKey;
  else if (provider.api_type === 'anthropic') headers['x-api-key'] = apiKey;
  else headers.authorization = 'Bearer ' + apiKey;
  return headers;
}

/** 保存一个用途的绑定；profileId 为空表示清空。返回最新目录。 */
export function saveTaskBinding(
  store: Store,
  task: ModelTaskId,
  profileId: string | null,
  secrets?: SecretStore
): ModelCatalogRecord {
  if (!isModelTaskId(task)) throw new Error('未知的用途：' + String(task));
  const settings = store.getSettings();
  const providers = parseProviders(settings[PROVIDERS_SETTINGS_KEY]);
  const bindings = readTaskBindings(settings);
  if (profileId) {
    const hydrated = hydrate(providers, profileId);
    if (!hydrated) throw new Error('模型不存在或服务商已删除，请重新选择。');
    bindings[task] = profileId;
  } else {
    delete bindings[task];
  }
  const patch: Record<string, string> = {
    [MODEL_TASKS_SETTINGS_KEY]: JSON.stringify(bindings)
  };
  if (task === 'chat') {
    patch[ACTIVE_MODEL_SETTINGS_KEY] = bindings.chat ?? '';
  }
  store.updateSettings(patch);
  return buildModelCatalog(store.getSettings(), secrets);
}

/**
 * 清理旧版内置的预设模型。
 *
 * 旧的快捷项直接把模型写进 provider.models，导致用户还没填 Key、没读取模型就先看到
 * 一排模型。新版改为 key 保存后读取、用户从下拉框选择；这里只清一次，之后带
 * models_fetched 标记的列表不再动。
 */
export function migrateLegacyProviderModels(store: Store): void {
  const settings = store.getSettings();
  const providers = parseProviders(settings[PROVIDERS_SETTINGS_KEY]);
  const legacyPresetIds = new Set(['deepseek', 'mimo', 'mimo-plan']);
  const cleaned = providers.map((provider) =>
    provider.models_fetched || !legacyPresetIds.has(provider.id)
      ? provider
      : { ...provider, models: [] }
  );
  // 被清掉的模型如果还被用途绑定引用，一并清空，避免界面显示“已分配但模型不存在”。
  const profiles = new Set(
    cleaned.flatMap((provider) => provider.models.map((model) => provider.id + '|' + model.id))
  );
  const bindings = readTaskBindings(settings);
  for (const task of MODEL_TASKS) {
    if (bindings[task] && !profiles.has(bindings[task])) delete bindings[task];
  }
  const changed =
    JSON.stringify(cleaned) !== JSON.stringify(providers) ||
    JSON.stringify(bindings) !== JSON.stringify(readTaskBindings(settings));
  if (!changed && settings[PROVIDERS_REVISION_KEY] === PROVIDERS_REVISION) return;
  store.updateSettings({
    [PROVIDERS_SETTINGS_KEY]: JSON.stringify(cleaned),
    [MODEL_TASKS_SETTINGS_KEY]: JSON.stringify(bindings),
    [ACTIVE_MODEL_SETTINGS_KEY]: bindings.chat ?? '',
    [PROVIDERS_REVISION_KEY]: PROVIDERS_REVISION
  });
}

/** 保存服务商列表（校验后写入 settings）。返回最新目录。 */
export function saveProviders(store: Store, raw: unknown, secrets?: SecretStore): ModelCatalogRecord {
  const providers = validateProviders(raw);
  store.updateSettings({ [PROVIDERS_SETTINGS_KEY]: JSON.stringify(providers) });
  return buildModelCatalog(store.getSettings(), secrets);
}
