import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { unzipSync } from 'fflate';
import type {
  TypesetProfile,
  TypesetProfileEvidence,
  TypesetProfileFontFormat,
  TypesetProfileHeading,
  TypesetProfilePageSetup,
  TypesetProfileParagraphFormat,
  TypesetProfileSource,
  TypesetProfileSourceKind,
  TypesetTemplateCoverField,
  TypesetTemplateSection
} from '@studianda/shared';
import { docxToText, parseTypesetInstructions } from './typeset-routes.js';
import { parseDocx } from './typeset-template-store.js';

/**
 * 排版规格（TypesetProfile v1）提取：把「模板 / 范文 / 学校说明」里的排版要求
 * 抽成结构化 JSON（字段口径见内部文档 `internal-docs/word-addin/typeset-profile-schema.md`，不随仓库发布）。
 *
 * 设计取舍：
 * - **本机解析优先**：字号/行距/缩进/边距是 OOXML 里的确定值，直接读比让模型猜准；
 * - **可追溯**：每条参数带 `evidence`（哪个文件的哪个样式/哪句话），冲突显式进 warnings；
 * - **只描述格式**：不含正文内容、不复制节，P1 由 Word 端按规格写样式与页面设置；
 * - **多来源合并**：模板/范文（结构化）优先，说明文档只补空缺，冲突保留先到的值并告警。
 */

const MAX_SOURCES = 5;
const MAX_TEXT_CHARS = 200_000;

export interface TypesetProfileSourceInput {
  path: string;
  kind?: TypesetProfileSourceKind;
}

/* --------------------------------- XML 小工具 --------------------------------- */

function attr(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? match[1] : undefined;
}

