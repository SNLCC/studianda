/**
 * 写作稿引用渲染：正文引用标记 + 文献库题录 → 逐条引文 + 参考文献表。
 *
 * 标记语法：`[[doc:<documentId>]]`（编辑器插入）或 `[[cite:<documentId>]]` 别名。
 * 题录映射是启发式（M1）：documents 没有独立的 CSL 类型字段，
 * 这里按「有 publication + page_range → 期刊论文，否则 → 图书」兜底；
 * 后续接入 doc_type 时再细化。
 */
import { createHash } from 'node:crypto';
import type {
  CitationClusterRenderItem,
  CitationClusterRenderResult,
  CitationItem,
  CitationPart,
  DocumentSummary,
  WritingRenderBibliographyEntry,
  WritingRenderCitation,
  WritingRenderResult
} from '@studianda/shared';
import type { DocumentCreator } from '@studianda/shared';
import {
  creatorRoleToCslVariable,
  normalizePageLocator,
  parseAuthorTextToCreators
} from '@studianda/shared';
import {
  formatPageLocatorForStyle,
  isKnownCitationStyle,
  listKnownCitationStyles,
  renderCitations,
  renderCitationClustersWithSpecs,
  type CitationStyleId,
  type CslJsonItem,
  type CslName
} from './index.js';

/**
 * 正文引用标记：`[[doc:<documentId>]]`（编辑器「内部引用」插入的格式）或
 * `[[cite:<documentId>]]`（等价别名）。正文可多次出现同一篇，编号按首次出现顺序。
 */
export const CITATION_MARKER_PATTERN = /\[\[(?:cite|doc):([A-Za-z0-9][A-Za-z0-9_-]*)\]\]/g;

/**
 * 数字制样式（如 GB/T 7714 顺序编码制）的 CSL 常常不渲染 locator。
 * 用户要求「引文设定页码后显示在 [1] 后面」，因此这里在样式没有渲染出页码时补上：
 * 例如 `[1]` + `45-46` → `[1]45-46`；author-date / 注释体样式通常已渲染 locator，不处理。
 */
export function appendMissingNumericLocators(
  styleId: string,
  item: { text: string; html: string },
  locators: ReadonlyArray<string | undefined>,
  locale?: string
): { text: string; html: string } {
  const style = listKnownCitationStyles().find((candidate) => candidate.id === styleId);
  if (style?.citationFormat !== 'numeric') return item;
  const values = locators
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  if (values.length === 0) return item;
  const formatted = values.map((value) => formatPageLocatorForStyle(styleId, value, locale));
  // 兼容既有行为：样式已经自己渲染出页码（例如英文 APA 可能输出 en dash）时不重复追加；
  // 因此既检查规范化原文也检查按样式格式化后的文本。
  const missing = formatted.filter(
    (value, index) => !item.text.includes(value) && !item.text.includes(values[index] ?? value)
  );
  if (missing.length === 0) return item;
  const suffix = missing.join(', ');
  const escaped = suffix
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  /*
   * 页码应紧跟在数字编号后面，而不是整簇末尾：
   * `参见[1]。` → `参见[1]45。`；没有方括号的样式才退化为追加到末尾。
   */
  const insertAfterBracket = (value: string, insert: string): string => {
    const bracket = value.lastIndexOf(']');
    if (bracket < 0) return value + insert;
    return value.slice(0, bracket + 1) + insert + value.slice(bracket + 1);
  };
  return {
    text: insertAfterBracket(item.text, suffix),
    html: insertAfterBracket(item.html, escaped)
  };
}

