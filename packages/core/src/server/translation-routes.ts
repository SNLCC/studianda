/**
 * 翻译 HTTP 路由。
 *
 * 约定：
 * - 只提供翻译、页面/任务查询、段级改译/重译/恢复；不提供在译文上写批注/笔记/引用的接口。
 * - 长任务（整篇翻译）在后台跑，接口立即返回 job；界面轮询 job/pages。
 * - 停止只 abort 当前任务，不删除已落库的译文与修订。
 */
import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  type TranslationAnchorRecord,
  type TranslationConfigRecord,
  type TranslationConfigUpdate,
  type TranslationJobRecord,
  type TranslationPagePayload,
  type TranslationProbeResult,
  type TranslationSegmentRecord
} from '@studianda/shared';
import type { SecretStore } from '../secrets.js';
import type { Store } from '../store.js';
import {
  applyTranslationSecret,
  readTranslationConfig,
  saveTranslationConfig,
  TRANSLATION_API_KEY_SECRET
} from '../translation-config.js';
import { TranslationService } from '../translation-service.js';
import type { DocumentRequestRegistry } from './document-request-registry.js';
import { badRequest, notFound } from './http.js';

export interface TranslationRouteOptions {
  store: Store;
  secrets: SecretStore;
  documentRequests?: DocumentRequestRegistry;
  /** 共享任务表：Agent compute.translate 与界面轮询必须看到同一个任务。 */
  service?: TranslationService;
}

function parsePage(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const page = Math.trunc(Number(value));
  return Number.isInteger(page) && page > 0 ? page : undefined;
}

function anchorOf(
  store: Store,
  documentId: string,
  anchorId: string
): TranslationAnchorRecord | null {
  return store.getTranslationAnchor(documentId, anchorId);
}

export function registerTranslationRoutes(
  app: FastifyInstance,
  options: TranslationRouteOptions
): void {
  const service = options.service ?? new TranslationService(
    options.store,
    options.secrets,
    options.documentRequests
  );

  // ---- 模型配置 ----
  app.get(`${API_PREFIX}/translation/config`, async (): Promise<TranslationConfigRecord> =>
    readTranslationConfig(options.store, options.secrets)
  );

  app.put(`${API_PREFIX}/translation/config`, async (request, reply) => {
    const body = (request.body ?? {}) as TranslationConfigUpdate;
    try {
      saveTranslationConfig(options.store, body);
      applyTranslationSecret(options.secrets, body);
      return readTranslationConfig(options.store, options.secrets);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存翻译配置失败');
    }
  });

  app.post(`${API_PREFIX}/translation/probe`, async (request, reply) => {
    const body = (request.body ?? {}) as { target_language?: unknown };
    try {
      const result: TranslationProbeResult = await service.probe(
        typeof body.target_language === 'string' ? body.target_language : undefined
      );
      return result;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '翻译模型自检失败');
    }
  });

  // ---- 任务与页面 ----
  app.get(`${API_PREFIX}/documents/:id/translation/summary`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    try {
      return service.summary(id);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '读取翻译进度失败');
    }
  });

  app.get(`${API_PREFIX}/documents/:id/translation/pages`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    try {
      return service.listPages(id);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '读取翻译页失败');
    }
  });

  app.get(`${API_PREFIX}/documents/:id/translation`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const query = request.query as { page?: string; target_language?: string };
    const page = parsePage(query.page) ?? 1;
    try {
      const payload: TranslationPagePayload = await service.getPagePayload(
        id,
        page,
        query.target_language
      );
      return payload;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '读取译文失败');
    }
  });

  app.get(`${API_PREFIX}/documents/:id/translation/job`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    return service.getJob(id);
  });

  app.post(`${API_PREFIX}/documents/:id/translation`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const body = (request.body ?? {}) as {
      page?: unknown;
      target_language?: unknown;
      force?: unknown;
    };
    const page = body.page === 'all' || body.page === undefined ? undefined : parsePage(body.page);
    if (body.page !== undefined && body.page !== 'all' && page === undefined) {
      return badRequest(reply, 'page 必须是正整数或 all');
    }
    try {
      const job: TranslationJobRecord = service.start(id, {
        page,
        targetLanguage:
          typeof body.target_language === 'string' ? body.target_language : undefined,
        force: body.force === true
      });
      return job;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '启动翻译失败');
    }
  });

  app.post(`${API_PREFIX}/documents/:id/translation/stop`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    return service.stop(id);
  });

  // ---- 段级编辑/重译/恢复 ----
  app.patch(`${API_PREFIX}/documents/:id/translation/segments/:segmentId`, async (request, reply) => {
    const { id, segmentId } = request.params as { id: string; segmentId: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const body = (request.body ?? {}) as { text?: unknown };
    if (typeof body.text !== 'string' || !body.text.trim()) {
      return badRequest(reply, '译文不能为空');
    }
    try {
      const segment: TranslationSegmentRecord = options.store.editTranslationSegment(
        id,
        segmentId,
        body.text
      );
      return segment;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存译文失败');
    }
  });

  app.post(
    `${API_PREFIX}/documents/:id/translation/segments/:segmentId/restore`,
    async (request, reply) => {
      const { id, segmentId } = request.params as { id: string; segmentId: string };
      if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
      try {
        return options.store.restoreTranslationSegment(id, segmentId);
      } catch (error) {
        return badRequest(reply, error instanceof Error ? error.message : '恢复译文失败');
      }
    }
  );

  app.post(
    `${API_PREFIX}/documents/:id/translation/segments/:segmentId/retranslate`,
    async (request, reply) => {
      const { id, segmentId } = request.params as { id: string; segmentId: string };
      if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
      const body = (request.body ?? {}) as { target_language?: unknown };
      try {
        return await service.retranslateSegment(
          id,
          segmentId,
          typeof body.target_language === 'string' ? body.target_language : undefined
        );
      } catch (error) {
        return badRequest(reply, error instanceof Error ? error.message : '重译失败');
      }
    }
  );

  // 锚点详情（诊断/外部宿主按锚点定位时用）；不提供在译文上写批注/笔记/引用的接口。
  app.get(`${API_PREFIX}/documents/:id/translation/anchors/:anchorId`, async (request, reply) => {
    const { id, anchorId } = request.params as { id: string; anchorId: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const anchor = anchorOf(options.store, id, anchorId);
    if (!anchor) return notFound(reply, '原文锚点不存在');
    return {
      anchor,
      segment: options.store.getTranslationSegmentByAnchor(id, anchorId)
    };
  });

  // 让诊断/测试可以看到密钥状态（不含密钥值）。
  app.get(`${API_PREFIX}/translation/secret-status`, async () => ({
    name: TRANSLATION_API_KEY_SECRET,
    configured: options.secrets.has(TRANSLATION_API_KEY_SECRET)
  }));
}
