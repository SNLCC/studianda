import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/**
 * 模板保真合并器（v0.1.56）。
 *
 * 导出 DOCX 时，旧的合成器只从模板抽取 `TypesetProfile`（样式 / 页面设置 / 页眉页脚文字），
 * 然后从零重建一份新文档；模板原件的封面图片、封面排版、目录、分节位置与页眉页脚部件关系
 * 全都丢失。这里改为「以模板原件为基底」的合并：
 *
 * 1. 模板 `word/document.xml`、`styles.xml`、`numbering.xml`、`media/*`、
 *    `headers/footers`、`settings.xml`、`footnotes.xml` / `endnotes.xml` 原样保留；
 * 2. 找到模板里的 `{{正文}}` 占位符段落（段落文字完全匹配或包含该占位符），只把这一段落
 *    替换为生成稿件的 body 内容；占位符之前的封面 / 目录 / 图片与之后的尾节保持原样；
 * 3. 生成内容需要的样式按 `w:styleId` 补进模板样式表；图片复制进模板 `word/media/` 并
 *    新建不冲突的关系 id；超链接关系原样追加；脚注 / 尾注 / 批注 / 编号按 id 重映射后追加；
 * 4. 生成文档自己的 `sectPr` 去掉（保留模板的节属性）；生成内容里的分节符降级为分页符，
 *    并给出 warning；模板缺少 `word/_rels/document.xml.rels` / `[Content_Types].xml`
 *    或出现无法安全合并的关系类型时，抛 `TemplateMergeError`，调用方回退到旧重建路径。
 *
 * 只在「选用了模板且模板顶层段落里真的有 `{{正文}}` 占位符」时启用；其它情况
 * `inspectTemplateMerge` 返回不可合并，导出结果与旧版逐字节一致。
 */

/** OOXML 关系命名空间（word/_rels/document.xml.rels 里的 Type 前缀）。 */
const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** document.xml 根元素必须可用的命名空间前缀（生成内容会用到 w / r / m / wp / a / pic）。 */
const NAMESPACES: ReadonlyArray<readonly [string, string]> = [
  ['w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'],
  ['r', REL_BASE],
  ['m', 'http://schemas.openxmlformats.org/officeDocument/2006/math'],
  ['wp', 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'],
  ['a', 'http://schemas.openxmlformats.org/drawingml/2006/main'],
  ['pic', 'http://schemas.openxmlformats.org/drawingml/2006/picture']
];

const CONTENT_TYPE = {
  styles: 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml',
  numbering: 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml',
  footnotes: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml',
  endnotes: 'application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml',
  comments: 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml'
} as const;

/** 图片扩展名 → MIME（与 docx-writer 的 IMAGE_CONTENT_TYPES 同口径，再补几个常见别名）。 */
const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  svg: 'image/svg+xml'
};

/** `{{正文}}`（允许大括号内空白）。 */
const BODY_PLACEHOLDER_RE = /\{\{\s*正文\s*\}\}/;
/** 整个段落只由 `{{正文}}` 组成。 */
const EXACT_BODY_PLACEHOLDER_RE = /^\s*\{\{\s*正文\s*\}\}\s*$/;

/** 合并失败（可回退）的原因。调用方捕获后回退到旧重建路径。 */
export class TemplateMergeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateMergeError';
  }
}

export interface TemplateMergePlan {
  /** 模板顶层段落里找到了 `{{正文}}` 占位符。 */
  placeholderFound: boolean;
  /** 占位符存在，但不在顶层段落（例如在表格单元格里），不能安全替换。 */
  placeholderNested: boolean;
  /** 可以走保真合并。 */
  mergeable: boolean;
  /** 不能合并给用户看的中文原因；没有占位符时为 null（旧行为，无需额外提示）。 */
  reason: string | null;
  /** 模板 document.xml 里的 sectPr 数量（含封面节与正文节）。 */
  sectionCount: number;
  /** 模板里是否有 word/media/* 图片（封面图片）。 */
  hasMedia: boolean;
}

export interface TemplateMergeRequest {
  /** 模板原始 docx 字节。 */
  templateBytes: Uint8Array;
  /** 由 buildDocx 生成的稿件 docx 字节。 */
  generatedBytes: Uint8Array;
}

export type TemplateMergeOutcome =
  | { merged: true; bytes: Uint8Array; warnings: string[] }
  | { merged: false; reason: string; warnings: string[] };

// ---------------------------------------------------------------- 基础 XML 工具

function codePointText(value: number): string {
  try {
    if (!Number.isFinite(value) || value < 0 || value > 0x10ffff) return '';
    return String.fromCodePoint(value);
  } catch {
    return '';
  }
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => codePointText(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, decimal: string) => codePointText(Number(decimal)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    // &amp; 最后解，避免「&amp;lt;」被二次解码成「<」。
    .replace(/&amp;/g, '&');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function attrOf(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`(?:^|\\s)${escapeRegExp(name)}="([^"]*)"`));
  return match ? decodeXml(match[1] ?? '') : undefined;
}

function textOf(data: Uint8Array | undefined): string | null {
  return data ? strFromU8(data) : null;
}

/** 标签结束位置（跳过属性值里的 `>`）。 */
function findTagEnd(xml: string, from: number): number {
  let quote: string | null = null;
  for (let index = from; index < xml.length; index += 1) {
    const char = xml[index]!;
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') return index;
  }
  return -1;
}

interface XmlElement {
  name: string;
  /** 元素在原文中的起止下标（含首尾标签）。 */
  start: number;
  end: number;
  xml: string;
}

