import type { DatabaseSync } from 'node:sqlite';
import type {
  ProjectFolderRecord,
  ProjectItemKind,
  ProjectItemMetaInput,
  WritingFolderRecord
} from '@studianda/shared';

/** 稿件文件夹与项目内部文件夹 / 置顶元数据（统一路径规范化与批量移动）。 */

export function normalizeFolderPath(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw new Error('文件夹名称包含控制字符');
  const parts = raw.split('/').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length > 12 || parts.some((part) => part.length > 80)) {
    throw new Error('文件夹名称过长或层级过深');
  }
  return parts.join('/');
}

function folderName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

function parentFolder(path: string): string {
  const index = path.lastIndexOf('/');
  return index > 0 ? path.slice(0, index) : '';
}

function likePrefix(path: string): string {
  return path.replace(/[\\%_]/g, '\\$&') + '/%';
}

function movePath(path: string, from: string, to: string): string {
  if (path === from) return to;
  return to + path.slice(from.length);
}

function assertFolderName(value: unknown): string {
  const path = normalizeFolderPath(value);
  if (!path) throw new Error('请输入文件夹名称');
  return path;
}

function writingFolderCounts(db: DatabaseSync): Map<string, number> {
  const counts = new Map<string, number>();
  const rows = db
    .prepare(
      `SELECT folder_path, COUNT(*) AS n FROM (
         SELECT folder_path FROM writings WHERE deleted = 0 AND folder_path <> ''
         UNION ALL
         SELECT folder_path FROM external_writings WHERE deleted = 0 AND folder_path <> ''
       ) GROUP BY folder_path`
    )
    .all() as unknown as Array<{ folder_path?: string; n?: number }>;
  for (const row of rows) {
    const path = normalizeFolderPath(row.folder_path);
    if (path) counts.set(path, Number(row.n ?? 0));
  }
  for (const [path, count] of [...counts]) {
    for (let index = path.lastIndexOf('/'); index > 0; index = path.lastIndexOf('/', index - 1)) {
      const parent = path.slice(0, index);
      counts.set(parent, (counts.get(parent) ?? 0) + count);
    }
  }
  return counts;
}

export function listWritingFolders(db: DatabaseSync): WritingFolderRecord[] {
  const counts = writingFolderCounts(db);
  const rows = db
    .prepare('SELECT path, created_at FROM writing_folders ORDER BY path ASC')
    .all() as unknown as Array<{ path?: string; created_at?: string }>;
  const byPath = new Map<string, string>();
  for (const row of rows) {
    const path = normalizeFolderPath(row.path);
    if (path) byPath.set(path, String(row.created_at ?? ''));
  }
  for (const path of counts.keys()) if (!byPath.has(path)) byPath.set(path, '');
  return [...byPath.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'zh-CN'))
    .map(([path, createdAt]) => ({
      path,
      name: folderName(path),
      itemCount: counts.get(path) ?? 0,
      createdAt
    }));
}

export function createWritingFolder(db: DatabaseSync, rawPath: string): WritingFolderRecord {
  const path = assertFolderName(rawPath);
  const now = new Date().toISOString();
  db.prepare('INSERT OR IGNORE INTO writing_folders(path, created_at) VALUES (?, ?)').run(path, now);
  const row = db
    .prepare('SELECT created_at FROM writing_folders WHERE path = ?')
    .get(path) as { created_at?: string } | undefined;
  return { path, name: folderName(path), itemCount: writingFolderCounts(db).get(path) ?? 0, createdAt: String(row?.created_at ?? now) };
}

