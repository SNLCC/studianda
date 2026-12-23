import {
  MANUSCRIPT_SCHEMA_VERSION,
  type InlineNode,
  type ManuscriptBlock,
  type ManuscriptFile
} from '@studianda/shared';

/**
 * 语义稿件的结构校验（无 I/O）。
 *
 * 校验失败的保存必须拒绝，不能把坏结构写到磁盘上。这里也检查引用完整性
 * （noteRef / assetId / crossRef / aiStatement），但样式与模板是否存在由
 * 渲染 / 导出前检查负责，因为它们依赖可变的库状态。
 */

const MAX_MANUSCRIPT_BYTES = 8_000_000;
const MAX_BLOCKS = 20_000;
const MAX_TEXT_LENGTH = 1_000_000;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const BLOCK_ROLES = new Set([
  'acknowledgements',
  'authorContributions',
  'funding',
  'conflictOfInterest',
  'dataAvailability',
  'appendix',
  'other'
]);
const INLINE_MARKS = new Set(['strong', 'em', 'sup', 'sub', 'underline', 'strike']);
const TABLE_STYLES = new Set(['grid', 'three-line', 'plain']);
const LIST_STYLES = new Set([
  'bullet', 'circle', 'square', 'decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman'
]);
const LOCATOR_LABELS = new Set([
  'page',
  'chapter',
  'section',
  'paragraph',
  'volume',
  'issue',
  'figure',
  'table',
  'note'
]);
const CITATION_PART_KINDS = new Set(['preface', 'introduction', 'chapter', 'appendix', 'other']);
const CREATOR_ROLES = new Set(['author', 'editor', 'contributor', 'reviewer', 'translator']);

function validateCreatorList(value: unknown, path: string): void {
  const list = arrayAt(value, path);
  if (list.length > 100) fail(path, '责任者最多 100 项');
  for (const [index, raw] of list.entries()) {
    const creator = objectAt(raw, `${path}[${index}]`);
    if (typeof creator.role !== 'string' || !CREATOR_ROLES.has(creator.role)) {
      fail(`${path}[${index}].role`, '不支持的责任者角色');
    }
    optionalString(creator.family, `${path}[${index}].family`, { max: 200 });
    optionalString(creator.given, `${path}[${index}].given`, { max: 200 });
    optionalString(creator.literal, `${path}[${index}].literal`, { max: 300 });
    const family = typeof creator.family === 'string' ? creator.family.trim() : '';
    const given = typeof creator.given === 'string' ? creator.given.trim() : '';
    const literal = typeof creator.literal === 'string' ? creator.literal.trim() : '';
    if (!family && !given && !literal) fail(path, `第 ${index + 1} 位责任者姓名为空`);
  }
}

export function validateCitationPart(value: unknown, path = 'part'): void {
  const part = objectAt(value, path);
  if (typeof part.kind !== 'string' || !CITATION_PART_KINDS.has(part.kind)) {
    fail(`${path}.kind`, '不支持的析出部分类型');
  }
  stringAt(part.title, `${path}.title`, { allowEmpty: false, max: 300 });
  for (const field of ['authors', 'containerAuthors', 'editors', 'translators'] as const) {
    if (part[field] !== undefined) validateCreatorList(part[field], `${path}.${field}`);
  }
  for (const [field, max] of [
    ['pageRange', 100],
    ['containerTitle', 300],
    ['publisher', 200],
    ['publisherPlace', 120],
    ['year', 40],
    ['edition', 80],
    ['volume', 80],
    ['doi', 200]
  ] as const) {
    optionalString(part[field], `${path}.${field}`, { max });
  }
}

export class ManuscriptValidationError extends Error {
  constructor(message: string) {
    super(`稿件结构校验失败：${message}`);
    this.name = 'ManuscriptValidationError';
  }
}

function fail(path: string, message: string): never {
  throw new ManuscriptValidationError(`${path} ${message}`);
}

function objectAt(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, '必须是对象');
  return value as Record<string, unknown>;
}

function arrayAt(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, '必须是数组');
  return value;
}

function stringAt(value: unknown, path: string, options: { allowEmpty?: boolean; max?: number } = {}): string {
  if (typeof value !== 'string') fail(path, '必须是字符串');
  if (options.allowEmpty === false && value.trim().length === 0) fail(path, '不能为空');
  if (options.max !== undefined && value.length > options.max) fail(path, `过长（最多 ${options.max} 字符）`);
  return value;
}

