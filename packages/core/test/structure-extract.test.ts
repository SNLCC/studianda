import { describe, expect, it } from 'vitest';
import type { DocumentBlocks } from '@studianda/shared';
import type { Store } from '../src/store.js';
import { createStructureService } from '../src/structure-model/service.js';

/**
 * 拆解编排：预算分块、merge、校验、写闸、失败待办。
 * 模型与存储都是桩，测的是「编排正确性」，不是模型质量。
 */

const blocks = {
  documentId: 'd1',
  revision: 'rev-a',
  parserVersion: 'blocks/2',
  sections: [
    { index: 0, id: 's0', title: '1 引言', level: 1, kind: 'body', origin: 'heading', pageStart: 1, pageEnd: 1, blockStart: 0, blockEnd: 0 },
    { index: 1, id: 's1', title: '2 方法', level: 1, kind: 'body', origin: 'heading', pageStart: 2, pageEnd: 2, blockStart: 1, blockEnd: 1 }
  ],
  blocks: [
    {
      id: 'b1', page: 1, kind: 'paragraph', section: 0, sectionId: 's0',
      text: '本文讨论结构建模为什么值得做，以及它怎样影响写作质量。',
      bbox: [0, 0, 1, 1], lines: 1, lineStart: 1, lineEnd: 1, charStart: 0, charEnd: 30, hash: 'h1', precision: 'rect'
    },
    {
      id: 'b2', page: 2, kind: 'paragraph', section: 1, sectionId: 's1',
      text: '我们采用扎根理论的三级编码，对二十篇论文逐段标注论证动作。',
      bbox: [0, 0, 1, 1], lines: 1, lineStart: 2, lineEnd: 2, charStart: 31, charEnd: 60, hash: 'h2', precision: 'rect'
    }
  ],
  stats: { pages: 2, blocks: 2, lines: 2, sections: 2, pagesWithoutText: 0 }
} as unknown as DocumentBlocks;

function makeStore(
  overrides: {
    conflict?: boolean;
    existing?: Array<{ slug: string; documentId: string; title: string; status: string }>;
  } = {}
) {
  const saved: Array<Record<string, unknown>> = [];
  const failures: Array<Record<string, unknown>> = [];
  const store = {
    getDocument: () => ({ id: 'd1', name: '论结构建模', author: '张三', year: '2024', publication: '社会', pages: 2 }),
    getDocumentBlocks: async () => blocks,
    listStructureModels: () => [],
    listStructureReports: () => overrides.existing ?? [],
    saveStructureReport: (input: Record<string, unknown>) => {
      if (overrides.conflict) return { stage: 'conflict', reason: 'document_exists' };
      saved.push(input);
      return { stage: 'committed' };
    },
    recordStructureFailure: (input: Record<string, unknown>) => {
      failures.push(input);
      return 'pending-1';
    }
  } as unknown as Store;
  return { store, saved, failures };
}

const slotFor = (blockId: string, hash: string, evidence: string, label: string) => ({
  cite: { blockId, hash },
  label,
  action: '界定',
  object: '研究问题',
  purpose: '为后文建立前提',
  evidence
});

const fullPayload = () =>
  JSON.stringify({
    meta: { title: '论结构建模', authors: '张三', year: '2024', boundary: 'single', lowDecomposability: false, tags: [{ name: '结构建模' }] },
    understanding: '这篇论文论证结构建模值得做，并给出可复现的标注方法。',
    slots: [slotFor('b1', 'h1', '本文讨论结构建模为什么值得做，以及它怎样影响写作质量。', '1 引言')],
    emergent: { coreThesis: '结构建模能提升写作质量' },
    scores: [{ level: 'article', score: 7, rationale: '问题明确，方法可复现' }]
  });