/** 找同名闭合标签（考虑同名嵌套；注释 / CDATA / 处理指令直接跳过）。 */
function findMatchingClose(xml: string, from: number, name: string, limit: number): number {
  let depth = 1;
  let index = from;
  while (index < limit) {
    const open = xml.indexOf('<', index);
    if (open < 0 || open >= limit) return -1;
    if (xml.startsWith('<!--', open)) {
      const close = xml.indexOf('-->', open + 4);
      index = close < 0 ? limit : close + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', open)) {
      const close = xml.indexOf(']]>', open + 9);
      index = close < 0 ? limit : close + 3;
      continue;
    }
    if (xml.startsWith('<?', open)) {
      const close = xml.indexOf('?>', open + 2);
      index = close < 0 ? limit : close + 2;
      continue;
    }
    const tagEnd = findTagEnd(xml, open);
    if (tagEnd < 0 || tagEnd >= limit) return -1;
    const raw = xml.slice(open, tagEnd + 1);
    const closeMatch = /^<\s*\/\s*([A-Za-z_][\w.:-]*)/.exec(raw);
    if (closeMatch) {
      if (closeMatch[1] === name) {
        depth -= 1;
        if (depth === 0) return open;
      }
      index = tagEnd + 1;
      continue;
    }
    const openMatch = /^<\s*([A-Za-z_][\w.:-]*)/.exec(raw);
    if (openMatch && openMatch[1] === name && !/\/\s*>$/.test(raw)) depth += 1;
    index = tagEnd + 1;
  }
  return -1;
}

/** 解析一段区间里的顶层元素（w:body 的直接子节点）。 */
function parseElements(xml: string, start: number, end: number): XmlElement[] {
  const elements: XmlElement[] = [];
  let index = start;
  while (index < end) {
    const open = xml.indexOf('<', index);
    if (open < 0 || open >= end) break;
    if (xml.startsWith('<!--', open)) {
      const close = xml.indexOf('-->', open + 4);
      index = close < 0 ? end : close + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', open)) {
      const close = xml.indexOf(']]>', open + 9);
      index = close < 0 ? end : close + 3;
      continue;
    }
    if (xml.startsWith('<?', open)) {
      const close = xml.indexOf('?>', open + 2);
      index = close < 0 ? end : close + 2;
      continue;
    }
    const tagEnd = findTagEnd(xml, open);
    if (tagEnd < 0 || tagEnd >= end) break;
    const raw = xml.slice(open, tagEnd + 1);
    if (/^<\s*\//.test(raw)) {
      index = tagEnd + 1;
      continue;
    }
    const nameMatch = /^<\s*([A-Za-z_][\w.:-]*)/.exec(raw);
    if (!nameMatch) {
      index = tagEnd + 1;
      continue;
    }
    const name = nameMatch[1]!;
    if (/\/\s*>$/.test(raw)) {
      elements.push({ name, start: open, end: tagEnd + 1, xml: raw });
      index = tagEnd + 1;
      continue;
    }
    const close = findMatchingClose(xml, tagEnd + 1, name, end);
    if (close < 0) break;
    const closeTagEnd = xml.indexOf('>', close);
    if (closeTagEnd < 0) break;
    elements.push({ name, start: open, end: closeTagEnd + 1, xml: xml.slice(open, closeTagEnd + 1) });
    index = closeTagEnd + 1;
  }
  return elements;
}

interface ParsedBody {
  /** `<w:body …>` 结束后的下标。 */
  contentStart: number;
  /** `</w:body>` 的起点。 */
  contentEnd: number;
  elements: XmlElement[];
}

function parseBody(documentXml: string): ParsedBody | null {
  const open = /<w:body\b[^>]*>/.exec(documentXml);
  if (!open) return null;
  const contentStart = open.index + open[0].length;
  const contentEnd = documentXml.lastIndexOf('</w:body>');
  if (contentEnd < contentStart) return null;
  return {
    contentStart,
    contentEnd,
    elements: parseElements(documentXml, contentStart, contentEnd)
  };
}

/** 元素里的可见文字：去掉所有标签并解 XML 实体。 */
function elementText(xml: string): string {
  return decodeXml(xml.replace(/<[^>]*>/g, ''));
}

interface PlaceholderHit {
  element: XmlElement;
  /** 段落文字只有占位符（替换时不会丢其它文字）。 */
  exact: boolean;
  /** 顶层段落里占位符出现的次数。 */
  count: number;
}

function findTopLevelPlaceholder(body: ParsedBody): PlaceholderHit | null {
  let hit: PlaceholderHit | null = null;
  let count = 0;
  for (const element of body.elements) {
    if (element.name !== 'w:p') continue;
    const text = elementText(element.xml);
    if (!BODY_PLACEHOLDER_RE.test(text)) continue;
    count += 1;
    if (!hit) hit = { element, exact: EXACT_BODY_PLACEHOLDER_RE.test(text), count: 0 };
  }
  if (hit) hit.count = count;
  return hit;
}

/** 模板根元素上必须存在的命名空间；前缀被占用成别的 URI 时视为不可合并。 */
function namespaceConflicts(documentXml: string): string[] {
  const root = /<w:document\b[^>]*>/.exec(documentXml);
  if (!root) return ['缺少 w:document 根元素'];
  const conflicts: string[] = [];
  for (const [prefix, uri] of NAMESPACES) {
    const declared = new RegExp(`xmlns:${prefix}\\s*=\\s*"([^"]*)"`).exec(root[0]);
    if (declared && declared[1] !== uri) conflicts.push(prefix);
  }
  return conflicts;
}

