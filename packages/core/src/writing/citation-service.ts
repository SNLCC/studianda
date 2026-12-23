import type {
  CitationCluster,
  CitationItem,
  DocumentSummary,
  ManuscriptFile,
  ManuscriptRenderResult,
  RenderedManuscriptBibliographyEntry,
  RenderedManuscriptCluster
} from '@studianda/shared';
import { normalizePageLocator } from '@studianda/shared';
import { AVAILABLE_CITATION_LOCALES, type CslJsonItem } from '../citation/index.js';
import { renderCitationClustersWithSpecs } from '../citation/index.js';
import {
  appendMissingNumericLocators,
  bibliographyKindForDocument,
  bibliographyLanguageForDocument,
  bibliographyTitleFor,
  citationItemDocumentId,
  citationItemRenderId,
  documentToCslItem
} from '../citation/writing.js';

/**
 * 写作稿引文渲染。HTTP 的 Word 路由与写作视图只是调用方；样式解析、题录映射、
 * 期刊缩写、缺失文献处理都在这里做，避免两套规则。
 */

export interface CitationServiceInput {
  clusters: readonly CitationCluster[];
  documents: ReadonlyMap<string, DocumentSummary>;
  styleId: string;
  locale?: 'auto' | string;
  useJournalAbbreviations?: boolean;
  journalAbbreviations?: Record<string, string>;
}

export interface CitationServiceResult {
  styleId: string;
  clusters: RenderedManuscriptCluster[];
  bibliography: RenderedManuscriptBibliographyEntry[];
  missingDocumentIds: string[];
  bibliographyTitle: string;
}

function applyJournalAbbreviations(value: string, abbreviations?: Record<string, string>): string {
  if (!abbreviations) return value;
  let result = value;
  for (const [full, abbreviation] of Object.entries(abbreviations).sort(
    (left, right) => right[0].length - left[0].length
  )) {
    if (full && abbreviation && result.includes(full)) {
      result = result.split(full).join(abbreviation);
    }
  }
  return result;
}

/**
 * 纯函数：已给出题录映射，便于单测与渲染器复用。
 * 每个簇的位置固定：整簇文献都缺失时仍返回该簇（html / text 为空，用于界面显式提示）。
 */
export function renderCitationService(input: CitationServiceInput): CitationServiceResult {
  if (!input.styleId || !input.styleId.trim()) throw new Error('引用样式不能为空');
  const locale = input.locale && input.locale !== 'auto' ? input.locale : undefined;
  if (locale && !AVAILABLE_CITATION_LOCALES.includes(locale)) {
    throw new Error(`不支持的语言：${locale}`);
  }
  const abbreviations = input.useJournalAbbreviations ? input.journalAbbreviations : undefined;
  const cslItems: CslJsonItem[] = [];
  const seen = new Set<string>();
  const renderMeta = new Map<string, { documentId: string; part?: CitationItem['part'] }>();
  const missing: string[] = [];
  const specs = input.clusters.map((cluster) =>
    cluster.items.flatMap((item) => {
      const document = input.documents.get(item.documentId);
      if (!document) {
        if (!missing.includes(item.documentId)) missing.push(item.documentId);
        return [];
      }
      const renderId = citationItemRenderId(item);
      if (!seen.has(renderId)) {
        const cslItem = documentToCslItem(document, abbreviations, item.part);
        if (!cslItem) {
          if (!missing.includes(item.documentId)) missing.push(item.documentId);
          return [];
        }
        seen.add(renderId);
        renderMeta.set(renderId, {
          documentId: item.documentId,
          ...(item.part ? { part: item.part } : {})
        });
        cslItems.push(cslItem);
      }
      const rawLocatorValue = item.locator?.value?.trim();
      const locatorLabel = item.locator?.label;
      return [
        {
          id: renderId,
          ...(item.locator && rawLocatorValue
            ? {
                locator:
                  !locatorLabel || locatorLabel === 'page'
                    ? normalizePageLocator(rawLocatorValue)
                    : rawLocatorValue,
                label: locatorLabel ?? 'page'
              }
            : {}),
          ...(item.prefix ? { prefix: item.prefix } : {}),
          ...(item.suffix ? { suffix: item.suffix } : {}),
          ...(item.suppressAuthor ? { 'suppress-author': true } : {}),
          ...(item.authorOnly ? { 'author-only': true } : {})
        }
      ];
    })
  );
  // 空簇不会被 citeproc 接受，但 renderCitationClustersWithSpecs 会为它保留空文本。
  const rendered = renderCitationClustersWithSpecs(cslItems, specs, {
    styleId: input.styleId as never,
    ...(locale ? { locale } : {})
  });
  const clusters: RenderedManuscriptCluster[] = input.clusters.map((cluster, index) => {
    const out = rendered.clusters[index];
    const html = applyJournalAbbreviations(out?.html ?? '', abbreviations);
    const withLocators = appendMissingNumericLocators(
      input.styleId,
      {
        text: applyJournalAbbreviations(out?.text ?? '', abbreviations),
        html
      },
      cluster.items.map((item) => {
        const rawValue = item.locator?.value?.trim();
        if (!rawValue) return undefined;
        return !item.locator?.label || item.locator.label === 'page'
          ? normalizePageLocator(rawValue)
          : rawValue;
      }),
      locale
    );
    return {
      id: cluster.id,
      html: withLocators.html,
      text: withLocators.text,
      documentIds: [
        ...new Set(
          (out?.ids ?? []).map((id) => renderMeta.get(id)?.documentId ?? citationItemDocumentId(id))
        )
      ],
      missingDocumentIds: cluster.items
        .filter((item) => !input.documents.has(item.documentId))
        .map((item) => item.documentId)
    };
  });
  const bibliography: RenderedManuscriptBibliographyEntry[] = rendered.bibliography.map((entry) => {
    const html = applyJournalAbbreviations(entry.html, abbreviations);
    const meta = renderMeta.get(entry.itemIds[0] ?? '');
    const documentIds = [
      ...new Set(
        entry.itemIds.map((id) => renderMeta.get(id)?.documentId ?? citationItemDocumentId(id))
      )
    ];
    // v0.1.53：按条目第一个能查到的 documentId 判定文献类型与语种（供分组与界面标注）。
    const firstDocument = documentIds
      .map((documentId) => input.documents.get(documentId))
      .find((document): document is DocumentSummary => document !== undefined);
    const kind = bibliographyKindForDocument(firstDocument);
    return {
      documentIds,
      html,
      text: applyJournalAbbreviations(entry.text, abbreviations),
      ...(kind ? { kind } : {}),
      ...(meta?.part
        ? {
            citationKey: entry.itemIds[0] ?? '',
            citationPart: meta.part
          }
        : {}),
      language: bibliographyLanguageForDocument(firstDocument)
    };
  });
  return {
    styleId: input.styleId,
    clusters,
    bibliography,
    missingDocumentIds: missing,
    bibliographyTitle: bibliographyTitleFor(input.styleId, locale)
  };
}

