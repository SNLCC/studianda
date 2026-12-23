import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type {
  CitationStyleAttribution,
  CitationStyleFormOptions,
  CitationStyleInfo,
  StoredCitationStyle
} from '@studianda/shared';
import {
  AVAILABLE_CITATION_LOCALES,
  BUILTIN_CITATION_STYLES,
  getCitationStyleXml,
  isKnownCitationStyle,
  registerCustomCitationStyle,
  unregisterCustomCitationStyle,
  type CitationStyleId
} from '../citation/index.js';

/**
 * 引用样式库存储：
 * - 第三方导入 `.csl` 只读（edition=imported）；
 * - 自定义样式可编辑（edition=custom）。
 *
 * 所有样式在进程内注册进 citeproc 样式表，Word/写作稿都能直接用它们的 id 渲染。
 */

const STYLES_FILE = 'citation-styles.json';
const MAX_CSL_BYTES = 512 * 1024;
const registeredIds = new Set<string>();

interface StylesFile {
  styles: StoredCitationStyle[];
}

interface ParsedCsl {
  title: string;
  defaultLocale: string;
  noteStyle: boolean;
  citationFormat: 'numeric' | 'author-date' | 'note';
}

function stylesPath(dataDir: string): string {
  return join(dataDir, STYLES_FILE);
}

export function readStoredCitationStyles(dataDir: string): StoredCitationStyle[] {
  try {
    const raw = JSON.parse(readFileSync(stylesPath(dataDir), 'utf8')) as Partial<StylesFile>;
    if (!Array.isArray(raw.styles)) return [];
    return raw.styles.filter(
      (entry): entry is StoredCitationStyle =>
        !!entry &&
        typeof entry.id === 'string' &&
        typeof entry.name === 'string' &&
        typeof entry.csl === 'string' &&
        (entry.edition === 'imported' || entry.edition === 'custom')
    );
  } catch {
    return [];
  }
}

function writeStoredCitationStyles(dataDir: string, styles: StoredCitationStyle[]): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(stylesPath(dataDir), `${JSON.stringify({ styles }, null, 2)}\n`, 'utf8');
}

/** 第三方 CSL 样式常见的许可标识；仅用于从旧内置样式派生的兼容路径。 */
export const CSL_STYLE_LICENSE = {
  kind: 'cc-by-sa',
  url: 'https://creativecommons.org/licenses/by-sa/3.0/'
} as const;

/** 从 CSL `<info>` 读取作者、许可与样式链接（复制/派生时保留署名用）。 */
export function parseCslInfo(csl: string): CitationStyleAttribution | undefined {
  if (typeof csl !== 'string') return undefined;
  const titleMatch = csl.match(/<title[^>]*>([^<]{1,200})<\/title>/i);
  const authors: string[] = [];
  for (const match of csl.matchAll(/<author\b[\s\S]*?<name[^>]*>([^<]{1,120})<\/name>/gi)) {
    const name = match[1]?.trim();
    if (name && !authors.includes(name)) authors.push(name);
  }
  const rightsTag = csl.match(/<rights\b[^>]*>([^<]*)<\/rights>/i);
  const rightsUrl = csl.match(/<rights\b[^>]*license="([^"]+)"/i)?.[1];
  let license: CitationStyleAttribution['license'] | undefined;
  if (rightsUrl || rightsTag) {
    const url = rightsUrl ?? '';
    const kind = /by-sa/i.test(url) ? 'cc-by-sa' : /by-nc/i.test(url) ? 'cc-by-nc' : /\/by\b|licenses\/by\//i.test(url) ? 'cc-by' : 'other';
    license = {
      kind,
      ...(rightsTag?.[1]?.trim() ? { holder: rightsTag[1].trim().slice(0, 200) } : {}),
      ...(url ? { url: url.slice(0, 300) } : {})
    };
  }
  const linkMatch = csl.match(/<link\b[^>]*href="([^"]+)"[^>]*rel="self"/i) ?? csl.match(/<link\b[^>]*rel="self"[^>]*href="([^"]+)"/i);
  const title = titleMatch?.[1]?.trim();
  if (!title && authors.length === 0 && !license && !linkMatch) return undefined;
  return {
    originalTitle: title || '未命名样式',
    ...(authors.length > 0 ? { authors } : {}),
    ...(license ? { license } : {}),
    ...(linkMatch?.[1] ? { sourceUrl: linkMatch[1].slice(0, 300) } : {})
  };
}