export function renameWritingFolder(db: DatabaseSync, rawFrom: string, rawTo: string): { ok: boolean } {
  const from = normalizeFolderPath(rawFrom);
  const to = assertFolderName(rawTo);
  if (!from) throw new Error('原文件夹不存在');
  if (from === to) return { ok: true };
  if (to.startsWith(from + '/')) throw new Error('不能把文件夹移动到自身内部');
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const folderRows = db
      .prepare("SELECT path, created_at FROM writing_folders WHERE path = ? OR path LIKE ? ESCAPE '\\'")
      .all(from, likePrefix(from)) as unknown as Array<{ path?: string; created_at?: string }>;
    for (const row of folderRows) {
      const oldPath = String(row.path ?? '');
      if (!oldPath) continue;
      const nextPath = movePath(oldPath, from, to);
      db.prepare('INSERT OR IGNORE INTO writing_folders(path, created_at) VALUES (?, ?)').run(
        nextPath,
        String(row.created_at ?? now)
      );
    }
    for (const table of ['writings', 'external_writings']) {
      const items = db
        .prepare(`SELECT id, folder_path FROM ${table} WHERE folder_path = ? OR folder_path LIKE ? ESCAPE '\\'`)
        .all(from, likePrefix(from)) as unknown as Array<{ id?: string; folder_path?: string }>;
      for (const item of items) {
        const oldPath = String(item.folder_path ?? '');
        if (!item.id || !oldPath) continue;
        db.prepare(`UPDATE ${table} SET folder_path = ? WHERE id = ?`).run(movePath(oldPath, from, to), item.id);
      }
    }
    db.prepare("DELETE FROM writing_folders WHERE path = ? OR path LIKE ? ESCAPE '\\'").run(from, likePrefix(from));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true };
}

export function deleteWritingFolder(db: DatabaseSync, rawPath: string): { ok: boolean } {
  const path = normalizeFolderPath(rawPath);
  if (!path) throw new Error('文件夹不存在');
  const parent = parentFolder(path);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const table of ['writings', 'external_writings']) {
      const items = db
        .prepare(`SELECT id, folder_path FROM ${table} WHERE folder_path = ? OR folder_path LIKE ? ESCAPE '\\'`)
        .all(path, likePrefix(path)) as unknown as Array<{ id?: string; folder_path?: string }>;
      for (const item of items) {
        const oldPath = String(item.folder_path ?? '');
        if (!item.id || !oldPath) continue;
        const next = oldPath === path ? parent : movePath(oldPath, path, parent);
        db.prepare(`UPDATE ${table} SET folder_path = ? WHERE id = ?`).run(next, item.id);
      }
    }
    db.prepare("DELETE FROM writing_folders WHERE path = ? OR path LIKE ? ESCAPE '\\'").run(path, likePrefix(path));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true };
}

function setItemFolder(db: DatabaseSync, table: 'writings' | 'external_writings', id: string, rawPath: string): boolean {
  const folderPath = normalizeFolderPath(rawPath);
  if (folderPath) createWritingFolder(db, folderPath);
  const result = db
    .prepare(`UPDATE ${table} SET folder_path = ? WHERE id = ? AND deleted = 0`)
    .run(folderPath, id);
  return Number(result.changes) > 0;
}

export function setWritingFolder(db: DatabaseSync, id: string, folderPath: string): boolean {
  return setItemFolder(db, 'writings', id, folderPath);
}

export function setExternalWritingFolder(db: DatabaseSync, id: string, folderPath: string): boolean {
  return setItemFolder(db, 'external_writings', id, folderPath);
}

// ---- 项目内部文件夹 / 置顶 ----

function assertProject(db: DatabaseSync, projectId: string): void {
  const row = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId) as { id?: string } | undefined;
  if (!row?.id) throw new Error('项目不存在');
}

function projectFolderCounts(db: DatabaseSync, projectId: string): Map<string, number> {
  const counts = new Map<string, number>();
  const rows = db
    .prepare(
      "SELECT folder_path, COUNT(*) AS n FROM project_items WHERE project_id = ? AND folder_path <> '' GROUP BY folder_path"
    )
    .all(projectId) as unknown as Array<{ folder_path?: string; n?: number }>;
  for (const row of rows) {
    const path = normalizeFolderPath(row.folder_path);
    if (path) counts.set(path, Number(row.n ?? 0));
  }
  for (const [path, count] of [...counts]) {
    for (let index = path.lastIndexOf('/'); index > 0; index = path.lastIndexOf('/', index - 1)) {
      const parent = path.slice(0, index);
      counts.set(parent, (counts.get(parent) ?? 0) + count);
    }
  }
  return counts;
}

