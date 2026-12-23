import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelRequestError, requestChatCompletion } from '../src/model-client.js';
import type { TranslationModelConfig } from '../src/translation-config.js';

function config(baseUrl: string, apiType: 'openai' | 'anthropic' = 'openai'): TranslationModelConfig {
  return {
    baseUrl,
    model: 'test-model',
    targetLanguage: 'zh-CN',
    systemPrompt: '',
    temperature: 0.2,
    timeoutMs: 5_000,
    apiType,
    authType: 'api_key'
  };
}

const messages = [{ role: 'user' as const, content: '你好' }];

function okResponse(apiType: 'openai' | 'anthropic' = 'openai'): Response {
  const payload =
    apiType === 'anthropic'
      ? { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }
      : { choices: [{ message: { content: 'ok' } }] };
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function statusResponse(status: number): Response {
  return new Response(JSON.stringify({ error: { message: `http ${status}` } }), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requestChatCompletion：限流 / 服务端错误退避重试', () => {
  it('429 退避一次后成功', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls += 1;
      return calls === 1 ? statusResponse(429) : okResponse();
    });
    const result = await requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', messages);
    expect(result.text).toBe('ok');
    expect(calls).toBe(2);
  }, 10_000);

  it('5xx 连续失败：共 3 次尝试后抛 HTTP 500（不再无限重试）', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls += 1;
      return statusResponse(500);
    });
    const error = await requestChatCompletion(
      config('https://api.deepseek.com/v1'),
      'sk-test',
      messages
    ).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ModelRequestError);
    expect((error as ModelRequestError).status).toBe(500);
    expect((error as ModelRequestError).message).toContain('HTTP 500');
    expect(calls).toBe(3);
  }, 10_000);

  it('400 配置类错误不重试', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls += 1;
      return statusResponse(400);
    });
    const error = await requestChatCompletion(
      config('https://api.deepseek.com/v1'),
      'sk-test',
      messages
    ).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ModelRequestError);
    expect((error as ModelRequestError).fatal).toBe(true);
    expect(calls).toBe(1);
  });

  it('调用方中止后立即停止、不重试', async () => {
    let calls = 0;
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal('fetch', async () => {
      calls += 1;
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    });
    await expect(
      requestChatCompletion(
        config('https://api.deepseek.com/v1'),
        'sk-test',
        messages,
        controller.signal
      )
    ).rejects.toThrow('请求已停止');
    expect(calls).toBe(1);
  });
});

describe('requestChatCompletion：response_format（json_object）', () => {
  async function bodyOf(
    baseUrl: string,
    apiType: 'openai' | 'anthropic',
    jsonObject: boolean | undefined
  ): Promise<Record<string, unknown>> {
    let body: Record<string, unknown> = {};
    vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return okResponse(apiType);
    });
    await requestChatCompletion(
      config(baseUrl, apiType),
      'sk-test',
      messages,
      undefined,
      jsonObject === undefined ? {} : { jsonObject }
    );
    vi.unstubAllGlobals();
    return body;
  }

  it('DeepSeek 端点 + jsonObject 时发送 response_format', async () => {
    const body = await bodyOf('https://api.deepseek.com/v1', 'openai', true);
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('MiMo 端点同样支持', async () => {
    const body = await bodyOf('https://api.xiaomimimo.com/v1', 'openai', true);
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('自定义兼容端点不发（避免 400 fatal）', async () => {
    const body = await bodyOf('https://api.example.com/v1', 'openai', true);
    expect(body.response_format).toBeUndefined();
  });

  it('Anthropic 协议不发（协议没有该字段）', async () => {
    const body = await bodyOf('https://api.deepseek.com/anthropic', 'anthropic', true);
    expect(body.response_format).toBeUndefined();
  });

  it('未开启 jsonObject 时 DeepSeek 也不发', async () => {
    const body = await bodyOf('https://api.deepseek.com/v1', 'openai', undefined);
    expect(body.response_format).toBeUndefined();
  });
});
