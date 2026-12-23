import { evaluateClaimSupport } from './claim-support.js';

/**
 * 回答契约核验（Phase 5.2，纯函数）。
 *
 * 输入是一段回答 + 该轮从工具结果收集到的引用；输出可解释的违规与指标：
 * - 句后 [[cite:<anchorId>]] 必须能解析到引用；
 * - 文献事实句必须有引用，且标记必须落在句末；
 * - 给了页原文时，检查引文是否仍存在（source_changed）；
 * - auto 模式可要求首行隐藏判定标记。
 *
 * 这里不做模型调用，也不做「引文是否支持断言」的语义判断（后者要 judge/人工），
 * 只做可自动、可复现的结构核验。
 */

export interface DocumentContractCitation {
  kind?: 'document';
  documentId: string;
  page: number;
  quote: string;
  anchorId?: string;
  /** Phase 5.2 行元数据：1-based 闭区间。 */
  lineStart?: number;
  lineEnd?: number;
}

/** 网页引用：没有页码/行号；quote 只能来自工具结果的摘要或抓取正文。 */
export interface WebContractCitation {
  kind: 'web';
  url: string;
  title?: string;
  siteName?: string;
  publishedAt?: string;
  fetchedAt?: string;
  quote?: string;
  anchorId?: string;
  /** 弱核验层级：link-only < snippet < fetched。 */
  verification?: 'snippet' | 'fetched' | 'link-only';
}

export type ContractCitation = DocumentContractCitation | WebContractCitation;

export interface AnswerContractInput {
  text: string;
  citations: ContractCitation[];
  /** 页原文：key 为 `${documentId}:${page}`；提供时检查 quote 是否仍在原文中。 */
  pageTexts?: Record<string, string>;
  /** 页面文本行：key 为 `${documentId}:${page}`；提供时核验 lineStart/lineEnd 与 quote 是否一致。 */
  pageLines?: Record<string, string[]>;
  /** auto 模式：要求回答首行有 <!--studianda-mode:...--> 判定标记。 */
  requireAutoModeMarker?: boolean;
  /** 规则级 claim–quote 支持度（零 token；默认 off）。 */
  semanticSupport?: 'off' | 'rules';
  /** 本轮回答模式：only-source 下出现网页引用报违规。 */
  answerMode?: 'only-source' | 'source-first' | 'open' | 'auto';
  /** 网页正文：key 为 URL（也接受规范化 URL）；提供时核验 fetched 引文的 quote。 */
  webPages?: Record<string, string>;
  /**
   * 页码弱引用：仅识别句末/标注位置的「第 N 页」「（第 N 页）」「p.N」「pp.N-M」等。
   * 默认 off，保持旧调用（违规、指标与输出）完全不变。
   */
  weakPageRefs?: 'off' | 'on';
  /** 已读取页集合（只有 { documentId, page } 元数据，不含正文）；提供时核对弱引用页码是否读过。 */
  readPages?: Array<{ documentId: string; page: number }>;
  /** 单篇阅读场景的文献 id：用于把只写页码的弱引用归属到该文献；不传时按任一已读文献保守匹配。 */
  pageDocumentId?: string;
}

export type AnswerContractViolationCode =
  | 'unresolved_anchor'
  | 'source_changed'
  | 'uncited_fact'
  | 'misplaced_anchor'
  | 'line_mismatch'
  | 'unsupported_claim'
  | 'missing_auto_mode_marker'
  | 'web_quote_not_found'
  | 'web_in_only_source'
  /** 弱引用页码不在读取记录中：只提示/警示，不改写回答。 */
  | 'page_not_read';

export interface AnswerContractViolation {
  code: AnswerContractViolationCode;
  detail: string;
}

export interface AnswerAnchorCheck {
  anchorId: string;
  resolved: boolean;
  sourceChanged: boolean;
  /** null = 数据里没有行元数据（无法判定）。 */
  lineHit: boolean | null;
  lineStart: number | null;
  lineEnd: number | null;
  /** 引用类型；旧数据没有 kind 视为 document。 */
  kind?: 'document' | 'web';
  url?: string | null;
  /** 仅网页：提供了正文但引文不在正文中。 */
  webQuoteMismatch?: boolean;
}