export function listProjectFolders(db: DatabaseSync, projectId: string): ProjectFolderRecord[] {
  assertProject(db, projectId);
  const counts = projectFolderCounts(db, projectId);
  const rows = db
    .prepare('SELECT path, created_at FROM project_folders WHERE project_id = ? ORDER BY path ASC')
    .all(projectId) as unknown as Array<{ path?: string; created_at?: string }>;
  const byPath = new Map<string, string>();
  for (const row of rows) {
    const path = normalizeFolderPath(row.path);
    if (path) byPath.set(path, String(row.created_at ?? ''));
  }
  for (const path of counts.keys()) if (!byPath.has(path)) byPath.set(path, '');
  return [...byPath.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'zh-CN'))
    .map(([path, createdAt]) => ({
      path,
      name: folderName(path),
      itemCount: counts.get(path) ?? 0,
      createdAt
    }));
}

export function createProjectFolder(db: DatabaseSync, projectId: string, rawPath: string): ProjectFolderRecord {
  assertProject(db, projectId);
  const path = assertFolderName(rawPath);
  const now = new Date().toISOString();
  db.prepare('INSERT OR IGNORE INTO project_folders(project_id, path, created_at) VALUES (?, ?, ?)').run(projectId, path, now);
  const row = db
    .prepare('SELECT created_at FROM project_folders WHERE project_id = ? AND path = ?')
    .get(projectId, path) as { created_at?: string } | undefined;
  return { path, name: folderName(path), itemCount: projectFolderCounts(db, projectId).get(path) ?? 0, createdAt: String(row?.created_at ?? now) };
}

export function renameProjectFolder(db: DatabaseSync, projectId: string, rawFrom: string, rawTo: string): { ok: boolean } {
  assertProject(db, projectId);
  const from = normalizeFolderPath(rawFrom);
  const to = assertFolderName(rawTo);
  if (!from) throw new Error('原文件夹不存在');
  if (from === to) return { ok: true };
  if (to.startsWith(from + '/')) throw new Error('不能把文件夹移动到自身内部');
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const folderRows = db
      .prepare("SELECT path, created_at FROM project_folders WHERE project_id = ? AND (path = ? OR path LIKE ? ESCAPE '\\')")
      .all(projectId, from, likePrefix(from)) as unknown as Array<{ path?: string; created_at?: string }>;
    for (const row of folderRows) {
      const oldPath = String(row.path ?? '');
      if (!oldPath) continue;
      db.prepare('INSERT OR IGNORE INTO project_folders(project_id, path, created_at) VALUES (?, ?, ?)').run(
        projectId,
        movePath(oldPath, from, to),
        String(row.created_at ?? now)
      );
    }
    const items = db
      .prepare("SELECT item_kind, item_id, folder_path FROM project_items WHERE project_id = ? AND (folder_path = ? OR folder_path LIKE ? ESCAPE '\\')")
      .all(projectId, from, likePrefix(from)) as unknown as Array<{ item_kind?: string; item_id?: string; folder_path?: string }>;
    for (const item of items) {
      const oldPath = String(item.folder_path ?? '');
      if (!item.item_kind || !item.item_id || !oldPath) continue;
      db.prepare('UPDATE project_items SET folder_path = ? WHERE project_id = ? AND item_kind = ? AND item_id = ?').run(
        movePath(oldPath, from, to),
        projectId,
        item.item_kind,
        item.item_id
      );
    }
    db.prepare("DELETE FROM project_folders WHERE project_id = ? AND (path = ? OR path LIKE ? ESCAPE '\\')").run(projectId, from, likePrefix(from));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true };
}

