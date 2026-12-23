import type { FastifyInstance } from 'fastify';
import { API_ERROR_CODES, API_PREFIX } from '@studianda/shared';
import type { NotesChangeEvent } from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';

/** 笔记变更 SSE 连接上限：桌面端常态 1 条；异常重连时避免连接无限累积。 */
const MAX_NOTES_SSE_CLIENTS = 16;
const NOTES_SSE_HEARTBEAT_MS = 15_000;

export interface NotesRouteOptions {
  store: Store;
}

/** 独立笔记（不含文献）：CRUD/回收站/批量排序删除移动/虚拟文件夹/标签。从 server.ts 抽出。 */
export function registerNotesRoutes(app: FastifyInstance, options: NotesRouteOptions): void {
  // 本实例的 SSE 连接（每个 server 独立，测试里多实例互不影响）。
  const sseClients = new Set<() => void>();

  // 笔记域实时变更（SSE）：连接即推送当前修订号，之后每次笔记/文件夹/标签写入推一条。
  // Agent/MCP 等不经过界面的写入也走同一批 Store 方法，因此界面无需手动刷新即可看到整理结果。
  // token 从 query 读取（EventSource 不能自定义 header）。
  app.get(`${API_PREFIX}/notes/events`, async (request, reply) => {
    if (sseClients.size >= MAX_NOTES_SSE_CLIENTS) {
      return reply.code(503).send({
        error: API_ERROR_CODES.tooManyRequests,
        message: '实时笔记订阅连接过多，请稍后重试'
      });
    }
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive'
    });
    let closed = false;
    const send = (event: NotesChangeEvent): void => {
      if (closed || raw.writableEnded || raw.destroyed) return;
      try {
        raw.write(`id: ${event.revision}\ndata: ${JSON.stringify(event)}\n\n`);
      } catch {
        // 连接已断开：交给 close 回调清理
      }
    };
    // 基线事件：只用于让客户端立刻做一次刷新（也会在重连/Core 重启后补刷）；
    // revision 仅作 SSE id/调试，客户端不依赖它做单调比较。
    send({
      revision: options.store.getNotesRevision(),
      reason: 'hello',
      at: new Date().toISOString()
    });
    const unsubscribe = options.store.subscribeNotesChanges(send);
    const heartbeat = setInterval(() => {
      if (closed || raw.writableEnded || raw.destroyed) {
        cleanup();
        return;
      }
      try {
        raw.write(': ping\n\n');
      } catch {
        cleanup();
        raw.destroy();
      }
    }, NOTES_SSE_HEARTBEAT_MS);
    const cleanup = (): void => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      sseClients.delete(cleanup);
      unsubscribe();
    };
    sseClients.add(cleanup);
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
    raw.on('close', cleanup);
  });

  // 独立笔记（不属于任何文献）：document_id=''；灵感的 kind='idea' 不在这里返回。
  app.get(`${API_PREFIX}/notes/standalone`, async (request) => {
    const query = request.query as { trash?: string; projectId?: string };
    return options.store.listStandaloneNotes(
      query.trash === 'true' || query.trash === '1',
      typeof query.projectId === 'string' ? query.projectId : ''
    );
  });

  app.post(`${API_PREFIX}/notes`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      documentId?: unknown;
      page?: unknown;
      quote?: unknown;
      content?: unknown;
      externalKey?: unknown;
      origin?: unknown;
      kind?: unknown;
      ideaStatus?: unknown;
    };
    if (body.documentId != null && typeof body.documentId !== 'string') {
      return badRequest(reply, 'documentId 必须是字符串');
    }
    const documentId = typeof body.documentId === 'string' ? body.documentId.trim() : '';
    const pageValue = body.page == null ? 0 : body.page;
    if (typeof pageValue !== 'number' || !Number.isInteger(pageValue)) {
      return badRequest(reply, 'page 必须是整数');
    }
    // 独立笔记没有页码；带上非 0 页码视为参数错误。
    if (!documentId && pageValue !== 0) {
      return badRequest(reply, '独立笔记的 page 必须为 0');
    }
    if (body.kind !== undefined && body.kind !== 'note' && body.kind !== 'idea') {
      return badRequest(reply, 'kind 必须是 note 或 idea');
    }
    if (
      body.ideaStatus !== undefined &&
      body.ideaStatus !== 'inbox' &&
      body.ideaStatus !== 'developing' &&
      body.ideaStatus !== 'adopted' &&
      body.ideaStatus !== 'shelved'
    ) {
      return badRequest(reply, 'ideaStatus 必须是 inbox / developing / adopted / shelved');
    }
    if (body.ideaStatus !== undefined && body.kind !== 'idea') {
      return badRequest(reply, '只有 kind=idea 才能设置 ideaStatus');
    }
    try {
      return options.store.createNote({
        documentId,
        page: pageValue,
        quote: typeof body.quote === 'string' ? body.quote : '',
        content: typeof body.content === 'string' ? body.content : '',
        // 用户手动把 AI 生成内容存为笔记时显式补标来源。
        origin: body.origin === 'ai' ? 'ai' : body.origin === 'user' ? 'user' : undefined,
        // 外部稳定标识：同 key 重复保存返回已有笔记。
        externalKey: typeof body.externalKey === 'string' ? body.externalKey : undefined,
        // 灵感记录：与笔记同表，kind='idea' 时默认进收件箱（inbox）。
        ...(body.kind === 'idea' ? { kind: 'idea' as const } : {}),
        ...(body.ideaStatus === 'inbox' ||
        body.ideaStatus === 'developing' ||
        body.ideaStatus === 'adopted' ||
        body.ideaStatus === 'shelved'
          ? { ideaStatus: body.ideaStatus }
          : {})
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存笔记失败');
    }
  });

  app.patch(`${API_PREFIX}/notes/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      page?: unknown;
      quote?: unknown;
      content?: unknown;
      folderPath?: unknown;
      origin?: unknown;
      ideaStatus?: unknown;
      ideaConverted?: unknown;
      projectId?: unknown;
    };
    const ideaStatus = body.ideaStatus;
    if (
      ideaStatus !== undefined &&
      ideaStatus !== 'inbox' &&
      ideaStatus !== 'developing' &&
      ideaStatus !== 'adopted' &&
      ideaStatus !== 'shelved'
    ) {
      return badRequest(reply, 'ideaStatus 必须是 inbox / developing / adopted / shelved');
    }
    let projectId: string | undefined;
    if (body.projectId !== undefined) {
      if (body.projectId !== null && typeof body.projectId !== 'string') {
        return badRequest(reply, 'projectId 必须是字符串或 null');
      }
      projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    }
    let ideaConverted: { kind: 'note' | 'todo' | 'annotation'; id: string } | null | undefined;
    if (body.ideaConverted !== undefined) {
      if (body.ideaConverted === null) {
        ideaConverted = null;
      } else {
        const value = body.ideaConverted as { kind?: unknown; id?: unknown } | null;
        const kind = value?.kind;
        const targetId = typeof value?.id === 'string' ? value.id.trim() : '';
        if (
          (kind !== 'note' && kind !== 'todo' && kind !== 'annotation') ||
          !targetId
        ) {
          return badRequest(reply, 'ideaConverted 必须是 {kind: note|todo|annotation, id}');
        }
        ideaConverted = { kind, id: targetId };
      }
    }
    try {
      return options.store.updateNote(id, {
        page:
          typeof body.page === 'number' && Number.isInteger(body.page) ? body.page : undefined,
        quote: typeof body.quote === 'string' ? body.quote : undefined,
        content: typeof body.content === 'string' ? body.content : undefined,
        folderPath: typeof body.folderPath === 'string' ? body.folderPath : undefined,
        origin: body.origin === 'ai' ? 'ai' : body.origin === 'user' ? 'user' : undefined,
        ...(ideaStatus !== undefined ? { ideaStatus } : {}),
        ...(ideaConverted !== undefined ? { ideaConverted } : {}),
        ...(projectId !== undefined ? { projectId } : {})
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '更新笔记失败');
    }
  });

  app.delete(`${API_PREFIX}/notes/:id/purge`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return options.store.purgeNote(id);
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '笔记不存在');
    }
  });

  app.delete(`${API_PREFIX}/notes/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      options.store.deleteNote(id);
      return reply.code(204).send();
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '笔记不存在');
    }
  });

  app.post(`${API_PREFIX}/notes/:id/restore`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      options.store.restoreNote(id);
      return { ok: true };
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '笔记不存在');
    }
  });

  // ---- 独立笔记批量操作（拖拽排序 / 批量删除 / 批量移动） ----
  app.post(`${API_PREFIX}/notes/reorder`, async (request, reply) => {
    const body = (request.body ?? {}) as { folderPath?: unknown; ids?: unknown };
    if (typeof body.folderPath !== 'string') return badRequest(reply, '需要文件夹路径');
    if (!Array.isArray(body.ids) || !body.ids.every((id) => typeof id === 'string')) {
      return badRequest(reply, 'ids 必须是字符串数组');
    }
    try {
      return options.store.reorderStandaloneNotes(body.folderPath, body.ids as string[]);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '笔记排序失败');
    }
  });

  app.post(`${API_PREFIX}/notes/batch-delete`, async (request, reply) => {
    const body = (request.body ?? {}) as { ids?: unknown };
    if (!Array.isArray(body.ids) || !body.ids.every((id) => typeof id === 'string')) {
      return badRequest(reply, 'ids 必须是字符串数组');
    }
    try {
      return options.store.batchDeleteStandaloneNotes(body.ids as string[]);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '批量删除笔记失败');
    }
  });

  app.post(`${API_PREFIX}/notes/batch-move`, async (request, reply) => {
    const body = (request.body ?? {}) as { ids?: unknown; folderPath?: unknown };
    if (!Array.isArray(body.ids) || !body.ids.every((id) => typeof id === 'string')) {
      return badRequest(reply, 'ids 必须是字符串数组');
    }
    if (typeof body.folderPath !== 'string') return badRequest(reply, '需要文件夹路径');
    try {
      return options.store.batchMoveStandaloneNotes(body.ids as string[], body.folderPath);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '批量移动笔记失败');
    }
  });

  // ---- 笔记虚拟文件夹 ----
  app.get(`${API_PREFIX}/notes/folders`, async () => options.store.listNoteFolders());

  app.post(`${API_PREFIX}/notes/folders`, async (request, reply) => {
    const body = (request.body ?? {}) as { path?: unknown };
    if (typeof body.path !== 'string' || !body.path.trim()) {
      return badRequest(reply, '需要文件夹路径');
    }
    try {
      return options.store.createNoteFolder(body.path);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建文件夹失败');
    }
  });

  app.post(`${API_PREFIX}/notes/folders/rename`, async (request, reply) => {
    const body = (request.body ?? {}) as { from?: unknown; to?: unknown };
    if (typeof body.from !== 'string' || typeof body.to !== 'string') {
      return badRequest(reply, '需要原路径与目标路径');
    }
    try {
      return options.store.renameNoteFolder(body.from, body.to);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '重命名文件夹失败');
    }
  });

  app.delete(`${API_PREFIX}/notes/folders`, async (request, reply) => {
    const query = request.query as { path?: string };
    if (!query.path || !query.path.trim()) return badRequest(reply, '需要文件夹路径');
    try {
      return options.store.deleteNoteFolder(query.path);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '删除文件夹失败');
    }
  });

  app.patch(`${API_PREFIX}/notes/:id/folder`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { folderPath?: unknown };
    if (typeof body.folderPath !== 'string') return badRequest(reply, '需要文件夹路径');
    try {
      return options.store.moveNoteToFolder(id, body.folderPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : '移动笔记失败';
      if (message === '笔记不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  // ---- 笔记标签 ----
  app.get(`${API_PREFIX}/notes/tags`, async () => options.store.listNoteTags());

  app.put(`${API_PREFIX}/notes/:id/tags`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { tags?: unknown };
    if (!Array.isArray(body.tags) || !body.tags.every((tag) => typeof tag === 'string')) {
      return badRequest(reply, '标签必须是字符串数组');
    }
    try {
      return options.store.setNoteTags(id, body.tags as string[]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '设置标签失败';
      if (message === '笔记不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  // 灵感收件箱：跨文献 + 独立灵感，按处理状态/关联项目筛选；counts 始终返回四个状态的全量计数。
  app.get(`${API_PREFIX}/notes/ideas`, async (request, reply) => {
    const query = request.query as { status?: string; limit?: string; projectId?: string };
    const status = query.status;
    if (
      status !== undefined &&
      status !== '' &&
      status !== 'inbox' &&
      status !== 'developing' &&
      status !== 'adopted' &&
      status !== 'shelved'
    ) {
      return badRequest(reply, 'status 必须是 inbox / developing / adopted / shelved');
    }
    const limitValue = query.limit === undefined ? 200 : Number(query.limit);
    if (!Number.isFinite(limitValue) || limitValue < 1) {
      return badRequest(reply, 'limit 必须是正整数');
    }
    const projectId = typeof query.projectId === 'string' ? query.projectId.trim() : '';
    return options.store.listIdeas(
      status === 'inbox' || status === 'developing' || status === 'adopted' || status === 'shelved'
        ? status
        : '',
      Math.min(500, Math.trunc(limitValue)),
      projectId
    );
  });
}

/** 单篇文献的笔记清单（`GET /documents/:id/notes`），与独立笔记路由同属笔记域。 */
export function registerDocumentNotesRoute(app: FastifyInstance, options: NotesRouteOptions): void {
  app.get(`${API_PREFIX}/documents/:id/notes`, async (request) => {
    const { id } = request.params as { id: string };
    const query = request.query as { trash?: string };
    return options.store.listNotes(id, query.trash === 'true' || query.trash === '1');
  });
}
