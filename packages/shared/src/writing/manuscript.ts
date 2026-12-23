/**
 * 语义稿件（writing v2）的公共类型。
 *
 * 这是应用内写作的事实源：正文、引文意图、元数据与 AI 使用绑定分开存。
 * 渲染后的编号、题录文字、参考文献表不写回这里。
 */
import type { DocumentCreator } from '../metadata/creators.js';

export const MANUSCRIPT_SCHEMA_VERSION = 1 as const;
/** 不内置引用样式；未选择样式时保持为空，由用户先导入。 */
export const MANUSCRIPT_DEFAULT_STYLE_ID = '';

export type ManuscriptBlockRole =
  | 'acknowledgements'
  | 'authorContributions'
  | 'funding'
  | 'conflictOfInterest'
  | 'dataAvailability'
  | 'appendix'
  | 'other';

export type InlineMark = 'strong' | 'em' | 'sup' | 'sub' | 'underline' | 'strike';

/**
 * 行内修订标记（v0.1.50 新增，纯增量可选字段）。
 *
 * 与 `marks`（字符格式：加粗 / 斜体…）分开存：修订是「这段文字是作者插入还是删除」的
 * 编辑痕迹，导出 DOCX 时写成 `<w:ins>` / `<w:del>`（删除的文字进 `<w:delText>`）。
 * 旧稿件没有该字段时按「未修订」处理，导出行为完全不变。
 */
export type InlineRevision = 'insert' | 'delete';

export type CitationLocatorLabel =
  | 'page'
  | 'chapter'
  | 'section'
  | 'paragraph'
  | 'volume'
  | 'issue'
  | 'figure'
  | 'table'
  | 'note';

export interface CitationLocator {
  label: CitationLocatorLabel;
  value: string;
}

/** 析出部分类型（仅用于界面提示与默认题名；渲染统一按 CSL chapter 处理）。 */
export type CitationPartKind = 'preface' | 'introduction' | 'chapter' | 'appendix' | 'other';

/**
 * 书中的析出部分（序言/导言/章节/附录等）作为独立引文时的题录覆盖。
 *
 * - `authors` 是析出部分作者（可不同于书作者）；未提供时回退为书作者；
 * - `containerAuthors` / `editors` / `translators` 是整本书责任者覆盖；未提供时从文献库题录按角色继承；
 * - `pageRange` 是析出部分在书中的起止页（CSL `page`），与本次引用定位 `locator` 分开；
 * - 其余出版字段未提供时继承文献库里的书。
 */
export interface CitationPart {
  kind: CitationPartKind;
  title: string;
  authors?: DocumentCreator[];
  pageRange?: string;
  containerTitle?: string;
  containerAuthors?: DocumentCreator[];
  editors?: DocumentCreator[];
  translators?: DocumentCreator[];
  publisher?: string;
  publisherPlace?: string;
  year?: string;
  edition?: string;
  volume?: string;
  doi?: string;
}

/** 文献条目下保存的常用析出条目（如某书的序言、某章），供后续引用直接复用。 */
export interface SavedCitationPart {
  id: string;
  documentId: string;
  part: CitationPart;
  created: string;
  updated: string;
}

export interface SaveCitationPartInput {
  part: CitationPart;
}

/** 一条引文的意图。只存本地文献 id 与可选的 CSL 属性，不存编号或作者年文字。 */
export interface CitationItem {
  documentId: string;
  locator?: CitationLocator;
  prefix?: string;
  suffix?: string;
  suppressAuthor?: boolean;
  authorOnly?: boolean;
  /** 可选：把这篇文献作为书中析出文献（序言/章节等）引用时的覆盖题录。 */
  part?: CitationPart;
}

export interface CitationCluster {
  type: 'citationCluster';
  id: string;
  items: CitationItem[];
}

export interface CrossRefNode {
  type: 'crossRef';
  targetBlockId: string;
  kind: 'section' | 'figure' | 'table' | 'equation';
  label?: string;
}

