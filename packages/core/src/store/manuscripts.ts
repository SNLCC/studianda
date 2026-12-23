import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  MANUSCRIPT_DEFAULT_STYLE_ID,
  MANUSCRIPT_SCHEMA_VERSION,
  type CreateManuscriptInput,
  type ManuscriptEnvelope,
  type ManuscriptFile,
  type ManuscriptSummary
} from '@studianda/shared';
import { emptyManuscript, ManuscriptValidationError, validateManuscript } from '../writing/manuscript-validate.js';
import { migrateLegacyWriting, type LegacyWritingRow } from '../writing/migrate-legacy-writing.js';
import { normalizeFolderPath } from './workspace-folders.js';

/**
 * 语义稿件文件存储与索引。
 *
 * - 权威数据：<dataDir>/writings/<id>/manuscript.json（原子写）。
 * - SQLite writings 表：列表索引（title / style_id / updated / deleted），并保留旧 body 作只读回退。
 * - 未迁移过的旧稿在第一次读取时迁移；迁移前不覆盖旧 body。
 */

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

interface WritingRow extends LegacyWritingRow {
  deleted?: number;
  /** schema 52：关联项目 / 来源笔记（索引表列）。 */
  projectId?: string;
  sourceNoteId?: string;
  folderPath?: string;
  projectFolderPath?: string;
  projectPinned?: number;
}

export class ManuscriptConflictError extends Error {
  constructor(
    readonly currentRevision: number,
    readonly submittedBase: number
  ) {
    super(`稿件已被更新（当前 revision ${currentRevision}，提交基于 ${submittedBase}）；请刷新后再保存`);
    this.name = 'ManuscriptConflictError';
  }
}

export class ManuscriptStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManuscriptStorageError';
  }
}

function safeId(id: string): string {
  if (!SAFE_ID.test(id)) throw new ManuscriptStorageError('稿件 id 不合法');
  return id;
}

export function writingDirectory(dataDir: string, id: string): string {
  return path.join(dataDir, 'writings', safeId(id));
}

export function manuscriptFilePath(dataDir: string, id: string): string {
  return path.join(writingDirectory(dataDir, id), 'manuscript.json');
}

function legacyRow(db: DatabaseSync, id: string): WritingRow | null {
  const row = db
    .prepare(
      `SELECT id, title, style_id AS styleId, body, created, updated,
              project_id AS projectId, source_note_id AS sourceNoteId, folder_path AS folderPath
         FROM writings
        WHERE id = ? AND deleted = 0`
    )
    .get(id) as WritingRow | undefined;
  return row ?? null;
}

function writeFileAtomic(filePath: string, contents: string | Uint8Array): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(temporary, contents);
    renameSync(temporary, filePath);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // 尽力清理临时文件；保留原始错误。
    }
    throw error;
  }
}

function readManuscript(filePath: string): ManuscriptFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new ManuscriptStorageError(
      `无法读取稿件文件 ${path.basename(filePath)}：${error instanceof Error ? error.message : '不是合法 JSON'}`
    );
  }
  return validateManuscript(parsed);
}

function writeManuscript(dataDir: string, manuscript: ManuscriptFile): void {
  writeFileAtomic(manuscriptFilePath(dataDir, manuscript.id), JSON.stringify(manuscript, null, 2));
}

function updateLegacyIndex(db: DatabaseSync, manuscript: ManuscriptFile): void {
  const result = db
    .prepare(
      `UPDATE writings
          SET title = ?, style_id = ?, updated = ?
        WHERE id = ? AND deleted = 0`
    )
    .run(
      manuscript.meta.title,
      manuscript.settings.citation.styleId,
      manuscript.updatedAt,
      manuscript.id
    );
  if (Number(result.changes) === 0) throw new ManuscriptStorageError('稿件索引不存在或已删除');
}

