import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  CaptionBlock,
  DocumentSummary,
  EquationBlock,
  ExportManuscriptResult,
  FigureBlock,
  InlineNode,
  ManuscriptBlock,
  ManuscriptBibliographyGroup,
  ManuscriptBibliographySettings,
  ManuscriptComment,
  ManuscriptFile,
  ManuscriptHeaderFooterSettings,
  ManuscriptLayoutSettings,
  ManuscriptPageSetup,
  PreflightIssue,
  PreflightReport,
  RenderedManuscriptBibliographyEntry,
  TableBlock,
  TypesetProfile
} from '@studianda/shared';
import { listKnownCitationStyles } from '../citation/index.js';
import {
  buildDocx,
  type DocxBodyBlock,
  type DocxCommentSpec,
  type DocxImageRunSpec,
  type DocxNoteSpec,
  type DocxNotesSpec,
  type DocxParagraphSpec,
  type DocxRunSpec,
  type DocxSectionSpec,
  type DocxStyleSpec,
  type DocxTableCellSpec,
  type DocxTableRowSpec,
  type DocxTableSpec,
  type DocxTextRunSpec
} from '../server/docx-writer.js';
import { extractTypesetProfile } from '../server/typeset-profile.js';
import { profileDocxStyles } from '../server/typeset-profile-materialize.js';
import { getTypesetTemplate, typesetTemplateFile } from '../server/typeset-template-store.js';
import { renderManuscript } from './manuscript-render.js';
import { collectCitationClusters } from './citation-service.js';
import { ManuscriptValidationError, validateManuscript } from './manuscript-validate.js';
import { readAiLedger } from './ai-ledger.js';
import { readTemplateHeaderFooter, type TemplateHeaderFooterInfo } from './template-header-footer.js';
import {
  inspectTemplateMerge,
  mergeGeneratedDocxIntoTemplate,
  type TemplateMergePlan
} from './template-merge.js';

/**
 * 语义稿件 → docx。
 *
 * 当前阶段（C 的主线）用同一份排版模板库：
 * - 选中模板时从模板原件抽取 TypesetProfile，样式与页面设置来自模板；
 * - 没有模板时用内置的通用学术稿式；
 * - 引文与参考文献走与写作预览完全相同的 CitationService / renderManuscript。
 *
 * 支持的块（v0.1.49 起）：
 * - 标题 / 段落 / 列表 / 引用 / 参考文献（原有）；
 * - 表格：真正的 w:tbl，表头行跨页重复，支持 grid / three-line / plain；
 * - 图片：写 word/media/* 与 w:drawing，按页面可用宽度等比缩放；缺失时降级为文字 + warning；
 * - 公式：优先 OMML（m:oMathPara / m:oMath），支持常见 LaTeX 子集；无法识别时降级为居中文字；
 * - 分页：真正的 w:br w:type="page"；
 * - 脚注 / 尾注：正文 noteReference 写 w:footnoteReference / w:endnoteReference，
 *   生成 footnotes.xml / endnotes.xml、关系、[Content_Types].xml 与 settings。
 *
 * v0.1.50 起（继续向 Word 看齐，全部由可选设置开启，旧稿件导出结果不变）：
 * - 目录域：`settings.layout.toc.enabled` → 真正的 TOC 复合域（begin / instrText / separate / 占位 / end）；
 *   可选静态目录项（标题 + 制表符 + PAGEREF 域，不写死页码）；
 * - 页眉页脚：默认页眉放稿件标题、页脚居中 PAGE 域；优先级由 `settings.layout.priority` 决定
 *   （有模板时缺省「模板优先」，显式 `manuscript` 才让稿件显式值覆盖模板）；
 * - 分节 / 分栏：sectPr 可写新节起始方式（nextPage / continuous / evenPage / oddPage）与 w:cols；
 * - 批注 / 修订：块级批注 → comments.xml + commentRange；行内修订 → w:ins / w:del。
 *
 * v0.1.53 起：
 * - 版式来源优先级（template / manuscript）与被忽略字段 warning；
 * - 参考文献分组（`settings.bibliography`）：语种 / 类型 / 自定义分组 + 分组标题格式；
 *   不分组时与前版逐字节一致。
 *
 * v0.1.56 起（模板保真合并，见 template-merge.ts）：
 * - 只在「选用模板 + 模板顶层段落里真的有 `{{正文}}` 占位符」时启用：
 *   以模板原件为基底，把 `{{正文}}` 段落替换为生成正文；封面 / 目录 / 封面图片 /
 *   分节位置 / 页眉页脚部件关系全部按模板保留；
 * - 生成内容的样式按 styleId 补入模板，图片 / 超链接关系新建不冲突的 rId，
 *   脚注 / 尾注 / 批注 / 编号重映射后追加；无法安全合并时自动回退到下面的重建路径并给 warning；
 * - 没有模板或模板没有占位符时，输出与旧版逐字节一致。
 */

export interface DocxExportContext {
  dataDir: string;
  documents: ReadonlyMap<string, DocumentSummary>;
  journalAbbreviations?: Record<string, string>;
}

export interface DocxExportOptions extends DocxExportContext {
  outputPath?: string;
}

type NotePlacement = 'footnote' | 'endnote';

interface NoteRegistryEntry {
  noteId: string;
  kind: NotePlacement;
  /** Word 注释 id（footnotes.xml / endnotes.xml 内的 w:id）。 */
  wordId: number;
}

interface ResolvedFigureImage {
  data: Uint8Array;
  mime: string;
  width: number;
  height: number;
  source: string;
  fileName: string;
}

interface ExportWarning {
  code: string;
  message: string;
}

const KNOWN_BLOCK_TYPES = new Set<string>([
  'heading',
  'paragraph',
  'list',
  'quote',
  'table',
  'figure',
  'equation',
  'bibliography',
  'pageBreak'
]);

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff'
};

const SUPPORTED_IMAGE_MIMES = new Set(Object.values(IMAGE_MIME_BY_EXTENSION));

/**
 * 不预设任何字体、字号、行距或缩进：
 * - 选了模板时，样式只来自模板原件抽取的 TypesetProfile；缺的级别不另造带字体的样式；
 * - 没选模板时，只给 Word 内置 Normal / heading 级别的最少结构定义，字体等完全继承 Word 默认主题。
 */
function neutralHeadingStyle(level: number): DocxStyleSpec {
  return {
    styleId: `Heading${level}`,
    name: `heading ${level}`,
    basedOn: 'Normal',
    para: { outlineLevel: level }
  };
}

function withRequiredStyles(base: DocxStyleSpec[], hasTemplate: boolean): DocxStyleSpec[] {
  const styles = base.map((style) => ({ ...style }));
  if (!styles.some((style) => style.styleId === 'Normal')) {
    styles.unshift({ styleId: 'Normal', name: 'Normal', defaultParagraph: true });
  }
  if (!hasTemplate) {
    for (let level = 1; level <= 6; level += 1) {
      if (!styles.some((candidate) => candidate.styleId === `Heading${level}`)) styles.push(neutralHeadingStyle(level));
    }
  }
  return styles;
}

interface ExportRoleStyles {
  normal: string;
  title: string;
  meta: string;
  abstractHeading: string;
  abstract: string;
  bibliographyHeading: string;
  bibliography: string;
}

function exportRoleStyles(styles: readonly DocxStyleSpec[]): ExportRoleStyles {
  const ids = new Set(styles.map((style) => style.styleId));
  const pick = (...choices: string[]): string => choices.find((id) => ids.has(id)) ?? 'Normal';
  return {
    normal: 'Normal',
    title: pick('Heading1', 'Normal'),
    meta: 'Normal',
    abstractHeading: pick('Heading2', 'Heading1', 'Normal'),
    abstract: 'Normal',
    bibliographyHeading: pick('Heading1', 'Normal'),
    bibliography: pick('StudiandaBibliography', 'Normal')
  };
}

function sectionFromProfile(profile: TypesetProfile): DocxSectionSpec {
  const first = profile.sections[0];
  const pageNumber = first?.pageNumber;
  return {
    pageSetup: profile.page,
    ...(first?.header.odd ? { headerText: first.header.odd } : {}),
    ...(first?.footer.odd ? { footerText: first.footer.odd } : {}),
    ...(pageNumber
      ? {
          pageNumber: {
            style: pageNumber.style === 'lowerRoman' || pageNumber.style === 'upperRoman' ? pageNumber.style : 'decimal',
            ...(pageNumber.start !== undefined ? { start: pageNumber.start } : {})
          }
        }
      : {})
  };
}

function genericSection(): DocxSectionSpec {
  return {
    pageSetup: {
      widthTw: 11906,
      heightTw: 16838,
      topMarginTw: 1440,
      bottomMarginTw: 1440,
      leftMarginTw: 1800,
      rightMarginTw: 1800,
      headerTw: 851,
      footerTw: 992
    }
  };
}

// ---------------------------------------------------------------- 版面显式设置（v0.1.50 / v0.1.51）

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 读稿件显式版面设置：旧稿件没有 settings.layout 时所有字段都视为未设置；非对象按空对象处理。 */
function manuscriptLayout(manuscript: ManuscriptFile): ManuscriptLayoutSettings {
  const raw: unknown = manuscript.settings.layout;
  return isPlainRecord(raw) ? (raw as unknown as ManuscriptLayoutSettings) : {};
}

function layoutWarning(warnings: ExportWarning[], code: string, message: string): void {
  if (warnings.some((item) => item.code === code && item.message === message)) return;
  warnings.push({ code, message });
}

const PAGE_SETUP_KEYS = new Set<string>([
  'widthTw',
  'heightTw',
  'topMarginTw',
  'bottomMarginTw',
  'leftMarginTw',
  'rightMarginTw',
  'gutterTw',
  'headerTw',
  'footerTw'
]);

type SectionStartType = 'nextPage' | 'continuous' | 'evenPage' | 'oddPage';

/** 分节符类型：Word 的下一页 / 连续 / 偶数页 / 奇数页（OOXML ST_SectionMark）。 */
function validStartType(value: unknown): SectionStartType | undefined {
  return value === 'nextPage' || value === 'continuous' || value === 'evenPage' || value === 'oddPage'
    ? value
    : undefined;
}

function validPriority(value: unknown): 'template' | 'manuscript' | undefined {
  return value === 'template' || value === 'manuscript' ? value : undefined;
}

/** 页面设置字段分组：模板版式优先被忽略时按「纸张 / 页边距 / 页眉页脚距边界」归并提示。 */
const PAGE_SETUP_FIELD_GROUPS: ReadonlyArray<{ label: string; keys: readonly string[] }> = [
  { label: '纸张', keys: ['widthTw', 'heightTw'] },
  { label: '页边距', keys: ['topMarginTw', 'bottomMarginTw', 'leftMarginTw', 'rightMarginTw', 'gutterTw'] },
  { label: '页眉页脚距边界', keys: ['headerTw', 'footerTw'] }
];

function validAlign(value: unknown): 'left' | 'center' | 'right' | undefined {
  return value === 'left' || value === 'center' || value === 'right' ? value : undefined;
}

function validPageNumberStyle(value: unknown): 'decimal' | 'lowerRoman' | 'upperRoman' | undefined {
  return value === 'decimal' || value === 'lowerRoman' || value === 'upperRoman' ? value : undefined;
}

function validPageNumberStart(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 99999 ? value : undefined;
}

/** 读并校验 headerFooter 对象；非法字段忽略并给 warning（不阻断）。 */
function readHeaderFooter(value: unknown, source: string, warnings: ExportWarning[]): ManuscriptHeaderFooterSettings {
  if (value === undefined) return {};
  if (!isPlainRecord(value)) {
    layoutWarning(warnings, 'export.header-footer-invalid', `${source} 必须是对象，已忽略。`);
    return {};
  }
  const out: ManuscriptHeaderFooterSettings = {};
  for (const key of ['differentOddEven', 'differentFirst'] as const) {
    const raw = value[key];
    if (raw === undefined) continue;
    if (typeof raw === 'boolean') out[key] = raw;
    else layoutWarning(warnings, 'export.header-footer-invalid', `${source}.${key} 必须是布尔值，已忽略。`);
  }
  for (const key of ['header', 'evenHeader', 'firstHeader', 'footer', 'evenFooter', 'firstFooter'] as const) {
    const raw = value[key];
    if (raw === undefined) continue;
    if (typeof raw === 'string') out[key] = raw;
    else layoutWarning(warnings, 'export.header-footer-invalid', `${source}.${key} 必须是字符串，已忽略。`);
  }
  return out;
}

/** 页面设置：只接受非负有限数字，非法字段忽略并给 warning。 */
function readPageSetup(
  value: unknown,
  fallback: ManuscriptPageSetup,
  source: string,
  warnings: ExportWarning[]
): ManuscriptPageSetup {
  const out: ManuscriptPageSetup = { ...fallback };
  if (value === undefined) return out;
  if (!isPlainRecord(value)) {
    layoutWarning(warnings, 'export.layout-invalid', `${source} 必须是对象，已忽略。`);
    return out;
  }
  for (const [key, raw] of Object.entries(value)) {
    if (!PAGE_SETUP_KEYS.has(key)) continue;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      (out as Record<string, number>)[key] = raw;
    } else {
      layoutWarning(warnings, 'export.layout-invalid', `${source}.${key} 必须是非负数字，已忽略。`);
    }
  }
  return out;
}

/** 只接受 1 / 2 / 3 三档分栏，其它值（旧数据、手写 JSON）一律当作未设置。 */
function columnsValue(value: unknown): 1 | 2 | 3 | null {
  return value === 1 || value === 2 || value === 3 ? value : null;
}

/**
 * 模板给出的分栏数。
 *
 * TypesetProfile 目前没有分栏字段（改 shared 根类型超出本任务范围），这里做防御性读取：
 * 1. 稿件记录的模板应用参数 `settings.typeset.apply.columns`（排版设置面板透传的口子）；
 * 2. 模板抽取结果里的 `page.columns` / `sections[i].columns`（将来加了字段就能直接生效）。
 * 都读不到时返回 null，表示「模板未规定分栏」，由导出按单栏处理。
 */
function templateColumns(manuscript: ManuscriptFile, profile: TypesetProfile | null): 1 | 2 | 3 | null {
  const fromApply = columnsValue(manuscript.settings.typeset.apply?.columns);
  if (fromApply) return fromApply;
  if (!profile) return null;
  const raw = profile as unknown as {
    page?: { columns?: unknown };
    sections?: Array<{ columns?: unknown; pageSetup?: { columns?: unknown } }>;
  };
  const candidates = [raw.page?.columns, raw.sections?.[0]?.columns, raw.sections?.[0]?.pageSetup?.columns];
  for (const candidate of candidates) {
    const value = columnsValue(candidate);
    if (value) return value;
  }
  return null;
}

interface SectionCandidate {
  raw: Record<string, unknown>;
  source: string;
  /** 该节开始前要分节的顶层正文块下标；第一节为 null。 */
  breakBlockIndex: number | null;
  headerFooter: ManuscriptHeaderFooterSettings;
}