function optionalString(value: unknown, path: string, options: { allowEmpty?: boolean; max?: number } = {}): void {
  if (value !== undefined) stringAt(value, path, options);
}

function optionalBoolean(value: unknown, path: string): void {
  if (value !== undefined && typeof value !== 'boolean') fail(path, '必须是布尔值');
}

function idAt(value: unknown, path: string, ids: Set<string>): string {
  const id = stringAt(value, path);
  if (!ID_PATTERN.test(id)) fail(path, 'id 只能由字母、数字、下划线和连字符组成，且不超过 128 字符');
  if (ids.has(id)) fail(path, `id 重复：${id}`);
  ids.add(id);
  return id;
}

function validateInline(
  value: unknown,
  path: string,
  ids: Set<string>,
  insideNote: boolean
): InlineNode {
  const node = objectAt(value, path);
  const type = stringAt(node.type, `${path}.type`);
  switch (type) {
    case 'text': {
      stringAt(node.text, `${path}.text`, { max: MAX_TEXT_LENGTH });
      if (node.marks !== undefined) {
        for (const [index, mark] of arrayAt(node.marks, `${path}.marks`).entries()) {
          if (!INLINE_MARKS.has(String(mark))) fail(`${path}.marks[${index}]`, `不支持的格式标记 ${String(mark)}`);
        }
      }
      return node as unknown as InlineNode;
    }
    case 'citationCluster': {
      idAt(node.id, `${path}.id`, ids);
      const items = arrayAt(node.items, `${path}.items`);
      if (items.length === 0) fail(`${path}.items`, '引文簇至少需要一篇文献');
      if (items.length > 500) fail(`${path}.items`, '引文簇最多 500 篇文献');
      for (const [index, raw] of items.entries()) {
        const item = objectAt(raw, `${path}.items[${index}]`);
        stringAt(item.documentId, `${path}.items[${index}].documentId`, { allowEmpty: false, max: 200 });
        optionalString(item.prefix, `${path}.items[${index}].prefix`, { max: 200 });
        optionalString(item.suffix, `${path}.items[${index}].suffix`, { max: 200 });
        optionalBoolean(item.suppressAuthor, `${path}.items[${index}].suppressAuthor`);
        optionalBoolean(item.authorOnly, `${path}.items[${index}].authorOnly`);
        if (item.locator !== undefined) {
          const locator = objectAt(item.locator, `${path}.items[${index}].locator`);
          if (!LOCATOR_LABELS.has(String(locator.label))) {
            fail(`${path}.items[${index}].locator.label`, '不支持的定位类型');
          }
          stringAt(locator.value, `${path}.items[${index}].locator.value`, { allowEmpty: false, max: 200 });
        }
        if (item.part !== undefined) {
          validateCitationPart(item.part, `${path}.items[${index}].part`);
        }
      }
      return node as unknown as InlineNode;
    }
    case 'noteRef': {
      if (insideNote) fail(path, '注释内不能再嵌套注释引用');
      stringAt(node.noteId, `${path}.noteId`, { allowEmpty: false });
      return node as unknown as InlineNode;
    }
    case 'crossRef': {
      stringAt(node.targetBlockId, `${path}.targetBlockId`, { allowEmpty: false });
      if (!['section', 'figure', 'table', 'equation'].includes(String(node.kind))) {
        fail(`${path}.kind`, '不支持的交叉引用类型');
      }
      optionalString(node.label, `${path}.label`, { max: 200 });
      return node as unknown as InlineNode;
    }
    case 'link': {
      stringAt(node.href, `${path}.href`, { max: 4_000 });
      stringAt(node.text, `${path}.text`, { max: MAX_TEXT_LENGTH });
      return node as unknown as InlineNode;
    }
    case 'inlineMath': {
      idAt(node.id, `${path}.id`, ids);
      optionalString(node.latex, `${path}.latex`, { max: 100_000 });
      return node as unknown as InlineNode;
    }
    default:
      return fail(`${path}.type`, `不支持的节点类型 ${type}`);
  }
}

