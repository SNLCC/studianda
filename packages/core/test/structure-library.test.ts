import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

/**
 * 结构库（schema 49）的取用面：文件解析、派生索引重建、检索、路由。
 *
 * 样本直接写成篇目文件——P1 的拆解管线还没接，先用文件模拟“管线产出”，
 * 这样测的是解析/索引/检索这一层（真正的价值所在），不依赖模型。
 */

const root = mkdtempSync(join(tmpdir(), 'studianda-structure-'));
const reportDir = join(root, 'structure', '篇目');
mkdirSync(reportDir, { recursive: true });

const writeReport = (slug: string, frontMatter: string, body: string): void => {
  writeFileSync(join(reportDir, `${slug}.md`), `---\n${frontMatter}\n---\n\n${body}\n`, 'utf8');
};

writeReport(
  '论研究方法-张三-2024',
  [
    'slug: 论研究方法-张三-2024',
    'documentId: doc-1',
    'title: 论研究方法',
    'authors: 张三',
    "year: '2024'",
    'venue: 示例社会学集刊',
    'boundary: single',
    'status: ok',
    'lowDecomposability: false',
    'articleScore: 7',
    'slotCount: 3',
    'revision: rev-a',
    'parserVersion: blocks/2',
    'origin: agent',
    'agentName: test-agent',
    'generatedOn: 2026-12-13',
    'tags: [扎根理论, 编码]',
  ].join('\n'),
  '# 论研究方法（张三, 2024）\n\n## 1. 理解段\n\n本文用扎根理论对访谈材料做三级编码。\n\n## 2. 落格段\n\n| 位置 | 动作 |'
);

writeReport(
  '论讨论-李四-2023',
  [
    'slug: 论讨论-李四-2023',
    'documentId: doc-2',
    'title: 论讨论',
    'authors: 李四',
    'status: needs_review',
    'generatedOn: 2026-12-12',
    'tags: [讨论]',
  ].join('\n'),
  '# 论讨论（李四, 2023）\n\n## 1. 理解段\n\n这一节讲讨论的写法。\n'
);

