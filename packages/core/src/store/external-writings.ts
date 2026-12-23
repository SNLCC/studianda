import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { ExternalWritingRecord, LinkExternalWritingInput } from '@studianda/shared';

/** 外部写作：只存本地 Word 文档路径（不复制、不上传）；取消链接只软删记录、不删文件。 */

const WORD_EXTENSIONS = new Set(['.doc', '.docx', '.docm']);
const TITLE_MAX = 200;

interface ExternalWritingRow {
  id: string;
  title: string;
  file_path: string;
  project_id: string | null;
  folder_path?: string | null;
  /** 项目内文件夹 / 置顶（仅 listExternalWritings 的联表查询会带出）。 */
  project_folder_path?: string | null;
  project_pinned?: number | null;
  created: string;
  updated: string;
}

function cleanTitle(value: unknown, filePath: string): string {
  const requested = typeof value === 'string' ? value.trim() : '';
  const base = path.basename(filePath, path.extname(filePath)).trim();
  return (requested || base || '未命名 Word 稿件').slice(0, TITLE_MAX);
}

function cleanFilePath(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('需要本地 Word 文件路径');
  const resolved = path.resolve(value.trim());
  const ext = path.extname(resolved).toLowerCase();
  if (!WORD_EXTENSIONS.has(ext)) throw new Error('只支持 Word 文档（.doc / .docx / .docm）');
  return resolved;
}

function checkExists(filePath: string, allowMissing: boolean): void {
  if (!existsSync(filePath)) {
    if (allowMissing) return;
    throw new Error('文件不存在（可能已被移动或删除）');
  }
  if (!statSync(filePath).isFile()) throw new Error('选择的路径不是文件');
}

function toRecord(row: ExternalWritingRow): ExternalWritingRecord {
  return {
    id: row.id,
    title: row.title,
    filePath: row.file_path,
    ...(row.project_id ? { projectId: row.project_id } : {}),
    folderPath: row.folder_path ?? '',
    projectFolderPath: row.project_folder_path ?? '',
    projectPinned: Number(row.project_pinned ?? 0) === 1,
    created: row.created,
    updated: row.updated
  };
}

export function listExternalWritings(db: DatabaseSync): ExternalWritingRecord[] {
  const rows = db
    .prepare(
      `SELECT ew.id, ew.title, ew.file_path, ew.project_id, ew.folder_path, ew.created, ew.updated,
              pi.folder_path AS project_folder_path, pi.pinned AS project_pinned
         FROM external_writings ew
         LEFT JOIN project_items pi
           ON pi.project_id = ew.project_id
          AND pi.item_kind = 'external-writing'
          AND pi.item_id = ew.id
        WHERE ew.deleted = 0
        ORDER BY ew.updated DESC`
    )
    .all() as unknown as ExternalWritingRow[];
  return rows.map(toRecord);
}

/** 登记一个已存在的本地 Word 文档；同一路径重复链接时复用原记录并更新标题。 */
export function linkExternalWriting(
  db: DatabaseSync,
  input: LinkExternalWritingInput
): ExternalWritingRecord {
  const filePath = cleanFilePath(input?.filePath);
  checkExists(filePath, false);
  const title = cleanTitle(input?.title, filePath);
  const projectId = typeof input?.projectId === 'string' ? input.projectId.trim() : '';
  const now = new Date().toISOString();
  const existing = db
    .prepare(
      `SELECT id, title, file_path, project_id, folder_path, created, updated
         FROM external_writings WHERE file_path = ? AND deleted = 0`
    )
    .get(filePath) as ExternalWritingRow | undefined;
  if (existing) {
    db.prepare('UPDATE external_writings SET title = ?, updated = ? WHERE id = ?').run(
      typeof input?.title === 'string' && input.title.trim() ? title : existing.title,
      now,
      existing.id
    );
    const row = db
      .prepare(
        'SELECT id, title, file_path, project_id, folder_path, created, updated FROM external_writings WHERE id = ?'
      )
      .get(existing.id) as unknown as ExternalWritingRow;
    return toRecord(row);
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO external_writings(id, title, file_path, project_id, created, updated, deleted)
     VALUES(?, ?, ?, ?, ?, ?, 0)`
  ).run(id, title, filePath, projectId, now, now);
  return { id, title, filePath, ...(projectId ? { projectId } : {}), folderPath: '', created: now, updated: now };
}

export function unlinkExternalWriting(db: DatabaseSync, id: string): boolean {
  const result = db
    .prepare('UPDATE external_writings SET deleted = 1, updated = ? WHERE id = ? AND deleted = 0')
    .run(new Date().toISOString(), id);
  return Number(result.changes) > 0;
}

/** 修改外部稿件关联的项目；只改链接归属，不改本地文件与 updated 排序时间。 */
export function setExternalWritingProject(
  db: DatabaseSync,
  id: string,
  projectId: string
): ExternalWritingRecord | null {
  const row = db
    .prepare(
      `SELECT id, title, file_path, project_id, folder_path, created, updated
         FROM external_writings WHERE id = ? AND deleted = 0`
    )
    .get(id) as ExternalWritingRow | undefined;
  if (!row) return null;
  const target = projectId.trim();
  db.prepare('UPDATE external_writings SET project_id = ? WHERE id = ? AND deleted = 0').run(
    target,
    id
  );
  return toRecord({ ...row, project_id: target });
}

/** 供「新建 Word 并登记」使用：先校验目标路径可写。 */
export function validateNewWordPath(value: unknown): { filePath: string; title: string } {
  const filePath = cleanFilePath(value);
  if (path.extname(filePath).toLowerCase() !== '.docx') {
    throw new Error('新建 Word 稿件只支持 .docx');
  }
  if (!existsSync(path.dirname(filePath))) throw new Error('保存位置不存在');
  return { filePath, title: '' };
}

export function recordCreatedExternalWord(
  db: DatabaseSync,
  filePath: string,
  input: { title?: string; projectId?: string } = {}
): ExternalWritingRecord {
  return linkExternalWriting(db, {
    filePath,
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.projectId !== undefined ? { projectId: input.projectId } : {})
  });
}
