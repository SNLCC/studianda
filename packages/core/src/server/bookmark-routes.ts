import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  type BookmarkColor,
  type BookmarkPattern,
  type BookmarkShape,
  type CreateBookmarkInput,
  type UpdateBookmarkInput
} from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';

export interface BookmarkRouteOptions {
  store: Store;
}

/**
 * 页边书签（4 条）：GET/POST `/documents/:id/bookmarks`，
 * PATCH/DELETE `/documents/:id/bookmarks/:bookmarkId`。
 *
 * 只在阅读界面使用：书签不是原文证据，也不进入检索/问答；数据仍落在本机文献库，
 * 随文献删除或「清空全部本地数据」一起清理。
 */
export function registerBookmarkRoutes(
  app: FastifyInstance,
  options: BookmarkRouteOptions
): void {
  app.get(`${API_PREFIX}/documents/:id/bookmarks`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    return { bookmarks: options.store.listBookmarks(id) };
  });

  app.post(`${API_PREFIX}/documents/:id/bookmarks`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const body = (request.body ?? {}) as {
      page?: unknown;
      shape?: unknown;
      color?: unknown;
      pattern?: unknown;
      label?: unknown;
    };
    try {
      const input: CreateBookmarkInput = { page: Number(body.page) };
      if (body.shape !== undefined) input.shape = body.shape as BookmarkShape;
      if (body.color !== undefined) input.color = body.color as BookmarkColor;
      if (body.pattern !== undefined) input.pattern = body.pattern as BookmarkPattern;
      if (body.label !== undefined) input.label = String(body.label);
      return options.store.createBookmark(id, input);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '新建书签失败');
    }
  });

  app.patch(
    `${API_PREFIX}/documents/:id/bookmarks/:bookmarkId`,
    async (request, reply) => {
      const { id, bookmarkId } = request.params as {
        id: string;
        bookmarkId: string;
      };
      if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
      const body = (request.body ?? {}) as {
        shape?: unknown;
        color?: unknown;
        pattern?: unknown;
        label?: unknown;
      };
      try {
        const patch: UpdateBookmarkInput = {};
        if (body.shape !== undefined) patch.shape = body.shape as BookmarkShape;
        if (body.color !== undefined) patch.color = body.color as BookmarkColor;
        if (body.pattern !== undefined) patch.pattern = body.pattern as BookmarkPattern;
        if (body.label !== undefined) patch.label = String(body.label);
        const updated = options.store.updateBookmark(id, bookmarkId, patch);
        if (!updated) return notFound(reply, '书签不存在');
        return updated;
      } catch (error) {
        return badRequest(reply, error instanceof Error ? error.message : '更新书签失败');
      }
    }
  );

  app.delete(
    `${API_PREFIX}/documents/:id/bookmarks/:bookmarkId`,
    async (request, reply) => {
      const { id, bookmarkId } = request.params as {
        id: string;
        bookmarkId: string;
      };
      if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
      const removed = options.store.deleteBookmark(id, bookmarkId);
      if (!removed) return notFound(reply, '书签不存在');
      return { ok: true, id: bookmarkId };
    }
  );
}
