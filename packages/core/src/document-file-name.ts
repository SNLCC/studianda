/**
 * 资料目录里 PDF 副本的文件名。
 *
 * 目标：用户直接打开资料目录时能看懂哪个文件是哪篇文献。
 * 命名：`标题-作者-期刊-年份-卷-期-页码`（缺失字段自动跳过），完全重名时末尾加 `-2`、`-3`。
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** Windows / 跨平台文件名的非法字符与控制字符。 */
const INVALID_FILENAME = /[<>:"/\\|?*\u0000-\u001f]/g;
/** Windows 保留设备名（不区分大小写，带扩展名也不行）。 */
const RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`)
]);

export interface PdfNameParts {
  title: string;
  author?: string;
  publication?: string;
  /** 发表年份（4 位数字文本）。 */
  year?: string;
  /** 期数（如 3 / 2024-3）。 */
  issue?: string;
  /** 卷号（如 12 / Vol. 12）。 */
  volume?: string;
  /** 文献页码/起止页（如 123-145）。 */
  pageRange?: string;
  /** 标题为空时的兜底（通常是原文件名，不含 .pdf）。 */
  fallback?: string;
}

/** 单个字段的清洗：去非法字符、压空白、去首尾点和空格、限长。 */
export function sanitizePdfNamePart(value: string, maxLength = 80): string {
  const cleaned = String(value ?? '')
    .replace(INVALID_FILENAME, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .trim();
  return [...cleaned].slice(0, maxLength).join('').trim();
}

/** 由题录生成文件名主干（不含 .pdf、不含去重后缀）。 */
export function buildPdfFileStem(parts: PdfNameParts): string {
  const title = sanitizePdfNamePart(parts.title);
  const author = sanitizePdfNamePart(parts.author ?? '');
  const publication = sanitizePdfNamePart(parts.publication ?? '');
  const fallback = sanitizePdfNamePart(parts.fallback ?? '');
  const year = sanitizePdfNamePart(parts.year ?? '', 8);
  const volume = sanitizePdfNamePart(parts.volume ?? '', 24);
  const issue = sanitizePdfNamePart(parts.issue ?? '', 24);
  const pageRange = sanitizePdfNamePart(parts.pageRange ?? '', 32);
  const ordered = [title, author, publication, year, volume, issue, pageRange].filter(Boolean);
  // 各部分之间用 - 连接；整名限长，给去重后缀和扩展名留空间。
  let stem = (ordered.length > 0 ? ordered.join('-') : fallback || 'document').replace("'", ' ');
  stem = sanitizePdfNamePart(stem, 120);
  if (!stem) stem = 'document';
  if (RESERVED_NAMES.has(stem.toLowerCase())) stem = `${stem}-pdf`;
  return stem;
}

export interface AllocatePdfPathOptions {
  dataDir: string;
  /** 已被数据库引用的相对路径（避免重命名/新导入撞到其它文献）。 */
  reservedRelativePaths?: ReadonlySet<string>;
  parts: PdfNameParts;
}

/**
 * 在 `papers/` 下分配一个不冲突的相对路径（Windows 下大小写不敏感）。
 * 已存在文件 / 已被其它文献引用的名字都会跳过并追加 -2、-3…
 */
export function allocatePdfRelativePath(options: AllocatePdfPathOptions): string {
  const stem = buildPdfFileStem(options.parts);
  const papersDir = path.join(options.dataDir, 'papers');
  const existingNames = new Set<string>();
  try {
    for (const name of readdirSync(papersDir)) existingNames.add(name.toLowerCase());
  } catch {
    // papers/ 还不存在：交给调用方 mkdir。
  }
  const reserved = new Set(
    [...(options.reservedRelativePaths ?? [])].map((relative) =>
      path.basename(relative).toLowerCase()
    )
  );
  for (let index = 1; index <= 9999; index += 1) {
    const suffix = index === 1 ? '' : `-${index}`;
    const filename = `${stem}${suffix}.pdf`;
    const key = filename.toLowerCase();
    if (existingNames.has(key) || reserved.has(key)) continue;
    if (existsSync(path.join(papersDir, filename))) continue;
    return path.join('papers', filename);
  }
  // 极端兜底：用时间戳，几乎不可能走到。
  return path.join('papers', `${stem}-${Date.now()}.pdf`);
}