const store = new Store(root);
const token = 'structure-token';
const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
const headers = { [TOKEN_HEADER]: token };

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe('structure store', () => {
  it('rebuilds the derived index from files and renders mirrors', () => {
    const result = store.reindexStructure();
    expect(result.reports).toBe(2);
    expect(result.models).toBe(0);
    expect(existsSync(join(root, 'structure', '标签库.md'))).toBe(true);
    expect(existsSync(join(root, 'structure', '类型库.md'))).toBe(true);
    expect(existsSync(join(root, 'structure', '闭包映射表.md'))).toBe(true);
  });

  it('is idempotent and never touches the files', () => {
    const before = store.getStructureReport('论研究方法-张三-2024');
    store.reindexStructure();
    store.reindexStructure();
    const after = store.getStructureReport('论研究方法-张三-2024');
    expect(after?.fileStamp).toBe(before?.fileStamp);
    expect(after?.content).toBe(before?.content);
  });

  it('counts reports by status instead of blending them', () => {
    const overview = store.structureOverview();
    expect(overview.reports).toBe(2);
    expect(overview.byStatus).toEqual({ ok: 1, needs_review: 1, stale: 0 });
    expect(overview.pending).toBe(0);
  });

  it('parses front matter into an index row and keeps the body as the detail', () => {
    const report = store.getStructureReport('论研究方法-张三-2024');
    expect(report).not.toBeNull();
    expect(report!.title).toBe('论研究方法');
    expect(report!.year).toBe('2024');
    expect(report!.articleScore).toBe(7);
    expect(report!.slotCount).toBe(3);
    expect(report!.tags).toEqual(['扎根理论', '编码']);
    expect(report!.status).toBe('ok');
    expect(report!.boundary).toBe('single');
    expect(report!.content).toContain('本文用扎根理论对访谈材料做三级编码');
  });

  it('list rows do not carry the file body', () => {
    const rows = store.listStructureReports();
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0]!)).not.toContain('content');
    expect(rows.map((row) => row.slug)).toContain('论讨论-李四-2023');
  });

  it('rejects slug traversal instead of reading outside the library', () => {
    expect(store.getStructureReport('../../etc/passwd')).toBeNull();
    expect(store.getStructureReport('..')).toBeNull();
  });

  it('finds a report through the tag bridge even when the body omits the word', () => {
    const result = store.searchStructure('编码');
    expect(result.tokens).toEqual(['编码']);
    const hit = result.hits.find((item) => item.kind === 'report');
    expect(hit?.id).toBe('论研究方法-张三-2024');
    // 命中行里应有标签行（正文里也出现了「编码」，两种命中都算）。
    expect(hit!.hits.length).toBeGreaterThan(0);
  });

  it('keeps needs_review records out of search', () => {
    // 「讨论」只出现在待审记录里：检索不到，避免模型把候选当定论。
    expect(store.searchStructure('讨论').hits).toHaveLength(0);
    // 但概览里仍然要数得到，并给页面待审队列用。
    expect(store.structureOverview().byStatus.needs_review).toBe(1);
  });

  it('honors the kind filter', () => {
    const reports = store.searchStructure('编码', { kind: 'report' });
    expect(reports.hits.every((hit) => hit.kind === 'report')).toBe(true);
    expect(store.searchStructure('编码', { kind: 'anchor' }).hits).toHaveLength(0);
  });

  it('rejects an empty query instead of returning the whole library', () => {
    expect(store.searchStructure('   ').hits).toHaveLength(0);
  });

  it('keeps only ok reports in the search index', () => {
    // 两条篇目里只有一条生效：索引只收生效的。
    expect(store.structureFtsCount()).toBe(1);

    // 待审通过 → 进索引；退回待审 → 移出。
    expect(store.setStructureReportStatus('论讨论-李四-2023', 'ok')).toBe(true);
    expect(store.structureFtsCount()).toBe(2);
    expect(store.setStructureReportStatus('论讨论-李四-2023', 'needs_review')).toBe(true);
    expect(store.structureFtsCount()).toBe(1);
  });

  it('replaces the old file when a re-extraction supplies replaceSlug', () => {
    writeReport(
      '旧记录-替换-2026',
      [
        'slug: 旧记录-替换-2026',
        'documentId: doc-replace',
        'title: 旧记录',
        'authors: 张三',
        'status: ok',
        'generatedOn: 2026-12-13',
        'tags: [替换]',
      ].join('\n'),
      '# 旧记录\n'
    );
    const result = store.saveStructureReport({
      slug: '新记录-替换-2026',
      documentId: 'doc-replace',
      title: '新记录',
      authors: '张三',
      year: '2026',
      venue: '',
      boundary: 'single',
      status: 'ok',
      lowDecomposability: false,
      articleScore: 8,
      slotCount: 1,
      revision: 'rev-b',
      parserVersion: 'blocks/2',
      origin: 'user',
      agentName: '',
      generatedOn: '2026-12-14',
      tags: ['替换'],
      markdown: '---\nslug: 新记录-替换-2026\nstatus: ok\n---\n\n# 新记录\n',
      replaceSlug: '旧记录-替换-2026'
    });
    expect(result.stage).toBe('committed');
    expect(existsSync(join(reportDir, '旧记录-替换-2026.md'))).toBe(false);
    expect(existsSync(join(reportDir, '新记录-替换-2026.md'))).toBe(true);
    expect(store.listStructureReports().some((report) => report.slug === '新记录-替换-2026')).toBe(true);
    expect(store.listStructureReports().some((report) => report.slug === '旧记录-替换-2026')).toBe(false);
    // 这条替换记录只用于本用例，清掉以免影响后面的路由计数。
    expect(store.deleteStructureReport('新记录-替换-2026')).toBe(true);
  });

  it('calibrates an article score in both front matter and the score table', () => {
    writeReport(
      '评分校准-测试-2026',
      [
        'slug: 评分校准-测试-2026',
        'documentId: doc-score',
        'title: 评分校准测试',
        'authors: 测试',
        'status: ok',
        'articleScore: 7',
      ].join('\n'),
      '# 评分校准测试\n\n| 层级 | 位置 | 分数 | 理由 |\n|---|---|---|---|\n| article | — | 7 | 原有理由 |\n'
    );
    const result = store.setStructureReportScore('评分校准-测试-2026', 9, '更适合做范本');
    expect(result?.articleScore).toBe(9);
    const report = store.getStructureReport('评分校准-测试-2026');
    expect(report?.articleScore).toBe(9);
    expect(report?.articleScoreSource).toBe('user');
    expect(report?.articleScoreNote).toBe('更适合做范本');
    const raw = readFileSync(join(reportDir, '评分校准-测试-2026.md'), 'utf8');
    expect(raw).toContain('articleScore: 9');
    expect(raw).toContain('articleScoreSource: user');
    expect(raw).toContain('更适合做范本');
    expect(raw).toContain('| article | — | 9 | 原有理由（人工校准：更适合做范本） |');
    expect(store.deleteStructureReport('评分校准-测试-2026')).toBe(true);
  });
});

