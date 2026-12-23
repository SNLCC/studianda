import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelRequestError, isMiMoEndpoint, requestChatCompletion } from '../src/model-client.js';
import { modelUsageReport, resetModelUsage } from '../src/model-usage.js';
import type { TranslationModelConfig } from '../src/translation-config.js';

function config(baseUrl: string, apiType: 'openai' | 'anthropic' = 'openai'): TranslationModelConfig {
  return {
    baseUrl,
    model: 'mimo-v2-flash',
    targetLanguage: 'zh-CN',
    systemPrompt: '',
    temperature: 0.2,
    timeoutMs: 5_000,
    apiType,
    authType: 'api_key'
  };
}

function openAiResponse(body: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: 'ok' } }], ...body }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

function anthropicResponse(body: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', ...body }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

/** 断言请求失败并拿到 ModelRequestError（只发一次请求，方便检查报错文案）。 */
async function modelError(promise: Promise<unknown>): Promise<ModelRequestError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ModelRequestError);
    return error as ModelRequestError;
  }
  throw new Error('预期抛出 ModelRequestError，但请求成功了');
}

function parseBody(body: string): Record<string, unknown> {
  return JSON.parse(body) as Record<string, unknown>;
}

describe('isMiMoEndpoint：只认 xiaomimimo.com 及其子域', () => {
  it('识别小米 MiMo 端点', () => {
    expect(isMiMoEndpoint('https://api.xiaomimimo.com/v1')).toBe(true);
    expect(isMiMoEndpoint('https://xiaomimimo.com/v1')).toBe(true);
    expect(isMiMoEndpoint('https://API.XiaoMiMiMo.com/anthropic')).toBe(true);
  });

  it('不误判其它端点或非法输入', () => {
    expect(isMiMoEndpoint('https://api.deepseek.com/v1')).toBe(false);
    expect(isMiMoEndpoint('https://api.example.com/v1')).toBe(false);
    expect(isMiMoEndpoint('https://xiaomimimo.com.evil.example/v1')).toBe(false);
    expect(isMiMoEndpoint(undefined)).toBe(false);
    expect(isMiMoEndpoint('不是 URL')).toBe(false);
  });
});

describe('MiMo 端点请求体适配', () => {
  beforeEach(() => {
    resetModelUsage('2026-01-01T00:00:00.000Z');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('OpenAI 兼容：disableThinking 写 thinking:disabled，显式 maxTokens 换成 max_completion_tokens', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return openAiResponse({});
    });

    await requestChatCompletion(
      config('https://api.xiaomimimo.com/v1'),
      'sk-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      { disableThinking: true, maxTokens: 128, task: 'translation' }
    );

    const body = parseBody(bodies[0] ?? '');
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.max_completion_tokens).toBe(128);
    expect(body.max_tokens).toBeUndefined();
    // MiMo 不是 DeepSeek：不应带 DeepSeek 专用的 safety_check。
    expect(body.safety_check).toBeUndefined();
  });

  it('OpenAI 兼容：未显式传 maxTokens 时不写任何输出预算字段', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return openAiResponse({});
    });

    await requestChatCompletion(config('https://api.xiaomimimo.com/v1'), 'sk-test', [
      { role: 'user', content: '你好' }
    ]);

    const body = parseBody(bodies[0] ?? '');
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.max_tokens).toBeUndefined();
    expect(body.thinking).toBeUndefined();
  });

  it('DeepSeek 端点仍用 max_tokens（MiMo 专属字段不影响其它服务商）', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return openAiResponse({});
    });

    await requestChatCompletion(
      config('https://api.deepseek.com/v1'),
      'sk-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      { disableThinking: true, maxTokens: 128, task: 'translation' }
    );

    const body = parseBody(bodies[0] ?? '');
    expect(body.max_tokens).toBe(128);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.thinking).toEqual({ type: 'disabled' });
  });

  it('Anthropic 兼容：MiMo 同样写 thinking:disabled，但仍按协议用 max_tokens', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return anthropicResponse({});
    });

    await requestChatCompletion(
      config('https://api.xiaomimimo.com/anthropic', 'anthropic'),
      'sk-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      { disableThinking: true, maxTokens: 128, task: 'agent.session-title' }
    );

    const body = parseBody(bodies[0] ?? '');
    expect(body.max_tokens).toBe(128);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.thinking).toEqual({ type: 'disabled' });
  });

  it('MiMo usage：缓存命中读 prompt_tokens_details.cached_tokens，推理 token 读 completion_tokens_details', async () => {
    vi.stubGlobal('fetch', async () =>
      openAiResponse({
        usage: {
          prompt_tokens: 100,
          completion_tokens: 20,
          prompt_tokens_details: { cached_tokens: 60 },
          completion_tokens_details: { reasoning_tokens: 8 }
        }
      })
    );

    const result = await requestChatCompletion(config('https://api.xiaomimimo.com/v1'), 'sk-test', [
      { role: 'user', content: '你好' }
    ], undefined, { task: 'ocr.vision' });

    expect(result.usage).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      cacheHitTokens: 60,
      cacheMissTokens: 40,
      reasoningTokens: 8
    });
    const report = modelUsageReport();
    expect(report.calls).toBe(1);
    expect(report.cacheHitTokens).toBe(60);
    expect(report.cacheMissTokens).toBe(40);
    expect(report.reasoningTokens).toBe(8);
    expect(report.byTask['ocr.vision']).toMatchObject({ calls: 1, reasoningTokens: 8 });
  });
});

describe('文本为空时按 finish_reason 给出可操作的报错', () => {
  beforeEach(() => {
    resetModelUsage('2026-01-01T00:00:00.000Z');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('insufficient_system_resource：提示服务端推理资源不足、可稍后重试', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '' }, finish_reason: 'insufficient_system_resource' }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const error = await modelError(
      requestChatCompletion(config('https://api.xiaomimimo.com/v1'), 'sk-test', [
        { role: 'user', content: '你好' }
      ])
    );
    expect(error.message).toContain('模型服务端推理资源不足');
    expect(error.message).toContain('可稍后重试');
  });

  it('aborted：提示模型生成被中断', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'aborted' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const error = await modelError(
      requestChatCompletion(config('https://api.xiaomimimo.com/v1'), 'sk-test', [
        { role: 'user', content: '你好' }
      ])
    );
    expect(error.message).toContain('模型生成被中断（aborted）');
  });

  it('文本非空时保持现状：finish_reason 异常也照常返回内容', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'aborted' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const result = await requestChatCompletion(config('https://api.xiaomimimo.com/v1'), 'sk-test', [
      { role: 'user', content: '你好' }
    ]);
    expect(result.text).toBe('ok');
  });

  it('未知 finish_reason 且文本为空：仍是通用的“空内容”报错', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const error = await modelError(
      requestChatCompletion(config('https://api.xiaomimimo.com/v1'), 'sk-test', [
        { role: 'user', content: '你好' }
      ])
    );
    expect(error.message).toContain('模型返回了空内容');
  });

  it('Anthropic 兼容路径同样按 stop_reason 兜底（aborted）', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ content: [], stop_reason: 'aborted' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );

    const error = await modelError(
      requestChatCompletion(config('https://api.xiaomimimo.com/anthropic', 'anthropic'), 'sk-test', [
        { role: 'user', content: '你好' }
      ])
    );
    expect(error.message).toContain('模型生成被中断（aborted）');
  });
});
