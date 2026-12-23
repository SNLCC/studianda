import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';

/**
 * schema 33 → 34：预计日期从「投稿」搬到「阶段」。
 *
 * 旧库只有 submissions.expected_on：迁移必须把它回填到该投稿的当前（最新）阶段，
 * 否则升级后用户的预计日期与新提醒口径直接丢掉。
 */
const root = mkdtempSync(path.join(tmpdir(), 'studianda-migration-v33-34-'));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('schema 33 → 34 投稿预计日期迁移', () => {
  it('投稿级 expected_on 回填到当前阶段，之后以阶段为准', () => {
    const dir = path.join(root, 'db');
    const opening = new Store(dir);
    const created = opening.createSubmission({
      journalName: '迁移期刊',
      submittedOn: '2026-01-01',
      expectedOn: '2026-03-01',
      reminderMode: 'date'
    });
    opening.close();

    // 造回 v33 的形状：阶段没有 expected_on，只有投稿级 expected_on。
    const db = new DatabaseSync(path.join(dir, 'reader.sqlite3'));
    db.exec('ALTER TABLE submission_stages DROP COLUMN expected_on');
    db.prepare("UPDATE schema_meta SET value = '33' WHERE key = 'schema_version'").run();
    db.close();

    const reopened = new Store(dir);
    const record = reopened.getSubmission(created.id)!;
    expect(record.stages.at(-1)?.expectedOn).toBe('2026-03-01');
    expect(record.expectedOn).toBe('2026-03-01');
    expect(record.reminderNextOn).toBe('2026-03-01');
    reopened.close();
  });
});
