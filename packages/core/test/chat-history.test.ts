import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(join(tmpdir(), 'studianda-chat-history-'));
const token = 'chat-history-token';
const store = new Store(root);
const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
const headers = { [TOKEN_HEADER]: token };

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function append(sessionId: string, title: string, messages: Array<{ id: string; role: 'user' | 'assistant'; text: string }>) {
  return server.inject({
    method: 'POST',
    url: '/api/v1/chat/history/messages',
    headers,
    payload: {
      sessionId,
      backend: 'pi',
      surface: 'workspace',
      title,
      messages: messages.map((message, index) => ({
        ...message,
        created: `2026-12-0${index + 1}T00:00:00.000Z`,
        meta: { answerModeAuto: true }
      }))
    }
  });
}

describe('assistant chat history (cross-session memory)', () => {
  it('persists messages idempotently, lists sessions and searches them', async () => {
    const first = await append('session-1', '格式规范', [
      { id: 'm1', role: 'user', text: '论文正文用思源宋体小四，标题用思源黑体三号' },
      { id: 'm2', role: 'assistant', text: '已记下：正文思源宋体小四、标题思源黑体三号。' }
    ]);
    expect(first.statusCode).toBe(200);
    expect((first.json() as { written: number }).written).toBe(2);
    await append('session-2', '另一个会话', [
      { id: 'm3', role: 'user', text: '帮我总结第三章' }
    ]);
    // 同一条消息重复写不会重复入库。
    await append('session-1', '格式规范', [{ id: 'm1', role: 'user', text: '论文正文用思源宋体小四，标题用思源黑体三号' }]);

    const history = await server.inject({ method: 'GET', url: '/api/v1/chat/history?session=session-1', headers });
    expect(history.statusCode).toBe(200);
    const messages = (history.json() as { messages: Array<{ id: string; text: string; meta: unknown }> }).messages;
    expect(messages.map((message) => message.id)).toEqual(['m1', 'm2']);
    expect(messages[1]!.text).toContain('标题思源黑体三号');
    expect((messages[1]!.meta as { answerModeAuto?: boolean }).answerModeAuto).toBe(true);

    const sessions = await server.inject({ method: 'GET', url: '/api/v1/chat/history/sessions?surface=workspace', headers });
    const listed = (sessions.json() as { sessions: Array<{ id: string; title: string; messageCount: number }> }).sessions;
    const session1 = listed.find((item) => item.id === 'session-1');
    expect(session1?.title).toBe('格式规范');
    expect(session1?.messageCount).toBe(2);

    // 跨会话检索：按正文命中并带出来源会话。
    const hits = store.searchAssistantChatMessages('思源宋体');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.sessionId).toBe('session-1');
    expect(hits[0]!.sessionTitle).toBe('格式规范');

    const removed = await server.inject({ method: 'DELETE', url: '/api/v1/chat/history?session=session-1', headers });
    expect((removed.json() as { deleted: number }).deleted).toBe(1);
    const after = await server.inject({ method: 'GET', url: '/api/v1/chat/history?session=session-1', headers });
    expect((after.json() as { messages: unknown[] }).messages).toHaveLength(0);
  });
});
