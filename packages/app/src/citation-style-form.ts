import {
  CITATION_AUTO_TERM_MARKER,
  CITATION_AUTO_TERM_SENTINELS,
  type CitationStyleAttribution,
  type CitationStyleFormOptions,
  type CitationStyleTerms
} from '@studianda/shared';

/**
 * 引用样式「表单 → CSL」翻译层。
 *
 * 表单按「引文 / 作者 / 标题与出处 / 参考文献表 / 术语」分组，覆盖中文学位论文
 * 最常见的数字顺序编码制与作者-年制；每个字段都有可读的名称和示例，不需要懂 CSL。
 *
 * 生成是单向的（表单 → CSL）：导入的第三方 CSL 不一定能反解成表单，这类样式走
 * 「高级 CSL」编辑；「复制为自定义」时保留原样式作者与许可（attribution）。
 */

export const DEFAULT_TERMS: CitationStyleTerms = {
  etAlZh: '等',
  etAlEn: 'et al.',
  andZh: '和',
  andEn: 'and',
  editorZh: '主编',
  editorEn: 'ed.',
  editionZh: '版',
  editionEn: 'ed.',
  noDateZh: '日期不详',
  noDateEn: 'n.d.'
};

export const DEFAULT_FORM_OPTIONS: CitationStyleFormOptions = {
  citationFormat: 'numeric',
  numberStyle: 'brackets',
  numberSuperscript: false,
  numberDelimiter: ',',
  collapseRanges: true,
  locatorPrefix: ': ',
  authorForm: 'long',
  nameOrder: 'family-given',
  etAlMin: 3,
  etAlUseFirst: 1,
  and: 'text',
  delimiter: '，',
  titleCase: 'none',
  titleItalic: false,
  containerItalic: false,
  showVolumeIssuePages: true,
  showDoi: false,
  showPublisher: true,
  hangingIndent: true,
  sort: 'citation',
  bibliographyNumberStyle: 'brackets',
  bibliographyNumberSpace: true,
  entrySpacing: 0,
  locale: 'zh-CN',
  terms: { ...DEFAULT_TERMS }
};

/** 旧版本表单 / 已保存样式的宽松输入：兼容旧字段名与旧取值。 */
type LegacyFormOptions = Partial<
  Omit<CitationStyleFormOptions, 'numberStyle' | 'bibliographyNumberStyle'>
> & {
  numberStyle?: string;
  /** 0.1.35 及更早：参考文献表是否编号，只有布尔值。 */
  numberBibliography?: boolean;
  bibliographyNumberStyle?: string;
  numericPrefix?: string;
  numericSuffix?: string;
};

/** 旧版本保存的表单（只有 numericPrefix/numericSuffix 等）反推序号样式。 */
function inferNumberStyle(raw: LegacyFormOptions): CitationStyleFormOptions['numberStyle'] {
  const prefix = raw.numericPrefix ?? '';
  if (prefix === '[') return 'brackets';
  if (prefix === '(' || prefix === '（') return 'parens';
  return 'plain';
}

/** 用默认值补齐旧表单（用户升级后已有自定义样式仍然能编辑）。 */
export function normalizeFormOptions(raw?: LegacyFormOptions | null): CitationStyleFormOptions {
  if (!raw) return { ...DEFAULT_FORM_OPTIONS, terms: { ...DEFAULT_TERMS } };
  const merged = {
    ...DEFAULT_FORM_OPTIONS,
    ...raw,
    terms: { ...DEFAULT_TERMS, ...(raw.terms ?? {}) }
  } as CitationStyleFormOptions;
  // 0.1.34 及更早把「上标」当成序号样式之一；升级后拆成「方括号 + 上标开关」。
  if (raw.numberStyle === 'superscript') {
    merged.numberStyle = 'brackets';
    merged.numberSuperscript = true;
  } else if (!raw.numberStyle) {
    merged.numberStyle = inferNumberStyle(raw);
  }
  // 0.1.35 及更早只有一个布尔值控制参考文献编号；迁移成独立序号样式。
  if (!raw.bibliographyNumberStyle) {
    merged.bibliographyNumberStyle = raw.numberBibliography === false ? 'none' : 'brackets';
  }
  return merged;
}


function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function numberAffixes(style: CitationStyleFormOptions['numberStyle']): [string, string] {
  if (style === 'parens') return ['(', ')'];
  if (style === 'plain' || style === 'circled' || style === 'none') return ['', ''];
  return ['[', ']'];
}

