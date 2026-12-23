#!/usr/bin/env node
import { createInterface } from 'node:readline';
import path from 'node:path';
import { CoreHttpClient } from './client.js';
import { handleRpc } from './mcp.js';

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : undefined;
}

const dataDir = argValue('--data-dir');
const explicitAgentName = argValue('--agent-name');
const agentName = explicitAgentName ?? 'studianda-mcp-bridge';
const internal = process.argv.includes('--internal');
const background = process.argv.includes('--background');
const workspace = argValue('--workspace');
const sessionId = argValue('--session-id');
if (!dataDir) {
  process.stderr.write('studianda-agent-bridge: --data-dir is required\n');
  process.exit(1);
}

const deps = {
  client: new CoreHttpClient(dataDir),
  agentName,
  agentNameLocked: Boolean(explicitAgentName),
  internal,
  background,
  workspace,
  sessionId,
  // 聊天附件目录（只读）：由 Core 的 /chat/attachments 落在资料目录下。
  attachmentsDir: path.join(dataDir, 'chat-attachments')
};
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message: unknown;
  try { message = JSON.parse(trimmed); } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
    return;
  }
  void handleRpc(message as Parameters<typeof handleRpc>[0], deps).then((result) => {
    if (result) process.stdout.write(JSON.stringify(result) + '\n');
  }).catch((error) => {
    process.stderr.write('studianda-agent-bridge: ' + (error instanceof Error ? error.message : String(error)) + '\n');
  });
});
