import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  API_ERROR_CODES,
  API_PREFIX,
  type AppendAiUseEventInput,
  type CreateManuscriptInput,
  type DocumentSummary,
  type ManuscriptFile
} from '@studianda/shared';
import type { Store } from '../store.js';
import type { SecretStore } from '../secrets.js';
import { ManuscriptConflictError, ManuscriptStorageError } from '../store/manuscripts.js';
import { ManuscriptValidationError, validateManuscript } from '../writing/manuscript-validate.js';
import { collectCitationClusters } from '../writing/citation-service.js';
import { renderManuscript } from '../writing/manuscript-render.js';
import { exportManuscriptDocx, preflightManuscript, type DocxExportContext } from '../writing/docx-export.js';
import { createModelInfer, type InferFn } from '../structure-model/infer.js';
import { resolveTaskModel } from '../model-providers.js';
import {
  previewAiStatement,
  appendAiUseEvent,
  ledgerResponse,
  withdrawAiUseEvent
} from '../writing/ai-ledger.js';
import {
  readAssistantSession,
  sendWritingAssistantMessage
} from '../writing/assistant.js';
import { exportAiStatementDocx } from '../writing/ai-statement-export.js';
import { parseJournalAbbreviations } from './citation-routes.js';
import { badRequest, notFound } from './http.js';

function fail(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof ManuscriptValidationError) return badRequest(reply, error.message);
  if (error instanceof ManuscriptConflictError) {
    return reply.code(409).send({
      error: API_ERROR_CODES.conflict,
      message: error.message,
      details: { currentRevision: error.currentRevision, submittedBase: error.submittedBase }
    });
  }
  if (error instanceof ManuscriptStorageError) {
    return reply.code(500).send({ error: API_ERROR_CODES.internal, message: error.message });
  }
  return badRequest(reply, error instanceof Error ? error.message : '写作请求失败');
}

/**
 * 语义写作稿路由。
 *
 * - 权威稿件在磁盘（见 store/manuscripts）；SQLite 行只用于列表与软删；
 * - 渲染 / 引用规则在 Core 共用服务，不在这里复制；
 * - 旧 body/styleId 接口不再供新 UI 使用；首次读取旧稿时透明迁移。
 */
