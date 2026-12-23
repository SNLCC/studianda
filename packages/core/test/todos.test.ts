import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-todos-'));
const store = new Store(dataDir);
const server = buildServer({
  token: 'todos-token',
  version: 'test',
  store,
  secrets: new SecretStore()
});
const headers = { 'x-studianda-token': 'todos-token' };

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: Record<string, unknown>
): Promise<{ status: number; json: unknown }> {
  const response = await server.inject({
    method,
    url,
    headers,
    payload: body ?? {}
  });
  return { status: response.statusCode, json: response.json() };
}

interface TodoJson {
  id: string;
  title: string;
  done: boolean;
  doneAt: string;
  dueOn: string;
  documentId: string;
  sortOrder: number;
  created: string;
  updated: string;
}

interface TodoListJson {
  todos: TodoJson[];
}

function todosOf(json: unknown): TodoJson[] {
  return (json as TodoListJson).todos;
}

function only(list: TodoJson[], ids: string[]): TodoJson[] {
  return list.filter((todo) => ids.includes(todo.id));
}

function ids(list: TodoJson[]): string[] {
  return list.map((todo) => todo.id);
}

describe('待办 store + API', () => {
  it('创建：裁剪标题、默认未完成、sort_order 递增、截止日可空', async () => {
    const first = await call('POST', '/api/v1/todos', {
      title: '  精读第三章  ',
      dueOn: '2026-12-20',
      documentId: 'doc-abc'
    });
    expect(first.status).toBe(200);
    const a = first.json as TodoJson;
    expect(a.title).toBe('精读第三章');
    expect(a.done).toBe(false);
    expect(a.doneAt).toBe('');
    expect(a.dueOn).toBe('2026-12-20');
    expect(a.documentId).toBe('doc-abc');
    expect(a.sortOrder).toBe(1);

    const second = await call('POST', '/api/v1/todos', { title: '今天没有截止日' });
    expect(second.status).toBe(200);
    const b = second.json as TodoJson;
    expect(b.dueOn).toBe('');
    expect(b.documentId).toBe('');
    expect(b.sortOrder).toBe(a.sortOrder + 1);

    // 标题长度上限是 500，正好 500 可以创建。
    const boundary = await call('POST', '/api/v1/todos', { title: 'x'.repeat(500) });
    expect(boundary.status).toBe(200);
    expect((boundary.json as TodoJson).title).toHaveLength(500);
  });

  it('open 列表：截止日升序、空截止日排最后、同日按 sort_order', async () => {
    const later = await call('POST', '/api/v1/todos', { title: '较晚截止', dueOn: '2026-12-31' });
    const noDue = await call('POST', '/api/v1/todos', { title: '没有截止日' });
    const earlyA = await call('POST', '/api/v1/todos', { title: '较早截止 A', dueOn: '2026-12-05' });
    const earlyB = await call('POST', '/api/v1/todos', { title: '较早截止 B', dueOn: '2026-12-05' });
    expect([later, noDue, earlyA, earlyB].every((item) => item.status === 200)).toBe(true);
    const laterId = (later.json as TodoJson).id;
    const noDueId = (noDue.json as TodoJson).id;
    const earlyAId = (earlyA.json as TodoJson).id;
    const earlyBId = (earlyB.json as TodoJson).id;

    const list = await call('GET', '/api/v1/todos?status=open');
    expect(list.status).toBe(200);
    const wanted = only(todosOf(list.json), [laterId, noDueId, earlyAId, earlyBId]);
    expect(ids(wanted)).toEqual([earlyAId, earlyBId, laterId, noDueId]);

    // 默认 status=open。
    const defaults = await call('GET', '/api/v1/todos');
    expect(defaults.status).toBe(200);
    expect(ids(todosOf(defaults.json))).toContain(earlyAId);
  });

  it('勾选完成写 done_at，取消完成清空；完成项按 done_at 倒序', async () => {
    const first = (await call('POST', '/api/v1/todos', { title: '写投稿信' })).json as TodoJson;
    const second = (await call('POST', '/api/v1/todos', { title: '整理参考文献' })).json as TodoJson;

    const doneFirst = await call('PATCH', `/api/v1/todos/${first.id}`, { done: true });
    expect(doneFirst.status).toBe(200);
    const doneA = doneFirst.json as TodoJson;
    expect(doneA.done).toBe(true);
    expect(doneA.doneAt).not.toBe('');
    expect(Number.isFinite(Date.parse(doneA.doneAt))).toBe(true);

    // 两次完成的 done_at 至少差 1ms，才能断言倒序。
    await new Promise((resolve) => setTimeout(resolve, 5));
    const doneSecond = await call('PATCH', `/api/v1/todos/${second.id}`, { done: true });
    expect(doneSecond.status).toBe(200);
    expect((doneSecond.json as TodoJson).done).toBe(true);

    const openList = todosOf((await call('GET', '/api/v1/todos?status=open')).json);
    expect(ids(openList)).not.toContain(first.id);
    expect(ids(openList)).not.toContain(second.id);

    const all = todosOf((await call('GET', '/api/v1/todos?status=all')).json);
    const completed = only(all, [first.id, second.id]);
    expect(ids(completed)).toEqual([second.id, first.id]);
    // all 先列未完成，再列已完成。
    const firstDoneIndex = all.findIndex((todo) => todo.done);
    const lastOpenIndex = all.map((todo) => todo.done).lastIndexOf(false);
    expect(firstDoneIndex).toBeGreaterThan(lastOpenIndex);

    const reopened = await call('PATCH', `/api/v1/todos/${first.id}`, { done: false });
    expect(reopened.status).toBe(200);
    const reopenedTodo = reopened.json as TodoJson;
    expect(reopenedTodo.done).toBe(false);
    expect(reopenedTodo.doneAt).toBe('');
    const openAfterReopen = todosOf((await call('GET', '/api/v1/todos?status=open')).json);
    expect(ids(openAfterReopen)).toContain(first.id);
  });

  it('编辑标题/截止日/排序，未提供的字段保持原值', async () => {
    const created = (await call('POST', '/api/v1/todos', {
      title: '旧标题',
      dueOn: '2026-12-24',
      documentId: 'doc-keep'
    })).json as TodoJson;

    const patched = await call('PATCH', `/api/v1/todos/${created.id}`, {
      title: '改过的标题',
      dueOn: '2027-01-15',
      sortOrder: 2.5
    });
    expect(patched.status).toBe(200);
    const updated = patched.json as TodoJson;
    expect(updated.title).toBe('改过的标题');
    expect(updated.dueOn).toBe('2027-01-15');
    expect(updated.sortOrder).toBe(2.5);
    expect(updated.documentId).toBe('doc-keep');
    expect(updated.done).toBe(false);

    const cleared = await call('PATCH', `/api/v1/todos/${created.id}`, { dueOn: '' });
    expect(cleared.status).toBe(200);
    expect((cleared.json as TodoJson).dueOn).toBe('');
  });

  it('校验：标题、日期、完成状态、排序值与筛选参数', async () => {
    const badRequests = [
      await call('POST', '/api/v1/todos', {}),
      await call('POST', '/api/v1/todos', { title: '' }),
      await call('POST', '/api/v1/todos', { title: '   ' }),
      await call('POST', '/api/v1/todos', { title: 'x'.repeat(501) }),
      await call('POST', '/api/v1/todos', { title: '合法标题', dueOn: '2026-02-30' }),
      await call('POST', '/api/v1/todos', { title: '合法标题', dueOn: '2026/02/30' })
    ];
    for (const response of badRequests) expect(response.status).toBe(400);

    const created = (await call('POST', '/api/v1/todos', { title: '校验用' })).json as TodoJson;
    const badPatches = [
      await call('PATCH', `/api/v1/todos/${created.id}`, { done: 'yes' }),
      await call('PATCH', `/api/v1/todos/${created.id}`, { sortOrder: '1' }),
      await call('PATCH', `/api/v1/todos/${created.id}`, { title: '' }),
      await call('PATCH', `/api/v1/todos/${created.id}`, { dueOn: '2026-13-01' })
    ];
    for (const response of badPatches) expect(response.status).toBe(400);

    const badStatus = await call('GET', '/api/v1/todos?status=done');
    expect(badStatus.status).toBe(400);

    expect((await call('PATCH', '/api/v1/todos/not-found', { title: 'x' })).status).toBe(404);
    expect((await call('DELETE', '/api/v1/todos/not-found')).status).toBe(404);
  });

  it('删除：真删，删除后列表与再次删除都拿不到', async () => {
    const created = (await call('POST', '/api/v1/todos', { title: '待删除' })).json as TodoJson;
    const removed = await call('DELETE', `/api/v1/todos/${created.id}`);
    expect(removed.status).toBe(200);
    expect((removed.json as { deleted: boolean }).deleted).toBe(true);

    const list = todosOf((await call('GET', '/api/v1/todos?status=all')).json);
    expect(ids(list)).not.toContain(created.id);
    expect((await call('DELETE', `/api/v1/todos/${created.id}`)).status).toBe(404);
    expect((await call('PATCH', `/api/v1/todos/${created.id}`, { done: true })).status).toBe(404);
  });
});