/** 一条被识别出的页码弱引用（句末/标注位置）。 */
export interface AnswerWeakPageCitation {
  /** 起始页（1 起）。 */
  page: number;
  /** 结束页；单页时等于 page。 */
  pageEnd: number;
  /** 归属文献；未指定 pageDocumentId 时为 null（按任一已读文献匹配）。 */
  documentId: string | null;
  /** 未传 readPages 时为 null；传了则表明该页（或页范围）是否都在读取记录中。 */
  read: boolean | null;
  /** 该弱引用所在句子（去掉引用标记并截断，绝不代替原文）。 */
  sentence: string;
}

export interface AnswerContractResult {
  autoMode: { mode: string; reason: string } | null;
  anchors: AnswerAnchorCheck[];
  claimSupports: Array<{ claim: string; status: 'supported' | 'unsupported' | 'unknown'; reasons: string[]; anchorIds: string[] }>;
  unresolvedAnchorIds: string[];
  sourceChangedAnchorIds: string[];
  misplacedAnchorIds: string[];
  lineMismatchAnchorIds: string[];
  webQuoteMismatchAnchorIds: string[];
  uncitedSentences: string[];
  /** 弱引用明细（未开启 weakPageRefs 时为空数组）。 */
  weakPageCitations: AnswerWeakPageCitation[];
  violations: AnswerContractViolation[];
  metrics: {
    sourceSentences: number;
    citedSourceSentences: number;
    citationCoverage: number;
    anchorCount: number;
    resolvedAnchorCount: number;
    anchorResolveRate: number;
    lineAnchors: number;
    lineHits: number;
    lineHitRate: number;
    semanticChecked: number;
    semanticSupported: number;
    semanticUnsupported: number;
    semanticUnknown: number;
    semanticSupportRate: number;
    webCitations: number;
    webQuoteChecked: number;
    webQuoteVerified: number;
    webQuoteVerifiedRate: number;
    /** 仅靠页码弱引用（无严格锚点）支撑的文献事实句数。 */
    weakCitedSentences: number;
    /** 识别出的弱引用条数（含读/未读；不含严格锚点句）。 */
    weakPageCitations: number;
    /** 弱引用句占文献事实句的比例；与严格 citationCoverage 分列，不混算。 */
    weakCitationCoverage: number;
  };
}

const MODE_MARKER = /<!--\s*studianda-mode\s*:\s*(only-source|source-first|open)\s*(?::([\s\S]*?))?\s*-->/;
const ANCHOR_MARKER = /\[\[cite:([A-Za-z0-9_-]{1,64})\]\]/g;
const SENTENCE_DELIMITER = /(?<=[。！？!?；;])\s*|\n+/;
const NON_SOURCE_HINT = /补充|非文献|文献外|推断|建议|局限说明|参考信息/;
const META_HINT = /^(如果|如需|你可以|我可以|请|注意|说明|总结|结论|因此|所以|总之|另外|此外|首先|其次|最后)/;
const MAX_WEAK_PAGE_RANGE = 200;
/**
 * 句末/标注位置的页码候选：
 * - 中文「第 N 页」「第 N–M 页」；
 * - 英文「p.N」「pp.N-M」「page N」「pages N-M」。
 * 是否真的是「标注位置」由 extractWeakPageRefs 结合前后文判定。
 */
const WEAK_PAGE_REF = /(?:第\s*(\d+)\s*(?:[–\-—~至到]\s*(\d+)\s*)?页|(?<![A-Za-z0-9])(?:pp?\.\s*|pages?\s+)(\d+)(?:\s*[–\-—]\s*(\d+))?)(?!\d|\.\d)/gi;
const WEAK_ANNOTATION_TRAIL = /^[\s。！？!?；;，,、：:…—\-）)\]】」』.]+/;
const WEAK_CITE_MARKER = /^\[\[cite:[A-Za-z0-9_-]{1,64}\]\]/;
const WEAK_TRAILING_REF = /^(?:[（(\[【]\s*)?(?:第\s*\d+\s*(?:[–\-—~至到]\s*\d+\s*)?页|(?:pp?\.\s*|pages?\s+)\d+(?:\s*[–\-—]\s*\d+)?)(?:\s*[）)\]】])?/i;

function onlyWeakAnnotationsAfter(text: string): boolean {
  let rest = text;
  while (rest) {
    rest = rest.replace(WEAK_ANNOTATION_TRAIL, '');
    if (!rest) return true;
    const marker = WEAK_CITE_MARKER.exec(rest);
    if (marker) {
      rest = rest.slice(marker[0].length);
      continue;
    }
    const nextRef = WEAK_TRAILING_REF.exec(rest);
    if (nextRef && nextRef[0]) {
      rest = rest.slice(nextRef[0].length);
      continue;
    }
    return false;
  }
  return true;
}