interface ResolvedSection {
  spec: DocxSectionSpec;
  sectionStart?: SectionStartType;
}

interface ResolvedLayout {
  /** 末节（单节时唯一一节）的属性：用于图片尺寸计算与 docx 末尾 sectPr。 */
  section: DocxSectionSpec;
  /** 全部节（含 `sections` 展开）；单节时长度为 1。 */
  sections: DocxSectionSpec[];
  /** 顶层正文块下标 → 该块之前分节符所在段落里的 sectPr（前一节的属性，含下一节的 startType）。 */
  breaks: Map<number, DocxSectionSpec>;
  /** 生效的分栏数（1/2/3）。 */
  columns: 1 | 2 | 3;
  /** 稿件显式分栏（没有则为 null）。 */
  explicitColumns: 1 | 2 | 3 | null;
  /** 模板规定分栏（没有则为 null）。 */
  templateColumns: 1 | 2 | 3 | null;
  /** 生效的版式来源（v0.1.53）：template = 模板优先；manuscript = 稿件优先。 */
  priority: 'template' | 'manuscript';
  /** 是否有节走了「未给页眉 → 稿件标题」的默认回退（预检 warning 用）。 */
  headerFromDefault: boolean;
  /** 版式参数校验 / 忽略时的 warning（不阻断）。 */
  warnings: ExportWarning[];
}

/**
 * 解析导出用的节设置（分页 / 页眉页脚 / 分栏 / 多节 / 奇偶页 · 首页不同变体）。
 *
 * v0.1.53 版式来源（`settings.layout.priority`）：
 * - `template`（有模板时的缺省）：纸张 / 页边距 / 页眉页脚距边界 / 分栏 / 默认页眉页脚文字
 *   **优先取模板**，稿件显式值只在模板没有给出时兜底；被忽略的显式字段汇总成一条
 *   `export.template-priority` warning，提示用户去页面设置改成「以稿件为准」；
 * - `manuscript`（无模板时的缺省）：稿件显式 > 模板 > 默认（与旧行为一致）。
 * 无论哪种来源，`sections` 的节划分、每节页码起始 / 格式与每节显式覆盖都按稿件结构生效，
 * 只是每节没写的项按上面的来源规则补。
 *
 * manuscript 来源下的具体优先级（template 来源把「稿件显式」与「模板」两段对调）：
 * - 页面设置：稿件显式字段 > 模板 > 内置默认；
 * - 页眉：节 headerText/headerFooter.header > 顶层 headerFooter.header > 顶层 headerText >
 *   模板原件正文节页眉 > 模板 profile 页眉 > 稿件标题；
 * - 页脚：同上；模板页脚或空（空则只写居中 PAGE 域）；
 * - 奇偶页 / 首页不同与 even / first 文字：稿件显式 > 模板原件 > 缺省回退到默认页眉页脚；
 * - 分栏：节 > 顶层显式 > 模板 > 单栏；
 * - 多节：settings.layout.sections 给出时逐节解析，后续节用 breakBeforeBlockId 定位分节符；
 *   字段缺省继承顶层 layout / 模板；旧稿件没有 sections 时退化为单节（行为不变）。
 * 非法字段一律 warning + 忽略（不阻断导出）。
 */
function resolveLayout(
  manuscript: ManuscriptFile,
  profile: TypesetProfile | null,
  templateHeaderFooter: TemplateHeaderFooterInfo | null = null
): ResolvedLayout {
  const rawLayout: unknown = manuscript.settings.layout;
  const layout = manuscriptLayout(manuscript);
  const warnings: ExportWarning[] = [];
  if (rawLayout !== undefined && !isPlainRecord(rawLayout)) {
    layoutWarning(warnings, 'export.layout-invalid', 'settings.layout 必须是对象，已忽略。');
  }
  const layoutRecord = layout as unknown as Record<string, unknown>;
  const base = profile ? sectionFromProfile(profile) : genericSection();
  // 版式来源：显式 priority；缺省时有模板就按模板优先（避免「改一下就把模板覆盖了」），
  // 没有模板时模板本来也没有可优先的内容，始终按稿件。
  const declaredPriority = validPriority(layout.priority);
  if (layout.priority !== undefined && declaredPriority === undefined) {
    layoutWarning(
      warnings,
      'export.layout-invalid',
      'settings.layout.priority 只能是 template / manuscript，已按缺省规则处理。'
    );
  }
  const priority: 'template' | 'manuscript' = profile ? declaredPriority ?? 'template' : 'manuscript';
  const templateFirst = priority === 'template';
  /** 模板优先时被忽略的稿件显式字段（中文标签，汇总成一条 warning）。 */
  const ignoredFields: string[] = [];

  // 页面设置（纸张 / 页边距 / 页眉页脚距边界）：manuscript = 稿件显式 > 模板 > 默认；
  // template = 模板 > 稿件显式 > 默认（模板没给出的字段仍用稿件兜底）。
  const explicitPage = readPageSetup(layout.page, {}, 'settings.layout.page', warnings);
  const pageSetup: ManuscriptPageSetup = { ...(base.pageSetup ?? {}), ...explicitPage };
  const templatePage = (profile ? base.pageSetup ?? {} : {}) as Record<string, unknown>;
  if (templateFirst) {
    const merged: Record<string, number> = { ...explicitPage };
    for (const [key, raw] of Object.entries(templatePage)) {
      if (!PAGE_SETUP_KEYS.has(key)) continue;
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) continue;
      merged[key] = raw;
    }
    Object.assign(pageSetup, merged);
    for (const group of PAGE_SETUP_FIELD_GROUPS) {
      const overridden = group.keys.some((key) => {
        const templateValue = templatePage[key];
        const explicitValue = (explicitPage as Record<string, unknown>)[key];
        return (
          typeof templateValue === 'number' &&
          typeof explicitValue === 'number' &&
          templateValue !== explicitValue
        );
      });
      if (overridden) ignoredFields.push(group.label);
    }
  }
  const explicit = columnsValue(layout.columns);
  if (layout.columns !== undefined && explicit === null) {
    layoutWarning(warnings, 'export.layout-invalid', 'settings.layout.columns 只能是 1 / 2 / 3，已按模板 / 单栏处理。');
  }
  const fromTemplate = templateColumns(manuscript, profile);
  const columns = templateFirst ? fromTemplate ?? explicit ?? 1 : explicit ?? fromTemplate ?? 1;
  if (templateFirst && explicit !== null && fromTemplate !== null && explicit !== fromTemplate) {
    ignoredFields.push('分栏');
  }
  const legacyStart = validStartType(layout.sectionStart);
  if (layout.sectionStart !== undefined && legacyStart === undefined) {
    layoutWarning(
      warnings,
      'export.layout-invalid',
      'settings.layout.sectionStart 只能是 nextPage / continuous / evenPage / oddPage，已忽略。'
    );
  }
  const baseHF = readHeaderFooter(layout.headerFooter, 'settings.layout.headerFooter', warnings);
  const legacyHeader = typeof layout.headerText === 'string' ? layout.headerText : undefined;
  const legacyFooter = typeof layout.footerText === 'string' ? layout.footerText : undefined;
  // 模板原件正文节的页眉页脚（TemplateHeaderFooterInfo）优先于 profile 的首节摘要；
  // 模板没有页眉页脚时 profile 摘要与旧行为保持完全一致。
  const templateHeader = templateHeaderFooter?.header;
  const templateFooter = templateHeaderFooter?.footer;
  const profileHeader = base.headerText?.trim() ? base.headerText : undefined;
  const profileFooter = base.footerText?.trim() ? base.footerText : undefined;
  /** 模板给出的默认（奇数页）页眉页脚文字：模板原件优先，其次模板 profile 的首节摘要。 */
  const templateHeaderText = templateHeader ?? profileHeader;
  const templateFooterText = templateFooter ?? profileFooter;
  const basePageNumber = base.pageNumber ?? { style: 'decimal' as const };

  // 模板优先时，顶层显式页眉 / 页脚会被模板文字盖掉：记下这些被忽略的字段。
  if (templateFirst) {
    const explicitHeader =
      baseHF.header !== undefined
        ? baseHF.header
        : legacyHeader !== undefined && legacyHeader.trim()
          ? legacyHeader
          : undefined;
    if (
      explicitHeader !== undefined &&
      templateHeaderText !== undefined &&
      explicitHeader.trim() !== templateHeaderText.trim()
    ) {
      ignoredFields.push('页眉');
    }
    const explicitFooter = baseHF.footer ?? legacyFooter;
    if (
      explicitFooter !== undefined &&
      templateFooterText !== undefined &&
      explicitFooter.trim() !== templateFooterText.trim()
    ) {
      ignoredFields.push('页脚');
    }
  }

  // ---- 列出节候选：没有 sections 或全是非法项时退回单节（顶层设置）。 ----
  const rawSections: unknown = layoutRecord.sections;
  const candidates: SectionCandidate[] = [];
  if (rawSections !== undefined && !Array.isArray(rawSections)) {
    layoutWarning(warnings, 'export.sections-invalid', 'settings.layout.sections 必须是数组，已按单节导出。');
  }
  if (Array.isArray(rawSections) && rawSections.length > 0) {
    let previousBreakIndex = -1;
    for (const [index, entry] of rawSections.entries()) {
      const source = `settings.layout.sections[${index}]`;
      if (!isPlainRecord(entry)) {
        layoutWarning(warnings, 'export.sections-invalid', `${source} 必须是对象，已忽略该节。`);
        continue;
      }
      if (candidates.length === 0) {
        // 第一节总是从文档开头开始。
        if (entry.breakBeforeBlockId !== undefined && entry.breakBeforeBlockId !== manuscript.body[0]?.id) {
          layoutWarning(
            warnings,
            'export.sections-invalid',
            `${source}.breakBeforeBlockId 被忽略：第一节总是从文档开头开始。`
          );
        }
        candidates.push({
          raw: entry,
          source,
          breakBlockIndex: null,
          headerFooter: readHeaderFooter(entry.headerFooter, `${source}.headerFooter`, warnings)
        });
        continue;
      }
      const id = entry.breakBeforeBlockId;
      if (typeof id !== 'string' || !id.trim()) {
        layoutWarning(warnings, 'export.sections-invalid', `${source} 缺少 breakBeforeBlockId，无法定位分节位置，已忽略该节。`);
        continue;
      }
      const at = manuscript.body.findIndex((block) => block.id === id);
      if (at < 0) {
        layoutWarning(
          warnings,
          'export.sections-invalid',
          `${source}.breakBeforeBlockId「${id}」在顶层正文块里找不到，已忽略该节。`
        );
        continue;
      }
      if (at <= previousBreakIndex) {
        layoutWarning(
          warnings,
          'export.sections-invalid',
          `${source}.breakBeforeBlockId「${id}」必须按正文顺序排列且不重复，已忽略该节。`
        );
        continue;
      }
      previousBreakIndex = at;
      candidates.push({
        raw: entry,
        source,
        breakBlockIndex: at,
        headerFooter: readHeaderFooter(entry.headerFooter, `${source}.headerFooter`, warnings)
      });
    }
  }
  if (candidates.length === 0) {
    candidates.push({ raw: {}, source: 'settings.layout', breakBlockIndex: null, headerFooter: {} });
  }
  // 奇偶页不同是文档级开关（Word 的 evenAndOddHeaders）：顶层或任一节打开即全局生效。
  // 稿件显式 true / false 优先；稿件完全没写时沿用模板原件的设置。
  const oddEvenExplicitTrue =
    baseHF.differentOddEven === true ||
    candidates.some((item) => item.headerFooter.differentOddEven === true);
  const oddEvenExplicit =
    baseHF.differentOddEven !== undefined ||
    candidates.some((item) => item.headerFooter.differentOddEven !== undefined);
  const oddEven = oddEvenExplicitTrue
    ? true
    : oddEvenExplicit
      ? false
      : templateHeaderFooter?.differentOddEven === true;

  // ---- 逐节解析属性；字段缺省继承顶层 layout / 模板。 ----
  let headerFromDefault = false;
  const resolvedSections: ResolvedSection[] = [];
  for (const [index, candidate] of candidates.entries()) {
    const raw = candidate.raw;
    const { source } = candidate;
    const sectionHF = candidate.headerFooter;
    const first = index === 0;

    let sectionColumns: 1 | 2 | 3 | undefined;
    if (raw.columns !== undefined) {
      const value = columnsValue(raw.columns);
      if (value === null) {
        layoutWarning(warnings, 'export.sections-invalid', `${source}.columns 只能是 1 / 2 / 3，已继承顶层设置。`);
      } else sectionColumns = value;
    }
    const sectionPageSetup = readPageSetup(raw.page, pageSetup, `${source}.page`, warnings);

    // 页眉：节显式 > [template: 模板文字 > 顶层 headerFooter.header > 顶层 headerText]
    //       / [manuscript: 顶层 headerFooter.header > 顶层 headerText > 模板文字] > 稿件标题兜底。
    let headerText: string | undefined;
    if (sectionHF.header !== undefined) headerText = sectionHF.header.trim();
    else if (typeof raw.headerText === 'string') headerText = raw.headerText.trim();
    else if (templateFirst) {
      if (templateHeaderText !== undefined) headerText = templateHeaderText;
      else if (baseHF.header !== undefined) headerText = baseHF.header.trim();
      else if (legacyHeader !== undefined && legacyHeader.trim()) headerText = legacyHeader.trim();
      else {
        headerText = manuscript.meta.title.trim();
        headerFromDefault = true;
      }
    } else {
      if (baseHF.header !== undefined) headerText = baseHF.header.trim();
      else if (legacyHeader !== undefined && legacyHeader.trim()) headerText = legacyHeader.trim();
      else if (templateHeaderText !== undefined) headerText = templateHeaderText;
      else {
        headerText = manuscript.meta.title.trim();
        headerFromDefault = true;
      }
    }
    // 页脚：规则与页眉一致；都没有时留空（空则只写居中 PAGE 域）。
    let footerText: string | undefined;
    if (sectionHF.footer !== undefined) footerText = sectionHF.footer.trim() ? sectionHF.footer : '';
    else if (typeof raw.footerText === 'string') footerText = raw.footerText.trim() ? raw.footerText : '';
    else if (templateFirst) {
      if (templateFooterText !== undefined) footerText = templateFooterText;
      else if (baseHF.footer !== undefined) footerText = baseHF.footer.trim() ? baseHF.footer : '';
      else if (legacyFooter !== undefined && legacyFooter.trim()) footerText = legacyFooter;
      else footerText = undefined;
    } else {
      if (baseHF.footer !== undefined) footerText = baseHF.footer.trim() ? baseHF.footer : '';
      else if (legacyFooter !== undefined && legacyFooter.trim()) footerText = legacyFooter;
      else footerText = templateFooterText;
    }

    // 页码：pageNumber:false 关闭；pageNumberStart 可以重新从 1 开始。
    let pageNumberEnabled = true;
    if (raw.pageNumber !== undefined) {
      if (typeof raw.pageNumber === 'boolean') pageNumberEnabled = raw.pageNumber;
      else layoutWarning(warnings, 'export.sections-invalid', `${source}.pageNumber 必须是布尔值，已忽略。`);
    }
    let pageNumber: DocxSectionSpec['pageNumber'];
    if (pageNumberEnabled) {
      let style = basePageNumber.style;
      if (raw.pageNumberStyle !== undefined) {
        const value = validPageNumberStyle(raw.pageNumberStyle);
        if (value) style = value;
        else {
          layoutWarning(
            warnings,
            'export.sections-invalid',
            `${source}.pageNumberStyle 只能是 decimal / lowerRoman / upperRoman，已继承模板。`
          );
        }
      }
      let start = basePageNumber.start;
      if (raw.pageNumberStart !== undefined) {
        const value = validPageNumberStart(raw.pageNumberStart);
        if (value !== undefined) start = value;
        else layoutWarning(warnings, 'export.sections-invalid', `${source}.pageNumberStart 必须是 0–99999 的整数，已忽略。`);
      }
      pageNumber = { style, ...(start !== undefined ? { start } : {}) };
    }

    let headerAlign: 'left' | 'center' | 'right' = 'center';
    if (raw.headerAlign !== undefined) {
      const value = validAlign(raw.headerAlign);
      if (value) headerAlign = value;
      else layoutWarning(warnings, 'export.sections-invalid', `${source}.headerAlign 只能是 left / center / right，已用居中。`);
    }
    let footerAlign: 'left' | 'center' | 'right' = 'center';
    if (raw.footerAlign !== undefined) {
      const value = validAlign(raw.footerAlign);
      if (value) footerAlign = value;
      else layoutWarning(warnings, 'export.sections-invalid', `${source}.footerAlign 只能是 left / center / right，已用居中。`);
    }

    // 首页不同：节显式 > 顶层显式 > 模板原件；都没写时不开。
    const differentFirst =
      sectionHF.differentFirst !== undefined
        ? sectionHF.differentFirst
        : baseHF.differentFirst !== undefined
          ? baseHF.differentFirst
          : templateHeaderFooter?.differentFirst === true;
    // 偶数页 / 首页变体：显式空字符串 = 写空部件显式清空；缺省回退到默认页眉页脚。
    const evenHeaderRaw = sectionHF.evenHeader ?? baseHF.evenHeader ?? templateHeaderFooter?.evenHeader;
    const firstHeaderRaw = sectionHF.firstHeader ?? baseHF.firstHeader ?? templateHeaderFooter?.firstHeader;
    const evenFooterRaw = sectionHF.evenFooter ?? baseHF.evenFooter ?? templateHeaderFooter?.evenFooter;
    const firstFooterRaw = sectionHF.firstFooter ?? baseHF.firstFooter ?? templateHeaderFooter?.firstFooter;
    if (!oddEven && (sectionHF.evenHeader !== undefined || sectionHF.evenFooter !== undefined)) {
      layoutWarning(
        warnings,
        'export.header-footer-ineffective',
        `${source} 给了 evenHeader / evenFooter，但未开启 differentOddEven，偶数页设置不生效。`
      );
    }
    if (!differentFirst && (sectionHF.firstHeader !== undefined || sectionHF.firstFooter !== undefined)) {
      layoutWarning(
        warnings,
        'export.header-footer-ineffective',
        `${source} 给了 firstHeader / firstFooter，但未开启 differentFirst，首页设置不生效。`
      );
    }
    const defaultFooter = footerText ?? (pageNumber ? '' : undefined);
    let evenHeaderText: string | undefined;
    let firstHeaderText: string | undefined;
    let evenFooterText: string | undefined;
    let firstFooterText: string | undefined;
    if (oddEven) {
      evenHeaderText = evenHeaderRaw !== undefined ? evenHeaderRaw.trim() : headerText;
      evenFooterText = evenFooterRaw !== undefined ? (evenFooterRaw.trim() ? evenFooterRaw : '') : defaultFooter;
    }
    if (differentFirst) {
      firstHeaderText = firstHeaderRaw !== undefined ? firstHeaderRaw.trim() : headerText;
      firstFooterText = firstFooterRaw !== undefined ? (firstFooterRaw.trim() ? firstFooterRaw : '') : defaultFooter;
    }
    // 第一节没有「上一节」可继承：显式空值直接省略引用，不生成多余的空部件。
    if (first) {
      if (headerText === '') headerText = undefined;
      if (footerText === '' && !pageNumber) footerText = undefined;
      if (evenHeaderText === '') evenHeaderText = undefined;
      if (firstHeaderText === '') firstHeaderText = undefined;
      if (evenFooterText === '' && !pageNumber) evenFooterText = undefined;
      if (firstFooterText === '' && !pageNumber) firstFooterText = undefined;
    }

    let sectionStart = validStartType(raw.sectionStart);
    if (raw.sectionStart !== undefined && sectionStart === undefined) {
      layoutWarning(
        warnings,
        'export.sections-invalid',
        `${source}.sectionStart 只能是 nextPage / continuous / evenPage / oddPage，已继承顶层设置。`
      );
    }
    const effectiveStart = sectionStart ?? legacyStart;
    const spec: DocxSectionSpec = {
      pageSetup: sectionPageSetup,
      ...(headerText !== undefined ? { headerText } : {}),
      ...(footerText !== undefined ? { footerText } : {}),
      headerAlign,
      footerAlign,
      columns: sectionColumns ?? columns,
      ...(pageNumber ? { pageNumber } : {}),
      ...(differentFirst ? { titlePage: true } : {}),
      ...(oddEven ? { evenAndOdd: true } : {}),
      ...(evenHeaderText !== undefined ? { evenHeaderText } : {}),
      ...(firstHeaderText !== undefined ? { firstHeaderText } : {}),
      ...(evenFooterText !== undefined ? { evenFooterText } : {}),
      ...(firstFooterText !== undefined ? { firstFooterText } : {}),
      ...(effectiveStart ? { startType: effectiveStart } : {})
    };
    resolvedSections.push({ spec, ...(sectionStart ? { sectionStart } : {}) });
  }
  // 顶层 even / first 变体给了文字但没有启用对应开关时提示。
  if (!oddEven && (baseHF.evenHeader !== undefined || baseHF.evenFooter !== undefined)) {
    layoutWarning(
      warnings,
      'export.header-footer-ineffective',
      'settings.layout.headerFooter 给了 evenHeader / evenFooter，但未开启 differentOddEven，偶数页设置不生效。'
    );
  }
  if (
    !resolvedSections.some((item) => item.spec.titlePage === true) &&
    (baseHF.firstHeader !== undefined || baseHF.firstFooter !== undefined)
  ) {
    layoutWarning(
      warnings,
      'export.header-footer-ineffective',
      'settings.layout.headerFooter 给了 firstHeader / firstFooter，但未开启 differentFirst，首页设置不生效。'
    );
  }
  // ---- 分节符：前一节的 sectPr 写进该节末尾的段落，w:type 用下一节的起始方式（缺省 nextPage）。 ----
  const breaks = new Map<number, DocxSectionSpec>();
  for (let index = 0; index < resolvedSections.length - 1; index += 1) {
    const next = resolvedSections[index + 1]!;
    const breakIndex = candidates[index + 1]!.breakBlockIndex;
    if (breakIndex === null) continue;
    const previousSpec = resolvedSections[index]!.spec;
    breaks.set(breakIndex, {
      ...previousSpec,
      startType: next.sectionStart ?? legacyStart ?? 'nextPage'
    });
  }
  const last = resolvedSections[resolvedSections.length - 1]!.spec;
  if (ignoredFields.length > 0) {
    layoutWarning(
      warnings,
      'export.template-priority',
      `已按模板版式导出（版式来源为模板，settings.layout.priority 缺省即为 template）：稿件中与模板冲突的显式设置被忽略（${ignoredFields.join(
        '、'
      )}）。如需以稿件为准，请在页面设置里把版式来源改为「以稿件为准」（priority: manuscript）。`
    );
  }
  return {
    section: last,
    sections: resolvedSections.map((item) => item.spec),
    breaks,
    columns,
    explicitColumns: explicit,
    templateColumns: fromTemplate,
    priority,
    headerFromDefault,
    warnings
  };
}

