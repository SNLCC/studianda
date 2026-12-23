import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { StructureReportDetail, StructureTaskStatus } from '@studianda/shared';
import type { Store } from '../src/store.js';
import { Store as RealStore } from '../src/store.js';
import { createStructureService, type StructureService } from '../src/structure-model/service.js';
import { sampleFingerprint } from '../src/structure-model/modeling.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const reportDefaults = {
  documentId: '',
  title: '论文',
  authors: '张三',
  year: '2024',
  venue: '',
  boundary: 'single',
  status: 'ok',
  lowDecomposability: false,
  articleScore: 7,
  slotCount: 3,
  revision: 'rev-a',
  parserVersion: 'blocks/2',
  origin: 'agent',
  agentName: 'pi',
  generatedOn: '2026-12-13',
  tags: [],
  content: '# 论文\n\n## 落格段\n| 位置 | 动作 |\n| 2 方法 | 说明 |\n',
  path: '',
  fileStamp: 'x'
} as const;

const report = (overrides: Partial<StructureReportDetail> & { slug: string }): StructureReportDetail =>
  ({ ...reportDefaults, ...overrides }) as unknown as StructureReportDetail;

function fakeStore(reports: StructureReportDetail[] = [], overrides: Partial<Record<string, unknown>> = {}): Store {
  const saved: any[] = [];
  const failures: any[] = [];
  const base: any = {
    listStructureReports: () => reports,
    getStructureReport: (slug: string) => reports.find((item) => item.slug === slug) ?? null,
    listStructureMap: () => [],
    listStructureModels: () => [],
    getStructureModel: () => null,
    listStructurePairs: () => [],
    listStructureTagClusters: () => [],
    listStructureTypes: () => [],
    saveStructureModel: (input: any) => {
      saved.push(input);
      return { id: '理论建构型-type-v1', version: 1 };
    },
    recordStructureFailure: (input: any) => {
      failures.push(input);
      return 'pending-1';
    },
    ...overrides
  };
  return Object.assign(base, { __saved: saved, __failures: failures }) as Store;
}

