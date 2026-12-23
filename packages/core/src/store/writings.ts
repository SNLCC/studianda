import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateWritingInput,
  UpdateWritingInput,
  WritingRecord
} from '@studianda/shared';

/**
 * 写作稿存储（schema_version 46，表名 writings）。
 *
 * 注意：投稿台已有 `manuscripts`（投稿稿件）概念，这里刻意用 `writings` 区分。
 *
 * - 正文是 Markdown，引用标记 `[[cite:<documentId>]]` 只存文献 id；
 * - 不建外键：文献删除后引用保留 id，渲染时归入 missingDocumentIds，由 UI 提示；
 * - 软删（deleted=1），列表默认过滤。
 */

const TITLE_MAX = 200;
const BODY_MAX = 2_000_000;
const DEFAULT_STYLE_ID = '';

interface WritingRow {
  id: string;
  title: string;
  style_id: string;
  body: string;
  created: string;
  updated: string;
}

function toRecord(row: WritingRow): WritingRecord {
  return {
    id: row.id,
    title: row.title,
    styleId: row.style_id,
    body: row.body,
    created: row.created,
    updated: row.updated
  };
}

function cleanTitle(value: unknown): string {
  const title = typeof value === 'string' ? value.trim() : '';
  if (title.length > TITLE_MAX) {
    throw new Error(`标题最多 ${TITLE_MAX} 字`);
  }
  return title || '未命名稿件';
}

function cleanBody(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') {
    throw new Error('正文必须是字符串');
  }
  if (value.length > BODY_MAX) {
    throw new Error('正文过长（最多 200 万字符）');
  }
  return value;
}

function cleanStyleId(value: unknown): string {
  if (value === undefined) return DEFAULT_STYLE_ID;
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('引用样式不能为空');
  }
  return value.trim();
}

export function listWritings(db: DatabaseSync): WritingRecord[] {
  const rows = db
    .prepare(
      `SELECT id, title, style_id, body, created, updated
         FROM writings
        WHERE deleted = 0
        ORDER BY updated DESC`
    )
    .all() as unknown as WritingRow[];
  return rows.map(toRecord);
}

export function getWriting(db: DatabaseSync, id: string): WritingRecord | null {
  const row = db
    .prepare(
      `SELECT id, title, style_id, body, created, updated
         FROM writings
        WHERE id = ? AND deleted = 0`
    )
    .get(id) as unknown as WritingRow | undefined;
  return row ? toRecord(row) : null;
}

export function createWriting(db: DatabaseSync, input: CreateWritingInput): WritingRecord {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO writings(id, title, style_id, body, created, updated, deleted)
     VALUES(?, ?, ?, ?, ?, ?, 0)`
  ).run(id, cleanTitle(input.title), cleanStyleId(input.styleId), cleanBody(input.body), now, now);
  return getWriting(db, id) as WritingRecord;
}

export function updateWriting(
  db: DatabaseSync,
  id: string,
  input: UpdateWritingInput
): WritingRecord | null {
  const existing = getWriting(db, id);
  if (!existing) return null;
  if (input.title !== undefined && typeof input.title === 'string' && !input.title.trim()) {
    throw new Error('标题不能为空');
  }
  const title = input.title === undefined ? existing.title : cleanTitle(input.title);
  const styleId = input.styleId === undefined ? existing.styleId : cleanStyleId(input.styleId);
  const body = input.body === undefined ? existing.body : cleanBody(input.body);
  db.prepare(
    `UPDATE writings
        SET title = ?, style_id = ?, body = ?, updated = ?
      WHERE id = ? AND deleted = 0`
  ).run(title, styleId, body, new Date().toISOString(), id);
  return getWriting(db, id);
}

export function softDeleteWriting(db: DatabaseSync, id: string): boolean {
  const result = db
    .prepare(`UPDATE writings SET deleted = 1, updated = ? WHERE id = ? AND deleted = 0`)
    .run(new Date().toISOString(), id);
  return Number(result.changes) > 0;
}