export type InlineNode =
  | {
      type: 'text';
      text: string;
      marks?: InlineMark[];
      /** 修订标记（v0.1.50 可选）：insert = 插入的文字，delete = 删除的文字。缺省不写修订。 */
      revision?: InlineRevision;
      /** 修订作者；缺省用稿件第一作者（导出层决定）。 */
      revisionAuthor?: string;
      /** 修订时间（ISO 8601）；缺省用导出时间。 */
      revisionDate?: string;
    }
  | CitationCluster
  | { type: 'noteRef'; noteId: string }
  | CrossRefNode
  | { type: 'link'; href: string; text: string }
  | { type: 'inlineMath'; id: string; latex?: string };

interface BlockBase {
  id: string;
  role?: ManuscriptBlockRole;
  /**
   * 段级 Word 批注（v0.1.50 新增，纯增量可选字段）。
   *
   * 挂在块上：导出时整段包进 `commentRangeStart/End`，段末写 `commentReference`，
   * 批注正文进 `word/comments.xml`。旧稿件没有该字段时不生成批注部件。
   * 列表项 / 表格单元格暂不支持单独挂批注（只能挂在整块上）。
   */
  comments?: ManuscriptComment[];
}

/**
 * 一条 Word 批注（v0.1.50 新增）。
 *
 * 只存作者、时间与文字：批注锚点由所在块决定，不单独存位置，避免块被编辑后错位。
 */
export interface ManuscriptComment {
  id: string;
  /** 批注作者；为空时导出层用稿件第一作者名。 */
  author: string;
  /** 批注正文（纯文字）。 */
  text: string;
  /** 批注时间（ISO 8601）；缺省用导出时间。 */
  date?: string;
}

export interface HeadingBlock extends BlockBase {
  type: 'heading';
  level: 1 | 2 | 3 | 4 | 5 | 6;
  content: InlineNode[];
}

export interface ParagraphBlock extends BlockBase {
  type: 'paragraph';
  content: InlineNode[];
}

export interface ListItemBlock {
  id: string;
  content: InlineNode[];
  children?: ListBlock[];
}

export interface ListBlock extends BlockBase {
  type: 'list';
  ordered: boolean;
  /** 序号 / 项目符号样式；旧稿缺省按 ordered 使用 decimal / bullet。 */
  listStyle?:
    | 'bullet'
    | 'circle'
    | 'square'
    | 'decimal'
    | 'lower-alpha'
    | 'upper-alpha'
    | 'lower-roman'
    | 'upper-roman';
  items: ListItemBlock[];
}

export interface QuoteBlock extends BlockBase {
  type: 'quote';
  blocks: Array<ParagraphBlock | ListBlock>;
}

export interface CaptionBlock {
  id: string;
  label?: string;
  content: InlineNode[];
}

/**
 * 图片裁切：按原图比例裁掉四条边（0–0.45，缺省 0）。
 * 只影响显示与导出，不改原图文件；预览时用 CSS 裁切同一份比例。
 */
export interface FigureCrop {
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
}

export interface FigureBlock extends BlockBase {
  type: 'figure';
  assetId: string;
  caption?: CaptionBlock;
  alt?: string;
  /**
   * 显示宽度占正文可用宽度的百分比（v0.1.52 新增，1–100，缺省 100）。
   * 只影响显示与导出尺寸，不改原图分辨率。
   */
  widthPct?: number;
  /** 水平对齐（v0.1.52 新增，缺省 center）。 */
  align?: 'left' | 'center' | 'right';
  /** 裁切（v0.1.52 新增，缺省不裁）。 */
  crop?: FigureCrop;
  /**
   * 文字环绕（v0.1.52 新增）：block 独占一行（缺省，等价 Word 的「嵌入型」）；
   * square 四周环绕；topAndBottom 上下环绕。导出时 square / topAndBottom 写浮动锚点。
   */
  wrap?: 'block' | 'square' | 'topAndBottom';
}

export interface TableCellBlock {
  id: string;
  content: InlineNode[];
  colspan?: number;
  rowspan?: number;
}

export interface TableRowBlock {
  id: string;
  cells: TableCellBlock[];
}

