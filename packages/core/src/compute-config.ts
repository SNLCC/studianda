import type { ComputeConfigRecord, ComputeConfigUpdate } from '@studianda/shared';
import { assertEndpointTransport, assertPlainEndpointUrl } from './net-policy.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';

const BASE_URL_KEY = 'agent.compute.base_url';
const MODEL_KEY = 'agent.compute.model';
export const COMPUTE_API_KEY_SECRET = 'agent.compute.api_key';
const TIMEOUT_MS = 120_000;

export interface ComputeModelConfig {
  baseUrl: string;
  model: string;
  temperature: number;
  timeoutMs: number;
}

function normalizeBaseUrl(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  return raw.replace(/\/+$/, '');
}

function validateBaseUrl(value: string): void {
  if (!value) return;
  assertEndpointTransport(value, 'compute 模型地址');
  assertPlainEndpointUrl(new URL(value), 'compute 模型地址');
}

export function readComputeConfig(store: Store, secrets: SecretStore): ComputeConfigRecord {
  const settings = store.getSettings();
  const baseUrl = normalizeBaseUrl(settings[BASE_URL_KEY]);
  const model = String(settings[MODEL_KEY] ?? '').trim();
  const hasApiKey = Boolean(secrets.get(COMPUTE_API_KEY_SECRET));
  return {
    base_url: baseUrl,
    model,
    has_api_key: hasApiKey,
    configured: Boolean(baseUrl && model),
  };
}

export function currentComputeConfig(store: Store): ComputeModelConfig {
  const settings = store.getSettings();
  return {
    baseUrl: normalizeBaseUrl(settings[BASE_URL_KEY]),
    model: String(settings[MODEL_KEY] ?? '').trim(),
    temperature: 0.2,
    timeoutMs: TIMEOUT_MS,
  };
}

export function saveComputeConfig(store: Store, secrets: SecretStore, input: ComputeConfigUpdate): ComputeConfigRecord {
  const current = store.getSettings();
  const baseUrl = input.base_url === undefined ? normalizeBaseUrl(current[BASE_URL_KEY]) : normalizeBaseUrl(input.base_url);
  const model = input.model === undefined ? String(current[MODEL_KEY] ?? '').trim() : String(input.model).trim();
  if (baseUrl) validateBaseUrl(baseUrl);
  if (model.length > 200) throw new Error('模型名称过长');
  if (input.clear_api_key) secrets.clear(COMPUTE_API_KEY_SECRET);
  else if (typeof input.api_key === 'string' && input.api_key.trim()) secrets.set(COMPUTE_API_KEY_SECRET, input.api_key.trim());
  store.updateSettings({ [BASE_URL_KEY]: baseUrl, [MODEL_KEY]: model });
  return readComputeConfig(store, secrets);
}

export function computeApiKey(secrets: SecretStore): string | undefined {
  return secrets.get(COMPUTE_API_KEY_SECRET);
}
