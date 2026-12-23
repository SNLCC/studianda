import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { NotesChangeEvent } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

/**
 * 笔记域变更 SSE：GUI 靠它在本机 agent/MCP 整理笔记后自动刷新。
 *
 * 覆盖：
 * - 鉴权（query token 只对 SSE 放行，错误 token 401）；
 * - 连接即发 hello 基线，之后每次笔记/标签/批量写各推一条递增 revision；
 * - 断开后不再占用订阅（server 能正常关闭）。
 */
const root = mkdtempSync(path.join(tmpdir(), 'studianda-note-events-'));
const token = 'test-token';
const openStreams = new Set<AbortController>();
const openServers: Array<{ close(): Promise<void> }> = [];
const openStores: Store[] = [];
let seq = 0;

afterEach(async () => {
  for (const controller of openStreams) controller.abort();
  openStreams.clear();
  await Promise.all(openServers.splice(0).map((server) => server.close()));
  for (const store of openStores.splice(0)) store.close();
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

interface SseReader {
  next(timeoutMs?: number): Promise<NotesChangeEvent>;
  close(): void;
}

async function openNotesStream(url: string): Promise<SseReader> {
  const controller = new AbortController();
  openStreams.add(controller);
  const response = await fetch(url, { signal: controller.signal });
  if (!response.ok) {
    controller.abort();
    throw new Error(`SSE HTTP ${response.status}`);
  }
  expect(response.headers.get('content-type') ?? '').toContain('text/event-stream');
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async (timeoutMs = 10_000): Promise<NotesChangeEvent> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = buffer.indexOf('\n\n');
      if (index >= 0) {
        const chunk = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const dataLine = chunk
          .split('\n')
          .find((line) => line.startsWith('data: '));
        if (dataLine) return JSON.parse(dataLine.slice('data: '.length)) as NotesChangeEvent;
        continue; // 心跳注释行
      }
      if (Date.now() > deadline) throw new Error('SSE event timeout');
      const result = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('SSE read timeout')),
            Math.max(1, deadline - Date.now())
          )
        )
      ]);
      if (result.done) throw new Error('SSE stream ended');
      buffer += decoder.decode(result.value, { stream: true });
    }
  };
  let closed = false;
  const stream: SseReader = {
    next,
    close: () => {
      if (closed) return;
      closed = true;
      openStreams.delete(controller);
      controller.abort();
      void reader.cancel().catch(() => {});
    }
  };
  return stream;
}

function makeStore(): Store {
  const dir = path.join(root, `data-${seq++}`);
  mkdirSync(dir, { recursive: true });
  return new Store(dir);
}

async function startServer(store: Store): Promise<string> {
  const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
  const address = await server.listen({ host: '127.0.0.1', port: 0 });
  // 记录原始对象，afterEach 里统一关闭；销毁时释放数据库由各用例自行处理。
  openServers.push(server as unknown as { close(): Promise<void> });
  return `http://127.0.0.1:${new URL(address).port}`;
}

describe('SSE /api/v1/notes/events', () => {
  it('hello 基线 + 每次笔记写入推递增 revision；query token 鉴权', async () => {
    const store = makeStore();
    openStores.push(store);
    const base = await startServer(store);
    const wrong = await fetch(`${base}/api/v1/notes/events?token=wrong`);
    expect(wrong.status).toBe(401);
    const missing = await fetch(`${base}/api/v1/notes/events`);
    expect(missing.status).toBe(401);

    const stream = await openNotesStream(`${base}/api/v1/notes/events?token=${token}`);
    const hello = await stream.next();
    expect(hello).toMatchObject({ revision: 0, reason: 'hello' });

    const note = store.createNote({ documentId: '', page: 0, content: '待分类笔记' });
    const created = await stream.next();
    expect(created.revision).toBe(1);
    expect(created.reason).toBe('note.create');

    store.setNoteTags(note.id, ['方法论']);
    const tagged = await stream.next();
    expect(tagged.revision).toBe(2);
    expect(tagged.reason).toBe('note.tags');

    // 批量操作只推一条（不是按条数推），界面据此合并刷新。
    store.createNote({ documentId: '', page: 0, content: '第二条' });
    await stream.next(); // 第二条的 create
    const batch = store.batchDeleteStandaloneNotes([note.id]);
    expect(batch.deleted).toBe(1);
    const deleted = await stream.next();
    expect(deleted.revision).toBe(4);
    expect(deleted.reason).toBe('note.batch-delete');

    stream.close();
  });

  it('Store 修订号只增不减；取消订阅后不再收到回调', () => {
    const store = makeStore();
    try {
      expect(store.getNotesRevision()).toBe(0);
      const seen: NotesChangeEvent[] = [];
      const unsubscribe = store.subscribeNotesChanges((event) => seen.push(event));
      const note = store.createNote({ documentId: '', page: 0, content: '订阅前' });
      expect(store.getNotesRevision()).toBe(1);
      store.updateNote(note.id, { content: '订阅后' });
      expect(store.getNotesRevision()).toBe(2);
      expect(seen.map((event) => event.reason)).toEqual(['note.create', 'note.update']);

      unsubscribe();
      store.setNoteTags(note.id, ['x']);
      expect(store.getNotesRevision()).toBe(3);
      expect(seen).toHaveLength(2);

      // 订阅回调抛异常不能影响写操作本身。
      store.subscribeNotesChanges(() => {
        throw new Error('bad subscriber');
      });
      expect(store.createNote({ documentId: '', page: 0, content: '继续写' }).id).toBeTruthy();
      expect(store.getNotesRevision()).toBe(4);
    } finally {
      store.close();
    }
  });
});