export interface TableBlock extends BlockBase {
  type: 'table';
  caption?: CaptionBlock;
  headerRows: number;
  /** 仅用于屏幕与后续导出样式；缺省为网格表。 */
  tableStyle?: 'grid' | 'three-line' | 'plain';
  /**
   * 各网格列的宽度（v0.1.51 新增，纯增量可选字段）。
   *
   * 数组按「未合并的网格列」从左到右排列，长度为表格网格列数；值为百分比整数或小数，
   * 可以写 0–100 的百分数（如 [20, 80]），也可以写 0–1 的比例（如 [0.2, 0.8]）——
   * 归一化时只看各值的相对权重，最终统一折算为总和 100%。缺省、不足或含非法值时
   * 该列按其余有效列的平均权重补齐（旧稿缺省时等价于等分）。合并单元格的宽度是
   * 它横跨列的宽度之和。稿纸与 DOCX 导出都按此数组排布列宽。
   */
  columnWidths?: number[];
  rows: TableRowBlock[];
}

export interface EquationBlock extends BlockBase {
  type: 'equation';
  mathml?: string;
  omml?: string;
  latex?: string;
  number?: boolean;
  caption?: CaptionBlock;
}

export interface BibliographyBlock extends BlockBase {
  type: 'bibliography';
  title?: string;
}

export interface PageBreakBlock extends BlockBase {
  type: 'pageBreak';
}

export type ManuscriptBlock =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | QuoteBlock
  | FigureBlock
  | TableBlock
  | EquationBlock
  | BibliographyBlock
  | PageBreakBlock;

export interface NoteBlock {
  id: string;
  /** 统一为「注释」；具体排在页下（脚注）还是文末（尾注）由排版模板决定。旧数据兼容保留两种旧值。 */
  kind: 'note' | 'footnote' | 'endnote';
  blocks: ManuscriptBlock[];
}

export interface ManuscriptAuthor {
  id: string;
  name: string;
  affiliations?: string[];
  corresponding?: boolean;
  email?: string;
}

export interface ManuscriptAffiliation {
  id: string;
  name: string;
}

export interface ManuscriptAbstract {
  id: string;
  language: string;
  label?: string;
  paragraphs: InlineNode[][];
}

export interface ManuscriptKeywords {
  id: string;
  language: string;
  label?: string;
  terms: string[];
}

export interface ManuscriptMeta {
  title: string;
  subtitle?: string;
  language: string;
  authors: ManuscriptAuthor[];
  affiliations: ManuscriptAffiliation[];
  abstracts: ManuscriptAbstract[];
  keywords: ManuscriptKeywords[];
}

export type TemplateBodyStart =
  | { kind: 'placeholder'; text: string }
  | { kind: 'section'; sectionIndex: number }
  | { kind: 'paragraph'; paragraphText: string };

/**
 * 目录（TOC 域）设置（v0.1.50 新增，全部可选）。
 *
 * 导出的是真正的 Word 目录域（`TOC \o "1-N" \h \z \u`），不是伪造的静态页码：
 * 打开文档后在 Word 里「更新域」才会生成条目与页码。
 */
export interface ManuscriptTocSettings {
  /** 是否导出目录域；缺省 false（旧稿件的导出结果完全不变）。 */
  enabled?: boolean;
  /** 收集到第几级标题（1–3）；缺省 3。 */
  levels?: 1 | 2 | 3;
  /** 目录标题文字；缺省「目录」。 */
  title?: string;
  /**
   * 是否在域结果里同时写静态目录项（标题 + 制表符 + PAGEREF 页码域）。
   * 静态项不写死页码：页码来自 PAGEREF 域，更新域后才显示。
   */
  staticEntries?: boolean;
}

/**
 * 页面设置（twips），与排版权 TypesetProfilePageSetup 同形。
 * 这里单独声明是为了让 `writing/` 不反向依赖 shared 根入口。
 */
export interface ManuscriptPageSetup {
  widthTw?: number;
  heightTw?: number;
  topMarginTw?: number;
  bottomMarginTw?: number;
  leftMarginTw?: number;
  rightMarginTw?: number;
  gutterTw?: number;
  headerTw?: number;
  footerTw?: number;
}