function legacySummary(dataDir: string, row: WritingRow): ManuscriptSummary {
  const file = manuscriptFilePath(dataDir, row.id);
  if (!existsSync(file)) {
    return {
      id: row.id,
      title: row.title,
      styleId: row.styleId,
      templateId: null,
      revision: 0,
      created: row.created,
      updated: row.updated,
      migrated: false,
      ...(row.projectId ? { projectId: row.projectId } : {}),
      ...(row.sourceNoteId ? { sourceNoteId: row.sourceNoteId } : {}),
      folderPath: row.folderPath ?? ''
    };
  }
  try {
    const manuscript = readManuscript(file);
    return {
      id: row.id,
      title: manuscript.meta.title,
      styleId: manuscript.settings.citation.styleId,
      templateId: manuscript.settings.typeset.templateId,
      revision: manuscript.revision,
      created: manuscript.createdAt,
      updated: manuscript.updatedAt,
      migrated: true,
      ...(row.projectId ? { projectId: row.projectId } : {}),
      ...(row.sourceNoteId ? { sourceNoteId: row.sourceNoteId } : {}),
      folderPath: row.folderPath ?? ''
    };
  } catch {
    // 列表不因单篇损坏而不可用；打开该稿时 getManuscript 会报出明确错误。
    return {
      id: row.id,
      title: row.title,
      styleId: row.styleId,
      templateId: null,
      revision: 0,
      created: row.created,
      updated: row.updated,
      migrated: false,
      ...(row.projectId ? { projectId: row.projectId } : {}),
      ...(row.sourceNoteId ? { sourceNoteId: row.sourceNoteId } : {}),
      folderPath: row.folderPath ?? ''
    };
  }
}

export function listManuscripts(db: DatabaseSync, dataDir: string): ManuscriptSummary[] {
  const rows = db
    .prepare(
      `SELECT id, title, style_id AS styleId, body, created, updated,
              project_id AS projectId, source_note_id AS sourceNoteId, folder_path AS folderPath
         FROM writings
        WHERE deleted = 0
        ORDER BY updated DESC`
    )
    .all() as unknown as WritingRow[];
  return rows.map((row) => legacySummary(dataDir, row));
}

function ensureMigrated(row: WritingRow, dataDir: string): ManuscriptEnvelope {
  const file = manuscriptFilePath(dataDir, row.id);
  if (existsSync(file)) {
    return { manuscript: readManuscript(file), migrated: false };
  }

  const output = migrateLegacyWriting(row);
  const dir = writingDirectory(dataDir, row.id);
  mkdirSync(dir, { recursive: true });

  // 原文备份只在第一次迁移时写入；再次尝试不覆盖早期备份。
  const backupPath = path.join(dir, 'legacy-backup.md');
  if (!existsSync(backupPath)) {
    writeFileAtomic(backupPath, row.body ?? '');
  }
  writeFileAtomic(
    path.join(dir, 'migration-report.json'),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        from: 'writings.body/v0',
        legacyUpdatedAt: row.updated,
        warnings: output.issues
      },
      null,
      2
    )
  );
  writeManuscript(dataDir, output.manuscript);
  return { manuscript: output.manuscript, migrated: true, migrationWarnings: output.issues };
}

export function getManuscript(db: DatabaseSync, dataDir: string, id: string): ManuscriptEnvelope | null {
  let row: WritingRow | null;
  try {
    row = legacyRow(db, id);
  } catch (error) {
    if (error instanceof ManuscriptStorageError) return null;
    throw error;
  }
  if (!row) return null;
  return ensureMigrated(row, dataDir);
}

