import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContentBlock, DocumentBlocks } from '@studianda/shared';
import { Store } from '../src/store.js';
import { SecretStore } from '../src/secrets.js';
import { TranslationService } from '../src/translation-service.js';
import {
  OUTPUT_TOKENS,
  SOURCE_TOKENS_PER_BATCH,
  translationBudget
} from '../src/token-budget.js';

/**
 * 翻译管线续跑/部分完成/失败继续的端到端用例。
 *
 * 注入方式与现有 translation.test.ts 一致：全局 fetch 桩代替模型服务。
 * 预算已是内置常量（不再从模型记录读取），因此这里用「合成内容块」把文档做长：
 * 每块约 168 token（863 个 ASCII 字符），12 块合计约 2014 token，在默认 1800/批
 * 的容量下会被切成 2 批（10 + 2），从而能稳定制造「单批失败后继续」「连续两批
 * 失败终止」。
 */

const dirs: string[] = [];
const temporaryFiles: string[] = [];

function makeStore(): Store {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-translation-resume-'));
  dirs.push(dir);
  return new Store(dir);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const file of temporaryFiles.splice(0)) {
    try {
      rmSync(file, { force: true });
    } catch {
      // 忽略清理失败
    }
  }
  for (const dir of dirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 忽略清理失败
    }
  }
});

/** 给翻译用途绑定一个本地模型：预算用内置常量，模型记录上没有任何预算字段。 */
function bindTranslationModel(store: Store): void {
  store.updateSettings({
    'agent.providers': JSON.stringify([
      {
        id: 'local',
        name: '本地测试端点',
        base_url: 'http://127.0.0.1:11434/v1',
        api_type: 'openai',
        auth_type: 'api_key',
        headers: {},
        models: [{ id: 'small-model', name: 'small-model', capabilities: ['chat'] }]
      }
    ]),
    'agent.model.tasks': JSON.stringify({ translation: 'local|small-model' })
  });
}

/** 导入一篇最小可用的 PDF，拿到文档行（内容块随后由合成数据提供）。 */
async function makeDocument(store: Store): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.addPage([400, 600]);
  const file = path.join(
    tmpdir(),
    'studianda-translation-resume-' + Date.now() + '-' + Math.random() + '.pdf'
  );
  temporaryFiles.push(file);
  writeFileSync(file, await pdf.save());
  const imported = await store.importDocument(file);
  return imported.id;
}

/** 每块约 168 token（校准后估算：863 个 ASCII 字符，含 704 字母 + 159 空格）。 */
const BLOCK_TEXT = 'lorem ipsum dolor sit amet '.repeat(32).trim();

/**
 * 用合成内容块替换 `getDocumentBlocks`：3 页 × 4 块 = 12 块、约 2014 token，
 * 内置预算（1800/批）下会切成 10 + 2 两批。坐标与行框不影响翻译编排。
 */
function stubLongDocument(store: Store, documentId: string): void {
  const blocks: ContentBlock[] = [];
  for (let page = 1; page <= 3; page += 1) {
    for (let index = 0; index < 4; index += 1) {
      const ordinal = blocks.length;
      blocks.push({
        id: 'b' + ordinal,
        page,
        kind: 'paragraph',
        section: -1,
        sectionId: '',
        text: BLOCK_TEXT,
        bbox: [0.1, 0.1, 0.9, 0.2],
        lines: 1,
        lineStart: ordinal + 1,
        lineEnd: ordinal + 1,
        charStart: ordinal * BLOCK_TEXT.length,
        charEnd: (ordinal + 1) * BLOCK_TEXT.length,
        hash: 'h' + ordinal,
        precision: 'rect'
      });
    }
  }
  const documentBlocks: DocumentBlocks = {
    documentId,
    revision: 'revision-test',
    parserVersion: 'blocks/test',
    sections: [],
    blocks,
    stats: {
      pages: 3,
      blocks: blocks.length,
      lines: blocks.length,
      pagesWithoutText: 0,
      headings: 0,
      paragraphs: blocks.length,
      lists: 0,
      tables: 0,
      captions: 0,
      formulas: 0,
      footnotes: 0,
      references: 0,
      sections: 0,
      basis: 'none'
    }
  };
  vi.spyOn(store, 'getDocumentBlocks').mockResolvedValue(documentBlocks);
}

/** 解析一次请求体里的原文块（翻译 prompt 固定把 JSON 数组放在最后）。 */
function promptItems(init?: RequestInit): Array<{ id: string; text: string }> {
  const body = JSON.parse(String(init?.body ?? '{}')) as {
    messages?: Array<{ content?: string }>;
  };
  const user = body.messages?.[1]?.content ?? '';
  const start = user.indexOf('[');
  if (start < 0) return [];
  return JSON.parse(user.slice(start)) as Array<{ id: string; text: string }>;
}

function successResponse(items: Array<{ id: string; text: string }>): Response {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify(items.map((item) => ({ id: item.id, text: '译：' + item.text })))
          }
        }
      ]
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