/** 提取正文中首次出现的文献 id（保持引用顺序，去重）。 */
export function extractCitedDocumentIds(body: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of body.matchAll(CITATION_MARKER_PATTERN)) {
    const id = match[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** CSL 类型映射：显式 docType 优先；未知类型才落回旧启发式。 */
const DOC_TYPE_TO_CSL: Record<string, string> = {
  journalArticle: 'article-journal',
  magazineArticle: 'article-magazine',
  newspaperArticle: 'article-newspaper',
  conferencePaper: 'paper-conference',
  book: 'book',
  bookSection: 'chapter',
  encyclopediaArticle: 'entry-encyclopedia',
  dictionaryEntry: 'entry-dictionary',
  thesis: 'thesis',
  report: 'report',
  preprint: 'manuscript',
  manuscript: 'manuscript',
  webpage: 'webpage',
  blogPost: 'post-weblog',
  forumPost: 'post',
  dataset: 'dataset',
  patent: 'patent',
  standard: 'standard',
  computerProgram: 'software',
  artwork: 'graphic',
  film: 'motion_picture',
  audioRecording: 'song',
  videoRecording: 'motion_picture',
  presentation: 'speech',
  letter: 'personal_communication',
  interview: 'interview',
  map: 'map',
  musicalScore: 'musical_score'
};

function isJournalLikeCslType(type: string): boolean {
  return (
    type === 'article-journal' ||
    type === 'article-magazine' ||
    type === 'article-newspaper' ||
    type === 'paper-conference'
  );
}

function trimText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizePartCreators(
  creators: readonly DocumentCreator[] | undefined
): DocumentCreator[] | undefined {
  if (creators === undefined) return undefined;
  return creators
    .map((creator) => {
      const literal = trimText(creator.literal);
      const family = trimText(creator.family);
      const given = trimText(creator.given);
      return {
        ...(literal ? { literal } : { family, ...(given ? { given } : {}) }),
        role: creator.role
      } as DocumentCreator;
    })
    .filter((creator) => Boolean(creator.literal || creator.family || creator.given));
}

/** 规范化析出覆盖字段：去空白、丢空可选字段；未提供的字段用 undefined 表示继承文献库。 */
export function normalizeCitationPart(part: CitationPart): CitationPart {
  const clean: CitationPart = {
    kind: part.kind,
    title: trimText(part.title)
  };
  for (const field of ['authors', 'containerAuthors', 'editors', 'translators'] as const) {
    const list = normalizePartCreators(part[field]);
    if (list !== undefined) clean[field] = list;
  }
  for (const field of [
    'pageRange',
    'containerTitle',
    'publisher',
    'publisherPlace',
    'year',
    'edition',
    'volume',
    'doi'
  ] as const) {
    const value = trimText(part[field]);
    if (value) clean[field] = value;
  }
  return clean;
}

/** 稳定键：同一篇文献的同一析出部分复用同一个参考文献条目；整本与析出、不同章节各自独立。 */
export function citationPartKey(part: CitationPart): string {
  // kind 只用于界面提示与默认题名，不影响 CSL chapter 渲染；同一析出部分改 kind 仍复用同一条目。
  const { kind: _kind, ...renderFields } = normalizeCitationPart(part);
  void _kind;
  const canonical = JSON.stringify(renderFields);
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/** 单条引文的 CSL 渲染 id：整本 = documentId；析出 = documentId#part-<key>。 */
export function citationItemRenderId(item: { documentId: string; part?: CitationPart }): string {
  return item.part
    ? `${item.documentId}#part-${citationPartKey(item.part)}`
    : item.documentId;
}

/** 从 CSL 渲染 id 还原文献库 documentId（用于回跳/缺失判定/列表展示）。 */
export function citationItemDocumentId(renderId: string): string {
  const marker = renderId.indexOf('#part-');
  return marker >= 0 ? renderId.slice(0, marker) : renderId;
}

/**
 * Word 加载项持久化引用键：把常用析出条目 id 编进 documentId，旧版 VBA 无需修改即可把
 * 整个键写入引文控件 Tag 并在 /citations/render-clusters 回传；Core 解析后还原析出覆盖。
 */
export function savedPartCitationKey(documentId: string, partId: string): string {
  return `${documentId}#saved-part-${partId}`;
}

export function parseSavedPartCitationKey(
  citationKey: string
): { documentId: string; partId: string } | null {
  const marker = '#saved-part-';
  const index = citationKey.lastIndexOf(marker);
  if (index <= 0) return null;
  const documentId = citationKey.slice(0, index);
  const partId = citationKey.slice(index + marker.length);
  if (!documentId || !partId) return null;
  return { documentId, partId };
}

/** 文献库题录 → CSL-JSON（只映射渲染需要的字段）。 */
export function documentToCslItem(
  document: DocumentSummary,
  journalAbbreviations?: Record<string, string>,
  part?: CitationPart
): CslJsonItem | null {
  const documentId = document.id;
  const title = document.name.replace(/\.pdf$/i, '').trim() || document.name;
  // 责任者以 creators 为准（作者/编辑/译者/贡献者）；旧数据回落到 author 文本。
  const creators: DocumentCreator[] =
    document.creators && document.creators.length > 0
      ? document.creators
      : parseAuthorTextToCreators(document.author);
  const yearMatch = /(?:^|\D)(\d{4})(?:\D|$)/.exec(document.year ?? '');
  const year = yearMatch?.[1];
  const publication = (document.publication ?? '').trim();
  const pageRange = (document.pageRange ?? '').trim();
  const docType = (document.docType ?? '').trim();
  const explicitType = docType ? DOC_TYPE_TO_CSL[docType] : undefined;
  // 作为整本书的容器来生成析出文献时，忽略「同一记录是否被猜成期刊」的启发式。
  const type = explicitType ?? (publication && pageRange ? 'article-journal' : 'book');
  const bookContainer = Boolean(part) || !isJournalLikeCslType(type);

  const item: CslJsonItem = {
    id: documentId,
    type,
    title
  };
  // 题录语言是可选字段：设了就让「自动术语语言」优先用它，没设则按题录文字判断。
  if (document.language === 'zh-CN' || document.language === 'en-US') {
    item.language = document.language;
  }
  for (const creator of creators) {
    // 角色映射到 CSL 姓名变量：author / editor / translator / contributor / reviewed-author。
    const variable = creatorRoleToCslVariable(creator.role) as string;
    const list = (item[variable] as CslName[] | undefined) ?? [];
    item[variable] = [...list, toCslName(creator)];
  }
  if (year) item.issued = { 'date-parts': [[Number(year)]] };
  if (publication) {
    if (!bookContainer) {
      item['container-title'] = publication;
      if (type === 'article-journal') {
        const abbreviation = journalAbbreviations?.[publication];
        if (abbreviation) item.journalAbbreviation = abbreviation;
      }
    } else {
      item.publisher = publication;
    }
  }
  // 图书类参考文献的出版地（GB/T 7714 等样式按「出版地: 出版社」渲染）；期刊论文不用。
  if (bookContainer) {
    const publisherPlace = (document.publisherPlace ?? '').trim();
    if (publisherPlace) item['publisher-place'] = publisherPlace;
  }
  if (document.volume) item.volume = document.volume;
  if (document.issue) item.issue = document.issue;
  if (pageRange && (type === 'article-journal' || type === 'chapter' || !bookContainer)) {
    item.page = pageRange;
  }
  if (document.doi) item.DOI = document.doi;

  if (!part) return item;

  // ---- 析出文献（序言 / 章节 / 文集析出等）：按 CSL chapter 映射 ----
  const normalized = normalizeCitationPart(part);
  const baseAuthors = Array.isArray(item.author) ? (item.author as CslName[]) : [];
  const baseEditors = Array.isArray(item.editor) ? (item.editor as CslName[]) : [];
  const baseTranslators = Array.isArray(item.translator) ? (item.translator as CslName[]) : [];
  const analyticAuthors =
    normalized.authors !== undefined ? normalized.authors.map(toCslName) : baseAuthors;
  // 书的作者/编者/译者默认从文献库按角色继承；析出作者独立，不覆盖书的主要责任者。
  const containerAuthors =
    normalized.containerAuthors !== undefined
      ? normalized.containerAuthors.map(toCslName)
      : baseAuthors;
  const editors =
    normalized.editors !== undefined ? normalized.editors.map(toCslName) : baseEditors;
  const translators =
    normalized.translators !== undefined
      ? normalized.translators.map(toCslName)
      : baseTranslators;
  const chapter: CslJsonItem = {
    id: citationItemRenderId({ documentId, part: normalized }),
    type: 'chapter',
    title: normalized.title,
    'container-title': normalized.containerTitle?.trim() || title
  };
  if (analyticAuthors.length > 0) chapter.author = analyticAuthors;
  if (containerAuthors.length > 0) chapter['container-author'] = containerAuthors;
  if (editors.length > 0) chapter.editor = editors;
  if (translators.length > 0) chapter.translator = translators;
  if (item.language) chapter.language = item.language;
  const partYear = normalized.year ? /(\d{4})/.exec(normalized.year)?.[1] : undefined;
  if (partYear) chapter.issued = { 'date-parts': [[Number(partYear)]] };
  else if (item.issued) chapter.issued = item.issued;
  const publisher =
    normalized.publisher?.trim() || (typeof item.publisher === 'string' ? item.publisher : '');
  if (publisher) chapter.publisher = publisher;
  const publisherPlace =
    normalized.publisherPlace?.trim() ||
    (typeof item['publisher-place'] === 'string' ? item['publisher-place'] : '');
  if (publisherPlace) chapter['publisher-place'] = publisherPlace;
  if (normalized.edition) chapter.edition = normalized.edition;
  const volume =
    normalized.volume?.trim() || (typeof item.volume === 'string' ? item.volume : '');
  if (volume) chapter.volume = volume;
  // 析出页范围只取 part.pageRange；文献库里的 pageRange 属于整本书，不能带进来。
  if (normalized.pageRange) chapter.page = normalized.pageRange;
  if (normalized.doi) chapter.DOI = normalized.doi;
  return chapter;
}

/** 本地责任者 → CSL 姓名：机构名用 literal，其余用 family/given。 */
function toCslName(creator: DocumentCreator): CslName {
  const literal = (creator.literal ?? '').trim();
  if (literal) return { literal };
  return {
    family: creator.family,
    ...(creator.given ? { given: creator.given } : {})
  };
}

function isBuiltinStyle(styleId: string): styleId is CitationStyleId {
  return isKnownCitationStyle(styleId);
}

/**
 * 参考文献条目的文献类型（v0.1.53）：优先取 `DocumentSummary.docType`
 * （Zotero itemType 原文，如 book / journalArticle），缺省回退到 `docCategory`
 * （book / paper / other / unknown）；两者都没有时返回 undefined，调用方按「其它」处理。
 *
 * 只供分组 / 界面标注使用，不参与 CSL 渲染，也不改写条目文字。
 */
export function bibliographyKindForDocument(document: DocumentSummary | undefined): string | undefined {
  if (!document) return undefined;
  const docType = (document.docType ?? '').trim();
  if (docType) return docType;
  const docCategory = (document.docCategory ?? '').trim();
  return docCategory || undefined;
}

/** 参考文献条目的语种归类（v0.1.53）：zh-CN → zh、en-US → en、其它 / 未设置 → other。 */
export function bibliographyLanguageForDocument(
  document: DocumentSummary | undefined
): 'zh' | 'en' | 'other' {
  if (!document) return 'other';
  if (document.language === 'zh-CN') return 'zh';
  if (document.language === 'en-US') return 'en';
  return 'other';
}

/**
 * 按给定的文献顺序渲染引用（供写作稿与 Word 加载项共用）。
 *
 * @param documentIds 引用顺序（按正文首次出现；重复 id 只渲染一次）
 * @param styleId 内置引用样式 id
 * @param documents documentId → 题录（找不到的进 missingDocumentIds）
 * @param locale 语言覆盖（`zh-CN` / `en-US`）；不传 = 样式默认
 */
export function renderCitationItems(
  documentIds: readonly string[],
  styleId: string,
  documents: ReadonlyMap<string, DocumentSummary>,
  locale?: string,
  journalAbbreviations?: Record<string, string>
): WritingRenderResult {
  if (!isBuiltinStyle(styleId)) {
    throw new Error(`未知的引用样式：${styleId}`);
  }
  const citedIds = [...new Set(documentIds)];
  const missingDocumentIds: string[] = [];
  const usableIds: string[] = [];
  const items: CslJsonItem[] = [];

  for (const documentId of citedIds) {
    const document = documents.get(documentId);
    if (!document) {
      missingDocumentIds.push(documentId);
      continue;
    }
    const item = documentToCslItem(document, journalAbbreviations);
    if (!item) {
      missingDocumentIds.push(documentId);
      continue;
    }
    usableIds.push(documentId);
    items.push(item);
  }

  const rendered = renderCitations(items, locale ? { styleId, locale } : { styleId });
  const applyJournalAbbreviations = (value: string): string => {
    if (!journalAbbreviations) return value;
    let result = value;
    for (const [full, abbreviation] of Object.entries(journalAbbreviations).sort(
      (left, right) => right[0].length - left[0].length
    )) {
      if (full && abbreviation && result.includes(full)) {
        result = result.split(full).join(abbreviation);
      }
    }
    return result;
  };
  const citations: WritingRenderCitation[] = usableIds.map((documentId, index) => ({
    documentId,
    citationHtml: applyJournalAbbreviations(rendered.citations[index] ?? ''),
    citationText: applyJournalAbbreviations(rendered.citationsText[index] ?? '')
  }));

  const bibliography: WritingRenderBibliographyEntry[] = [];
  for (const entry of rendered.bibliography) {
    const documentId = entry.itemIds[0];
    if (!documentId) continue;
    bibliography.push({
      documentId,
      html: applyJournalAbbreviations(entry.html),
      text: applyJournalAbbreviations(entry.text)
    });
  }

  return {
    styleId,
    citations,
    bibliography,
    missingDocumentIds,
    bibliographyTitle: bibliographyTitleFor(styleId, locale)
  };
}

/** 参考文献表标题：中文「参考文献」、英文注释体「Bibliography」、其他英文样式「References」。 */
export function bibliographyTitleFor(styleId: string, locale?: string): string {
  const styleMeta = listKnownCitationStyles().find((entry) => entry.id === styleId);
  const titleLocale = locale ?? styleMeta?.defaultLocale ?? 'en-US';
  if (titleLocale.startsWith('zh')) return '参考文献';
  return styleMeta?.noteStyle ? 'Bibliography' : 'References';
}

/**
 * 按引文簇渲染（Word 加载项）：每个簇 = 文档里一个引文位置的若干文献；
 * 找不到的文献进 missingDocumentIds，并把它从所属簇里剔除后再渲染。
 */
export function renderCitationClusterItems(
  clusters: readonly (readonly CitationClusterRenderItem[])[],
  styleId: string,
  documents: ReadonlyMap<string, DocumentSummary>,
  locale?: string,
  journalAbbreviations?: Record<string, string>
): CitationClusterRenderResult {
  if (!isBuiltinStyle(styleId)) {
    throw new Error(`未知的引用样式：${styleId}`);
  }
  const missingDocumentIds: string[] = [];
  const usableRenderIds = new Set<string>();
  const renderMeta = new Map<string, { documentId: string; part?: CitationPart }>();
  const items: CslJsonItem[] = [];
  // 旧的纯字符串簇与新的 `{ id, locator? }` 条目统一成同一种形状。
  const normalized = clusters.map((cluster) =>
    cluster.map((item) =>
      typeof item === 'string'
        ? { id: item, locator: undefined, part: undefined }
        : { id: item.id, locator: item.locator, part: item.part }
    )
  );
  for (const cluster of normalized) {
    for (const entry of cluster) {
      const documentId = entry.id;
      const renderId = citationItemRenderId({ documentId, ...(entry.part ? { part: entry.part } : {}) });
      if (usableRenderIds.has(renderId)) continue;
      if (missingDocumentIds.includes(documentId)) continue;
      const document = documents.get(documentId);
      const item = document
        ? documentToCslItem(document, journalAbbreviations, entry.part)
        : null;
      if (!item) {
        missingDocumentIds.push(documentId);
        continue;
      }
      usableRenderIds.add(renderId);
      renderMeta.set(renderId, {
        documentId,
        ...(entry.part ? { part: normalizeCitationPart(entry.part) } : {})
      });
      items.push(item);
    }
  }
  // 逐条带上 CSL locator（如 page=45-46）；没有 locator 的条目与旧行为一致。
  const validClusters = normalized.map((cluster) =>
    cluster.flatMap((entry) => {
      if (!documents.has(entry.id)) return [];
      const renderId = citationItemRenderId({ documentId: entry.id, ...(entry.part ? { part: entry.part } : {}) });
      if (!usableRenderIds.has(renderId)) return [];
      const label = entry.locator?.label?.trim();
      const rawValue = entry.locator?.value?.trim();
      const value =
        rawValue && (!label || label === 'page') ? normalizePageLocator(rawValue) : rawValue;
      return [
        {
          id: renderId,
          ...(value ? { locator: value, label: label || 'page' } : {})
        }
      ];
    })
  );
  const rendered = renderCitationClustersWithSpecs(
    items,
    validClusters,
    locale ? { styleId, locale } : { styleId }
  );
  const applyJournalAbbreviations = (value: string): string => {
    if (!journalAbbreviations) return value;
    let result = value;
    for (const [full, abbreviation] of Object.entries(journalAbbreviations).sort(
      (left, right) => right[0].length - left[0].length
    )) {
      if (full && abbreviation && result.includes(full)) {
        result = result.split(full).join(abbreviation);
      }
    }
    return result;
  };
  return {
    styleId,
    clusters: rendered.clusters.map((cluster, index) => {
      const withLocators = appendMissingNumericLocators(
        styleId,
        {
          text: applyJournalAbbreviations(cluster.text),
          html: applyJournalAbbreviations(cluster.html)
        },
        (normalized[index] ?? []).map((entry) => {
          const rawValue = entry.locator?.value?.trim();
          const label = entry.locator?.label?.trim();
          return rawValue && (!label || label === 'page') ? normalizePageLocator(rawValue) : rawValue;
        }),
        locale
      );
      return {
        ids: [...new Set(cluster.ids.map(citationItemDocumentId))],
        citationHtml: withLocators.html,
        citationText: withLocators.text
      };
    }),
    bibliography: rendered.bibliography
      .map((entry) => {
        const renderId = entry.itemIds[0] ?? '';
        const meta = renderMeta.get(renderId);
        const documentId = meta?.documentId ?? citationItemDocumentId(renderId);
        return {
          documentId,
          html: applyJournalAbbreviations(entry.html),
          text: applyJournalAbbreviations(entry.text),
          ...(meta?.part
            ? { citationKey: renderId, citationPart: meta.part }
            : {})
        };
      })
      .filter((entry) => entry.documentId !== ''),
    missingDocumentIds,
    bibliographyTitle: bibliographyTitleFor(styleId, locale)
  };
}

/**
 * 渲染写作稿引用。
 *
 * @param body 稿件 Markdown 正文（含 `[[cite:...]]` 标记）
 * @param styleId 内置引用样式 id
 * @param documents documentId → 题录（找不到的引用进 missingDocumentIds）
 */
export function renderWritingCitations(
  body: string,
  styleId: string,
  documents: ReadonlyMap<string, DocumentSummary>,
  journalAbbreviations?: Record<string, string>
): WritingRenderResult {
  return renderCitationItems(
    extractCitedDocumentIds(body),
    styleId,
    documents,
    undefined,
    journalAbbreviations
  );
}
