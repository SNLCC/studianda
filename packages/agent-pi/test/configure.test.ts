import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  PI_DEEPSEEK_SAFETY_EXTENSION_FILE,
  PI_NATIVE_WEB_EXTENSION_FILE,
  STUDIANDA_PI_DEEPSEEK_SAFETY_EXTENSION,
  nativeWebExtensionSource,
  nativeWebToolsFor,
  piProviderBaseUrl,
  piRuntimeArgs,
  writePiRuntimeConfig
} from '../src/index.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-pi-config-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('PI runtime config', () => {
  it('writes app-owned model/MCP config, keeps PI default prompt, and cleans old overrides', () => {
    // 旧版本写入过 SYSTEM.md；恢复 PI 默认提示词时必须清掉，否则仍会覆盖 PI 身份。
    writeFileSync(path.join(root, 'SYSTEM.md'), '你是「勘读 Studianda」的内置阅读与研究助手，不是编程助手。');
    mkdirSync(path.join(root, 'extensions'), { recursive: true });
    writeFileSync(path.join(root, 'extensions', 'studianda-persona.js'), '// stale');
    const config = writePiRuntimeConfig({
      agentDir: root,
      baseUrl: 'http://127.0.0.1:1234',
      model: 'qwen',
      bridgeCommand: 'node',
      bridgeArgs: ['bridge.mjs'],
      bridgeEnv: { A: 'B' },
      extensions: ['C:/pi/examples/extensions/rpc-demo.ts'],
    });
    const mcp = JSON.parse(readFileSync(config.mcpPath, 'utf8')) as { mcpServers: { studianda: { exposure: string; timeout: number } } };
    expect(mcp.mcpServers.studianda.exposure).toBe('direct');
    expect(mcp.mcpServers.studianda.timeout).toBe(660);
    // 不替换 PI 的系统提示词：只写 APPEND_SYSTEM.md 追加身份说明，preamble/tools/rules/docs 原样保留。
    expect(existsSync(path.join(root, 'SYSTEM.md'))).toBe(false);
    expect(existsSync(path.join(root, 'extensions', 'studianda-persona.js'))).toBe(false);
    const appendPrompt = readFileSync(path.join(root, 'APPEND_SYSTEM.md'), 'utf8');
    expect(appendPrompt).toContain('身份覆盖');
    expect(appendPrompt).toContain('不要自称编程助手');
    const models = JSON.parse(readFileSync(config.modelsPath, 'utf8')) as {
      providers: { studianda: { api: string; apiKey: string; models: Array<{ id: string; maxTokens: number }> } };
    };
    expect(models.providers.studianda.api).toBe('anthropic-messages');
    expect(models.providers.studianda.models[0]?.id).toBe('qwen');
    expect(models.providers.studianda.models[0]?.maxTokens).toBe(4096);
    expect(models.providers.studianda.apiKey).toBe('$' + '{STUDIANDA_PI_API_KEY}');
    expect(
      (models.providers.studianda as unknown as { authHeader?: boolean }).authHeader
    ).toBe(false);
    const args = piRuntimeArgs(config);
    expect(args).toContain('--no-builtin-tools');
    expect(args).toContain('mcp__studianda__*');
    expect(args).toContain('--no-session');
  });

  it('declares image input only when the chat model supports vision', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-vision-'));
    try {
      const textOnly = writePiRuntimeConfig({
        agentDir: dir,
        baseUrl: 'http://127.0.0.1:1234',
        model: 'text-model',
        bridgeCommand: 'node',
        bridgeArgs: []
      });
      const textModels = JSON.parse(readFileSync(textOnly.modelsPath, 'utf8')) as {
        providers: { studianda: { models: Array<{ input?: string[] }> } };
      };
      expect(textModels.providers.studianda.models[0]?.input).toBeUndefined();

      const vision = writePiRuntimeConfig({
        agentDir: dir,
        baseUrl: 'http://127.0.0.1:1234',
        model: 'vision-model',
        bridgeCommand: 'node',
        bridgeArgs: [],
        supportsVision: true
      });
      const visionModels = JSON.parse(readFileSync(vision.modelsPath, 'utf8')) as {
        providers: { studianda: { models: Array<{ input?: string[] }> } };
      };
      expect(visionModels.providers.studianda.models[0]?.input).toEqual(['text', 'image']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses OpenAI-completions + api-key header for Token Plan providers', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-plan-'));
    try {
      const config = writePiRuntimeConfig({
        agentDir: dir,
        baseUrl: 'https://token-plan.test/v1',
        model: 'mimo-v2.6-pro',
        apiType: 'openai',
        authType: 'plan',
        headers: { 'x-custom': 'yes' },
        bridgeCommand: 'node',
        bridgeArgs: []
      });
      const models = JSON.parse(readFileSync(config.modelsPath, 'utf8')) as {
        providers: {
          studianda: {
            api: string;
            authHeader: boolean;
            headers: Record<string, string>;
          };
        };
      };
      expect(models.providers.studianda.api).toBe('openai-completions');
      expect(models.providers.studianda.authHeader).toBe(false);
      expect(models.providers.studianda.headers['api-key']).toBe(
        '$' + '{STUDIANDA_PI_API_KEY}'
      );
      expect(models.providers.studianda.headers['x-custom']).toBe('yes');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports OpenAI Responses providers and injects DeepSeek safety_check high via samplingParams', () => {
    const deepseekDir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-responses-ds-'));
    const mimoDir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-responses-mimo-'));
    try {
      const deepseek = writePiRuntimeConfig({
        agentDir: deepseekDir,
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-flash',
        apiType: 'openai-responses',
        authType: 'api_key',
        bridgeCommand: 'node',
        bridgeArgs: []
      });
      const deepseekModels = JSON.parse(readFileSync(deepseek.modelsPath, 'utf8')) as {
        providers: {
          studianda: {
            api: string;
            authHeader: boolean;
            models: Array<{ samplingParams?: Record<string, unknown> }>;
          };
        };
      };
      expect(deepseekModels.providers.studianda.api).toBe('openai-responses');
      expect(deepseekModels.providers.studianda.authHeader).toBe(true);
      expect(deepseekModels.providers.studianda.models[0]?.samplingParams).toEqual({
        safety_check: { level: 'high' }
      });
      // OpenAI 协议由 samplingParams 直连注入，不需要写 Anthropic 专用扩展。
      expect(existsSync(path.join(deepseekDir, 'extensions', PI_DEEPSEEK_SAFETY_EXTENSION_FILE))).toBe(false);

      const mimo = writePiRuntimeConfig({
        agentDir: mimoDir,
        baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1',
        model: 'mimo-v2.6-flash',
        apiType: 'openai-responses',
        authType: 'plan',
        bridgeCommand: 'node',
        bridgeArgs: []
      });
      const mimoModels = JSON.parse(readFileSync(mimo.modelsPath, 'utf8')) as {
        providers: {
          studianda: { api: string; authHeader: boolean; models: Array<{ samplingParams?: unknown }> };
        };
      };
      expect(mimoModels.providers.studianda.api).toBe('openai-responses');
      expect(mimoModels.providers.studianda.authHeader).toBe(false);
      expect(mimoModels.providers.studianda.models[0]?.samplingParams).toBeUndefined();
    } finally {
      rmSync(deepseekDir, { recursive: true, force: true });
      rmSync(mimoDir, { recursive: true, force: true });
    }
  });

  it('injects DeepSeek safety_check high into Anthropic payloads through an in-process PI extension', async () => {
    type Payload = Record<string, unknown>;
    type Handler = (event: { payload: Payload }) => Payload | undefined;
    let handler: Handler | null = null;
    const extension = await import(
      'data:text/javascript;base64,' + Buffer.from(STUDIANDA_PI_DEEPSEEK_SAFETY_EXTENSION).toString('base64')
    ) as { default: (pi: { on(name: string, fn: Handler): void }) => void };
    extension.default({
      on(name, fn) {
        expect(name).toBe('before_provider_request');
        handler = fn;
      }
    });
    expect(handler).toBeTypeOf('function');
    const run = handler as unknown as Handler;

    const plain = run({ payload: { model: 'deepseek-chat', messages: [{ role: 'user', content: 'TEST_PROMPT' }] } });
    expect(plain?.safety_check).toEqual({ level: 'high' });
    expect(plain?.messages).toEqual([{ role: 'user', content: 'TEST_PROMPT' }]);

    const flash = run({
      payload: {
        model: 'deepseek-flash',
        response_format: { type: 'json_object' },
        text: { format: { type: 'json_object' }, verbosity: 'low' }
      }
    });
    expect(flash?.safety_check).toEqual({ level: 'high' });
    expect('response_format' in (flash ?? {})).toBe(false);
    expect(flash?.text).toEqual({ verbosity: 'low' });

    // 已带 high 且无需降级时不替换 payload。
    const already = { model: 'deepseek-chat', safety_check: { level: 'high' } };
    expect(run({ payload: already })).toBeUndefined();
    expect(run({ payload: { safety_check: { level: 'low' } } })?.safety_check).toEqual({ level: 'high' });
  });

  it('injects DeepSeek server web tools for all three protocols and MiMo only for Chat Completions', async () => {
    expect(nativeWebToolsFor('https://api.deepseek.com', 'openai')).toBe('deepseek');
    expect(nativeWebToolsFor('https://api.deepseek.com', 'anthropic')).toBe('deepseek');
    expect(nativeWebToolsFor('https://api.deepseek.com', 'openai-responses')).toBe('deepseek');
    expect(nativeWebToolsFor('https://api.xiaomimimo.com/v1', 'openai')).toBe('mimo');
    expect(nativeWebToolsFor('https://token-plan-cn.xiaomimimo.com/v1', 'anthropic')).toBeNull();
    expect(piProviderBaseUrl('https://token-plan-cn.xiaomimimo.com/v1', 'anthropic')).toBe('https://token-plan-cn.xiaomimimo.com/anthropic');
    expect(piProviderBaseUrl('https://api.xiaomimimo.com/anthropic/v1', 'anthropic')).toBe('https://api.xiaomimimo.com/anthropic');
    expect(piProviderBaseUrl('https://api.deepseek.com/anthropic', 'anthropic')).toBe('https://api.deepseek.com/anthropic');
    type Payload = { tools?: Array<Record<string, unknown>> };
    const handlers: Record<string, (event: any) => any> = {};
    const extension = await import('data:text/javascript;base64,' + Buffer.from(nativeWebExtensionSource('deepseek')).toString('base64')) as { default: (pi: { on(name: string, fn: (event: any) => any): void }) => void };
    extension.default({ on(name, fn) { handlers[name] = fn; } });
    const run = handlers.before_provider_request;
    const existing = { type: 'function', function: { name: 'mcp__studianda__library' } };
    const next = run({ payload: { tools: [existing] } });
    expect(next?.tools?.map((tool) => tool.type)).toEqual(['function', 'deepseek_web_search', 'deepseek_read_url']);
    expect(next?.tools?.[0]).toBe(existing);
    expect(run({ payload: next as Payload })).toBeUndefined();
    const mimo = nativeWebExtensionSource('mimo');
    expect(mimo).toContain('"type":"web_search"');
    expect(mimo).not.toContain('max_keyword');
    expect(mimo).not.toContain('limit');
    const anthropic = nativeWebExtensionSource('deepseek', 'anthropic');
    expect(anthropic).toContain('"type":"deepseek_web_search","name":"deepseek_web_search"');
    expect(anthropic).toContain('"type":"deepseek_read_url","name":"deepseek_read_url"');
    expect(anthropic).toContain("API = \"anthropic\"");
    const responses = nativeWebExtensionSource('deepseek', 'openai-responses');
    expect(responses).toContain('"type":"deepseek_web_search"');
    expect(responses).toContain('rawByResponseId');
  });

  it('captures server citations and replays raw tool blocks for Anthropic and Responses', async () => {
    type Handler = (event: any) => any;
    async function load(source: string): Promise<Record<string, Handler>> {
      const handlers: Record<string, Handler> = {};
      const mod = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64')) as { default: (pi: { on(name: string, fn: Handler): void }) => void };
      mod.default({ on(name, fn) { handlers[name] = fn; } });
      return handlers;
    }
    const anthropic = await load(nativeWebExtensionSource('deepseek', 'anthropic'));
    anthropic.provider_stream_event({ data: { type: 'message_start' } });
    anthropic.provider_stream_event({ data: { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'srv1', name: 'deepseek_web_search', input: {} } } });
    anthropic.provider_stream_event({ data: { type: 'content_block_stop', index: 0 } });
    anthropic.provider_stream_event({ data: { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } } });
    anthropic.provider_stream_event({ data: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'answer' } } });
    anthropic.provider_stream_event({ data: { type: 'content_block_delta', index: 1, delta: { type: 'citations_delta', citation: { url: 'https://example.test/a', title: 'A' } } } });
    anthropic.provider_stream_event({ data: { type: 'content_block_stop', index: 1 } });
    const aEnded = anthropic.message_end({ message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'answer' }] } });
    expect(aEnded.message.content[0].text).toContain('https://example.test/a');
    const aReplay = anthropic.before_provider_request({ payload: { tools: [], messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: [{ type: 'text', text: aEnded.message.content[0].text }] }] } });
    expect(aReplay.messages[1].content[0].type).toBe('server_tool_use');
    const responses = await load(nativeWebExtensionSource('deepseek', 'openai-responses'));
    const output = [
      { id: 'ws1', type: 'web_search_call', status: 'completed' },
      { id: 'm1', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'answer', annotations: [{ type: 'url_citation', url: 'https://example.test/r', title: 'R' }] }] }
    ];
    responses.provider_stream_event({ data: { type: 'response.output_item.done', output_index: 0, item: output[0] } });
    responses.provider_stream_event({ data: { type: 'response.output_item.done', output_index: 1, item: output[1] } });
    responses.provider_stream_event({ data: { type: 'response.completed', response: { output } } });
    const rEnded = responses.message_end({ message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'answer' }] } });
    expect(rEnded.message.content[0].text).toContain('https://example.test/r');
    const rReplay = responses.before_provider_request({ payload: { tools: [], input: [{ role: 'user', content: 'q' }, { type: 'message', role: 'assistant', id: 'm1', content: [{ type: 'output_text', text: rEnded.message.content[0].text }] }] } });
    expect(rReplay.input[1].type).toBe('web_search_call');
    expect(rReplay.input[2].id).toBe('m1');
    const chat = await load(nativeWebExtensionSource('deepseek', 'openai'));
    chat.provider_stream_event({ data: { choices: [{ delta: { server_tool_calls: [{ index: 0, calls: [{ id: 'srv-chat' }] }], annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.test/c', title: 'C' } }] } }] } });
    const cEnded = chat.message_end({ message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'answer' }] } });
    expect(cEnded.message.content[0].text).toContain('https://example.test/c');
    const cReplay = chat.before_provider_request({ payload: { tools: [], messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: cEnded.message.content[0].text }] } });
    expect(cReplay.messages[1].server_tool_calls[0].calls[0].id).toBe('srv-chat');
  });

  it('only declares native web tools for a prompt that explicitly allows them', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-native-gate-'));
    const stateFile = path.join(dir, 'native-web-state.json');
    try {
      const handlers: Record<string, (event: any) => any> = {};
      const mod = await import('data:text/javascript;base64,' + Buffer.from(nativeWebExtensionSource('deepseek', 'openai', stateFile)).toString('base64')) as { default: (pi: { on(name: string, fn: (event: any) => any): void }) => void };
      mod.default({ on(name, fn) { handlers[name] = fn; } });
      const run = handlers.before_provider_request;
      const payload = { tools: [{ type: 'function', function: { name: 'mcp__studianda__library' } }] };
      writeFileSync(stateFile, JSON.stringify({ allowed: false }), 'utf8');
      expect(run({ payload })).toBeUndefined();
      writeFileSync(stateFile, JSON.stringify({ allowed: true }), 'utf8');
      expect(run({ payload })?.tools.map((tool: { type: string }) => tool.type)).toEqual(['function', 'deepseek_web_search', 'deepseek_read_url']);
      writeFileSync(stateFile, JSON.stringify({ allowed: false }), 'utf8');
      expect(run({ payload })).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes and removes the native web extension with the PI config', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-native-'));
    const extensionPath = path.join(dir, 'extensions', PI_NATIVE_WEB_EXTENSION_FILE);
    try {
      writePiRuntimeConfig({
        agentDir: dir,
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-flash',
        apiType: 'openai',
        bridgeCommand: 'node',
        bridgeArgs: [],
        nativeWebTools: 'deepseek'
      });
      expect(readFileSync(extensionPath, 'utf8')).toContain('deepseek_web_search');
      expect(JSON.parse(readFileSync(path.join(dir, 'native-web-state.json'), 'utf8'))).toEqual({ allowed: false });
      writePiRuntimeConfig({
        agentDir: dir,
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-flash',
        apiType: 'openai',
        bridgeCommand: 'node',
        bridgeArgs: [],
        nativeWebTools: null
      });
      expect(existsSync(extensionPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes the PI safety extension only for official DeepSeek Anthropic configs and removes stale copies', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-ds-anthropic-'));
    const extensionPath = path.join(dir, 'extensions', PI_DEEPSEEK_SAFETY_EXTENSION_FILE);
    const fakeVersionDir = path.join(path.dirname(dir), 'pi-version-' + path.basename(dir));
    const fakeExecutable = path.join(fakeVersionDir, 'dist', 'bundle', 'cli.js');
    try {
      const config = writePiRuntimeConfig({
        agentDir: dir,
        piExecutablePath: fakeExecutable,
        baseUrl: 'https://api.deepseek.com/anthropic',
        model: 'deepseek-flash',
        apiType: 'anthropic',
        bridgeCommand: 'node',
        bridgeArgs: []
      });
      expect(existsSync(extensionPath)).toBe(true);
      expect(readFileSync(extensionPath, 'utf8')).toBe(STUDIANDA_PI_DEEPSEEK_SAFETY_EXTENSION);
      // tarball 版 PI 不自带 jiti；只为 app 自己的这个版本目录准备扩展运行时。
      expect(existsSync(path.join(fakeVersionDir, 'node_modules', 'jiti', 'package.json'))).toBe(true);
      expect(existsSync(path.join(fakeVersionDir, 'node_modules', 'jiti', 'lib', 'jiti.cjs'))).toBe(true);
      const models = JSON.parse(readFileSync(config.modelsPath, 'utf8')) as {
        providers: { studianda: { api: string; models: Array<{ samplingParams?: unknown }> } };
      };
      expect(models.providers.studianda.api).toBe('anthropic-messages');
      expect(models.providers.studianda.models[0]?.samplingParams).toBeUndefined();

      // 切到非 DeepSeek 的 Anthropic 端点时，旧的 DeepSeek 注入扩展必须移除。
      writePiRuntimeConfig({
        agentDir: dir,
        baseUrl: 'https://anthropic.example.test',
        model: 'claude-test',
        apiType: 'anthropic',
        bridgeCommand: 'node',
        bridgeArgs: []
      });
      expect(existsSync(extensionPath)).toBe(false);

      // DeepSeek 的 OpenAI 协议走 samplingParams，不保留 Anthropic 扩展。
      writePiRuntimeConfig({
        agentDir: dir,
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-flash',
        apiType: 'openai',
        bridgeCommand: 'node',
        bridgeArgs: []
      });
      expect(existsSync(extensionPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(fakeVersionDir, { recursive: true, force: true });
    }
  });
});
