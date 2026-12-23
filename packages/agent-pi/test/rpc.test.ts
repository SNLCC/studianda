import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PiRpcClient, formatPromptError, verifyIntegrity } from '../src/index.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-pi-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('PI backend', () => {
  it('把服务商 content_filter 错误转为可操作的中文提示', () => {
    expect(formatPromptError('Provider finish_reason: content_filter')).toContain('内容安全审核');
    expect(formatPromptError('Provider finish_reason: content_filter')).toContain('切换为其他模型');
    expect(formatPromptError('Unhandled stop reason: content_filter')).toContain('content_filter');
    expect(formatPromptError('Provider finishreason: contentfilter')).toContain('内容安全审核');
    // 其它错误保持原有透传与长度限制，不误伤 404 等诊断信息。
    expect(formatPromptError('404 <html><title>404 Not Found</title></html>')).toContain('404 Not Found');
  });

  it('verifies official sha512 integrity', () => {
    const buffer = Buffer.from('pi');
    const integrity = 'sha512-' + createHash('sha512').update(buffer).digest('base64');
    expect(() => verifyIntegrity(buffer, integrity)).not.toThrow();
    expect(() => verifyIntegrity(buffer, integrity.replace(/.$/, 'A'))).toThrow();
  });

  it('prompts through PI RPC and streams text deltas', async () => {
    const script = path.join(root, 'fake-pi.mjs');
    writeFileSync(script, [
      'let buffer = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => {',
      '  buffer += chunk;',
      '  for (;;) {',
      '    const index = buffer.indexOf("\\n");',
      '    if (index < 0) break;',
      '    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);',
      '    if (!line.trim()) continue;',
      '    const command = JSON.parse(line);',
      '    if (command.type === "prompt") {',
      '      process.stdout.write(JSON.stringify({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } }) + "\\n");',
      '      process.stdout.write(JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "hello" } }) + "\\n");',
      '      process.stdout.write(JSON.stringify({ type: "agent_settled" }) + "\\n");',
      '    } else if (command.type === "abort") {',
      '      process.stdout.write(JSON.stringify({ id: command.id, type: "response", command: "abort", success: true }) + "\\n");',
      '    }',
      '  }',
      '});',
    ].join('\n'));
    const client = new PiRpcClient({ executablePath: script, nodePath: process.execPath, cwd: root });
    try {
      const result = await client.prompt('hi');
      expect(result.text).toBe('hello');
    } finally {
      await client.stop();
    }
  }, 20000);

  it('reads persisted PI messages for tool-citation recovery', async () => {
    const script = path.join(root, 'fake-pi-messages.mjs');
    writeFileSync(script, [
      'let buffer = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => {',
      '  buffer += chunk;',
      '  for (;;) {',
      '    const index = buffer.indexOf("\\n");',
      '    if (index < 0) break;',
      '    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);',
      '    if (!line.trim()) continue;',
      '    const command = JSON.parse(line);',
      '    if (command.type === "get_messages") {',
      '      process.stdout.write(JSON.stringify({ id: command.id, type: "response", command: "get_messages", success: true, data: { messages: [{ role: "toolResult", content: [{ type: "text", text: "[]" }] }] } }) + "\\n");',
      '    }',
      '  }',
      '});',
    ].join('\n'));
    const client = new PiRpcClient({ executablePath: script, nodePath: process.execPath, cwd: root });
    try {
      await expect(client.getMessages()).resolves.toEqual([
        { role: 'toolResult', content: [{ type: 'text', text: '[]' }] }
      ]);
    } finally {
      await client.stop();
    }
  }, 20000);

  it('surfaces assistant error messages from message_end', async () => {
    const script = path.join(root, 'fake-pi-error.mjs');
    writeFileSync(script, [
      'let buffer = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => {',
      '  buffer += chunk;',
      '  for (;;) {',
      '    const index = buffer.indexOf("\\n");',
      '    if (index < 0) break;',
      '    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);',
      '    if (!line.trim()) continue;',
      '    const command = JSON.parse(line);',
      '    if (command.type === "prompt") {',
      '      process.stdout.write(JSON.stringify({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } }) + "\\n");',
      '      process.stdout.write(JSON.stringify({ type: "message_end", message: { role: "assistant", content: [], stopReason: "error", errorMessage: "404 <html><title>404 Not Found</title></html>" } }) + "\\n");',
      '      process.stdout.write(JSON.stringify({ type: "agent_settled" }) + "\\n");',
      '    }',
      '  }',
      '});',
    ].join('\n'));
    const client = new PiRpcClient({ executablePath: script, nodePath: process.execPath, cwd: root });
    try {
      await expect(client.prompt('hi')).rejects.toThrow(/模型服务请求失败：.*404 Not Found/);
    } finally {
      await client.stop();
    }
  }, 20000);

  it('drops intermediate assistant text from tool-call messages', async () => {
    const script = path.join(root, 'fake-pi-intermediate.mjs');
    writeFileSync(script, [
      'let buffer = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => {',
      '  buffer += chunk;',
      '  for (;;) {',
      '    const index = buffer.indexOf("\\n");',
      '    if (index < 0) break;',
      '    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);',
      '    if (!line.trim()) continue;',
      '    const command = JSON.parse(line);',
      '    if (command.type === "prompt") {',
      '      const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");',
      '      send({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } });',
      '      send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "intermediate analysis" } });',
      '      send({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "intermediate analysis" }], stopReason: "toolUse" } });',
      '      send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "final answer" } });',
      '      send({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "final answer" }], stopReason: "stop" } });',
      '      send({ type: "agent_settled" });',
      '    }',
      '  }',
      '});',
    ].join('\n'));
    const client = new PiRpcClient({ executablePath: script, nodePath: process.execPath, cwd: root });
    try {
      const result = await client.prompt('hi');
      expect(result.text).toBe('final answer');
    } finally {
      await client.stop();
    }
  }, 20000);

  it('strips inline reasoning drafts that the provider mixed into final text', async () => {
    const script = path.join(root, 'fake-pi-think.mjs');
    writeFileSync(script, [
      'let buffer = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => {',
      '  buffer += chunk;',
      '  for (;;) {',
      '    const index = buffer.indexOf("\\n");',
      '    if (index < 0) break;',
      '    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);',
      '    if (!line.trim()) continue;',
      '    const command = JSON.parse(line);',
      '    if (command.type === "prompt") {',
      '      const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");',
      '      send({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } });',
      '      const text = "I have enough. Now compose answer.\\n</think>依据范围：第258–261页。";',
      '      send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } });',
      '      send({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" } });',
      '      send({ type: "agent_settled" });',
      '    }',
      '  }',
      '});',
    ].join('\n'));
    const client = new PiRpcClient({ executablePath: script, nodePath: process.execPath, cwd: root });
    try {
      const result = await client.prompt('hi');
      expect(result.text).toBe('依据范围：第258–261页。');
    } finally {
      await client.stop();
    }
  }, 20000);

  it('answers PI extension UI requests and resumes the prompt', async () => {
    const script = path.join(root, 'fake-pi-ui.mjs');
    writeFileSync(script, [
      'let buffer = "";',
      'let pendingPrompt = null;',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => {',
      '  buffer += chunk;',
      '  for (;;) {',
      '    const index = buffer.indexOf("\\n");',
      '    if (index < 0) break;',
      '    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);',
      '    if (!line.trim()) continue;',
      '    const command = JSON.parse(line);',
      '    if (command.type === "prompt") {',
      '      pendingPrompt = command.id;',
      '      process.stdout.write(JSON.stringify({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } }) + "\\n");',
      '      process.stdout.write(JSON.stringify({ type: "extension_ui_request", id: "ui-1", method: "confirm", title: "Allow?" }) + "\\n");',
      '    } else if (command.type === "extension_ui_response" && command.id === "ui-1") {',
      '      process.stdout.write(JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: command.confirmed ? "allowed" : "denied" } }) + "\\n");',
      '      process.stdout.write(JSON.stringify({ type: "agent_settled" }) + "\\n");',
      '    }',
      '  }',
      '});',
    ].join('\n'));
    const client = new PiRpcClient({ executablePath: script, nodePath: process.execPath, cwd: root });
    let uiRequested = false;
    const unsubscribe = client.onEvent((event) => {
      if (event.type === 'extension_ui_request' && event.id === 'ui-1') {
        uiRequested = true;
        client.respondUi('ui-1', { confirmed: true });
      }
    });
    try {
      const result = await client.prompt('hi');
      expect(uiRequested).toBe(true);
      expect(result.text).toBe('allowed');
    } finally {
      unsubscribe();
      await client.stop();
    }
  }, 20000);

  it('sends image attachments with the prompt command', async () => {
    const script = path.join(root, 'fake-pi-images.mjs');
    writeFileSync(script, [
      'let buffer = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => {',
      '  buffer += chunk;',
      '  for (;;) {',
      '    const index = buffer.indexOf("\\n");',
      '    if (index < 0) break;',
      '    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);',
      '    if (!line.trim()) continue;',
      '    const command = JSON.parse(line);',
      '    if (command.type === "prompt") {',
      '      process.stdout.write(JSON.stringify({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } }) + "\\n");',
      '      process.stdout.write(JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: JSON.stringify(command.images ?? null) } }) + "\\n");',
      '      process.stdout.write(JSON.stringify({ type: "agent_settled" }) + "\\n");',
      '    }',
      '  }',
      '});',
    ].join('\n'));
    const client = new PiRpcClient({ executablePath: script, nodePath: process.execPath, cwd: root });
    try {
      const result = await client.prompt('see image', undefined, [{ data: 'AAAA', mimeType: 'image/png' }]);
      expect(JSON.parse(result.text)).toEqual([{ type: 'image', data: 'AAAA', mimeType: 'image/png' }]);
    } finally {
      await client.stop();
    }
  }, 20000);
});