function decodeXml(xml: string): string {
  return xml
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** 取第一个 `<w:tag ...>` 开标签（含属性）。 */
function firstTag(xml: string, tag: string): string | undefined {
  return (xml.match(new RegExp(`<${tag}\\b[^>]*>`)) ?? [])[0];
}

/** 取 `<w:tag ...>…</w:tag>` 的内部 XML；没有闭合标签时返回 undefined。 */
function innerBlock(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`));
  return match ? match[1] : undefined;
}

function numberOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

/* ------------------------------- 样式解析（styles.xml） ------------------------------- */

interface RawRun {
  eastAsia?: string;
  latin?: string;
  sizeHalfPt?: number;
  bold?: boolean;
  italic?: boolean;
}

interface RawPara {
  lineRule?: 0 | 1 | 2;
  lineTw?: number;
  spaceBeforeTw?: number;
  spaceAfterTw?: number;
  firstLineTw?: number;
  firstLineChars?: number;
  align?: TypesetProfileParagraphFormat['align'];
  outlineLevel?: number;
  numbered?: boolean;
}

interface StyleDef {
  id: string;
  name: string;
  basedOn?: string;
  isDefault: boolean;
  run: RawRun;
  para: RawPara;
}

interface ResolvedStyle {
  styleId: string;
  name: string;
  run: RawRun;
  para: RawPara;
}

const BODY_STYLE_NAMES = [
  '正文',
  'normal',
  'body text',
  'bodytext',
  '论文正文',
  '正文文本',
  '模板正文',
  'body'
];
const CAPTION_STYLE_NAMES = ['题注', 'caption', '图题', '表题', '图注', '表注'];
const BIBLIOGRAPHY_STYLE_NAMES = [
  '参考文献',
  '参考文献表',
  'bibliography',
  'references',
  'references list',
  '文献'
];
const HEADING_NAME_RE = /^(?:标题|heading)\s*([1-9])$/i;
const CN_HEADING_NAME_RE = /^([一二三四五六七八九])级标题$/;
const CN_DIGITS: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9
};

function parseRunProps(rPr: string): RawRun {
  const run: RawRun = {};
  const fonts = firstTag(rPr, 'w:rFonts');
  if (fonts) {
    const eastAsia = attr(fonts, 'w:eastAsia');
    const latin = attr(fonts, 'w:ascii') ?? attr(fonts, 'w:hAnsi');
    if (eastAsia) run.eastAsia = decodeXml(eastAsia);
    if (latin) run.latin = decodeXml(latin);
  }
  const size = firstTag(rPr, 'w:sz');
  const sizeHalfPt = numberOf(size ? attr(size, 'w:val') : undefined);
  if (sizeHalfPt !== undefined && sizeHalfPt > 0) run.sizeHalfPt = sizeHalfPt;
  const bold = firstTag(rPr, 'w:b');
  if (bold) {
    const value = attr(bold, 'w:val');
    run.bold = value === undefined || (value !== '0' && value.toLowerCase() !== 'false');
  }
  const italic = firstTag(rPr, 'w:i');
  if (italic) {
    const value = attr(italic, 'w:val');
    run.italic = value === undefined || (value !== '0' && value.toLowerCase() !== 'false');
  }
  return run;
}

function parseParaProps(pPr: string): RawPara {
  const para: RawPara = {};
  const spacing = firstTag(pPr, 'w:spacing');
  if (spacing) {
    const line = numberOf(attr(spacing, 'w:line'));
    const rule = attr(spacing, 'w:lineRule');
    const before = numberOf(attr(spacing, 'w:before'));
    const after = numberOf(attr(spacing, 'w:after'));
    if (before !== undefined && before >= 0) para.spaceBeforeTw = before;
    if (after !== undefined && after >= 0) para.spaceAfterTw = after;
    if (line !== undefined && line > 0) {
      if (rule === 'exact' || rule === 'atLeast') {
        para.lineTw = line;
      } else if (line === 240) {
        para.lineRule = 0;
      } else if (line === 360) {
        para.lineRule = 1;
      } else if (line === 480) {
        para.lineRule = 2;
      } else {
        // 非标准倍数（如 1.15 倍 = 276）：保留原始 twips，由 Word 端按固定行距近似。
        para.lineTw = line;
      }
    }
  }
  const ind = firstTag(pPr, 'w:ind');
  if (ind) {
    const chars = numberOf(attr(ind, 'w:firstLineChars'));
    const twips = numberOf(attr(ind, 'w:firstLine'));
    if (chars !== undefined && chars >= 0) para.firstLineChars = chars / 100;
    // 显式的 firstLine="0" 表示「取消缩进」，必须覆盖从 basedOn 继承来的缩进。
    else if (twips !== undefined && twips >= 0) para.firstLineTw = twips;
  }
  const jc = firstTag(pPr, 'w:jc');
  const justify = jc ? attr(jc, 'w:val') : undefined;
  if (justify === 'both' || justify === 'distribute') para.align = 'justify';
  else if (justify === 'center') para.align = 'center';
  else if (justify === 'right' || justify === 'end') para.align = 'right';
  else if (justify === 'left' || justify === 'start') para.align = 'left';
  const outline = firstTag(pPr, 'w:outlineLvl');
  const level = numberOf(outline ? attr(outline, 'w:val') : undefined);
  if (level !== undefined && level >= 0 && level <= 8) para.outlineLevel = level + 1;
  // numId=0 是 Word 的「无编号」占位；只有 ilvl 没有 numId 时继承 basedOn 的编号设置。
  const numPr = innerBlock(pPr, 'w:numPr');
  if (numPr) {
    const numIdTag = firstTag(numPr, 'w:numId');
    const numId = numberOf(numIdTag ? attr(numIdTag, 'w:val') : undefined);
    if (numId !== undefined) para.numbered = numId > 0;
  }
  return para;
}

function mergeRun(base: RawRun, next: RawRun): RawRun {
  return {
    ...base,
    ...(next.eastAsia !== undefined ? { eastAsia: next.eastAsia } : {}),
    ...(next.latin !== undefined ? { latin: next.latin } : {}),
    ...(next.sizeHalfPt !== undefined ? { sizeHalfPt: next.sizeHalfPt } : {}),
    ...(next.bold !== undefined ? { bold: next.bold } : {}),
    ...(next.italic !== undefined ? { italic: next.italic } : {})
  };
}

function mergePara(base: RawPara, next: RawPara): RawPara {
  const merged: RawPara = { ...base };
  if (next.lineRule !== undefined) {
    merged.lineRule = next.lineRule;
    delete merged.lineTw;
  }
  if (next.lineTw !== undefined) {
    merged.lineTw = next.lineTw;
    delete merged.lineRule;
  }
  if (next.spaceBeforeTw !== undefined) merged.spaceBeforeTw = next.spaceBeforeTw;
  if (next.spaceAfterTw !== undefined) merged.spaceAfterTw = next.spaceAfterTw;
  if (next.firstLineChars !== undefined) {
    merged.firstLineChars = next.firstLineChars;
    delete merged.firstLineTw;
  }
  if (next.firstLineTw !== undefined) {
    merged.firstLineTw = next.firstLineTw;
    delete merged.firstLineChars;
  }
  if (next.align !== undefined) merged.align = next.align;
  if (next.outlineLevel !== undefined) merged.outlineLevel = next.outlineLevel;
  if (next.numbered !== undefined) merged.numbered = next.numbered;
  return merged;
}

interface StylesParseResult {
  defaults: ResolvedStyle;
  styles: Map<string, StyleDef>;
  defaultParagraphStyleId?: string;
  warnings: string[];
}

function parseStyles(stylesXml: string | undefined): StylesParseResult {
  const warnings: string[] = [];
  const styles = new Map<string, StyleDef>();
  const empty: ResolvedStyle = { styleId: '', name: '', run: {}, para: {} };
  if (!stylesXml) {
    warnings.push('文档里没有 styles.xml，只能按 Word 默认格式推断（字号/行距未知）');
    return { defaults: empty, styles, warnings };
  }
  const defaultsXml = innerBlock(stylesXml, 'w:docDefaults') ?? '';
  const defaults: ResolvedStyle = {
    styleId: '',
    name: 'docDefaults',
    run: parseRunProps(innerBlock(defaultsXml, 'w:rPr') ?? innerBlock(defaultsXml, 'w:rPrDefault') ?? ''),
    para: parseParaProps(innerBlock(defaultsXml, 'w:pPr') ?? innerBlock(defaultsXml, 'w:pPrDefault') ?? '')
  };

  for (const match of stylesXml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const block = match[2] ?? '';
    const attrs = match[1] ?? '';
    if (attr(attrs, 'w:type') !== 'paragraph') continue;
    const id = attr(attrs, 'w:styleId') ?? '';
    if (!id) continue;
    const nameMatch = block.match(/<w:name\b[^>]*w:val="([^"]*)"/);
    const rawName = nameMatch ? match1(nameMatch) : id;
    const name = decodeXml(rawName).trim();
    const def: StyleDef = {
      id,
      name,
      isDefault: attr(attrs, 'w:default') === '1' || attr(attrs, 'w:default') === 'true',
      run: parseRunProps(innerBlock(block, 'w:rPr') ?? ''),
      para: parseParaProps(innerBlock(block, 'w:pPr') ?? '')
    };
    const basedOn = firstTag(block, 'w:basedOn');
    if (basedOn) {
      const basedOnId = attr(basedOn, 'w:val');
      if (basedOnId) def.basedOn = basedOnId;
    }
    styles.set(id, def);
  }

  let defaultParagraphStyleId: string | undefined;
  for (const style of styles.values()) {
    if (style.isDefault) {
      defaultParagraphStyleId = style.id;
      break;
    }
  }
  return { defaults, styles, ...(defaultParagraphStyleId ? { defaultParagraphStyleId } : {}), warnings };
}

function match1(match: RegExpMatchArray): string {
  return match[1] ?? '';
}

/** 沿 basedOn 链合并（最多 8 层，防环）。 */
function resolveStyle(parsed: StylesParseResult, styleId: string): ResolvedStyle | undefined {
  const chain: StyleDef[] = [];
  const seen = new Set<string>();
  let current: string | undefined = styleId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const def: StyleDef | undefined = parsed.styles.get(current);
    if (!def) break;
    chain.push(def);
    current = def.basedOn;
  }
  if (chain.length === 0) return undefined;
  let run: RawRun = { ...parsed.defaults.run };
  let para: RawPara = { ...parsed.defaults.para };
  let name = chain[chain.length - 1]?.name ?? styleId;
  for (const def of [...chain].reverse()) {
    run = mergeRun(run, def.run);
    para = mergePara(para, def.para);
    name = def.name || name;
  }
  return { styleId, name, run, para };
}

/* ------------------------------- 样式角色识别 ------------------------------- */

interface RoleHit {
  resolved: ResolvedStyle;
  confidence: number;
  reason: string;
}

function matchesName(name: string, candidates: string[]): boolean {
  const normalized = name.trim().toLowerCase();
  return candidates.includes(normalized);
}

function headingLevelOf(name: string): number | undefined {
  const latin = name.trim().match(HEADING_NAME_RE);
  if (latin) return Number(latin[1]);
  const chinese = name.trim().match(CN_HEADING_NAME_RE);
  if (chinese) return CN_DIGITS[chinese[1] ?? ''] ?? undefined;
  const chineseTitle = name.trim().match(/^标题\s*([一二三四五六七八九])$/);
  if (chineseTitle) return CN_DIGITS[chineseTitle[1] ?? ''] ?? undefined;
  return undefined;
}

function usageCounts(documentXml: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of documentXml.matchAll(/<w:pStyle\b[^>]*w:val="([^"]*)"/g)) {
    const id = decodeXml(match[1] ?? '');
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/**
 * 文档里是否有真正的自动编号（正文段落直接带 `numId > 0` 的 `numPr`）。
 * Word 内置样式常用 `<w:numId w:val="0"/>` 或只写 ilvl 表示「无编号」，不能误判成自动编号。
 */
function hasRealNumbering(xml: string): boolean {
  for (const match of xml.matchAll(/<w:numPr\b[\s\S]*?<\/w:numPr>/g)) {
    const block = match[0] ?? '';
    const numIdTag = firstTag(block, 'w:numId');
    const numId = numberOf(numIdTag ? attr(numIdTag, 'w:val') : undefined);
    if (numId !== undefined && numId > 0) return true;
  }
  return false;
}

/* ------------------------------- 格式转换 ------------------------------- */

function toFontFormat(run: RawRun): TypesetProfileFontFormat | undefined {
  const font: TypesetProfileFontFormat = {
    ...(run.eastAsia ? { eastAsia: run.eastAsia } : {}),
    ...(run.latin ? { latin: run.latin } : {}),
    ...(run.sizeHalfPt !== undefined ? { sizeHalfPt: run.sizeHalfPt } : {}),
    ...(run.bold !== undefined ? { bold: run.bold } : {}),
    ...(run.italic !== undefined ? { italic: run.italic } : {})
  };
  return Object.keys(font).length > 0 ? font : undefined;
}

function toParagraphFormat(resolved: ResolvedStyle): TypesetProfileParagraphFormat | undefined {
  const run = resolved.run;
  const para = resolved.para;
  const font = toFontFormat(run);
  const format: TypesetProfileParagraphFormat = {
    ...(font ? { font } : {}),
    ...(para.lineRule !== undefined ? { lineRule: para.lineRule } : {}),
    ...(para.lineTw !== undefined ? { lineTw: para.lineTw } : {}),
    ...(para.spaceBeforeTw !== undefined ? { spaceBeforePt: roundHalf(para.spaceBeforeTw / 20) } : {}),
    ...(para.spaceAfterTw !== undefined ? { spaceAfterPt: roundHalf(para.spaceAfterTw / 20) } : {}),
    ...(para.align ? { align: para.align } : {}),
    ...(para.outlineLevel !== undefined ? { outlineLevel: para.outlineLevel } : {})
  };
  const indentChars = indentCharsOf(resolved);
  if (indentChars !== undefined) format.indentChars = indentChars;
  return Object.keys(format).length > 0 ? format : undefined;
}

/**
 * 首行缩进字符数：优先用 `w:firstLineChars`（Word 直接按字符存），
 * 否则用 `w:firstLine`（twips）除以「一个字符宽度」估算（中文字符宽 = 字号）。
 */
function indentCharsOf(resolved: ResolvedStyle): number | undefined {
  const para = resolved.para;
  if (para.firstLineChars !== undefined) {
    const chars = Math.round(para.firstLineChars * 100) / 100;
    return chars > 0 && chars <= 10 ? chars : undefined;
  }
  if (para.firstLineTw !== undefined && resolved.run.sizeHalfPt) {
    const charWidthTw = (resolved.run.sizeHalfPt / 2) * 20;
    if (charWidthTw > 0) {
      const chars = Math.round((para.firstLineTw / charWidthTw) * 100) / 100;
      return chars > 0 && chars <= 10 ? chars : undefined;
    }
  }
  return undefined;
}

function describeFormat(format: TypesetProfileParagraphFormat | undefined): string {
  if (!format) return '（无）';
  const parts: string[] = [];
  const font = format.font;
  if (font?.eastAsia) parts.push(`中文字体 ${font.eastAsia}`);
  if (font?.latin) parts.push(`西文字体 ${font.latin}`);
  if (font?.sizeHalfPt !== undefined) parts.push(`字号 ${font.sizeHalfPt / 2}pt`);
  if (format.lineRule !== undefined) {
    parts.push(format.lineRule === 0 ? '单倍行距' : format.lineRule === 1 ? '1.5 倍行距' : '两倍行距');
  }
  if (format.lineTw !== undefined) parts.push(`固定行距 ${format.lineTw}tw`);
  if (format.spaceBeforePt !== undefined) parts.push(`段前 ${format.spaceBeforePt}pt`);
  if (format.spaceAfterPt !== undefined) parts.push(`段后 ${format.spaceAfterPt}pt`);
  if (format.indentChars !== undefined) parts.push(`首行缩进 ${format.indentChars} 字符`);
  if (format.align) {
    parts.push(
      format.align === 'justify'
        ? '两端对齐'
        : format.align === 'center'
          ? '居中'
          : format.align === 'right'
            ? '右对齐'
            : '左对齐'
    );
  }
  return parts.join('，') || '（无）';
}

/* ------------------------------- .docx → 规格 ------------------------------- */

const PAGE_DOCX_EXTENSIONS = new Set(['.docx', '.dotx', '.dotm']);

interface DocxParseResult {
  page: TypesetProfilePageSetup;
  styles: TypesetProfile['styles'];
  sections: TypesetTemplateSection[];
  cover: TypesetProfile['cover'];
  numbering: TypesetProfile['numbering'];
  warnings: string[];
  evidence: TypesetProfileEvidence[];
}

function parseProfileFromDocx(bytes: Uint8Array, fileName: string): DocxParseResult {
  const zip = unzipSync(bytes) as Record<string, Uint8Array>;
  const documentXmlBytes = zip['word/document.xml'];
  if (!documentXmlBytes) throw new Error('不是有效的 Word 文件（缺少 word/document.xml）');
  const documentXml = new TextDecoder('utf-8').decode(documentXmlBytes);
  const stylesXml = zip['word/styles.xml'] ? new TextDecoder('utf-8').decode(zip['word/styles.xml']) : undefined;
  const warnings: string[] = [];
  const evidence: TypesetProfileEvidence[] = [];

  const parsedStyles = parseStyles(stylesXml);
  warnings.push(...parsedStyles.warnings);
  const counts = usageCounts(documentXml);

  const base = parseDocx(bytes);
  const firstSection = base.sections[0];
  const page: TypesetProfilePageSetup = {};
  if (firstSection?.pageSetup) {
    page.widthTw = firstSection.pageSetup.widthTw || undefined;
    page.heightTw = firstSection.pageSetup.heightTw || undefined;
    page.topMarginTw = firstSection.pageSetup.topMarginTw || undefined;
    page.bottomMarginTw = firstSection.pageSetup.bottomMarginTw || undefined;
    page.leftMarginTw = firstSection.pageSetup.leftMarginTw || undefined;
    page.rightMarginTw = firstSection.pageSetup.rightMarginTw || undefined;
    page.gutterTw = firstSection.pageSetup.gutterTw || undefined;
  }
  const firstSectPr = (documentXml.match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/) ?? [])[0];
  const pgMar = firstSectPr ? firstTag(firstSectPr, 'w:pgMar') : undefined;
  if (pgMar) {
    const header = numberOf(attr(pgMar, 'w:header'));
    const footer = numberOf(attr(pgMar, 'w:footer'));
    if (header !== undefined) page.headerTw = header;
    if (footer !== undefined) page.footerTw = footer;
  }
  if (Object.keys(page).length > 0) {
    evidence.push({
      key: 'page',
      source: `${fileName} · document.xml 第 1 节 sectPr`,
      quote: `纸张 ${page.widthTw ?? '?'}×${page.heightTw ?? '?'}tw，页边距 上${page.topMarginTw ?? '?'} 下${
        page.bottomMarginTw ?? '?'
      } 左${page.leftMarginTw ?? '?'} 右${page.rightMarginTw ?? '?'}tw`,
      confidence: 0.9
    });
  }

  const styles: TypesetProfile['styles'] = { headings: [] };
  const resolveId = (styleId: string | undefined): RoleHit | undefined => {
    if (!styleId) return undefined;
    const resolved = resolveStyle(parsedStyles, styleId);
    if (!resolved) return undefined;
    return { resolved, confidence: 0.9, reason: `${styleId}` };
  };

  // 正文：名字命中 > 默认段落样式 > 全文用得最多的段落样式 > docDefaults。
  const bodyCandidates: RoleHit[] = [];
  for (const style of parsedStyles.styles.values()) {
    if (!matchesName(style.name, BODY_STYLE_NAMES)) continue;
    const hit = resolveId(style.id);
    if (hit) {
      hit.confidence = counts.get(style.id) ? 0.95 : 0.85;
      hit.reason = `样式「${style.name}」${counts.get(style.id) ? `（全文 ${counts.get(style.id)} 段使用）` : ''}`;
      bodyCandidates.push(hit);
    }
  }
  if (bodyCandidates.length === 0 && parsedStyles.defaultParagraphStyleId) {
    const hit = resolveId(parsedStyles.defaultParagraphStyleId);
    if (hit) {
      hit.confidence = 0.7;
      hit.reason = `默认段落样式（styleId=${parsedStyles.defaultParagraphStyleId}）`;
      bodyCandidates.push(hit);
    }
  }
  if (bodyCandidates.length === 0 && counts.size > 0) {
    const [mostUsedId] = [...counts.entries()].sort((left, right) => right[1] - left[1])[0] ?? [];
    const hit = resolveId(mostUsedId);
    if (hit) {
      hit.confidence = 0.6;
      hit.reason = `全文用得最多的段落样式（styleId=${mostUsedId}）`;
      bodyCandidates.push(hit);
    }
  }
  const bodyHit = bodyCandidates[0];
  if (bodyHit) {
    styles.body = toParagraphFormat(bodyHit.resolved);
    if (styles.body) {
      evidence.push({
        key: 'styles.body',
        source: `${fileName} · styles.xml ${bodyHit.reason}`,
        quote: describeFormat(styles.body),
        confidence: bodyHit.confidence
      });
    }
  } else {
    warnings.push('没识别到正文样式，正文字体/字号/行距需要手工补');
  }

  // 标题：名字命中优先，其次按大纲级别兜底。
  const headingHits = new Map<number, RoleHit>();
  for (const style of parsedStyles.styles.values()) {
    const level = headingLevelOf(style.name);
    if (!level) continue;
    const hit = resolveId(style.id);
    if (!hit) continue;
    hit.confidence = 0.95;
    hit.reason = `样式「${style.name}」`;
    if (!headingHits.has(level)) headingHits.set(level, hit);
  }
  if (headingHits.size === 0) {
    for (const style of parsedStyles.styles.values()) {
      const hit = resolveId(style.id);
      if (!hit || hit.resolved.para.outlineLevel === undefined) continue;
      const level = hit.resolved.para.outlineLevel;
      if (level < 1 || level > 9 || headingHits.has(level)) continue;
      hit.confidence = 0.6;
      hit.reason = `大纲级别 ${level} 的样式「${style.name}」`;
      headingHits.set(level, hit);
    }
  }
  const headings: TypesetProfileHeading[] = [];
  for (const level of [...headingHits.keys()].sort((left, right) => left - right)) {
    const hit = headingHits.get(level);
    if (!hit) continue;
    const format = toParagraphFormat(hit.resolved) ?? {};
    headings.push({ level, ...format, styleName: hit.resolved.name });
    evidence.push({
      key: `styles.headings.${level}`,
      source: `${fileName} · styles.xml ${hit.reason}`,
      quote: `标题 ${level}：${describeFormat(format)}`,
      confidence: hit.confidence
    });
  }
  styles.headings = headings;
  if (headings.length === 0) warnings.push('没识别到标题样式（标题 1/Heading 1/一级标题 等），标题格式需要手工补');

  // 题注 / 参考文献表样式。
  const roleByNames = (
    candidates: string[],
    key: 'caption' | 'bibliography'
  ): TypesetProfileParagraphFormat | undefined => {
    for (const style of parsedStyles.styles.values()) {
      if (!matchesName(style.name, candidates)) continue;
      const hit = resolveId(style.id);
      if (!hit) continue;
      const format = toParagraphFormat(hit.resolved);
      if (!format) continue;
      evidence.push({
        key: `styles.${key}`,
        source: `${fileName} · styles.xml 样式「${style.name}」`,
        quote: describeFormat(format),
        confidence: 0.85
      });
      return format;
    }
    return undefined;
  };
  const caption = roleByNames(CAPTION_STYLE_NAMES, 'caption');
  if (caption) styles.caption = caption;
  const bibliography = roleByNames(BIBLIOGRAPHY_STYLE_NAMES, 'bibliography');
  if (bibliography) styles.bibliography = bibliography;

  // 自动编号：只标记不解析。判定看「文档真的用了」的编号——
  // 模板 styles.xml 里常带 List Number/List Bullet 这类未使用的列表样式，不能算。
  let numbering: TypesetProfile['numbering'];
  const usedStyleNumbered = [...counts.keys()].some(
    (styleId) => resolveStyle(parsedStyles, styleId)?.para.numbered === true
  );
  if (hasRealNumbering(documentXml) || usedStyleNumbered) {
    const headingNumbered = [...headingHits.values()].some((hit) => hit.resolved.para.numbered === true);
    numbering = { detected: true, ...(headingNumbered ? { headingNumbered: true } : {}) };
    warnings.push('检测到自动编号/多级列表：P0 不解析具体编号格式（一、/1.1/(1)），请在 Word 里手工确认');
    evidence.push({
      key: 'numbering',
      source: `${fileName} · styles.xml / document.xml`,
      quote: headingNumbered ? '标题样式带 numPr（自动编号）' : '文档使用自动编号',
      confidence: 0.6
    });
  }

  const coverFields: TypesetTemplateCoverField[] = [
    ...(base.cover.fields ?? []),
    ...(base.cover.textFields ?? [])
  ];
  const cover = { detected: base.cover.detected === true, fields: coverFields };
  if (cover.detected) {
    evidence.push({
      key: 'cover',
      source: `${fileName} · 首页`,
      quote: coverFields.map((field) => field.label).join('、').slice(0, 200) || '识别到封面内容',
      confidence: 0.8
    });
  }
  warnings.push(...base.warnings.filter((warning) => !warnings.includes(warning)));
  if (page.widthTw && page.heightTw) {
    // A4 竖版是常见基准，提醒用户核对纸张：模板/范文可能用 A4 以外的纸。
    const isA4 = Math.abs(page.widthTw - 11906) <= 20 && Math.abs(page.heightTw - 16838) <= 20;
    if (!isA4) warnings.push('纸张不是 A4（11906×16838 twips），应用前请确认是否符合学校要求');
  }

  return { page, styles, sections: base.sections, cover, numbering: numbering ?? { detected: false }, warnings, evidence };
}

/* ------------------------------- 说明文档 → 规格 ------------------------------- */

function parseProfileFromInstructions(filePath: string, fileName: string): DocxParseResult {
  const ext = extname(filePath).toLowerCase();
  let text: string;
  if (ext === '.docx' || ext === '.dotx' || ext === '.dotm') text = docxToText(filePath);
  else if (ext === '.doc' || ext === '.dot') throw new Error('旧版 .doc 说明暂不支持，请另存为 .docx 或 .txt');
  else text = readFileSync(filePath, 'utf8');
  if (text.length > MAX_TEXT_CHARS) text = text.slice(0, MAX_TEXT_CHARS);

  const parsed = parseTypesetInstructions(text);
  const settings = parsed.settings;
  const warnings: string[] = [];
  const evidence: TypesetProfileEvidence[] = [];
  const page: TypesetProfilePageSetup = {};
  if (settings.topMarginTw !== undefined) page.topMarginTw = settings.topMarginTw;
  if (settings.bottomMarginTw !== undefined) page.bottomMarginTw = settings.bottomMarginTw;
  if (settings.leftMarginTw !== undefined) page.leftMarginTw = settings.leftMarginTw;
  if (settings.rightMarginTw !== undefined) page.rightMarginTw = settings.rightMarginTw;
  const styles: TypesetProfile['styles'] = { headings: [] };
  if (
    settings.bodySizeHalfPts !== undefined ||
    settings.bodyLineRule !== undefined ||
    settings.bodyIndentChars !== undefined
  ) {
    styles.body = {
      ...(settings.bodySizeHalfPts !== undefined
        ? { font: { sizeHalfPt: settings.bodySizeHalfPts } }
        : {}),
      ...(settings.bodyLineRule !== undefined ? { lineRule: settings.bodyLineRule as 0 | 1 | 2 } : {}),
      ...(settings.bodyIndentChars !== undefined ? { indentChars: settings.bodyIndentChars } : {})
    };
  }
  const headingSizes: Array<[1 | 2 | 3, number | undefined]> = [
    [1, settings.heading1HalfPts],
    [2, settings.heading2HalfPts],
    [3, settings.heading3HalfPts]
  ];
  for (const [level, size] of headingSizes) {
    if (size === undefined) continue;
    styles.headings.push({ level, font: { sizeHalfPt: size } });
  }
  if (settings.bibliographyHalfPts !== undefined) {
    styles.bibliography = { font: { sizeHalfPt: settings.bibliographyHalfPts } };
  }
  for (const hint of parsed.hints) {
    evidence.push({ key: 'instructions', source: `${fileName}（说明文字）`, quote: hint, confidence: 0.6 });
  }
  if (parsed.hints.length === 0) {
    warnings.push('说明文档里没识别到页边距/字号/行距/缩进等参数，需要手工补或换一份更明确的说明');
  }
  warnings.push('说明文档只解析「文字写明的参数」：字体名、页眉页脚文字、封面字段需要从模板/范文补');
  return {
    page,
    styles,
    sections: [],
    cover: { detected: false, fields: [] },
    numbering: { detected: false },
    warnings,
    evidence
  };
}

/* ------------------------------- 合并与入口 ------------------------------- */

function mergeNonNull<T extends object>(base: T, next: T): T {
  const merged: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined || value === null) continue;
    if (merged[key] === undefined || merged[key] === null) merged[key] = value;
  }
  return merged as unknown as T;
}

function mergeParagraph(
  base: TypesetProfileParagraphFormat | undefined,
  next: TypesetProfileParagraphFormat | undefined
): TypesetProfileParagraphFormat | undefined {
  if (!base) return next;
  if (!next) return base;
  const font = base.font || next.font ? mergeNonNull(base.font ?? {}, next.font ?? {}) : undefined;
  return {
    ...next,
    ...base,
    ...(font ? { font } : {})
  };
}

/**
 * 合并两份规格：先到的（模板/范文）优先，后面的只补空缺；
 * 冲突写进 warnings，不静默覆盖。
 */
function mergeProfiles(primary: TypesetProfile, secondary: TypesetProfile, label: string): TypesetProfile {
  const warnings = [...primary.warnings];
  const evidence = [...primary.evidence];
  const page = mergeNonNull(primary.page, secondary.page);
  const body = mergeParagraph(primary.styles.body, secondary.styles.body);
  const headings = [...primary.styles.headings];
  for (const heading of secondary.styles.headings) {
    if (headings.some((existing) => existing.level === heading.level)) continue;
    headings.push(heading);
  }
  headings.sort((left, right) => left.level - right.level);
  const caption = mergeParagraph(primary.styles.caption, secondary.styles.caption);
  const bibliography = mergeParagraph(primary.styles.bibliography, secondary.styles.bibliography);

  for (const [key, value] of Object.entries(secondary.page)) {
    const existing = (primary.page as Record<string, unknown>)[key];
    if (existing !== undefined && existing !== value) {
      warnings.push(`参数冲突（${key}）：模板给 ${String(existing)}，${label} 给 ${String(value)}；已采用模板值`);
    }
  }
  const primaryBodySize = primary.styles.body?.font?.sizeHalfPt;
  const secondaryBodySize = secondary.styles.body?.font?.sizeHalfPt;
  if (
    primaryBodySize !== undefined &&
    secondaryBodySize !== undefined &&
    primaryBodySize !== secondaryBodySize
  ) {
    warnings.push(`正文/参考文献、正文与标题等字号冲突（正文字号 ${primaryBodySize / 2}pt vs ${secondaryBodySize / 2}pt），已采用模板值`);
  }

  const sources = [...primary.sources];
  for (const source of secondary.sources) {
    if (sources.some((existing) => existing.fileName === source.fileName && existing.sha256 === source.sha256)) {
      continue;
    }
    sources.push(source);
  }
  return {
    schemaVersion: 1,
    page,
    styles: {
      ...(body ? { body } : {}),
      headings,
      ...(caption ? { caption } : {}),
      ...(bibliography ? { bibliography } : {})
    },
    sections: primary.sections.length > 0 ? primary.sections : secondary.sections,
    cover: primary.cover.detected ? primary.cover : secondary.cover,
    numbering: primary.numbering?.detected ? primary.numbering : secondary.numbering,
    warnings: dedupe([...warnings, ...secondary.warnings]),
    evidence: [...evidence, ...secondary.evidence],
    sources
  };
}

function dedupe(warnings: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const warning of warnings) {
    if (seen.has(warning)) continue;
    seen.add(warning);
    out.push(warning);
  }
  return out;
}

function emptySource(fileName: string, kind: TypesetProfileSourceKind, bytes: Uint8Array): TypesetProfileSource {
  return {
    fileName,
    kind,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    addedAt: new Date().toISOString()
  };
}

function emptyProfile(): TypesetProfile {
  return {
    schemaVersion: 1,
    page: {},
    styles: { headings: [] },
    sections: [],
    cover: { detected: false, fields: [] },
    numbering: { detected: false },
    warnings: [],
    evidence: [],
    sources: []
  };
}

function detectKind(filePath: string, explicit?: TypesetProfileSourceKind): TypesetProfileSourceKind {
  if (explicit) return explicit;
  const ext = extname(filePath).toLowerCase();
  if (PAGE_DOCX_EXTENSIONS.has(ext)) return 'template';
  if (ext === '.txt' || ext === '.md') return 'instructions';
  return 'instructions';
}

/**
 * 从 1~5 个文件提取一份排版规格。
 * 顺序有意义：先给的模板/范文优先，说明文档只补空缺（冲突写 warnings）。
 */
export function extractTypesetProfile(sources: TypesetProfileSourceInput[]): TypesetProfile {
  if (!Array.isArray(sources) || sources.length === 0) throw new Error('至少需要一个文件');
  if (sources.length > MAX_SOURCES) throw new Error(`一次最多 ${MAX_SOURCES} 个文件`);
  let profile: TypesetProfile | undefined;
  for (const source of sources) {
    if (typeof source.path !== 'string' || !source.path.trim()) throw new Error('文件路径不能为空');
    const path = source.path.trim();
    const stat = statSync(path);
    if (!stat.isFile()) throw new Error('文件路径不是文件');
    const bytes: Uint8Array = new Uint8Array(readFileSync(path));
    const fileName = basename(path);
    const kind = detectKind(path, source.kind);
    const ext = extname(path).toLowerCase();
    let parsed: DocxParseResult;
    if (kind === 'instructions') {
      parsed = parseProfileFromInstructions(path, fileName);
    } else {
      if (!PAGE_DOCX_EXTENSIONS.has(ext)) {
        throw new Error(`「${fileName}」不是可解析的 Word 文件（支持 .docx/.dotx/.dotm；旧版 .doc 请另存为 .docx）`);
      }
      parsed = parseProfileFromDocx(bytes, fileName);
    }
    const next: TypesetProfile = {
      schemaVersion: 1,
      page: parsed.page,
      styles: parsed.styles,
      sections: parsed.sections,
      cover: parsed.cover,
      numbering: parsed.numbering,
      warnings: parsed.warnings,
      evidence: parsed.evidence,
      sources: [emptySource(fileName, kind, bytes)]
    };
    profile = profile ? mergeProfiles(profile, next, fileName) : next;
  }
  if (!profile) throw new Error('没有可解析的文件');
  if (Object.keys(profile.page).length === 0) {
    profile.warnings.push('没解析到页面设置（纸张/页边距），应用前需要手工补');
  }
  if (profile.styles.headings.length === 0) {
    profile.warnings.push('规格里没有标题格式：智能排版只能改正文/页面，标题需要模板或手工补');
  }
  return profile;
}

/* ------------------------------- 外部 JSON 归一化 ------------------------------- */

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function finiteNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (value < min || value > max) return undefined;
  return value;
}

function cleanString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function cleanFont(value: unknown): TypesetProfileFontFormat | undefined {
  const raw = asRecord(value);
  if (!raw) return undefined;
  const font: TypesetProfileFontFormat = {
    ...(cleanString(raw.eastAsia, 120) ? { eastAsia: cleanString(raw.eastAsia, 120) } : {}),
    ...(cleanString(raw.latin, 120) ? { latin: cleanString(raw.latin, 120) } : {}),
    ...(finiteNumber(raw.sizeHalfPt, 2, 200) !== undefined
      ? { sizeHalfPt: finiteNumber(raw.sizeHalfPt, 2, 200) }
      : {}),
    ...(typeof raw.bold === 'boolean' ? { bold: raw.bold } : {}),
    ...(typeof raw.italic === 'boolean' ? { italic: raw.italic } : {})
  };
  return Object.keys(font).length > 0 ? font : undefined;
}

function cleanParagraph(value: unknown): TypesetProfileParagraphFormat | undefined {
  const raw = asRecord(value);
  if (!raw) return undefined;
  const font = cleanFont(raw.font);
  const align = raw.align;
  const lineRule = finiteNumber(raw.lineRule, 0, 2);
  const paragraph: TypesetProfileParagraphFormat = {
    ...(font ? { font } : {}),
    ...(lineRule === 0 || lineRule === 1 || lineRule === 2 ? { lineRule } : {}),
    ...(finiteNumber(raw.lineTw, 0, 20000) !== undefined ? { lineTw: finiteNumber(raw.lineTw, 0, 20000) } : {}),
    ...(finiteNumber(raw.spaceBeforePt, 0, 500) !== undefined
      ? { spaceBeforePt: finiteNumber(raw.spaceBeforePt, 0, 500) }
      : {}),
    ...(finiteNumber(raw.spaceAfterPt, 0, 500) !== undefined
      ? { spaceAfterPt: finiteNumber(raw.spaceAfterPt, 0, 500) }
      : {}),
    ...(finiteNumber(raw.indentChars, 0, 10) !== undefined
      ? { indentChars: finiteNumber(raw.indentChars, 0, 10) }
      : {}),
    ...(align === 'left' || align === 'center' || align === 'right' || align === 'justify'
      ? { align }
      : {}),
    ...(finiteNumber(raw.outlineLevel, 1, 9) !== undefined
      ? { outlineLevel: finiteNumber(raw.outlineLevel, 1, 9) }
      : {})
  };
  return Object.keys(paragraph).length > 0 ? paragraph : undefined;
}

function cleanPage(value: unknown): TypesetProfilePageSetup {
  const raw = asRecord(value);
  if (!raw) return {};
  const page: TypesetProfilePageSetup = {};
  const keys: Array<keyof TypesetProfilePageSetup> = [
    'widthTw',
    'heightTw',
    'topMarginTw',
    'bottomMarginTw',
    'leftMarginTw',
    'rightMarginTw',
    'gutterTw',
    'headerTw',
    'footerTw'
  ];
  for (const key of keys) {
    const number = finiteNumber(raw[key], key === 'widthTw' || key === 'heightTw' ? 1000 : 0, 40000);
    if (number !== undefined) page[key] = number;
  }
  return page;
}

function cleanCover(value: unknown): TypesetProfile['cover'] {
  const raw = asRecord(value);
  const fields: TypesetTemplateCoverField[] = [];
  if (Array.isArray(raw?.fields)) {
    for (const entry of raw.fields.slice(0, 40)) {
      const field = asRecord(entry);
      const key = cleanString(field?.key, 60) ?? cleanString(field?.label, 60);
      if (!key) continue;
      fields.push({
        key,
        label: cleanString(field?.label, 60) ?? key,
        value: typeof field?.value === 'string' ? field.value.slice(0, 200) : '',
        source: field?.source === 'label' ? 'label' : 'placeholder'
      });
    }
  }
  return { detected: raw?.detected === true || fields.length > 0, fields };
}

function cleanSections(value: unknown): TypesetTemplateSection[] {
  if (!Array.isArray(value)) return [];
  const sections: TypesetTemplateSection[] = [];
  for (const entry of value.slice(0, 20)) {
    const raw = asRecord(entry);
    if (!raw) continue;
    const header = asRecord(raw.header) ?? {};
    const footer = asRecord(raw.footer) ?? {};
    const pageSetupRaw = asRecord(raw.pageSetup);
    const section: TypesetTemplateSection = {
      index: finiteNumber(raw.index, 1, 999) ?? sections.length + 1,
      header: {
        ...(cleanString(header.odd, 200) ? { odd: cleanString(header.odd, 200) } : {}),
        ...(cleanString(header.even, 200) ? { even: cleanString(header.even, 200) } : {}),
        ...(cleanString(header.first, 200) ? { first: cleanString(header.first, 200) } : {})
      },
      footer: {
        ...(cleanString(footer.odd, 200) ? { odd: cleanString(footer.odd, 200) } : {}),
        ...(cleanString(footer.even, 200) ? { even: cleanString(footer.even, 200) } : {}),
        ...(cleanString(footer.first, 200) ? { first: cleanString(footer.first, 200) } : {})
      }
    };
    if (pageSetupRaw) {
      const pageSetup = cleanPage(pageSetupRaw);
      if (
        pageSetup.widthTw !== undefined &&
        pageSetup.heightTw !== undefined &&
        pageSetup.topMarginTw !== undefined &&
        pageSetup.bottomMarginTw !== undefined &&
        pageSetup.leftMarginTw !== undefined &&
        pageSetup.rightMarginTw !== undefined
      ) {
        section.pageSetup = {
          widthTw: pageSetup.widthTw,
          heightTw: pageSetup.heightTw,
          topMarginTw: pageSetup.topMarginTw,
          bottomMarginTw: pageSetup.bottomMarginTw,
          leftMarginTw: pageSetup.leftMarginTw,
          rightMarginTw: pageSetup.rightMarginTw,
          gutterTw: pageSetup.gutterTw ?? 0
        };
      }
    }
    const pageNumber = asRecord(raw.pageNumber);
    if (pageNumber) {
      const style = pageNumber.style;
      section.pageNumber = {
        style: style === 'lowerRoman' || style === 'upperRoman' ? style : 'decimal',
        ...(finiteNumber(pageNumber.start, 0, 9999) !== undefined
          ? { start: finiteNumber(pageNumber.start, 0, 9999) }
          : {}),
        linkedToPrevious: pageNumber.linkedToPrevious === true
      };
    }
    sections.push(section);
  }
  return sections;
}

/**
 * 归一化外部（agent 生成 / 用户粘贴）的规格 JSON：只保留认识的字段并夹到合理范围。
 * 解析器自己的输出本来就是合法结构，这里主要防 agent 乱填。
 */
export function normalizeTypesetProfile(value: unknown): TypesetProfile {
  const raw = asRecord(value);
  if (!raw) throw new Error('profile 必须是对象');
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) {
    throw new Error('profile.schemaVersion 只支持 1');
  }
  const stylesRaw = asRecord(raw.styles) ?? {};
  const headings: TypesetProfileHeading[] = [];
  if (Array.isArray(stylesRaw.headings)) {
    for (const entry of stylesRaw.headings.slice(0, 9)) {
      const heading = asRecord(entry);
      const level = finiteNumber(heading?.level, 1, 9);
      if (level === undefined) continue;
      const format = cleanParagraph(heading) ?? {};
      headings.push({
        level,
        ...format,
        ...(cleanString(heading?.styleName, 60) ? { styleName: cleanString(heading?.styleName, 60) } : {})
      });
    }
  }
  headings.sort((left, right) => left.level - right.level);
  const body = cleanParagraph(stylesRaw.body);
  const caption = cleanParagraph(stylesRaw.caption);
  const bibliography = cleanParagraph(stylesRaw.bibliography);
  const evidence = Array.isArray(raw.evidence)
    ? raw.evidence
        .slice(0, 200)
        .map((entry) => {
          const record = asRecord(entry);
          const key = cleanString(record?.key, 120);
          const source = cleanString(record?.source, 300);
          if (!key || !source) return undefined;
          const item: TypesetProfileEvidence = {
            key,
            source,
            ...(cleanString(record?.quote, 400) ? { quote: cleanString(record?.quote, 400) } : {}),
            ...(finiteNumber(record?.confidence, 0, 1) !== undefined
              ? { confidence: finiteNumber(record?.confidence, 0, 1) }
              : {})
          };
          return item;
        })
        .filter((item): item is TypesetProfileEvidence => item !== undefined)
    : [];
  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings
        .slice(0, 100)
        .map((entry) => cleanString(entry, 300))
        .filter((entry): entry is string => entry !== undefined)
    : [];
  const numberingRaw = asRecord(raw.numbering);
  return {
    schemaVersion: 1,
    page: cleanPage(raw.page),
    styles: {
      ...(body ? { body } : {}),
      headings,
      ...(caption ? { caption } : {}),
      ...(bibliography ? { bibliography } : {})
    },
    sections: cleanSections(raw.sections),
    cover: cleanCover(raw.cover),
    numbering: {
      detected: numberingRaw?.detected === true,
      ...(numberingRaw?.headingNumbered === true ? { headingNumbered: true } : {})
    },
    warnings,
    evidence,
    sources: []
  };
}
