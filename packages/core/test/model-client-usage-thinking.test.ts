import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestChatCompletion } from '../src/model-client.js';
import { modelUsageReport, resetModelUsage } from '../src/model-usage.js';
import type { TranslationModelConfig } from '../src/translation-config.js';

function config(baseUrl: string, apiType: 'openai' | 'anthropic' = 'openai'): TranslationModelConfig {
  return {
    baseUrl,
    model: 'deepseek-flash',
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

describe('非对话调用在 DeepSeek 端点显式关闭思考模式', () => {
  beforeEach(() => {
    resetModelUsage('2026-01-01T00:00:00.000Z');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('OpenAI 兼容路径：DeepSeek + disableThinking 才写 thinking:disabled', async () => {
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
      { disableThinking: true, task: 'translation' }
    );
    expect(bodies[0]).toContain('"thinking":{"type":"disabled"}');
    // 原有 DeepSeek 专用字段不受影响。
    expect(bodies[0]).toContain('"safety_check":{"level":"high"}');

    // 非 DeepSeek 服务商：即使传了 disableThinking，请求体也保持原样。
    await requestChatCompletion(
      config('https://api.example.com/v1'),
      'sk-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      { disableThinking: true }
    );
    expect(bodies[1]).not.toContain('thinking');

    // 对话类调用（不传 disableThinking）：保持服务商默认（DeepSeek 默认开启思考）。
    await requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', [
      { role: 'user', content: '你好' }
    ]);
    expect(bodies[2]).not.toContain('thinking');
  });

  it('Anthropic Messages 路径：DeepSeek 端点同样写 thinking:disabled；其它端点不变', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return anthropicResponse({});
    });

    await requestChatCompletion(
      config('https://api.deepseek.com/anthropic', 'anthropic'),
      'sk-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      { disableThinking: true, maxTokens: 64, task: 'agent.session-title' }
    );
    expect(bodies[0]).toContain('"thinking":{"type":"disabled"}');
    expect(bodies[0]).toContain('"max_tokens":64');

    await requestChatCompletion(
      config('https://api.example.com', 'anthropic'),
      'sk-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      { disableThinking: true }
    );
    expect(bodies[1]).not.toContain('thinking');
  });
});

describe('回读并保留模型 usage（本地内存记账，不改变回答）', () => {
  beforeEach(() => {
    resetModelUsage('2026-01-01T00:00:00.000Z');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('OpenAI 兼容 usage：prompt/completion/缓存命中/思考 token', async () => {
    vi.stubGlobal('fetch', async () =>
      openAiResponse({
        usage: {
          prompt_tokens: 120,
          completion_tokens: 30,
          prompt_cache_hit_tokens: 80,
          prompt_cache_miss_tokens: 40,
          output_tokens_details: { thinking_tokens: 12 }
        }
      })
    );
    const result = await requestChatCompletion(
      config('https://api.deepseek.com/v1'),
      'sk-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      { task: 'translation' }
    );
    expect(result.text).toBe('ok');
    expect(result.usage).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      cacheHitTokens: 80,
      cacheMissTokens: 40,
      reasoningTokens: 12
    });
    const report = modelUsageReport();
    expect(report.since).toBe('2026-01-01T00:00:00.000Z');
    expect(report.calls).toBe(1);
    expect(report.inputTokens).toBe(120);
    expect(report.outputTokens).toBe(30);
    expect(report.cacheHitTokens).toBe(80);
    expect(report.cacheMissTokens).toBe(40);
    expect(report.reasoningTokens).toBe(12);
    expect(report.byTask.translation).toMatchObject({ calls: 1, cacheHitTokens: 80 });
    expect(report.recent[0]).toMatchObject({ task: 'translation', inputTokens: 120 });
  });

  it('Anthropic usage：input_tokens 不含缓存命中，总输入要把缓存加回来', async () => {
    vi.stubGlobal('fetch', async () =>
      anthropicResponse({
        usage: {
          input_tokens: 40,
          cache_read_input_tokens: 80,
          cache_creation_input_tokens: 0,
          output_tokens: 30,
          output_tokens_details: { reasoning_tokens: 10 }
        }
      })
    );
    const result = await requestChatCompletion(
      config('https://api.deepseek.com/anthropic', 'anthropic'),
      'sk-test',
      [{ role: 'user', content: '你好' }],
      undefined,
      { task: 'ocr.vision' }
    );
    expect(result.usage).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      cacheHitTokens: 80,
      cacheMissTokens: 40,
      reasoningTokens: 10
    });
  });

  it('没有 usage 或 usage 非法时不记录、不抛错', async () => {
    vi.stubGlobal('fetch', async () => openAiResponse({ usage: { foo: 'bar' } }));
    const result = await requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', [
      { role: 'user', content: '你好' }
    ]);
    expect(result.text).toBe('ok');
    expect(result.usage).toBeUndefined();
    expect(modelUsageReport().calls).toBe(0);
  });

  it('按用途标签分别汇总（缓存命中率可按用途观察）', async () => {
    let call = 0;
    vi.stubGlobal('fetch', async () => {
      call += 1;
      return openAiResponse({
        usage: {
          prompt_tokens: call === 1 ? 100 : 200,
          completion_tokens: 10,
          prompt_cache_hit_tokens: call === 1 ? 60 : 150,
          prompt_cache_miss_tokens: call === 1 ? 40 : 50
        }
      });
    });
    await requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', [
      { role: 'user', content: 'a' }
    ], undefined, { task: 'translation' });
    await requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', [
      { role: 'user', content: 'b' }
    ], undefined, { task: 'ocr.vision' });
    const report = modelUsageReport();
    expect(report.calls).toBe(2);
    expect(report.inputTokens).toBe(300);
    expect(report.byTask.translation).toMatchObject({ calls: 1, inputTokens: 100 });
    expect(report.byTask['ocr.vision']).toMatchObject({ calls: 1, inputTokens: 200, cacheHitTokens: 150 });
    // 最新在前。
    expect(report.recent.map((entry) => entry.task)).toEqual(['ocr.vision', 'translation']);
  });
});