/** 校验并解析 CSL 的基本元数据；不是合法 CSL 时返回 undefined。 */
export function parseCsl(csl: string): ParsedCsl | undefined {
  if (typeof csl !== 'string') return undefined;
  const text = csl.trim();
  if (text.length === 0 || text.length > MAX_CSL_BYTES) return undefined;
  if (!/<\s*style\b/i.test(text) || !/<\/\s*style\s*>/i.test(text)) return undefined;
  const titleMatch = text.match(/<title[^>]*>([^<]{1,200})<\/title>/i);
  const title = titleMatch?.[1]?.trim() ?? '未命名引用样式';
  const classMatch = text.match(/<style\b[^>]*class="([^"]+)"/i);
  const isNote = (classMatch?.[1] ?? '').toLowerCase() === 'note';
  const localeMatch = text.match(/default-locale="([^"]+)"/i);
  const requestedLocale = localeMatch?.[1] ?? 'en-US';
  const defaultLocale = AVAILABLE_CITATION_LOCALES.includes(requestedLocale)
    ? requestedLocale
    : AVAILABLE_CITATION_LOCALES.includes('en-US')
      ? 'en-US'
      : AVAILABLE_CITATION_LOCALES[0] ?? 'en-US';
  const citationFormat: ParsedCsl['citationFormat'] = isNote
    ? 'note'
    : /citation-number/.test(text)
      ? 'numeric'
      : 'author-date';
  return { title, defaultLocale, noteStyle: isNote, citationFormat };
}

/** 把存储里的样式注册进 citeproc 样式表（替换上一次注册的自定义样式）。 */
export function registerStoredCitationStyles(dataDir: string): StoredCitationStyle[] {
  for (const id of registeredIds) unregisterCustomCitationStyle(id);
  registeredIds.clear();
  const styles = readStoredCitationStyles(dataDir);
  for (const style of styles) {
    const parsed = parseCsl(style.csl);
    if (!parsed) continue;
    registerCustomCitationStyle({
      id: style.id,
      title: style.name,
      xml: style.csl,
      defaultLocale: parsed.defaultLocale,
      noteStyle: parsed.noteStyle,
      citationFormat: parsed.citationFormat,
      source: style.source
    });
    registeredIds.add(style.id);
  }
  return styles;
}

export function listCitationStyles(dataDir: string): CitationStyleInfo[] {
  const builtin: CitationStyleInfo[] = BUILTIN_CITATION_STYLES.map((style) => ({
    id: style.id,
    title: style.title,
    citationFormat: style.citationFormat,
    noteStyle: style.noteStyle,
    defaultLocale: style.defaultLocale,
    source: style.source,
    authors: [...style.authors],
    readonly: true,
    editable: false,
    edition: 'builtin'
  }));
  const stored: CitationStyleInfo[] = readStoredCitationStyles(dataDir).map((style) => {
    const parsed = parseCsl(style.csl);
    return {
      id: style.id,
      title: style.name,
      citationFormat: parsed?.citationFormat ?? 'author-date',
      noteStyle: parsed?.noteStyle ?? false,
      defaultLocale: parsed?.defaultLocale ?? 'en-US',
      source: style.source,
      readonly: style.edition === 'imported',
      editable: style.edition === 'custom',
      edition: style.edition,
      license: style.license,
      ...(style.attribution?.authors?.length ? { authors: [...style.attribution.authors] } : {}),
      ...(style.attribution ? { attribution: style.attribution } : {})
    };
  });
  return [...builtin, ...stored];
}

export function getStoredCitationStyle(
  dataDir: string,
  id: string
): StoredCitationStyle | undefined {
  return readStoredCitationStyles(dataDir).find((style) => style.id === id);
}

export interface CreateCitationStyleInput {
  name: string;
  csl: string;
  edition: 'imported' | 'custom';
  source?: string;
  license?: { kind: string; holder?: string; url?: string };
  attribution?: CitationStyleAttribution;
  formOptions?: CitationStyleFormOptions;
}

export function createCitationStyle(
  dataDir: string,
  input: CreateCitationStyleInput
): StoredCitationStyle {
  if (!parseCsl(input.csl)) throw new Error('不是合法的 CSL 样式（需要 <style> 与 </style>）');
  const now = new Date().toISOString();
  const style: StoredCitationStyle = {
    id: `cs-${randomUUID()}`,
    name: input.name.trim().slice(0, 80) || '导入样式',
    csl: input.csl,
    edition: input.edition,
    source: input.source ?? (input.edition === 'imported' ? 'imported' : 'user'),
    license: input.license ?? { kind: 'unknown' },
    ...(input.attribution ? { attribution: input.attribution } : {}),
    ...(input.formOptions ? { formOptions: input.formOptions } : {}),
    createdAt: now,
    updatedAt: now
  };
  const styles = readStoredCitationStyles(dataDir);
  writeStoredCitationStyles(dataDir, [...styles, style]);
  registerStoredCitationStyles(dataDir);
  return style;
}