/** 给模板根元素补上生成内容需要的命名空间声明（已声明的不动）。 */
function ensureRootNamespaces(documentXml: string): string {
  const root = /<w:document\b[^>]*>/.exec(documentXml);
  if (!root) throw new TemplateMergeError('模板缺少 w:document 根元素');
  const additions: string[] = [];
  for (const [prefix, uri] of NAMESPACES) {
    const declared = new RegExp(`xmlns:${prefix}\\s*=\\s*"([^"]*)"`).exec(root[0]);
    if (!declared) additions.push(` xmlns:${prefix}="${uri}"`);
  }
  if (additions.length === 0) return documentXml;
  const rootTag = root[0];
  const patched = `${rootTag.slice(0, -1)}${additions.join('')}>`;
  return documentXml.slice(0, root.index) + patched + documentXml.slice(root.index + rootTag.length);
}

// ---------------------------------------------------------------- 关系 / 内容类型

interface Relationship {
  id: string;
  type: string;
  target: string;
  targetMode?: string;
}

function parseRelationships(xml: string): Relationship[] {
  const list: Relationship[] = [];
  for (const tag of xml.match(/<Relationship\b[^>]*?\/?>/g) ?? []) {
    const id = attrOf(tag, 'Id');
    const type = attrOf(tag, 'Type');
    const target = attrOf(tag, 'Target');
    if (!id || !type || !target) continue;
    const targetMode = attrOf(tag, 'TargetMode');
    list.push({ id, type, target, ...(targetMode ? { targetMode } : {}) });
  }
  return list;
}

/** 关系 Target → zip 内路径（相对 word/，规范化后必须留在 word/ 下）。 */
function packagePartPath(target: string): string {
  const raw = target.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!raw) throw new TemplateMergeError('关系目标为空');
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) throw new TemplateMergeError(`外部关系目标不能作为部件复制：${target}`);
  const joined = raw.startsWith('word/') ? raw : `word/${raw}`;
  const segments: string[] = [];
  for (const segment of joined.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') throw new TemplateMergeError(`关系目标越出文档目录：${target}`);
    segments.push(segment);
  }
  if (segments[0] !== 'word' || segments.length < 2) {
    throw new TemplateMergeError(`关系目标不在 word/ 下：${target}`);
  }
  return segments.join('/');
}

function isStandardPartTarget(target: string, expected: string): boolean {
  try {
    return packagePartPath(target) === `word/${expected}`;
  } catch {
    return false;
  }
}

interface MergeState {
  /** 模板 zip 的全部部件（会被原地追加 / 覆盖，再整体打包）。 */
  files: Record<string, Uint8Array>;
  relsXml: string;
  contentTypesXml: string;
  usedRelIds: Set<string>;
  relCounter: number;
  mediaCounter: number;
  warnings: string[];
}

function appendRelationship(
  state: MergeState,
  type: string,
  target: string,
  targetMode?: string
): string {
  if (!/<\/Relationships>\s*$/.test(state.relsXml)) {
    throw new TemplateMergeError('模板关系部件结构无法识别');
  }
  let id = '';
  do {
    state.relCounter += 1;
    id = `rIdSdMerge${state.relCounter}`;
  } while (state.usedRelIds.has(id));
  state.usedRelIds.add(id);
  const mode = targetMode ? ` TargetMode="${escapeXml(targetMode)}"` : '';
  state.relsXml = state.relsXml.replace(
    /<\/Relationships>\s*$/,
    `<Relationship Id="${id}" Type="${escapeXml(type)}" Target="${escapeXml(target)}"${mode}/></Relationships>`
  );
  return id;
}

/**
 * 确保某类关系存在：已有同类关系时复用（目标必须是标准部件，否则视为模板结构特殊、回退），
 * 没有时追加一条。返回关系 id。
 */
function ensureRelationship(state: MergeState, type: string, target: string): string {
  const existing = parseRelationships(state.relsXml).find((rel) => rel.type === type);
  if (existing) {
    if (!isStandardPartTarget(existing.target, target)) {
      throw new TemplateMergeError(`模板的 ${target} 关系指向非标准位置：${existing.target}`);
    }
    return existing.id;
  }
  return appendRelationship(state, type, target);
}

function ensureContentTypeOverride(state: MergeState, partName: string, contentType: string): void {
  const existingTag = new RegExp(
    `<Override\\b[^>]*PartName="${escapeRegExp(partName)}"[^>]*?>`
  ).exec(state.contentTypesXml);
  if (existingTag) {
    const declared = attrOf(existingTag[0], 'ContentType');
    if (declared && declared !== contentType) {
      throw new TemplateMergeError(`模板的 ${partName} 内容类型与导出不一致：${declared}`);
    }
    return;
  }
  if (!/<\/Types>\s*$/.test(state.contentTypesXml)) {
    throw new TemplateMergeError('模板 [Content_Types].xml 结构无法识别');
  }
  state.contentTypesXml = state.contentTypesXml.replace(
    /<\/Types>\s*$/,
    `<Override PartName="${escapeXml(partName)}" ContentType="${escapeXml(contentType)}"/></Types>`
  );
}

function ensureDefaultContentType(state: MergeState, extension: string, contentType: string): void {
  const existingTag = new RegExp(
    `<Default\\b[^>]*Extension="${escapeRegExp(extension)}"[^>]*?>`,
    'i'
  ).exec(state.contentTypesXml);
  if (existingTag) {
    const declared = attrOf(existingTag[0], 'ContentType');
    if (declared && declared.toLowerCase() !== contentType.toLowerCase()) {
      throw new TemplateMergeError(`模板的 .${extension} 图片内容类型与导出不一致：${declared}`);
    }
    return;
  }
  if (!/<\/Types>\s*$/.test(state.contentTypesXml)) {
    throw new TemplateMergeError('模板 [Content_Types].xml 结构无法识别');
  }
  state.contentTypesXml = state.contentTypesXml.replace(
    /<\/Types>\s*$/,
    `<Default Extension="${escapeXml(extension)}" ContentType="${escapeXml(contentType)}"/></Types>`
  );
}