describe('usage 字段跨服务商优先级（DeepSeek / OpenAI / MiMo / Anthropic）', () => {
  beforeEach(() => {
    resetModelUsage('2026-01-01T00:00:00.000Z');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('推理 token 优先 completion_tokens_details.reasoning_tokens，缺失时回退 output_tokens_details.thinking_tokens', async () => {
    let call = 0;
    vi.stubGlobal('fetch', async () => {
      call += 1;
      return openAiResponse({
        usage:
          call === 1
            ? {
                prompt_tokens: 10,
                completion_tokens: 5,
                completion_tokens_details: { reasoning_tokens: 7 },
                output_tokens_details: { thinking_tokens: 99 }
              }
            : {
                prompt_tokens: 10,
                completion_tokens: 5,
                output_tokens_details: { thinking_tokens: 12 }
              }
      });
    });

    // 两种形态同时出现时，OpenAI / MiMo 的 completion_tokens_details 优先。
    const preferred = await requestChatCompletion(
      config('https://api.xiaomimimo.com/v1'),
      'sk-test',
      [{ role: 'user', content: 'a' }]
    );
    expect(preferred.usage?.reasoningTokens).toBe(7);

    // 只有 DeepSeek 形态时回退到 thinking_tokens。
    const fallback = await requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', [
      { role: 'user', content: 'b' }
    ]);
    expect(fallback.usage?.reasoningTokens).toBe(12);
  });

  it('缓存命中优先 prompt_cache_hit_tokens、回退 cached_tokens；缓存未命中可推算并钳到 0', async () => {
    let call = 0;
    vi.stubGlobal('fetch', async () => {
      call += 1;
      const usages = [
        {
          prompt_tokens: 120,
          completion_tokens: 10,
          prompt_cache_hit_tokens: 80,
          prompt_cache_miss_tokens: 40,
          prompt_tokens_details: { cached_tokens: 90 }
        },
        // OpenAI / MiMo 形态：只有 cached_tokens，没有 miss 字段。
        { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 60 } },
        // 服务端数字异常：命中数大于 prompt_tokens 时 miss 钳到 0。
        { prompt_tokens: 5, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 8 } }
      ];
      return openAiResponse({ usage: usages[call - 1] });
    });

    // DeepSeek 形态：显式字段全都有，优先级最高（cached_tokens 被忽略）。
    const explicit = await requestChatCompletion(config('https://api.deepseek.com/v1'), 'sk-test', [
      { role: 'user', content: 'a' }
    ]);
    expect(explicit.usage).toMatchObject({
      inputTokens: 120,
      outputTokens: 10,
      cacheHitTokens: 80,
      cacheMissTokens: 40
    });

    // OpenAI / MiMo 形态：命中取 cached_tokens，miss = max(0, prompt_tokens - cacheHit)。
    const derived = await requestChatCompletion(config('https://api.xiaomimimo.com/v1'), 'sk-test', [
      { role: 'user', content: 'b' }
    ]);
    expect(derived.usage).toMatchObject({
      inputTokens: 100,
      cacheHitTokens: 60,
      cacheMissTokens: 40
    });

    const clamped = await requestChatCompletion(config('https://api.example.com/v1'), 'sk-test', [
      { role: 'user', content: 'c' }
    ]);
    expect(clamped.usage).toMatchObject({ cacheHitTokens: 8, cacheMissTokens: 0 });
  });

  it('Anthropic usage：reasoning 保留 output_tokens_details，缺失时回退 completion_tokens_details', async () => {
    let call = 0;
    vi.stubGlobal('fetch', async () => {
      call += 1;
      return anthropicResponse({
        usage:
          call === 1
            ? {
                input_tokens: 10,
                output_tokens: 4,
                output_tokens_details: { reasoning_tokens: 3 },
                completion_tokens_details: { reasoning_tokens: 9 }
              }
            : {
                input_tokens: 10,
                output_tokens: 4,
                completion_tokens_details: { reasoning_tokens: 6 }
              }
      });
    });

    const preferred = await requestChatCompletion(config('https://api.example.com', 'anthropic'), 'sk-test', [
      { role: 'user', content: 'a' }
    ]);
    expect(preferred.usage?.reasoningTokens).toBe(3);

    const fallback = await requestChatCompletion(config('https://api.example.com', 'anthropic'), 'sk-test', [
      { role: 'user', content: 'b' }
    ]);
    expect(fallback.usage?.reasoningTokens).toBe(6);
  });
});
