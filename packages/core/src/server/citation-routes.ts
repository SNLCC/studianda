import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  type CitationClusterRenderRequest,
  type CitationPart,
  type CitationRenderRequest
} from '@studianda/shared';
import type { Store } from '../store.js';
import { AVAILABLE_CITATION_LOCALES } from '../citation/index.js';
import { listCitationStyles } from './citation-style-store.js';
import {
  normalizeCitationPart,
  parseSavedPartCitationKey,
  renderCitationClusterItems,
  renderCitationItems
} from '../citation/writing.js';
import { validateCitationPart } from '../writing/manuscript-validate.js';
import { badRequest } from './http.js';

/**
 * 引用渲染路由：供 Word 加载项等本机客户端使用（仍需 token）。
 *
 * - GET  /citations/styles：用户导入/自定义样式清单（不含 CSL XML）；
 * - POST /citations/render：按给定文献顺序渲染「正文引文 + 参考文献表」；
 * - POST /citations/render-clusters：按「引文簇」渲染（Word 一次插入多篇 / 一个脚注多篇）。
 */
/** 解析用户在设置里维护的「期刊全名 → 缩写」映射；坏数据当空映射。 */
export function parseJournalAbbreviations(json: string | undefined): Record<string, string> {
  if (!json) return {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && key.trim() && value.trim()) {
        result[key.trim()] = value.trim();
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function registerCitationRoutes(
  app: FastifyInstance,
  options: { store: Store }
): void {
  app.get(`${API_PREFIX}/citations/styles`, async () =>
    listCitationStyles(options.store.dataDir).map((style) => ({
      id: style.id,
      title: style.title,
      citationFormat: style.citationFormat,
      noteStyle: style.noteStyle,
      defaultLocale: style.defaultLocale,
      locales: AVAILABLE_CITATION_LOCALES
    }))
  );

  app.post(`${API_PREFIX}/citations/render`, async (request, reply) => {
    const body = (request.body ?? {}) as Partial<CitationRenderRequest>;
    const styleId = typeof body.styleId === 'string' ? body.styleId.trim() : '';
    if (!styleId) return badRequest(reply, 'styleId 不能为空');
    const rawLocale = typeof body.locale === 'string' ? body.locale.trim() : '';
    if (rawLocale && rawLocale !== 'auto' && !AVAILABLE_CITATION_LOCALES.includes(rawLocale)) {
      return badRequest(reply, `不支持的语言：${rawLocale}`);
    }
    if (!Array.isArray(body.documentIds) || body.documentIds.length === 0) {
      return badRequest(reply, 'documentIds 必须是非空数组');
    }
    const documentIds = body.documentIds.filter(
      (id): id is string => typeof id === 'string' && id.length > 0
    );
    if (documentIds.length !== body.documentIds.length) {
      return badRequest(reply, 'documentIds 里只能包含非空字符串');
    }
    if (documentIds.length > 500) {
      return badRequest(reply, '一次最多渲染 500 条引用');
    }

    const orderedIds = [...new Set(documentIds)];
    const documents = new Map<string, NonNullable<ReturnType<Store['getDocument']>>>();
    for (const documentId of orderedIds) {
      const document = options.store.getDocument(documentId);
      if (document) documents.set(documentId, document);
    }

    try {
      // 期刊缩写现在由调用方逐次选择（Word 插入引用面板的开关）；不传/关闭时用期刊全名。
      const useJournalAbbreviations = body.useJournalAbbreviations === true;
      return renderCitationItems(
        orderedIds,
        styleId,
        documents,
        rawLocale === 'auto' ? undefined : rawLocale || undefined,
        useJournalAbbreviations
          ? parseJournalAbbreviations(
              options.store.getSettings()['citation.journal_abbreviations']
            )
          : undefined
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '引用渲染失败');
    }
  });

  app.post(`${API_PREFIX}/citations/render-clusters`, async (request, reply) => {
    const body = (request.body ?? {}) as Partial<CitationClusterRenderRequest>;
    const styleId = typeof body.styleId === 'string' ? body.styleId.trim() : '';
    if (!styleId) return badRequest(reply, 'styleId 不能为空');
    const rawLocale = typeof body.locale === 'string' ? body.locale.trim() : '';
    if (rawLocale && rawLocale !== 'auto' && !AVAILABLE_CITATION_LOCALES.includes(rawLocale)) {
      return badRequest(reply, `不支持的语言：${rawLocale}`);
    }
    if (!Array.isArray(body.clusters) || body.clusters.length === 0) {
      return badRequest(reply, 'clusters 必须是非空数组');
    }
    /** 统一成带可选 locator / 析出覆盖的条目；旧的纯 documentId 字符串仍然完全兼容。 */
    const clusters: Array<
      Array<{ id: string; locator?: { label: string; value: string }; part?: CitationPart }>
    > = [];
    /** 基础文献 id → 请求里出现过的原始 id（含 Word 持久化引用键），用于把缺失结果映射回调用方。 */
    const requestedIdsByBase = new Map<string, Set<string>>();
    let itemCount = 0;
    for (const rawCluster of body.clusters) {
      if (!Array.isArray(rawCluster) || rawCluster.length === 0) {
        return badRequest(reply, '每个 cluster 必须是非空数组');
      }
      const cluster: Array<{
        id: string;
        locator?: { label: string; value: string };
        part?: CitationPart;
      }> = [];
      for (const rawItem of rawCluster) {
        let rawId = '';
        let locator: { label: string; value: string } | undefined;
        let explicitPart: unknown;
        if (typeof rawItem === 'string') {
          rawId = rawItem.trim();
          if (!rawId) return badRequest(reply, 'cluster 里只能包含非空文献 id');
        } else if (rawItem && typeof rawItem === 'object' && !Array.isArray(rawItem)) {
          const entry = rawItem as { id?: unknown; locator?: unknown; part?: unknown };
          if (typeof entry.id !== 'string' || !entry.id.trim()) {
            return badRequest(reply, 'cluster 里的条目必须带非空 id');
          }
          rawId = entry.id.trim();
          explicitPart = entry.part;
          if (entry.locator !== undefined && entry.locator !== null) {
            if (typeof entry.locator !== 'object' || Array.isArray(entry.locator)) {
              return badRequest(reply, '引文条目的 locator 必须是 { label, value } 对象');
            }
            const rawLocator = entry.locator as { label?: unknown; value?: unknown };
            if (
              typeof rawLocator.label !== 'string' ||
              !rawLocator.label.trim() ||
              typeof rawLocator.value !== 'string' ||
              !rawLocator.value.trim()
            ) {
              return badRequest(reply, '引文条目的 locator 需要非空的 label 与 value');
            }
            const label = rawLocator.label.trim();
            const value = rawLocator.value.trim();
            if (label.length > 40 || value.length > 200) {
              return badRequest(reply, '引文条目的 locator 过长');
            }
            locator = { label, value };
          }
        } else {
          return badRequest(reply, 'cluster 里只能包含非空字符串或 { id, locator?, part? }');
        }
        // Word 旧 VBA 会把 «基础 id#saved-part-<常用析出 id>» 原样回传；解析并还原析出覆盖。
        const savedKey = parseSavedPartCitationKey(rawId);
        const documentId = savedKey?.documentId ?? rawId;
        let part: CitationPart | undefined;
        if (explicitPart !== undefined) {
          try {
            validateCitationPart(explicitPart, 'cluster[].part');
            part = normalizeCitationPart(explicitPart as CitationPart);
          } catch (error) {
            return badRequest(reply, error instanceof Error ? error.message : '析出题录格式无效');
          }
        } else if (savedKey) {
          // Word 文档里可能仍引用已从「常用析出」移除的旧条目：继续可解析，不悄悄退回整本书。
          const saved = options.store.getCitationPart(savedKey.documentId, savedKey.partId, true);
          if (saved) part = saved.part;
        }
        const requested = requestedIdsByBase.get(documentId) ?? new Set<string>();
        requested.add(rawId);
        requestedIdsByBase.set(documentId, requested);
        cluster.push({
          id: documentId,
          ...(locator ? { locator } : {}),
          ...(part ? { part } : {})
        });
        itemCount += 1;
      }
      clusters.push(cluster);
    }
    if (itemCount > 500) return badRequest(reply, '一次最多渲染 500 条引用');

    const documents = new Map<string, NonNullable<ReturnType<Store['getDocument']>>>();
    for (const cluster of clusters) {
      for (const item of cluster) {
        const documentId = item.id;
        if (documents.has(documentId)) continue;
        const document = options.store.getDocument(documentId);
        if (document) documents.set(documentId, document);
      }
    }

    try {
      const useJournalAbbreviations = body.useJournalAbbreviations === true;
      const rendered = renderCitationClusterItems(
        clusters,
        styleId,
        documents,
        rawLocale === 'auto' ? undefined : rawLocale || undefined,
        useJournalAbbreviations
          ? parseJournalAbbreviations(
              options.store.getSettings()['citation.journal_abbreviations']
            )
          : undefined
      );
      // 缺失文献：按调用方原始 id 返回（Word 锚点可能存的是含析出条目的引用键）。
      const missingDocumentIds = [
        ...new Set(
          rendered.missingDocumentIds.flatMap((baseId) => [
            ...(requestedIdsByBase.get(baseId) ?? [baseId])
          ])
        )
      ];
      return { ...rendered, missingDocumentIds };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '引用渲染失败');
    }
  });
}
