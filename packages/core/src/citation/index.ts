/**
 * 引用渲染：CSL-JSON 条目 + 用户导入/自定义 CSL 样式 → 正文引文 + 参考文献表。
 *
 * - 引擎：citeproc-js（CPAL-1.0，见 legal/THIRD-PARTY.md；未修改源码）；
 * - 不内置引用样式；样式由用户导入或自定义后运行时注册；
 * - locale：随仓库 vendor（CC-BY-SA 3.0，见 legal/csl/README.md），
 *   由 scripts/build-csl-assets.mjs 生成为 TS 常量，不运行时联网下载；
 * - 本模块只做确定性渲染，不含网络、文件与 AI。
 */
import citeproc from 'citeproc';
import {
  CITATION_AUTO_TERM_MARKER,
  CITATION_AUTO_TERM_SENTINELS,
  type CitationStyleTerms
} from '@studianda/shared';
import { CSL_LOCALES, CSL_STYLES } from './assets.generated.js';

/** 运行时样式 id：用户导入/自定义样式，或测试注册的样式。 */
export type CitationStyleId = string;

interface RuntimeCslStyle {
  title: string;
  citationFormat: 'numeric' | 'author-date' | 'note';
  noteStyle?: boolean;
  defaultLocale: string;
  source?: string;
  authors?: readonly string[];
  xml: string;
}

const cslStyles = CSL_STYLES as unknown as Record<string, RuntimeCslStyle>;

/** CSL 姓名字段（family/given 或整串 literal）。 */
export interface CslName {
  family?: string;
  given?: string;
  literal?: string;
}

/**
 * 我们渲染所需的最小子集；其余字段（CSL 1.0.2 的其它变量）原样透传，
 * 由样式决定是否使用。
 */
export interface CslJsonItem {
  id: string;
  type: string;
  title?: string;
  author?: CslName[];
  editor?: CslName[];
  translator?: CslName[];
  'container-title'?: string;
  issued?: { 'date-parts'?: number[][] };
  accessed?: { 'date-parts'?: number[][] };
  volume?: string;
  issue?: string;
  page?: string;
  DOI?: string;
  URL?: string;
  publisher?: string;
  'publisher-place'?: string;
  genre?: string;
  [key: string]: unknown;
}

export interface BuiltinCitationStyle {
  id: CitationStyleId;
  title: string;
  citationFormat: 'numeric' | 'author-date' | 'note';
  /** CSL `class="note"`：引文写在脚注/尾注里，而不是正文内联。 */
  noteStyle: boolean;
  defaultLocale: string;
  /** 可切换的语言（有对应 CSL locale 术语集）。 */
  locales: string[];
  source: string;
  authors: readonly string[];
}

/** 已 vendor 的 CSL locale 术语集；样式语言选项只在这里面选。 */
export const AVAILABLE_CITATION_LOCALES: readonly string[] = Object.keys(CSL_LOCALES);

/** 本项目不内置引用样式；保留该导出用于 API/测试的形状兼容。 */
export const BUILTIN_CITATION_STYLES: readonly BuiltinCitationStyle[] = [];

/** 用户自定义 / 导入的第三方 CSL 样式（运行时注册，渲染走同一套 citeproc 管线）。 */
export interface CustomCitationStyleInput {
  id: string;
  title: string;
  xml: string;
  defaultLocale: string;
  noteStyle: boolean;
  citationFormat: 'numeric' | 'author-date' | 'note';
  source?: string;
  authors?: readonly string[];
}

/** 运行时注册一个自定义样式；重复 id 覆盖（编辑后重新注册）。 */
export function registerCustomCitationStyle(style: CustomCitationStyleInput): void {
  if (!style.id) throw new Error('样式 id 不能为空');
  cslStyles[style.id] = {
    title: style.title,
    xml: style.xml,
    defaultLocale: style.defaultLocale,
    noteStyle: style.noteStyle,
    citationFormat: style.citationFormat,
    source: style.source ?? 'custom',
    authors: style.authors ?? []
  };
}

