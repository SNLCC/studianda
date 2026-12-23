import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ModelRequestError,
  chatCompletionsUrl,
  deleteModelFile,
  modelFilesUrl,
  requestChatCompletion,
  responsesUrl,
  uploadModelFile
} from '../src/model-client.js';
import type { TranslationModelConfig } from '../src/translation-config.js';

function config(overrides: Partial<TranslationModelConfig> = {}): TranslationModelConfig {
  return {
    baseUrl: 'https://api.openai.com/v1',
    model: 'TEST_MODEL_01',
    targetLanguage: 'zh-CN',
    systemPrompt: '',
    temperature: 0.2,
    timeoutMs: 5_000,
    apiType: 'openai-responses',
    authType: 'api_key',
    ...overrides
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('模型协议与 DeepSeek-flash JSON 能力适配', () => {
  it('deepseek-flash 请求保留 safety_check、不发送 response_format', async () => {
    let body = '';
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      body = String(init?.body ?? '');
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    const result = await requestChatCompletion(
      config({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiType: 'openai' }),
      'sk-test',
      [{ role: 'user', content: 'TEST_USER_INPUT' }],
      undefined,
      { jsonObject: true, task: 'model.test' }
    );
    const payload = JSON.parse(body) as Record<string, unknown>;
    expect(result.text).toBe('{"ok":true}');
    expect(payload.safety_check).toEqual({ level: 'high' });
    expect(payload.response_format).toBeUndefined();
  });

  it('其它 DeepSeek 模型仍发送 response_format 与 safety_check', async () => {
    let body = '';
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      body = String(init?.body ?? '');
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    await requestChatCompletion(
      config({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiType: 'openai' }),
      'sk-test',
      [{ role: 'user', content: 'TEST_USER_INPUT' }],
      undefined,
      { jsonObject: true }
    );
    const payload = JSON.parse(body) as Record<string, unknown>;
    expect(payload.response_format).toEqual({ type: 'json_object' });
    expect(payload.safety_check).toEqual({ level: 'high' });
  });
});

describe('OpenAI Responses API 请求、响应与文件输入', () => {
  it('URL 规范化并映射 system/user/assistant、图像、文件引用、JSON 模式与 usage', async () => {
    expect(responsesUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1/responses');
    expect(responsesUrl('https://api.openai.com/v1/responses')).toBe('https://api.openai.com/v1/responses');
    expect(modelFilesUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1/files');
    expect(chatCompletionsUrl('https://api.deepseek.com/anthropic', 'anthropic')).toBe('https://api.deepseek.com/anthropic/v1/messages');
    expect(chatCompletionsUrl('https://token-plan-cn.xiaomimimo.com/v1', 'anthropic')).toBe('https://token-plan-cn.xiaomimimo.com/anthropic/v1/messages');
    expect(chatCompletionsUrl('https://api.xiaomimimo.com/v1', 'openai')).toBe('https://api.xiaomimimo.com/v1/chat/completions');
    let endpoint = '';
    let headers: Record<string, string> = {};
    let body: Record<string, unknown> = {};
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      endpoint = String(url);
      headers = (init?.headers ?? {}) as Record<string, string>;
      body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          status: 'completed',
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'RESP_TEST_TEXT_01' }]
            }
          ],
          usage: {
            input_tokens: 100,
            output_tokens: 20,
            input_tokens_details: { cached_tokens: 40 },
            output_tokens_details: { reasoning_tokens: 5 }
          }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const result = await requestChatCompletion(
      config(),
      'sk-test',
      [
        { role: 'system', content: 'TEST_SYSTEM_PROMPT' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'TEST_USER_TEXT' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
            { type: 'input_file', file_id: 'file_test_01' }
          ]
        },
        { role: 'assistant', content: 'TEST_ASSISTANT_TEXT' }
      ],
      undefined,
      { jsonObject: true, maxTokens: 1234, task: 'model.test' }
    );
    expect(endpoint).toBe('https://api.openai.com/v1/responses');
    expect(headers['authorization']).toBe('Bearer sk-test');
    expect(body.model).toBe('TEST_MODEL_01');
    expect(body.instructions).toBe('TEST_SYSTEM_PROMPT');
    expect(body.max_output_tokens).toBe(1234);
    expect(body.temperature).toBeUndefined();
    expect(body.text).toEqual({ format: { type: 'json_object' } });
    const input = body.input as Array<{ role: string; content: unknown }>;
    expect(input[0]).toMatchObject({
      role: 'user',
      content: [
        { type: 'input_text', text: 'TEST_USER_TEXT' },
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
        { type: 'input_file', file_id: 'file_test_01' }
      ]
    });
    expect(input[1]).toMatchObject({
      role: 'assistant',
      content: 'TEST_ASSISTANT_TEXT'
    });
    expect(result.text).toBe('RESP_TEST_TEXT_01');
    expect(result.usage).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      cacheHitTokens: 40,
      cacheMissTokens: 60,
      reasoningTokens: 5
    });
  });

  it('input_file 支持内联 file_data + filename；回读 output_text 顶层兼容；refusal 报内容安全拒绝', async () => {
    let body: Record<string, unknown> = {};
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ output_text: 'RESP_INLINE_OK' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    const ok = await requestChatCompletion(config(), 'sk-test', [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'TEST_USER_TEXT' },
          { type: 'input_file', file_data: 'data:application/pdf;base64,AAAA', filename: 'TEST_FILE.pdf' }
        ]
      }
    ]);
    expect(ok.text).toBe('RESP_INLINE_OK');
    const input = body.input as Array<{ content: unknown }>;
    expect(input[0]?.content).toContainEqual({
      type: 'input_file',
      file_data: 'data:application/pdf;base64,AAAA',
      filename: 'TEST_FILE.pdf'
    });

    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    await expect(
      requestChatCompletion(config(), 'sk-test', [{ role: 'user', content: 'TEST_USER_TEXT' }])
    ).rejects.toMatchObject({ name: 'ModelRequestError', message: expect.stringContaining('拒绝') });
  });

  it('非 Responses 协议拒绝文件输入而不是静默丢弃', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(
      requestChatCompletion(
        config({ apiType: 'openai', baseUrl: 'https://api.example.com/v1', model: 'TEST_MODEL_01' }),
        'sk-test',
        [{ role: 'user', content: [{ type: 'input_file', file_id: 'file_test_01' }] }]
      )
    ).rejects.toBeInstanceOf(ModelRequestError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('DeepSeek Responses 的 input_file 仅允许 file_id，内联 file_data 不发请求并明确报错', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(
      requestChatCompletion(
        config({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiType: 'openai-responses' }),
        'sk-test',
        [
          {
            role: 'user',
            content: [{ type: 'input_file', file_data: 'data:application/pdf;base64,AAAA', filename: 'TEST.pdf' }]
          }
        ]
      )
    ).rejects.toThrow('仅支持 file_id');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('uploadModelFile 用 multipart POST /files；deleteModelFile 用 DELETE /files/:id', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: String(init?.method ?? ''),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: init?.body
      });
      if (String(init?.method) === 'DELETE') return new Response(null, { status: 204 });
      return new Response(
        JSON.stringify({ id: 'file_upload_01', filename: 'TEST_FILE.pdf', bytes: 3, purpose: 'user_data', created_at: 123 }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const uploaded = await uploadModelFile(config(), 'sk-test', {
      data: new Uint8Array([1, 2, 3]),
      filename: 'TEST_FILE.pdf',
      mimeType: 'application/pdf'
    });
    expect(uploaded).toEqual({
      id: 'file_upload_01',
      filename: 'TEST_FILE.pdf',
      bytes: 3,
      purpose: 'user_data',
      createdAt: 123
    });
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/files');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers['authorization']).toBe('Bearer sk-test');
    expect(Object.keys(calls[0]?.headers ?? {}).some((key) => key.toLowerCase() === 'content-type')).toBe(false);
    expect(calls[0]?.body).toBeInstanceOf(FormData);
    const form = calls[0]?.body as FormData;
    expect(form.get('purpose')).toBe('user_data');
    expect((form.get('file') as File).name).toBe('TEST_FILE.pdf');
    expect(await deleteModelFile(config(), 'sk-test', 'file/upload 01')).toBe(true);
    expect(calls[1]?.url).toBe('https://api.openai.com/v1/files/file%2Fupload%2001');
    expect(calls[1]?.method).toBe('DELETE');
  });

  it('DeepSeek Responses：base 无 /v1 时走 /responses 并自动带 safety_check high；MiMo 不带', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      });
      return new Response(JSON.stringify({ output_text: 'RESP_OK_01' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    const ds = await requestChatCompletion(
      config({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiType: 'openai-responses' }),
      'sk-test',
      [{ role: 'user', content: 'TEST_USER_TEXT' }],
      undefined,
      { jsonObject: true, maxTokens: 333 }
    );
    expect(ds.text).toBe('RESP_OK_01');
    expect(calls[0]?.url).toBe('https://api.deepseek.com/responses');
    expect(calls[0]?.body.safety_check).toEqual({ level: 'high' });
    // DeepSeek-flash 与 safety_check 同用时同样拒收 json_object 输出格式 → 降级为提示词 JSON。
    expect(calls[0]?.body.text).toBeUndefined();
    expect(calls[0]?.body.max_output_tokens).toBe(333);

    const mimo = await requestChatCompletion(
      config({
        baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1',
        model: 'mimo-v2.6-flash',
        apiType: 'openai-responses',
        authType: 'plan'
      }),
      'sk-plan-test',
      [{ role: 'user', content: 'TEST_USER_TEXT' }],
      undefined,
      { jsonObject: true }
    );
    expect(mimo.text).toBe('RESP_OK_01');
    expect(calls[1]?.url).toBe('https://token-plan-cn.xiaomimimo.com/v1/responses');
    expect(calls[1]?.body.safety_check).toBeUndefined();
    expect(calls[1]?.body.text).toEqual({ format: { type: 'json_object' } });
  });

  it('DeepSeek Files API：协议无关，/files 路径、PDF 默认 text_recognition、purpose 在 file 前', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: String(init?.method ?? ''),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: init?.body
      });
      if (String(init?.method) === 'DELETE') {
        return new Response(JSON.stringify({ id: 'file-api-01', object: 'file', deleted: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response(
        JSON.stringify({
          id: 'file-api-01',
          object: 'file',
          bytes: 4,
          created_at: 1700000000,
          filename: 'TEST_FILE.pdf',
          purpose: 'text_recognition'
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const dsConfig = config({
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiType: 'openai',
      authType: 'api_key'
    });
    const uploaded = await uploadModelFile(dsConfig, 'sk-test', {
      data: new Uint8Array([1, 2, 3, 4]),
      filename: 'TEST_FILE.pdf',
      mimeType: 'application/pdf'
    });
    expect(uploaded).toEqual({
      id: 'file-api-01',
      filename: 'TEST_FILE.pdf',
      bytes: 4,
      purpose: 'text_recognition',
      createdAt: 1700000000
    });
    expect(calls[0]?.url).toBe('https://api.deepseek.com/files');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers['authorization']).toBe('Bearer sk-test');
    expect(calls[0]?.headers['anthropic-beta']).toBeUndefined();
    const form = calls[0]?.body as FormData;
    expect(Array.from(form.keys())).toEqual(['purpose', 'file']);
    expect(form.get('purpose')).toBe('text_recognition');
    expect(await deleteModelFile(dsConfig, 'sk-test', 'file-api-01')).toBe(true);
    expect(calls[1]?.url).toBe('https://api.deepseek.com/files/file-api-01');
    expect(calls[1]?.method).toBe('DELETE');
    expect(responsesUrl('https://api.deepseek.com')).toBe('https://api.deepseek.com/responses');
    expect(modelFilesUrl('https://api.deepseek.com/v1')).toBe('https://api.deepseek.com/v1/files');
    expect(modelFilesUrl('https://api.deepseek.com/anthropic')).toBe(
      'https://api.deepseek.com/anthropic/v1/files'
    );
  });

  it('DeepSeek Chat file 内容块与 Anthropic document 文件块；Anthropic 文件块带 beta 头', async () => {
    let chatBody: Record<string, unknown> = {};
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      chatBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ choices: [{ message: { content: 'CHAT_FILE_OK' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    const chat = await requestChatCompletion(
      config({
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-flash',
        apiType: 'openai',
        authType: 'api_key'
      }),
      'sk-test',
      [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'TEST_USER_TEXT' },
            { type: 'file', file_id: 'file-api-01' }
          ]
        }
      ]
    );
    expect(chat.text).toBe('CHAT_FILE_OK');
    expect(chatBody.safety_check).toEqual({ level: 'high' });
    expect(chatBody.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'TEST_USER_TEXT' },
          { type: 'file', file_id: 'file-api-01' }
        ]
      }
    ]);

    let anthUrl = '';
    let anthHeaders: Record<string, string> = {};
    let anthBody: Record<string, unknown> = {};
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      anthUrl = String(url);
      anthHeaders = (init?.headers ?? {}) as Record<string, string>;
      anthBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ANTH_OK' }], stop_reason: 'end_turn' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    const anth = await requestChatCompletion(
      config({
        baseUrl: 'https://api.deepseek.com/anthropic',
        model: 'deepseek-flash',
        apiType: 'anthropic',
        authType: 'api_key'
      }),
      'sk-test',
      [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'TEST_USER_TEXT' },
            { type: 'document', file_id: 'file-api-01' }
          ]
        }
      ]
    );
    expect(anth.text).toBe('ANTH_OK');
    expect(anthUrl).toBe('https://api.deepseek.com/anthropic/v1/messages');
    expect(anthHeaders['x-api-key']).toBe('sk-test');
    expect(anthHeaders['anthropic-beta']).toBe('files-api-2025-04-14');
    expect(anthBody.safety_check).toEqual({ level: 'high' });
    expect(anthBody.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'TEST_USER_TEXT' },
          { type: 'document', source: { type: 'file', file_id: 'file-api-01' } }
        ]
      }
    ]);
  });
});