export function createManuscript(
  db: DatabaseSync,
  dataDir: string,
  input: CreateManuscriptInput = {}
): ManuscriptFile {
  const id = randomUUID();
  const now = new Date().toISOString();
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (title.length > 200) throw new ManuscriptValidationError('meta.title 最多 200 字');
  const styleId = typeof input.styleId === 'string' && input.styleId.trim() ? input.styleId.trim() : MANUSCRIPT_DEFAULT_STYLE_ID;
  const templateId = input.templateId === null ? null : typeof input.templateId === 'string' ? input.templateId.trim() || null : null;
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : '';
  const sourceNoteId = typeof input.sourceNoteId === 'string' ? input.sourceNoteId.trim() : '';
  const folderPath = normalizeFolderPath(input.folderPath ?? '');
  if (folderPath) {
    db.prepare('INSERT OR IGNORE INTO writing_folders(path, created_at) VALUES (?, ?)').run(folderPath, now);
  }
  const manuscript = emptyManuscript({
    id,
    title: title || '未命名稿件',
    styleId,
    templateId,
    now
  });
  validateManuscript(manuscript);

  db.prepare(
    `INSERT INTO writings(id, title, style_id, body, project_id, source_note_id, folder_path, created, updated, deleted)
     VALUES(?, ?, ?, '', ?, ?, ?, ?, ?, 0)`
  ).run(id, manuscript.meta.title, styleId, projectId, sourceNoteId, folderPath, now, now);
  try {
    writeManuscript(dataDir, manuscript);
  } catch (error) {
    try {
      db.prepare('DELETE FROM writings WHERE id = ?').run(id);
    } catch {
      // 已插入的行保留也无妨：文件不存在时读取会走迁移，空正文也能打开。
    }
    throw error;
  }
  return manuscript;
}

/**
 * 复制语义稿件为新稿件（「另存为新稿件 / 复制为副本」）。
 *
 * - 正文、元数据、版式设置、批注、图片资源、声明绑定全部深拷贝；内部块/资源 id 保持不变，
 *   这样 aiStatement 的 blockIds、AI 账本 targets、图表/注释引用都无需高风险重映射；
 * - 新稿件使用新 id、revision=1、新 created/updated；不带 migratedFrom（副本不是旧稿迁移）；
 * - AI 使用账本由 Store.duplicateWritingManuscript 在同一编排里 fork（避免本模块与 ai-ledger 循环依赖）。
 * - 继承项目 / 来源笔记的索引归属（副本仍属于同一项目、同一来源笔记）。
 */
export function duplicateManuscript(
  db: DatabaseSync,
  dataDir: string,
  sourceId: string,
  options: { title?: string } = {}
): ManuscriptFile | null {
  const row = legacyRow(db, sourceId);
  if (!row) return null;
  const source = ensureMigrated(row, dataDir).manuscript;
  const id = randomUUID();
  const now = new Date().toISOString();
  const requested = typeof options.title === 'string' ? options.title.trim() : '';
  const title = (requested || `${source.meta.title}（副本）`).slice(0, 200);
  const copy = JSON.parse(JSON.stringify(source)) as ManuscriptFile;
  copy.id = id;
  copy.revision = 1;
  copy.createdAt = now;
  copy.updatedAt = now;
  copy.meta.title = title;
  delete copy.migratedFrom;
  validateManuscript(copy);
  db.prepare(
    `INSERT INTO writings(id, title, style_id, body, project_id, source_note_id, folder_path, created, updated, deleted)
     VALUES(?, ?, ?, '', ?, ?, ?, ?, ?, 0)`
  ).run(
    id,
    title,
    copy.settings.citation.styleId,
    row.projectId ?? '',
    row.sourceNoteId ?? '',
    row.folderPath ?? '',
    now,
    now
  );
  try {
    writeManuscript(dataDir, copy);
  } catch (error) {
    try {
      db.prepare('DELETE FROM writings WHERE id = ?').run(id);
    } catch {
      // 磁盘写入失败时尽量回滚索引；回滚失败保留原始错误。
    }
    throw error;
  }
  return copy;
}

/** 修改写作稿的关联项目（'' = 解除关联）；返回是否找到该稿件。 */
export function setManuscriptProject(
  db: DatabaseSync,
  id: string,
  projectId: string
): boolean {
  const existing = legacyRow(db, id);
  if (!existing) return false;
  db.prepare('UPDATE writings SET project_id = ? WHERE id = ? AND deleted = 0').run(
    projectId.trim(),
    id
  );
  return true;
}

