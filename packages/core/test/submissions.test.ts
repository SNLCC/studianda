import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-submissions-'));
const store = new Store(dataDir);
const server = buildServer({
  token: 'submission-token',
  version: 'test',
  store,
  secrets: new SecretStore()
});
const headers = { 'x-studianda-token': 'submission-token' };

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: Record<string, unknown>
): Promise<{ status: number; json: unknown }> {
  const response = await server.inject({
    method,
    url,
    headers,
    payload: body ?? {}
  });
  return { status: response.statusCode, json: response.json() };
}

interface SubmissionJson {
  id: string;
  manuscriptId: string;
  journalName: string;
  status: string;
  expectedOn: string;
  reminderEnabled: boolean;
  stages: Array<{ id: string; kind: string; occurredOn: string; expectedOn: string; feedback: string }>;
  series: Array<{ id: string; journalName: string }>;
  reminderNextOn: string;
  operationId?: string;
}

describe('投稿台 store + API', () => {
  let firstId = '';
  let secondId = '';

  it('创建投稿、复用期刊、同一论文多次投稿形成系列', async () => {
    const first = await call('POST', '/api/v1/submissions', {
      manuscriptTitle: '医疗影像分割中的不确定性校准',
      journalName: 'Pattern Recognition',
      journalLevel: '顶刊',
      journalUrl: 'https://journal.test/pr',
      submittedOn: '2026-08-12',
      expectedOn: '2026-11-30',
      reminderMode: 'date',
      reminderNextOn: '2026-11-30',
      tags: ['代表作']
    });
    expect(first.status).toBe(200);
    const a = first.json as SubmissionJson;
    firstId = a.id;
    expect(a.stages).toHaveLength(1);
    expect(a.stages[0]?.kind).toBe('submitted');
    // 预计日期属于阶段：初始「已投稿」阶段带上它，投稿级字段只是缓存。
    expect(a.stages[0]?.expectedOn).toBe('2026-11-30');
    expect(a.expectedOn).toBe('2026-11-30');
    expect(a.reminderNextOn).toBe('2026-11-30');

    const second = await call('POST', '/api/v1/submissions', {
      manuscriptId: a.manuscriptId,
      journalName: 'ACM TOIS',
      journalLevel: '权威',
      submittedOn: '2026-12-10',
      expectedOn: '2027-03-01'
    });
    expect(second.status).toBe(200);
    secondId = (second.json as SubmissionJson).id;
    const detail = await call('GET', `/api/v1/submissions/${firstId}`);
    expect(detail.status).toBe(200);
    expect((detail.json as SubmissionJson).series.map((row) => row.id)).toContain(secondId);

    const journals = await call('GET', '/api/v1/submissions/journals');
    expect(journals.status).toBe(200);
    expect((journals.json as { journals: Array<{ name: string }> }).journals.map((row) => row.name)).toContain(
      'Pattern Recognition'
    );

    const seriesList = await call(
      'GET',
      `/api/v1/submissions?manuscript_id=${encodeURIComponent(a.manuscriptId)}`
    );
    expect(seriesList.status).toBe(200);
    expect((seriesList.json as { total: number }).total).toBe(2);

    const renamed = await call(
      'PATCH',
      `/api/v1/submissions/manuscripts/${encodeURIComponent(a.manuscriptId)}`,
      { title: '不确定性校准（改投系列）' }
    );
    expect(renamed.status).toBe(200);
    expect((renamed.json as { title: string }).title).toBe('不确定性校准（改投系列）');
    const afterRename = await call('GET', `/api/v1/submissions/${firstId}`);
    expect((afterRename.json as SubmissionJson & { manuscriptTitle: string }).manuscriptTitle).toBe(
      '不确定性校准（改投系列）'
    );

    // 有投稿记录的系列不能被清空；避免产生无系列的孤儿记录。
    const blockedDelete = await call(
      'DELETE',
      `/api/v1/submissions/manuscripts/${encodeURIComponent(a.manuscriptId)}`
    );
    expect(blockedDelete.status).toBe(400);
  });

  it('空系列可以重命名和删除', async () => {
    const temp = await call('POST', '/api/v1/submissions', {
      manuscriptTitle: '临时空系列',
      journalName: 'Temporary Journal',
      submittedOn: '2026-01-01'
    });
    expect(temp.status).toBe(200);
    const tempRecord = temp.json as SubmissionJson;
    await call('DELETE', `/api/v1/submissions/${tempRecord.id}`);
    const renamed = await call(
      'PATCH',
      `/api/v1/submissions/manuscripts/${encodeURIComponent(tempRecord.manuscriptId)}`,
      { title: '临时空系列（改名）' }
    );
    expect(renamed.status).toBe(200);
    const deleted = await call(
      'DELETE',
      `/api/v1/submissions/manuscripts/${encodeURIComponent(tempRecord.manuscriptId)}`
    );
    expect(deleted.status).toBe(200);
  });

  it('删除非空系列必须显式 cascade，并一并删除其投稿', async () => {
    const temp = await call('POST', '/api/v1/submissions', {
      manuscriptTitle: '待级联删除系列',
      journalName: 'Cascade Journal',
      submittedOn: '2026-01-02'
    });
    expect(temp.status).toBe(200);
    const record = temp.json as SubmissionJson;

    const noCascade = await call(
      'DELETE',
      `/api/v1/submissions/manuscripts/${encodeURIComponent(record.manuscriptId)}`
    );
    expect(noCascade.status).toBe(400);

    const cascaded = await call(
      'DELETE',
      `/api/v1/submissions/manuscripts/${encodeURIComponent(record.manuscriptId)}?cascade=1`
    );
    expect(cascaded.status).toBe(200);
    const gone = await call('GET', `/api/v1/submissions/${record.id}`);
    expect(gone.status).toBe(404);
  });

  it('追加阶段会推进状态，并可按反馈搜索', async () => {
    const stage = await call('POST', `/api/v1/submissions/${firstId}/stages`, {
      kind: 'under_review',
      occurredOn: '2026-09-18',
      feedback: '请补充不确定性校准的跨中心实验。'
    });
    expect(stage.status).toBe(200);
    expect((stage.json as SubmissionJson).status).toBe('under_review');
    expect((stage.json as SubmissionJson).stages).toHaveLength(2);

    const search = await call('GET', `/api/v1/submissions?q=${encodeURIComponent('跨中心')}`);
    expect(search.status).toBe(200);
    expect((search.json as { submissions: SubmissionJson[] }).submissions.map((row) => row.id)).toContain(
      firstId
    );
  });

  it('统计包含状态、期刊与阶段平均天数', async () => {
    const stats = await call('GET', '/api/v1/submissions/stats');
    expect(stats.status).toBe(200);
    const data = stats.json as {
      total: number;
      active: number;
      byJournal: Array<{ journalName: string; count: number }>;
      byStage: Array<{ kind: string; avgDays: number | null }>;
    };
    expect(data.total).toBe(2);
    expect(data.active).toBe(2);
    expect(data.byJournal.find((row) => row.journalName === 'Pattern Recognition')?.count).toBe(1);
    expect(data.byStage.find((row) => row.kind === 'submitted')?.avgDays).not.toBeNull();
  });

  it('提醒 ack / snooze 与到期列表', async () => {
    const update = await call('PATCH', `/api/v1/submissions/${secondId}`, {
      reminderMode: 'interval',
      reminderIntervalDays: 14,
      reminderNextOn: '2026-11-01'
    });
    expect(update.status).toBe(200);
    const due = await call('GET', '/api/v1/submissions/reminders/due');
    expect(due.status).toBe(200);
    expect(
      (due.json as { submissions: SubmissionJson[] }).submissions.map((row) => row.id)
    ).toContain(secondId);

    const ack = await call('POST', `/api/v1/submissions/${secondId}/reminder/ack`);
    expect(ack.status).toBe(200);
    expect((ack.json as SubmissionJson).reminderNextOn).not.toBe('2026-11-01');

    const snooze = await call('POST', `/api/v1/submissions/${secondId}/reminder/snooze`, {
      days: 3
    });
    expect(snooze.status).toBe(200);
    expect((snooze.json as SubmissionJson).reminderNextOn).not.toBe('');
  });

  it('agent 写入生成可撤销快照', async () => {
    const updated = await call('PATCH', `/api/v1/submissions/${firstId}`, {
      agentName: 'TEST-AGENT',
      status: 'revision',
      notes: 'agent 追加的备注'
    });
    expect(updated.status).toBe(200);
    const operationId = (updated.json as { operationId?: string }).operationId;
    expect(operationId).toBeTruthy();

    const undo = await call('POST', `/api/v1/submissions/operations/${operationId}/undo`);
    expect(undo.status).toBe(200);
    expect((undo.json as SubmissionJson).status).toBe('under_review');
  });

  it('删除投稿并返回 404', async () => {
    expect((await call('DELETE', `/api/v1/submissions/${secondId}`)).status).toBe(200);
    expect((await call('GET', `/api/v1/submissions/${secondId}`)).status).toBe(404);
  });

  it('预计日期属于阶段：新增/编辑阶段会更新当前阶段与按日期提醒', async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const created = await call('POST', '/api/v1/submissions', {
      manuscriptTitle: '阶段预计日期',
      journalName: 'Stage Journal',
      submittedOn: '2026-01-05',
      expectedOn: yesterday,
      reminderMode: 'date'
    });
    const record = created.json as SubmissionJson;
    expect(record.expectedOn).toBe(yesterday);
    expect(record.stages[0]?.expectedOn).toBe(yesterday);
    expect(record.reminderNextOn).toBe(yesterday);
    let due = await call('GET', '/api/v1/submissions/reminders/due');
    expect((due.json as { submissions: SubmissionJson[] }).submissions.map((row) => row.id)).toContain(
      record.id
    );

    // 已检查会关闭「按日期」提醒；新阶段带来新的预计日期时必须重新启用。
    const acked = await call('POST', `/api/v1/submissions/${record.id}/reminder/ack`);
    expect((acked.json as SubmissionJson).reminderEnabled).toBe(false);
    const staged = await call('POST', `/api/v1/submissions/${record.id}/stages`, {
      kind: 'under_review',
      occurredOn: '2026-01-10',
      expectedOn: yesterday
    });
    const after = staged.json as SubmissionJson;
    expect(after.stages.at(-1)?.expectedOn).toBe(yesterday);
    expect(after.expectedOn).toBe(yesterday);
    expect(after.reminderNextOn).toBe(yesterday);
    expect(after.reminderEnabled).toBe(true);
    due = await call('GET', '/api/v1/submissions/reminders/due');
    expect((due.json as { submissions: SubmissionJson[] }).submissions.map((row) => row.id)).toContain(
      record.id
    );

    // 编辑当前阶段的预计日期：投稿级缓存（列表与提醒）同步。
    const stageId = after.stages.at(-1)!.id;
    const edited = await call(
      'PATCH',
      `/api/v1/submissions/${record.id}/stages/${stageId}`,
      { expectedOn: '2027-12-31' }
    );
    expect((edited.json as SubmissionJson).expectedOn).toBe('2027-12-31');
    expect((edited.json as SubmissionJson).reminderNextOn).toBe('2027-12-31');
  });
});
