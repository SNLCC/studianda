import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '@studianda/shared';
import type { Store } from '../store.js';
import { lookupCrossref } from '../crossref.js';
import { badRequest, notFound } from './http.js';

export interface MetadataEnrichRouteOptions {
  store: Store;
  /** 测试注入；默认全局 fetch。 */
  fetchImpl?: typeof fetch;
}

/**
 * 题录补全（联网，按用户显式操作触发）：
 *
 * POST /documents/:id/enrich-doi  { doi? }
 *   - 按 DOI 向 Crossref 查询单条题录（只取题录字段，不取摘要；可识别 User-Agent，不带用户邮箱），
 *     再按来源优先级 `network` 合并进文献：只补空/覆盖更低优先级来源，不覆盖 manual、zotero 值。
 *   - 返回 { ok, document, appliedFields }，界面可据此刷新编辑草稿。
 *   - 只在用户点击时调用一次，不批量抓取；Crossref 失败原样给出中文原因，不改动文献。
 */
export function registerMetadataEnrichRoutes(
  app: FastifyInstance,
  options: MetadataEnrichRouteOptions
): void {
  app.post(`${API_PREFIX}/documents/:id/enrich-doi`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { doi?: unknown };
    const existing = options.store.getDocument(id);
    if (!existing) return notFound(reply, '文档不存在');
    const doiInput = typeof body.doi === 'string' ? body.doi.trim() : existing.doi ?? '';
    if (!doiInput) return badRequest(reply, '请先填写 DOI，再按 DOI 补全题录。');
    try {
      const metadata = await lookupCrossref(doiInput, { fetchImpl: options.fetchImpl });
      const result = options.store.applyNetworkMetadata(id, metadata);
      return { ok: true, document: result.document, appliedFields: result.appliedFields };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '按 DOI 补全题录失败');
    }
  });
}
