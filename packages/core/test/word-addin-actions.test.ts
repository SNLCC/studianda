import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER, type TypesetProfile, type WordAddinQueuedActionCheck } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(join(tmpdir(), 'studianda-word-addin-actions-'));
const token = 'word-addin-actions-token';
const store = new Store(root);
const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
const headers = { [TOKEN_HEADER]: token };

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function sampleProfile(): TypesetProfile {
  return {
    schemaVersion: 1,
    page: { widthTw: 11906, heightTw: 16838, topMarginTw: 1418, bottomMarginTw: 1418, leftMarginTw: 1701, rightMarginTw: 1417 },
    styles: {
      body: { font: { eastAsia: '思源宋体', sizeHalfPt: 24 }, lineRule: 1, indentChars: 2 },
      headings: [{ level: 1, font: { eastAsia: '思源黑体', sizeHalfPt: 32 } }]
    },
    sections: [{ index: 1, header: { odd: 'XX大学硕士学位论文' }, footer: {} }],
    cover: { detected: false, fields: [] },
    warnings: [],
    evidence: [],
    sources: []
  };
}

async function createProfile(name: string): Promise<string> {
  const response = await server.inject({
    method: 'POST',
    url: '/api/v1/typeset/profiles',
    headers,
    payload: { name, profile: sampleProfile() }
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { saved: { id: string } }).saved.id;
}

describe('Word 待执行队列（P2）', () => {
  it('writes the queue outcome back into the assistant session history', async () => {
    const profileId = await createProfile('记忆规格');
    const queued = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions',
      headers,
      payload: { kind: 'typeset-profile', profileId, requestedBy: 'pi', sessionId: 'session-word', surface: 'workspace' }
    });
    const action = queued.json() as { id: string };
    const reported = await server.inject({
      method: 'POST',
      url: `/api/v1/word-addin/actions/${action.id}/result`,
      headers,
      payload: { status: 'applied', message: '12 项变化' }
    });
    expect(reported.statusCode).toBe(200);
    const history = await server.inject({ method: 'GET', url: '/api/v1/chat/history?session=session-word', headers });
    const messages = (history.json() as { messages: Array<{ text: string; meta: unknown }> }).messages;
    const note = messages.find((message) => message.text.includes('Word 排版'));
    expect(note?.text).toContain('已套用');
    expect(note?.text).toContain('12 项变化');
    expect((note?.meta as { status?: string }).status).toBe('applied');
    expect((note?.meta as { profileId?: string }).profileId).toBe(profileId);

    // 取消同样记录，助手能区分「用户拒绝」与「过期」。
    const queued2 = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions',
      headers,
      payload: { kind: 'typeset-profile', profileId, requestedBy: 'pi', sessionId: 'session-word-2' }
    });
    const action2 = queued2.json() as { id: string };
    await server.inject({ method: 'DELETE', url: `/api/v1/word-addin/actions/${action2.id}`, headers });
    const history2 = await server.inject({ method: 'GET', url: '/api/v1/chat/history?session=session-word-2', headers });
    const cancelled = (history2.json() as { messages: Array<{ text: string }> }).messages.find((message) => message.text.includes('Word 排版'));
    expect(cancelled?.text).toContain('已取消');
  });

  it('queues a typeset-profile action and hands the add-in everything it needs', async () => {
    const profileId = await createProfile('队列规格');
    const queued = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions',
      headers,
      payload: { kind: 'typeset-profile', profileId, requestedBy: 'test-agent' }
    });
    expect(queued.statusCode).toBe(200);
    const action = queued.json() as { id: string; title: string; requestedBy?: string };
    expect(action.title).toContain('队列规格');
    expect(action.requestedBy).toBe('test-agent');

    const list = await server.inject({ method: 'GET', url: '/api/v1/word-addin/actions', headers });
    expect((list.json() as { actions: unknown[] }).actions).toHaveLength(1);

    const check = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions/check',
      headers,
      payload: {
        documentName: '论文.docx',
        currentFormat: {
          page: { topMarginTw: 1440, leftMarginTw: 1800 },
          body: { sizeHalfPt: 21, lineRule: 0, indentChars: 0, eastAsia: 'Noto Sans CJK SC' },
          headings: [{ level: 1, sizeHalfPt: 44 }],
          headerOdd: ''
        }
      }
    });
    expect(check.statusCode).toBe(200);
    const result = check.json() as WordAddinQueuedActionCheck;
    expect(result.hasAction).toBe(true);
    expect(result.actionId).toBe(action.id);
    expect(result.filePath).toMatch(/\.docx$/);
    expect(result.mode).toBe('copy-sections');
    expect(result.apply?.heading1).toBe(true);
    expect(result.apply?.body).toBe(true);
    expect(result.apply?.cover).toBe(false);
    expect(result.summary).toContain('项变化');
    expect(result.diff?.some((row) => row.label === '正文字号' && row.changed)).toBe(true);

    const reported = await server.inject({
      method: 'POST',
      url: `/api/v1/word-addin/actions/${action.id}/result`,
      headers,
      payload: { status: 'applied' }
    });
    expect(reported.statusCode).toBe(200);

    const after = await server.inject({ method: 'POST', url: '/api/v1/word-addin/actions/check', headers, payload: {} });
    expect((after.json() as WordAddinQueuedActionCheck).hasAction).toBe(false);
    const listAfter = await server.inject({ method: 'GET', url: '/api/v1/word-addin/actions', headers });
    expect((listAfter.json() as { actions: unknown[] }).actions).toHaveLength(0);
  });

  it('supports cancel and validates inputs', async () => {
    const profileId = await createProfile('取消规格');
    const queued = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions',
      headers,
      payload: { kind: 'typeset-profile', profileId }
    });
    const action = queued.json() as { id: string };
    const cancelled = await server.inject({
      method: 'DELETE',
      url: `/api/v1/word-addin/actions/${action.id}`,
      headers
    });
    expect(cancelled.statusCode).toBe(200);

    const badKind = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions',
      headers,
      payload: { kind: 'nope', profileId }
    });
    expect(badKind.statusCode).toBe(400);

    const missingProfile = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions',
      headers,
      payload: { kind: 'typeset-profile', profileId: 'nope' }
    });
    expect(missingProfile.statusCode).toBe(404);

    const badStatus = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions/nope/result',
      headers,
      payload: { status: 'nope' }
    });
    expect(badStatus.statusCode).toBe(400);
  });

  it('drops an action that can no longer be materialized and reports it as failed', async () => {
    const profileId = await createProfile('将删除规格');
    const queued = await server.inject({
      method: 'POST',
      url: '/api/v1/word-addin/actions',
      headers,
      payload: { kind: 'typeset-profile', profileId }
    });
    expect(queued.statusCode).toBe(200);
    const deleted = await server.inject({
      method: 'DELETE',
      url: `/api/v1/typeset/profiles/${profileId}`,
      headers
    });
    expect(deleted.statusCode).toBe(200);
    const check = await server.inject({ method: 'POST', url: '/api/v1/word-addin/actions/check', headers, payload: {} });
    expect(check.statusCode).toBe(200);
    const result = check.json() as WordAddinQueuedActionCheck;
    expect(result.hasAction).toBe(false);
    expect(result.warnings?.length ?? 0).toBeGreaterThan(0);
  });
});