/** 参考文献表序号样式 → 前缀/后缀（none 表示条目不编号）。 */
function bibliographyNumberAffixes(
  style: CitationStyleFormOptions['bibliographyNumberStyle']
): [string, string] {
  if (style === 'none') return ['', ''];
  if (style === 'parens') return ['(', ')'];
  if (style === 'plain') return ['', ''];
  return ['[', ']'];
}
function licenseText(attribution?: CitationStyleAttribution): string {
  const kind = attribution?.license?.kind ?? 'unknown';
  if (kind === 'cc-by-sa') return '原样式采用 CC BY-SA 3.0 许可；本派生样式保留原作者署名。';
  if (kind === 'cc-by') return '原样式采用 CC BY 许可；本派生样式保留原作者署名。';
  if (kind === 'cc-by-nc') return '原样式采用 CC BY-NC 许可；本派生样式仅供非商业使用，并保留原作者署名。';
  return '原样式许可未知；如对外分发请先确认原样式许可。';
}

function licenseLabel(attribution?: CitationStyleAttribution): string {
  const kind = attribution?.license?.kind ?? 'unknown';
  if (kind === 'cc-by-sa') return 'CC BY-SA 3.0';
  if (kind === 'cc-by') return 'CC BY';
  if (kind === 'cc-by-nc') return 'CC BY-NC';
  if (kind === 'other') return '其他（见原样式说明）';
  return '未知';
}

/**
 * 来源说明（写进 CSL `<summary>`）。
 *
 * 样式文件可能被用户手动从数据目录取走、转发；把「派生自哪个样式、原作者、许可」
 * 写在文件本身里，即使脱离应用分发也不会丢署名——这是 CC BY-SA 等许可的要求，
 * 也是我们能做的最低成本合规措施。
 */
function provenanceSummary(attribution?: CitationStyleAttribution): string {
  if (!attribution) return '';
  const parts = [`派生自《${attribution.originalTitle}》`];
  if (attribution.authors?.length) parts.push(`原作者：${attribution.authors.join('、')}`);
  parts.push(`许可：${licenseLabel(attribution)}`);
  if (attribution.sourceUrl) parts.push(`来源：${attribution.sourceUrl}`);
  if (attribution.modified) parts.push('本样式已修改');
  return `${parts.join('；')}。修改后仍保留原作者署名，对外使用/分发请遵守原许可。`;
}

/** 复制/派生样式时把来源、作者与许可写进 CSL `<info>`，导出后署名不丢失。 */
function infoXml(title: string, attribution?: CitationStyleAttribution, extraLink = ''): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const summary = provenanceSummary(attribution);
  const parts = [
    '<info>',
    `<title>${esc(title)}</title>`,
    `<id>http://studianda.local/styles/${slug || 'style'}</id>`,
    attribution?.sourceUrl ? `<link href="${esc(attribution.sourceUrl)}" rel="self"/>` : '',
    extraLink,
    ...(attribution?.authors ?? []).map((name) => `<author><name>${esc(name)}</name></author>`),
    attribution?.license?.url
      ? `<rights license="${esc(attribution.license.url)}">${esc(licenseText(attribution))}</rights>`
      : '',
    summary ? `<summary>${esc(summary)}</summary>` : '',
    `<updated>${new Date().toISOString()}</updated>`,
    '</info>'
  ];
  return parts.filter(Boolean).join('');
}

/** 自动术语语言：写进 CSL 的占位术语（Core 渲染后按每条文献语言替换）。 */
function autoTermPlaceholderXml(): string {
  const term = (name: string, sentinel: string): string =>
    `<term name="${name}">${sentinel}</term>`;
  const terms =
    '<terms>' +
    term('et-al', CITATION_AUTO_TERM_SENTINELS.etAl) +
    term('and', CITATION_AUTO_TERM_SENTINELS.and) +
    term('editor', CITATION_AUTO_TERM_SENTINELS.editor) +
    term('edition', CITATION_AUTO_TERM_SENTINELS.edition) +
    term('no date', CITATION_AUTO_TERM_SENTINELS.noDate) +
    '</terms>';
  // 默认语言与中英文 locale 都写一遍：文档设置里强制切语言时占位术语也不能丢。
  return `<locale>${terms}</locale><locale xml:lang="zh-CN">${terms}</locale><locale xml:lang="en">${terms}</locale>`;
}

/** 自动术语语言标记：把中英术语表随样式一起写进 CSL `<info><link>`。 */
function autoTermMarkerLink(form: CitationStyleFormOptions): string {
  if (form.locale !== 'auto') return '';
  const data = encodeURIComponent(JSON.stringify(form.terms));
  return `<link href="${CITATION_AUTO_TERM_MARKER}?data=${data}" rel="documentation"/>`;
}

