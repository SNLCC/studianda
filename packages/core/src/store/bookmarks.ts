import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  BookmarkColor,
  BookmarkPattern,
  BookmarkRecord,
  BookmarkShape,
  CreateBookmarkInput,
  UpdateBookmarkInput
} from '@studianda/shared';

/**
 * 页边书签域（纯 DB 函数）。
 *
 * 约束：
 * - 书签只属于一篇文献；页码在 1..总页数之间；
 * - 同一页允许多条，顺序按 created 升序（前端从右边缘向左排）；
 * - 形状/颜色/纹样是固定枚举，非法值直接拒绝，避免前端存进无法渲染的样式；
 * - 标签最长 80 字（只是页边短标签，不是笔记）。
 */
const SHAPES: readonly BookmarkShape[] = ['A', 'B', 'C', 'D', 'E'];
const COLORS: readonly BookmarkColor[] = [
  'celadon',
  'vermilion',
  'indigo',
  'amber',
  'plum',
  'graphite'
];
const PATTERNS: readonly BookmarkPattern[] = [
  'ridge',
  'wave',
  'leaf',
  'star',
  'line',
  'grid'
];

const LABEL_LIMIT = 80;

interface BookmarkRow {
  id: string;
  document_id: string;
  page: number;
  shape: string;
  color: string;
  pattern: string;
  label: string | null;
  created: string;
  updated: string;
}

function rowToRecord(row: BookmarkRow): BookmarkRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    page: Number(row.page),
    shape: (SHAPES.includes(row.shape as BookmarkShape) ? row.shape : 'A') as BookmarkShape,
    color: (COLORS.includes(row.color as BookmarkColor)
      ? row.color
      : 'celadon') as BookmarkColor,
    pattern: (PATTERNS.includes(row.pattern as BookmarkPattern)
      ? row.pattern
      : 'ridge') as BookmarkPattern,
    label: row.label ?? '',
    created: row.created,
    updated: row.updated
  };
}

function normalizeShape(value: unknown): BookmarkShape {
  if (typeof value !== 'string' || !SHAPES.includes(value as BookmarkShape)) {
    throw new Error('书签剪裁无效');
  }
  return value as BookmarkShape;
}

function normalizeColor(value: unknown): BookmarkColor {
  if (typeof value !== 'string' || !COLORS.includes(value as BookmarkColor)) {
    throw new Error('书签颜色无效');
  }
  return value as BookmarkColor;
}

function normalizePattern(value: unknown): BookmarkPattern {
  if (typeof value !== 'string' || !PATTERNS.includes(value as BookmarkPattern)) {
    throw new Error('书签纹样无效');
  }
  return value as BookmarkPattern;
}

function normalizeLabel(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error('书签标签必须是文字');
  return value.replace(/\s+/g, ' ').trim().slice(0, LABEL_LIMIT);
}

function normalizePage(value: unknown, totalPages: number): number {
  const page = Number(value);
  if (!Number.isInteger(page) || page < 1 || page > totalPages) {
    throw new Error('书签页码超出范围');
  }
  return page;
}

export function listBookmarks(db: DatabaseSync, documentId: string): BookmarkRecord[] {
  const rows = db
    .prepare(
      `SELECT id, document_id, page, shape, color, pattern, label, created, updated
         FROM bookmarks
        WHERE document_id = ?
        ORDER BY page ASC, created ASC`
    )
    .all(documentId) as unknown as BookmarkRow[];
  return rows.map(rowToRecord);
}

export function createBookmark(
  db: DatabaseSync,
  documentId: string,
  input: CreateBookmarkInput,
  totalPages: number
): BookmarkRecord {
  const page = normalizePage(input.page, totalPages);
  const shape = input.shape === undefined ? 'A' : normalizeShape(input.shape);
  const color = input.color === undefined ? 'celadon' : normalizeColor(input.color);
  const pattern = input.pattern === undefined ? 'ridge' : normalizePattern(input.pattern);
  const label = normalizeLabel(input.label);
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(
    `INSERT INTO bookmarks(id, document_id, page, shape, color, pattern, label, created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, documentId, page, shape, color, pattern, label, now, now);
  return {
    id,
    documentId,
    page,
    shape,
    color,
    pattern,
    label,
    created: now,
    updated: now
  };
}

export function updateBookmark(
  db: DatabaseSync,
  documentId: string,
  bookmarkId: string,
  patch: UpdateBookmarkInput
): BookmarkRecord | null {
  const row = db
    .prepare(
      `SELECT id, document_id, page, shape, color, pattern, label, created, updated
         FROM bookmarks WHERE id = ? AND document_id = ?`
    )
    .get(bookmarkId, documentId) as unknown as BookmarkRow | undefined;
  if (!row) return null;
  const shape = patch.shape === undefined ? row.shape : normalizeShape(patch.shape);
  const color = patch.color === undefined ? row.color : normalizeColor(patch.color);
  const pattern =
    patch.pattern === undefined ? row.pattern : normalizePattern(patch.pattern);
  const label = patch.label === undefined ? (row.label ?? '') : normalizeLabel(patch.label);
  const updated = new Date().toISOString();
  db.prepare(
    `UPDATE bookmarks
        SET shape = ?, color = ?, pattern = ?, label = ?, updated = ?
      WHERE id = ? AND document_id = ?`
  ).run(shape, color, pattern, label, updated, bookmarkId, documentId);
  return {
    id: row.id,
    documentId: row.document_id,
    page: Number(row.page),
    shape: shape as BookmarkShape,
    color: color as BookmarkColor,
    pattern: pattern as BookmarkPattern,
    label,
    created: row.created,
    updated
  };
}

export function deleteBookmark(
  db: DatabaseSync,
  documentId: string,
  bookmarkId: string
): boolean {
  const result = db
    .prepare('DELETE FROM bookmarks WHERE id = ? AND document_id = ?')
    .run(bookmarkId, documentId);
  return Number(result.changes ?? 0) > 0;
}