function validateInlineArray(
  value: unknown,
  path: string,
  ids: Set<string>,
  insideNote: boolean,
  options: { allowEmpty?: boolean } = {}
): void {
  const nodes = arrayAt(value, path);
  if (options.allowEmpty === false && nodes.length === 0) fail(path, '不能为空');
  if (nodes.length > 100_000) fail(path, '行内节点过多');
  for (const [index, node] of nodes.entries()) {
    validateInline(node, `${path}[${index}]`, ids, insideNote);
  }
}

function validateCaption(value: unknown, path: string, ids: Set<string>, insideNote: boolean): void {
  if (value === undefined) return;
  const caption = objectAt(value, path);
  idAt(caption.id, `${path}.id`, ids);
  optionalString(caption.label, `${path}.label`, { max: 200 });
  validateInlineArray(caption.content, `${path}.content`, ids, insideNote);
}

function validateList(
  value: unknown,
  path: string,
  ids: Set<string>,
  insideNote: boolean,
  idsInside: Set<string>,
  rootIdRegistered = false
): void {
  const list = objectAt(value, path);
  if (!rootIdRegistered) idAt(list.id, `${path}.id`, ids);
  if (typeof list.ordered !== 'boolean') fail(`${path}.ordered`, '必须是布尔值');
  if (list.listStyle !== undefined && !LIST_STYLES.has(String(list.listStyle))) {
    fail(`${path}.listStyle`, '不支持的列表样式');
  }
  const items = arrayAt(list.items, `${path}.items`);
  for (const [index, raw] of items.entries()) {
    const item = objectAt(raw, `${path}.items[${index}]`);
    idAt(item.id, `${path}.items[${index}].id`, idsInside);
    validateInlineArray(item.content, `${path}.items[${index}].content`, ids, insideNote);
    if (item.children !== undefined) {
      for (const [childIndex, child] of arrayAt(item.children, `${path}.items[${index}].children`).entries()) {
        validateList(child, `${path}.items[${index}].children[${childIndex}]`, ids, insideNote, idsInside);
      }
    }
  }
}

