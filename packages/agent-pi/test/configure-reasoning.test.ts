import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { piProviderBaseUrl, writePiRuntimeConfig } from '../src/index.js';

type ModelsConfig = {
  providers: { studianda: { baseUrl: string; authHeader: boolean; headers?: Record<string, string>; models: Array<Record<string, unknown>> } };
};

function modelsFor(input: Parameters<typeof writePiRuntimeConfig>[0]): ModelsConfig {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-reasoning-'));
  try {
    const config = writePiRuntimeConfig({ ...input, agentDir: dir, bridgeCommand: 'node', bridgeArgs: [] });
    return JSON.parse(readFileSync(config.modelsPath, 'utf8')) as ModelsConfig;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('PI reasoning configuration', () => {
  it('normalizes DeepSeek OpenAI preset bases to the official Anthropic base', () => {
    for (const base of ['https://api.deepseek.com', 'https://api.deepseek.com/v1', 'https://api.deepseek.com/anthropic/v1/messages']) {
      expect(piProviderBaseUrl(base, 'anthropic')).toBe('https://api.deepseek.com/anthropic');
    }
    expect(piProviderBaseUrl('https://api.deepseek.com/anthropic', 'anthropic')).toBe('https://api.deepseek.com/anthropic');
    expect(piProviderBaseUrl('https://api.deepseek.com', 'openai')).toBe('https://api.deepseek.com');
  });

  it('writes reasoning, thinkingLevelMap and DeepSeek chat compat when the model supports reasoning', () => {
    const models = modelsFor({
      baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiType: 'openai', authType: 'api_key',
      supportsReasoning: true, thinkingLevels: ['off', 'low', 'high', 'max']
    });
    const model = models.providers.studianda.models[0]!;
    expect(model.reasoning).toBe(true);
    expect(model.thinkingLevelMap).toEqual({ minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' });
    expect(model.compat).toEqual({ thinkingFormat: 'deepseek', supportsReasoningEffort: true });
  });

  it('drops unsupported legacy levels such as medium when deriving the DeepSeek map', () => {
    const model = modelsFor({
      baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiType: 'openai', authType: 'api_key',
      supportsReasoning: true, thinkingLevels: ['off', 'low', 'medium', 'high']
    }).providers.studianda.models[0]!;
    expect(model.thinkingLevelMap).toEqual({ minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: null });
  });

  it('uses adaptive effort for DeepSeek Anthropic Messages and api-key auth for MiMo', () => {
    const deepseek = modelsFor({
      baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiType: 'anthropic', authType: 'api_key',
      supportsReasoning: true, thinkingLevels: ['off', 'low', 'high', 'max']
    }).providers.studianda;
    expect(deepseek.baseUrl).toBe('https://api.deepseek.com/anthropic');
    expect(deepseek.models[0]?.compat).toEqual({ forceAdaptiveThinking: true });

    const mimo = modelsFor({
      baseUrl: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.6-pro', apiType: 'anthropic', authType: 'api_key',
      supportsReasoning: true, thinkingLevels: ['off', 'low', 'medium', 'high']
    }).providers.studianda;
    expect(mimo.baseUrl).toBe('https://api.xiaomimimo.com/anthropic');
    expect(mimo.authHeader).toBe(false);
    expect(mimo.headers?.['api-key']).toBe('$' + '{STUDIANDA_PI_API_KEY}');
    expect(mimo.models[0]?.thinkingLevelMap).toEqual({ minimal: null, low: null, medium: null, high: 'high', xhigh: null, max: null });
  });

  it('does not claim reasoning support when the model does not support it', () => {
    const model = modelsFor({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiType: 'openai', authType: 'api_key' }).providers.studianda.models[0]!;
    expect(model.reasoning).toBeUndefined();
    expect(model.thinkingLevelMap).toBeUndefined();
  });
});
