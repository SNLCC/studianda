/**
 * 引文题录完整性判定（写作稿与 Word 加载项共用）。
 *
 * 用户口径：插入引文前，题录至少要能支撑参考文献表的一条完整条目——
 * 主要责任者、题名、年份、出版者/刊名；期刊论文还要页码；译本还要译者。
 * 不全时不要静默插入半条题录，而是先让用户补全；著作另行填写本次引用页码。
 */
import type { DocumentSummary } from '../index.js';
import type { DocumentCreator } from './creators.js';
import { parseAuthorTextToCreators } from './creators.js';

/** 可能缺失、需要用户补全的字段。题名由文件名兜底，不在此列。 */
export type CitationMissingField = 'author' | 'translator' | 'year' | 'publication' | 'pageRange';

export const CITATION_MISSING_LABELS: Record<CitationMissingField, string> = {
  author: '作者',
  translator: '译者',
  year: '年份',
  publication: '刊名 / 出版社',
  pageRange: '页码'
};

export interface CitationReadiness {
  /** 全部必填字段齐备，可以直接插入。 */
  ready: boolean;
  missing: CitationMissingField[];
  /** 是否为期刊/会议论文（需要文献页码）。 */
  journal: boolean;
  /** 是否判定为译本（需要译者）。 */
  translation: boolean;
}

/** 明确属于「连续出版物/论文」的 Zotero itemType。 */
const JOURNAL_DOC_TYPES = new Set([
  'article-journal',
  'article-magazine',
  'article-newspaper',
  'paper-conference',
  'periodical',
  'review',
  'review-book'
]);

/** 明确属于「非论文」的类型：不要求文献页码。 */
const BOOK_DOC_TYPES = new Set([
  'book',
  'chapter',
  'thesis',
  'report',
  'manuscript',
  'standard',
  'encyclopediaArticle',
  'dictionaryEntry',
  'interview',
  'speech'
]);

/** 刊名常见的词根：用于 docType 缺失时判断「这是期刊而不是出版社」。 */
const SERIAL_HINTS = /学报|学刊|期刊|杂志|评论|集刊|年刊|季刊|月刊|周刊|丛刊|journal|review|studies|bulletin|transactions|quarterly/i;

/** 出版社常见的词根：命中时更可能是著作。 */
const PUBLISHER_HINTS = /出版社|书局|书店|印书馆|出版公司|press|publisher|verlag/i;

/**
 * 题录完整性判定。
 *
 * 只读取题录本身，不查库、不写库；写作稿与 Word 加载项在插入前调用同一份规则，
 * 保证两边不会一边拦截一边放行。
 */
export function assessCitationReadiness(
  document: Pick<
    DocumentSummary,
    'name' | 'author' | 'creators' | 'year' | 'publication' | 'pageRange' | 'docType'
  >
): CitationReadiness {
  const creators: DocumentCreator[] =
    document.creators && document.creators.length > 0
      ? document.creators
      : parseAuthorTextToCreators(document.author ?? '');
  const name = (document.name ?? '').replace(/\.pdf$/i, '').trim();
  const authorText = (document.author ?? '').trim();
  const publication = (document.publication ?? '').trim();
  const year = (document.year ?? '').trim();
  const pageRange = (document.pageRange ?? '').trim();
  const docType = (document.docType ?? '').trim();

  const hasLead = creators.some((creator) => creator.role === 'author' || creator.role === 'editor');
  const hasTranslator = creators.some((creator) => creator.role === 'translator');
  // 有译者角色，或题名/作者文本里出现「译」时按译本处理（旧数据没有角色信息）。
  const translation = hasTranslator || /译/.test(`${name} ${authorText}`);

  const journal = JOURNAL_DOC_TYPES.has(docType)
    ? true
    : BOOK_DOC_TYPES.has(docType)
      ? false
      : SERIAL_HINTS.test(publication)
        ? true
        : PUBLISHER_HINTS.test(publication)
          ? false
          : // 没有类型、看不出社名时：有文献页码就按论文，否则按著作（著作另填引用页码）。
            pageRange !== '';

  const missing: CitationMissingField[] = [];
  if (!hasLead) missing.push('author');
  if (translation && !hasTranslator) missing.push('translator');
  if (!year) missing.push('year');
  if (!publication) missing.push('publication');
  if (journal && !pageRange) missing.push('pageRange');

  return { ready: missing.length === 0, missing, journal, translation };
}

/** 缺失字段的中文说明（如「年份、页码」），用于提示与按钮 disabled 文案。 */
export function citationMissingText(missing: readonly CitationMissingField[]): string {
  return missing.map((field) => CITATION_MISSING_LABELS[field]).join('、');
}