/**
 * 抽取句末/标注位置的页码弱引用。
 * - 括号包裹的页码（「（第 3 页）」「(p. 3)」「[第 3 页]」）视为标注位置，可出现在句中；
 * - 无括号的页码必须位于句末（其后只允许标点、其它页码标注或引用标记）；
 * - 「第 3 页图 2」「第 3 页的研究表明」「（第 3 页图 2）」等句中提及不识别。
 */
function extractWeakPageRefs(sentence: string): Array<{ page: number; pageEnd: number }> {
  const refs: Array<{ page: number; pageEnd: number }> = [];
  WEAK_PAGE_REF.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WEAK_PAGE_REF.exec(sentence))) {
    const first = Number(match[1] ?? match[3] ?? '');
    if (!Number.isFinite(first) || first < 1) continue;
    const secondRaw = match[2] ?? match[4];
    const second = secondRaw === undefined ? first : Number(secondRaw);
    const start = Math.floor(first);
    const end = Number.isFinite(second) && second >= start ? Math.floor(second) : start;
    const before = sentence.slice(0, match.index).replace(/\s+$/, '');
    const after = sentence.slice(match.index + match[0].length);
    const open = before.slice(-1);
    const close = open === '（' ? '）' : open === '(' ? ')' : open === '[' ? ']' : open === '【' ? '】' : '';
    const wrapped = Boolean(close && after.replace(/^\s+/, '').startsWith(close));
    if (!wrapped && !onlyWeakAnnotationsAfter(after)) continue;
    refs.push({ page: start, pageEnd: Math.min(end, start + MAX_WEAK_PAGE_RANGE - 1) });
  }
  return refs;
}

function isWeakPageRead(
  page: number,
  pageEnd: number,
  pageDocumentId: string,
  readPages: Array<{ documentId: string; page: number }> | null
): boolean | null {
  if (!readPages) return null;
  for (let current = page; current <= pageEnd; current += 1) {
    if (pageDocumentId) {
      if (!readPages.some((item) => item.documentId === pageDocumentId && item.page === current)) return false;
    } else if (!readPages.some((item) => item.page === current)) {
      // 未指定单篇归属：任一已读文献包含该页即视为已读（保守，避免跨文献误报）。
      return false;
    }
  }
  return true;
}

function normalize(value: string): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isHeading(line: string): boolean {
  const trimmed = line.trim();
  return /^#{1,6}\s/.test(trimmed) || /^\*\*[^*]+\*\*$/.test(trimmed);
}

function extractAutoMode(text: string): { mode: string; reason: string } | null {
  const match = MODE_MARKER.exec(text);
  if (!match) return null;
  return { mode: match[1]!, reason: normalize(match[2] ?? '').slice(0, 60) };
}

function splitParagraphs(text: string): Array<{ heading: boolean; lines: string[] }> {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n\s*\n/);
  return blocks
    .map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0)
    .map((lines) => ({ heading: lines.length === 1 && isHeading(lines[0]!), lines }));
}

function paragraphsText(paragraph: { heading: boolean; lines: string[] }): string {
  return paragraph.lines.join('\n');
}

function anchorIdsIn(text: string): string[] {
  const ids: string[] = [];
  ANCHOR_MARKER.lastIndex = 0;
  let match = ANCHOR_MARKER.exec(text);
  while (match) {
    if (!ids.includes(match[1]!)) ids.push(match[1]!);
    match = ANCHOR_MARKER.exec(text);
  }
  return ids;
}

function isMisplaced(sentence: string): boolean {
  ANCHOR_MARKER.lastIndex = 0;
  let match = ANCHOR_MARKER.exec(sentence);
  while (match) {
    const rest = sentence.slice(match.index + match[0].length).trim();
    if (rest && !/^[。！？!?；;，,、）)\]】」』…—\-\s]/.test(rest)) return true;
    match = ANCHOR_MARKER.exec(sentence);
  }
  return false;
}