function validateBlock(
  value: unknown,
  path: string,
  ids: Set<string>,
  insideNote: boolean,
  bibliographyCount: { value: number },
  count: { value: number }
): ManuscriptBlock {
  const block = objectAt(value, path);
  count.value += 1;
  if (count.value > MAX_BLOCKS) fail(path, `块数量过多（最多 ${MAX_BLOCKS}）`);
  idAt(block.id, `${path}.id`, ids);
  if (block.role !== undefined && !BLOCK_ROLES.has(String(block.role))) fail(`${path}.role`, '不支持的块角色');
  const type = stringAt(block.type, `${path}.type`);
  switch (type) {
    case 'heading': {
      if (!Number.isInteger(block.level) || (block.level as number) < 1 || (block.level as number) > 6) {
        fail(`${path}.level`, '标题级别必须是 1–6 的整数');
      }
      validateInlineArray(block.content, `${path}.content`, ids, insideNote);
      return block as unknown as HeadingBlockValue;
    }
    case 'paragraph':
      validateInlineArray(block.content, `${path}.content`, ids, insideNote);
      return block as unknown as ManuscriptBlock;
    case 'list':
      validateList(block, path, ids, insideNote, ids, true);
      return block as unknown as ManuscriptBlock;
    case 'quote': {
      const nested = arrayAt(block.blocks, `${path}.blocks`);
      for (const [index, raw] of nested.entries()) {
        const childPath = `${path}.blocks[${index}]`;
        const child = objectAt(raw, childPath);
        if (child.type !== 'paragraph' && child.type !== 'list') fail(childPath, '引用块只能包含段落或列表');
        idAt(child.id, `${childPath}.id`, ids);
        if (child.type === 'paragraph') {
          validateInlineArray(child.content, `${childPath}.content`, ids, insideNote);
        } else {
          validateList(child, childPath, ids, insideNote, ids, true);
        }
      }
      return block as unknown as ManuscriptBlock;
    }
    case 'figure': {
      stringAt(block.assetId, `${path}.assetId`, { allowEmpty: false });
      optionalString(block.alt, `${path}.alt`, { max: 10_000 });
      validateCaption(block.caption, `${path}.caption`, ids, insideNote);
      // v0.1.52：显示宽度 / 对齐 / 裁切 / 环绕都是可选的显示参数，非法值直接拒绝，
      // 避免导出时用 NaN 算 EMU 或写出 Word 打不开的裁切比例。
      if (block.widthPct !== undefined) {
        const width = Number(block.widthPct);
        if (!Number.isFinite(width) || width < 1 || width > 100) {
          fail(`${path}.widthPct`, '必须是 1–100 的数字');
        }
      }
      if (block.align !== undefined && !['left', 'center', 'right'].includes(String(block.align))) {
        fail(`${path}.align`, '只能是 left / center / right');
      }
      if (block.wrap !== undefined && !['block', 'square', 'topAndBottom'].includes(String(block.wrap))) {
        fail(`${path}.wrap`, '只能是 block / square / topAndBottom');
      }
      if (block.crop !== undefined) {
        const crop = objectAt(block.crop, `${path}.crop`);
        for (const side of ['left', 'top', 'right', 'bottom'] as const) {
          const value = crop[side];
          if (value === undefined) continue;
          const number = Number(value);
          if (!Number.isFinite(number) || number < 0 || number > 0.45) {
            fail(`${path}.crop.${side}`, '必须是 0–0.45 的比例');
          }
        }
        const horizontal = Number(crop.left ?? 0) + Number(crop.right ?? 0);
        const vertical = Number(crop.top ?? 0) + Number(crop.bottom ?? 0);
        if (horizontal > 0.9 || vertical > 0.9) fail(`${path}.crop`, '裁切后至少保留 10% 原图');
      }
      return block as unknown as ManuscriptBlock;
    }
    case 'table': {
      if (!Number.isInteger(block.headerRows) || (block.headerRows as number) < 0) {
        fail(`${path}.headerRows`, '必须是 >= 0 的整数');
      }
      if (block.tableStyle !== undefined && !TABLE_STYLES.has(String(block.tableStyle))) {
        fail(`${path}.tableStyle`, '不支持的表格样式');
      }
      validateCaption(block.caption, `${path}.caption`, ids, insideNote);
      const rows = arrayAt(block.rows, `${path}.rows`);
      for (const [rowIndex, rawRow] of rows.entries()) {
        const rowPath = `${path}.rows[${rowIndex}]`;
        const row = objectAt(rawRow, rowPath);
        idAt(row.id, `${rowPath}.id`, ids);
        for (const [cellIndex, rawCell] of arrayAt(row.cells, `${rowPath}.cells`).entries()) {
          const cellPath = `${rowPath}.cells[${cellIndex}]`;
          const cell = objectAt(rawCell, cellPath);
          idAt(cell.id, `${cellPath}.id`, ids);
          validateInlineArray(cell.content, `${cellPath}.content`, ids, insideNote);
          for (const key of ['colspan', 'rowspan'] as const) {
            const span = cell[key];
            if (span !== undefined && (!Number.isInteger(span) || (span as number) < 1 || (span as number) > 1000)) {
              fail(`${cellPath}.${key}`, '必须是 1–1000 的整数');
            }
          }
        }
      }
      return block as unknown as ManuscriptBlock;
    }
    case 'equation': {
      optionalString(block.mathml, `${path}.mathml`, { max: 2_000_000 });
      optionalString(block.omml, `${path}.omml`, { max: 2_000_000 });
      optionalString(block.latex, `${path}.latex`, { max: 100_000 });
      optionalBoolean(block.number, `${path}.number`);
      validateCaption(block.caption, `${path}.caption`, ids, insideNote);
      return block as unknown as ManuscriptBlock;
    }
    case 'bibliography': {
      bibliographyCount.value += 1;
      if (bibliographyCount.value > 1) fail(path, '只能有一个自动参考文献表');
      optionalString(block.title, `${path}.title`, { max: 200 });
      return block as unknown as ManuscriptBlock;
    }
    case 'pageBreak':
      return block as unknown as ManuscriptBlock;
    default:
      return fail(`${path}.type`, `不支持的块类型 ${type}`);
  }
}

// 仅用于上面的窄化返回，避免重复写类型断言名。
type HeadingBlockValue = Extract<ManuscriptBlock, { type: 'heading' }>;