/** 中文分栏说法：预检 warning 里用。 */
function columnLabel(value: number): string {
  if (value === 2) return '双栏';
  if (value === 3) return '三栏';
  return '单栏';
}

// ---------------------------------------------------------------- 目录域（v0.1.50）

interface TocEntry {
  blockId: string;
  level: number;
  text: string;
  /** 标题段落的隐藏书签：静态目录项的 PAGEREF / 超链接指向它。 */
  bookmark: string;
}

interface TocPlan {
  title: string;
  levels: number;
  staticEntries: boolean;
  entries: TocEntry[];
  /** 目录域指令（与 Word 自己插入的目录一致）。 */
  instruction: string;
}

/**
 * 目录计划：只有稿件显式打开 `settings.layout.toc.enabled` 才导出目录域，
 * 这样旧稿件的导出结果不会凭空多出目录。静态目录项是可选增强，默认不写。
 */
function buildTocPlan(manuscript: ManuscriptFile, layout: ManuscriptLayoutSettings): TocPlan | null {
  const settings = layout.toc;
  if (!settings?.enabled) return null;
  const levels = settings.levels === 1 || settings.levels === 2 ? settings.levels : 3;
  const entries: TocEntry[] = [];
  for (const block of manuscript.body) {
    if (block.type !== 'heading' || block.level > levels) continue;
    const text = inlinePlainText(block.content).trim();
    if (!text) continue;
    entries.push({ blockId: block.id, level: block.level, text, bookmark: `_StudyToc${entries.length + 1}` });
  }
  return {
    title: settings.title?.trim() || '目录',
    levels,
    staticEntries: settings.staticEntries === true,
    entries,
    instruction: `TOC \\o "1-${levels}" \\h \\z \\u`
  };
}

/**
 * 目录段落：标题 + 目录域。
 *
 * 默认只写复合域 + 占位说明段落（用户在 Word 里「更新域」后生成真正的目录）。
 * 打开 staticEntries 时把静态目录项写进域结果：标题文字 + 右对齐制表位 + PAGEREF 域，
 * 页码由 PAGEREF 域给出，不写死数字（不伪造页码）。
 */
function tocParagraphs(
  plan: TocPlan,
  role: ExportRoleStyles,
  tabPositionTw: number,
  tocStyleId?: (level: number) => string
): DocxParagraphSpec[] {
  const paragraphs: DocxParagraphSpec[] = [
    { styleId: role.normal, align: 'center', runs: [{ text: plan.title, bold: true }] }
  ];
  if (!plan.staticEntries || plan.entries.length === 0) {
    paragraphs.push({
      styleId: role.normal,
      runs: [
        {
          type: 'field',
          instruction: plan.instruction,
          dirty: true,
          result: '在 Word 中右键 → 更新域 生成目录'
        }
      ]
    });
    return paragraphs;
  }
  // 跨段落域：begin/instrText/separate 在第一段，目录项在中间，end 单独一段收尾。
  paragraphs.push({
    styleId: role.normal,
    runs: [{ type: 'field', instruction: plan.instruction, dirty: true, openOnly: true }]
  });
  for (const entry of plan.entries) {
    paragraphs.push({
      styleId: tocStyleId?.(entry.level) ?? role.normal,
      tabStops: [{ positionTw: tabPositionTw, align: 'right', leader: 'dot' }],
      hyperlinkAnchor: entry.bookmark,
      runs: [
        { text: entry.text },
        { type: 'tab' },
        { type: 'field', instruction: `PAGEREF ${entry.bookmark} \\h`, result: '' }
      ]
    });
  }
  paragraphs.push({ fieldEnd: true });
  return paragraphs;
}

/**
 * 目录分级样式（v0.1.51）：TOC1 加粗，TOC2 左缩进 0.74cm，TOC3 左缩进 1.48cm。
 * 基于 Normal；模板已经自带同名 TOC 样式时不覆盖。
 */
const TOC_STYLE_SPECS: readonly DocxStyleSpec[] = [
  { styleId: 'TOC1', name: 'toc 1', basedOn: 'Normal', font: { bold: true } },
  { styleId: 'TOC2', name: 'toc 2', basedOn: 'Normal', leftIndentTw: 420 },
  { styleId: 'TOC3', name: 'toc 3', basedOn: 'Normal', leftIndentTw: 839 }
];

function withTocStyles(styles: DocxStyleSpec[]): DocxStyleSpec[] {
  const next = [...styles];
  for (const style of TOC_STYLE_SPECS) {
    if (next.some((candidate) => candidate.styleId === style.styleId)) continue;
    next.push({ ...style, ...(style.font ? { font: { ...style.font } } : {}) });
  }
  return next;
}

function safeTitle(value: string): string {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 80) || '未命名稿件';
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function warningOnce(warnings: PreflightIssue[], code: string, message: string): void {
  if (warnings.some((issue) => issue.code === code && issue.message === message)) return;
  warnings.push({ code, severity: 'warning', message });
}

/**
 * 模板里的注释位置（脚注 / 尾注）。
 *
 * 当前 TypesetProfile 还没有独立的注释设置字段；这里做一次防御性读取，
 * 模板将来若写入 `notes.placement` / `notes.defaultPlacement` 就能直接生效，
 * 没有时默认按「脚注」（页下注）导出。
 */
function templateNotePlacement(profile: TypesetProfile | null): NotePlacement | null {
  if (!profile) return null;
  const raw = (profile as unknown as { notes?: { placement?: unknown; defaultPlacement?: unknown } }).notes;
  const value = raw?.placement ?? raw?.defaultPlacement;
  return value === 'endnote' ? 'endnote' : value === 'footnote' ? 'footnote' : null;
}

/** 遍历正文块（含列表子项与引用块）。 */
function walkBlocks(blocks: readonly ManuscriptBlock[], visit: (block: ManuscriptBlock) => void): void {
  for (const block of blocks) {
    visit(block);
    if (block.type === 'list') {
      for (const item of block.items) {
        for (const child of item.children ?? []) walkBlocks([child], visit);
      }
    }
    if (block.type === 'quote') walkBlocks(block.blocks, visit);
  }
}

function inlineHasCitation(nodes: readonly InlineNode[]): boolean {
  return nodes.some((node) => node.type === 'citationCluster');
}

function blockHasCitation(block: ManuscriptBlock): boolean {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return inlineHasCitation(block.content);
    case 'list':
      return block.items.some(
        (item) => inlineHasCitation(item.content) || (item.children ?? []).some((child) => blockHasCitation(child))
      );
    case 'quote':
      return block.blocks.some((candidate) => blockHasCitation(candidate));
    case 'figure':
    case 'equation':
      return Boolean(block.caption && inlineHasCitation(block.caption.content));
    case 'table':
      return (
        Boolean(block.caption && inlineHasCitation(block.caption.content)) ||
        block.rows.some((row) => row.cells.some((cell) => inlineHasCitation(cell.content)))
      );
    default:
      return false;
  }
}

