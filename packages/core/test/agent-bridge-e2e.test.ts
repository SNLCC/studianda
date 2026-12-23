import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-agent-e2e-'));
const token = 'agent-e2e-token';
afterAll(() => rmSync(root, { recursive: true, force: true }));

function nextResponse(child: ChildProcessWithoutNullStreams, id: number, timeoutMs = 10000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('MCP response timeout')), timeoutMs);
    const lines = createInterface({ input: child.stdout });
    const onLine = (line: string) => {
      try {
        const parsed = JSON.parse(line) as { id?: number };
        if (parsed.id !== id) return;
        clearTimeout(timer);
        lines.off('line', onLine);
        lines.close();
        resolve(parsed);
      } catch { /* ignore */ }
    };
    lines.on('line', onLine);
  });
}

describe('agent bridge end-to-end', () => {
  it('serves scoped library reads through the Core HTTP API', async () => {
    const store = new Store(root);
    const pdf = fileURLToPath(new URL('./fixtures/sample-paper.pdf', import.meta.url));
    const document = await store.importDocument(pdf, 'sample-paper.pdf', true);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    await server.listen({ port: 0, host: '127.0.0.1' });
    const address = server.server.address();
    if (!address || typeof address === 'string') throw new Error('no server port');
    writeFileSync(path.join(root, 'runtime.json'), JSON.stringify({ port: address.port, token, pid: process.pid }));
    const bridge = spawn(process.execPath, [fileURLToPath(new URL('../../agent-bridge/dist/agent-bridge.mjs', import.meta.url)), '--data-dir', root, '--agent-name', 'e2e'], { stdio: 'pipe', env: { ...process.env, STUDIANDA_AGENT_CAPS: 'read,write' } });
    try {
      bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
      const init = await nextResponse(bridge, 1);
      expect((init.result as { protocolVersion: string }).protocolVersion).toBe('2024-11-05');

      bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'scope', arguments: { action: 'request', documentIds: [document.id] } } }) + '\n');
      const scopePromise = nextResponse(bridge, 2, 15000);
      let requestId = '';
      for (let attempt = 0; attempt < 40 && !requestId; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const grants = await server.inject({
          method: 'GET',
          url: '/api/v1/agent/grants',
          headers: { [TOKEN_HEADER]: token },
        });
        const list = (JSON.parse(grants.body) as { grants?: Array<{ id: string; status: string }> }).grants ?? [];
        requestId = list.find((grant) => grant.status === 'pending')?.id ?? '';
      }
      expect(requestId).toBeTruthy();
      const approved = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/grants/' + requestId + '/approve',
        headers: { [TOKEN_HEADER]: token },
      });
      expect(approved.statusCode).toBe(200);
      const scope = await scopePromise;
      const scopeText = (scope.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
      expect((JSON.parse(scopeText) as { status?: string }).status).toBe('granted');

      bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'library', arguments: { action: 'list' } } }) + '\n');
      const list = await nextResponse(bridge, 3);
      const listText = (list.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
      expect(listText).toContain(document.id);

      bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'notes', arguments: { action: 'create', documentId: document.id, page: 1, quote: 'fixture', content: 'agent note' } } }) + '\n');
      const created = await nextResponse(bridge, 4);
      const createdText = (created.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
      expect(createdText).toContain('agent note');
      expect(createdText).toContain('"origin": "ai"');
      expect(createdText).toContain('"agentName": "e2e"');
    } finally {
      bridge.kill();
      await server.close();
      store.close();
    }
  }, 30000);
});