async function waitDone(service: StructureService, taskId: string): Promise<StructureTaskStatus> {
  for (let index = 0; index < 400; index += 1) {
    const status = service.status(taskId);
    if (status && status.status !== 'running') return status;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('任务超时');
}

describe('modeling service', () => {
  it('generates a type model from ok samples and reports the version', async () => {
    const store = fakeStore([report({ slug: 'r1', newType: '理论建构型' }), report({ slug: 'r2', newType: '理论建构型' })]);
    const service = createStructureService({ store, infer: async () => '# 理论建构型写作模型\n\n'.padEnd(200, '规') });
    const { taskId } = service.startModel({ kind: 'type', target: '理论建构型' });
    const status = await waitDone(service, taskId);

    expect(status.status).toBe('done');
    expect(status.result).toMatchObject({ version: 1 });
    const saved = (store as any).__saved[0];
    expect(saved).toMatchObject({ typeName: '理论建构型', kind: 'type', sampleSize: 2 });
    expect(saved.fingerprint).toMatch(/^fp/);
    expect(saved.sampleSlugs).toEqual(['r1', 'r2']);
  });

  it('refuses to model from fewer than two samples', async () => {
    const store = fakeStore([report({ slug: 'r1', newType: '理论建构型' })]);
    const service = createStructureService({ store, infer: async () => 'x'.repeat(200) });
    const { taskId } = service.startModel({ kind: 'type', target: '理论建构型' });
    const status = await waitDone(service, taskId);
    expect(status.status).toBe('failed');
    expect(status.error).toContain('样本不足');
    expect((store as any).__failures).toHaveLength(1);
  });

  it('does not bump the version when the samples are unchanged', async () => {
    const samples = [report({ slug: 'r1', newType: '理论建构型' }), report({ slug: 'r2', newType: '理论建构型' })];
    const fingerprint = sampleFingerprint(
      samples.map((item) => ({
        slug: item.slug,
        title: item.title,
        authors: item.authors,
        year: item.year,
        articleScore: item.articleScore,
        tags: item.tags,
        text: item.content
      }))
    );
    const store = fakeStore(samples, {
      listStructureModels: () => [{ id: 'm1', typeName: '理论建构型', kind: 'type', version: 1, sampleSize: 2, generatedOn: '', path: '' }],
      getStructureModel: () => ({ id: 'm1', content: `---\nfingerprint: ${fingerprint}\n---\n\n# old`, path: '' })
    });
    const service = createStructureService({ store, infer: async () => 'x'.repeat(200) });
    const { taskId } = service.startModel({ kind: 'type', target: '理论建构型' });
    const status = await waitDone(service, taskId);
    expect(status.status).toBe('done');
    expect(status.result).toMatchObject({ unchanged: true, version: 1 });
    expect((store as any).__saved).toHaveLength(0);
  });

  it('selects tactic samples by tag', async () => {
    const store = fakeStore([
      report({ slug: 'r1', tags: ['扎根理论'] }),
      report({ slug: 'r2', tags: ['扎根理论'] })
    ]);
    const service = createStructureService({ store, infer: async () => 'x'.repeat(200) });
    const { taskId } = service.startModel({ kind: 'tactic', target: '扎根理论' });
    const status = await waitDone(service, taskId);
    expect(status.status).toBe('done');
    expect((store as any).__saved[0]).toMatchObject({ kind: 'tactic', typeName: '扎根理论', sampleSize: 2 });
  });

  it('returns tag-merge proposals without writing anything', async () => {
    const pairs = [
      { pairKey: '编码 vs 扎根理论', a: '编码', b: '扎根理论', evidence: '共现 3 篇', suggestedOn: '', decision: '', decidedOn: '', round: 0 }
    ];
    const store = fakeStore([], { listStructurePairs: () => pairs });
    const service = createStructureService({
      store,
      infer: async () => JSON.stringify({ suggestions: [{ a: '编码', b: '扎根理论', same: false, confidence: 'high', reason: '一个是方法一个是分析步骤' }] })
    });
    const { taskId } = service.startProposal({ kind: 'tag-merge' });
    const status = await waitDone(service, taskId);
    expect(status.status).toBe('done');
    expect((status.result as { suggestions: unknown[] }).suggestions).toHaveLength(1);
    expect((store as any).__saved).toHaveLength(0);
  });

  it('proposes for one tag pair only', async () => {
    const pairs = [
      { pairKey: '编码 vs 扎根理论', a: '编码', b: '扎根理论', evidence: '共现 3 篇', suggestedOn: '', decision: '', decidedOn: '', round: 0 },
      { pairKey: '甲 vs 乙', a: '甲', b: '乙', evidence: '共现 2 篇', suggestedOn: '', decision: '', decidedOn: '', round: 0 }
    ];
    const store = fakeStore([], { listStructurePairs: () => pairs });
    let prompt = '';
    const service = createStructureService({
      store,
      infer: async (_system, user) => {
        prompt = user;
        return JSON.stringify({
          suggestions: [{ a: '编码', b: '扎根理论', same: false, confidence: 'high', reason: '一个是方法一个是分析步骤' }]
        });
      }
    });
    const { taskId } = service.startProposal({ kind: 'tag-pair', pairKey: '编码 vs 扎根理论' });
    const status = await waitDone(service, taskId);
    expect(status.status).toBe('done');
    expect((status.result as { pairKey: string }).pairKey).toBe('编码 vs 扎根理论');
    expect(prompt).toContain('编码');
    expect(prompt).not.toContain('甲 vs 乙');
    expect((store as any).__saved).toHaveLength(0);
  });

  it('partitions a tag cluster into families without writing anything', async () => {
    const store = fakeStore([], {
      listStructureTagClusters: () => [{ id: 'a|b|c', tags: ['a', 'b', 'c'], papers: 3 }]
    });
    const service = createStructureService({
      store,
      infer: async () =>
        JSON.stringify({
          families: [{ name: '甲族', tags: ['a', 'b'], reason: '同属方法层' }],
          unassigned: ['c'],
          confidence: 'medium'
        })
    });
    const { taskId } = service.startProposal({ kind: 'partition' });
    const status = await waitDone(service, taskId);
    expect(status.status).toBe('done');
    expect((status.result as { families: unknown[] }).families).toHaveLength(1);
    expect((store as any).__saved).toHaveLength(0);
  });
});

describe('structure model storage', () => {
  const root = mkdtempSync(join(tmpdir(), 'studianda-structure-model-'));
  const store = new RealStore(root);

  afterAll(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('increments versions and never overwrites history', () => {
    const first = store.saveStructureModel({
      typeName: '理论建构型',
      kind: 'type',
      body: '# 模型\n\n' + '位'.repeat(120),
      sampleSize: 2,
      sampleSlugs: ['r1', 'r2'],
      generatedOn: '2026-12-13',
      fingerprint: 'fp1'
    });
    const second = store.saveStructureModel({
      typeName: '理论建构型',
      kind: 'type',
      body: '# 模型 v2\n\n' + '置'.repeat(120),
      sampleSize: 3,
      sampleSlugs: ['r1', 'r2', 'r3'],
      generatedOn: '2026-12-14',
      fingerprint: 'fp2'
    });

    expect(first.version).toBe(1);
    expect(second.version).toBe(2);
    const listed = store.listStructureModels('理论建构型');
    expect(listed).toHaveLength(2);
    // fingerprint 以模型文件为准，列表也要读回来（页面用它判断样本是否变化）。
    expect(listed.find((item) => item.id === first.id)?.fingerprint).toBe('fp1');
    expect(listed.find((item) => item.id === first.id)?.sampleSlugs).toEqual(['r1', 'r2']);
    expect(store.getStructureModel(first.id)?.content).toContain('fingerprint: fp1');
    expect(store.getStructureModel(second.id)?.content).toContain('AI 生成内容');
  });

  it('rejects a model body that is too short', () => {
    expect(() =>
      store.saveStructureModel({
        typeName: '理论建构型',
        kind: 'type',
        body: '太短',
        sampleSize: 2,
        sampleSlugs: [],
        generatedOn: '2026-12-13'
      })
    ).toThrow();
  });
});