/**
 * 页眉页脚的奇偶页 / 首页变体设置（v0.1.51 新增，全部可选）。
 *
 * 缺省（不带 `headerFooter`）时导出行为与旧版一致：只写默认（奇数页）页眉页脚。
 * 打开 `differentOddEven` 时导出 `settings.xml` 的 `<w:evenAndOddHeaders/>` 并写偶数页引用；
 * 打开 `differentFirst` 时在节属性里写 `<w:titlePg/>` 并写首页引用。
 * 偶数页 / 首页文字缺省回退到对应的默认页眉页脚（`header` / `footer`）。
 */
export interface ManuscriptHeaderFooterSettings {
  /** 奇偶页不同（文档级，Word 的 evenAndOddHeaders）。 */
  differentOddEven?: boolean;
  /** 首页不同（节级，Word 的 titlePg）。 */
  differentFirst?: boolean;
  /** 默认（奇数页）页眉；空字符串表示不写页眉。 */
  header?: string;
  /** 偶数页页眉；缺省回退到 `header`。 */
  evenHeader?: string;
  /** 首页页眉；缺省回退到 `header`。 */
  firstHeader?: string;
  /** 默认（奇数页）页脚；X / x 是页码占位，空字符串表示不写页脚文字。 */
  footer?: string;
  /** 偶数页页脚；缺省回退到 `footer`。 */
  evenFooter?: string;
  /** 首页页脚；缺省回退到 `footer`。 */
  firstFooter?: string;
}

/**
 * 多节设置里的一节（v0.1.51 新增，全部可选）。
 *
 * `settings.layout.sections` 给出时按数组顺序定义整篇文档的节：
 * - 第一节从文档开头开始（其 `breakBeforeBlockId` 被忽略并给 warning）；
 * - 后续每一节都必须给出 `breakBeforeBlockId`，指向顶层正文块的 id，
 *   导出时在该块之前插入分节符（上一节的 sectPr 写进一个只含 pPr 的段落）；
 * - 字段缺省继承顶层 `layout` / 模板；字符串字段给空字符串表示「本节显式不要页眉 / 页脚文字」，
 *   这样后面的节不会被下一节继承（导出器写空部件）。要整节去掉页脚，还需 `pageNumber: false`。
 * 旧稿件没有 `sections` 时仍是原来的单节行为。
 */
export interface ManuscriptSectionSettings {
  /** 本节从哪个顶层正文块之前开始（分节符）；第一节可省略。 */
  breakBeforeBlockId?: string;
  /**
   * 本节起始方式；缺省沿用 `layout.sectionStart`，再缺省为新页开始（nextPage）。
   * `evenPage` / `oddPage` 对应 Word 的「偶数页 / 奇数页」分节符（v0.1.53 新增）。
   */
  sectionStart?: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage';
  /** 本节分栏数；缺省继承顶层 `layout.columns` / 模板。 */
  columns?: 1 | 2 | 3;
  /** 本节页眉文字；缺省继承顶层；空字符串表示本节不要页眉。 */
  headerText?: string;
  /** 本节页脚文字；缺省继承顶层；空字符串表示本节不要页脚文字。 */
  footerText?: string;
  /** 本节是否显示页码；false 表示本节不写 PAGE 域（配合页脚文字为空可得到无页脚的封面）。 */
  pageNumber?: boolean;
  /** 本节页码格式；缺省继承模板。 */
  pageNumberStyle?: 'decimal' | 'lowerRoman' | 'upperRoman';
  /** 本节页码起始值；给 1 表示页码重新从 1 开始（w:pgNumType w:start="1"）。 */
  pageNumberStart?: number;
  /** 本节页眉对齐；缺省沿用顶层的居中。 */
  headerAlign?: 'left' | 'center' | 'right';
  /** 本节页脚对齐；缺省沿用顶层的居中。 */
  footerAlign?: 'left' | 'center' | 'right';
  /** 本节页面设置；写了的字段覆盖顶层 / 模板。 */
  page?: ManuscriptPageSetup;
  /** 本节奇偶页 / 首页页眉页脚；写了的字段覆盖顶层 `layout.headerFooter`。 */
  headerFooter?: ManuscriptHeaderFooterSettings;
}