export function importCitationStyleFile(
  dataDir: string,
  filePath: string
): StoredCitationStyle {
  if (extname(filePath).toLowerCase() !== '.csl') {
    throw new Error('只支持导入 .csl 文件');
  }
  if (!existsSync(filePath)) throw new Error('找不到样式文件');
  const csl = readFileSync(filePath, 'utf8');
  const parsed = parseCsl(csl);
  if (!parsed) throw new Error('不是合法的 CSL 样式文件');
  const info = parseCslInfo(csl);
  return createCitationStyle(dataDir, {
    name: parsed.title || basename(filePath, '.csl'),
    csl,
    edition: 'imported',
    source: 'imported',
    license: info?.license ?? { kind: 'unknown' },
    ...(info ? { attribution: info } : {})
  });
}

export function updateCitationStyle(
  dataDir: string,
  id: string,
  patch: {
    name?: string;
    csl?: string;
    formOptions?: CitationStyleFormOptions;
    attribution?: CitationStyleAttribution;
  }
): StoredCitationStyle | undefined {
  const styles = readStoredCitationStyles(dataDir);
  const found = styles.find((style) => style.id === id);
  if (!found) return undefined;
  if (found.edition !== 'custom') throw new Error('第三方导入的样式是只读的，请先复制为自定义样式');
  if (patch.csl !== undefined) {
    if (!parseCsl(patch.csl)) throw new Error('不是合法的 CSL 样式');
    if (patch.csl.trim().length > MAX_CSL_BYTES) throw new Error('CSL 文件过大');
    found.csl = patch.csl;
  }
  if (patch.name !== undefined && patch.name.trim()) found.name = patch.name.trim().slice(0, 80);
  if (patch.formOptions !== undefined) found.formOptions = patch.formOptions;
  if (patch.attribution !== undefined) found.attribution = patch.attribution;
  // 派生样式被修改后仍保留原作者与许可，只多标一个「已修改」。
  if (found.attribution) found.attribution = { ...found.attribution, modified: true };
  found.updatedAt = new Date().toISOString();
  writeStoredCitationStyles(dataDir, styles);
  registerStoredCitationStyles(dataDir);
  return found;
}

export function deleteCitationStyle(dataDir: string, id: string): boolean {
  const styles = readStoredCitationStyles(dataDir);
  if (!styles.some((style) => style.id === id)) return false;
  writeStoredCitationStyles(
    dataDir,
    styles.filter((style) => style.id !== id)
  );
  registerStoredCitationStyles(dataDir);
  return true;
}

/**
 * 复制任意可读样式（内置或导入）为可编辑的自定义样式。
 *
 * 复制时完整记录来源：原名、作者、许可、链接（`attribution`）。之后用户改字段、
 * 改 CSL 都不会丢掉这些信息；界面会一直显示「基于 X（作者…，许可…）」。
 */
export function copyCitationStyle(dataDir: string, id: string): StoredCitationStyle {
  const stored = getStoredCitationStyle(dataDir, id);
  if (stored && stored.edition === 'custom') throw new Error('该样式已经是自定义样式，可直接编辑');
  const csl = stored ? stored.csl : getCitationStyleXml(id);
  if (!csl) throw new Error('未知的引用样式');
  const builtin = BUILTIN_CITATION_STYLES.find((style) => style.id === id);
  const baseTitle = stored?.name ?? builtin?.title ?? '引用样式';
  const parsedInfo = parseCslInfo(csl);
  const attribution: CitationStyleAttribution =
    stored?.attribution ??
    (builtin
      ? {
          originalTitle: builtin.title,
          authors: [...builtin.authors],
          license: { ...CSL_STYLE_LICENSE },
          ...(builtin.source ? { sourceUrl: builtin.source } : {})
        }
      : (parsedInfo ?? { originalTitle: baseTitle }));
  return createCitationStyle(dataDir, {
    name: `${baseTitle}（副本）`,
    csl,
    edition: 'custom',
    source: stored ? (stored.edition === 'imported' ? 'copied-from-imported' : 'copied') : 'copied-from-builtin',
    license: attribution.license ?? stored?.license ?? { kind: 'unknown' },
    attribution,
    ...(stored?.formOptions ? { formOptions: stored.formOptions } : {})
  });
}

/** 用给定样式 id 或 CSL 文本渲染 3 条示例文献，供样式编辑器实时预览。 */
export function getCitationStyleCsl(dataDir: string, id: string): string | undefined {
  const stored = getStoredCitationStyle(dataDir, id);
  if (stored) return stored.csl;
  const builtin = getCitationStyleXml(id);
  return builtin;
}

export function isKnownStyleId(id: string): boolean {
  return isKnownCitationStyle(id);
}

export type CitationStyleIdLike = CitationStyleId | string;
