import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { basename, extname, join } from 'node:path';
import { unzipSync } from 'fflate';
import type {
  TypesetTemplateApplyOptions,
  TypesetTemplateCapabilities,
  TypesetTemplateCoverField,
  TypesetTemplateDetail,
  TypesetTemplateLicense,
  TypesetTemplateManifest,
  TypesetTemplateSection,
  TypesetTemplateStyleSummary,
  TypesetTemplateSummary
} from '@studianda/shared';

/**
 * 格式模板库存储（P1）：
 * `<dataDir>/typeset-templates/<id>/source.<ext>` + `manifest.json`。
 *
 * 源文件副本只读保存，manifest 是解析结果 + 用户可编辑项（名称/备注/许可/默认勾选）。
 * 解析是「尽力而为」：解析不到的项写进 warnings，由后续版本补齐。
 */

const MANIFEST_FILE = 'manifest.json';
const SOURCE_DIR = 'typeset-templates';
const MAX_SOURCE_BYTES = 80 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.docx', '.dotx', '.dotm', '.doc', '.dot']);

export function templatesRoot(dataDir: string): string {
  return join(dataDir, SOURCE_DIR);
}

function templateDir(dataDir: string, id: string): string {
  return join(templatesRoot(dataDir), id);
}

function manifestPath(dataDir: string, id: string): string {
  return join(templateDir(dataDir, id), MANIFEST_FILE);
}

function readManifest(dataDir: string, id: string): TypesetTemplateManifest | undefined {
  try {
    return JSON.parse(readFileSync(manifestPath(dataDir, id), 'utf8')) as TypesetTemplateManifest;
  } catch {
    return undefined;
  }
}