/**
 * 版面显式设置（v0.1.50 新增，全部可选）。
 *
 * 优先级：这里的显式值 > 排版模板 / 模板应用参数 > 内置默认。
 * 旧稿件没有 `settings.layout` 时，导出行为与之前一致（沿用模板与默认）。
 * 导出预检只在「显式设置与模板冲突」时给 warning，从不 blocking。
 */
export interface ManuscriptLayoutSettings {
  /**
   * 版式来源（v0.1.53 新增）：
   * - `template`：套用模板时以模板的纸张/页边距/分栏/页眉页脚为准，稿件里的显式值
   *   只在模板没有给出时兜底（缺省行为，避免用户以为“改一下就把模板覆盖了”）；
   * - `manuscript`：以本稿件的设置为准，模板只补空缺。
   * 没有选择模板时始终按稿件设置排版。
   */
  priority?: 'template' | 'manuscript';
  /** 分栏数：1 单栏 / 2 双栏 / 3 三栏；缺省跟随模板，模板没给出时单栏。 */
  columns?: 1 | 2 | 3;
  /** 显式页眉文字；缺省用模板页眉，模板也没有时用稿件标题。 */
  headerText?: string;
  /** 显式页脚文字（X / x 是页码占位）；缺省用模板页脚，模板也没有时写居中 PAGE 页码域。 */
  footerText?: string;
  /** 新节起始方式：nextPage / continuous / evenPage / oddPage；缺省不写 w:type（Word 默认新页）。 */
  sectionStart?: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage';
  /** 页面设置：写了的字段覆盖模板，没写的沿用模板。 */
  page?: ManuscriptPageSetup;
  /** 目录域设置。 */
  toc?: ManuscriptTocSettings;
  /** 奇偶页 / 首页不同的页眉页脚设置（v0.1.51 新增，可选）。 */
  headerFooter?: ManuscriptHeaderFooterSettings;
  /**
   * 多节设置（v0.1.51 新增，可选）：按顺序定义每一节，后续节用 `breakBeforeBlockId` 指定分节位置。
   * 缺省 / 空数组 = 单节，行为与旧版一致。
   */
  sections?: ManuscriptSectionSettings[];
}

export interface ManuscriptSettings {
  citation: {
    styleId: string;
    locale: 'auto' | string;
    useJournalAbbreviations: boolean;
  };
  typeset: {
    templateId: string | null;
    bodyStart?: TemplateBodyStart;
    apply?: Record<string, unknown>;
  };
  editor?: {
    defaultBlockType?: 'paragraph' | 'heading';
  };
  /** 版面显式设置（v0.1.50 新增，可选；缺省沿用模板与默认）。 */
  layout?: ManuscriptLayoutSettings;
  /** 参考文献分组与分组标题格式（v0.1.53 新增，可选）。 */
  bibliography?: ManuscriptBibliographySettings;
}

export interface ManuscriptAsset {
  id: string;
  /**
   * 资源位置。v0.1.52 起推荐写 `studianda-asset://note-assets/<文件>`（原图存数据目录，
   * 应用内渲染与导出都只用原图；旧稿件里的 data URL 仍然兼容。
   */
  fileName: string;
  mime: string;
  byteLength: number;
  sha256?: string;
  width?: number;
  height?: number;
}

/**
 * 参考文献分组与分组标题格式（v0.1.53 新增，全部可选）。
 *
 * - `groupBy`：`none` 不分组（缺省）；`language` 按语种（中文 / 外文）；
 *   `type` 按文献类型（著作 / 期刊论文 / 其他）。分组会改变参考文献表的呈现顺序，
 *   但不改写 CSL 渲染出的条目文字。
 * - `groups`：自定义分组（优先于 groupBy）。按数组顺序输出；一项匹配
 *   `documentIds` 或 `kinds` 中任一条件即归入该组；都不匹配的条目落到最后。
 * - `heading`：分组标题的格式（加粗 / 字号 / 对齐 / 编号方式），缺省沿用正文。
 */
