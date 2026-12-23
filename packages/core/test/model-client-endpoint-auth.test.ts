import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatCompletionsUrl, modelFilesUrl, requestChatCompletion } from '../src/model-client.js';
import type { TranslationModelConfig } from '../src/translation-config.js';

function config(baseUrl: string, apiType: TranslationModelConfig['apiType']): TranslationModelConfig {
  return { baseUrl, model: 'deepseek-flash', targetLanguage: 'zh-CN', systemPrompt: '', temperature: 0.2, timeoutMs: 5_000, apiType, authType: 'api_key' };
}

afterEach(() => vi.unstubAllGlobals());

describe('DeepSeek Anthropic base URL normalization', () => {
  it('derives the official /anthropic/v1/messages path from OpenAI preset bases', () => {
    for (const base of ['https://api.deepseek.com', 'https://api.deepseek.com/v1', 'https://api.deepseek.com/anthropic', 'https://api.deepseek.com/anthropic/v1']) {
      expect(chatCompletionsUrl(base, 'anthropic')).toBe('https://api.deepseek.com/anthropic/v1/messages');
    }
    expect(chatCompletionsUrl('https://api.deepseek.com/anthropic/v1/messages', 'anthropic')).toBe('https://api.deepseek.com/anthropic/v1/messages');
    expect(modelFilesUrl('https://api.deepseek.com', 'anthropic')).toBe('https://api.deepseek.com/anthropic/v1/files');
  });

  it('sends an Anthropic Messages request to the official DeepSeek endpoint', async () => {
    let url = ''; let headers: Record<string, string> = {};
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      url = String(input); headers = (init?.headers ?? {}) as Record<string, string>;
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    await requestChatCompletion(config('https://api.deepseek.com', 'anthropic'), 'sk-test', [{ role: 'user', content: '你好' }]);
    expect(url).toBe('https://api.deepseek.com/anthropic/v1/messages');
    expect(headers['x-api-key']).toBe('sk-test');
  });
});

describe('MiMo authentication headers', () => {
  it('uses the official api-key header for Anthropic Messages instead of x-api-key', async () => {
    let headers: Record<string, string> = {};
    vi.stubGlobal('fetch', async (_input: string | URL | Request, init?: RequestInit) => {
      headers = (init?.headers ?? {}) as Record<string, string>;
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    await requestChatCompletion(config('https://api.xiaomimimo.com/v1', 'anthropic'), 'sk-test', [{ role: 'user', content: '你好' }]);
    expect(headers['api-key']).toBe('sk-test');
    expect(headers['x-api-key']).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
  });
});