/** 核验一段回答；无副作用、可复现。 */
export function validateAnswerContract(input: AnswerContractInput): AnswerContractResult {
  const text = String(input.text ?? '');
  const citations = input.citations ?? [];
  const pageTexts = input.pageTexts ?? {};
  const pageLines = input.pageLines ?? {};
  const webPages = input.webPages ?? {};
  const weakEnabled = input.weakPageRefs === 'on';
  const readPages = Array.isArray(input.readPages)
    ? input.readPages.filter((item) =>
      Boolean(item)
      && typeof item.documentId === 'string'
      && item.documentId.length > 0
      && typeof item.page === 'number'
      && Number.isFinite(item.page)
      && item.page >= 1)
      .map((item) => ({ documentId: item.documentId, page: Math.floor(item.page) }))
    : null;
  const pageDocumentId = typeof input.pageDocumentId === 'string' ? input.pageDocumentId.trim() : '';
  const autoMode = extractAutoMode(text);
  // 隐藏判定标记不是正文，核验前先移除（否则会被当成缺引用的句子）。
  const body = text.replace(MODE_MARKER, '');
  const paragraphs = splitParagraphs(body);
  const citationByAnchor = new Map<string, ContractCitation>();
  for (const citation of citations) {
    if (citation.anchorId) citationByAnchor.set(citation.anchorId, citation);
  }

  const sourceSentences: string[] = [];
  const citedSourceSentences: string[] = [];
  const uncitedSentences: string[] = [];
  const weakPageCitations: AnswerWeakPageCitation[] = [];
  const pageNotReadViolations: AnswerContractViolation[] = [];
  let weakCitedSentences = 0;
  const misplacedAnchorIds: string[] = [];
  const citedAnchorIds: string[] = [];
  const claimSupports: Array<{ claim: string; status: 'supported' | 'unsupported' | 'unknown'; reasons: string[]; anchorIds: string[] }> = [];
  let nonSourceSection = false;

  for (const paragraph of paragraphs) {
    const raw = paragraphsText(paragraph);
    if (paragraph.heading) {
      // 标题决定后续段落是否属于「补充/推断/建议」区。
      nonSourceSection = NON_SOURCE_HINT.test(raw);
      continue;
    }
    const paragraphIsNonSource = nonSourceSection || NON_SOURCE_HINT.test(raw.slice(0, 40));
    const rawSentences = raw
      .split(SENTENCE_DELIMITER)
      .map((sentence) => sentence.trim())
      .filter(Boolean);
    // 兼容「...。[[cite:a1]]」这种把标记放在句号之后的写法：
    // 纯标记片段归到上一句，否则会被当成缺引用的新句子。
    const sentences: string[] = [];
    for (const sentence of rawSentences) {
      if (/^(?:\[\[cite:[A-Za-z0-9_-]{1,64}\]\])+$/.test(sentence) && sentences.length > 0) {
        sentences[sentences.length - 1] += sentence;
      } else {
        sentences.push(sentence);
      }
    }
    for (const sentence of sentences) {
      if (/```/.test(sentence) || isHeading(sentence)) continue;
      const markers = anchorIdsIn(sentence);
      if (markers.length > 0) {
        for (const anchorId of markers) if (!citedAnchorIds.includes(anchorId)) citedAnchorIds.push(anchorId);
        if (isMisplaced(sentence)) {
          for (const anchorId of markers) if (!misplacedAnchorIds.includes(anchorId)) misplacedAnchorIds.push(anchorId);
        }
      }
      if (paragraphIsNonSource) continue;
      if (sentence.length < 12 || META_HINT.test(sentence)) continue;
      sourceSentences.push(sentence);
      if (markers.length > 0) {
        citedSourceSentences.push(sentence);
        if (input.semanticSupport === 'rules') {
          const resolvedCitations = markers
            .map((anchorId) => citationByAnchor.get(anchorId))
            .filter((citation): citation is ContractCitation => Boolean(citation));
          const quotes = resolvedCitations.map((citation) => citation.quote ?? '').filter(Boolean);
          if (quotes.length > 0) {
            const checks = quotes.map((quote) => evaluateClaimSupport(sentence, quote));
            const status = checks.some((check) => check.status === 'supported')
              ? 'supported'
              : checks.some((check) => check.status === 'unknown')
                ? 'unknown'
                : 'unsupported';
            claimSupports.push({
              claim: sentence.replace(/\[\[cite:[^\]]+\]\]/g, '').trim(),
              status,
              reasons: [...new Set(checks.flatMap((check) => check.reasons))].slice(0, 4),
              anchorIds: markers
            });
          }
        }
      } else {
        // 有严格锚点的句子不重复计弱引用；仅当显式开启时才把句末/标注位置的页码当弱引用。
        const weakRefs = weakEnabled ? extractWeakPageRefs(sentence) : [];
        if (weakRefs.length > 0) {
          weakCitedSentences += 1;
          for (const ref of weakRefs) {
            const read = isWeakPageRead(ref.page, ref.pageEnd, pageDocumentId, readPages);
            weakPageCitations.push({
              page: ref.page,
              pageEnd: ref.pageEnd,
              documentId: pageDocumentId || null,
              read,
              sentence: sentence.replace(/\[\[cite:[^\]]+\]\]/g, '').trim().slice(0, 80)
            });
            if (read === false) {
              const pagesLabel = ref.page === ref.pageEnd ? '第 ' + ref.page + ' 页' : '第 ' + ref.page + '–' + ref.pageEnd + ' 页';
              pageNotReadViolations.push({
                code: 'page_not_read',
                detail: '页码引用未在读取记录中找到：' + pagesLabel + (pageDocumentId ? '（文献 ' + pageDocumentId + '）' : '')
              });
            }
          }
        } else {
          uncitedSentences.push(sentence);
        }
      }
    }
  }

  const anchors: AnswerAnchorCheck[] = citedAnchorIds.map((anchorId) => {
    const citation = citationByAnchor.get(anchorId);
    if (!citation) return { anchorId, resolved: false, sourceChanged: false, lineHit: null, lineStart: null, lineEnd: null };
    if (citation.kind === 'web') {
      const url = normalize(citation.url);
      const quote = normalize(citation.quote ?? '');
      const pageText = url ? (webPages[url] ?? webPages[citation.url]) : undefined;
      const webQuoteMismatch = pageText && quote ? !normalize(pageText).includes(quote) : undefined;
      return { anchorId, resolved: Boolean(url), sourceChanged: false, lineHit: null, lineStart: null, lineEnd: null, kind: 'web', url: citation.url, ...(webQuoteMismatch === undefined ? {} : { webQuoteMismatch }) };
    }
    const pageText = pageTexts[citation.documentId + ':' + citation.page];
    const quote = normalize(citation.quote);
    const sourceChanged = Boolean(pageText && quote && !normalize(pageText).includes(quote));
    const lines = pageLines[citation.documentId + ':' + citation.page];
    let lineHit: boolean | null = null;
    let lineStart: number | null = null;
    let lineEnd: number | null = null;
    if (lines && typeof citation.lineStart === 'number' && typeof citation.lineEnd === 'number') {
      lineStart = citation.lineStart;
      lineEnd = citation.lineEnd;
      if (lineStart >= 1 && lineEnd >= lineStart && lineEnd <= lines.length && quote) {
        // 跨行引文在原文里以换行分隔；先按换行拼接再归一化空白，才能与工具返回的单行
        // quote 对齐。直接 join(空串) 会把跨行空格吃掉，对跨行引文产生稳定的误报。
        lineHit = normalize(lines.slice(lineStart - 1, lineEnd).join('\n')).includes(quote);
      } else {
        lineHit = false;
      }
    }
    return { anchorId, resolved: true, sourceChanged, lineHit, lineStart, lineEnd, kind: 'document' };
  });
  const unsupportedClaims = claimSupports.filter((item) => item.status === 'unsupported');
  const unresolvedAnchorIds = anchors.filter((anchor) => !anchor.resolved).map((anchor) => anchor.anchorId);
  const sourceChangedAnchorIds = anchors.filter((anchor) => anchor.sourceChanged).map((anchor) => anchor.anchorId);
  const lineMismatchAnchorIds = anchors.filter((anchor) => anchor.lineHit === false).map((anchor) => anchor.anchorId);
  const webQuoteMismatchAnchorIds = anchors.filter((anchor) => anchor.kind === 'web' && anchor.webQuoteMismatch === true).map((anchor) => anchor.anchorId);

  const violations: AnswerContractViolation[] = [];
  if (input.requireAutoModeMarker && !autoMode) {
    violations.push({ code: 'missing_auto_mode_marker', detail: 'auto 模式回答缺少隐藏判定标记' });
  }
  for (const anchorId of unresolvedAnchorIds) {
    violations.push({ code: 'unresolved_anchor', detail: '引用了不存在的锚点 ' + anchorId });
  }
  for (const anchorId of sourceChangedAnchorIds) {
    violations.push({ code: 'source_changed', detail: '引用原文已变更，锚点 ' + anchorId + ' 在当前页找不到' });
  }
  for (const anchorId of misplacedAnchorIds) {
    violations.push({ code: 'misplaced_anchor', detail: '引用标记未落在句末 ' + anchorId });
  }
  for (const anchorId of lineMismatchAnchorIds) {
    violations.push({ code: 'line_mismatch', detail: '行元数据与引文不一致 ' + anchorId });
  }
  for (const anchorId of webQuoteMismatchAnchorIds) {
    violations.push({ code: 'web_quote_not_found', detail: '网页正文中找不到引文 ' + anchorId });
  }
  if (input.answerMode === 'only-source' && anchors.some((anchor) => anchor.kind === 'web')) {
    violations.push({ code: 'web_in_only_source', detail: 'only-source 模式不允许网页引用' });
  }
  for (const sentence of uncitedSentences.slice(0, 8)) {
    violations.push({ code: 'uncited_fact', detail: '文献事实句缺少引用：' + sentence.slice(0, 60) });
  }
  for (const violation of pageNotReadViolations) violations.push(violation);
  for (const item of unsupportedClaims.slice(0, 8)) {
    violations.push({ code: 'unsupported_claim', detail: '引文未能支持断言：' + item.claim.slice(0, 60) });
  }

  const sourceSentencesCount = sourceSentences.length;
  const resolvedAnchorCount = anchors.filter((anchor) => anchor.resolved).length;
  const lineAnchors = anchors.filter((anchor) => anchor.lineHit !== null);
  const lineHits = lineAnchors.filter((anchor) => anchor.lineHit === true);
  const semanticSupported = claimSupports.filter((item) => item.status === 'supported').length;
  const semanticUnsupported = unsupportedClaims.length;
  const semanticUnknown = claimSupports.filter((item) => item.status === 'unknown').length;
  const webAnchors = anchors.filter((anchor) => anchor.kind === 'web');
  const webQuoteChecked = webAnchors.filter((anchor) => typeof anchor.webQuoteMismatch === 'boolean').length;
  const webQuoteVerified = webAnchors.filter((anchor) => anchor.webQuoteMismatch === false).length;
  return {
    autoMode,
    anchors,
    claimSupports,
    unresolvedAnchorIds,
    sourceChangedAnchorIds,
    misplacedAnchorIds,
    lineMismatchAnchorIds,
    webQuoteMismatchAnchorIds,
    uncitedSentences,
    weakPageCitations,
    violations,
    metrics: {
      sourceSentences: sourceSentencesCount,
      citedSourceSentences: citedSourceSentences.length,
      citationCoverage: sourceSentencesCount > 0 ? citedSourceSentences.length / sourceSentencesCount : 1,
      anchorCount: anchors.length,
      resolvedAnchorCount,
      anchorResolveRate: anchors.length > 0 ? resolvedAnchorCount / anchors.length : 1,
      lineAnchors: lineAnchors.length,
      lineHits: lineHits.length,
      lineHitRate: lineAnchors.length > 0 ? lineHits.length / lineAnchors.length : 1,
      semanticChecked: claimSupports.length,
      semanticSupported,
      semanticUnsupported,
      semanticUnknown,
      semanticSupportRate: claimSupports.length > 0 ? semanticSupported / claimSupports.length : 1,
      webCitations: webAnchors.length,
      webQuoteChecked,
      webQuoteVerified,
      webQuoteVerifiedRate: webQuoteChecked > 0 ? webQuoteVerified / webQuoteChecked : 1,
      weakCitedSentences,
      weakPageCitations: weakPageCitations.length,
      weakCitationCoverage: sourceSentencesCount > 0 ? weakCitedSentences / sourceSentencesCount : 0
    }
  };
}
/**
 * 容错：模型偶尔把 [[cite:<anchorId>]] 写成 [[<anchorId>]]。
 * 只把「已知锚点」的裸标记补成完整 cite 标记，不改其它文本；纯函数、0 token。
 */
export function normalizeCitationMarkers(text: string, anchorIds: Iterable<string>): string {
  const known = new Set(anchorIds);
  if (known.size === 0) return text;
  return String(text ?? '').replace(/\[\[([A-Za-z0-9_-]{1,64})\]\]/g, (whole, id: string) => (
    known.has(id) ? '[[cite:' + id + ']]' : whole
  ));
}
