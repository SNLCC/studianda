import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest } from './http.js';

/**
 * 内置助手的会话历史（跨会话记忆的持久化真源）。
 *
 * 渲染层双写：每次消息变化把整段会话 upsert 到这里（按消息 id 幂等），
 * 本地存储只作离线/早期读取的兜底；agent 通过 `memory` 工具检索这里的记录。
 */
export function registerChatHistoryRoutes(app: FastifyInstance, context: { store: Store }): void {
  const store = context.store;

  app.post(`${API_PREFIX}/chat/history/messages`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      sessionId?: unknown;
      backend?: unknown;
      surface?: unknown;
      title?: unknown;
      messages?: unknown;
    };
    if (typeof body.sessionId !== 'string' || !body.sessionId.trim()) return badRequest(reply, 'sessionId 必须是字符串');
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .map((item) => (item && typeof item === 'object' ? item as Record<string, unknown> : null))
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item.id === 'string' && typeof item.text === 'string'))
      .slice(-500)
      .map((item) => ({
        id: String(item.id),
        role: item.role === 'assistant' ? 'assistant' : 'user',
        text: String(item.text),
        created: typeof item.created === 'string' ? item.created : undefined,
        meta: item.meta && typeof item.meta === 'object' && !Array.isArray(item.meta) ? item.meta : undefined
      }));
    const written = store.appendAssistantChatMessages({
      sessionId: body.sessionId.trim(),
      backend: typeof body.backend === 'string' && body.backend.trim() ? body.backend.trim().slice(0, 16) : 'pi',
      surface: body.surface === 'workspace' ? 'workspace' : 'reader',
      title: typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '',
      messages
    });
    return { written };
  });

  app.get(`${API_PREFIX}/chat/history`, async (request, reply) => {
    const query = request.query as { session?: unknown; limit?: unknown };
    if (typeof query.session !== 'string' || !query.session.trim()) return badRequest(reply, 'session 必须是字符串');
    const limit = typeof query.limit === 'number' ? query.limit : 500;
    return { messages: store.listAssistantChatMessages(query.session.trim(), limit) };
  });

  app.get(`${API_PREFIX}/chat/history/sessions`, async (request) => {
    const query = request.query as { surface?: unknown; limit?: unknown };
    return {
      sessions: store.listAssistantChatSessions({
        surface: query.surface === 'workspace' ? 'workspace' : query.surface === 'reader' ? 'reader' : undefined,
        limit: typeof query.limit === 'number' ? query.limit : 50
      })
    };
  });

  app.delete(`${API_PREFIX}/chat/history`, async (request, reply) => {
    const query = request.query as { session?: unknown };
    if (typeof query.session !== 'string' || !query.session.trim()) return badRequest(reply, 'session 必须是字符串');
    return { deleted: store.deleteAssistantChatSession(query.session.trim()) };
  });
}