function writeManifest(dataDir: string, manifest: TypesetTemplateManifest): void {
  mkdirSync(templateDir(dataDir, manifest.id), { recursive: true });
  writeFileSync(manifestPath(dataDir, manifest.id), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

export function listTypesetTemplates(dataDir: string): TypesetTemplateSummary[] {
  const root = templatesRoot(dataDir);
  if (!existsSync(root)) return [];
  const summaries: TypesetTemplateSummary[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = readManifest(dataDir, entry.name);
    if (!manifest) continue;
    summaries.push({
      id: manifest.id,
      name: manifest.name,
      editable: manifest.editable,
      sourceFileName: manifest.source.fileName,
      importedAt: manifest.source.importedAt,
      sectionCount: manifest.sections.length,
      coverFieldCount:
        manifest.cover.fields.length + (manifest.cover.textFields?.length ?? 0),
      hasPageNumbers: manifest.sections.some((section) => !!section.pageNumber)
    });
  }
  return summaries.sort((left, right) => right.importedAt.localeCompare(left.importedAt));
}

/** 推导模板能力：哪些字段模板里真的有，界面据此置灰。 */
export function typesetTemplateCapabilities(
  manifest: TypesetTemplateManifest
): TypesetTemplateCapabilities {
  const styleNames = manifest.styles.map((style) => style.name);
  const headingLevels: number[] = [];
  for (const name of styleNames) {
    const chinese = name.match(/^标题\s*([1-9])$/);
    const english = name.match(/^heading\s*([1-9])$/i);
    const level = chinese ? Number(chinese[1]) : english ? Number(english[1]) : 0;
    if (level >= 1 && level <= 9 && !headingLevels.includes(level)) headingLevels.push(level);
  }
  headingLevels.sort((left, right) => left - right);
  const hasStyle = (names: string[]): boolean =>
    styleNames.some((name) => names.some((candidate) => name === candidate || name.toLowerCase() === candidate.toLowerCase()));
  const hasAnyHeader = (slot: 'odd' | 'even' | 'first'): boolean =>
    manifest.sections.some((section) => section.header[slot] !== undefined);
  const hasAnyFooter = (slot: 'odd' | 'even' | 'first'): boolean =>
    manifest.sections.some((section) => section.footer[slot] !== undefined);
  return {
    pageSetup: manifest.sections.some((section) => !!section.pageSetup),
    body: hasStyle(['正文', 'Normal', 'Body Text', 'BodyText']),
    headingLevels,
    caption: hasStyle(['题注', 'Caption']),
    bibliography: hasStyle(['参考文献', '参考文献表', 'Bibliography', 'References']),
    headersOdd: hasAnyHeader('odd'),
    headersEven: hasAnyHeader('even'),
    headersFirst: hasAnyHeader('first'),
    footersOdd: hasAnyFooter('odd'),
    footersEven: hasAnyFooter('even'),
    footersFirst: hasAnyFooter('first'),
    pageNumbers: manifest.sections.some((section) => !!section.pageNumber),
    cover: manifest.cover.detected === true || manifest.cover.fields.length > 0,
    bibliographyFormat: hasStyle(['参考文献', '参考文献表', 'Bibliography', 'References'])
  };
}

/** 模板详情：manifest + 能力 + 正文占位符 + 标题样式（旧 manifest 现场补齐）。 */
export function buildTypesetTemplateDetail(
  manifest: TypesetTemplateManifest,
  filePath?: string
): TypesetTemplateDetail {
  const capabilities = manifest.capabilities ?? typesetTemplateCapabilities(manifest);
  const headingStyles = manifest.styles
    .map((style) => style.name)
    .filter((name) => /^(标题\s*[1-9]|heading\s*[1-9])$/i.test(name));
  return {
    ...manifest,
    capabilities,
    headingStyles,
    bodyPlaceholder:
      manifest.bodyPlaceholder ??
      detectBodyPlaceholder(manifest) ?? { found: false, sectionIndex: null },
    ...(filePath ? { filePath } : {})
  };
}

/** 旧 manifest 没存正文占位符位置：从标题/样式信息里无法判断，退化为「没有」。 */
function detectBodyPlaceholder(
  manifest: TypesetTemplateManifest
): TypesetTemplateDetail['bodyPlaceholder'] | null {
  return manifest.cover.placeholders.includes('正文')
    ? { found: true, sectionIndex: null }
    : null;
}

export function getTypesetTemplate(dataDir: string, id: string): TypesetTemplateManifest | undefined {
  return readManifest(dataDir, id);
}

export function typesetTemplateFile(dataDir: string, id: string): string | undefined {
  const manifest = readManifest(dataDir, id);
  if (!manifest) return undefined;
  const ext = extname(manifest.source.fileName).toLowerCase();
  const file = join(templateDir(dataDir, id), `source${ext}`);
  return existsSync(file) ? file : undefined;
}

export interface ImportTypesetTemplateInput {
  path: string;
  name?: string;
  license?: TypesetTemplateLicense;
}

export function importTypesetTemplate(
  dataDir: string,
  input: ImportTypesetTemplateInput
): TypesetTemplateManifest {
  const ext = extname(input.path).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`不支持的文件类型：${ext || '(无扩展名)'}；请用 .docx/.dotx/.dotm/.doc/.dot`);
  }
  const stat = statSync(input.path);
  if (!stat.isFile()) throw new Error('模板路径不是文件');
  if (stat.size > MAX_SOURCE_BYTES) throw new Error('模板文件超过 80MB，请精简后再导入');

  const bytes = readFileSync(input.path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const id = randomUUID();
  const dir = templateDir(dataDir, id);
  mkdirSync(dir, { recursive: true });
  const sourceName = `source${ext}`;
  copyFileSync(input.path, join(dir, sourceName));

  const parsed = parseTemplateFile(bytes, ext);
  const manifest: TypesetTemplateManifest = {
    schemaVersion: 1,
    id,
    name: (input.name ?? basename(input.path, extname(input.path))).slice(0, 80) || '未命名模板',
    editable: true,
    source: {
      fileName: basename(input.path),
      sha256,
      size: stat.size,
      importedAt: new Date().toISOString()
    },
    license: input.license ?? { kind: 'unknown' },
    notes: '',
    apply: defaultApplyOptions(),
    sections: parsed.sections,
    cover: parsed.cover,
    styles: parsed.styles,
    warnings: parsed.warnings
  };
  manifest.capabilities = typesetTemplateCapabilities(manifest);
  manifest.bodyPlaceholder = parsed.bodyPlaceholder;
  // 默认勾选只打开模板真正提供的字段，避免用户勾了却什么也没发生。
  manifest.apply = defaultApplyForCapabilities(manifest.capabilities);
  writeManifest(dataDir, manifest);
  return manifest;
}

export interface UpdateTypesetTemplateInput {
  name?: string;
  notes?: string;
  license?: TypesetTemplateLicense;
  apply?: TypesetTemplateApplyOptions;
}

export function updateTypesetTemplate(
  dataDir: string,
  id: string,
  input: UpdateTypesetTemplateInput
): TypesetTemplateManifest | undefined {
  const manifest = readManifest(dataDir, id);
  if (!manifest) return undefined;
  if (typeof input.name === 'string' && input.name.trim()) {
    manifest.name = input.name.trim().slice(0, 80);
  }
  if (typeof input.notes === 'string') manifest.notes = input.notes.slice(0, 2000);
  if (input.license) manifest.license = input.license;
  if (input.apply) manifest.apply = input.apply;
  writeManifest(dataDir, manifest);
  return manifest;
}

export function deleteTypesetTemplate(dataDir: string, id: string): boolean {
  const manifest = readManifest(dataDir, id);
  if (!manifest) return false;
  rmSync(templateDir(dataDir, id), { recursive: true, force: true });
  return true;
}

function defaultApplyOptions(): TypesetTemplateApplyOptions {
  return {
    pageSetup: true,
    styles: {
      body: true,
      headingLevels: [1, 2, 3, 4, 5],
      caption: true,
      bibliography: true
    },
    headers: { odd: true, even: true, first: true },
    footers: { odd: true, even: true, first: true },
    pageNumbers: true,
    cover: true,
    bibliographyFormat: true
  };
}

/** 按模板能力给默认勾选：模板没有的字段默认不勾。 */
function defaultApplyForCapabilities(capabilities: TypesetTemplateCapabilities): TypesetTemplateApplyOptions {
  return {
    pageSetup: capabilities.pageSetup,
    styles: {
      body: capabilities.body,
      headingLevels: [...capabilities.headingLevels],
      caption: capabilities.caption,
      bibliography: capabilities.bibliography
    },
    headers: {
      odd: capabilities.headersOdd,
      even: capabilities.headersEven,
      first: capabilities.headersFirst
    },
    footers: {
      odd: capabilities.footersOdd,
      even: capabilities.footersEven,
      first: capabilities.footersFirst
    },
    pageNumbers: capabilities.pageNumbers,
    cover: capabilities.cover,
    bibliographyFormat: capabilities.bibliographyFormat
  };
}

/* ------------------------------ parsing ------------------------------ */

export interface ParsedTemplate {
  sections: TypesetTemplateSection[];
  cover: TypesetTemplateManifest['cover'];
  styles: TypesetTemplateStyleSummary[];
  bodyPlaceholder: { found: boolean; sectionIndex: number | null };
  warnings: string[];
}

function attr(tag: string, name: string): string | undefined {
  const pattern = new RegExp(`\\b${name}="([^"]*)"`);
  const match = tag.match(pattern);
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

function stripXmlText(xml: string): string {
  return decodeXml(
    xml
      .replace(/<w:tab\/>/g, ' ')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:br\/>/g, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

/** 逐段提取正文文字（保留段落边界；封面识别需要「标签 + 值」在同一段）。 */
function paragraphTexts(xml: string): string[] {
  return xml
    .split(/<\/w:p>/)
    .map((block) =>
      decodeXml(
        block
          .replace(/<w:tab\/>/g, ' ')
          .replace(/<w:br\/>/g, ' ')
          .replace(/<[^>]+>/g, '')
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200)
    )
    .filter((text) => text.length > 0);
}

/** 封面常见文字标签（封面往往不是占位符，而是「学校名称：XX大学」这种纯文本）。 */
const COVER_LABELS = [
  '学校名称',
  '学校代码',
  '学校',
  '学院',
  '院系',
  '系别',
  '专业',
  '班级',
  '姓名',
  '学号',
  '指导教师',
  '导师',
  '作者',
  '论文题目',
  '题目',
  '日期',
  '密级',
  '中图分类号',
  'UDC'
];

/** 识别封面：`{{}}` 占位符优先；没有占位符时按首页常见标签判断，并提取「标签后文字」。 */
function detectCover(
  paragraphs: string[],
  placeholders: string[]
): TypesetTemplateManifest['cover'] {
  const head = paragraphs.slice(0, 40);
  const headText = head.join('\n');
  const fields: TypesetTemplateCoverField[] = placeholders.map((label) => ({
    key: label,
    label,
    value: '',
    source: 'placeholder'
  }));
  const textFields: TypesetTemplateCoverField[] = [];
  for (const line of head) {
    // 占位符行已由 fields 覆盖，不再重复识别成纯文本字段。
    if (line.includes('{{') && line.includes('}}')) continue;
    for (const label of COVER_LABELS) {
      const index = line.indexOf(label);
      if (index < 0) continue;
      const rest = line.slice(index + label.length).replace(/^[\s:：、.]+/, '').trim();
      if (!rest || rest.length > 60) continue;
      if (placeholders.includes(label)) continue;
      if (textFields.some((field) => field.key === label)) continue;
      if (COVER_LABELS.some((other) => other !== label && rest.includes(other))) continue;
      textFields.push({ key: label, label, value: '', source: 'label', current: rest });
      break;
    }
  }
  const detected = placeholders.length > 0 || textFields.length >= 2;
  return {
    sections: detected ? [1] : [],
    placeholders,
    fields,
    detected,
    ...(textFields.length > 0 ? { textFields } : {}),
    ...(detected ? { previewText: headText.slice(0, 800) } : {})
  };
}

function relsMap(zip: Record<string, Uint8Array>): Map<string, string> {
  const map = new Map<string, string>();
  const rels = zip['word/_rels/document.xml.rels'];
  if (!rels) return map;
  const xml = new TextDecoder('utf-8').decode(rels);
  for (const tag of xml.match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = attr(tag, 'Id');
    const target = attr(tag, 'Target');
    if (id && target) map.set(id, target.startsWith('word/') ? target : `word/${target.replace(/^\//, '')}`);
  }
  return map;
}

function partText(zip: Record<string, Uint8Array>, relTarget: string | undefined): string | undefined {
  if (!relTarget) return undefined;
  const data = zip[relTarget];
  if (!data) return undefined;
  const text = stripXmlText(new TextDecoder('utf-8').decode(data));
  return text || undefined;
}

function parseSection(
  sectPr: string,
  index: number,
  zip: Record<string, Uint8Array>,
  rels: Map<string, string>
): TypesetTemplateSection {
  const section: TypesetTemplateSection = { index, header: {}, footer: {} };

  const pgSz = (sectPr.match(/<w:pgSz\b[^>]*>/) ?? [])[0];
  const pgMar = (sectPr.match(/<w:pgMar\b[^>]*>/) ?? [])[0];
  if (pgSz || pgMar) {
    const number = (value: string | undefined): number => (value ? Number(value) : 0);
    section.pageSetup = {
      widthTw: number(pgSz ? attr(pgSz, 'w:w') : undefined),
      heightTw: number(pgSz ? attr(pgSz, 'w:h') : undefined),
      topMarginTw: number(pgMar ? attr(pgMar, 'w:top') : undefined),
      bottomMarginTw: number(pgMar ? attr(pgMar, 'w:bottom') : undefined),
      leftMarginTw: number(pgMar ? attr(pgMar, 'w:left') : undefined),
      rightMarginTw: number(pgMar ? attr(pgMar, 'w:right') : undefined),
      gutterTw: number(pgMar ? attr(pgMar, 'w:gutter') : undefined)
    };
  }

  const headerRefs = sectPr.match(/<w:headerReference\b[^>]*>/g) ?? [];
  const footerRefs = sectPr.match(/<w:footerReference\b[^>]*>/g) ?? [];
  const applyRefs = (
    tags: string[],
    slot: 'header' | 'footer'
  ): boolean => {
    let linked = true;
    for (const tag of tags) {
      const type = attr(tag, 'w:type') ?? 'default';
      const rid = attr(tag, 'r:id');
      const text = partText(zip, rid ? rels.get(rid) : undefined);
      if (!text) continue;
      linked = false;
      if (type === 'default') section[slot].odd = text;
      else if (type === 'even') section[slot].even = text;
      else if (type === 'first') section[slot].first = text;
    }
    return linked;
  };
  const headerLinked = applyRefs(headerRefs, 'header');
  const footerLinked = applyRefs(footerRefs, 'footer');

  const pgNumType = (sectPr.match(/<w:pgNumType\b[^>]*>/) ?? [])[0];
  if (pgNumType) {
    const fmt = attr(pgNumType, 'w:fmt');
    const start = attr(pgNumType, 'w:start');
    section.pageNumber = {
      style: fmt === 'lowerRoman' ? 'lowerRoman' : fmt === 'upperRoman' ? 'upperRoman' : 'decimal',
      ...(start !== undefined && start !== '' ? { start: Number(start) } : {}),
      linkedToPrevious: headerLinked && footerLinked
    };
  }
  return section;
}

/**
 * 解析 .docx 结构（分节/页眉页脚/页码/封面/样式摘要）。
 * 导出给「排版规格」提取复用：模板库存原件，规格只取参数，两者共用同一套解析。
 */
export function parseDocx(bytes: Uint8Array): ParsedTemplate {
  const zip = unzipSync(bytes) as Record<string, Uint8Array>;
  const docXml = zip['word/document.xml'];
  if (!docXml) throw new Error('不是有效的 .docx/.dotx（缺少 word/document.xml）');
  const xml = new TextDecoder('utf-8').decode(docXml);
  const warnings: string[] = [];

  const rels = relsMap(zip);
  const sectPrTags = xml.match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g) ?? [];
  if (sectPrTags.length === 0) warnings.push('没有找到分节信息（section）');
  const sections = sectPrTags.slice(0, 20).map((sectPr, index) => parseSection(sectPr, index + 1, zip, rels));
  if (sectPrTags.length > 20) warnings.push(`分节数过多（${sectPrTags.length}），只保存前 20 节`);

  // 封面：识别 `{{字段}}` 占位符；没有占位符时按首页的学校/姓名/学号等纯文本标签识别。
  // 「正文」占位符是保真合并的插入点，不当作封面字段。
  const paragraphs = paragraphTexts(xml);
  const bodyText = paragraphs.join('\n');
  const placeholders: string[] = [];
  for (const match of bodyText.matchAll(/\{\{([^{}]{1,30})\}\}/g)) {
    const label = (match[1] ?? '').trim();
    if (!label || label === '正文' || placeholders.includes(label)) continue;
    placeholders.push(label);
  }
  const cover = detectCover(paragraphs, placeholders);
  if (!cover.detected) {
    warnings.push(
      '未识别到封面：可在模板首页用 {{学校名称}} 这类占位符，或直接写学校名称/姓名/学号等封面文字'
    );
  }
  const bodyPlaceholder = {
    found: /\{\{\s*正文\s*\}\}/.test(bodyText),
    sectionIndex: null as number | null
  };

  // 样式：只保留段落样式摘要（前 120 个）。
  const styles: TypesetTemplateStyleSummary[] = [];
  const stylesXml = zip['word/styles.xml'];
  if (stylesXml) {
    const stylesText = new TextDecoder('utf-8').decode(stylesXml);
    for (const block of stylesText.match(/<w:style\b[\s\S]*?<\/w:style>/g) ?? []) {
      const type = attr(block, 'w:type') ?? 'paragraph';
      if (type !== 'paragraph') continue;
      const nameMatch = block.match(/<w:name\b[^>]*w:val="([^"]*)"/);
      const name = nameMatch ? nameMatch[1] : attr(block, 'w:styleId');
      if (!name) continue;
      const sz = block.match(/<w:sz\b[^>]*w:val="(\d+)"/);
      const eastAsia = block.match(/<w:rFonts\b[^>]*w:eastAsia="([^"]*)"/);
      const ascii = block.match(/<w:rFonts\b[^>]*w:ascii="([^"]*)"/);
      styles.push({
        name,
        type,
        ...(eastAsia ? { eastAsiaFont: eastAsia[1] } : {}),
        ...(ascii ? { latinFont: ascii[1] } : {}),
        ...(sz ? { sizePt: Number(sz[1]) / 2 } : {})
      });
      if (styles.length >= 120) {
        warnings.push('样式数超过 120 个，只保存前 120 个');
        break;
      }
    }
  }

  return {
    sections,
    cover,
    styles,
    bodyPlaceholder,
    warnings
  };
}

function parseTemplateFile(bytes: Uint8Array, ext: string): ParsedTemplate {
  if (ext === '.doc' || ext === '.dot') {
    return {
      sections: [],
      cover: { sections: [], placeholders: [], fields: [], detected: false, textFields: [] },
      styles: [],
      bodyPlaceholder: { found: false, sectionIndex: null },
      warnings: ['旧版 .doc/.dot 二进制格式无法解析分节与页眉页脚；建议另存为 .docx/.dotx 后重新导入']
    };
  }
  try {
    return parseDocx(bytes);
  } catch (error) {
    return {
      sections: [],
      cover: { sections: [], placeholders: [], fields: [], detected: false, textFields: [] },
      styles: [],
      bodyPlaceholder: { found: false, sectionIndex: null },
      warnings: [error instanceof Error ? error.message : '模板解析失败']
    };
  }
}
