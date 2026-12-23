/**
 * 翻译模型配置：只保存非敏感字段；API Key 走 encrypted secrets（translation.api_key）。
 *
 * 端点使用 OpenAI 兼容的 chat completions 协议；提示词、温度与超时由应用统一固定，
 * 不向用户公开、也不通过设置修改。保存时只做传输层校验（https / 本机 http）。
 */
import {
  TRANSLATION_TARGETS,
  type ModelApiType,
  type TranslationConfigRecord,
  type TranslationConfigUpdate
} from '@studianda/shared';
import { assertEndpointTransport, assertPlainEndpointUrl, isLocalOrLanHost } from './net-policy.js';
import { resolveTaskModel } from './model-providers.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';

/** settings 表里的键：只存 JSON 字符串，不含密钥。 */
export const TRANSLATION_CONFIG_KEY = 'translation.config';
/** encrypted secrets 里的键。 */
export const TRANSLATION_API_KEY_SECRET = 'translation.api_key';

export interface TranslationModelConfig {
  baseUrl: string;
  model: string;
  targetLanguage: string;
  /** 内部固定提示词；不通过设置暴露。 */
  systemPrompt: string;
  /** 内部固定温度；不通过设置暴露。 */
  temperature: number;
  /** 内部固定超时；不通过设置暴露。 */
  timeoutMs: number;
  /** 运行时私有：解析后的密钥与协议，不写进 settings。 */
  apiKey?: string;
  apiType?: ModelApiType;
  authType?: 'api_key' | 'plan';
  headers?: Record<string, string>;
}

export const DEFAULT_TRANSLATION_SYSTEM_PROMPT =
  '你是严谨的学术文献翻译引擎。请忠实翻译，不解释、不总结、不添加原文没有的内容；' +
  '保留数字、公式、引文编号、专有名词与段落结构。只输出要求的 JSON，不要 Markdown 代码块。';

const DEFAULT_CONFIG: TranslationModelConfig = {
  baseUrl: '',
  model: '',
  targetLanguage: 'zh-CN',
  systemPrompt: DEFAULT_TRANSLATION_SYSTEM_PROMPT,
  temperature: 0.2,
  timeoutMs: 120_000
};

function normalizeBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  return raw.replace(/\/+$/, '');
}

/** 把任意（旧版/损坏）settings JSON 解析成安全默认值；不抛错。 */
export function parseTranslationConfig(raw: string | undefined): TranslationModelConfig {
  const fallback = { ...DEFAULT_CONFIG };
  if (!raw) return fallback;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
  const record = parsed as Record<string, unknown>;
  const baseUrl = normalizeBaseUrl(record.baseUrl ?? record.base_url);
  const model = typeof record.model === 'string' ? record.model.trim() : '';
  const targetLanguage =
    typeof (record.targetLanguage ?? record.target_language) === 'string'
      ? String(record.targetLanguage ?? record.target_language).trim()
      : DEFAULT_CONFIG.targetLanguage;
  return {
    baseUrl,
    model: model.slice(0, 200),
    targetLanguage: (targetLanguage || DEFAULT_CONFIG.targetLanguage).slice(0, 40),
    // 旧版保存过提示词/温度/超时也一律忽略：这些参数由应用固定，避免不同用户之间译文口径漂移。
    systemPrompt: DEFAULT_TRANSLATION_SYSTEM_PROMPT,
    temperature: DEFAULT_CONFIG.temperature,
    timeoutMs: DEFAULT_CONFIG.timeoutMs
  };
}

/** 校验并保存配置；只写 settings，不写密钥。 */
export function saveTranslationConfig(
  store: Store,
  input: TranslationConfigUpdate
): TranslationModelConfig {
  const current = parseTranslationConfig(store.getSettings()[TRANSLATION_CONFIG_KEY]);
  const baseUrl = input.base_url === undefined ? current.baseUrl : normalizeBaseUrl(input.base_url);
  if (baseUrl) {
    try {
      assertEndpointTransport(baseUrl, '翻译模型地址');
      const parsed = new URL(baseUrl);
      assertPlainEndpointUrl(parsed, '翻译模型地址');
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : '翻译模型地址不正确');
    }
  }
  const model = input.model === undefined ? current.model : String(input.model).trim();
  if (model.length > 200) throw new Error('模型名称过长');
  const targetLanguage =
    input.target_language === undefined
      ? current.targetLanguage
      : String(input.target_language).trim();
  if (!targetLanguage) throw new Error('目标语言不能为空');
  const next: TranslationModelConfig = {
    ...current,
    baseUrl,
    model,
    targetLanguage: targetLanguage.slice(0, 40)
  };
  store.updateSettings({
    [TRANSLATION_CONFIG_KEY]: JSON.stringify({
      baseUrl: next.baseUrl,
      model: next.model,
      targetLanguage: next.targetLanguage
    })
  });
  return next;
}

/** 读取配置并按密钥/端点给出 configured。 */
export function readTranslationConfig(
  store: Store,
  secrets: SecretStore
): TranslationConfigRecord {
  const settings = store.getSettings();
  const config = parseTranslationConfig(settings[TRANSLATION_CONFIG_KEY]);
  // 用途分配优先：绑定后端点/模型/密钥都来自服务商注册表，旧 translation.config 仅作回退。
  const binding = resolveTaskModel(settings, secrets, 'translation');
  const baseUrl = binding?.baseUrl ?? config.baseUrl;
  const model = binding?.modelId ?? config.model;
  const hasApiKey = binding ? Boolean(binding.apiKey) : secrets.has(TRANSLATION_API_KEY_SECRET);
  // 本地/局域网端点（Ollama、LM Studio）通常不需要 Key；远程端点没有 Key 时仍可保存，
  // 但 configured=false，界面会明确提示，避免点翻译才报 401。
  let valid = false;
  let local = false;
  try {
    assertEndpointTransport(baseUrl, '翻译模型地址');
    const parsed = new URL(baseUrl);
    assertPlainEndpointUrl(parsed, '翻译模型地址');
    valid = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    local = isLocalOrLanHost(parsed.hostname);
  } catch {
    local = false;
  }
  const configured = Boolean(valid && baseUrl && model && (hasApiKey || local));
  return {
    base_url: baseUrl,
    model,
    target_language: config.targetLanguage,
    targets: [...TRANSLATION_TARGETS],
    has_api_key: hasApiKey,
    configured
  };
}

/** 当前正在使用的内部配置（调用模型时用）。 */
export function currentTranslationConfig(store: Store): TranslationModelConfig {
  return parseTranslationConfig(store.getSettings()[TRANSLATION_CONFIG_KEY]);
}

/** 把用户填入的 Key 写入 Core 内存；持久化由宿主 setSecret 完成。 */
export function applyTranslationSecret(
  secrets: SecretStore,
  input: Pick<TranslationConfigUpdate, 'api_key' | 'clear_api_key'>
): void {
  if (input.clear_api_key) {
    secrets.clear(TRANSLATION_API_KEY_SECRET);
    return;
  }
  if (typeof input.api_key === 'string' && input.api_key.trim()) {
    secrets.set(TRANSLATION_API_KEY_SECRET, input.api_key.trim());
  }
}