export function unregisterCustomCitationStyle(id: string): void {
  delete cslStyles[id];
}

/** 运行时已知样式（已注册的导入/自定义样式）。 */
export function isKnownCitationStyle(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(cslStyles, id);
}

/** 自定义样式的展示信息（不暴露 XML）。 */
export function listKnownCitationStyles(): BuiltinCitationStyle[] {
  return Object.entries(cslStyles).map(([id, style]) => ({
    id,
    title: style.title,
    citationFormat: style.citationFormat,
    noteStyle: style.noteStyle === true,
    defaultLocale: style.defaultLocale,
    locales: [...AVAILABLE_CITATION_LOCALES],
    source: style.source ?? 'custom',
    authors: style.authors ?? []
  }));
}
/** 已注册样式的 CSL XML（用于「复制为自定义」；不通过 HTTP 暴露原始 XML）。 */
export function getCitationStyleXml(id: string): string | undefined {
  return cslStyles[id]?.xml;
}
export interface RenderCitationsOptions {
  styleId: CitationStyleId;
  /**
   * 语言覆盖（`zh-CN` / `en-US`）；不传 = 样式自带的 default-locale。
   * 未 vendor 的语言会被忽略，而不是渲染成「半截术语」。
   */
  locale?: string;
}

export interface RenderedBibliographyEntry {
  /** 带样式标记的 HTML 片段（`<sup>`、斜体等），供预览/富文本使用。 */
  html: string;
  /** 去标记后的纯文本，供 docx 段落与测试断言使用。 */
  text: string;
  /** 该条目对应的输入 item id（排序后的位置映射；样式可能改变顺序）。 */
  itemIds: string[];
}

export interface RenderedCitations {
  styleId: CitationStyleId;
  /** 与输入 items 同序：每个条目的正文引文（GB/T 为 `<sup>[1]</sup>`，APA 为 `(张三, 2024)`）。 */
  citations: string[];
  /** 与 citations 同序的纯文本。 */
  citationsText: string[];
  /** 参考文献表，按样式规则排序（顺序编码制即引用顺序）。 */
  bibliography: RenderedBibliographyEntry[];
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#38;': '&'
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&[a-z]+;/gi, (entity) => ENTITIES[entity] ?? entity);
}

/** citeproc 的 HTML 片段转纯文本：去标签、解实体、压缩空白。 */
export function cslHtmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
  ).trim();
}

/** 「①」序号样式：生成 CSL 时写入的标记（citeproc 本身不支持带圈数字）。 */
const CIRCLED_NUMBER_MARKER = 'studianda.local/number-format/circled';

/** 1–50 映射到 Unicode 带圈数字；超出范围保留原数字。 */
export function circledNumberText(value: string): string {
  const number = Number(value);
  if (!Number.isInteger(number)) return value;
  if (number >= 1 && number <= 20) return String.fromCodePoint(0x2460 + number - 1);
  if (number >= 21 && number <= 35) return String.fromCodePoint(0x3251 + number - 21);
  if (number >= 36 && number <= 50) return String.fromCodePoint(0x32b1 + number - 36);
  return value;
}

/**
 * 把正文引文里的序号数字转成带圈数字。
 *
 * 只处理带标记的样式（表单序号样式=①）；定位符前缀之后的页码不做转换，
 * 避免把「: 15」变成「: ⑮」。
 */