function collectUnsupported(manuscript: ManuscriptFile): PreflightIssue[] {
  const issues: PreflightIssue[] = [];
  const walk = (block: ManuscriptBlock): void => {
    const type = (block as { type: string }).type;
    if (!KNOWN_BLOCK_TYPES.has(type)) {
      issues.push({
        code: 'export.block-unsupported',
        severity: 'blocking',
        message: `当前导出不支持块类型「${type}」；请升级应用或移除该块。`,
        blockIds: [block.id]
      });
    }
    if (block.type === 'list') {
      for (const item of block.items) for (const child of item.children ?? []) walk(child);
    }
    if (block.type === 'quote') for (const child of block.blocks) walk(child);
  };
  for (const block of manuscript.body) walk(block);
  for (const note of Object.values(manuscript.notes)) for (const block of note.blocks) walk(block);
  return issues;
}

/**
 * 从 `studianda-asset://note-assets/<file>`（也兼容裸 `note-assets/<file>`）里取纯文件名。
 *
 * 返回 null 表示「不是 note-assets 引用」，交给后面的 dataDir 路径约定处理；
 * 返回 error 表示确实是 note-assets 引用但文件名不合法（分隔符 / `..` / 空名），必须拒绝。
 */
function noteAssetReference(fileName: string): { name?: string; error?: string } | null {
  const trimmed = fileName.trim();
  let relative: string | null = null;
  const scheme = /^studianda-asset:(?:[/\\]{1,3})?(.*)$/i.exec(trimmed);
  if (scheme) {
    const rest = scheme[1] ?? '';
    if (!/^note-assets[\\/]/i.test(rest)) return null;
    relative = rest.slice('note-assets'.length);
  } else if (/^note-assets[\\/]/i.test(trimmed)) {
    relative = trimmed.slice('note-assets'.length);
  }
  if (relative === null) return null;
  // 去掉 ?query / #hash，并按笔记引用约定最多解两层 URL 编码。
  let value = relative.replace(/^[\\/]+/, '').replace(/[?#].*$/, '');
  for (let depth = 0; depth < 2; depth += 1) {
    try {
      const decoded = decodeURIComponent(value);
      if (decoded === value) break;
      value = decoded;
    } catch {
      break;
    }
  }
  if (!value) return { error: `note-assets 图片文件名为空：${fileName}` };
  // 只允许 note-assets 目录下的纯文件名：分隔符 / 上跳 / 空字节一律拒绝，避免路径穿越。
  if (
    value.includes('\0') ||
    value.includes('..') ||
    value.includes('/') ||
    value.includes('\\') ||
    value !== path.basename(value)
  ) {
    return { error: `note-assets 图片只允许纯文件名：${fileName}` };
  }
  return { name: value };
}

/**
 * 找到图片资源：支持 data URL、note-assets 原图、dataDir 内相对路径（含 writings/<id>/assets 约定）。
 *
 * note-assets 的 `studianda-asset://note-assets/<file>` 指向 `<dataDir>/note-assets/<file>` 的
 * **原图**（应用内显示与导出均只用原图）；对导入的笔记图片不生成压缩预览/缩略图文件，原图缺失时给 warning 并按缺图处理。
 */
function resolveFigureImage(
  manuscript: ManuscriptFile,
  assetId: string,
  dataDir: string
): { image?: ResolvedFigureImage; warning?: string } {
  const asset = manuscript.assets.find((candidate) => candidate.id === assetId);
  if (!asset) return { warning: `图片资源不存在：${assetId}` };
  const fileName = asset.fileName.trim();
  if (!fileName) return { warning: `图片资源没有文件名：${assetId}` };

  // data URL：内容直接内嵌在稿件里（导入 / 粘贴的图片可能是这种形态）。
  if (fileName.startsWith('data:')) {
    const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(fileName);
    if (!match) return { warning: `图片 data URL 格式不合法：${assetId}` };
    const declaredMime = (match[1] || 'image/png').toLowerCase();
    const mime = IMAGE_MIME_BY_EXTENSION[declaredMime.replace(/^image\//, '')];
    if (!mime) return { warning: `图片格式暂不支持：${declaredMime}` };
    try {
      const payload = match[3] ?? '';
      const data = match[2] ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8');
      if (data.byteLength === 0) return { warning: `图片内容为空：${assetId}` };
      const dimensions = imageDimensions(data, mime);
      return {
        image: {
          data,
          mime,
          width: asset.width && asset.width > 0 ? asset.width : dimensions.width,
          height: asset.height && asset.height > 0 ? asset.height : dimensions.height,
          source: `data:${mime}`,
          fileName: `${assetId}.${imageExtensionForMime(mime)}`
        }
      };
    } catch {
      return { warning: `图片 data URL 解码失败：${assetId}` };
    }
  }

  /** 读取 dataDir 内的一个图片文件；读不到 / 不是受支持格式时返回 null，由调用方继续尝试。 */
  const readImageFile = (candidate: string): ResolvedFigureImage | null => {
    try {
      if (!existsSync(candidate) || !statSync(candidate).isFile()) return null;
      const data = readFileSync(candidate);
      if (data.byteLength === 0) return null;
      const extension = path.extname(candidate).slice(1).toLowerCase();
      const mime = IMAGE_MIME_BY_EXTENSION[extension] ?? (asset.mime || '').toLowerCase();
      if (!SUPPORTED_IMAGE_MIMES.has(mime)) return null;
      const dimensions = imageDimensions(data, mime);
      return {
        data,
        mime,
        width: asset.width && asset.width > 0 ? asset.width : dimensions.width,
        height: asset.height && asset.height > 0 ? asset.height : dimensions.height,
        source: candidate,
        fileName: path.basename(candidate)
      };
    } catch {
      return null;
    }
  };

  // note-assets：原图在 <dataDir>/note-assets/<file>；文件名经 basename 校验后才允许读。
  const noteAsset = noteAssetReference(fileName);
  if (noteAsset) {
    if (noteAsset.error || !noteAsset.name) {
      return { warning: noteAsset.error ?? `note-assets 图片文件名为空：${assetId}` };
    }
    const noteAssetDir = path.join(dataDir, 'note-assets');
    const original = path.join(noteAssetDir, noteAsset.name);
    if (insideDataDir(dataDir, original)) {
      const image = readImageFile(original);
      if (image) return { image };
    }
    // 原图缺失时不回退到 .preview.jpg：预览是重编码的显示缓存，可能不带原图的 AI 标注/元数据。
    // 宁可如实提示缺图并跳过，也不导出失去原始标识的缩略图。
    return { warning: `找不到图片文件：${fileName}` };
  }

  const candidates = new Set<string>();
  if (path.isAbsolute(fileName)) {
    candidates.add(path.resolve(fileName));
  } else {
    // 约定 1：<dataDir>/writings/<稿件 id>/assets/<文件名>
    // 兼容几种历史/试验目录，最终都限制在 dataDir 内，避免导出器读任意本机文件。
    candidates.add(path.resolve(dataDir, 'writings', manuscript.id, 'assets', fileName));
    candidates.add(path.resolve(dataDir, 'writings', manuscript.id, fileName));
    candidates.add(path.resolve(dataDir, 'writing-assets', fileName));
    candidates.add(path.resolve(dataDir, 'assets', fileName));
    candidates.add(path.resolve(dataDir, fileName));
  }
  for (const candidate of candidates) {
    if (!insideDataDir(dataDir, candidate)) continue;
    const image = readImageFile(candidate);
    if (image) return { image };
  }
  return { warning: `找不到图片文件：${fileName}` };
}

function insideDataDir(dataDir: string, candidate: string): boolean {
  const root = path.resolve(dataDir);
  const resolved = path.resolve(candidate);
  const relative = path.relative(root, resolved);
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function imageExtensionForMime(mime: string): string {
  const normalized = mime.toLowerCase();
  if (normalized === 'image/png') return 'png';
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'jpeg';
  if (normalized === 'image/gif') return 'gif';
  if (normalized === 'image/bmp' || normalized === 'image/x-ms-bmp') return 'bmp';
  if (normalized === 'image/tiff') return 'tiff';
  return 'png';
}

function readUInt32BE(data: Uint8Array, offset: number): number {
  return (
    ((data[offset]! << 24) | (data[offset + 1]! << 16) | (data[offset + 2]! << 8) | data[offset + 3]!) >>> 0
  );
}

function readInt32LE(data: Uint8Array, offset: number): number {
  return data[offset]! | (data[offset + 1]! << 8) | (data[offset + 2]! << 16) | (data[offset + 3]! << 24);
}

/** 读取图片像素尺寸：PNG / GIF / BMP / JPEG；损坏或未知格式按 4:3 兜底。 */
function imageDimensions(data: Uint8Array, mime: string): { width: number; height: number } {
  const fallback = { width: 640, height: 480 };
  try {
    if (data.length >= 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
      const width = readUInt32BE(data, 16);
      const height = readUInt32BE(data, 20);
      if (width > 0 && height > 0) return { width, height };
    }
    if (data.length >= 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) {
      const width = data[6]! | (data[7]! << 8);
      const height = data[8]! | (data[9]! << 8);
      if (width > 0 && height > 0) return { width, height };
    }
    if (data.length >= 26 && data[0] === 0x42 && data[1] === 0x4d) {
      const width = Math.abs(readInt32LE(data, 18));
      const height = Math.abs(readInt32LE(data, 22));
      if (width > 0 && height > 0) return { width, height };
    }
    if (mime === 'image/jpeg' || mime === 'image/jpg') {
      let offset = 2;
      while (offset + 9 < data.length) {
        if (data[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = data[offset + 1]!;
        // SOF0–SOF15（排除 DHT / JPG / DAC）里带真实宽高。
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          const height = (data[offset + 5]! << 8) | data[offset + 6]!;
          const width = (data[offset + 7]! << 8) | data[offset + 8]!;
          if (width > 0 && height > 0) return { width, height };
        }
        const length = (data[offset + 2]! << 8) | data[offset + 3]!;
        offset += 2 + Math.max(2, length);
      }
    }
  } catch {
    // 损坏图片按默认比例兜底，不影响导出。
  }
  return fallback;
}

/** Word 默认栏间距是 0.5 英寸 = 720 twips（`<w:cols w:num="N"/>` 不写 w:space 时）。 */
const COLUMN_GAP_TWIPS = 720;

function sectionContentWidthTwips(section: DocxSectionSpec): number {
  return Math.max(
    1,
    (section.pageSetup?.widthTw ?? 11906) -
      (section.pageSetup?.leftMarginTw ?? 1800) -
      (section.pageSetup?.rightMarginTw ?? 1800)
  );
}

function sectionContentHeightTwips(section: DocxSectionSpec): number {
  return Math.max(
    1,
    (section.pageSetup?.heightTw ?? 16838) -
      (section.pageSetup?.topMarginTw ?? 1440) -
      (section.pageSetup?.bottomMarginTw ?? 1440)
  );
}

/**
 * 本节一栏的可用宽度（twips）：单栏就是正文宽度；2/3 栏按等宽分栏扣掉默认栏间距。
 * 图片宽度以栏宽为 100%，避免整幅图溢出到下一栏。
 */
function sectionColumnWidthTwips(section: DocxSectionSpec): number {
  const columns = Math.min(3, Math.max(1, Math.round(section.columns ?? 1)));
  const total = sectionContentWidthTwips(section);
  if (columns <= 1) return total;
  return Math.max(1, Math.floor((total - COLUMN_GAP_TWIPS * (columns - 1)) / columns));
}

/**
 * 图片的显示宽高（EMU）：宽度按目标值，高度按 `ratio` 等比；
 * 超过正文高度时按高度封顶并反算宽度（与旧的 fitImage 行为一致，长图不溢出页面）。
 */
function fitImageSize(
  desiredWidthEmu: number,
  ratio: number,
  maxHeightEmu: number
): { widthEmu: number; heightEmu: number } {
  let widthEmu = Math.max(1, Math.round(desiredWidthEmu));
  let heightEmu = Math.max(1, Math.round(widthEmu / ratio));
  if (heightEmu > maxHeightEmu) {
    heightEmu = Math.max(1, Math.round(maxHeightEmu));
    widthEmu = Math.max(1, Math.round(heightEmu * ratio));
  }
  return { widthEmu, heightEmu };
}

type FigureCropSpec = { left: number; top: number; right: number; bottom: number };

/** 校验层已限制 0–0.45；这里再夹一次，避免手写 / 旧数据把 a:srcRect 写坏。 */
function normalizeFigureCrop(crop: unknown): FigureCropSpec | undefined {
  if (!crop || typeof crop !== 'object') return undefined;
  const raw = crop as Record<string, unknown>;
  const side = (value: unknown): number => {
    const number = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isFinite(number)) return 0;
    return Math.min(0.45, Math.max(0, number));
  };
  const out: FigureCropSpec = {
    left: side(raw.left),
    top: side(raw.top),
    right: side(raw.right),
    bottom: side(raw.bottom)
  };
  if (out.left === 0 && out.top === 0 && out.right === 0 && out.bottom === 0) return undefined;
  return out;
}

/**
 * 裁切后的有效像素比例：裁切不改变导出像素（只写 a:srcRect），
 * 但显示宽高要按保留下来的那一块原图算，否则图片会被拉伸。
 */
function figureAspectRatio(width: number, height: number, crop: FigureCropSpec | undefined): number {
  const visibleWidth = width > 0 ? width * (1 - (crop?.left ?? 0) - (crop?.right ?? 0)) : 0;
  const visibleHeight = height > 0 ? height * (1 - (crop?.top ?? 0) - (crop?.bottom ?? 0)) : 0;
  if (visibleWidth > 0 && visibleHeight > 0) return visibleWidth / visibleHeight;
  return width > 0 && height > 0 ? width / height : 4 / 3;
}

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
          return node.label || `[${node.kind}]`;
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

function tablePlainText(block: TableBlock): string {
  return block.rows
    .map((row) => row.cells.map((cell) => inlinePlainText(cell.content)).join(' | '))
    .join(' / ');
}

// ---------------------------------------------------------------- LaTeX → OMML

interface LatexToken {
  type: 'char' | 'command' | 'groupStart' | 'groupEnd' | 'sup' | 'sub';
  value: string;
}

const GREEK_LETTERS: Record<string, string> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  varpi: 'ϖ',
  rho: 'ρ',
  varrho: 'ϱ',
  sigma: 'σ',
  varsigma: 'ς',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'φ',
  varphi: 'ϕ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Upsilon: 'Υ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω'
};

const LATEX_SYMBOLS: Record<string, string> = {
  times: '×',
  cdot: '·',
  div: '÷',
  pm: '±',
  mp: '∓',
  le: '≤',
  leq: '≤',
  ge: '≥',
  geq: '≥',
  neq: '≠',
  ne: '≠',
  approx: '≈',
  equiv: '≡',
  sim: '∼',
  propto: '∝',
  infty: '∞',
  partial: '∂',
  nabla: '∇',
  to: '→',
  rightarrow: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  cdots: '⋯',
  ldots: '…',
  dots: '…',
  prime: '′',
  degree: '°',
  angle: '∠',
  perp: '⊥',
  parallel: '∥',
  forall: '∀',
  exists: '∃',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  supset: '⊃',
  cup: '∪',
  cap: '∩',
  emptyset: '∅',
  sum: '∑',
  prod: '∏',
  int: '∫',
  iint: '∬',
  oint: '∮',
  lim: 'lim',
  log: 'log',
  ln: 'ln',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  exp: 'exp',
  max: 'max',
  min: 'min'
};

const UPRIGHT_FUNCTIONS = new Set(['lim', 'log', 'ln', 'sin', 'cos', 'tan', 'exp', 'max', 'min']);

function tokenizeLatex(input: string): LatexToken[] {
  const tokens: LatexToken[] = [];
  let index = 0;
  while (index < input.length) {
    const char = input[index]!;
    if (char === '\\') {
      const next = index + 1;
      if (next >= input.length) break;
      if (/[A-Za-z]/.test(input[next]!)) {
        let end = next;
        while (end < input.length && /[A-Za-z]/.test(input[end]!)) end += 1;
        tokens.push({ type: 'command', value: input.slice(next, end) });
        index = end;
      } else {
        tokens.push({ type: 'command', value: input[next]! });
        index = next + 1;
      }
      continue;
    }
    if (char === '{') {
      tokens.push({ type: 'groupStart', value: char });
      index += 1;
      continue;
    }
    if (char === '}') {
      tokens.push({ type: 'groupEnd', value: char });
      index += 1;
      continue;
    }
    if (char === '^') {
      tokens.push({ type: 'sup', value: char });
      index += 1;
      continue;
    }
    if (char === '_') {
      tokens.push({ type: 'sub', value: char });
      index += 1;
      continue;
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    tokens.push({ type: 'char', value: char });
    index += 1;
  }
  return tokens;
}

function ommlRun(text: string, upright = false): string {
  if (!text) return '';
  const runPropsXml = upright ? '<m:rPr><m:nor/></m:rPr>' : '';
  return `<m:r>${runPropsXml}<m:t xml:space="preserve">${escapeXml(text)}</m:t></m:r>`;
}

/**
 * 常见 LaTeX 子集 → OMML。
 *
 * 支持：上下标、分式、根式、希腊字母、求和 / 积分、常用运算符、\left…\right 定界符、
 * \text / \mathrm / \mathbf / \operatorname。矩阵等环境会降级为「[矩阵]」并给出 warning。
 * 不支持的命令不会让导出失败，命令名会作为文字输出并记录 warning。
 */
class LatexToOmml {
  private position = 0;
  private readonly warnings: string[] = [];

  constructor(private readonly tokens: LatexToken[]) {}

  convert(): { omml: string; warnings: string[] } {
    const inner = this.parseExpression();
    return {
      omml: `<m:oMath>${inner || '<m:r><m:t></m:t></m:r>'}</m:oMath>`,
      warnings: this.warnings
    };
  }

  private parseExpression(): string {
    let output = '';
    while (this.position < this.tokens.length) {
      if (this.tokens[this.position]!.type === 'groupEnd') break;
      output += this.parseTerm();
    }
    return output;
  }

  private parseTerm(): string {
    let base = this.parseAtom();
    let superscript: string | null = null;
    let subscript: string | null = null;
    while (this.position < this.tokens.length) {
      const token = this.tokens[this.position]!;
      if (token.type === 'sup') {
        this.position += 1;
        superscript = this.parseScriptArgument();
      } else if (token.type === 'sub') {
        this.position += 1;
        subscript = this.parseScriptArgument();
      } else {
        break;
      }
    }
    if (!base) base = '<m:r><m:t></m:t></m:r>';
    if (superscript !== null && subscript !== null) {
      return `<m:sSubSup><m:e>${base}</m:e><m:sub>${subscript}</m:sub><m:sup>${superscript}</m:sup></m:sSubSup>`;
    }
    if (superscript !== null) return `<m:sSup><m:e>${base}</m:e><m:sup>${superscript}</m:sup></m:sSup>`;
    if (subscript !== null) return `<m:sSub><m:e>${base}</m:e><m:sub>${subscript}</m:sub></m:sSub>`;
    return base;
  }

  private parseScriptArgument(): string {
    const token = this.tokens[this.position];
    if (!token) return '';
    if (token.type === 'groupStart') {
      this.position += 1;
      const inner = this.parseExpression();
      this.expectGroupEnd();
      return inner;
    }
    return this.parseAtom();
  }

  private parseAtom(): string {
    const token = this.tokens[this.position];
    if (!token) return '';
    switch (token.type) {
      case 'groupStart': {
        this.position += 1;
        const inner = this.parseExpression();
        this.expectGroupEnd();
        return inner;
      }
      case 'groupEnd':
      case 'sup':
      case 'sub':
        this.position += 1;
        return '';
      case 'char':
        this.position += 1;
        return ommlRun(token.value);
      case 'command':
        return this.parseCommand();
    }
  }

  private parseCommand(): string {
    const name = this.tokens[this.position]!.value;
    this.position += 1;
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
      const numerator = this.parseArgument();
      const denominator = this.parseArgument();
      return `<m:f><m:num>${numerator}</m:num><m:den>${denominator}</m:den></m:f>`;
    }
    if (name === 'sqrt') {
      const degree = this.parseOptionalBracket();
      const radicand = this.parseArgument();
      if (degree) {
        return `<m:rad><m:radPr><m:degHide m:val="0"/></m:radPr><m:deg>${degree}</m:deg><m:e>${radicand}</m:e></m:rad>`;
      }
      return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${radicand}</m:e></m:rad>`;
    }
    if (
      name === 'text' ||
      name === 'textrm' ||
      name === 'mathrm' ||
      name === 'mathbf' ||
      name === 'mathit' ||
      name === 'mathbb' ||
      name === 'mathcal' ||
      name === 'mathfrak' ||
      name === 'operatorname'
    ) {
      return this.parseArgument();
    }
    if (name === 'left' || name === 'right') {
      const delimiter = this.tokens[this.position];
      if (delimiter && (delimiter.type === 'char' || delimiter.type === 'command')) {
        this.position += 1;
        const value =
          delimiter.type === 'command' ? (LATEX_SYMBOLS[delimiter.value] ?? delimiter.value) : delimiter.value;
        if (value === '.') return '';
        return ommlRun(value);
      }
      return '';
    }
    if (name === 'begin' || name === 'end') {
      this.parseArgument();
      this.warnings.push(`暂不支持 LaTeX 环境 \\${name}`);
      return ommlRun('[矩阵]');
    }
    if (name === 'quad' || name === 'qquad' || name === ',' || name === ';' || name === ':' || name === ' ') {
      return ommlRun(' ');
    }
    if (name === '\\') return ommlRun(' ');
    const greek = GREEK_LETTERS[name];
    if (greek) return ommlRun(greek);
    const symbol = LATEX_SYMBOLS[name];
    if (symbol) return ommlRun(symbol, UPRIGHT_FUNCTIONS.has(name));
    this.warnings.push(`暂不支持 LaTeX 命令 \\${name}`);
    return ommlRun(name);
  }

  private parseArgument(): string {
    const token = this.tokens[this.position];
    if (!token) return '';
    if (token.type === 'groupStart') {
      this.position += 1;
      const inner = this.parseExpression();
      this.expectGroupEnd();
      return inner;
    }
    return this.parseAtom();
  }

  private parseOptionalBracket(): string {
    const token = this.tokens[this.position];
    if (!token || token.type !== 'char' || token.value !== '[') return '';
    this.position += 1;
    let output = '';
    while (this.position < this.tokens.length) {
      const current = this.tokens[this.position]!;
      if (current.type === 'char' && current.value === ']') {
        this.position += 1;
        break;
      }
      output += this.parseTerm();
    }
    return output;
  }

  private expectGroupEnd(): void {
    if (this.tokens[this.position]?.type === 'groupEnd') {
      this.position += 1;
    } else {
      this.warnings.push('LaTeX 花括号不匹配');
    }
  }
}

function latexToOmml(latex: string): { omml: string; warnings: string[] } {
  return new LatexToOmml(tokenizeLatex(latex)).convert();
}

/** 优先使用稿件里的 OMML；否则把 LaTeX 子集转成 OMML；都不行时返回文字占位。 */
function equationOmml(block: EquationBlock): {
  omml: string | null;
  fallback: string;
  warnings: ExportWarning[];
} {
  const warnings: ExportWarning[] = [];
  const rawOmml = block.omml?.trim();
  if (rawOmml) {
    const start = rawOmml.indexOf('<m:oMath');
    if (start >= 0) {
      const end = rawOmml.lastIndexOf('</m:oMath>');
      if (end > start) {
        return { omml: rawOmml.slice(start, end + '</m:oMath>'.length), fallback: '', warnings };
      }
    }
    if (rawOmml.startsWith('<math')) {
      warnings.push({ code: 'export.equation-mathml-text', message: 'MathML 公式暂未转换为 OMML，已按文本占位导出。' });
    } else {
      warnings.push({ code: 'export.equation-omml-invalid', message: '公式的 OMML 结构无法识别，已降级为文本。' });
    }
  }
  const latex = block.latex?.trim();
  if (latex) {
    try {
      const converted = latexToOmml(latex);
      if (converted.warnings.length > 0) {
        warnings.push({
          code: 'export.equation-partial',
          message: `公式含暂不支持的 LaTeX 写法：${converted.warnings.join('；')}；已按近似 OMML 导出。`
        });
      }
      return { omml: converted.omml, fallback: '', warnings };
    } catch (error) {
      warnings.push({
        code: 'export.equation-convert-failed',
        message: `公式转换失败：${error instanceof Error ? error.message : '未知错误'}；已降级为文本。`
      });
    }
  }
  return { omml: null, fallback: latex ? `[公式: ${latex}]` : '[公式]', warnings };
}

/** 收集「能导出但保真度有限」的 warning；preflight 与导出共用同一套判断。 */
function collectExportWarnings(
  manuscript: ManuscriptFile,
  context: DocxExportContext,
  profile: TypesetProfile | null,
  templateHeaderFooter: TemplateHeaderFooterInfo | null = null
): PreflightIssue[] {
  const warnings: PreflightIssue[] = [];
  const add = (code: string, message: string): void => warningOnce(warnings, code, message);
  const placement = templateNotePlacement(profile) ?? 'footnote';
  const placementLabel = placement === 'endnote' ? '尾注（文末）' : '脚注（页下）';
  let noteHasCitation = false;
  for (const note of Object.values(manuscript.notes)) {
    if (note.kind === 'note') {
      add('export.note-default-placement', `注释未指定页下 / 文末，已按${placementLabel}导出。`);
    }
    for (const block of note.blocks) {
      if (blockHasCitation(block)) noteHasCitation = true;
      if (block.type === 'table') {
        add('export.note-table-text', '注释里的表格暂不支持导出为表格，已按文字导出。');
      }
      if (block.type === 'figure') {
        add('export.note-figure-text', '注释里的图片暂不支持导出为图片，已按文字导出。');
      }
      if (block.type === 'equation') {
        add('export.note-equation-text', '注释里的公式暂不支持导出为 OMML，已按文字导出。');
      }
      if (block.type === 'pageBreak') {
        add('export.note-pagebreak-ignored', '注释里的分页符已忽略。');
      }
      if (block.type === 'bibliography') {
        add('export.note-bibliography-text', '注释里的参考文献块已按文字导出。');
      }
    }
  }
  if (noteHasCitation) {
    add('export.note-citation-text', '注释里的引文已按渲染后的纯文字导出，尚未链接到文献库。');
  }
  // ---- v0.1.50 版面（目录 / 分栏 / 页眉页脚）与批注修订：只给 warning，不阻断导出。 ----
  const layout = manuscriptLayout(manuscript);
  const resolved = resolveLayout(manuscript, profile, templateHeaderFooter);
  // v0.1.51 多节 / 奇偶页 · 首页不同 / 目录分级的参数校验：非法参数只给 warning，绝不阻断。
  for (const item of resolved.warnings) add(item.code, item.message);
  if (layout.toc !== undefined && !isPlainRecord(layout.toc)) {
    add('export.layout-invalid', 'settings.layout.toc 必须是对象，已忽略。');
  } else if (
    isPlainRecord(layout.toc) &&
    layout.toc.levels !== undefined &&
    layout.toc.levels !== 1 &&
    layout.toc.levels !== 2 &&
    layout.toc.levels !== 3
  ) {
    add('export.layout-invalid', 'settings.layout.toc.levels 只能是 1 / 2 / 3，已按 3 级导出。');
  }
  // 模板优先时稿件分栏会被忽略：由 export.template-priority 统一提示，不再说「已按稿件导出」。
  if (
    resolved.priority === 'manuscript' &&
    resolved.explicitColumns !== null &&
    resolved.templateColumns !== null &&
    resolved.explicitColumns !== resolved.templateColumns
  ) {
    add(
      'export.columns-conflict',
      `模板规定${columnLabel(resolved.templateColumns)}，稿件要求${columnLabel(resolved.explicitColumns)}，已按稿件导出。`
    );
  }
  const tocPlan = buildTocPlan(manuscript, layout);
  if (tocPlan) {
    if (tocPlan.entries.length === 0) {
      add('export.toc-empty', '目录域已导出，但正文没有可收集的标题；在 Word 里更新域后目录为空。');
    }
    if (tocPlan.staticEntries) {
      add(
        'export.toc-static-placeholder',
        '目录已写出静态目录项；页码来自 PAGEREF 域，需在 Word 里更新域后显示，导出时不写死页码。'
      );
    } else {
      add('export.toc-field', '目录已导出为 Word 目录域（TOC）；条目与页码需在 Word 里右键「更新域」后生成。');
    }
  }
  let hasRevisionMark = false;
  if (resolved.headerFromDefault) {
    add('export.header-default', `未提供页眉文字，已按默认把稿件标题「${manuscript.meta.title}」放进页眉。`);
  }
  const scanBlock = (block: ManuscriptBlock, inNote: boolean): void => {
    if (inNote && block.comments && block.comments.length > 0) {
      add('export.comment-note-ignored', '注释里的批注暂不支持导出，已忽略。');
    }
    // 批注要挂在段落上：没有表题的空表块导出后只有 w:tbl，没有可挂批注的段落。
    if (!inNote && block.comments && block.comments.length > 0 && block.type === 'table' && !block.caption) {
      add('export.comment-anchor-missing', `块「${block.id}」的批注没有可挂的段落，批注未导出。`);
    }
    const inlineNodes: InlineNode[] = [];
    if (block.type === 'heading' || block.type === 'paragraph') inlineNodes.push(...block.content);
    if (block.type === 'list') {
      for (const item of block.items) {
        inlineNodes.push(...item.content);
        for (const child of item.children ?? []) scanBlock(child, inNote);
      }
    }
    if (block.type === 'table') {
      if (block.caption) inlineNodes.push(...block.caption.content);
      for (const row of block.rows) for (const cell of row.cells) inlineNodes.push(...cell.content);
    }
    if (block.type === 'figure' && block.caption) inlineNodes.push(...block.caption.content);
    if (block.type === 'equation' && block.caption) inlineNodes.push(...block.caption.content);
    if (
      inlineNodes.some(
        (node) => node.type === 'text' && (node.revision === 'insert' || node.revision === 'delete')
      )
    ) {
      hasRevisionMark = true;
    }
  };
  for (const block of manuscript.body) scanBlock(block, false);
  for (const note of Object.values(manuscript.notes)) for (const block of note.blocks) scanBlock(block, true);
  if (hasRevisionMark) {
    add('export.revisions-marked', '稿件含修订标记：已按 Word 修订（w:ins / w:del）导出，打开后显示为未接受的修订。');
  }
  const visit = (block: ManuscriptBlock): void => {
    if (block.type === 'figure') {
      const resolved = resolveFigureImage(manuscript, block.assetId, context.dataDir);
      if (resolved.image) {
        if (resolved.warning) {
          add('export.figure-missing', resolved.warning);
        }
      } else {
        add('export.figure-missing', `图片资源不可用，已按文字占位导出：${resolved.warning ?? block.assetId}`);
      }
    }
    if (block.type === 'equation') {
      const converted = equationOmml(block);
      for (const warning of converted.warnings) add(warning.code, warning.message);
      if (!converted.omml) add('export.equation-text', '公式未能转换为 Word 公式，已按居中的等宽文本导出。');
    }
    if (block.type === 'table' && block.rows.length === 0) {
      add('export.table-empty', '表格没有行，已按空表格导出。');
    }
  };
  walkBlocks(manuscript.body, visit);
  for (const note of Object.values(manuscript.notes)) walkBlocks(note.blocks, visit);
  return warnings;
}

function resolveTemplate(manuscript: ManuscriptFile, dataDir: string): {
  profile: TypesetProfile | null;
  /** 模板原件的页眉页脚文字 / 奇偶页 · 首页设置；读不出时为 null。 */
  headerFooter: TemplateHeaderFooterInfo | null;
  /** 模板原件的字节（导出时做保真合并用）；读不出时为 null。 */
  bytes: Uint8Array | null;
  /** 模板保真合并可行性（见 template-merge.ts）；没有模板时为 null。 */
  mergePlan: TemplateMergePlan | null;
  issues: PreflightIssue[];
} {
  const templateId = manuscript.settings.typeset.templateId;
  if (!templateId) return { profile: null, headerFooter: null, bytes: null, mergePlan: null, issues: [] };
  try {
    const manifest = getTypesetTemplate(dataDir, templateId);
    const file = typesetTemplateFile(dataDir, templateId);
    if (!manifest || !file || !existsSync(file)) {
      return {
        profile: null,
        headerFooter: null,
        bytes: null,
        mergePlan: null,
        issues: [{ code: 'template.missing', severity: 'blocking', message: `排版模板不存在或原件缺失：${templateId}` }]
      };
    }
    // 模板原件只读一次：页眉页脚与保真合并可行性都挂在返回值上，预检 / 导出复用。
    const bytes = readFileSync(file);
    const headerFooter = readTemplateHeaderFooter(file);
    const mergePlan = inspectTemplateMerge(bytes);
    return {
      profile: extractTypesetProfile([{ path: file, kind: 'template' }]),
      headerFooter,
      bytes,
      mergePlan,
      issues: []
    };
  } catch (error) {
    return {
      profile: null,
      headerFooter: null,
      bytes: null,
      mergePlan: null,
      issues: [
        {
          code: 'template.unreadable',
          severity: 'blocking',
          message: `无法读取排版模板：${error instanceof Error ? error.message : '未知错误'}`
        }
      ]
    };
  }
}

export function preflightManuscript(manuscriptInput: unknown, context: DocxExportContext): PreflightReport {
  let manuscript: ManuscriptFile;
  try {
    manuscript = validateManuscript(manuscriptInput);
  } catch (error) {
    return {
      ok: false,
      issues: [
        {
          code: 'schema.invalid',
          severity: 'blocking',
          message: error instanceof Error ? error.message : '稿件结构不合法'
        }
      ],
      templateId: null,
      styleId: ''
    };
  }
  const issues: PreflightIssue[] = [];
  if (manuscript.meta.authors.length === 0) {
    issues.push({ code: 'meta.authors-missing', severity: 'warning', message: '稿件没有作者信息；导出后可继续在 Word 里补全。' });
  }
  if (manuscript.meta.abstracts.every((item) => item.paragraphs.length === 0)) {
    issues.push({ code: 'meta.abstract-missing', severity: 'warning', message: '稿件没有摘要内容。' });
  }
  const template = resolveTemplate(manuscript, context.dataDir);
  issues.push(...template.issues);
  let render;
  try {
    render = renderManuscript(manuscript, {
      documents: context.documents,
      journalAbbreviations: context.journalAbbreviations
    });
  } catch (error) {
    issues.push({ code: 'citation.render-failed', severity: 'blocking', message: error instanceof Error ? error.message : '引用渲染失败' });
  }
  if (render) {
    for (const missing of render.missingDocumentIds) {
      issues.push({ code: 'citation.document-missing', severity: 'blocking', message: `引文引用了文献库中不存在的文献：${missing}` });
    }
    const hasBibliographyBlock = manuscript.body.some((block) => block.type === 'bibliography');
    if (!hasBibliographyBlock && render.clusters.length > 0) {
      issues.push({ code: 'bibliography.missing', severity: 'blocking', message: '正文有引文，但稿件里没有参考文献表位置。请重新创建稿件或添加参考文献块。' });
    }
    const warnedAnalytic = new Set<string>();
    for (const cluster of collectCitationClusters(manuscript)) {
      for (const item of cluster.items) {
        if (!item.part) continue;
        const doc = context.documents.get(item.documentId);
        const bookHasAuthor =
          (doc?.creators ?? []).some((creator) => creator.role === 'author') ||
          Boolean(doc?.author?.trim());
        const analyticHasAuthor =
          item.part.authors !== undefined ? item.part.authors.length > 0 : bookHasAuthor;
        const key = `${item.documentId}|${item.part.title}`;
        if (!analyticHasAuthor && !warnedAnalytic.has(`author:${key}`)) {
          warnedAnalytic.add(`author:${key}`);
          issues.push({
            code: 'citation.analytic-author-missing',
            severity: 'warning',
            message: `析出文献《${item.part.title}》没有填写析出作者，参考文献将以题名开头。`
          });
        }
        if (!item.part.pageRange?.trim() && !warnedAnalytic.has(`pages:${key}`)) {
          warnedAnalytic.add(`pages:${key}`);
          issues.push({
            code: 'citation.analytic-pages-missing',
            severity: 'warning',
            message: `析出文献《${item.part.title}》没有填写析出起止页，参考文献表会缺少析出页码。`
          });
        }
      }
    }
  }
  // 富内容（表格 / 图片 / 公式 / 分页 / 注释）现在都真正导出；只有未知块类型仍阻断。
  issues.push(...collectUnsupported(manuscript));
  issues.push(...collectExportWarnings(manuscript, context, template.profile, template.headerFooter));
  if (template.profile) {
    for (const warning of template.profile.warnings) {
      issues.push({ code: 'template.warning', severity: 'warning', message: warning });
    }
    const plan = template.mergePlan;
    const sectionCount = plan?.sectionCount ?? template.headerFooter?.sectionCount ?? 0;
    // 保真合并只在「模板顶层段落里有 {{正文}} 占位符」时启用；否则沿用旧文案（输出逐字节兼容）。
    let fidelityMessage: string;
    if (plan?.mergeable) {
      const sectionText =
        sectionCount > 1 ? `模板原件有 ${sectionCount} 节` : sectionCount === 1 ? '模板原件有 1 节' : '模板原件';
      fidelityMessage =
        `${sectionText}，已启用模板保真合并：正文写入模板的 {{正文}} 占位处；` +
        `封面${plan.hasMedia ? '、封面图片' : ''}、目录、分节位置与页眉页脚关系沿用模板原件；` +
        '生成正文引用的样式按 styleId 补入模板，图片与脚注 / 尾注 / 批注按新关系合并。' +
        '生成正文若声明了多节，其分节符会降级为分页符（模板自身的分节不受影响）。';
    } else if (plan?.placeholderFound || plan?.placeholderNested) {
      fidelityMessage =
        `模板里有 {{正文}} 占位符，但${plan.reason ?? '无法定位到顶层段落'}；` +
        '已回退为按模板样式与页面设置重建正文，模板原件里的封面图片与逐节位置不会复制，导出后请在 Word 中核对。';
    } else {
      fidelityMessage =
        sectionCount > 1
          ? `模板原件有 ${sectionCount} 节；导出按稿件的节设置重建正文，只复制了模板的页眉页脚文字与页面设置，未复制模板的封面图片与逐节位置（稿件可在 settings.layout.sections / headerFooter 里显式声明多节与奇偶页 / 首页页眉页脚），导出后请在 Word 中核对。`
          : sectionCount === 1
            ? '模板原件有 1 节；模板的页眉页脚文字已复制，版式按稿件重建；模板原件里的封面图片与逐节样式不会自动复制，导出后请在 Word 中核对。'
            : '当前导出按模板的样式与页面设置生成新文档；模板原件里的封面图片与多节版式没有自动复制（稿件可在 settings.layout.sections / headerFooter 里显式声明多节与奇偶页 / 首页页眉页脚），导出后请在 Word 中核对。';
      fidelityMessage +=
        ' 如需保真复制封面图片与逐节位置：请在模板正文开始处放一个只含 {{正文}} 的段落，重新导入模板后再导出。';
    }
    issues.push({
      code: 'template.partial-fidelity',
      severity: 'warning',
      message: fidelityMessage
    });
  }
  return {
    ok: !issues.some((issue) => issue.severity === 'blocking'),
    issues,
    templateId: manuscript.settings.typeset.templateId,
    styleId: manuscript.settings.citation.styleId
  };
}

/** 只给文字 run 加粗 / 斜体；图片、公式、分页、注释引用原样保留。 */
function mapTextRuns(runs: readonly DocxRunSpec[], update: { bold?: boolean; italic?: boolean }): DocxRunSpec[] {
  return runs.map((run) =>
    run.type === undefined || run.type === 'text' ? { ...run, ...update } : run
  );
}

// ---------------------------------------------------------------- 参考文献分组（v0.1.53）

type BibliographyEntry = RenderedManuscriptBibliographyEntry;

interface BibliographyGroupPlan {
  title: string;
  entries: BibliographyEntry[];
}

/** 读取 `settings.bibliography`；非对象按未设置处理（不阻断导出）。 */
function manuscriptBibliography(manuscript: ManuscriptFile): ManuscriptBibliographySettings | null {
  const raw: unknown = manuscript.settings.bibliography;
  return isPlainRecord(raw) ? (raw as unknown as ManuscriptBibliographySettings) : null;
}

/** 只保留非空字符串，去掉首尾空白（手写 JSON / 旧数据防御）。 */
function normalizedStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** 自定义分组：按数组顺序保留合法项；缺 id / title 的项忽略。 */
function customBibliographyGroups(settings: ManuscriptBibliographySettings): ManuscriptBibliographyGroup[] {
  if (!Array.isArray(settings.groups)) return [];
  const groups: ManuscriptBibliographyGroup[] = [];
  for (const raw of settings.groups) {
    if (!isPlainRecord(raw)) continue;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title) continue;
    groups.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `group-${groups.length + 1}`,
      title,
      ...(raw.kinds !== undefined ? { kinds: normalizedStringList(raw.kinds) } : {}),
      ...(raw.documentIds !== undefined ? { documentIds: normalizedStringList(raw.documentIds) } : {})
    });
  }
  return groups;
}

type BibliographyTypeGroup = 'book' | 'article-journal' | 'other';

/**
 * 文献类型归一：兼容 CSL 类型（book / article-journal）、Zotero itemType（book / journalArticle）
 * 与文献库粗分类（book / paper）。其余（thesis / conferencePaper / 空…）归「其他」。
 */
function bibliographyTypeGroup(kind: string | undefined): BibliographyTypeGroup {
  const value = (kind ?? '').trim().toLowerCase();
  if (value === 'book') return 'book';
  if (
    value === 'article-journal' ||
    value === 'journalarticle' ||
    value === 'journal-article' ||
    value === 'article' ||
    value === 'paper'
  ) {
    return 'article-journal';
  }
  return 'other';
}

const BIBLIOGRAPHY_LANGUAGE_GROUPS: ReadonlyArray<{
  title: string;
  matches: (entry: BibliographyEntry) => boolean;
}> = [
  { title: '中文文献', matches: (entry) => entry.language === 'zh' },
  { title: '外文文献', matches: (entry) => entry.language !== 'zh' }
];

const BIBLIOGRAPHY_TYPE_GROUPS: ReadonlyArray<{ title: string; group: BibliographyTypeGroup }> = [
  { title: '著作', group: 'book' },
  { title: '期刊论文', group: 'article-journal' },
  { title: '其他', group: 'other' }
];

/**
 * 参考文献分组计划。
 *
 * 返回 null 表示「不分组」：调用方照旧输出标题段 + 每个条目一段，旧稿件输出逐字节一致。
 * - 自定义 `groups` 优先：按数组顺序，条目命中任一 `documentIds` 或 `kinds` 即归入该组
 *   （先命中先归属）；都没命中的条目落到最后「其他」。
 *   v0.1.57 拖拽语义：显式指定（documentIds）优先于类型匹配——用户在稿纸里把条目拖进
 *   某个分组后，即使别的分组按类型也能命中，也不能把条目拉回去。
 *   与稿纸预览一致：声明的自定义分组即使暂时没有条目也输出标题。
 * - `groupBy: 'language'`：中文文献 / 外文文献；`groupBy: 'type'`：著作 / 期刊论文 / 其他；
 *   空组不输出，组内条目保持 CSL 渲染出的原有顺序。
 */
function planBibliographyGroups(
  entries: readonly BibliographyEntry[],
  settings: ManuscriptBibliographySettings | null
): BibliographyGroupPlan[] | null {
  if (!settings) return null;
  const custom = customBibliographyGroups(settings);
  if (custom.length > 0) {
    const buckets = custom.map((group) => ({
      title: group.title,
      kinds: new Set(normalizedStringList(group.kinds).map((kind) => kind.toLowerCase())),
      documentIds: new Set(normalizedStringList(group.documentIds)),
      entries: [] as BibliographyEntry[]
    }));
    const unmatched: BibliographyEntry[] = [];
    for (const entry of entries) {
      const explicit = buckets.findIndex(
        (candidate) =>
          candidate.documentIds.size > 0 &&
          entry.documentIds.some((id) => candidate.documentIds.has(id))
      );
      if (explicit >= 0) {
        buckets[explicit]!.entries.push(entry);
        continue;
      }
      const bucket = buckets.find((candidate) => {
        // kinds / documentIds 空或未给 = 不限（shared 类型约定），两者都空即「其余」这类兜底组。
        if (candidate.kinds.size === 0 && candidate.documentIds.size === 0) return true;
        return (
          candidate.kinds.size > 0 &&
          typeof entry.kind === 'string' &&
          candidate.kinds.has(entry.kind.trim().toLowerCase())
        );
      });
      if (bucket) bucket.entries.push(entry);
      else unmatched.push(entry);
    }
    const plan: BibliographyGroupPlan[] = buckets.map((bucket) => ({
      title: bucket.title,
      entries: bucket.entries
    }));
    if (unmatched.length > 0) plan.push({ title: '其他', entries: unmatched });
    return plan;
  }
  if (settings.groupBy === 'language') {
    return BIBLIOGRAPHY_LANGUAGE_GROUPS.map((group) => ({
      title: group.title,
      entries: entries.filter((entry) => group.matches(entry))
    })).filter((group) => group.entries.length > 0);
  }
  if (settings.groupBy === 'type') {
    return BIBLIOGRAPHY_TYPE_GROUPS.map((group) => ({
      title: group.title,
      entries: entries.filter((entry) => bibliographyTypeGroup(entry.kind) === group.group)
    })).filter((group) => group.entries.length > 0);
  }
  return null;
}

const CHINESE_NUMERALS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

/** 分组标题编号（1–99）：一、二…；更大则退回阿拉伯数字，避免编造生僻写法。 */
function chineseGroupNumber(value: number): string {
  if (!Number.isInteger(value) || value <= 0) return String(value);
  if (value < 10) return CHINESE_NUMERALS[value]!;
  if (value === 10) return '十';
  if (value < 20) return `十${CHINESE_NUMERALS[value - 10]!}`;
  if (value < 100) {
    const tens = Math.floor(value / 10);
    const ones = value % 10;
    return `${CHINESE_NUMERALS[tens]!}十${ones > 0 ? CHINESE_NUMERALS[ones]! : ''}`;
  }
  return String(value);
}

/**
 * 分组标题段：普通段落（正文字体）+ run 直接格式（加粗 / 字号 / 对齐）。
 *
 * 刻意不套 `bibliographyHeading` 角色样式：模板里的「参考文献」大标题样式会把分组标题
 * 也变成一级标题，反而破坏层级；分组编号在每个参考文献块内从 1 开始独立计数。
 */
function bibliographyGroupHeading(
  title: string,
  index: number,
  heading: ManuscriptBibliographySettings['heading'],
  role: ExportRoleStyles
): DocxParagraphSpec {
  const numbering = heading?.numbering;
  const prefix =
    numbering === 'chinese' ? `${chineseGroupNumber(index + 1)}、` : numbering === 'arabic' ? `${index + 1}. ` : '';
  const run: DocxTextRunSpec = { text: `${prefix}${title}` };
  if (heading?.bold === true) run.bold = true;
  if (typeof heading?.sizePt === 'number' && Number.isFinite(heading.sizePt) && heading.sizePt > 0) {
    run.sizePt = heading.sizePt;
  }
  return {
    styleId: role.normal,
    align: heading?.align ?? 'left',
    runs: [run]
  };
}

interface RunsFromInlineOptions {
  inNote?: boolean;
  noteRegistry?: ReadonlyMap<string, NoteRegistryEntry>;
}

function runsFromInline(
  nodes: readonly InlineNode[],
  clusters: Map<string, { text: string; html: string }>,
  warnings: PreflightIssue[],
  options: RunsFromInlineOptions = {}
): DocxRunSpec[] {
  const runs: DocxRunSpec[] = [];
  const pushText = (text: string, flags: Partial<DocxTextRunSpec> = {}): void => {
    if (!text) return;
    runs.push({ text, ...flags });
  };
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        pushText(node.text, {
          ...(node.marks?.includes('strong') ? { bold: true } : {}),
          ...(node.marks?.includes('em') ? { italic: true } : {}),
          ...(node.marks?.includes('sup') ? { superscript: true } : {}),
          ...(node.marks?.includes('sub') ? { subscript: true } : {}),
          ...(node.marks?.includes('underline') ? { underline: true } : {}),
          ...(node.marks?.includes('strike') ? { strike: true } : {}),
          // 修订标记（v0.1.50 可选）：insert → w:ins，delete → w:del + w:delText。
          ...(node.revision === 'insert' || node.revision === 'delete' ? { revision: node.revision } : {}),
          ...(node.revisionAuthor?.trim() ? { revisionAuthor: node.revisionAuthor.trim() } : {}),
          ...(node.revisionDate?.trim() ? { revisionDate: node.revisionDate.trim() } : {})
        });
        break;
      case 'citationCluster': {
        const rendered = clusters.get(node.id);
        if (!rendered) {
          pushText('[?]');
          break;
        }
        const superscript = /^\s*<sup>[\s\S]*<\/sup>\s*$/.test(rendered.html);
        pushText(rendered.text, superscript ? { superscript: true } : {});
        if (options.inNote) {
          warningOnce(warnings, 'export.note-citation-text', '注释里的引文已按渲染后的纯文字导出，尚未链接到文献库。');
        }
        break;
      }
      case 'link':
        pushText(node.text);
        break;
      case 'crossRef':
        pushText(node.label || `[${node.kind}]`);
        break;
      case 'noteRef': {
        const entry = options.noteRegistry?.get(node.noteId);
        if (entry) {
          runs.push({ type: 'noteReference', noteId: entry.wordId, noteKind: entry.kind });
        } else {
          pushText(`[注: ${node.noteId}]`);
          warningOnce(warnings, 'export.note-missing', `注释引用指向不存在的注释：${node.noteId}`);
        }
        break;
      }
      case 'inlineMath': {
        if (node.latex?.trim()) {
          try {
            const converted = latexToOmml(node.latex);
            if (converted.warnings.length > 0) {
              warningOnce(
                warnings,
                'export.inline-math-partial',
                `行内公式含暂不支持的 LaTeX 写法：${converted.warnings.join('；')}；已按近似 OMML 导出。`
              );
            }
            runs.push({ type: 'math', omml: converted.omml });
          } catch {
            pushText(node.latex);
            warningOnce(warnings, 'export.inline-math-text', '行内公式转换失败，已按原文导出。');
          }
        } else {
          pushText('[公式]');
          warningOnce(warnings, 'export.inline-math-text', '行内公式缺少 LaTeX 源，已按占位文字导出。');
        }
        break;
      }
    }
  }
  return runs;
}

function buildNoteRegistry(manuscript: ManuscriptFile, defaultPlacement: NotePlacement): Map<string, NoteRegistryEntry> {
  const registry = new Map<string, NoteRegistryEntry>();
  let footnoteId = 1;
  let endnoteId = 1;
  for (const [noteId, note] of Object.entries(manuscript.notes)) {
    const kind: NotePlacement =
      note.kind === 'endnote' ? 'endnote' : note.kind === 'footnote' ? 'footnote' : defaultPlacement;
    registry.set(noteId, {
      noteId,
      kind,
      wordId: kind === 'endnote' ? endnoteId++ : footnoteId++
    });
  }
  return registry;
}

export function exportManuscriptDocx(
  manuscriptInput: unknown,
  options: DocxExportOptions
): ExportManuscriptResult {
  const manuscript = validateManuscript(manuscriptInput);
  const preflight = preflightManuscript(manuscript, options);
  if (!preflight.ok) {
    const error = new Error(preflight.issues.filter((issue) => issue.severity === 'blocking').map((issue) => issue.message).join('\n'));
    (error as Error & { issues?: PreflightIssue[] }).issues = preflight.issues;
    throw error;
  }

  const templateId = manuscript.settings.typeset.templateId;
  const template = resolveTemplate(manuscript, options.dataDir);
  let styles: DocxStyleSpec[];
  const layout = manuscriptLayout(manuscript);
  if (template.profile) {
    styles = withRequiredStyles(profileDocxStyles(template.profile), true);
  } else {
    styles = withRequiredStyles([], false);
  }
  // 分节 / 页眉页脚 / 分栏：稿件显式 > 模板 > 默认。
  const resolvedLayout = resolveLayout(manuscript, template.profile, template.headerFooter);
  const section = resolvedLayout.section;
  // 目录域（可选）：把标题书签与目录段落都提前算出来。
  const tocPlan = buildTocPlan(manuscript, layout);
  // 目录分级样式 TOC1/TOC2/TOC3：只在启用了目录域时补进样式表（旧稿件样式不变）。
  if (tocPlan) styles = withTocStyles(styles);
  const tocBookmarks = new Map<string, string>();
  for (const entry of tocPlan?.entries ?? []) tocBookmarks.set(entry.blockId, entry.bookmark);
  const warnings = preflight.issues.filter((issue) => issue.severity !== 'blocking');
  // 原生稿件导出不写 AI 标识/AIGC 元数据；若本稿 AI 使用账本有有效记录，
  // 必须明确提醒作者另行导出并提交「AI 使用声明」（提醒只在返回值中，不写进 DOCX）。
  try {
    const ledger = readAiLedger(options.dataDir, manuscript.id);
    const activeCount = ledger.events.filter((event) => event.status === 'active').length;
    if (activeCount > 0) {
      warningOnce(
        warnings,
        'export.ai-statement-reminder',
        '本稿 AI 使用账本有 ' + activeCount + ' 条有效记录。此次导出的稿件本身不写 AI 标识或 AIGC 元数据；请同时导出并提交「AI 使用声明」，并核对声明内容。'
      );
    }
  } catch (error) {
    warningOnce(
      warnings,
      'export.ai-ledger-unreadable',
      '无法读取本稿 AI 使用账本（' + (error instanceof Error ? error.message : String(error)) + '）；未能确认是否需要随稿提交 AI 使用声明，请自行核对。'
    );
  }
  const role = exportRoleStyles(styles);
  const styleIds = new Set(styles.map((style) => style.styleId));
  const headingStyleId = (level: number): string => {
    const id = `Heading${level}`;
    if (styleIds.has(id)) return id;
    for (let candidate = level - 1; candidate >= 1; candidate -= 1) {
      if (styleIds.has(`Heading${candidate}`)) {
        warnings.push({
          code: 'template.heading-style-missing',
          severity: 'warning',
          message: `模板未定义标题 ${level}，该级标题已按模板的标题 ${candidate} 样式导出。`
        });
        return `Heading${candidate}`;
      }
    }
    warnings.push({
      code: 'template.heading-style-missing',
      severity: 'warning',
      message: `模板未定义标题 ${level}，该级标题已按模板正文样式导出。`
    });
    return 'Normal';
  };
  const render = renderManuscript(manuscript, {
    documents: options.documents,
    journalAbbreviations: options.journalAbbreviations
  });
  // 参考文献分组（v0.1.53）：不分组时 bibliographyGroups 为 null，输出与旧版逐字节一致。
  const bibliographySettings = manuscriptBibliography(manuscript);
  const bibliographyGroups = planBibliographyGroups(render.bibliography, bibliographySettings);
  const clusterMap = new Map(render.clusters.map((cluster) => [cluster.id, { text: cluster.text, html: cluster.html }]));
  const noteRegistry = buildNoteRegistry(manuscript, templateNotePlacement(template.profile) ?? 'footnote');
  const runs = (nodes: readonly InlineNode[], inNote = false): DocxRunSpec[] =>
    runsFromInline(nodes, clusterMap, warnings, { inNote, noteRegistry });
  const captionRuns = (caption: CaptionBlock | undefined): DocxRunSpec[] => {
    if (!caption) return [];
    const output: DocxRunSpec[] = [];
    const label = caption.label?.trim();
    if (label) output.push({ text: `${label} ` });
    output.push(...runs(caption.content));
    return output;
  };
  const contentWidthTwips = Math.max(
    1,
    (section.pageSetup?.widthTw ?? 11906) -
      (section.pageSetup?.leftMarginTw ?? 1800) -
      (section.pageSetup?.rightMarginTw ?? 1800)
  );
  // 图片宽度：本节一栏的可用宽度（多节时按块所在节；单节时与旧稿完全一致）。
  const sectionByBodyIndex: DocxSectionSpec[] = [];
  let sectionIndex = 0;
  for (const bodyIndex of manuscript.body.keys()) {
    if (resolvedLayout.breaks.has(bodyIndex)) sectionIndex += 1;
    sectionByBodyIndex.push(resolvedLayout.sections[sectionIndex] ?? section);
  }
  let currentSection: DocxSectionSpec = resolvedLayout.sections[0] ?? section;
  const figureCache = new Map<string, ReturnType<typeof resolveFigureImage>>();
  const resolveFigure = (assetId: string): ReturnType<typeof resolveFigureImage> => {
    const cached = figureCache.get(assetId);
    if (cached) return cached;
    const resolved = resolveFigureImage(manuscript, assetId, options.dataDir);
    figureCache.set(assetId, resolved);
    return resolved;
  };

  const bodyBlocks: DocxBodyBlock[] = [];
  const pushParagraph = (paragraph: DocxParagraphSpec): void => {
    bodyBlocks.push({ type: 'paragraph', paragraph });
  };
  // 注释正文：Word 的 footnotes.xml / endnotes.xml 里只能稳定放段落；表格 / 图片 / 公式
  // 在注释里降级成文字并给出 warning，避免生成 Word 打不开的包。
  const appendNoteBlocks = (blocks: readonly ManuscriptBlock[], target: DocxParagraphSpec[], quote: boolean): void => {
    for (const block of blocks) {
      switch (block.type) {
        case 'heading':
          target.push({ runs: mapTextRuns(runs(block.content, true), { bold: true }) });
          break;
        case 'paragraph': {
          const contentRuns = runs(block.content, true);
          target.push({ runs: quote ? mapTextRuns(contentRuns, { italic: true }) : contentRuns });
          break;
        }
        case 'list': {
          let counter = 0;
          for (const item of block.items) {
            if (block.ordered) counter += 1;
            const prefix = block.ordered ? `${counter}. ` : '• ';
            const itemRuns = runs(item.content, true);
            target.push({ runs: [{ text: prefix }, ...(itemRuns.length > 0 ? itemRuns : [{ text: '' }])] });
            for (const child of item.children ?? []) appendNoteBlocks([child], target, quote);
          }
          break;
        }
        case 'quote':
          appendNoteBlocks(block.blocks, target, true);
          break;
        case 'table':
          warningOnce(warnings, 'export.note-table-text', '注释里的表格暂不支持导出为表格，已按文字导出。');
          target.push({ runs: [{ text: `[表格: ${tablePlainText(block)}]` }] });
          break;
        case 'figure':
          warningOnce(warnings, 'export.note-figure-text', '注释里的图片暂不支持导出为图片，已按文字导出。');
          target.push({
            runs: [{ text: `[图: ${inlinePlainText(block.caption?.content ?? []) || block.alt || block.assetId}]` }]
          });
          break;
        case 'equation':
          warningOnce(warnings, 'export.note-equation-text', '注释里的公式暂不支持导出为 OMML，已按文字导出。');
          target.push({ runs: [{ text: block.latex?.trim() ? `[公式: ${block.latex.trim()}]` : '[公式]' }] });
          break;
        case 'pageBreak':
          warningOnce(warnings, 'export.note-pagebreak-ignored', '注释里的分页符已忽略。');
          break;
        case 'bibliography':
          warningOnce(warnings, 'export.note-bibliography-text', '注释里的参考文献块已按文字导出。');
          target.push({ runs: [{ text: block.title?.trim() || '参考文献' }] });
          break;
        default:
          warningOnce(warnings, 'export.note-block-unsupported', '注释里有暂不支持的块，已跳过。');
          break;
      }
    }
  };

  const meta = manuscript.meta;
  pushParagraph({ styleId: role.title, runs: [{ text: meta.title }] });
  if (meta.subtitle?.trim()) pushParagraph({ styleId: role.meta, runs: [{ text: meta.subtitle.trim(), italic: true }] });
  if (meta.authors.length > 0) {
    const affiliationNumber = new Map(meta.affiliations.map((affiliation, index) => [affiliation.id, index + 1]));
    const authorRuns: DocxRunSpec[] = [];
    for (const author of meta.authors) {
      const name = author.name.trim();
      if (!name) continue;
      if (authorRuns.length > 0) authorRuns.push({ text: '，' });
      authorRuns.push({ text: name });
      const numbers = [...new Set(
        (author.affiliations ?? [])
          .map((id) => affiliationNumber.get(id))
          .filter((value): value is number => typeof value === 'number')
      )];
      if (numbers.length > 0) authorRuns.push({ text: numbers.join(','), superscript: true });
    }
    if (authorRuns.length > 0) pushParagraph({ styleId: role.meta, runs: authorRuns });
  }
  if (meta.affiliations.length > 0) {
    meta.affiliations.forEach((affiliation, index) => {
      const name = affiliation.name.trim();
      if (name) pushParagraph({ styleId: role.meta, runs: [{ text: `${index + 1}. ${name}` }] });
    });
  }
  for (const abstract of meta.abstracts) {
    const label = abstract.label?.trim() || (abstract.language.startsWith('zh') ? '摘要' : 'Abstract');
    pushParagraph({ styleId: role.abstractHeading, runs: [{ text: label, bold: true }] });
    for (const paragraph of abstract.paragraphs) {
      pushParagraph({ styleId: role.abstract, runs: runs(paragraph) });
    }
  }
  for (const keywords of meta.keywords) {
    const label = keywords.label?.trim() || (keywords.language.startsWith('zh') ? '关键词' : 'Keywords');
    pushParagraph({
      styleId: role.abstract,
      runs: [{ text: `${label}：`, bold: true }, { text: keywords.terms.join('；') }]
    });
  }
  // 目录排在摘要 / 关键词之后、正文之前（与 Word 论文惯例一致）。
  if (tocPlan) {
    const tocStyleId = (level: number): string => {
      const id = `TOC${Math.min(3, Math.max(1, Math.round(level)))}`;
      return styleIds.has(id) ? id : role.normal;
    };
    for (const paragraph of tocParagraphs(tocPlan, role, contentWidthTwips, tocStyleId)) pushParagraph(paragraph);
  }

  // 块级批注（v0.1.50 可选）：正文批注进 comments.xml，段落用 commentIds 引用。
  const comments: DocxCommentSpec[] = [];
  const blockCommentIds = (block: ManuscriptBlock): number[] => {
    const own: ManuscriptComment[] | undefined = block.comments;
    if (!own || own.length === 0) return [];
    const ids: number[] = [];
    for (const comment of own) {
      const text = typeof comment?.text === 'string' ? comment.text.trim() : '';
      if (!text) continue;
      const author = comment.author?.trim() || manuscript.meta.authors[0]?.name?.trim() || '';
      const wordId = comments.length + 1;
      comments.push({ id: wordId, author, text, ...(comment.date?.trim() ? { date: comment.date.trim() } : {}) });
      ids.push(wordId);
    }
    return ids;
  };
  /** 把块的批注挂到本块产生的第一个段落；没有可挂的段落时给 warning（不阻断），也不生成空批注。 */
  const anchorBlockComments = (block: ManuscriptBlock, from: number): void => {
    const own: ManuscriptComment[] | undefined = block.comments;
    if (!own || own.length === 0) return;
    const target = bodyBlocks.slice(from).find((entry) => entry.type === 'paragraph');
    if (!target || target.type !== 'paragraph') {
      warningOnce(warnings, 'export.comment-anchor-missing', `块「${block.id}」的批注没有可挂的段落，批注未导出。`);
      return;
    }
    const ids = blockCommentIds(block);
    if (ids.length === 0) return;
    target.paragraph = {
      ...target.paragraph,
      commentIds: [...(target.paragraph.commentIds ?? []), ...ids]
    };
  };

  let listCounter = 0;
  const appendBlocks = (blocks: readonly ManuscriptBlock[], quote = false): void => {
    for (const block of blocks) {
      const bodyStart = bodyBlocks.length;
      switch (block.type) {
        case 'heading': {
          const bookmark = tocBookmarks.get(block.id);
          pushParagraph({
            styleId: headingStyleId(block.level),
            runs: runs(block.content),
            ...(bookmark ? { bookmark } : {})
          });
          break;
        }
        case 'paragraph':
          pushParagraph({
            styleId: role.normal,
            runs: quote ? mapTextRuns(runs(block.content), { italic: true }) : runs(block.content)
          });
          break;
        case 'list':
          listCounter = block.ordered ? 0 : listCounter;
          for (const item of block.items) {
            if (block.ordered) listCounter += 1;
            const prefix = block.ordered ? `${listCounter}. ` : '• ';
            const itemRuns = runs(item.content);
            pushParagraph({
              styleId: role.normal,
              runs: [{ text: prefix }, ...(itemRuns.length > 0 ? itemRuns : [{ text: '' }])]
            });
            for (const child of item.children ?? []) appendBlocks([child], quote);
          }
          break;
        case 'quote':
          appendBlocks(block.blocks, true);
          break;
        case 'table': {
          if (block.rows.length === 0) {
            warningOnce(warnings, 'export.table-empty', '表格没有行，已按空表格导出。');
            pushParagraph({ styleId: role.normal, align: 'center', runs: [{ text: '[空表格]' }] });
            break;
          }
          const caption = captionRuns(block.caption);
          if (caption.length > 0) pushParagraph({ styleId: role.normal, align: 'center', runs: caption });
          const rows: DocxTableRowSpec[] = block.rows.map((row, rowIndex) => ({
            header: rowIndex < block.headerRows,
            cells: row.cells.map((cell): DocxTableCellSpec => ({
              runs: runs(cell.content),
              ...(cell.colspan !== undefined && cell.colspan > 1 ? { colspan: cell.colspan } : {}),
              ...(cell.rowspan !== undefined && cell.rowspan > 1 ? { rowspan: cell.rowspan } : {})
            }))
          }));
          const table: DocxTableSpec = {
            rows,
            ...(block.tableStyle ? { style: block.tableStyle } : {}),
            // 编辑器里拖拽出的列宽（百分比 / 比例）直接交给写出层归一化；旧稿没有时保持等分。
            ...(Array.isArray(block.columnWidths) && block.columnWidths.length > 0
              ? { columnWidths: block.columnWidths }
              : {})
          };
          bodyBlocks.push({ type: 'table', table });
          break;
        }
        case 'figure': {
          const resolved = resolveFigure(block.assetId);
          const captionText = inlinePlainText(block.caption?.content ?? []);
          if (resolved.image) {
            if (resolved.warning) {
              warningOnce(warnings, 'export.figure-missing', resolved.warning);
            }
            const crop = normalizeFigureCrop(block.crop);
            const ratio = figureAspectRatio(resolved.image.width, resolved.image.height, crop);
            const availableWidthEmu = Math.max(1, Math.round(sectionColumnWidthTwips(currentSection) * 635));
            const availableHeightEmu = Math.max(1, Math.round(sectionContentHeightTwips(currentSection) * 635));
            const widthPct =
              typeof block.widthPct === 'number' && Number.isFinite(block.widthPct)
                ? Math.min(100, Math.max(1, block.widthPct))
                : 100;
            const size = fitImageSize(
              (availableWidthEmu * widthPct) / 100,
              ratio,
              availableHeightEmu
            );
            const align = block.align ?? 'center';
            const wrap = block.wrap === 'square' || block.wrap === 'topAndBottom' ? block.wrap : 'block';
            const imageRun: DocxImageRunSpec = {
              type: 'image',
              data: resolved.image.data,
              fileName: resolved.image.fileName,
              mime: resolved.image.mime,
              widthEmu: size.widthEmu,
              heightEmu: size.heightEmu,
              alt: block.alt?.trim() || captionText || resolved.image.fileName,
              ...(crop ? { crop } : {}),
              ...(wrap !== 'block' ? { wrap, anchorAlign: align } : {})
            };
            const caption = captionRuns(block.caption);
            if (wrap !== 'block') {
              // 浮动图片的锚点必须落在有文字的段落里：说明文字与图片同段，正文才能围绕 / 上下排；
              // 说明文字仍按原有习惯居中，避免破坏 caption 逻辑。
              pushParagraph({
                styleId: role.normal,
                align: 'center',
                runs: caption.length > 0 ? [imageRun, ...caption] : [imageRun]
              });
            } else {
              // 嵌入型（缺省）：图片段落按 align 对齐，caption 仍是独立的居中段落。
              pushParagraph({ styleId: role.normal, align, runs: [imageRun] });
              if (caption.length > 0) pushParagraph({ styleId: role.normal, align: 'center', runs: caption });
            }
          } else {
            warningOnce(
              warnings,
              'export.figure-missing',
              `图片资源不可用，已按文字占位导出：${resolved.warning ?? block.assetId}`
            );
            pushParagraph({
              styleId: role.normal,
              align: 'center',
              runs: [{ text: `[图: ${captionText || block.alt?.trim() || block.assetId}]` }]
            });
          }
          break;
        }
        case 'equation': {
          const converted = equationOmml(block);
          for (const warning of converted.warnings) warningOnce(warnings, warning.code, warning.message);
          if (converted.omml) {
            pushParagraph({ styleId: role.normal, align: 'center', displayMath: converted.omml });
          } else {
            warningOnce(warnings, 'export.equation-text', '公式未能转换为 Word 公式，已按居中的等宽文本导出。');
            pushParagraph({ styleId: role.normal, align: 'center', runs: [{ text: converted.fallback }] });
          }
          const caption = captionRuns(block.caption);
          if (caption.length > 0) pushParagraph({ styleId: role.normal, align: 'center', runs: caption });
          break;
        }
        case 'pageBreak':
          pushParagraph({ styleId: role.normal, runs: [{ type: 'pageBreak' }] });
          break;
        case 'bibliography': {
          pushParagraph({ styleId: role.bibliographyHeading, runs: [{ text: block.title || render.bibliographyTitle }] });
          if (!bibliographyGroups) {
            // 旧路径（不分组）：标题段 + 每个条目一段，保持与之前逐字节一致。
            for (const entry of render.bibliography) {
              pushParagraph({ styleId: role.bibliography, runs: [{ text: entry.text }] });
            }
            break;
          }
          // 分组路径：每组一个分组标题段（普通段落 + run 直接格式）+ 组内条目（仍用 role.bibliography）。
          for (const [index, group] of bibliographyGroups.entries()) {
            pushParagraph(bibliographyGroupHeading(group.title, index, bibliographySettings?.heading, role));
            for (const entry of group.entries) {
              pushParagraph({ styleId: role.bibliography, runs: [{ text: entry.text }] });
            }
          }
          break;
        }
        default: {
          const type = (block as { type: string }).type;
          warningOnce(warnings, 'export.block-unsupported', `当前导出不支持块类型「${type}」，已跳过。`);
          pushParagraph({ styleId: role.normal, runs: [{ text: `[不支持的块: ${type}]` }] });
          break;
        }
      }
      anchorBlockComments(block, bodyStart);
    }
  };
  // 多节：在 breakBeforeBlockId 指向的顶层正文块之前插入分节符段落（携带上一节的 sectPr）。
  for (const [bodyIndex, block] of manuscript.body.entries()) {
    const breakSection = resolvedLayout.breaks.get(bodyIndex);
    if (breakSection) bodyBlocks.push({ type: 'sectionBreak', section: breakSection });
    // 图片尺寸按所在节的栏宽 / 页高算，而不是一律用末节。
    currentSection = sectionByBodyIndex[bodyIndex] ?? section;
    appendBlocks([block]);
  }
  if (bodyBlocks.length === 0) pushParagraph({ styleId: 'Normal', runs: [{ text: '' }] });

  const footnotes: DocxNoteSpec[] = [];
  const endnotes: DocxNoteSpec[] = [];
  for (const entry of noteRegistry.values()) {
    const note = manuscript.notes[entry.noteId];
    if (!note) continue;
    const noteParagraphs: DocxParagraphSpec[] = [];
    appendNoteBlocks(note.blocks, noteParagraphs, false);
    if (noteParagraphs.length === 0) noteParagraphs.push({ runs: [{ text: '' }] });
    const noteSpec: DocxNoteSpec = { id: entry.wordId, paragraphs: noteParagraphs };
    if (entry.kind === 'endnote') endnotes.push(noteSpec);
    else footnotes.push(noteSpec);
  }
  const notes: DocxNotesSpec = { footnotes, endnotes };

  const generatedBytes = buildDocx({
    styles,
    blocks: bodyBlocks,
    notes,
    ...(comments.length > 0 ? { comments } : {}),
    section,
    title: manuscript.meta.title,
    creator: manuscript.meta.authors[0]?.name?.trim() || '',
    omitDefaultRunFormatting: true
  });
  // 模板保真合并：只在「选用了模板 + 模板顶层段落里有 {{正文}} 占位符」时启用。
  // 其它情况（含合并失败 / 模板结构不支持）保持旧的重建路径，输出与旧版一致。
  let bytes = generatedBytes;
  if (template.mergePlan?.mergeable && template.bytes) {
    const merge = mergeGeneratedDocxIntoTemplate({
      templateBytes: template.bytes,
      generatedBytes
    });
    if (merge.merged) {
      bytes = merge.bytes;
      for (const message of merge.warnings) warningOnce(warnings, 'template.fidelity-merged', message);
    } else {
      warningOnce(
        warnings,
        'template.fidelity-fallback',
        `模板保真合并未启用：${merge.reason}；已回退为按模板样式与页面设置重建正文。`
      );
    }
  }
  const exportDir = path.join(options.dataDir, 'exports');
  if (!options.outputPath) mkdirSync(exportDir, { recursive: true });
  const outputPath =
    options.outputPath ??
    path.join(exportDir, `${safeTitle(manuscript.meta.title)}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.docx`);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const temporary = `${outputPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(temporary, bytes);
    renameSync(temporary, outputPath);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // 忽略清理失败，保留原始错误。
    }
    throw new Error(`写入 docx 失败：${error instanceof Error ? error.message : '未知错误'}`);
  }
  const styleInfo = listKnownCitationStyles().find((style) => style.id === manuscript.settings.citation.styleId);
  return {
    outputPath,
    byteLength: bytes.byteLength,
    templateId,
    styleId: manuscript.settings.citation.styleId,
    styleName: styleInfo?.title ?? manuscript.settings.citation.styleId,
    citationCount: render.clusters.length,
    bibliographyCount: render.bibliography.length,
    warnings
  };
}