function httpErrorResponse(status: number, message = '服务端错误'): Response {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

async function waitJob(
  service: TranslationService,
  documentId: string,
  timeoutMs = 15_000
): Promise<ReturnType<TranslationService['getJob']>> {
  const deadline = Date.now() + timeoutMs;
  let state = service.getJob(documentId);
  while (Date.now() < deadline) {
    state = service.getJob(documentId);
    if (state.status !== 'running') return state;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return state;
}

describe('翻译任务：预算切片 + 失败继续/部分完成', () => {
  it('内置预算会把长文献切成多批；单批失败后继续，结束时落库为 partial', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    bindTranslationModel(store);
    const documentId = await makeDocument(store);
    stubLongDocument(store, documentId);

    // 内置预算固定：1800 原文 token/批、4096 输出上限；合成文档会被切成多批。
    const budget = translationBudget();
    expect(budget.sourceTokens).toBe(SOURCE_TOKENS_PER_BATCH);
    expect(budget.outputTokens).toBe(OUTPUT_TOKENS);

    const requests: Array<Array<{ id: string; text: string }>> = [];
    const requestedMaxTokens: Array<number | undefined> = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      const items = promptItems(init);
      requests.push(items);
      const body = JSON.parse(String(init?.body ?? '{}')) as { max_tokens?: number };
      requestedMaxTokens.push(body.max_tokens);
      // 第一批返回 422（非 fatal、也不属于可重试状态），后面的批次正常返回：
      // 用来验证「单批失败后继续」，同时不受 model-client 的 429/5xx 退避重试影响。
      if (requests.length === 1) return httpErrorResponse(422, '本批无法翻译');
      return successResponse(items);
    });

    const service = new TranslationService(store, secrets);
    const started = service.start(documentId);
    expect(started.status).toBe('running');
    const state = await waitJob(service, documentId);
    expect(requests.length).toBeGreaterThan(1);
    // 请求带内置输出上限：固定 4096。
    expect(requestedMaxTokens.every((value) => value === OUTPUT_TOKENS)).toBe(true);
    expect(state.status).toBe('partial');
    expect(state.failed).toBeGreaterThan(0);
    expect(state.done).toBeGreaterThan(0);
    expect(state.done + state.failed).toBe(state.total);
    // 失败后继续跑完其余批次，而不是整篇终止。
    expect(state.done).toBe(state.total - state.failed);

    // 任务快照落库：重启后仍能看到 partial 与失败段数。
    const persisted = store.getTranslationJobRecord(documentId);
    expect(persisted?.status).toBe('partial');
    expect(persisted?.failed).toBe(state.failed);
    expect(persisted?.total).toBe(state.total);
    expect(persisted?.skipped).toBe(0);

    // 失败批次对应的段没有译文；其余段已落库。
    const segments = store.listTranslationSegments(documentId);
    expect(segments.length).toBe(state.done);
    expect(segments.every((segment) => segment.text.trim().length > 0)).toBe(true);

    // 续跑：非 force 只补缺失/空段 —— 请求的原文块数应正好等于失败段数。
    const resumeRequests: Array<Array<{ id: string; text: string }>> = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      const items = promptItems(init);
      resumeRequests.push(items);
      return successResponse(items);
    });
    const doneTextsBeforeResume = new Map(
      segments.map((segment) => [segment.id, segment.text] as const)
    );
    const resumed = service.start(documentId);
    expect(resumed.status).toBe('running');
    const finalState = await waitJob(service, documentId);
    expect(finalState.status).toBe('done');
    expect(finalState.failed).toBe(0);
    expect(finalState.done).toBe(finalState.total);
    expect(finalState.total).toBe(state.total);
    // 续跑时 done 带上续跑前已完成的段，skipped 记录本次没有重译的段数。
    expect(finalState.skipped).toBe(state.done);
    const resumedItemCount = resumeRequests.reduce((sum, items) => sum + items.length, 0);
    expect(resumedItemCount).toBe(state.failed);
    // 已译段文字没有被非 force 续跑覆盖。
    for (const segment of store.listTranslationSegments(documentId)) {
      const before = doneTextsBeforeResume.get(segment.id);
      if (before !== undefined) expect(segment.text).toBe(before);
    }
    // 页记录最终恢复为 done。
    expect(
      store.listTranslationPageRecords(documentId).every((record) => record.status === 'done')
    ).toBe(true);

    // force 才覆盖已译段：重译请求应覆盖全部锚点。
    const forceRequests: Array<Array<{ id: string; text: string }>> = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      const items = promptItems(init);
      forceRequests.push(items);
      return successResponse(items);
    });
    service.start(documentId, { force: true });
    const forced = await waitJob(service, documentId);
    expect(forced.status).toBe('done');
    const forcedItemCount = forceRequests.reduce((sum, items) => sum + items.length, 0);
    expect(forcedItemCount).toBe(forced.total);

    store.close();
  });

  it('连续两批失败才终止；失败的批次不会被自动重放，任务落库为 failed', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    bindTranslationModel(store);
    const documentId = await makeDocument(store);
    stubLongDocument(store, documentId);

    const requests: Array<Array<{ id: string; text: string }>> = [];
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      const items = promptItems(init);
      requests.push(items);
      // 422：非 fatal 且不可重试，保证「每批只发一次请求」的语义可被断言。
      return httpErrorResponse(422, '模型拒绝了本批内容');
    });

    const service = new TranslationService(store, secrets);
    service.start(documentId);
    const state = await waitJob(service, documentId);
    expect(state.status).toBe('failed');
    expect(state.error).toContain('连续两批');
    expect(state.failed).toBeGreaterThan(0);
    expect(state.done).toBe(0);
    // 每批只请求一次：422 不属于可重试状态，失败的请求（结果未确认/失败）不会被自动重放。
    expect(requests.length).toBe(2);
    expect(state.failed).toBe(requests[0]!.length + requests[1]!.length);
    expect(store.listTranslationSegments(documentId)).toHaveLength(0);

    const persisted = store.getTranslationJobRecord(documentId);
    expect(persisted?.status).toBe('failed');
    expect(persisted?.failed).toBe(state.failed);
    expect(persisted?.error).toContain('连续两批');

    store.close();
  });

  it('fatal（401）不重试，直接终止并如实落库', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    bindTranslationModel(store);
    const documentId = await makeDocument(store);
    stubLongDocument(store, documentId);

    let requests = 0;
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      requests += 1;
      promptItems(init);
      return httpErrorResponse(401, '无效的 API Key');
    });

    const service = new TranslationService(store, secrets);
    service.start(documentId);
    const state = await waitJob(service, documentId);
    expect(state.status).toBe('failed');
    expect(state.error).toContain('401');
    expect(requests).toBe(1);
    expect(store.getTranslationJobRecord(documentId)?.status).toBe('failed');
    // 配置类错误不会把任何一段写成译文。
    expect(store.listTranslationSegments(documentId)).toHaveLength(0);

    store.close();
  });

  it('解析失败（响应已收到但不可用）允许带提示重试一次，且只重试一次', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    bindTranslationModel(store);
    const documentId = await makeDocument(store);
    stubLongDocument(store, documentId);

    let requests = 0;
    vi.stubGlobal('fetch', async () => {
      requests += 1;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '这不是 JSON' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const service = new TranslationService(store, secrets);
    service.start(documentId);
    const state = await waitJob(service, documentId);
    // 第一批：首次 + 纠正重试 = 2 次；第二批同样是 2 次，然后连续两批失败终止。
    expect(requests).toBe(4);
    expect(state.status).toBe('failed');
    expect(state.error).toContain('连续两批');
    store.close();
  });
});