/** 从稿件正文 / 注释 / 摘要中按文档顺序收集所有引文簇。 */
export function collectCitationClusters(manuscript: ManuscriptFile): CitationCluster[] {
  const out: CitationCluster[] = [];
  const visitInline = (nodes: unknown): void => {
    if (!Array.isArray(nodes)) return;
    for (const raw of nodes) {
      const node = raw as Record<string, unknown>;
      if (node?.type === 'citationCluster') out.push(node as unknown as CitationCluster);
    }
  };
  const visitBlocks = (blocks: unknown): void => {
    if (!Array.isArray(blocks)) return;
    for (const raw of blocks) {
      const block = raw as Record<string, unknown>;
      if (block.type === 'heading' || block.type === 'paragraph') visitInline(block.content);
      if (block.type === 'list') {
        for (const rawItem of (block.items as unknown[]) ?? []) {
          const item = rawItem as Record<string, unknown>;
          visitInline(item.content);
          for (const child of (item.children as unknown[]) ?? []) visitBlocks([child]);
        }
      }
      if (block.type === 'quote') visitBlocks(block.blocks);
      if (block.type === 'figure') visitInline((block.caption as Record<string, unknown> | undefined)?.content);
      if (block.type === 'equation') visitInline((block.caption as Record<string, unknown> | undefined)?.content);
      if (block.type === 'table') {
        visitInline((block.caption as Record<string, unknown> | undefined)?.content);
        for (const rawRow of (block.rows as unknown[]) ?? []) {
          for (const rawCell of ((rawRow as Record<string, unknown>).cells as unknown[]) ?? []) {
            visitInline((rawCell as Record<string, unknown>).content);
          }
        }
      }
    }
  };
  visitBlocks(manuscript.body);
  for (const note of Object.values(manuscript.notes ?? {})) visitBlocks(note.blocks);
  for (const abstract of manuscript.meta?.abstracts ?? []) {
    for (const paragraph of abstract.paragraphs ?? []) visitInline(paragraph);
  }
  return out;
}

/** 供渲染器使用的便捷类型。 */
export type ManuscriptCitationRender = Pick<
  ManuscriptRenderResult,
  'clusters' | 'bibliography' | 'missingDocumentIds' | 'bibliographyTitle'
>;