function declaredDefaultContentType(contentTypesXml: string, extension: string): string | undefined {
  const tag = new RegExp(
    `<Default\\b[^>]*Extension="${escapeRegExp(extension)}"[^>]*?>`,
    'i'
  ).exec(contentTypesXml);
  return tag ? attrOf(tag[0], 'ContentType') : undefined;
}

// ---------------------------------------------------------------- 样式合并

interface StyleMergeResult {
  xml: string | null;
  added: number;
}

/** 把生成文档里有、模板里没有的样式按 styleId 去重后补进模板样式表。 */
function mergeStyleXml(templateXml: string | null, generatedXml: string | null): StyleMergeResult {
  if (!generatedXml) return { xml: templateXml, added: 0 };
  if (!templateXml) return { xml: generatedXml, added: 0 };
  const existing = new Set(
    [...templateXml.matchAll(/<w:style\b[^>]*\bw:styleId="([^"]*)"/g)].map((match) => match[1] ?? '')
  );
  const additions: string[] = [];
  for (const block of generatedXml.match(/<w:style\b[\s\S]*?<\/w:style>/g) ?? []) {
    const idMatch = /<w:style\b[^>]*\bw:styleId="([^"]*)"/.exec(block);
    const id = idMatch ? decodeXml(idMatch[1] ?? '') : '';
    if (!id || existing.has(id)) continue;
    existing.add(id);
    additions.push(block);
  }
  if (additions.length === 0) return { xml: templateXml, added: 0 };
  if (!/<\/w:styles>\s*$/.test(templateXml)) {
    throw new TemplateMergeError('模板样式表结构无法识别');
  }
  return {
    xml: templateXml.replace(/<\/w:styles>\s*$/, `${additions.join('')}</w:styles>`),
    added: additions.length
  };
}

// ---------------------------------------------------------------- 图片 / 超链接关系

function importGeneratedRelations(
  state: MergeState,
  generatedZip: Record<string, Uint8Array>,
  insertedXml: string
): string {
  const generatedRelsXml = textOf(generatedZip['word/_rels/document.xml.rels']);
  const generatedRels = new Map(
    (generatedRelsXml ? parseRelationships(generatedRelsXml) : []).map((rel) => [rel.id, rel])
  );
  const order: string[] = [];
  for (const match of insertedXml.matchAll(/\br:(?:id|embed|link)="([^"]*)"/g)) {
    const id = match[1] ?? '';
    if (id && !order.includes(id)) order.push(id);
  }
  if (order.length === 0) return insertedXml;

  const remap = new Map<string, string>();
  for (const oldId of order) {
    const rel = generatedRels.get(oldId);
    if (!rel) throw new TemplateMergeError(`生成正文引用了不存在的关系 id：${oldId}`);
    if (rel.type.endsWith('/image')) {
      remap.set(oldId, importImage(state, generatedZip, rel));
      continue;
    }
    if (rel.type.endsWith('/hyperlink') || rel.targetMode?.toLowerCase() === 'external') {
      remap.set(oldId, appendRelationship(state, rel.type, rel.target, 'External'));
      continue;
    }
    throw new TemplateMergeError(`生成正文含暂不支持保真合并的关系类型：${rel.type}`);
  }
  let output = insertedXml;
  for (const [oldId, newId] of remap) {
    output = output
      .replaceAll(`r:id="${oldId}"`, `r:id="${newId}"`)
      .replaceAll(`r:embed="${oldId}"`, `r:embed="${newId}"`)
      .replaceAll(`r:link="${oldId}"`, `r:link="${newId}"`);
  }
  return output;
}

