import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '@studianda/shared';
import type { Store } from '../store.js';
import { badRequest, conflict, notFound } from './http.js';

export interface LibraryRouteOptions {
  store: Store;
}

/** 文献列表、单层文件夹、逻辑项目（schema 22，文献分组）路由。从 server.ts 抽出。 */
export function registerLibraryRoutes(
  app: FastifyInstance,
  options: LibraryRouteOptions
): void {
    app.get(`${API_PREFIX}/documents`, async (request) => {
    const query = request.query as { trash?: string };
    return options.store.listDocuments(query.trash === 'true' || query.trash === '1');
  });

  // 单层文件夹 + 未分类（id='' 的虚拟集合）。删除文件夹只把文献移回未分类，不删文献。
  app.get(`${API_PREFIX}/folders`, async () => options.store.listFolders());

  app.post(`${API_PREFIX}/folders`, async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown };
    if (typeof body.name !== 'string') return badRequest(reply, 'name 必须是字符串');
    try {
      return options.store.createFolder(body.name);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建文件夹失败');
    }
  });

  app.patch(`${API_PREFIX}/folders/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { name?: unknown };
    if (typeof body.name !== 'string') return badRequest(reply, 'name 必须是字符串');
    try {
      return options.store.renameFolder(id, body.name);
    } catch (error) {
      const message = error instanceof Error ? error.message : '重命名文件夹失败';
      if (message === '文件夹不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  app.delete(`${API_PREFIX}/folders/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return options.store.deleteFolder(id);
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '文件夹不存在');
    }
  });

  // 逻辑项目（schema_version 22）：不绑目录的文献分组，只存链接。
  // 默认列表不含归档项目；`?archived=true|1`（或 `?includeArchived=true|1`）可连归档一起列出。
  app.get(`${API_PREFIX}/projects`, async (request) => {
    const query = request.query as { archived?: string; includeArchived?: string };
    const includeArchived =
      query.archived === 'true' ||
      query.archived === '1' ||
      query.includeArchived === 'true' ||
      query.includeArchived === '1';
    return options.store.listProjects(includeArchived);
  });

  app.post(`${API_PREFIX}/projects`, async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; description?: unknown };
    if (typeof body.name !== 'string') return badRequest(reply, 'name 必须是字符串');
    if (body.description !== undefined && typeof body.description !== 'string') {
      return badRequest(reply, 'description 必须是字符串');
    }
    try {
      return options.store.createProject({
        name: body.name,
        description: typeof body.description === 'string' ? body.description : undefined
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建项目失败');
    }
  });

  app.patch(`${API_PREFIX}/projects/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      name?: unknown;
      description?: unknown;
      archived?: unknown;
    };
    if (body.name !== undefined && typeof body.name !== 'string') {
      return badRequest(reply, 'name 必须是字符串');
    }
    if (body.description !== undefined && typeof body.description !== 'string') {
      return badRequest(reply, 'description 必须是字符串');
    }
    if (body.archived !== undefined && typeof body.archived !== 'boolean') {
      return badRequest(reply, 'archived 必须是布尔值');
    }
    if (body.name === undefined && body.description === undefined && body.archived === undefined) {
      return badRequest(reply, '需要至少一个可更新字段（name/description/archived）');
    }
    try {
      return options.store.updateProject(id, {
        ...(typeof body.name === 'string' ? { name: body.name } : {}),
        ...(typeof body.description === 'string' ? { description: body.description } : {}),
        ...(typeof body.archived === 'boolean' ? { archived: body.archived } : {})
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '更新项目失败';
      if (message === '项目不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  app.delete(`${API_PREFIX}/projects/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return options.store.deleteProject(id);
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '项目不存在');
    }
  });

  app.get(`${API_PREFIX}/projects/:id/documents`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return options.store.listProjectDocuments(id);
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '项目不存在');
    }
  });

  app.get(`${API_PREFIX}/projects/:id/writings`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      if (!options.store.getProject(id)) return notFound(reply, '项目不存在');
      return { writings: options.store.listWritingManuscriptsByProject(id) };
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '项目不存在');
    }
  });

  app.get(`${API_PREFIX}/projects/:id/folders`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return options.store.listProjectFolders(id);
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '项目不存在');
    }
  });

  app.post(`${API_PREFIX}/projects/:id/folders`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { path?: unknown };
    if (typeof body.path !== 'string') return badRequest(reply, 'path 必须是字符串');
    try {
      return options.store.createProjectFolder(id, body.path);
    } catch (error) {
      const message = error instanceof Error ? error.message : '创建文件夹失败';
      if (message === '项目不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  app.patch(`${API_PREFIX}/projects/:id/folders`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { from?: unknown; to?: unknown };
    if (typeof body.from !== 'string' || typeof body.to !== 'string') {
      return badRequest(reply, 'from/to 必须是字符串');
    }
    try {
      return options.store.renameProjectFolder(id, body.from, body.to);
    } catch (error) {
      const message = error instanceof Error ? error.message : '重命名文件夹失败';
      if (message === '项目不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  app.delete(`${API_PREFIX}/projects/:id/folders`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { path } = request.query as { path?: string };
    if (!path) return badRequest(reply, '缺少文件夹路径');
    try {
      return options.store.deleteProjectFolder(id, path);
    } catch (error) {
      const message = error instanceof Error ? error.message : '删除文件夹失败';
      if (message === '项目不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  app.patch(`${API_PREFIX}/projects/:id/items/:kind/:itemId`, async (request, reply) => {
    const { id, kind, itemId } = request.params as { id: string; kind: string; itemId: string };
    if (
      kind !== 'document' &&
      kind !== 'idea' &&
      kind !== 'note' &&
      kind !== 'writing' &&
      kind !== 'external-writing'
    ) {
      return badRequest(reply, '不支持的条目类型');
    }
    const body = (request.body ?? {}) as { folderPath?: unknown; pinned?: unknown };
    if (body.folderPath !== undefined && typeof body.folderPath !== 'string') {
      return badRequest(reply, 'folderPath 必须是字符串');
    }
    if (body.pinned !== undefined && typeof body.pinned !== 'boolean') {
      return badRequest(reply, 'pinned 必须是布尔值');
    }
    if (body.folderPath === undefined && body.pinned === undefined) {
      return badRequest(reply, '需要至少一个可更新字段（folderPath / pinned）');
    }
    try {
      return options.store.setProjectItemMeta(id, kind, itemId, {
        ...(typeof body.folderPath === 'string' ? { folderPath: body.folderPath } : {}),
        ...(typeof body.pinned === 'boolean' ? { pinned: body.pinned } : {})
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '更新项目条目失败';
      if (message === '项目不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  app.post(`${API_PREFIX}/projects/:id/documents`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { documentId?: unknown };
    if (typeof body.documentId !== 'string' || !body.documentId.trim()) {
      return badRequest(reply, 'documentId 必须是字符串');
    }
    try {
      return options.store.addProjectDocument(id, body.documentId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '加入项目失败';
      if (message === '项目不存在' || message === '文档不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  app.delete(`${API_PREFIX}/projects/:id/documents/:documentId`, async (request, reply) => {
    const { id, documentId } = request.params as { id: string; documentId: string };
    try {
      options.store.removeProjectDocument(id, documentId);
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : '移出项目失败';
      return notFound(reply, message);
    }
  });

  // 著作分组（schema_version 39）：同一著作的多个版本/译本。
  // 分组只表达关系：题录/标签/批注/译文各自独立；成员不足 2 条自动解散。
  app.get(`${API_PREFIX}/works/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const work = options.store.getWork(id);
    if (!work) return notFound(reply, '著作分组不存在');
    return work;
  });

  app.post(`${API_PREFIX}/works`, async (request, reply) => {
    const body = (request.body ?? {}) as { documentIds?: unknown; primaryDocumentId?: unknown };
    if (!Array.isArray(body.documentIds) || body.documentIds.length === 0) {
      return badRequest(reply, 'documentIds 必须是非空数组');
    }
    if (
      !body.documentIds.every(
        (entry): entry is string => typeof entry === 'string' && entry.trim() !== ''
      )
    ) {
      return badRequest(reply, 'documentIds 只能包含非空字符串');
    }
    if (body.primaryDocumentId !== undefined && typeof body.primaryDocumentId !== 'string') {
      return badRequest(reply, 'primaryDocumentId 必须是字符串');
    }
    try {
      return options.store.createWork(
        body.documentIds,
        typeof body.primaryDocumentId === 'string' ? body.primaryDocumentId : undefined
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : '创建著作分组失败';
      if (message === '文献不存在') return notFound(reply, message);
      if (message.includes('已属于其它著作分组')) return conflict(reply, message);
      return badRequest(reply, message);
    }
  });

  app.patch(`${API_PREFIX}/works/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { primaryDocumentId?: unknown };
    if (typeof body.primaryDocumentId !== 'string' || !body.primaryDocumentId.trim()) {
      return badRequest(reply, 'primaryDocumentId 必须是非空字符串');
    }
    try {
      return options.store.setWorkPrimary(id, body.primaryDocumentId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '设置主版本失败';
      if (message === '著作分组不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  app.delete(`${API_PREFIX}/works/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      options.store.dissolveWork(id);
      return { dissolved: true };
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '著作分组不存在');
    }
  });

  app.post(`${API_PREFIX}/works/:id/documents`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { documentId?: unknown };
    if (typeof body.documentId !== 'string' || !body.documentId.trim()) {
      return badRequest(reply, 'documentId 必须是非空字符串');
    }
    try {
      return options.store.addWorkMember(id, body.documentId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '加入著作分组失败';
      if (message === '著作分组不存在' || message === '文献不存在') return notFound(reply, message);
      if (message.includes('已属于其它著作分组')) return conflict(reply, message);
      return badRequest(reply, message);
    }
  });

  app.delete(`${API_PREFIX}/works/:id/documents/:documentId`, async (request, reply) => {
    const { id, documentId } = request.params as { id: string; documentId: string };
    try {
      return options.store.removeWorkMember(id, documentId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '移出著作分组失败';
      if (message === '著作分组不存在' || message === '文献不在该著作分组') {
        return notFound(reply, message);
      }
      return badRequest(reply, message);
    }
  });

  // 「疑似同一著作」建议（P2-2）：只发现候选，不自动建组；忽略按 key 持久化。
  app.get(`${API_PREFIX}/works/suggestions`, async () => ({
    suggestions: options.store.listWorkSuggestions()
  }));

  app.post(`${API_PREFIX}/works/suggestions/dismiss`, async (request, reply) => {
    const body = (request.body ?? {}) as { key?: unknown };
    if (typeof body.key !== 'string' || !body.key.trim()) {
      return badRequest(reply, 'key 必须是非空字符串');
    }
    try {
      options.store.dismissWorkSuggestion(body.key);
      return { dismissed: true };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '忽略建议失败');
    }
  });
}