describe('翻译任务跨重启：running → interrupted，不自动重放', () => {
  it('重开数据库把 running 改判 interrupted，并保留覆盖统计', () => {
    const store = makeStore();
    const dir = store.dataDir;
    const now = new Date().toISOString();
    store.saveTranslationJob(
      {
        documentId: 'doc-persisted',
        targetLanguage: 'zh-CN',
        status: 'running',
        total: 12,
        done: 5,
        failed: 2,
        skipped: 5,
        currentPage: 3,
        error: '',
        startedAt: now,
        updatedAt: now
      },
      'fingerprint-1'
    );
    expect(store.getTranslationJobRecord('doc-persisted')?.status).toBe('running');
    store.close();

    const reopened = new Store(dir);
    try {
      const job = reopened.getTranslationJobRecord('doc-persisted');
      expect(job).not.toBeNull();
      expect(job?.status).toBe('interrupted');
      expect(job?.total).toBe(12);
      expect(job?.done).toBe(5);
      expect(job?.failed).toBe(2);
      expect(job?.skipped).toBe(5);
      expect(job?.currentPage).toBe(3);
      expect(job?.error).toContain('上次翻译中断');

      // 服务读到的是落库后的 interrupted（界面因此显示「继续翻译」入口）。
      const service = new TranslationService(reopened, new SecretStore());
      const state = service.getJob('doc-persisted');
      expect(state.status).toBe('interrupted');
      expect(state.done).toBe(5);
      expect(state.failed).toBe(2);
    } finally {
      reopened.close();
      // 该目录由 makeStore 注册，afterEach 负责删除。
    }
  });

  it('从未开始过翻译时返回 idle 空任务', () => {
    const store = makeStore();
    const service = new TranslationService(store, new SecretStore());
    const state = service.getJob('never-translated');
    expect(state.status).toBe('idle');
    expect(state.total).toBe(0);
    expect(state.done).toBe(0);
    expect(state.failed).toBe(0);
    expect(state.skipped).toBe(0);
    expect(state.currentPage).toBeNull();
    store.close();
  });
});