function validateBlockArray(
  value: unknown,
  path: string,
  ids: Set<string>,
  insideNote: boolean,
  bibliographyCount: { value: number },
  count: { value: number }
): void {
  for (const [index, block] of arrayAt(value, path).entries()) {
    validateBlock(block, `${path}[${index}]`, ids, insideNote, bibliographyCount, count);
  }
}

/**
 * 校验一份稿件；通过后原样返回（不复制）。
 * 引用样式 / 模板 / 文献是否存在不在本函数范围。
 */
export function validateManuscript(value: unknown): ManuscriptFile {
  const root = objectAt(value, 'manuscript');
  if (root.schemaVersion !== MANUSCRIPT_SCHEMA_VERSION) {
    fail('schemaVersion', `只支持 ${MANUSCRIPT_SCHEMA_VERSION}`);
  }
  const id = idAt(root.id, 'id', new Set<string>());
  if (!Number.isInteger(root.revision) || (root.revision as number) < 1) fail('revision', '必须是正整数');
  stringAt(root.createdAt, 'createdAt', { allowEmpty: false });
  stringAt(root.updatedAt, 'updatedAt', { allowEmpty: false });

  const meta = objectAt(root.meta, 'meta');
  stringAt(meta.title, 'meta.title', { allowEmpty: false, max: 200 });
  optionalString(meta.subtitle, 'meta.subtitle', { max: 500 });
  stringAt(meta.language, 'meta.language', { allowEmpty: false, max: 60 });
  const ids = new Set<string>([id]);
  const metaIds = new Set<string>(ids);
  for (const [index, raw] of arrayAt(meta.affiliations, 'meta.affiliations').entries()) {
    const affiliation = objectAt(raw, `meta.affiliations[${index}]`);
    idAt(affiliation.id, `meta.affiliations[${index}].id`, metaIds);
    // 编辑中允许先添加再填写的空作者 / 空单位；导出前检查会提醒作者信息缺失。
    stringAt(affiliation.name, `meta.affiliations[${index}].name`, { max: 500 });
  }
  for (const [index, raw] of arrayAt(meta.authors, 'meta.authors').entries()) {
    const author = objectAt(raw, `meta.authors[${index}]`);
    idAt(author.id, `meta.authors[${index}].id`, metaIds);
    stringAt(author.name, `meta.authors[${index}].name`, { max: 300 });
    optionalBoolean(author.corresponding, `meta.authors[${index}].corresponding`);
    optionalString(author.email, `meta.authors[${index}].email`, { max: 500 });
    if (author.affiliations !== undefined) {
      for (const [affIndex, aff] of arrayAt(author.affiliations, `meta.authors[${index}].affiliations`).entries()) {
        stringAt(aff, `meta.authors[${index}].affiliations[${affIndex}]`, { allowEmpty: false });
      }
    }
  }
  for (const [index, raw] of arrayAt(meta.abstracts, 'meta.abstracts').entries()) {
    const abstract = objectAt(raw, `meta.abstracts[${index}]`);
    idAt(abstract.id, `meta.abstracts[${index}].id`, metaIds);
    stringAt(abstract.language, `meta.abstracts[${index}].language`, { allowEmpty: false, max: 60 });
    optionalString(abstract.label, `meta.abstracts[${index}].label`, { max: 200 });
    for (const [pIndex, paragraph] of arrayAt(abstract.paragraphs, `meta.abstracts[${index}].paragraphs`).entries()) {
      validateInlineArray(paragraph, `meta.abstracts[${index}].paragraphs[${pIndex}]`, ids, false);
    }
  }
  for (const [index, raw] of arrayAt(meta.keywords, 'meta.keywords').entries()) {
    const keywords = objectAt(raw, `meta.keywords[${index}]`);
    idAt(keywords.id, `meta.keywords[${index}].id`, metaIds);
    stringAt(keywords.language, `meta.keywords[${index}].language`, { allowEmpty: false, max: 60 });
    optionalString(keywords.label, `meta.keywords[${index}].label`, { max: 200 });
    for (const [termIndex, term] of arrayAt(keywords.terms, `meta.keywords[${index}].terms`).entries()) {
      stringAt(term, `meta.keywords[${index}].terms[${termIndex}]`, { max: 200 });
    }
  }

  const settings = objectAt(root.settings, 'settings');
  const citation = objectAt(settings.citation, 'settings.citation');
  // 不内置引用样式：允许空字符串表示尚未选择；真正渲染/导出时再要求可用样式。
  stringAt(citation.styleId, 'settings.citation.styleId', { allowEmpty: true, max: 200 });
  stringAt(citation.locale, 'settings.citation.locale', { allowEmpty: false, max: 60 });
  if (typeof citation.useJournalAbbreviations !== 'boolean') {
    fail('settings.citation.useJournalAbbreviations', '必须是布尔值');
  }
  const typeset = objectAt(settings.typeset, 'settings.typeset');
  if (typeset.templateId !== null) stringAt(typeset.templateId, 'settings.typeset.templateId', { max: 200 });

  const bibliographyCount = { value: 0 };
  const count = { value: 0 };
  validateBlockArray(root.body, 'body', ids, false, bibliographyCount, count);

  const notes = objectAt(root.notes, 'notes');
  for (const [noteId, rawNote] of Object.entries(notes)) {
    if (!ID_PATTERN.test(noteId)) fail(`notes.${noteId}`, 'id 格式不合法');
    if (ids.has(noteId)) fail(`notes.${noteId}`, 'id 重复');
    ids.add(noteId);
    const note = objectAt(rawNote, `notes.${noteId}`);
    if (note.id !== noteId) fail(`notes.${noteId}.id`, '必须与键一致');
    if (note.kind !== 'note' && note.kind !== 'footnote' && note.kind !== 'endnote') {
      fail(`notes.${noteId}.kind`, '必须是 note（注释）');
    }
    validateBlockArray(note.blocks, `notes.${noteId}.blocks`, ids, true, bibliographyCount, count);
  }

  for (const [index, raw] of arrayAt(root.assets, 'assets').entries()) {
    const asset = objectAt(raw, `assets[${index}]`);
    idAt(asset.id, `assets[${index}].id`, ids);
    stringAt(asset.fileName, `assets[${index}].fileName`, { allowEmpty: false, max: 500 });
    stringAt(asset.mime, `assets[${index}].mime`, { allowEmpty: false, max: 200 });
    if (!Number.isInteger(asset.byteLength) || (asset.byteLength as number) < 0) {
      fail(`assets[${index}].byteLength`, '必须是非负整数');
    }
  }

  // 引用完整性：行内引用到的 note / asset / 交叉引用目标必须存在。
  const assetIds = new Set((root.assets as Array<{ id: string }>).map((asset) => asset.id));
  const blockIds = new Set<string>();
  for (const raw of root.body as Array<Record<string, unknown>>) blockIds.add(String(raw.id));
  const collectNoteRefs: string[] = [];
  const collectCrossRefs: Array<{ targetBlockId: string; path: string }> = [];
  const collectFigureAssets: Array<{ assetId: string; path: string }> = [];

  const visitInline = (nodes: unknown, path: string): void => {
    for (const [index, raw] of (nodes as unknown[]).entries()) {
      const node = raw as Record<string, unknown>;
      if (node.type === 'noteRef') collectNoteRefs.push(String(node.noteId));
      if (node.type === 'crossRef') {
        collectCrossRefs.push({ targetBlockId: String(node.targetBlockId), path: `${path}[${index}]` });
      }
    }
  };
  const visitBlock = (raw: unknown, path: string, inNote: boolean): void => {
    const block = raw as Record<string, unknown>;
    if (block.type === 'paragraph' || block.type === 'heading') visitInline(block.content, `${path}.content`);
    if (block.type === 'list') {
      const walk = (list: Record<string, unknown>, listPath: string): void => {
        for (const [i, rawItem] of (list.items as unknown[]).entries()) {
          const item = rawItem as Record<string, unknown>;
          visitInline(item.content, `${listPath}.items[${i}].content`);
          for (const [ci, child] of ((item.children as unknown[] | undefined) ?? []).entries()) {
            walk(child as Record<string, unknown>, `${listPath}.items[${i}].children[${ci}]`);
          }
        }
      };
      walk(block, path);
    }
    if (block.type === 'quote') {
      for (const [i, child] of (block.blocks as unknown[]).entries()) visitBlock(child, `${path}.blocks[${i}]`, inNote);
    }
    if (block.type === 'figure') collectFigureAssets.push({ assetId: String(block.assetId), path: `${path}.assetId` });
    if (block.type === 'table') {
      const caption = block.caption as Record<string, unknown> | undefined;
      if (caption) visitInline(caption.content, `${path}.caption.content`);
      for (const [ri, rawRow] of (block.rows as unknown[]).entries()) {
        const row = rawRow as Record<string, unknown>;
        for (const [ci, rawCell] of (row.cells as unknown[]).entries()) {
          visitInline((rawCell as Record<string, unknown>).content, `${path}.rows[${ri}].cells[${ci}].content`);
        }
      }
    }
    if (block.type === 'equation') {
      const caption = block.caption as Record<string, unknown> | undefined;
      if (caption) visitInline(caption.content, `${path}.caption.content`);
    }
    void inNote;
  };
  for (const [index, raw] of (root.body as unknown[]).entries()) visitBlock(raw, `body[${index}]`, false);
  for (const [noteId, rawNote] of Object.entries(notes)) {
    for (const [index, raw] of ((rawNote as Record<string, unknown>).blocks as unknown[]).entries()) {
      visitBlock(raw, `notes.${noteId}.blocks[${index}]`, true);
    }
  }
  for (const noteId of collectNoteRefs) {
    if (!(noteId in notes)) fail('body', `noteRef 指向不存在的注释 ${noteId}`);
  }
  for (const cross of collectCrossRefs) {
    if (!blockIds.has(cross.targetBlockId)) fail(cross.path, `crossRef 指向不存在的块 ${cross.targetBlockId}`);
  }
  for (const figure of collectFigureAssets) {
    if (!assetIds.has(figure.assetId)) fail(figure.path, `figure 指向不存在的资源 ${figure.assetId}`);
  }

  // AI 声明绑定只检查形状；块被删造成的失效由读取时判定并在界面提示。
  if (root.aiStatement !== null) {
    const binding = objectAt(root.aiStatement, 'aiStatement');
    for (const [index, blockId] of arrayAt(binding.blockIds, 'aiStatement.blockIds').entries()) {
      stringAt(blockId, `aiStatement.blockIds[${index}]`, { allowEmpty: false });
    }
    stringAt(binding.generatedAt, 'aiStatement.generatedAt', { allowEmpty: false });
    stringAt(binding.generatedLedgerDigest, 'aiStatement.generatedLedgerDigest', { allowEmpty: false });
    stringAt(binding.generatedContentHash, 'aiStatement.generatedContentHash', { allowEmpty: false });
  }

  // migratedFrom 的形状由迁移模块保证；这里只阻止明显非对象值。
  if (root.migratedFrom !== undefined) objectAt(root.migratedFrom, 'migratedFrom');

  let bytes: number;
  try {
    bytes = Buffer.byteLength(JSON.stringify(root), 'utf8');
  } catch {
    fail('manuscript', '无法序列化');
  }
  if (bytes > MAX_MANUSCRIPT_BYTES) fail('manuscript', `过大（最多 ${MAX_MANUSCRIPT_BYTES} 字节）`);

  return value as ManuscriptFile;
}

/** 新建空稿件的默认值（不落盘）。 */
export function emptyManuscript(input: {
  id: string;
  title?: string;
  styleId?: string;
  templateId?: string | null;
  now?: string;
}): ManuscriptFile {
  const now = input.now ?? new Date().toISOString();
  return {
    schemaVersion: MANUSCRIPT_SCHEMA_VERSION,
    id: input.id,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    meta: {
      title: input.title?.trim() || '未命名稿件',
      language: 'zh-CN',
      authors: [],
      affiliations: [],
      abstracts: [],
      keywords: []
    },
    settings: {
      citation: {
        styleId: input.styleId || '',
        locale: 'auto',
        useJournalAbbreviations: false
      },
      typeset: { templateId: input.templateId ?? null }
    },
    body: [
      { id: newSemanticId(), type: 'paragraph', content: [] },
      { id: newSemanticId(), type: 'bibliography' }
    ],
    notes: {},
    assets: [],
    aiStatement: null
  };
}

export function newSemanticId(): string {
  return randomId();
}

function randomId(): string {
  // 用 Web Crypto 的 randomUUID（Node 20+ 与 Electron 渲染进程都支持）。
  return globalThis.crypto.randomUUID();
}