describe('structure service', () => {
  it('runs the chain and marks an agent-initiated record as needs_review', async () => {
    const { store, saved } = makeStore();
    const service = createStructureService({ store, infer: async () => fullPayload() });
    const status = await service.run('d1', { initiatedBy: 'agent', agentName: 'pi' });

    expect(status.status).toBe('done');
    expect(status.slug).toContain('论结构建模');
    expect(saved).toHaveLength(1);
    expect(saved[0]!.status).toBe('needs_review');
    expect(saved[0]!.origin).toBe('agent');
    expect(saved[0]!.agentName).toBe('pi');
    expect(String(saved[0]!.markdown)).toContain('status: needs_review');
    expect(String(saved[0]!.markdown)).toContain('AI 生成内容');
    expect(String(saved[0]!.markdown)).toContain('原文引文');
  });

  it('marks a page-initiated record as ok', async () => {
    const { store, saved } = makeStore();
    const service = createStructureService({ store, infer: async () => fullPayload() });
    await service.run('d1', { initiatedBy: 'page', agentName: '' });
    expect(saved[0]!.status).toBe('ok');
    expect(saved[0]!.origin).toBe('user');
  });

  it('fails cleanly when the store reports a conflict (same document already has a record)', async () => {
    const { store, saved, failures } = makeStore({ conflict: true });
    const service = createStructureService({ store, infer: async () => fullPayload() });
    const status = await service.run('d1', { initiatedBy: 'page', agentName: '' });
    expect(status.status).toBe('failed');
    expect(status.error).toContain('已经有生效的结构记录');
    expect(saved).toHaveLength(0);
    expect(failures).toHaveLength(1);
  });

  it('refuses to start when the document already has a structure record', async () => {
    const { store, saved, failures } = makeStore({
      existing: [{ slug: '旧记录', documentId: 'd1', title: '旧记录', status: 'ok' }]
    });
    let calls = 0;
    const service = createStructureService({
      store,
      infer: async () => {
        calls += 1;
        return fullPayload();
      }
    });
    const status = await service.run('d1', { initiatedBy: 'page', agentName: '' });

    expect(status.status).toBe('failed');
    expect(status.error).toContain('已有结构记录');
    expect(calls).toBe(0);
    expect(saved).toHaveLength(0);
    expect(failures).toHaveLength(1);
  });

  it('replaces the recorded slug only when replaceSlug is given', async () => {
    const { store, saved } = makeStore({
      existing: [{ slug: '旧记录', documentId: 'd1', title: '旧记录', status: 'ok' }]
    });
    const service = createStructureService({ store, infer: async () => fullPayload() });
    const status = await service.run('d1', {
      initiatedBy: 'page',
      agentName: '',
      replaceSlug: '旧记录'
    });

    expect(status.status).toBe('done');
    expect(saved).toHaveLength(1);
    expect(saved[0]!.replaceSlug).toBe('旧记录');
  });

  it('does not block by title alone, but allows an explicit replace of an imported record', async () => {
    const imported = {
      slug: '论结构建模-导入',
      documentId: '',
      title: '论结构建模.pdf',
      status: 'ok'
    };
    const { store, saved, failures } = makeStore({ existing: [imported] });
    const service = createStructureService({ store, infer: async () => fullPayload() });

    // 同名导入记录不能证明是同一篇：没有 replaceSlug 时不拦截，允许拆新文献。
    const allowed = await service.run('d1', { initiatedBy: 'page', agentName: '' });
    expect(allowed.status).toBe('done');
    expect(failures).toHaveLength(0);

    const replaced = await service.run('d1', {
      initiatedBy: 'page',
      agentName: '',
      replaceSlug: imported.slug
    });
    expect(replaced.status).toBe('done');
    expect(saved).toHaveLength(2);
    expect(saved[1]!.replaceSlug).toBe(imported.slug);
  });

  it('records a pending item when validation fails, and keeps the rule ids', async () => {
    const { store, failures } = makeStore();
    const bad = JSON.parse(fullPayload());
    bad.slots[0].evidence = '改写过的引文，不在原文里。';
    const service = createStructureService({ store, infer: async () => JSON.stringify(bad) });
    const status = await service.run('d1', { initiatedBy: 'agent', agentName: 'pi' });

    expect(status.status).toBe('failed');
    expect(status.errors?.join(' ')).toContain('R12_EVIDENCE_SUBSTR');
    expect(failures).toHaveLength(1);
    expect(String(failures[0]!.error)).toContain('落格校验未通过');
  });

  it('chunks by section when the text exceeds the budget, then reduces', async () => {
    const { store, saved } = makeStore();
    const calls: string[] = [];
    const infer = async (_system: string, user: string): Promise<string> => {
      const isReduce = user.includes('分段拆解的摘要');
      calls.push(isReduce ? 'reduce' : 'map');
      if (isReduce) {
        return JSON.stringify({
          meta: { title: '论结构建模', authors: '张三', year: '2024', boundary: 'single', lowDecomposability: false },
          understanding: '全篇论证结构建模值得做，先立问题再给方法。',
          emergent: { coreThesis: '结构建模能提升写作质量' },
          scores: [{ level: 'article', score: 8, rationale: '结构完整，方法可复现' }]
        });
      }
      const payload = JSON.parse(fullPayload());
      payload.slots = user.includes('扎根理论')
        ? [slotFor('b2', 'h2', '我们采用扎根理论的三级编码，对二十篇论文逐段标注论证动作。', '2 方法')]
        : [slotFor('b1', 'h1', '本文讨论结构建模为什么值得做，以及它怎样影响写作质量。', '1 引言')];
      payload.scores = [];
      payload.understanding = '';
      payload.emergent = { coreThesis: '' };
      return JSON.stringify(payload);
    };

    const service = createStructureService({ store, infer, maxInputChars: 60 });
    const status = await service.run('d1', { initiatedBy: 'page', agentName: '' });

    expect(status.status).toBe('done');
    expect(calls.filter((kind) => kind === 'map').length).toBe(2);
    expect(calls).toContain('reduce');
    expect(saved).toHaveLength(1);
    // 两段的落格都并进来（人读位置是章节标题，不是块 id），篇级评分来自 reduce。
    expect(String(saved[0]!.markdown)).toContain('1 引言');
    expect(String(saved[0]!.markdown)).toContain('2 方法');
    expect(saved[0]!.articleScore).toBe(8);
    expect(saved[0]!.slotCount).toBe(2);
  });

  it('stops instead of retrying when the provider rejects the content', async () => {
    const { store, failures } = makeStore();
    let calls = 0;
    const service = createStructureService({
      store,
      infer: async () => {
        calls += 1;
        throw new Error('Your request was rejected as a result of our safety system');
      }
    });
    const status = await service.run('d1', { initiatedBy: 'agent', agentName: 'pi' });
    expect(status.status).toBe('failed');
    expect(status.error).toContain('拒绝了这段内容');
    expect(calls).toBe(1);
    expect(failures).toHaveLength(1);
  });

  it('fails when the document has no text blocks (scanned, not OCR-ed)', async () => {
    const { store } = makeStore();
    (store as unknown as { getDocumentBlocks: () => Promise<DocumentBlocks> }).getDocumentBlocks = async () =>
      ({ ...blocks, blocks: [], sections: [] } as unknown as DocumentBlocks);
    const service = createStructureService({ store, infer: async () => fullPayload() });
    const status = await service.run('d1', { initiatedBy: 'page', agentName: '' });
    expect(status.status).toBe('failed');
    expect(status.error).toContain('没有可识别的正文');
  });

  it('refuses books and documents over 50 pages', async () => {
    const { store } = makeStore();
    (store as unknown as { getDocument: () => unknown }).getDocument = () => ({
      id: 'd1',
      name: '一本著作',
      author: '作者',
      year: '2024',
      publication: '出版社',
      pages: 300,
      docCategory: 'book'
    });
    let calls = 0;
    const service = createStructureService({
      store,
      infer: async () => {
        calls += 1;
        return fullPayload();
      }
    });
    const status = await service.run('d1', { initiatedBy: 'page', agentName: '' });
    expect(status.status).toBe('failed');
    expect(status.error).toContain('只拆论文');
    expect(calls).toBe(0);
  });
});
