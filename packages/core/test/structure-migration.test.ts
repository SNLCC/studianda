import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION } from '../src/store.js';
import { Store } from '../src/store.js';

/**
 * 迁移验证 48 → 49：结构库的 10 张表要能在**旧库**上补出来，且不丢既有数据。
 *
 * 做法：先建一个新库（自己就是 49），关掉后把结构库的表全删、schema_version 改回 48，
 * 再重新打开——这条路径等价于"用户升级前是 48"。
 */

const root = mkdtempSync(join(tmpdir(), 'studianda-structure-migration-'));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const STRUCTURE_TABLES = [
  'structure_fts',
  'structure_reports',
  'structure_tags',
  'structure_tag_pairs',
  'structure_types',
  'structure_type_map',
  'structure_type_map_log',
  'structure_anchors',
  'structure_models',
  'structure_pending'
];

function readSchemaVersion(): string {
  const db = new DatabaseSync(join(root, 'reader.sqlite3'));
  try {
    const row = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get() as
      | { value?: string }
      | undefined;
    return String(row?.value ?? '');
  } finally {
    db.close();
  }
}

function listTables(): string[] {
  const db = new DatabaseSync(join(root, 'reader.sqlite3'));
  try {
    return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
      (row) => row.name
    );
  } finally {
    db.close();
  }
}

describe('schema 48 → 49', () => {
  it('creates the structure tables on an old database and bumps the version', () => {
    const first = new Store(root);
    first.close();

    // 造一条"用户既有数据"（不属于结构库），迁移后必须还在。
    const seed = new DatabaseSync(join(root, 'reader.sqlite3'));
    seed.prepare("INSERT INTO documents(id, name, pages) VALUES ('legacy-doc', '旧文献', 1)").run();
    seed.close();

    const downgrade = new DatabaseSync(join(root, 'reader.sqlite3'));
    for (const table of STRUCTURE_TABLES) downgrade.exec(`DROP TABLE IF EXISTS ${table}`);
    downgrade
      .prepare("INSERT INTO schema_meta(key, value) VALUES ('schema_version', '48') ON CONFLICT(key) DO UPDATE SET value = '48'")
      .run();
    downgrade.close();

    expect(readSchemaVersion()).toBe('48');
    expect(listTables()).not.toContain('structure_reports');

    const reopened = new Store(root);
  expect(CURRENT_SCHEMA_VERSION).toBe(63);
  expect(readSchemaVersion()).toBe('63');

    const tables = listTables();
    for (const table of STRUCTURE_TABLES) expect(tables).toContain(table);

    // 迁移后接口可用（表结构与代码期望一致）。
    expect(reopened.structureOverview()).toMatchObject({ reports: 0, pending: 0 });
    expect(reopened.listStructureReports()).toEqual([]);
    expect(reopened.listStructureTypes()).toEqual([]);
    expect(reopened.listStructureTags()).toEqual([]);
    expect(reopened.listStructureMap()).toEqual([]);
    expect(reopened.listStructurePairs()).toEqual([]);
    expect(reopened.listStructureAnchors()).toEqual([]);
    expect(reopened.listStructureModels()).toEqual([]);
    // 结构库之外的既有文献没有被迁移影响。
    expect(reopened.getDocument('legacy-doc')?.name).toBe('旧文献');
    reopened.close();
  });

  it('keeps the documents table intact across the downgrade', () => {
    expect(listTables()).toContain('documents');
  });
});