export function deleteProjectFolder(db: DatabaseSync, projectId: string, rawPath: string): { ok: boolean } {
  assertProject(db, projectId);
  const path = normalizeFolderPath(rawPath);
  if (!path) throw new Error('文件夹不存在');
  const parent = parentFolder(path);
  db.exec('BEGIN IMMEDIATE');
  try {
    const items = db
      .prepare("SELECT item_kind, item_id, folder_path FROM project_items WHERE project_id = ? AND (folder_path = ? OR folder_path LIKE ? ESCAPE '\\')")
      .all(projectId, path, likePrefix(path)) as unknown as Array<{ item_kind?: string; item_id?: string; folder_path?: string }>;
    for (const item of items) {
      const oldPath = String(item.folder_path ?? '');
      if (!item.item_kind || !item.item_id || !oldPath) continue;
      db.prepare('UPDATE project_items SET folder_path = ? WHERE project_id = ? AND item_kind = ? AND item_id = ?').run(
        oldPath === path ? parent : movePath(oldPath, path, parent),
        projectId,
        item.item_kind,
        item.item_id
      );
    }
    db.prepare("DELETE FROM project_folders WHERE project_id = ? AND (path = ? OR path LIKE ? ESCAPE '\\')").run(projectId, path, likePrefix(path));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true };
}

function projectItemBelongs(db: DatabaseSync, projectId: string, kind: ProjectItemKind, id: string): boolean {
  if (!projectId || !id) return false;
  switch (kind) {
    case 'document':
      return Boolean(db.prepare('SELECT 1 FROM project_documents WHERE project_id = ? AND document_id = ?').get(projectId, id));
    case 'idea':
    case 'note': {
      const kindValue = kind === 'idea' ? 'idea' : 'note';
      const row = db
        .prepare(
          "SELECT 1 FROM notes WHERE id = ? AND deleted = 0 AND idea_project_id = ? AND (CASE WHEN kind = 'idea' THEN 'idea' ELSE 'note' END) = ?"
        )
        .get(id, projectId, kindValue);
      return Boolean(row);
    }
    case 'writing':
      return Boolean(db.prepare('SELECT 1 FROM writings WHERE id = ? AND deleted = 0 AND project_id = ?').get(id, projectId));
    case 'external-writing':
      return Boolean(
        db
          .prepare('SELECT 1 FROM external_writings WHERE id = ? AND deleted = 0 AND project_id = ?')
          .get(id, projectId)
      );
  }
}

export function setProjectItemMeta(
  db: DatabaseSync,
  projectId: string,
  kind: ProjectItemKind,
  itemId: string,
  input: ProjectItemMetaInput
): { ok: boolean } {
  assertProject(db, projectId);
  if (!projectItemBelongs(db, projectId, kind, itemId)) throw new Error('该条目不在项目里');
  const existing = db
    .prepare('SELECT folder_path, pinned, added_at FROM project_items WHERE project_id = ? AND item_kind = ? AND item_id = ?')
    .get(projectId, kind, itemId) as { folder_path?: string; pinned?: number; added_at?: string } | undefined;
  const folderPath = input.folderPath !== undefined ? normalizeFolderPath(input.folderPath) : String(existing?.folder_path ?? '');
  const pinned = input.pinned !== undefined ? (input.pinned ? 1 : 0) : Number(existing?.pinned ?? 0);
  if (folderPath) {
    db.prepare('INSERT OR IGNORE INTO project_folders(project_id, path, created_at) VALUES (?, ?, ?)').run(
      projectId,
      folderPath,
      new Date().toISOString()
    );
  }
  db.prepare(
    `INSERT INTO project_items(project_id, item_kind, item_id, folder_path, pinned, added_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, item_kind, item_id) DO UPDATE SET
       folder_path = excluded.folder_path, pinned = excluded.pinned`
  ).run(projectId, kind, itemId, folderPath, pinned, String(existing?.added_at ?? new Date().toISOString()));
  return { ok: true };
}
