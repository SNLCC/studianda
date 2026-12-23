import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

/** HTTP：灵感收件箱（创建 / 状态流转 / 关联项目 / 按项目过滤）。 */
const root = mkdtempSync(path.join(tmpdir(), 'studianda-idea-routes-'));
const token = 'idea-routes-token';
const headers = { [TOKEN_HEADER]: token };
let store: Store;
let server: ReturnType<typeof buildServer>;

beforeAll(() => {
  const dataDir = path.join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  store = new Store(dataDir);
  server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
});

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe('HTTP：灵感记录', () => {
  it('POST /notes kind=idea：默认进收件箱；GET /notes/ideas 返回四态计数', async () => {
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers,
      payload: { documentId: '', page: 0, content: '灵感一', kind: 'idea' }
    });
    expect(created.statusCode).toBe(200);
    const idea = created.json() as { id: string; kind: string; ideaStatus: string };
    expect(idea.kind).toBe('idea');
    expect(idea.ideaStatus).toBe('inbox');

    const inbox = await server.inject({ method: 'GET', url: '/api/v1/notes/ideas?status=inbox', headers });
    expect(inbox.statusCode).toBe(200);
    const body = inbox.json() as {
      items: Array<{ id: string; kind: string }>;
      counts: { inbox: number; developing: number; adopted: number; shelved: number };
    };
    expect(body.items.map((item) => item.id)).toContain(idea.id);
    expect(body.counts.inbox).toBeGreaterThanOrEqual(1);
    expect(body.counts).toHaveProperty('developing');
    expect(body.counts).toHaveProperty('adopted');
    expect(body.counts).toHaveProperty('shelved');

    const standalone = await server.inject({ method: 'GET', url: '/api/v1/notes/standalone', headers });
    expect(standalone.statusCode).toBe(200);
    expect((standalone.json() as Array<{ id: string }>).some((note) => note.id === idea.id)).toBe(false);
  });

  it('POST /notes 校验 kind / ideaStatus', async () => {
    const badKind = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers,
      payload: { documentId: '', page: 0, content: 'x', kind: 'idea2' }
    });
    expect(badKind.statusCode).toBe(400);

    const statusWithoutKind = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers,
      payload: { documentId: '', page: 0, content: 'x', ideaStatus: 'developing' }
    });
    expect(statusWithoutKind.statusCode).toBe(400);
    expect((statusWithoutKind.json() as { message: string }).message).toContain('ideaStatus');

    const legacyStatus = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers,
      payload: { documentId: '', page: 0, content: 'x', kind: 'idea', ideaStatus: 'sorted' }
    });
    expect(legacyStatus.statusCode).toBe(400);
  });

  it('GET /notes/ideas 校验 status / limit，并按 projectId 过滤', async () => {
    const badStatus = await server.inject({ method: 'GET', url: '/api/v1/notes/ideas?status=later', headers });
    expect(badStatus.statusCode).toBe(400);
    const badLimit = await server.inject({ method: 'GET', url: '/api/v1/notes/ideas?limit=0', headers });
    expect(badLimit.statusCode).toBe(400);

    const project = store.createProject({ name: '按项目过滤的论文' });
    const idea = store.createNote({ documentId: '', page: 0, content: '项目素材', kind: 'idea' });
    store.updateNote(idea.id, { projectId: project.id });
    const byProject = await server.inject({
      method: 'GET',
      url: `/api/v1/notes/ideas?projectId=${encodeURIComponent(project.id)}`,
      headers
    });
    expect(byProject.statusCode).toBe(200);
    expect((byProject.json() as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual([
      idea.id
    ]);

    // 独立笔记同样可以关联项目，并可按 projectId 过滤；灵感不会混进独立笔记列表。
    const standaloneCreated = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers,
      payload: { documentId: '', page: 0, content: '独立笔记素材' }
    });
    const standaloneId = (standaloneCreated.json() as { id: string }).id;
    const standaloneLinked = await server.inject({
      method: 'PATCH',
      url: `/api/v1/notes/${standaloneId}`,
      headers,
      payload: { projectId: project.id }
    });
    expect(standaloneLinked.statusCode).toBe(200);
    expect((standaloneLinked.json() as { projectId: string }).projectId).toBe(project.id);
    const linkedNotes = await server.inject({
      method: 'GET',
      url: `/api/v1/notes/standalone?projectId=${encodeURIComponent(project.id)}`,
      headers
    });
    expect(linkedNotes.statusCode).toBe(200);
    expect((linkedNotes.json() as Array<{ id: string }>).map((item) => item.id)).toEqual([standaloneId]);
  });

  it('PATCH /notes/:id：打磨 / 关联项目 → 已立项 / 取消关联 / 普通笔记拒绝', async () => {
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers,
      payload: { documentId: '', page: 0, content: '可打磨', kind: 'idea' }
    });
    const ideaId = (created.json() as { id: string }).id;

    const developing = await server.inject({
      method: 'PATCH',
      url: `/api/v1/notes/${ideaId}`,
      headers,
      payload: { ideaStatus: 'developing' }
    });
    expect(developing.statusCode).toBe(200);
    expect((developing.json() as { ideaStatus: string }).ideaStatus).toBe('developing');

    const project = store.createProject({ name: '关联目标论文' });
    const linked = await server.inject({
      method: 'PATCH',
      url: `/api/v1/notes/${ideaId}`,
      headers,
      payload: { projectId: project.id }
    });
    expect(linked.statusCode).toBe(200);
    const linkedBody = linked.json() as { ideaStatus: string; projectId: string };
    expect(linkedBody.projectId).toBe(project.id);
    expect(linkedBody.ideaStatus).toBe('adopted');

    const unlinked = await server.inject({
      method: 'PATCH',
      url: `/api/v1/notes/${ideaId}`,
      headers,
      payload: { projectId: null }
    });
    expect(unlinked.statusCode).toBe(200);
    expect((unlinked.json() as { ideaStatus: string }).ideaStatus).toBe('developing');

    const missingProject = await server.inject({
      method: 'PATCH',
      url: `/api/v1/notes/${ideaId}`,
      headers,
      payload: { projectId: 'missing-project' }
    });
    expect(missingProject.statusCode).toBe(400);
    expect((missingProject.json() as { message: string }).message).toContain('项目不存在');

    const plain = await server.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers,
      payload: { documentId: '', page: 0, content: '普通笔记' }
    });
    const plainId = (plain.json() as { id: string }).id;
    const rejected = await server.inject({
      method: 'PATCH',
      url: `/api/v1/notes/${plainId}`,
      headers,
      payload: { ideaStatus: 'developing' }
    });
    expect(rejected.statusCode).toBe(400);
    expect((rejected.json() as { message: string }).message).toContain('只有灵感');
  });
});