export function applyCircledNumberFormat(html: string, styleXml: string): string {
  if (!styleXml.includes(CIRCLED_NUMBER_MARKER)) return html;
  let locatorPrefix = '';
  const marker = styleXml.match(/number-format\/circled(?:\?locatorPrefix=([^"&]+))?/);
  if (marker?.[1]) {
    try {
      locatorPrefix = decodeURIComponent(marker[1]);
    } catch {
      locatorPrefix = '';
    }
  }
  const convert = (text: string): string => text.replace(/\d+/g, (digits) => circledNumberText(digits));
  if (!locatorPrefix) return convert(html);
  const index = html.indexOf(locatorPrefix);
  if (index < 0) return convert(html);
  return convert(html.slice(0, index)) + html.slice(index);
}

/** 自动术语语言：占位符 → 中英术语键；解析后的术语表用于渲染后替换。 */
const AUTO_TERM_PARTS: Array<[string, keyof CitationStyleTerms, keyof CitationStyleTerms]> = [
  [CITATION_AUTO_TERM_SENTINELS.and, 'andZh', 'andEn'],
  [CITATION_AUTO_TERM_SENTINELS.etAl, 'etAlZh', 'etAlEn'],
  [CITATION_AUTO_TERM_SENTINELS.editor, 'editorZh', 'editorEn'],
  [CITATION_AUTO_TERM_SENTINELS.edition, 'editionZh', 'editionEn'],
  [CITATION_AUTO_TERM_SENTINELS.noDate, 'noDateZh', 'noDateEn']
];

const AUTO_TERM_SENTINEL_VALUES: readonly string[] = AUTO_TERM_PARTS.map(([sentinel]) => sentinel);

/**
 * 解析样式里的「自动术语语言」标记（仅表单生成的样式带这个标记）。
 *
 * CSL 1.0 一份样式只能有一种术语语言；为了中英文文献混排时各用各的连接词，
 * 生成样式时把术语写成占位符，并在 `<info><link>` 里带上中英两套写法，渲染后替换。
 */
export function parseAutoTermMarker(styleXml: string): CitationStyleTerms | undefined {
  if (!styleXml.includes(CITATION_AUTO_TERM_MARKER)) return undefined;
  const match = styleXml.match(/term-language\/auto\?data=([^"&]+)/);
  if (!match?.[1]) return undefined;
  try {
    const raw = JSON.parse(decodeURIComponent(match[1])) as Record<string, unknown>;
    const read = (key: keyof CitationStyleTerms): string =>
      typeof raw[key] === 'string' ? (raw[key] as string) : '';
    const terms: CitationStyleTerms = {
      etAlZh: read('etAlZh'),
      etAlEn: read('etAlEn'),
      andZh: read('andZh'),
      andEn: read('andEn'),
      editorZh: read('editorZh'),
      editorEn: read('editorEn'),
      editionZh: read('editionZh'),
      editionEn: read('editionEn'),
      noDateZh: read('noDateZh'),
      noDateEn: read('noDateEn')
    };
    // 连接词是最低要求：没有它说明标记损坏，按普通样式处理。
    if (!terms.andZh && !terms.andEn) return undefined;
    return terms;
  } catch {
    return undefined;
  }
}

const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/**
 * 判断一条文献是中文献还是英文文献（自动术语语言用）。
 *
 * 有 `language` 字段时以它为准；否则看题录文字里有没有汉字（标题、刊名、出版社、
 * 作者姓名任一有汉字即按中文处理）。判断不了时按英文——样式默认语言仍是中文，
 * 这只是兜底，不影响正常文献。
 */
export function detectCslItemLanguage(item: CslJsonItem): 'zh' | 'en' {
  const declared = typeof item.language === 'string' ? item.language.trim().toLowerCase() : '';
  if (declared) return declared.startsWith('zh') ? 'zh' : 'en';
  const fields = [
    item.title,
    item['container-title'],
    item.publisher,
    item['publisher-place'],
    item['collection-title']
  ];
  for (const field of fields) {
    if (typeof field === 'string' && CJK_CHAR_RE.test(field)) return 'zh';
  }
  const names = [...(item.author ?? []), ...(item.editor ?? [])];
  for (const name of names) {
    if (
      (name.family && CJK_CHAR_RE.test(name.family)) ||
      (name.given && CJK_CHAR_RE.test(name.given)) ||
      (name.literal && CJK_CHAR_RE.test(name.literal))
    ) {
      return 'zh';
    }
  }
  return 'en';
}

/** 一条文献在渲染结果里会出现哪些占位术语（按出现顺序）。 */
function autoTermTokensForItem(item: CslJsonItem, styleXml: string): string[] {
  const names = Array.isArray(item.author) ? item.author : [];
  if (names.length === 0) return [];
  const etAlMin = Number(styleXml.match(/et-al-min="(\d+)"/)?.[1] ?? '0');
  const useFirst = Number(styleXml.match(/et-al-use-first="(\d+)"/)?.[1] ?? '1') || 1;
  let visible = names.length;
  let truncated = false;
  if (etAlMin > 0 && names.length >= etAlMin) {
    visible = Math.min(Math.max(1, useFirst), names.length);
    truncated = visible < names.length;
  }
  const tokens: string[] = [];
  // 连接词用文字时才会出现 `and` 术语（符号 / 无连接词都不会）。
  if (/and="text"/.test(styleXml) && visible >= 2) tokens.push(CITATION_AUTO_TERM_SENTINELS.and);
  if (truncated) tokens.push(CITATION_AUTO_TERM_SENTINELS.etAl);
  return tokens;
}

/**
 * 占位术语 → 真实术语。
 *
 * 英文连接词/et al. 需要自带空格：占位符不能以字母开头（否则 citeproc 会额外补空格），
 * 所以渲染时不会有空格，这里按语言补：英文 `and` 两侧、`et al.` 前加空格；中文不加。
 */
function autoTermValue(sentinel: string, terms: CitationStyleTerms, lang: 'zh' | 'en'): string {
  const value = (() => {
    if (sentinel === CITATION_AUTO_TERM_SENTINELS.and) {
      return lang === 'zh' ? terms.andZh : terms.andEn;
    }
    if (sentinel === CITATION_AUTO_TERM_SENTINELS.etAl) {
      return lang === 'zh' ? terms.etAlZh : terms.etAlEn;
    }
    if (sentinel === CITATION_AUTO_TERM_SENTINELS.editor) {
      return lang === 'zh' ? terms.editorZh : terms.editorEn;
    }
    if (sentinel === CITATION_AUTO_TERM_SENTINELS.edition) {
      return lang === 'zh' ? terms.editionZh : terms.editionEn;
    }
    if (sentinel === CITATION_AUTO_TERM_SENTINELS.noDate) {
      return lang === 'zh' ? terms.noDateZh : terms.noDateEn;
    }
    return sentinel;
  })();
  const text = value.trim();
  if (!text) return '';
  if (lang === 'zh') return text;
  if (sentinel === CITATION_AUTO_TERM_SENTINELS.and) return ` ${text} `;
  if (sentinel === CITATION_AUTO_TERM_SENTINELS.etAl) return ` ${text}`;
  return text;
}

/**
 * 把渲染结果里的占位术语换成每条文献对应语言的真实术语。
 *
 * @param items 这段 HTML 里依次出现的文献（引文簇按簇内顺序；参考文献条目通常是 1 条）。
 */
export function applyAutoTermLanguage(
  html: string,
  styleXml: string,
  items: readonly (CslJsonItem | undefined)[]
): string {
  if (!html) return html;
  const terms = parseAutoTermMarker(styleXml);
  if (!terms) return html;
  if (!AUTO_TERM_SENTINEL_VALUES.some((sentinel) => html.includes(sentinel))) return html;
  const expected: Array<{ sentinel: string; lang: 'zh' | 'en' }> = [];
  for (const item of items) {
    if (!item) continue;
    const lang = detectCslItemLanguage(item);
    for (const sentinel of autoTermTokensForItem(item, styleXml)) {
      expected.push({ sentinel, lang });
    }
  }
  let result = html;
  let cursor = 0;
  for (const { sentinel, lang } of expected) {
    const position = result.indexOf(sentinel, cursor);
    if (position < 0) continue;
    const value = autoTermValue(sentinel, terms, lang);
    result = result.slice(0, position) + value + result.slice(position + sentinel.length);
    cursor = position + value.length;
  }
  // 兜底：结构比预期复杂时，剩下没换掉的占位符按中文（样式默认语言）处理。
  for (const [sentinel, zhKey] of AUTO_TERM_PARTS.map(
    ([value, zhKey]) => [value, zhKey] as [string, keyof CitationStyleTerms]
  )) {
    if (result.includes(sentinel)) result = result.split(sentinel).join(terms[zhKey]);
  }
  return result;
}


function styleOf(styleId: CitationStyleId) {
  const style = cslStyles[styleId];
  if (!style) {
    throw new Error(`未知的引用样式：${String(styleId)}`);
  }
  const locale = CSL_LOCALES[style.defaultLocale as keyof typeof CSL_LOCALES];
  if (!locale) {
    throw new Error(`引用样式 ${styleId} 缺少 locale：${style.defaultLocale}`);
  }
  return { style, locale };
}

function pageRangeDelimiterTerm(xml: string): string {
  const match = /<term\b[^>]*\bname=["']page-range-delimiter["'][^>]*>([^<]*)<\/term>/.exec(xml);
  if (!match) return '';
  return (match[1] ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#38;/g, '&')
    .trim();
}

/**
 * 取所选 CSL 样式/语言实际使用的页码范围连接符（GB/T 为「-」，APA 为「–」等）。
 * 优先 style 内嵌 locale 覆盖，其次所选 locale 术语表，最后回退半角连字符。
 */
export function pageRangeDelimiterForStyle(styleId: string, locale?: string): string {
  let style: { xml?: string; defaultLocale?: string } | undefined;
  try {
    style = styleOf(styleId as CitationStyleId).style as { xml?: string; defaultLocale?: string };
  } catch {
    return '-';
  }
  const styleXml = style.xml ?? '';
  const targetLocale = (locale && locale.trim()) || style.defaultLocale || 'en-US';
  let fallback = '';
  let matched = '';
  for (const block of styleXml.matchAll(/<locale\b([^>]*)>([\s\S]*?)<\/locale>/g)) {
    const xmlLang = /xml:lang=["']([^"']+)["']/.exec(block[1] ?? '')?.[1] ?? '';
    const term = pageRangeDelimiterTerm(block[2] ?? '');
    if (!term) continue;
    if (!xmlLang) {
      fallback = term;
    } else if (targetLocale === xmlLang || targetLocale.startsWith(`${xmlLang}-`)) {
      matched = term;
    }
  }
  if (matched) return matched;
  if (fallback) return fallback;
  const localeXml =
    (CSL_LOCALES as Record<string, { xml?: string } | undefined>)[targetLocale]?.xml ?? '';
  return pageRangeDelimiterTerm(localeXml) || '-';
}

/**
 * 数字制样式在 `[1]` 后补页码时使用的样式化文本：范围连接符由所选 CSL 样式/语言决定，
 * 不把 ASCII `-` 硬编码进最终排版输出；非连续页之间按 CSL locator 的逗号+空格分隔。
 */
export function formatPageLocatorForStyle(
  styleId: string,
  value: string,
  locale?: string
): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.replace(/-/g, pageRangeDelimiterForStyle(styleId, locale));
}

/**
 * 渲染一组按引用顺序排列的条目。
 *
 * @param items 按「正文中首次引用顺序」排列的 CSL-JSON 条目；id 必须唯一。
 * @param options 样式 id（用户导入/自定义并已注册的样式）。
 */
export function renderCitations(
  items: readonly CslJsonItem[],
  options: RenderCitationsOptions
): RenderedCitations {
  const { style, locale } = styleOf(options.styleId);
  const ids = items.map((item) => item.id);
  const byId = new Map(items.map((item) => [item.id, item]));
  if (byId.size !== items.length) {
    throw new Error('引用条目 id 不能重复');
  }
  const styleXml = (style as { xml?: string }).xml ?? '';

  const localeXml = (lang: string): string | undefined =>
    (CSL_LOCALES as Record<string, { xml: string }>)[lang]?.xml;
  const requestedLocale =
    options.locale && localeXml(options.locale) ? options.locale : undefined;

  const system = {
    retrieveLocale: (lang: string) => {
      if (!requestedLocale) return locale.xml;
      return localeXml(lang) ?? localeXml(requestedLocale) ?? locale.xml;
    },
    retrieveItem: (id: string) => {
      const item = byId.get(id);
      if (!item) {
        throw new Error(`引用条目不存在：${id}`);
      }
      return item as unknown as Record<string, unknown>;
    }
  };

  // forceLang=true：样式自己的 default-locale 不能压过用户选的语言，否则切了语言没效果。
  const createEngine = () =>
    requestedLocale
      ? new citeproc.Engine(system, style.xml, requestedLocale, true)
      : new citeproc.Engine(system, style.xml, style.defaultLocale);

  const engine = createEngine();
  engine.updateItems(ids);
  const citations = style.noteStyle
    ? // 注释体：把每条引文按文档顺序登记成一条 note，citeproc 才能算 ibid/前引/短式；
      // appendCitationCluster 会返回受影响引文的最终文本（含先前条目因 ibid 变化的重排）。
      (() => {
        const texts: string[] = new Array(ids.length).fill('');
        ids.forEach((id, index) => {
          const updates = engine.appendCitationCluster({
            citationID: `sd-${index}`,
            properties: { noteIndex: index + 1 },
            citationItems: [{ id }]
          } as never) as unknown as Array<[number, string]>;
          for (const [position, text] of updates) {
            if (position >= 0 && position < texts.length) texts[position] = text;
          }
        });
        return texts;
      })()
    : ids.map((id) => engine.makeCitationCluster([{ id }]));

  const bibliography: RenderedBibliographyEntry[] = [];
  const rendered = engine.makeBibliography();
  if (rendered) {
    const entryIds = (rendered[0] as { entry_ids?: string[][] }).entry_ids ?? [];
    rendered[1].forEach((html, index) => {
      const ids = entryIds[index] ?? [];
      const withTerms = applyAutoTermLanguage(html, styleXml, ids.map((id) => byId.get(id)));
      bibliography.push({ html: withTerms, text: cslHtmlToText(withTerms), itemIds: ids });
    });
  }

  const formattedCitations = citations.map((html, index) => {
    const circled = applyCircledNumberFormat(html, styleXml);
    return applyAutoTermLanguage(circled, styleXml, [byId.get(ids[index] ?? '')]);
  });
  return {
    styleId: options.styleId,
    citations: formattedCitations,
    citationsText: formattedCitations.map(cslHtmlToText),
    bibliography
  };
}

/** 渲染后的一个引文簇（Word：一个引文位置 / 一个脚注里的一组文献）。 */
export interface RenderedCitationCluster {
  ids: string[];
  html: string;
  text: string;
}

export interface RenderedClusterCitations {
  styleId: string;
  clusters: RenderedCitationCluster[];
  bibliography: RenderedBibliographyEntry[];
}

/** citeproc 引文项：在文献 id 之外可带 locator、前后缀与作者显隐。 */
export interface CslCitationItemSpec {
  id: string;
  locator?: string;
  label?: string;
  prefix?: string;
  suffix?: string;
  'suppress-author'?: boolean;
  'author-only'?: boolean;
}

/**
 * 按引文簇渲染：每个簇 = 文档里一个引文位置的若干文献。
 *
 * 注释体样式用 `appendCitationCluster` 逐簇登记（一个簇 = 一条注释），citeproc 的
 * ibid / 前引 / 短式因此按「注释顺序」计算；其它样式按簇顺序 `makeCitationCluster`。
 */
export function renderClusterCitations(
  items: readonly CslJsonItem[],
  clusters: readonly (readonly string[])[],
  options: RenderCitationsOptions
): RenderedClusterCitations {
  return renderCitationClustersWithSpecs(
    items,
    clusters.map((cluster) => cluster.map((id) => ({ id }))),
    options
  );
}

/**
 * 与 renderClusterCitations 相同，但每个引文项可带 locator / 前后缀等 CSL 属性。
 * 写作稿的引文簇使用这条路径；Word 的旧簇接口由上面的包装继续兼容。
 */
export function renderCitationClustersWithSpecs(
  items: readonly CslJsonItem[],
  clusters: readonly (readonly CslCitationItemSpec[])[],
  options: RenderCitationsOptions
): RenderedClusterCitations {
  const { style, locale } = styleOf(options.styleId);
  const byId = new Map(items.map((item) => [item.id, item]));
  if (byId.size !== items.length) {
    throw new Error('引用条目 id 不能重复');
  }
  const styleXml = (style as { xml?: string }).xml ?? '';

  const localeXml = (lang: string): string | undefined =>
    (CSL_LOCALES as Record<string, { xml: string }>)[lang]?.xml;
  const requestedLocale =
    options.locale && localeXml(options.locale) ? options.locale : undefined;

  const system = {
    retrieveLocale: (lang: string) => {
      if (!requestedLocale) return locale.xml;
      return localeXml(lang) ?? localeXml(requestedLocale) ?? locale.xml;
    },
    retrieveItem: (id: string) => {
      const item = byId.get(id);
      if (!item) {
        throw new Error(`引用条目不存在：${id}`);
      }
      return item as unknown as Record<string, unknown>;
    }
  };

  const engine = requestedLocale
    ? new citeproc.Engine(system, style.xml, requestedLocale, true)
    : new citeproc.Engine(system, style.xml, style.defaultLocale);
  engine.updateItems(items.map((item) => item.id));

  const texts: string[] = new Array(clusters.length).fill('');
  if (style.noteStyle) {
    clusters.forEach((cluster, index) => {
      if (cluster.length === 0) return;
      const updates = engine.appendCitationCluster({
        citationID: `sd-cluster-${index}`,
        properties: { noteIndex: index + 1 },
        citationItems: cluster.map((item) => ({ ...item }))
      } as never) as unknown as Array<[number, string]>;
      for (const [position, text] of updates) {
        if (position >= 0 && position < texts.length) texts[position] = text;
      }
    });
  } else {
    clusters.forEach((cluster, index) => {
      if (cluster.length === 0) {
        texts[index] = '';
        return;
      }
      texts[index] = engine.makeCitationCluster(cluster.map((item) => ({ ...item })));
    });
  }

  const bibliography: RenderedBibliographyEntry[] = [];
  const rendered = engine.makeBibliography();
  if (rendered) {
    const entryIds = (rendered[0] as { entry_ids?: string[][] }).entry_ids ?? [];
    rendered[1].forEach((html, index) => {
      const ids = entryIds[index] ?? [];
      const withTerms = applyAutoTermLanguage(html, styleXml, ids.map((id) => byId.get(id)));
      bibliography.push({ html: withTerms, text: cslHtmlToText(withTerms), itemIds: ids });
    });
  }

  return {
    styleId: options.styleId,
    clusters: clusters.map((cluster, index) => {
      const ids = cluster.map((item) => item.id);
      const circled = applyCircledNumberFormat(texts[index] ?? '', styleXml);
      const html = applyAutoTermLanguage(
        circled,
        styleXml,
        ids.map((id) => byId.get(id))
      );
      return {
        ids: [...ids],
        html,
        text: cslHtmlToText(html)
      };
    }),
    bibliography
  };
}
