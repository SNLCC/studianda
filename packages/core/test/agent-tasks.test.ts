import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(join(tmpdir(), 'studianda-agent-tasks-'));
const token = 'agent-tasks-token';
const store = new Store(root);
const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
const headers = { [TOKEN_HEADER]: token };

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const createTask = (prompt: string, sessionId = 'session-1') =>
  server.inject({
    method: 'POST',
    url: '/api/v1/agent/tasks',
    headers,
    payload: { prompt, sessionId, surface: 'workspace', kind: 'task', maxRounds: 2 }
  });

describe('background agent tasks', () => {
  it('queues, claims, reports progress and finishes', async () => {
    const created = await createTask('把这批文献的格式要求整理成一页说明');
    expect(created.statusCode).toBe(200);
    const task = (created.json() as { task: { id: string; status: string; maxRounds: number } }).task;
    expect(task.status).toBe('queued');
    expect(task.maxRounds).toBe(2);

    const listed = await server.inject({ method: 'GET', url: '/api/v1/agent/tasks?session=session-1', headers });
    expect((listed.json() as { tasks: Array<{ id: string }> }).tasks.map((item) => item.id)).toContain(task.id);

    const claimed = await server.inject({ method: 'POST', url: '/api/v1/agent/tasks/claim', headers });
    const running = (claimed.json() as { task: { id: string; status: string } }).task;
    expect(running.id).toBe(task.id);
    expect(running.status).toBe('running');

    const progress = await server.inject({
      method: 'POST',
      url: `/api/v1/agent/tasks/${task.id}/progress`,
      headers,
      payload: { rounds: 1, progress: { round: 1, lastText: '已完成一半' }, log: ['[第 1 轮] 已完成一半'] }
    });
    expect((progress.json() as { task: { rounds: number } }).task.rounds).toBe(1);

    const finished = await server.inject({
      method: 'POST',
      url: `/api/v1/agent/tasks/${task.id}/finish`,
      headers,
      payload: { status: 'done', rounds: 1 }
    });
    expect((finished.json() as { task: { status: string } }).task.status).toBe('done');

    // 完成后不再被认领。
    const nextClaim = await server.inject({ method: 'POST', url: '/api/v1/agent/tasks/claim', headers });
    expect((nextClaim.json() as { task: unknown }).task).toBeNull();
  });

  it('cancels a queued task and resumes an interrupted one', async () => {
    const cancelled = await createTask('取消这个任务');
    const cancelledId = (cancelled.json() as { task: { id: string } }).task.id;
    const cancelResponse = await server.inject({ method: 'POST', url: `/api/v1/agent/tasks/${cancelledId}/cancel`, headers });
    expect((cancelResponse.json() as { task: { status: string } }).task.status).toBe('cancelled');

    // 模拟进程退出：running 如实改判 interrupted，再由用户显式续跑。
    const resumed = await createTask('中断后继续');
    const resumedId = (resumed.json() as { task: { id: string } }).task.id;
    await server.inject({ method: 'POST', url: '/api/v1/agent/tasks/claim', headers });
    expect(store.markInterruptedAgentTasks()).toBeGreaterThan(0);
    expect((store.getAgentTask(resumedId) as { status: string }).status).toBe('interrupted');
    const resumeResponse = await server.inject({ method: 'POST', url: `/api/v1/agent/tasks/${resumedId}/resume`, headers });
    const resumedTask = (resumeResponse.json() as { task: { status: string; error: string } }).task;
    expect(resumedTask.status).toBe('queued');
    expect(resumedTask.error).toBe('');
  });
});
