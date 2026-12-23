import type {
  DocumentSummary,
  InlineNode,
  ManuscriptFile,
  ManuscriptRenderResult,
  ManuscriptRenderWarning
} from '@studianda/shared';
import { collectCitationClusters, renderCitationService } from './citation-service.js';

function inlinePlainText(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return node.text;
        case 'link':
          return node.text;
        case 'citationCluster':
          return '[引文]';
        case 'crossRef':
          return '[交叉引用]';
        case 'noteRef':
          return '';
        case 'inlineMath':
          return node.latex ?? '[公式]';
        default:
          return '';
      }
    })
    .join('');
}

export interface RenderManuscriptOptions {
  documents: ReadonlyMap<string, DocumentSummary>;
  journalAbbreviations?: Record<string, string>;
}

/**
 * 语义稿件 → 大纲 + 每个引文簇的渲染 + 参考文献表 + 警告。
 * 渲染不修改稿件；编号 / 题录文字永远不写回事实源。
 */
export function renderManuscript(
  manuscript: ManuscriptFile,
  options: RenderManuscriptOptions
): ManuscriptRenderResult {
  const warnings: ManuscriptRenderWarning[] = [];
  const outline = manuscript.body.flatMap((block) =>
    block.type === 'heading'
      ? [{ blockId: block.id, level: block.level, text: inlinePlainText(block.content).trim() }]
      : []
  );
  const clusters = collectCitationClusters(manuscript);
  const citation = manuscript.settings.citation;
  const locale = citation.locale && citation.locale !== 'auto' ? citation.locale : undefined;
  const rendered = renderCitationService({
    clusters,
    documents: options.documents,
    styleId: citation.styleId,
    ...(locale ? { locale } : {}),
    useJournalAbbreviations: citation.useJournalAbbreviations,
    journalAbbreviations: options.journalAbbreviations
  });
  for (const missing of rendered.missingDocumentIds) {
    warnings.push({
      code: 'citation.document-missing',
      message: `引文指向的文献在文献库中不存在：${missing}`
    });
  }
  // 注释体样式的引文应进入脚注；第一版先把文本渲染出来并明确标警告，不假装已支持。
  for (const note of Object.values(manuscript.notes)) {
    if (note.blocks.some((block) => JSON.stringify(block).includes('"citationCluster"'))) {
      warnings.push({
        code: 'citation.in-note-not-exported',
        message: '脚注 / 尾注里的引文当前只用于预览，第一版导出不会写入这些注释。'
      });
      break;
    }
  }
  return {
    outline,
    clusters: rendered.clusters,
    bibliography: rendered.bibliography,
    missingDocumentIds: rendered.missingDocumentIds,
    bibliographyTitle: rendered.bibliographyTitle,
    warnings
  };
}
