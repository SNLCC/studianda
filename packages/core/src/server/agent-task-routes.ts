import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest } from './http.js';

/**
 * 内置助手的后台长任务（task / goal 循环）。
 * 任务只落库与改状态；真正执行由桌面端 main 的 worker 认领（独立 PI 进程、独立 agent-dir）。
 */
export function registerAgentTaskRoutes(app: FastifyInstance, context: { store: Store }): void {
  const store = context.store;

  app.post(`${API_PREFIX}/agent/tasks`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      sessionId?: unknown;
      surface?: unknown;
      kind?: unknown;
      prompt?: unknown;
      maxRounds?: unknown;
    };
    if (typeof body.prompt !== 'string' || !body.prompt.trim()) return badRequest(reply, 'prompt 不能为空');
    const task = store.createAgentTask({
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
      surface: body.surface === 'workspace' ? 'workspace' : 'reader',
      kind: body.kind === 'goal' ? 'goal' : 'task',
      prompt: body.prompt.trim(),
      maxRounds: typeof body.maxRounds === 'number' ? body.maxRounds : undefined
    });
    return { task };
  });

  app.get(`${API_PREFIX}/agent/tasks`, async (request) => {
    const query = request.query as { session?: unknown; limit?: unknown };
    return {
      tasks: store.listAgentTasks({
        sessionId: typeof query.session === 'string' && query.session.trim() ? query.session.trim() : undefined,
        limit: typeof query.limit === 'number' ? query.limit : 20
      })
    };
  });

  app.get(`${API_PREFIX}/agent/tasks/:id`, async (request, reply) => {
    const params = request.params as { id?: unknown };
    if (typeof params.id !== 'string') return badRequest(reply, 'id 必须是字符串');
    const task = store.getAgentTask(params.id);
    if (!task) return reply.code(404).send({ error: 'not_found', message: '任务不存在' });
    return { task };
  });

  /** main 的 worker 认领任务；没有排队任务时返回 task: null。 */
  app.post(`${API_PREFIX}/agent/tasks/claim`, async () => ({ task: store.claimNextAgentTask() }));

  app.post(`${API_PREFIX}/agent/tasks/:id/progress`, async (request, reply) => {
    const params = request.params as { id?: unknown };
    if (typeof params.id !== 'string') return badRequest(reply, 'id 必须是字符串');
    const body = (request.body ?? {}) as { rounds?: unknown; progress?: unknown; log?: unknown };
    const task = store.updateAgentTask(params.id, {
      rounds: typeof body.rounds === 'number' ? body.rounds : undefined,
      progress: body.progress,
      log: body.log
    });
    if (!task) return reply.code(404).send({ error: 'not_found', message: '任务不存在' });
    return { task };
  });

  app.post(`${API_PREFIX}/agent/tasks/:id/finish`, async (request, reply) => {
    const params = request.params as { id?: unknown };
    if (typeof params.id !== 'string') return badRequest(reply, 'id 必须是字符串');
    const body = (request.body ?? {}) as { status?: unknown; rounds?: unknown; error?: unknown; progress?: unknown; log?: unknown };
    const status = body.status === 'done' || body.status === 'failed' || body.status === 'cancelled' ? body.status : '';
    if (!status) return badRequest(reply, 'status 必须是 done / failed / cancelled');
    const task = store.updateAgentTask(params.id, {
      status,
      rounds: typeof body.rounds === 'number' ? body.rounds : undefined,
      error: typeof body.error === 'string' ? body.error : '',
      progress: body.progress,
      log: body.log
    });
    if (!task) return reply.code(404).send({ error: 'not_found', message: '任务不存在' });
    return { task };
  });

  app.post(`${API_PREFIX}/agent/tasks/:id/cancel`, async (request, reply) => {
    const params = request.params as { id?: unknown };
    if (typeof params.id !== 'string') return badRequest(reply, 'id 必须是字符串');
    const task = store.cancelAgentTask(params.id);
    if (!task) return reply.code(404).send({ error: 'not_found', message: '任务不存在' });
    return { task };
  });

  app.post(`${API_PREFIX}/agent/tasks/:id/resume`, async (request, reply) => {
    const params = request.params as { id?: unknown };
    if (typeof params.id !== 'string') return badRequest(reply, 'id 必须是字符串');
    const task = store.resumeAgentTask(params.id);
    if (!task) return reply.code(404).send({ error: 'not_found', message: '任务不存在' });
    return { task };
  });
}