export interface ManuscriptBibliographyGroup {
  id: string;
  /** 分组标题，如「中文文献」「外文文献」「专著」「期刊论文」。 */
  title: string;
  /** 归入本组的文献类型；空/缺省表示不限。 */
  kinds?: string[];
  /** 归入本组的文档 id；空/缺省表示不限。 */
  documentIds?: string[];
}

export interface ManuscriptBibliographySettings {
  groupBy?: 'none' | 'language' | 'type';
  groups?: ManuscriptBibliographyGroup[];
  heading?: {
    bold?: boolean;
    sizePt?: number;
    align?: 'left' | 'center' | 'right';
    /** 分组标题编号：一、二 / 1. 2. / 不编号。 */
    numbering?: 'none' | 'chinese' | 'arabic';
  };
}

export interface ManuscriptMigrationIssue {
  code: string;
  message: string;
  line?: number;
  snippet?: string;
}

export interface ManuscriptMigratedFrom {
  legacy: 'writings.body/v0';
  legacyUpdatedAt: string;
  backupFile: string;
  warnings: ManuscriptMigrationIssue[];
}

export interface AiStatementBinding {
  blockIds: string[];
  generatedAt: string;
  generatedLedgerDigest: string;
  generatedContentHash: string;
  generatedThroughSeq?: number;
}

export interface ManuscriptFile {
  schemaVersion: typeof MANUSCRIPT_SCHEMA_VERSION;
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  meta: ManuscriptMeta;
  settings: ManuscriptSettings;
  body: ManuscriptBlock[];
  notes: Record<string, NoteBlock>;
  assets: ManuscriptAsset[];
  aiStatement: AiStatementBinding | null;
  migratedFrom?: ManuscriptMigratedFrom;
}

/** 新建稿件时可指定的初始字段。 */
export interface CreateManuscriptInput {
  title?: string;
  styleId?: string;
  templateId?: string | null;
  /** 关联项目 id；空串 = 未关联。 */
  projectId?: string;
  /** 来源独立笔记 / 灵感 id；空串 = 无来源。 */
  sourceNoteId?: string;
  /** 稿件文件夹路径；空串 = 未分类。 */
  folderPath?: string;
}

export interface SaveManuscriptInput {
  baseRevision: number;
  manuscript: ManuscriptFile;
}

export interface DuplicateManuscriptInput {
  /** 副本标题；缺省为「原标题（副本）」。 */
  title?: string;
}

export interface DuplicateManuscriptResult {
  manuscript: ManuscriptFile;
  /** 是否同时 fork 了 AI 使用账本（源稿从无账本文件时为 false）。 */
  ledgerCopied: boolean;
}

export interface ManuscriptSummary {
  id: string;
  title: string;
  styleId: string;
  templateId: string | null;
  revision: number;
  created: string;
  updated: string;
  migrated: boolean;
  /** 关联项目 id；'' 或缺省 = 未关联。 */
  projectId?: string;
  /** 来源独立笔记 / 灵感 id；'' 或缺省 = 无来源。 */
  sourceNoteId?: string;
  /** 稿件文件夹路径；空串 = 未分类。 */
  folderPath?: string;
  /** 关联项目内的文件夹路径（只限项目视图使用）。 */
  projectFolderPath?: string;
  /** 是否在关联项目内置顶。 */
  projectPinned?: boolean;
}

/** 外部写作稿件：只保存用户选择的本地 Word 文档路径，不复制、不上传文件。 */
export interface ExternalWritingRecord {
  id: string;
  title: string;
  filePath: string;
  projectId?: string;
  /** 稿件文件夹路径；空串 = 未分类。 */
  folderPath?: string;
  /** 关联项目内的文件夹路径（只限项目视图使用）。 */
  projectFolderPath?: string;
  /** 是否在关联项目内置顶。 */
  projectPinned?: boolean;
  created: string;
  updated: string;
}

export interface LinkExternalWritingInput {
  filePath: string;
  title?: string;
  projectId?: string;
}