/** 中英术语分别用 `<locale>` 覆盖，同一个样式里中文文献写「等」、英文文献写「et al.」。 */
function localeTermsXml(form: CitationStyleFormOptions): string {
  if (form.locale === 'auto') return autoTermPlaceholderXml();
  const zh = form.terms;
  const zhBlock = `<locale xml:lang="zh-CN"><terms><term name="et-al">${esc(zh.etAlZh)}</term><term name="and">${esc(zh.andZh)}</term><term name="editor">${esc(zh.editorZh)}</term><term name="edition">${esc(zh.editionZh)}</term><term name="no date">${esc(zh.noDateZh)}</term></terms></locale>`;
  const enBlock = `<locale xml:lang="en"><terms><term name="et-al">${esc(zh.etAlEn)}</term><term name="and">${esc(zh.andEn)}</term><term name="editor">${esc(zh.editorEn)}</term><term name="edition">${esc(zh.editionEn)}</term><term name="no date">${esc(zh.noDateEn)}</term></terms></locale>`;
  return `${zhBlock}${enBlock}`;
}


function etAlAttrs(form: CitationStyleFormOptions): string {
  if (form.etAlMin <= 0) return '';
  const useFirst = Math.max(1, Math.trunc(form.etAlUseFirst || 1));
  return ` et-al-min="${Math.trunc(form.etAlMin)}" et-al-use-first="${useFirst}"`;
}

function namesXml(form: CitationStyleFormOptions): string {
  const sortOrder = form.nameOrder === 'family-given' ? ' name-as-sort-order="all"' : '';
  // 无连接词时不写 and 属性（CSL 默认只用 delimiter 连接）；有连接词时最后一位前不再
  // 重复分隔符，中英文都读作「张三和李四」而不是「张三，和李四」。
  const andAttr = form.and === 'none' ? '' : ` and="${form.and}"`;
  return (
    '<names variable="author">' +
    `<name form="${form.authorForm}"${andAttr} delimiter="${esc(form.delimiter)}"` +
    ` delimiter-precedes-last="never"${sortOrder}${etAlAttrs(form)}/>` +
    '<substitute><text variable="title"/></substitute>' +
    '</names>'
  );
}

/** 用于参考文献排序的 author 宏。 */
function sortXml(form: CitationStyleFormOptions): string {
  if (form.sort !== 'author') return '';
  return '<sort><key macro="author"/><key variable="issued"/></sort>';
}

function bibliographyLayout(form: CitationStyleFormOptions): string {
  // 参考文献表的序号与正文引文序号分开配置；none = 条目不编号。
  const [numberPrefix, numberSuffix] = bibliographyNumberAffixes(form.bibliographyNumberStyle);
  // 序号后空格直接并进 suffix，避免多一个 text 节点影响 second-field-align 对齐。
  const numberSuffixWithSpace = `${numberSuffix}${form.bibliographyNumberSpace ? ' ' : ''}`;
  const number =
    form.bibliographyNumberStyle !== 'none' && form.citationFormat === 'numeric'
      ? `<text variable="citation-number"${numberPrefix ? ` prefix="${esc(numberPrefix)}"` : ''}${
          numberSuffixWithSpace ? ` suffix="${esc(numberSuffixWithSpace)}"` : ''
        }/>`
      : '';
  const titleAttrs = [
    `prefix=" "`,
    form.titleCase !== 'none' ? `text-case="${form.titleCase === 'title' ? 'title' : 'sentence'}"` : '',
    form.titleItalic ? `font-style="italic"` : ''
  ]
    .filter(Boolean)
    .join(' ');
  const containerStyle = form.containerItalic ? ' font-style="italic"' : '';
  const volumeIssuePages = form.showVolumeIssuePages
    ? '<group prefix=", "><text variable="volume"/><text variable="issue" prefix="(" suffix=")"/><text variable="page" prefix=", "/></group>'
    : '';
  const publisher = form.showPublisher
    ? '<group prefix=", "><text variable="publisher-place"/><text variable="publisher" prefix=": "/></group>'
    : '';
  const doi = form.showDoi ? '<text variable="DOI" prefix=". DOI: "/>' : '';
  return (
    '<layout suffix=".">' +
    number +
    namesXml(form) +
    '<date variable="issued" prefix=" (" suffix=")"><date-part name="year"/></date>' +
    `<text variable="title" ${titleAttrs}/>` +
    `<text variable="container-title" prefix=". "${containerStyle}/>` +
    volumeIssuePages +
    publisher +
    doi +
    '</layout>'
  );
}

