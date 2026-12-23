import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  type CreateTodoInput,
  type TodoFilter,
  type UpdateTodoInput
} from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';

/** 工作台待办 REST 路由；业务校验在 store/todos.ts。 */
export function registerTodoRoutes(
  app: FastifyInstance,
  options: { store: Store }
): void {
  app.get(`${API_PREFIX}/todos`, async (request, reply) => {
    const query = request.query as { status?: string };
    const status = (query.status ?? 'open').trim() || 'open';
    if (status !== 'open' && status !== 'all') {
      return badRequest(reply, 'status 只能是 open 或 all');
    }
    return options.store.listTodos(status as TodoFilter);
  });

  app.post(`${API_PREFIX}/todos`, async (request, reply) => {
    try {
      return options.store.createTodo((request.body ?? {}) as CreateTodoInput);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建待办失败');
    }
  });

  app.patch(`${API_PREFIX}/todos/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const updated = options.store.updateTodo(id, (request.body ?? {}) as UpdateTodoInput);
      if (!updated) return notFound(reply, '待办不存在');
      return updated;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '更新待办失败');
    }
  });

  app.delete(`${API_PREFIX}/todos/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.deleteTodo(id)) return notFound(reply, '待办不存在');
    return { deleted: true };
  });
}
