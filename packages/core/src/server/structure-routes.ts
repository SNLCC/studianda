import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '@studianda/shared';
import type { Store } from '../store.js';
import type { StructureService } from '../structure-model/service.js';
import { badRequest, notFound } from './http.js';

/**
 * 结构库的数据面（页面用）。
 *
 * 口径：这些路由给「结构库」页面取数据与触发重建，**不直接暴露给 agent**——
 * agent 走的是 `structure` 工具的只读 action（见 agent-core/registry.ts）。
 * 写类操作（拆解/建模/裁决）在后续切片接入，接口路径已按 M1 设计预留。
 */
export function registerStructureRoutes(
  app: FastifyInstance,
  options: { store: Store; structure: StructureService }
): void {
  /** 库概况：篇目按状态计数 + 表计数 + 待办数。 */
  app.get(`${API_PREFIX}/structure/library`, async () => options.store.structureOverview());

  /** 篇目列表：可选按状态过滤；不带正文。 */
  app.get(`${API_PREFIX}/structure/reports`, async (request, reply) => {
    const query = request.query as { status?: string };
    const status = (query.status ?? '').trim();
    if (status && status !== 'ok' && status !== 'needs_review' && status !== 'stale') {
      return badRequest(reply, 'status 只能是 ok / needs_review / stale');
    }
    const reports = options.store.listStructureReports();
    return status ? reports.filter((report) => report.status === status) : reports;
  });

  /** 单篇：摘要 + 文件全文。 */
  app.get(`${API_PREFIX}/structure/reports/:slug`, async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const report = options.store.getStructureReport(slug);
    if (!report) return notFound(reply, '篇目不存在');
    return report;
  });

  /** 关键词取用（与 structure.search 工具同源）。 */
  app.get(`${API_PREFIX}/structure/search`, async (request, reply) => {
    const query = request.query as { q?: string; kind?: string; limit?: string };
    const text = (query.q ?? '').trim();
    if (!text) return badRequest(reply, 'q 不能为空');
    const kindRaw = (query.kind ?? '').trim();
    const kind =
      kindRaw === 'report' || kindRaw === 'model' || kindRaw === 'anchor' || kindRaw === 'library'
        ? kindRaw
        : undefined;
    const limit = Number(query.limit ?? 20);
    return options.store.searchStructure(text, {
      kind,
      limit: Number.isFinite(limit) ? limit : 20
    });
  });

  /** 写作模型列表（可选按类型过滤）。 */
  app.get(`${API_PREFIX}/structure/models`, async (request) => {
    const query = request.query as { type?: string };
    return options.store.listStructureModels((query.type ?? '').trim() || undefined);
  });

  /** 待审 / 失败待办。 */
  app.get(`${API_PREFIX}/structure/pending`, async () => options.store.listStructurePending());

  /** 从文件重建派生索引与 md 镜像（幂等，不动文件）。 */
  app.post(`${API_PREFIX}/structure/reindex`, async () => options.store.reindexStructure());

  /**
   * 发起拆解（页面入口）。异步返回 taskId，用 /structure/tasks/:taskId 轮询。
   * `initiatedBy` 缺省为 page：页面点的直接生效；agent 走工具时由工具侧固定传 agent。
   */
  app.post(`${API_PREFIX}/structure/extract`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      documentId?: unknown;
      initiatedBy?: unknown;
      replaceSlug?: unknown;
    };
    const documentId = typeof body.documentId === 'string' ? body.documentId.trim() : '';
    if (!documentId) return badRequest(reply, 'documentId 不能为空');
    if (!options.store.getDocument(documentId)) return notFound(reply, '文献不存在');
    const initiatedBy = body.initiatedBy === 'agent' ? 'agent' : 'page';
    const replaceSlug = typeof body.replaceSlug === 'string' ? body.replaceSlug.trim() : '';
    try {
      return options.structure.start(documentId, {
        initiatedBy,
        agentName: '',
        ...(replaceSlug ? { replaceSlug } : {})
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '发起拆解失败');
    }
  });

  /** 拆解进度。 */
  app.get(`${API_PREFIX}/structure/tasks/:taskId`, async (request, reply) => {
    const { taskId } = request.params as { taskId: string };
    const status = options.structure.status(taskId);
    if (!status) return notFound(reply, '任务不存在（进程内队列，重启后丢失）');
    return status;
  });

  /** 待审通过 / 退回。accept = 置 ok 并补索引；reject = 删文件与索引。 */
  app.post(`${API_PREFIX}/structure/reports/:slug/review`, async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const body = (request.body ?? {}) as { action?: unknown };
    if (body.action !== 'accept' && body.action !== 'reject') {
      return badRequest(reply, 'action 只能是 accept 或 reject');
    }
    if (body.action === 'reject') {
      const deleted = options.store.deleteStructureReport(slug);
      if (!deleted) return notFound(reply, '篇目不存在');
      return { ok: true, action: 'reject', slug };
    }
    const accepted = options.store.setStructureReportStatus(slug, 'ok');
    if (!accepted) return notFound(reply, '篇目不存在');
    return { ok: true, action: 'accept', slug };
  });

  // ---------------------------------------------------------------------------
  // 裁决层（P2）：标签 / 类型 / 闭包 / 锚点。全部是「库主裁决」，只在这里开放。
  // ---------------------------------------------------------------------------

  /** 裁决页一次取全：标签、类型、映射、疑似对、锚点、类型候选。 */
  app.get(`${API_PREFIX}/structure/curation`, async () => ({
    tags: options.store.listStructureTags(),
    types: options.store.listStructureTypes(),
    map: options.store.listStructureMap(),
    pairs: options.store.listStructurePairs(),
    anchors: options.store.listStructureAnchors(),
    typeCandidates: options.store.listStructureTypeCandidates()
  }));

  /** 共现入队：只提议，不裁决。 */
  app.post(`${API_PREFIX}/structure/pairs/suggest`, async (request, reply) => {
    const body = (request.body ?? {}) as { threshold?: unknown };
    const threshold = typeof body.threshold === 'number' ? body.threshold : undefined;
    try {
      return options.store.suggestStructurePairs({ threshold });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '扫描共现失败');
    }
  });

  /** 判定「两个标签不是一回事」。 */
  app.post(`${API_PREFIX}/structure/pairs/decision`, async (request, reply) => {
    const body = (request.body ?? {}) as { pairKey?: unknown; reason?: unknown; date?: unknown };
    const pairKey = typeof body.pairKey === 'string' ? body.pairKey.trim() : '';
    if (!pairKey) return badRequest(reply, 'pairKey 不能为空');
    try {
      return options.store.applyStructurePairDecision({
        pairKey,
        date: typeof body.date === 'string' && body.date ? body.date : today(),
        reason: typeof body.reason === 'string' ? body.reason : undefined
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '裁决失败');
    }
  });

  /** 标签合并（写入闭包映射，单跳）。 */
  app.post(`${API_PREFIX}/structure/tags/merge`, async (request, reply) => {
    const body = (request.body ?? {}) as { mergedLabel?: unknown; target?: unknown; decidedBy?: unknown; evidence?: unknown; date?: unknown };
    const mergedLabel = typeof body.mergedLabel === 'string' ? body.mergedLabel.trim() : '';
    const target = typeof body.target === 'string' ? body.target.trim() : '';
    if (!mergedLabel || !target) return badRequest(reply, 'mergedLabel 与 target 都不能为空');
    try {
      return options.store.applyStructureTagMerge({
        mergedLabel,
        target,
        date: typeof body.date === 'string' && body.date ? body.date : today(),
        decidedBy: typeof body.decidedBy === 'string' ? body.decidedBy : undefined,
        evidence: typeof body.evidence === 'string' ? body.evidence : undefined
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '合并失败');
    }
  });

  /** 类型裁决：新立 / 并入 / 驳回。 */
  app.post(`${API_PREFIX}/structure/types/ruling`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      action?: unknown;
      name?: unknown;
      target?: unknown;
      definition?: unknown;
      reason?: unknown;
      date?: unknown;
    };
    const action = body.action;
    if (action !== 'create' && action !== 'merge' && action !== 'reject') {
      return badRequest(reply, 'action 只能是 create / merge / reject');
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return badRequest(reply, 'name 不能为空');
    try {
      return options.store.applyStructureTypeRuling({
        action,
        name,
        target: typeof body.target === 'string' ? body.target : undefined,
        definition: typeof body.definition === 'string' ? body.definition : undefined,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
        date: typeof body.date === 'string' && body.date ? body.date : today()
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '类型裁决失败');
    }
  });

  /** 闭包归一：压平成单跳；成环时拒绝写。 */
  app.post(`${API_PREFIX}/structure/map/normalize`, async (_request, reply) => {
    try {
      return options.store.normalizeStructureMap();
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '归一失败');
    }
  });

  /** 录一条锚点（只增不改）。 */
  app.post(`${API_PREFIX}/structure/anchors`, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const text = (key: string): string => (typeof body[key] === 'string' ? (body[key] as string) : '');
    const id = text('id').trim();
    if (!id) return badRequest(reply, 'id 不能为空');
    try {
      return options.store.commitStructureAnchor({
        id,
        reportSlug: text('reportSlug'),
        title: text('title'),
        authors: text('authors'),
        year: text('year'),
        venue: text('venue'),
        textType: text('textType'),
        score: typeof body.score === 'number' ? body.score : Number(text('score')),
        rationale: text('rationale'),
        anchorOn: text('anchorOn') || today(),
        recordedBy: text('recordedBy'),
        entryRef: text('entryRef')
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '录入失败');
    }
  });

  /** 盲打比对（阈值 2 分）。 */
  app.post(`${API_PREFIX}/structure/anchors/compare`, async (request, reply) => {
    const body = (request.body ?? {}) as { anchorId?: unknown; blindScore?: unknown };
    const anchorId = typeof body.anchorId === 'string' ? body.anchorId : '';
    const blindScore = typeof body.blindScore === 'number' ? body.blindScore : Number(body.blindScore);
    if (!anchorId) return badRequest(reply, 'anchorId 不能为空');
    try {
      return options.store.compareStructureAnchor({ anchorId, blindScore });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '比对失败');
    }
  });

  // ---------------------------------------------------------------------------
  // 建模链（P2b）：按类型 / 按标签归纳写作模型；提议类只出候选，不写库。
  // ---------------------------------------------------------------------------

  /** 生成写作模型（异步，返回 taskId，用 /structure/tasks/:taskId 轮询）。 */
  app.post(`${API_PREFIX}/structure/models/generate`, async (request, reply) => {
    const body = (request.body ?? {}) as { kind?: unknown; target?: unknown };
    if (body.kind !== 'type' && body.kind !== 'tactic') {
      return badRequest(reply, 'kind 只能是 type 或 tactic');
    }
    const target = typeof body.target === 'string' ? body.target.trim() : '';
    if (!target) return badRequest(reply, 'target 不能为空');
    try {
      return options.structure.startModel({ kind: body.kind, target });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '发起建模失败');
    }
  });

  /** 提议：标签查重（tag-merge）或类型并入推荐（type-target）。只出候选。 */
  app.post(`${API_PREFIX}/structure/models/propose`, async (request, reply) => {
    const body = (request.body ?? {}) as { kind?: unknown; target?: unknown; pairKey?: unknown };
    try {
      if (body.kind === 'tag-merge') return options.structure.startProposal({ kind: 'tag-merge' });
      if (body.kind === 'tag-pair') {
        const pairKey = typeof body.pairKey === 'string' ? body.pairKey.trim() : '';
        if (!pairKey) return badRequest(reply, 'tag-pair 需要 pairKey（标签对）');
        return options.structure.startProposal({ kind: 'tag-pair', pairKey });
      }
      if (body.kind === 'partition') return options.structure.startProposal({ kind: 'partition' });
      if (body.kind === 'type-target') {
        const target = typeof body.target === 'string' ? body.target.trim() : '';
        if (!target) return badRequest(reply, 'type-target 需要 target（候选类型名）');
        return options.structure.startProposal({ kind: 'type-target', target });
      }
      return badRequest(reply, 'kind 只能是 tag-merge / tag-pair / type-target / partition');
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '发起提议失败');
    }
  });

  /** 读写作模型正文（页面预览）。 */
  app.get(`${API_PREFIX}/structure/models/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const model = options.store.getStructureModel(id);
    if (!model) return notFound(reply, '模型不存在');
    return model;
  });

  /** 把写作模型导出成 Markdown 提纲（不引 docx；最终排版归写作模块）。 */
  app.get(`${API_PREFIX}/structure/models/:id/outline`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const outline = options.store.structureOutline(id);
    if (!outline) return notFound(reply, '模型不存在');
    return outline;
  });

  /** 两篇的按位置结构差异。 */
  app.get(`${API_PREFIX}/structure/diff`, async (request, reply) => {
    const query = request.query as { a?: string; b?: string };
    const a = (query.a ?? '').trim();
    const b = (query.b ?? '').trim();
    if (!a || !b) return badRequest(reply, 'a 与 b 都要给篇目 slug');
    const diff = options.store.diffStructureReports(a, b);
    if (!diff) return notFound(reply, '篇目不存在');
    return diff;
  });

  /** 失败待办重试：按 source 分派回原来的链（拆解 / 建模 / 提议）。 */
  app.post(`${API_PREFIX}/structure/pending/:id/retry`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const item = options.store.getStructurePending(id);
    if (!item) return notFound(reply, '待办不存在');
    try {
      const started = retryStructureTask(options.structure, options.store, item.source);
      // 成功入队即清掉旧待办；再次失败时 recordFailure 会生成新的。
      options.store.deleteStructurePending(id);
      return started;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '重试失败');
    }
  });

  /** 丢弃一条待办（不再重试）。 */
  app.post(`${API_PREFIX}/structure/pending/:id/dismiss`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.deleteStructurePending(id)) return notFound(reply, '待办不存在');
    return { ok: true };
  });

  /** 删除一篇结构记录（文件 + 索引）。删除后这篇文献可以重新拆解。 */
  app.delete(`${API_PREFIX}/structure/reports/:slug`, async (request, reply) => {
    const { slug } = request.params as { slug: string };
    if (!options.store.deleteStructureReport(slug)) return notFound(reply, '篇目不存在');
    return { ok: true, slug };
  });

  /** 删除一个写作模型版本（文件 + 索引）。 */
  app.delete(`${API_PREFIX}/structure/models/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.deleteStructureModel(id)) return notFound(reply, '模型不存在');
    return { ok: true, id };
  });

  /** 库主在篇目详情里人工校准篇级评分（文件 + 索引 + 正文评分表）。 */
  app.post(`${API_PREFIX}/structure/reports/:slug/score`, async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const body = (request.body ?? {}) as { score?: unknown; note?: unknown };
    const score = typeof body.score === 'number' ? body.score : Number(body.score);
    if (!Number.isInteger(score) || score < 1 || score > 10) {
      return badRequest(reply, 'score 必须是 1–10 的整数');
    }
    const note = typeof body.note === 'string' ? body.note : '';
    try {
      const result = options.store.setStructureReportScore(slug, score, note);
      if (!result) return notFound(reply, '篇目不存在');
      return { ok: true, slug, articleScore: result.articleScore };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '校准失败');
    }
  });
}