/** 把生成文档的一张图片复制进模板 media 并新建关系 id；模板原有图片关系保持不变。 */
function importImage(
  state: MergeState,
  generatedZip: Record<string, Uint8Array>,
  relation: Relationship
): string {
  const sourcePath = packagePartPath(relation.target);
  const data = generatedZip[sourcePath];
  if (!data) throw new TemplateMergeError(`生成文档缺少图片部件：${sourcePath}`);
  const extensionMatch = /\.([A-Za-z0-9]+)$/.exec(sourcePath);
  if (!extensionMatch) throw new TemplateMergeError(`图片部件缺少扩展名：${sourcePath}`);
  const extension = extensionMatch[1]!.toLowerCase();
  const generatedContentTypes = textOf(generatedZip['[Content_Types].xml']) ?? '';
  const contentType =
    declaredDefaultContentType(generatedContentTypes, extension) ?? IMAGE_CONTENT_TYPES[extension];
  if (!contentType) throw new TemplateMergeError(`无法确定图片内容类型：${sourcePath}`);
  ensureDefaultContentType(state, extension, contentType);

  const baseName = sourcePath.slice(sourcePath.lastIndexOf('/') + 1);
  let destination = `word/media/${baseName}`;
  if (state.files[destination]) {
    do {
      state.mediaCounter += 1;
      destination = `word/media/studianda-merge-${state.mediaCounter}.${extension}`;
    } while (state.files[destination]);
  }
  state.files[destination] = data;
  return appendRelationship(state, relation.type, destination.replace(/^word\//, ''));
}

// ---------------------------------------------------------------- 注释 / 批注部件

type NoteKind = 'footnote' | 'endnote' | 'comment';

interface NotePartSpec {
  kind: NoteKind;
  partName: string;
  itemTag: string;
  rootCloseTag: string;
  relationshipType: string;
  contentType: string;
  /** 正文里指向该部件的引用标签（w:xxxReference / commentRangeStart 等）。 */
  referenceTags: readonly string[];
}

const NOTE_PARTS: Record<NoteKind, NotePartSpec> = {
  footnote: {
    kind: 'footnote',
    partName: 'word/footnotes.xml',
    itemTag: 'w:footnote',
    rootCloseTag: '</w:footnotes>',
    relationshipType: `${REL_BASE}/footnotes`,
    contentType: CONTENT_TYPE.footnotes,
    referenceTags: ['w:footnoteReference']
  },
  endnote: {
    kind: 'endnote',
    partName: 'word/endnotes.xml',
    itemTag: 'w:endnote',
    rootCloseTag: '</w:endnotes>',
    relationshipType: `${REL_BASE}/endnotes`,
    contentType: CONTENT_TYPE.endnotes,
    referenceTags: ['w:endnoteReference']
  },
  comment: {
    kind: 'comment',
    partName: 'word/comments.xml',
    itemTag: 'w:comment',
    rootCloseTag: '</w:comments>',
    relationshipType: `${REL_BASE}/comments`,
    contentType: CONTENT_TYPE.comments,
    referenceTags: ['w:commentRangeStart', 'w:commentRangeEnd', 'w:commentReference']
  }
};

function itemBlocks(xml: string, itemTag: string): string[] {
  return xml.match(new RegExp(`<${itemTag}\\b[\\s\\S]*?<\\/${itemTag}>`, 'g')) ?? [];
}

function itemId(block: string, itemTag: string): number | undefined {
  const open = new RegExp(`^<${itemTag}\\b[^>]*>`).exec(block);
  if (!open) return undefined;
  const raw = attrOf(open[0], 'w:id');
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) ? value : undefined;
}

function isSeparatorNote(block: string, itemTag: string): boolean {
  const open = new RegExp(`^<${itemTag}\\b[^>]*>`).exec(block);
  if (!open) return false;
  const type = attrOf(open[0], 'w:type');
  return type === 'separator' || type === 'continuationSeparator' || type === 'continuationNotice';
}

function replaceItemId(block: string, itemTag: string, id: number): string {
  return block.replace(
    new RegExp(`^<${itemTag}\\b[^>]*>`),
    (open: string) => open.replace(/\bw:id="[^"]*"/, `w:id="${id}"`)
  );
}

/**
 * 合并脚注 / 尾注 / 批注部件，返回「生成文档旧 id → 合并后 id」。
 *
 * - 模板没有该部件：整份复制生成部件（id 不变），补关系与内容类型；
 * - 模板已有：保留模板原有条目（正文里的引用 id 不动），生成条目追加并重新编号；
 * - 分隔线条目（-1 / 0）不重复追加。
 */
function mergeNotePart(
  state: MergeState,
  generatedZip: Record<string, Uint8Array>,
  spec: NotePartSpec
): Map<number, number> {
  const remap = new Map<number, number>();
  const generatedXml = textOf(generatedZip[spec.partName]);
  if (!generatedXml) return remap;
  const generatedItems = itemBlocks(generatedXml, spec.itemTag).filter(
    (block) => !isSeparatorNote(block, spec.itemTag)
  );
  if (generatedItems.length === 0) return remap;

  const existingData = state.files[spec.partName];
  if (!existingData) {
    state.files[spec.partName] = generatedZip[spec.partName]!;
    ensureRelationship(state, spec.relationshipType, spec.partName.replace(/^word\//, ''));
    ensureContentTypeOverride(state, `/${spec.partName}`, spec.contentType);
    for (const block of generatedItems) {
      const id = itemId(block, spec.itemTag);
      if (id !== undefined) remap.set(id, id);
    }
    return remap;
  }

  const existingXml = strFromU8(existingData);
  let maxId = 0;
  for (const block of itemBlocks(existingXml, spec.itemTag)) {
    const id = itemId(block, spec.itemTag);
    if (id !== undefined && id > maxId) maxId = id;
  }
  const additions: string[] = [];
  for (const block of generatedItems) {
    const oldId = itemId(block, spec.itemTag);
    if (oldId === undefined) continue;
    maxId += 1;
    remap.set(oldId, maxId);
    additions.push(replaceItemId(block, spec.itemTag, maxId));
  }
  if (additions.length === 0) return remap;
  if (!existingXml.includes(spec.rootCloseTag)) {
    throw new TemplateMergeError(`模板 ${spec.partName} 结构无法识别`);
  }
  const mergedXml = existingXml.replace(
    spec.rootCloseTag,
    `${additions.join('')}${spec.rootCloseTag}`
  );
  state.files[spec.partName] = strToU8(mergedXml);
  ensureRelationship(state, spec.relationshipType, spec.partName.replace(/^word\//, ''));
  ensureContentTypeOverride(state, `/${spec.partName}`, spec.contentType);
  return remap;
}

/** 把生成正文里的注释 / 批注引用 id 换成合并后的 id；引用了不存在的条目时回退。 */
function remapNoteReferences(
  insertedXml: string,
  spec: NotePartSpec,
  remap: Map<number, number>
): string {
  let output = insertedXml;
  for (const tag of spec.referenceTags) {
    output = output.replace(
      new RegExp(`<${tag}\\b([^>]*?)\\bw:id="(\\d+)"`, 'g'),
      (whole: string, before: string, raw: string) => {
        const oldId = Number(raw);
        const next = remap.get(oldId);
        if (next === undefined) {
          throw new TemplateMergeError(`生成正文引用了不存在的${spec.kind === 'comment' ? '批注' : '注释'} id：${oldId}`);
        }
        return `<${tag}${before}w:id="${next}"`;
      }
    );
  }
  return output;
}

// ---------------------------------------------------------------- 编号合并

/** 合并生成文档的 numbering.xml（numId / abstractNumId 重映射），返回 numId 映射。 */
function mergeNumbering(
  state: MergeState,
  generatedZip: Record<string, Uint8Array>
): Map<number, number> {
  const remap = new Map<number, number>();
  const generatedXml = textOf(generatedZip['word/numbering.xml']);
  if (!generatedXml) return remap;
  // 图片项目符号会通过 word/_rels/numbering.xml.rels 引用 media：这种编号不能安全拼接。
  if (generatedZip['word/_rels/numbering.xml.rels'] || /\br:(?:id|embed|link)=/.test(generatedXml)) {
    throw new TemplateMergeError('生成内容含图片项目符号编号，暂不支持保真合并');
  }
  const abstractBlocks = generatedXml.match(/<w:abstractNum\b[\s\S]*?<\/w:abstractNum>/g) ?? [];
  const numBlocks = generatedXml.match(/<w:num\b[\s\S]*?<\/w:num>/g) ?? [];
  if (abstractBlocks.length === 0 && numBlocks.length === 0) return remap;

  const existingXml = textOf(state.files['word/numbering.xml']);
  if (!existingXml) {
    state.files['word/numbering.xml'] = generatedZip['word/numbering.xml']!;
    ensureRelationship(state, `${REL_BASE}/numbering`, 'numbering.xml');
    ensureContentTypeOverride(state, '/word/numbering.xml', CONTENT_TYPE.numbering);
    for (const block of numBlocks) {
      const open = /^<w:num\b[^>]*>/.exec(block);
      const raw = open ? attrOf(open[0], 'w:numId') : undefined;
      const id = raw !== undefined ? Number(raw) : Number.NaN;
      if (Number.isInteger(id)) remap.set(id, id);
    }
    return remap;
  }

  let maxAbstract = 0;
  for (const match of existingXml.matchAll(/<w:abstractNum\b[^>]*\bw:abstractNumId="(\d+)"/g)) {
    maxAbstract = Math.max(maxAbstract, Number(match[1]));
  }
  let maxNum = 0;
  for (const match of existingXml.matchAll(/<w:num\b[^>]*\bw:numId="(\d+)"/g)) {
    maxNum = Math.max(maxNum, Number(match[1]));
  }

  const abstractRemap = new Map<number, number>();
  const abstractAdditions: string[] = [];
  for (const block of abstractBlocks) {
    const match = /^<w:abstractNum\b[^>]*\bw:abstractNumId="(\d+)"/.exec(block);
    if (!match) continue;
    const oldId = Number(match[1]);
    maxAbstract += 1;
    abstractRemap.set(oldId, maxAbstract);
    abstractAdditions.push(
      block.replace(/^(<w:abstractNum\b[^>]*?)w:abstractNumId="\d+"/, `$1w:abstractNumId="${maxAbstract}"`)
    );
  }
  const numAdditions: string[] = [];
  for (const block of numBlocks) {
    const match = /^<w:num\b[^>]*\bw:numId="(\d+)"/.exec(block);
    if (!match) continue;
    const oldId = Number(match[1]);
    maxNum += 1;
    remap.set(oldId, maxNum);
    let rewritten = block.replace(/^(<w:num\b[^>]*?)w:numId="\d+"/, `$1w:numId="${maxNum}"`);
    rewritten = rewritten.replace(
      /<w:abstractNumId\b[^>]*\bw:val="(\d+)"/g,
      (whole: string, raw: string) => {
        const target = abstractRemap.get(Number(raw));
        return target === undefined ? whole : whole.replace(/w:val="\d+"/, `w:val="${target}"`);
      }
    );
    numAdditions.push(rewritten);
  }

  // CT_Numbering：abstractNum 必须都排在 num 之前。
  let mergedXml = existingXml;
  if (abstractAdditions.length > 0) {
    const firstNum = mergedXml.search(/<w:num\b/);
    if (firstNum >= 0) {
      mergedXml = mergedXml.slice(0, firstNum) + abstractAdditions.join('') + mergedXml.slice(firstNum);
    } else {
      mergedXml = mergedXml.replace(/<\/w:numbering>\s*$/, `${abstractAdditions.join('')}</w:numbering>`);
    }
  }
  if (numAdditions.length > 0) {
    if (!/<\/w:numbering>\s*$/.test(mergedXml)) {
      throw new TemplateMergeError('模板 numbering.xml 结构无法识别');
    }
    mergedXml = mergedXml.replace(/<\/w:numbering>\s*$/, `${numAdditions.join('')}</w:numbering>`);
  }
  state.files['word/numbering.xml'] = strToU8(mergedXml);
  ensureRelationship(state, `${REL_BASE}/numbering`, 'numbering.xml');
  ensureContentTypeOverride(state, '/word/numbering.xml', CONTENT_TYPE.numbering);
  return remap;
}

function remapNumberingReferences(insertedXml: string, remap: Map<number, number>): string {
  if (remap.size === 0) return insertedXml;
  return insertedXml.replace(
    /<w:numId\b([^>]*?)\bw:val="(\d+)"/g,
    (whole: string, before: string, raw: string) => {
      const id = Number(raw);
      if (id === 0) return whole;
      const next = remap.get(id);
      if (next === undefined) {
        throw new TemplateMergeError(`生成正文引用了不存在的编号 id：${id}`);
      }
      return `<w:numId${before}w:val="${next}"`;
    }
  );
}

// ---------------------------------------------------------------- 文档级 id 去重

function nextMaxId(xml: string, pattern: RegExp): number {
  let max = 0;
  for (const match of xml.matchAll(pattern)) {
    const value = Number(match[2] ?? match[1]);
    if (Number.isInteger(value) && value > max) max = value;
  }
  return max;
}

/**
 * 生成正文里的书签 id / 图片 docPr id / 修订 id 在模板里可能已被占用：
 * 统一重新编号，保证合并后的 document.xml 内不出现重复 id。
 */
function remapDocumentIds(insertedXml: string, templateDocumentXml: string): string {
  let output = insertedXml;

  const bookmarkIds = new Map<string, string>();
  let bookmarkMax = nextMaxId(
    templateDocumentXml,
    /<w:bookmark(?:Start|End)\b[^>]*?\bw:id="(\d+)"/g
  );
  output = output.replace(
    /<w:bookmark(?:Start|End)\b[^>]*?\bw:id="(\d+)"/g,
    (whole: string, raw: string) => {
      let next = bookmarkIds.get(raw);
      if (!next) {
        bookmarkMax += 1;
        next = String(bookmarkMax);
        bookmarkIds.set(raw, next);
      }
      return whole.replace(/w:id="\d+"/, `w:id="${next}"`);
    }
  );

  const docPrIds = new Map<string, string>();
  let docPrMax = nextMaxId(templateDocumentXml, /<wp:docPr\b[^>]*?\bid="(\d+)"/g);
  output = output.replace(/<wp:docPr\b[^>]*?\bid="(\d+)"/g, (whole: string, raw: string) => {
    let next = docPrIds.get(raw);
    if (!next) {
      docPrMax += 1;
      next = String(docPrMax);
      docPrIds.set(raw, next);
    }
    return whole.replace(/\bid="\d+"/, `id="${next}"`);
  });

  const revisionIds = new Map<string, string>();
  let revisionMax = nextMaxId(
    templateDocumentXml,
    /<w:(?:ins|del)\b[^>]*?\bw:id="(\d+)"/g
  );
  output = output.replace(
    /<w:(?:ins|del)\b[^>]*?\bw:id="(\d+)"/g,
    (whole: string, raw: string) => {
      let next = revisionIds.get(raw);
      if (!next) {
        revisionMax += 1;
        next = String(revisionMax);
        revisionIds.set(raw, next);
      }
      return whole.replace(/w:id="\d+"/, `w:id="${next}"`);
    }
  );
  return output;
}

// ---------------------------------------------------------------- 生成正文提取

interface GeneratedBody {
  xml: string;
  /** 被降级为分页符的分节符数量。 */
  flattenedSections: number;
}

/**
 * 取生成文档 `w:body` 的直接子节点，去掉它自己的 sectPr；
 * 生成内容里的分节符（段落 pPr 里的 sectPr）降级为显式分页符。
 */
function extractGeneratedBody(generatedZip: Record<string, Uint8Array>): GeneratedBody {
  const documentXml = textOf(generatedZip['word/document.xml']);
  if (!documentXml) throw new TemplateMergeError('生成文档缺少 word/document.xml');
  const body = parseBody(documentXml);
  if (!body) throw new TemplateMergeError('生成文档正文结构无法识别');
  const chunks: string[] = [];
  let flattenedSections = 0;
  for (const element of body.elements) {
    if (element.name === 'w:sectPr') continue;
    if (element.name === 'w:p' && /<w:sectPr\b/.test(element.xml)) {
      flattenedSections += 1;
      chunks.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      continue;
    }
    chunks.push(element.xml);
  }
  if (chunks.length === 0) throw new TemplateMergeError('生成文档没有正文内容');
  return { xml: chunks.join(''), flattenedSections };
}

// ---------------------------------------------------------------- 对外：可行性检查

/**
 * 只看模板判断能否走保真合并（预检与导出共用）。
 * 不读稿件；生成内容侧的兼容性在真正合并时再检查（不合格同样回退）。
 */
export function inspectTemplateMerge(templateBytes: Uint8Array): TemplateMergePlan {
  const failed = (reason: string, placeholderNested = false): TemplateMergePlan => ({
    placeholderFound: false,
    placeholderNested,
    mergeable: false,
    reason,
    sectionCount: 0,
    hasMedia: false
  });
  try {
    const zip = unzipSync(templateBytes) as Record<string, Uint8Array>;
    const documentXml = textOf(zip['word/document.xml']);
    if (!documentXml) return failed('模板缺少 word/document.xml');
    const sectionCount = (documentXml.match(/<w:sectPr\b/g) ?? []).length;
    const hasMedia = Object.keys(zip).some((name) => name.startsWith('word/media/'));
    const body = parseBody(documentXml);
    if (!body) return failed('模板正文结构无法识别');
    const conflicts = namespaceConflicts(documentXml);
    if (conflicts.length > 0) {
      return failed(`模板根元素的命名空间前缀与导出内容冲突：${conflicts.join('、')}`);
    }
    const placeholder = findTopLevelPlaceholder(body);
    if (!placeholder) {
      const nested = BODY_PLACEHOLDER_RE.test(elementText(documentXml));
      return {
        placeholderFound: false,
        placeholderNested: nested,
        mergeable: false,
        reason: nested ? '占位符不在顶层段落里（可能在表格或文本框内）' : null,
        sectionCount,
        hasMedia
      };
    }
    if (!zip['word/_rels/document.xml.rels']) {
      return {
        placeholderFound: true,
        placeholderNested: false,
        mergeable: false,
        reason: '模板缺少关系部件（word/_rels/document.xml.rels）',
        sectionCount,
        hasMedia
      };
    }
    // 包级关系（_rels/.rels → officeDocument）缺了就是坏包：合并只会原样继承，
    // 输出 Word 打不开；这里直接判定不可合并，让调用方回退到旧重建路径。
    if (!zip['_rels/.rels']) {
      return {
        placeholderFound: true,
        placeholderNested: false,
        mergeable: false,
        reason: '模板缺少包级关系部件（_rels/.rels）',
        sectionCount,
        hasMedia
      };
    }
    if (!zip['[Content_Types].xml']) {
      return {
        placeholderFound: true,
        placeholderNested: false,
        mergeable: false,
        reason: '模板缺少 [Content_Types].xml',
        sectionCount,
        hasMedia
      };
    }
    return {
      placeholderFound: true,
      placeholderNested: false,
      mergeable: true,
      reason: null,
      sectionCount,
      hasMedia
    };
  } catch (error) {
    return failed(`模板无法解压：${error instanceof Error ? error.message : '未知错误'}`);
  }
}

// ---------------------------------------------------------------- 对外：真正合并

/**
 * 以模板原件为基底合并生成稿件。调用方应先确认 `inspectTemplateMerge().mergeable === true`；
 * 这里仍会重新检查一次，并在任何无法安全合并的情况下返回 `{ merged: false }`，绝不写坏文档。
 */
export function mergeGeneratedDocxIntoTemplate(request: TemplateMergeRequest): TemplateMergeOutcome {
  const warnings: string[] = [];
  try {
    const templateZip = unzipSync(request.templateBytes) as Record<string, Uint8Array>;
    const generatedZip = unzipSync(request.generatedBytes) as Record<string, Uint8Array>;
    if (!templateZip['_rels/.rels']) {
      throw new TemplateMergeError('模板缺少包级关系部件（_rels/.rels）');
    }

    const templateDocumentXml = textOf(templateZip['word/document.xml']);
    if (!templateDocumentXml) throw new TemplateMergeError('模板缺少 word/document.xml');
    const templateBody = parseBody(templateDocumentXml);
    if (!templateBody) throw new TemplateMergeError('模板正文结构无法识别');
    const placeholder = findTopLevelPlaceholder(templateBody);
    if (!placeholder) throw new TemplateMergeError('模板里没有可替换的 {{正文}} 占位符');
    if (placeholder.count > 1) {
      warnings.push('模板里有多个 {{正文}} 占位符，只把第一个替换为正文。');
    }
    if (!placeholder.exact) {
      warnings.push('占位符段落还包含其它文字，已整段替换为正文（这些文字不会出现在导出里）。');
    }
    const conflicts = namespaceConflicts(templateDocumentXml);
    if (conflicts.length > 0) {
      throw new TemplateMergeError(`模板根元素的命名空间前缀与导出内容冲突：${conflicts.join('、')}`);
    }
    const relsXml = textOf(templateZip['word/_rels/document.xml.rels']);
    if (!relsXml) throw new TemplateMergeError('模板缺少关系部件（word/_rels/document.xml.rels）');
    const contentTypesXml = textOf(templateZip['[Content_Types].xml']);
    if (!contentTypesXml) throw new TemplateMergeError('模板缺少 [Content_Types].xml');

    const state: MergeState = {
      files: { ...templateZip },
      relsXml,
      contentTypesXml,
      usedRelIds: new Set(parseRelationships(relsXml).map((rel) => rel.id)),
      relCounter: 0,
      mediaCounter: 0,
      warnings
    };

    const generatedBody = extractGeneratedBody(generatedZip);
    if (generatedBody.flattenedSections > 0) {
      warnings.push(
        `生成正文含 ${generatedBody.flattenedSections} 个分节符；模板保真合并时已降级为分页符（模板自身的分节位置保持不变）。`
      );
    }

    // 1) 样式：按 styleId 补齐模板缺失的样式（生成段落引用的样式必须存在）。
    const styleResult = mergeStyleXml(
      textOf(templateZip['word/styles.xml']),
      textOf(generatedZip['word/styles.xml'])
    );
    if (styleResult.xml) {
      state.files['word/styles.xml'] = strToU8(styleResult.xml);
      ensureRelationship(state, `${REL_BASE}/styles`, 'styles.xml');
      ensureContentTypeOverride(state, '/word/styles.xml', CONTENT_TYPE.styles);
    }

    // 2) 正文 XML：先补关系（图片 / 超链接），再合并注释与编号，最后做文档级 id 去重。
    let insertedXml = importGeneratedRelations(state, generatedZip, generatedBody.xml);
    for (const kind of ['footnote', 'endnote', 'comment'] as const) {
      const spec = NOTE_PARTS[kind];
      const remap = mergeNotePart(state, generatedZip, spec);
      if (remap.size > 0) insertedXml = remapNoteReferences(insertedXml, spec, remap);
    }
    const numberingRemap = mergeNumbering(state, generatedZip);
    insertedXml = remapNumberingReferences(insertedXml, numberingRemap);
    insertedXml = remapDocumentIds(insertedXml, templateDocumentXml);

    // 3) 替换占位符段落。占位符所在段落本身就是分节段落时，先把分节位置保留成空段落，
    //    正文插到分节之后，避免封面节与正文节被合并。
    const paragraphProps = /<w:pPr\b[\s\S]*?<\/w:pPr>/.exec(placeholder.element.xml);
    const keepsSection = paragraphProps ? /<w:sectPr\b/.test(paragraphProps[0]) : false;
    const replacement = keepsSection
      ? `<w:p>${paragraphProps![0]}</w:p>${insertedXml}`
      : insertedXml;
    const mergedDocumentXml = ensureRootNamespaces(
      templateDocumentXml.slice(0, placeholder.element.start) +
        replacement +
        templateDocumentXml.slice(placeholder.element.end)
    );
    state.files['word/document.xml'] = strToU8(mergedDocumentXml);
    state.files['word/_rels/document.xml.rels'] = strToU8(state.relsXml);
    state.files['[Content_Types].xml'] = strToU8(state.contentTypesXml);

    return { merged: true, bytes: zipSync(state.files), warnings };
  } catch (error) {
    return {
      merged: false,
      reason: error instanceof Error ? error.message : '未知错误',
      warnings
    };
  }
}