/** 来源笔记 / 灵感反向查询：由它转出的写作稿件摘要。 */
export function listManuscriptsBySourceNote(
  db: DatabaseSync,
  dataDir: string,
  noteId: string
): ManuscriptSummary[] {
  const rows = db
    .prepare(
      `SELECT id, title, style_id AS styleId, body, created, updated,
              project_id AS projectId, source_note_id AS sourceNoteId, folder_path AS folderPath
         FROM writings
        WHERE deleted = 0 AND source_note_id = ?
        ORDER BY updated DESC`
    )
    .all(noteId) as unknown as WritingRow[];
  return rows.map((row) => legacySummary(dataDir, row));
}

/** 列出关联到指定项目的语义稿件摘要。 */
export function listManuscriptsByProject(
  db: DatabaseSync,
  dataDir: string,
  projectId: string
): ManuscriptSummary[] {
  const rows = db
    .prepare(
      `SELECT w.id, w.title, w.style_id AS styleId, w.body, w.created, w.updated,
              w.project_id AS projectId, w.source_note_id AS sourceNoteId, w.folder_path AS folderPath,
              pi.folder_path AS projectFolderPath, pi.pinned AS projectPinned
         FROM writings w
         LEFT JOIN project_items pi
           ON pi.project_id = w.project_id AND pi.item_kind = 'writing' AND pi.item_id = w.id
        WHERE w.deleted = 0 AND w.project_id = ?
        ORDER BY w.updated DESC`
    )
    .all(projectId) as unknown as WritingRow[];
  return rows.map((row) => ({
    ...legacySummary(dataDir, row),
    projectFolderPath: row.projectFolderPath ?? '',
    projectPinned: Number(row.projectPinned ?? 0) === 1
  }));
}

/** 复制后索引里的标题跟随新稿件 meta.title（保存已由 saveManuscript 处理；这里用于系列名同步改名）。 */
export function renameManuscriptTitle(
  db: DatabaseSync,
  dataDir: string,
  id: string,
  title: string
): ManuscriptFile | null {
  const row = legacyRow(db, id);
  if (!row) return null;
  const nextTitle = title.trim().slice(0, 200);
  if (!nextTitle) throw new ManuscriptValidationError('meta.title 不能为空');
  const envelope = ensureMigrated(row, dataDir);
  const next: ManuscriptFile = {
    ...envelope.manuscript,
    meta: { ...envelope.manuscript.meta, title: nextTitle },
    revision: envelope.manuscript.revision + 1,
    updatedAt: new Date().toISOString()
  };
  validateManuscript(next);
  writeManuscript(dataDir, next);
  updateLegacyIndex(db, next);
  return next;
}

export function saveManuscript(
  db: DatabaseSync,
  dataDir: string,
  id: string,
  input: { baseRevision: number; manuscript: unknown }
): ManuscriptFile | null {
  const row = legacyRow(db, id);
  if (!row) return null;
  if (!Number.isInteger(input.baseRevision) || input.baseRevision < 1) {
    throw new ManuscriptValidationError('baseRevision 必须是正整数');
  }
  const currentEnvelope = ensureMigrated(row, dataDir);
  const current = currentEnvelope.manuscript;
  if (current.revision !== input.baseRevision) {
    throw new ManuscriptConflictError(current.revision, input.baseRevision);
  }
  const submitted = validateManuscript(input.manuscript);
  if (submitted.id !== id) throw new ManuscriptValidationError('稿件 id 不能被修改');
  const previousRaw = readFileSync(manuscriptFilePath(dataDir, id), 'utf8');
  const next: ManuscriptFile = {
    ...submitted,
    schemaVersion: MANUSCRIPT_SCHEMA_VERSION,
    id,
    revision: current.revision + 1,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString()
  };
  validateManuscript(next);
  writeManuscript(dataDir, next);
  try {
    updateLegacyIndex(db, next);
  } catch (error) {
    // 索引更新失败时恢复旧文件，避免文件已升版而列表 / 读取索引仍旧。
    writeFileAtomic(manuscriptFilePath(dataDir, id), previousRaw);
    throw error;
  }
  return next;
}