/** 本地日期（YYYY-MM-DD）；裁决日期由服务端盖章，不接受客户端乱填。 */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * 待办重试的分派：source 是我们自己写的约定。
 * - model:<kind>:<target> → 重跑建模
 * - proposal:tag-merge / proposal:partition / proposal:type:<name> → 重跑提议
 * - 其它（等于文献 id）→ 重跑拆解（原文还在文献库里，不需要存全文）
 */
function retryStructureTask(
  service: StructureService,
  store: Store,
  source: string
): { taskId: string } {
  if (source.startsWith('model:')) {
    const [kind, ...tail] = source.slice('model:'.length).split(':');
    const target = tail.join(':').trim();
    if ((kind === 'type' || kind === 'tactic') && target) return service.startModel({ kind, target });
  }
  if (source === 'proposal:tag-merge') return service.startProposal({ kind: 'tag-merge' });
  if (source.startsWith('proposal:tag-pair:')) {
    const pairKey = source.slice('proposal:tag-pair:'.length);
    if (pairKey) return service.startProposal({ kind: 'tag-pair', pairKey });
  }
  if (source === 'proposal:partition') return service.startProposal({ kind: 'partition' });
  if (source.startsWith('proposal:type:')) {
    const target = source.slice('proposal:type:'.length).trim();
    if (target) return service.startProposal({ kind: 'type-target', target });
  }
  if (!store.getDocument(source)) throw new Error('原文已不在文献库里，无法重试');
  return service.start(source, { initiatedBy: 'page', agentName: '' });
}