export function registerWritingRoutes(
  app: FastifyInstance,
  options: { store: Store; secrets?: SecretStore; version?: string; infer?: InferFn }
): void {
  const infer =
    options.infer ??
    (options.secrets ? createModelInfer(options.store, options.secrets) : undefined);
  const chatModel = (): { provider?: string; modelId?: string } | undefined => {
    if (!options.secrets) return undefined;
    try {
      const binding = resolveTaskModel(options.store.getSettings(), options.secrets, 'chat');
      return binding ? { provider: binding.providerName, modelId: binding.modelId } : undefined;
    } catch {
      return undefined;
    }
  };
  const loadManuscriptForRoute = (id: string, body: { manuscript?: unknown }): ManuscriptFile => {
    if (body.manuscript === undefined) {
      const saved = options.store.getWritingManuscript(id)?.manuscript;
      if (!saved) throw new ManuscriptNotFoundError();
      return saved;
    }
    const manuscript = validateManuscript(body.manuscript);
    if (manuscript.id !== id) throw new ManuscriptValidationError('路径 id 与稿件 id 不一致');
    // 触发一次读取，保证旧稿先迁移并确认存在。
    if (!options.store.getWritingManuscript(id)) throw new ManuscriptNotFoundError();
    return manuscript;
  };
  const exportContextFor = (manuscript: ManuscriptFile): DocxExportContext => {
    const documents = new Map<string, DocumentSummary>();
    for (const cluster of collectCitationClusters(manuscript)) {
      for (const item of cluster.items) {
        if (documents.has(item.documentId)) continue;
        const document = options.store.getDocument(item.documentId);
        if (document) documents.set(item.documentId, document as DocumentSummary);
      }
    }
    return {
      dataDir: options.store.dataDir,
      documents,
      journalAbbreviations: parseJournalAbbreviations(
        options.store.getSettings()['citation.journal_abbreviations']
      )
    };
  };
  app.get(`${API_PREFIX}/writings`, async (request) => {
    const query = request.query as { projectId?: string; sourceNoteId?: string };
    if (query.projectId?.trim()) {
      return options.store.listWritingManuscriptsByProject(query.projectId.trim());
    }
    if (query.sourceNoteId?.trim()) {
      return options.store.listWritingManuscriptsBySourceNote(query.sourceNoteId.trim());
    }
    return options.store.listWritingManuscripts();
  });

  /** 由独立笔记或灵感生成写作稿件（保留原笔记/灵感与来源关联）。 */
  app.post(`${API_PREFIX}/writings/from-note/:noteId`, async (request, reply) => {
    const { noteId } = request.params as { noteId: string };
    const body = (request.body ?? {}) as { title?: unknown };
    if (body.title !== undefined && typeof body.title !== 'string') {
      return badRequest(reply, 'title 必须是字符串');
    }
    try {
      const created = options.store.createWritingManuscriptFromNote(noteId, {
        ...(typeof body.title === 'string' ? { title: body.title } : {})
      });
      if (!created) return notFound(reply, '笔记不存在');
      return created;
    } catch (error) {
      return fail(reply, error);
    }
  });

  // ---- 外部写作：本地 Word 文档链接（只存路径，不复制/上传文件） ----
  app.get(`${API_PREFIX}/external-writings`, async () => ({
    writings: options.store.listExternalWritings()
  }));

  app.get(`${API_PREFIX}/writing-folders`, async () => options.store.listWritingFolders());

  app.post(`${API_PREFIX}/writing-folders`, async (request, reply) => {
    const body = (request.body ?? {}) as { path?: unknown };
    if (typeof body.path !== 'string') return badRequest(reply, 'path 必须是字符串');
    try {
      return options.store.createWritingFolder(body.path);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建文件夹失败');
    }
  });

  app.patch(`${API_PREFIX}/writing-folders`, async (request, reply) => {
    const body = (request.body ?? {}) as { from?: unknown; to?: unknown };
    if (typeof body.from !== 'string' || typeof body.to !== 'string') {
      return badRequest(reply, 'from/to 必须是字符串');
    }
    try {
      return options.store.renameWritingFolder(body.from, body.to);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '重命名文件夹失败');
    }
  });

  app.delete(`${API_PREFIX}/writing-folders`, async (request, reply) => {
    const { path } = request.query as { path?: string };
    if (!path) return badRequest(reply, '缺少文件夹路径');
    try {
      return options.store.deleteWritingFolder(path);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '删除文件夹失败');
    }
  });

  app.patch(`${API_PREFIX}/writings/:id/folder`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { folderPath?: unknown };
    if (body.folderPath !== null && body.folderPath !== undefined && typeof body.folderPath !== 'string') {
      return badRequest(reply, 'folderPath 必须是字符串或 null');
    }
    try {
      const ok = options.store.setWritingFolder(id, typeof body.folderPath === 'string' ? body.folderPath : '');
      if (!ok) return notFound(reply, '写作稿不存在');
      return { ok: true };
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.patch(`${API_PREFIX}/external-writings/:id/folder`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { folderPath?: unknown };
    if (body.folderPath !== null && body.folderPath !== undefined && typeof body.folderPath !== 'string') {
      return badRequest(reply, 'folderPath 必须是字符串或 null');
    }
    try {
      const ok = options.store.setExternalWritingFolder(id, typeof body.folderPath === 'string' ? body.folderPath : '');
      if (!ok) return notFound(reply, '外部稿件链接不存在');
      return { ok: true };
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/external-writings`, async (request, reply) => {
    const body = (request.body ?? {}) as { filePath?: unknown; title?: unknown; projectId?: unknown };
    if (typeof body.filePath !== 'string' || !body.filePath.trim()) {
      return badRequest(reply, '需要本地 Word 文件路径');
    }
    if (body.title !== undefined && typeof body.title !== 'string') {
      return badRequest(reply, 'title 必须是字符串');
    }
    if (body.projectId !== undefined && typeof body.projectId !== 'string') {
      return badRequest(reply, 'projectId 必须是字符串');
    }
    try {
      return options.store.linkExternalWriting({
        filePath: body.filePath,
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
        ...(typeof body.projectId === 'string' ? { projectId: body.projectId } : {})
      });
    } catch (error) {
      return fail(reply, error);
    }
  });

  /** 从本页面新建 Word：在本机生成开放标准 OOXML 空白 .docx 并登记为外部稿件。 */
  app.post(`${API_PREFIX}/external-writings/new-docx`, async (request, reply) => {
    const body = (request.body ?? {}) as { filePath?: unknown; title?: unknown; projectId?: unknown };
    if (typeof body.filePath !== 'string' || !body.filePath.trim()) {
      return badRequest(reply, '需要保存路径');
    }
    if (body.title !== undefined && typeof body.title !== 'string') {
      return badRequest(reply, 'title 必须是字符串');
    }
    if (body.projectId !== undefined && typeof body.projectId !== 'string') {
      return badRequest(reply, 'projectId 必须是字符串');
    }
    try {
      return options.store.createExternalWord({
        filePath: body.filePath,
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
        ...(typeof body.projectId === 'string' ? { projectId: body.projectId } : {})
      });
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.delete(`${API_PREFIX}/external-writings/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.unlinkExternalWriting(id)) return notFound(reply, '外部稿件链接不存在');
    return { deleted: true };
  });

  /** 设置外部 Word 链接的项目归属（projectId 为 null / '' 时解除关联）。 */
  app.patch(`${API_PREFIX}/external-writings/:id/project`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { projectId?: unknown };
    if (body.projectId !== null && body.projectId !== undefined && typeof body.projectId !== 'string') {
      return badRequest(reply, 'projectId 必须是字符串或 null');
    }
    try {
      const updated = options.store.setExternalWritingProject(
        id,
        typeof body.projectId === 'string' ? body.projectId : ''
      );
      if (!updated) return notFound(reply, '外部稿件链接不存在');
      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : '设置项目失败';
      if (message === '项目不存在') return notFound(reply, message);
      return fail(reply, error);
    }
  });

  /** 设置写作稿的项目归属（projectId 为 null / '' 时解除关联）。 */
  app.patch(`${API_PREFIX}/writings/:id/project`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { projectId?: unknown };
    if (body.projectId !== null && body.projectId !== undefined && typeof body.projectId !== 'string') {
      return badRequest(reply, 'projectId 必须是字符串或 null');
    }
    try {
      const ok = options.store.setWritingProject(id, typeof body.projectId === 'string' ? body.projectId : '');
      if (!ok) return notFound(reply, '写作稿不存在');
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : '设置项目失败';
      if (message === '项目不存在') return notFound(reply, message);
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/writings`, async (request, reply) => {
    try {
      const body = (request.body ?? {}) as CreateManuscriptInput;
      if (body.title !== undefined && typeof body.title !== 'string') return badRequest(reply, 'title 必须是字符串');
      if (body.styleId !== undefined && typeof body.styleId !== 'string') {
        return badRequest(reply, 'styleId 必须是字符串');
      }
      if (body.templateId !== undefined && body.templateId !== null && typeof body.templateId !== 'string') {
        return badRequest(reply, 'templateId 必须是字符串或 null');
      }
      return options.store.createWritingManuscript(body);
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.get(`${API_PREFIX}/writings/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const envelope = options.store.getWritingManuscript(id);
      if (!envelope) return notFound(reply, '写作稿不存在');
      return envelope;
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.put(`${API_PREFIX}/writings/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { baseRevision?: unknown; manuscript?: unknown };
    if (typeof body.baseRevision !== 'number' || !Number.isInteger(body.baseRevision) || body.baseRevision < 1) {
      return badRequest(reply, 'baseRevision 必须是正整数');
    }
    if (body.manuscript === undefined) return badRequest(reply, '缺少 manuscript');
    try {
      const saved = options.store.saveWritingManuscript(id, {
        baseRevision: body.baseRevision,
        manuscript: body.manuscript
      });
      if (!saved) return notFound(reply, '写作稿不存在');
      return saved;
    } catch (error) {
      return fail(reply, error);
    }
  });

  /** 复制稿件为新稿件（含 AI 使用账本 fork 与图片引用登记）。 */
  app.post(`${API_PREFIX}/writings/:id/duplicate`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { title?: unknown };
    if (body.title !== undefined && typeof body.title !== 'string') {
      return badRequest(reply, 'title 必须是字符串');
    }
    const title = typeof body.title === 'string' ? body.title.trim() : undefined;
    if (title !== undefined && title.length > 200) {
      return badRequest(reply, '标题最多 200 字');
    }
    try {
      const result = options.store.duplicateWritingManuscript(id, title ? { title } : {});
      if (!result) return notFound(reply, '写作稿不存在');
      return result;
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.delete(`${API_PREFIX}/writings/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.deleteWriting(id)) return notFound(reply, '写作稿不存在');
    return { deleted: true };
  });

  app.post(`${API_PREFIX}/writings/:id/render`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { manuscript?: unknown };
    try {
      const saved = options.store.getWritingManuscript(id)?.manuscript;
      if (!saved) return notFound(reply, '写作稿不存在');
      let manuscript: ManuscriptFile = saved;
      if (body.manuscript !== undefined) {
        manuscript = validateManuscript(body.manuscript);
        if (manuscript.id !== id) return badRequest(reply, '预览稿件的 id 与路径不一致');
      }

      const documents = new Map<string, DocumentSummary>();
      for (const cluster of collectCitationClusters(manuscript)) {
        for (const item of cluster.items) {
          if (documents.has(item.documentId)) continue;
          const document = options.store.getDocument(item.documentId);
          if (document) documents.set(item.documentId, document as DocumentSummary);
        }
      }
      const journalAbbreviations = parseJournalAbbreviations(
        options.store.getSettings()['citation.journal_abbreviations']
      );
      return renderManuscript(manuscript, { documents, journalAbbreviations });
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/writings/:id/preflight`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { manuscript?: unknown };
    try {
      const manuscript = loadManuscriptForRoute(id, body);
      return preflightManuscript(manuscript, exportContextFor(manuscript));
    } catch (error) {
      if (error instanceof ManuscriptNotFoundError) return notFound(reply, '写作稿不存在');
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/writings/:id/export-docx`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { manuscript?: unknown; outputPath?: unknown };
    if (body.outputPath !== undefined && (typeof body.outputPath !== 'string' || !body.outputPath.trim())) {
      return badRequest(reply, 'outputPath 必须是非空字符串');
    }
    try {
      const manuscript = loadManuscriptForRoute(id, body);
      const result = exportManuscriptDocx(manuscript, {
        ...exportContextFor(manuscript),
        ...(typeof body.outputPath === 'string' ? { outputPath: body.outputPath } : {})
      });
      return result;
    } catch (error) {
      if (error instanceof ManuscriptNotFoundError) return notFound(reply, '写作稿不存在');
      if (error instanceof Error && Array.isArray((error as Error & { issues?: unknown[] }).issues)) {
        return reply.code(400).send({
          error: API_ERROR_CODES.exportFailed,
          message: error.message,
          details: { issues: (error as Error & { issues?: unknown[] }).issues }
        });
      }
      return fail(reply, error);
    }
  });

  app.get(`${API_PREFIX}/writings/:id/assistant`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      if (!options.store.getWritingManuscript(id)) return notFound(reply, '写作稿不存在');
      return { session: readAssistantSession(options.store.dataDir, id) };
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/writings/:id/assistant/messages`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { text?: unknown; manuscript?: unknown; routeId?: unknown; targetType?: unknown };
    if (typeof body.text !== 'string' || !body.text.trim()) return badRequest(reply, '请输入写作想法');
    if (body.text.length > 12_000) return badRequest(reply, '单次输入过长（最多 12000 字）');
    if (!infer) return badRequest(reply, 'AI 助手当前不可用：未配置对话模型推断通道');
    try {
      let manuscript: ManuscriptFile;
      if (body.manuscript !== undefined) {
        manuscript = validateManuscript(body.manuscript);
        if (manuscript.id !== id) return badRequest(reply, '路径 id 与稿件 id 不一致');
      } else {
        const saved = options.store.getWritingManuscript(id)?.manuscript;
        if (!saved) return notFound(reply, '写作稿不存在');
        manuscript = saved;
      }
      if (!options.store.getWritingManuscript(id)) return notFound(reply, '写作稿不存在');
      const routeId = typeof body.routeId === 'string' && body.routeId.trim() ? body.routeId.trim().slice(0, 120) : undefined;
      const targetType = typeof body.targetType === 'string' && body.targetType.trim() ? body.targetType.trim().slice(0, 120) : undefined;
      const result = await sendWritingAssistantMessage({
        store: options.store,
        infer,
        writingId: id,
        manuscript,
        text: body.text,
        ...(routeId ? { routeId } : {}),
        ...(targetType ? { targetType } : {}),
        ...(chatModel() ? { model: chatModel() } : {})
      });
      return result;
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.get(`${API_PREFIX}/writings/:id/ai-ledger`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const manuscript = options.store.getWritingManuscript(id)?.manuscript;
      if (!manuscript) return notFound(reply, '写作稿不存在');
      return ledgerResponse(manuscript, options.store.dataDir, options.version);
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/writings/:id/ai-events`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const manuscript = options.store.getWritingManuscript(id)?.manuscript;
      if (!manuscript) return notFound(reply, '写作稿不存在');
      const input = (request.body ?? {}) as AppendAiUseEventInput;
      if (typeof input.sessionId !== 'string' || !input.sessionId.trim()) return badRequest(reply, '缺少助手会话 id');
      if (typeof input.stage !== 'string') return badRequest(reply, '缺少 AI 使用环节');
      const event = appendAiUseEvent(options.store.dataDir, id, input, {
        ...(options.version ? { appVersion: options.version } : {})
      });
      return { event, ...ledgerResponse(manuscript, options.store.dataDir, options.version) };
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/writings/:id/ai-events/:eventId/withdraw`, async (request, reply) => {
    const { id, eventId } = request.params as { id: string; eventId: string };
    try {
      const manuscript = options.store.getWritingManuscript(id)?.manuscript;
      if (!manuscript) return notFound(reply, '写作稿不存在');
      const ledger = withdrawAiUseEvent(options.store.dataDir, id, eventId);
      return { ledger, statement: ledgerResponse(manuscript, options.store.dataDir, options.version).statement };
    } catch (error) {
      if (error instanceof Error && error.message.includes('找不到')) return notFound(reply, error.message);
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/writings/:id/ai-statement/preview`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      if (!options.store.getWritingManuscript(id)) return notFound(reply, '写作稿不存在');
      return previewAiStatement(options.store.dataDir, id, options.version);
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.post(`${API_PREFIX}/writings/:id/ai-statement/export`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const manuscript = options.store.getWritingManuscript(id)?.manuscript;
      if (!manuscript) return notFound(reply, '写作稿不存在');
      return exportAiStatementDocx(options.store.dataDir, id, manuscript.meta.title, options.version);
    } catch (error) {
      return fail(reply, error);
    }
  });
}

class ManuscriptNotFoundError extends Error {}
