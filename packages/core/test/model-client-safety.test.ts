import { describe, expect, it, vi } from 'vitest';
import { ModelRequestError, isDeepSeekEndpoint, requestChatCompletion } from '../src/model-client.js';
import type { TranslationModelConfig } from '../src/translation-config.js';

function config(baseUrl: string, apiType: 'openai' | 'anthropic' = 'openai'): TranslationModelConfig {
  return {
    baseUrl,
    model: 'deepseek-flash',
    targetLanguage: 'zh-CN',
    systemPrompt: '',
    temperature: 0,
    timeoutMs: 5_000,
    apiType,
    authType: 'api_key'
  };
}

describe('DeepSeek safety_check 自动开启', () => {
  it('识别 DeepSeek 端点，并在请求体里带 safety_check', async () => {
    expect(isDeepSeekEndpoint('https://api.deepseek.com/v1')).toBe(true);
    expect(isDeepSeekEndpoint('https://api.example.com/v1')).toBe(false);
    const originalFetch = globalThis.fetch;
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const result = await requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', [
        { role: 'user', content: '你好' }
      ]);
      expect(result.text).toBe('ok');
      expect(bodies[0]).toContain('safety_check');
      expect(bodies[0]).toContain('"level":"high"');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('非 DeepSeek 端点不添加 safety_check', async () => {
    const originalFetch = globalThis.fetch;
    let body = '';
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      body = String(init?.body ?? '');
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      await requestChatCompletion(config('https://api.example.com/v1'), 'sk-test', [
        { role: 'user', content: '你好' }
      ]);
      expect(body).not.toContain('safety_check');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('服务商拒答（content_filter / refusal）按内容安全拦截报错，不当作空回答', async () => {
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    try {
      await expect(
        requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', [
          { role: 'user', content: '你好' }
        ])
      ).rejects.toBeInstanceOf(ModelRequestError);
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});
