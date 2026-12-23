import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateTodoInput,
  TodoFilter,
  TodoListResult,
  TodoRecord,
  UpdateTodoInput
} from '@studianda/shared';

/**
 * 工作台待办领域（纯 DB 函数）。
 * 约束：
 * - 待办是本地单机内容，不建外键：document_id 只存关联，文献删除后待办仍保留；
 * - 截止日一律本地日期 YYYY-MM-DD，空串 = 没有截止日；
 * - open 列表按「截止日升序（无截止日排最后）→ 手动排序 → 创建时间」；
 * - 完成项按完成时间倒序；勾选/取消只动 done_at，updated 每次都刷新。
 */

const TITLE_LIMIT = 500;
const DOCUMENT_ID_LIMIT = 200;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface TodoRow {
  id: string;
  title: string;
  done: number;
  done_at: string | null;
  due_on: string | null;
  document_id: string | null;
  sort_order: number;
  created: string;
  updated: string;
}

function text(value: unknown, field: string, limit: number, allowEmpty = true): string {
  if (value === undefined || value === null) {
    if (allowEmpty) return '';
    throw new Error(`${field} 不能为空`);
  }
  if (typeof value !== 'string') throw new Error(`${field} 必须是文本`);
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) throw new Error(`${field} 不能为空`);
  if (trimmed.length > limit) throw new Error(`${field} 最多 ${limit} 字`);
  return trimmed;
}

/** 合法日历日（拒绝 2026-02-30 这类格式对但日期不存在的值）。 */
function isRealDay(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day
  );
}

function dayOnly(value: unknown, field: string): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !isRealDay(value.trim())) {
    throw new Error(`${field} 必须是 YYYY-MM-DD`);
  }
  return value.trim();
}

function normalizeDone(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('完成状态必须是布尔值');
  return value;
}

function normalizeSortOrder(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('排序值必须是有限数字');
  }
  return value;
}

function rowToRecord(row: TodoRow): TodoRecord {
  return {
    id: row.id,
    title: row.title,
    done: Number(row.done) === 1,
    doneAt: row.done_at ?? '',
    dueOn: row.due_on ?? '',
    documentId: row.document_id ?? '',
    sortOrder: Number(row.sort_order ?? 0),
    created: row.created,
    updated: row.updated
  };
}

function getTodo(db: DatabaseSync, id: string): TodoRecord | null {
  const row = db.prepare('SELECT * FROM todos WHERE id = ?').get(id) as unknown as
    | TodoRow
    | undefined;
  return row ? rowToRecord(row) : null;
}

const SELECT_OPEN = `
  SELECT * FROM todos
   WHERE done = 0
   ORDER BY CASE WHEN due_on = '' THEN 1 ELSE 0 END ASC, due_on ASC, sort_order ASC, created ASC
`;

const SELECT_DONE = `
  SELECT * FROM todos
   WHERE done = 1
   ORDER BY done_at DESC, created DESC
`;

export function listTodos(db: DatabaseSync, filter: TodoFilter = 'open'): TodoListResult {
  if (filter !== 'open' && filter !== 'all') throw new Error('筛选条件只能是 open 或 all');
  const open = db.prepare(SELECT_OPEN).all() as unknown as TodoRow[];
  const todos = open.map(rowToRecord);
  if (filter === 'all') {
    const done = db.prepare(SELECT_DONE).all() as unknown as TodoRow[];
    todos.push(...done.map(rowToRecord));
  }
  return { todos };
}

export function createTodo(db: DatabaseSync, input: CreateTodoInput): TodoRecord {
  const title = text(input?.title, '待办标题', TITLE_LIMIT, false);
  const dueOn = dayOnly(input?.dueOn, '截止日期');
  const documentId = text(input?.documentId, '关联文献', DOCUMENT_ID_LIMIT);
  // sort_order 从 1 开始递增：0 保留为「未手动排序」的兜底值，UI 据此把手动排序项排前面。
  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM todos').get() as
    | { n?: number }
    | undefined;
  const sortOrder = Number(maxRow?.n ?? 0) + 1;
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(
    `INSERT INTO todos(id, title, done, done_at, due_on, document_id, sort_order, created, updated)
     VALUES (?, ?, 0, '', ?, ?, ?, ?, ?)`
  ).run(id, title, dueOn, documentId, sortOrder, now, now);
  return getTodo(db, id)!;
}

export function updateTodo(
  db: DatabaseSync,
  id: string,
  input: UpdateTodoInput
): TodoRecord | null {
  const row = db.prepare('SELECT * FROM todos WHERE id = ?').get(id) as unknown as
    | TodoRow
    | undefined;
  if (!row) return null;
  const title = input?.title === undefined ? row.title : text(input.title, '待办标题', TITLE_LIMIT, false);
  const dueOn = input?.dueOn === undefined ? row.due_on ?? '' : dayOnly(input.dueOn, '截止日期');
  const documentId =
    input?.documentId === undefined
      ? row.document_id ?? ''
      : text(input.documentId, '关联文献', DOCUMENT_ID_LIMIT);
  const sortOrder =
    input?.sortOrder === undefined ? Number(row.sort_order ?? 0) : normalizeSortOrder(input.sortOrder);
  const wasDone = Number(row.done) === 1;
  const done = input?.done === undefined ? wasDone : normalizeDone(input.done);
  const now = new Date().toISOString();
  const doneAt = done ? (wasDone ? row.done_at ?? '' : now) : '';
  db.prepare(
    `UPDATE todos
        SET title = ?, done = ?, done_at = ?, due_on = ?, document_id = ?, sort_order = ?, updated = ?
      WHERE id = ?`
  ).run(title, done ? 1 : 0, doneAt, dueOn, documentId, sortOrder, now, id);
  return getTodo(db, id);
}

export function deleteTodo(db: DatabaseSync, id: string): boolean {
  const result = db.prepare('DELETE FROM todos WHERE id = ?').run(id);
  return Number(result.changes ?? 0) > 0;
}