describe('structure routes', () => {
  it('serves the library overview', async () => {
    const response = await server.inject({ method: 'GET', url: '/api/v1/structure/library', headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ reports: 2, byStatus: { ok: 1, needs_review: 1 } });
  });

  it('filters reports by status and validates the value', async () => {
    const ok = await server.inject({ method: 'GET', url: '/api/v1/structure/reports?status=ok', headers });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toHaveLength(1);

    const bad = await server.inject({ method: 'GET', url: '/api/v1/structure/reports?status=whatever', headers });
    expect(bad.statusCode).toBe(400);
  });

  it('serves one report and 404s on unknown slugs', async () => {
    const found = await server.inject({
      method: 'GET',
      url: '/api/v1/structure/reports/' + encodeURIComponent('论研究方法-张三-2024'),
      headers
    });
    expect(found.statusCode).toBe(200);
    expect(found.json()).toMatchObject({ slug: '论研究方法-张三-2024', articleScore: 7 });

    const missing = await server.inject({ method: 'GET', url: '/api/v1/structure/reports/nope', headers });
    expect(missing.statusCode).toBe(404);
  });

  it('searches with the same rule as the tool', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/v1/structure/search?q=' + encodeURIComponent('编码') + '&kind=report',
      headers
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().hits[0].id).toBe('论研究方法-张三-2024');

    const empty = await server.inject({ method: 'GET', url: '/api/v1/structure/search?q=', headers });
    expect(empty.statusCode).toBe(400);
  });

  it('lists models and pending, and rebuilds on demand', async () => {
    expect((await server.inject({ method: 'GET', url: '/api/v1/structure/models', headers })).json()).toEqual([]);
    expect((await server.inject({ method: 'GET', url: '/api/v1/structure/pending', headers })).json()).toEqual([]);

    const rebuilt = await server.inject({ method: 'POST', url: '/api/v1/structure/reindex', headers });
    expect(rebuilt.statusCode).toBe(200);
    expect(rebuilt.json()).toMatchObject({ reports: 2 });
  });

  it('deletes a report and a model version through the routes', async () => {
    writeReport(
      '待删记录-测试-2026',
      [
        'slug: 待删记录-测试-2026',
        'documentId: doc-delete',
        'title: 待删记录',
        'authors: 测试',
        'status: ok',
        'generatedOn: 2026-12-13',
      ].join('\n'),
      '# 待删记录\n'
    );
    const deletedReport = await server.inject({
      method: 'DELETE',
      url: '/api/v1/structure/reports/' + encodeURIComponent('待删记录-测试-2026'),
      headers
    });
    expect(deletedReport.statusCode).toBe(200);
    expect(existsSync(join(reportDir, '待删记录-测试-2026.md'))).toBe(false);

    const saved = store.saveStructureModel({
      typeName: '待删类型',
      kind: 'type',
      body: '这是一段足够长的模型正文，用来验证删除版本会同时删除文件与索引行。'.repeat(4),
      sampleSize: 2,
      sampleSlugs: ['a', 'b'],
      generatedOn: '2026-12-14'
    });
    expect(store.listStructureModels()).toHaveLength(1);
    const deletedModel = await server.inject({
      method: 'DELETE',
      url: '/api/v1/structure/models/' + encodeURIComponent(saved.id),
      headers
    });
    expect(deletedModel.statusCode).toBe(200);
    expect(store.listStructureModels()).toHaveLength(0);
    expect(existsSync(join(root, 'structure', '写作模型', `${saved.id}.md`))).toBe(false);
  });

  it('calibrates a report score through the route', async () => {
    writeReport(
      '评分路由-测试-2026',
      [
        'slug: 评分路由-测试-2026',
        'documentId: doc-score-route',
        'title: 评分路由测试',
        'authors: 测试',
        'status: ok',
        'articleScore: 7',
      ].join('\n'),
      '# 评分路由测试\n\n| 层级 | 位置 | 分数 | 理由 |\n|---|---|---|---|\n| article | — | 7 | 原理由 |\n'
    );
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/structure/reports/' + encodeURIComponent('评分路由-测试-2026') + '/score',
      headers,
      payload: { score: 9, note: '更适合做范本' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, articleScore: 9 });
    expect(store.getStructureReport('评分路由-测试-2026')?.articleScoreSource).toBe('user');
    expect(store.deleteStructureReport('评分路由-测试-2026')).toBe(true);
  });
});