export interface CreateExternalWordInput {
  filePath: string;
  title?: string;
  projectId?: string;
}

export interface ManuscriptEnvelope {
  manuscript: ManuscriptFile;
  migrated?: boolean;
  migrationWarnings?: ManuscriptMigrationIssue[];
}

/** 一个引文簇经 CSL 渲染后的结果。locator / 前后缀不在这里拼。 */
export interface RenderedManuscriptCluster {
  id: string;
  html: string;
  text: string;
  documentIds: string[];
  missingDocumentIds: string[];
}

export interface RenderedManuscriptBibliographyEntry {
  documentIds: string[];
  html: string;
  text: string;
  /** 该书目条目对应的 CSL 渲染 id（析出文献条目用于区分同一本书的不同析出部分）。 */
  citationKey?: string;
  /** 析出文献条目的覆盖题录（整本文献不返回）。 */
  citationPart?: CitationPart;
  /** 文献类型（book / article-journal / …），供按类型分组与界面标注（v0.1.53 新增）。 */
  kind?: string;
  /** 语种归类：中文 / 英文或其它外文（v0.1.53 新增）。 */
  language?: 'zh' | 'en' | 'other';
}

export interface ManuscriptRenderWarning {
  code: string;
  message: string;
  blockId?: string;
}

export interface ManuscriptRenderResult {
  outline: Array<{ blockId: string; level: number; text: string }>;
  clusters: RenderedManuscriptCluster[];
  bibliography: RenderedManuscriptBibliographyEntry[];
  missingDocumentIds: string[];
  bibliographyTitle: string;
  warnings: ManuscriptRenderWarning[];
}

export interface PreflightIssue {
  code: string;
  severity: 'blocking' | 'warning' | 'info';
  message: string;
  blockIds?: string[];
  data?: Record<string, unknown>;
}

export interface PreflightReport {
  ok: boolean;
  issues: PreflightIssue[];
  templateId: string | null;
  styleId: string;
}

export interface ExportManuscriptRequest {
  manuscript?: ManuscriptFile;
  outputPath?: string;
}

export interface ExportManuscriptResult {
  outputPath: string;
  byteLength: number;
  templateId: string | null;
  styleId: string;
  styleName: string;
  citationCount: number;
  bibliographyCount: number;
  warnings: PreflightIssue[];
}

// ---------------------------------------------------------------- AI 使用账本

export type AiUseStage = 'outline' | 'wording' | 'citation' | 'translation' | 'check' | 'argumentAdvice';

export interface AiUseModel {
  provider?: string;
  modelId?: string;
  modelVersion?: string;
}

export interface AiUseEvent {
  schemaVersion: 1;
  id: string;
  seq: number;
  manuscriptId: string;
  at: string;
  sessionId: string;
  messageId?: string;
  proposalId?: string;
  stage: AiUseStage;
  model?: AiUseModel;
  appVersion?: string;
  status: 'active' | 'withdrawn';
  acceptedAt: string;
  targets: {
    blockIds?: string[];
    citationClusterIds?: string[];
  };
  facts: Record<string, string | number | boolean | string[]>;
  baseline?: Record<string, string>;
  withdrawnAt?: string;
}

export interface AiLedgerFile {
  schemaVersion: 1;
  manuscriptId: string;
  nextSeq: number;
  events: AiUseEvent[];
}

export interface AiLedgerEnvelope {
  ledger: AiLedgerFile;
  statement: {
    stale: boolean;
    editedByAuthor: boolean;
    missingBlocks: boolean;
    newActiveEvents: number;
  } | null;
}

export interface AppendAiUseEventInput {
  sessionId: string;
  messageId?: string;
  proposalId?: string;
  stage: AiUseStage;
  model?: AiUseModel;
  appVersion?: string;
  targets: AiUseEvent['targets'];
  facts: AiUseEvent['facts'];
  baseline?: Record<string, string>;
}

export interface GeneratedAiStatement {
  title: string;
  paragraphs: string[];
  ledgerDigest: string;
  usedEventIds: string[];
  generatedThroughSeq: number;
  generatedContentHash: string;
}