function numericCitationXml(form: CitationStyleFormOptions): string {
  const [prefix, suffix] = numberAffixes(form.numberStyle);
  const collapse = form.collapseRanges ? ' collapse="citation-number"' : '';
  // 上标与序号样式解耦：方括号/圆括号/纯数字/带圈都可以单独打开上标。
  const align = form.numberSuperscript ? ' vertical-align="sup"' : '';
  // 正文序号可以选「无序号」：只保留页码定位符（如仅写 `: 15` 的样式）。
  const number = form.numberStyle === 'none' ? '' : '<text variable="citation-number"/>';
  return (
    `<citation${collapse}${etAlAttrs(form)}>` +
    `<layout${prefix ? ` prefix="${esc(prefix)}"` : ''}${suffix ? ` suffix="${esc(suffix)}"` : ''}` +
    ` delimiter="${esc(form.numberDelimiter)}"${align}>` +
    number +
    `<text variable="locator" prefix="${esc(form.locatorPrefix)}"/>` +
    '</layout></citation>'
  );
}

function citationXml(form: CitationStyleFormOptions): string {
  if (form.citationFormat === 'numeric') return numericCitationXml(form);
  if (form.citationFormat === 'note') {
    return `<citation${etAlAttrs(form)}><layout delimiter="; ">${namesXml(form)}<text variable="title" prefix=", "/><text variable="container-title" prefix=", "/></layout></citation>`;
  }
  return (
    `<citation${etAlAttrs(form)}>` +
    '<layout prefix="(" suffix=")" delimiter="; ">' +
    namesXml(form) +
    '<date variable="issued" prefix=", "><date-part name="year"/></date>' +
    '</layout></citation>'
  );
}

/** 根据表单字段生成 CSL；attribution 存在时写入作者/许可/链接。 */
export function buildCslFromForm(
  formInput: CitationStyleFormOptions,
  title: string,
  attribution?: CitationStyleAttribution
): string {
  const form = normalizeFormOptions(formInput);
  const safeTitle = esc(title.trim() || '自定义引用样式');
  const styleClass = form.citationFormat === 'note' ? 'note' : 'in-text';
  const macro = form.sort === 'author' ? `<macro name="author">${namesXml(form)}</macro>` : '';
  const bibliographyAttrs = [
    form.hangingIndent ? ' hanging-indent="true"' : '',
    ` entry-spacing="${Math.max(0, Math.min(4, Math.trunc(form.entrySpacing)))}"`,
    form.bibliographyNumberStyle !== 'none' && form.citationFormat === 'numeric'
      ? ' second-field-align="flush"'
      : ''
  ].join('');
  // 带圈序号是 Studianda 的渲染约定（CSL 没有 circled 数字形式）：写入标记链接，
  // Core 渲染引文时据此把序号数字换成 ①。定位符前缀随标记传给 Core，避免页码被转。
  const circledLink =
    form.numberStyle === 'circled'
      ? `<link href="https://studianda.local/number-format/circled?locatorPrefix=${encodeURIComponent(
          form.locatorPrefix
        )}" rel="documentation"/>`
      : '';
  // 「自动术语语言」也靠样式内标记：Core 渲染后按每条文献语言替换占位术语。
  const autoTermLink = autoTermMarkerLink(form);
  // CSL 没有「auto」语言：占位术语已经带上了中英两套写法，默认语言只作为兜底。
  const defaultLocale = form.locale === 'en-US' ? 'en-US' : 'zh-CN';
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<style xmlns="http://purl.org/net/xbiblio/csl" class="${styleClass}" version="1.0" default-locale="${defaultLocale}">`,
    infoXml(safeTitle, attribution, `${circledLink}${autoTermLink}`),
    localeTermsXml(form),
    macro,
    citationXml(form),
    `<bibliography${bibliographyAttrs}${etAlAttrs(form)}>${sortXml(form)}${bibliographyLayout(form)}</bibliography>`,
    '</style>'
  ]
    .filter(Boolean)
    .join('\n');
}

/** 命名序号样式（供界面展示，如「[1]」）；上标是独立开关，由界面另外标注。 */
export function numberStyleSample(style: CitationStyleFormOptions['numberStyle']): string {
  if (style === 'parens') return '(1)';
  if (style === 'plain') return '1';
  if (style === 'circled') return '①';
  if (style === 'none') return '无序号';
  return '[1]';
}
