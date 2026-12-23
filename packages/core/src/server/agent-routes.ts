import type { FastifyInstance, FastifyReply } from 'fastify';
import { API_PREFIX, buildClaimSupportJudgePrompt, parseClaimSupportJudgeResult } from '@studianda/shared';
import {
  AgentScopeStore,
  approvePendingChangeset,
  listCapabilities,
  runAgentTool,
  undoOperation,
  type AgentCap,
  type AgentDeps,
  type AgentScope,
  type AgentScopeRequest,
  type ScopeLocator,
} from '@studianda/agent-core';
import { searchLibrary } from '../library-search.js';
import { parsePdfOffMainThread } from '../pdf-worker.js';
import { isUsableTextLayer } from '../deepseek-ocr-file.js';
import { readChatAttachmentFile } from './chat-attachment-routes.js';
import { createStoreAgentScopeRepository } from './agent-scope-repository.js';
import { computeApiKey, currentComputeConfig, readComputeConfig } from '../compute-config.js';
import { requestChatCompletion } from '../model-client.js';
import { resolveTaskModel } from '../model-providers.js';
import { reviewGeneratedContent as reviewGeneratedContentWith } from '../safety-review.js';
import { recordAgentContentGuardEvent } from '../content-guard-log.js';
import { ocrOverview } from '../ocr-status.js';
import { PDFDocument } from 'pdf-lib';
import { RENDER_LIMITS, ensureOcrLanguageData, recognizeAttachmentImage } from '../ocr.js';
import { renderPageOffMainThread } from '../ocr-worker.js';
import { agentOcrApprovals, beginApprovedOcr, runAgentOcr } from './agent-ocr.js';
import type { SecretStore } from '../secrets.js';
import type { Store } from '../store.js';
import type { TranslationService } from '../translation-service.js';
import type { StructureService } from '../structure-model/service.js';
import { badRequest } from './http.js';
import { lookupArgumentAdvice } from '../argument-model/advice.js';
import {
  buildAgentPermissionPrompt,
  normalizeAgentPermissionInput,
  parseAgentPermissionEvaluation,
} from '../agent-permission.js';

export interface AgentRouteOptions {
  store: Store;
  version: string;
  secrets: SecretStore;
  translationService: TranslationService;
  /** 结构拆解服务（与页面共用同一个实例）；不提供时 structure.extract 返回 core_error。 */
  structure?: StructureService;
}


const COMPUTE_MAX_PAGES = 8;
const COMPUTE_MAX_CHARS = 24000;

function computePages(store: Store, documentId: string, page: number, pageEnd: number): { text: string; pages: number[] } {
  const document = store.getDocument(documentId);
  if (!document) throw new Error('not_found: document not found');
  const start = Math.max(1, Math.min(page, document.pages));
  const end = Math.max(start, Math.min(pageEnd, document.pages, start + COMPUTE_MAX_PAGES - 1));
  const chunks: string[] = [];
  let total = 0;
  const pages: number[] = [];
  for (let current = start; current <= end; current += 1) {
    const text = store.getPageText(documentId, current).trim();
    if (!text) continue;
    const block = '第 ' + current + ' 页\n' + text;
    if (total + block.length > COMPUTE_MAX_CHARS) break;
    chunks.push(block);
    pages.push(current);
    total += block.length;
  }
  return { text: chunks.join('\n\n'), pages };
}

/**
 * 内部计算类小调用（标题/回答模式/claim 判定/页问答/摘要）。
 *
 * `options.disableThinking`：非对话的机器调用在 DeepSeek 端点上显式关闭思考；
 * `options.task`：只进本地 usage 记账的用途标签（不发给服务商）。
 */
async function computeCompletion(
  store: Store,
  secrets: SecretStore,
  system: string,
  user: string,
  options: { disableThinking?: boolean; jsonObject?: boolean; task?: string } = {}
): Promise<{ answer: string; model: string }> {
  // 用途分配优先：对话模型来自服务商注册表；未绑定时回退旧 compute 配置。
  const binding = resolveTaskModel(store.getSettings(), secrets, 'chat');
  if (binding) {
    const result = await requestChatCompletion(
      {
        baseUrl: binding.baseUrl,
        model: binding.modelId,
        targetLanguage: '',
        systemPrompt: '',
        temperature: 0.2,
        timeoutMs: 120_000,
        apiKey: binding.apiKey,
        apiType: binding.apiType,
        authType: binding.authType,
        headers: binding.headers
      },
      binding.apiKey,
      [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      undefined,
      {
        disableThinking: options.disableThinking,
        jsonObject: options.jsonObject,
        task: options.task ?? 'agent.compute'
      }
    );
    return { answer: result.text, model: binding.modelId };
  }
  const config = readComputeConfig(store, secrets);
  if (!config.configured) {
    throw new Error('core_error: 尚未指定对话模型：请到「设置 → 模型服务 → 用途分配」为「对话」选择一个模型');
  }
  const result = await requestChatCompletion(
    currentComputeConfig(store) as never,
    computeApiKey(secrets),
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    undefined,
    {
      disableThinking: options.disableThinking,
      jsonObject: options.jsonObject,
      task: options.task ?? 'agent.compute'
    }
  );
  return { answer: result.text, model: config.model };
}

function errorStatus(code: string): number {
  if (code === 'not_found') return 404;
  if (code === 'unknown_action' || code === 'bad_request') return 400;
  if (code === 'content_blocked') return 422;
  if (code === 'scope_missing' || code === 'scope_denied' || code === 'scope_revoked' || code === 'not_in_scope' || code === 'not_ai_owned') return 403;
  return 500;
}

export type AnswerModeContextScope = 'page' | 'document' | 'cross';

export interface ParsedAnswerModeRouteOutput {
  mode: 'only-source' | 'source-first' | 'open';
  reason: string;
  contextScope?: AnswerModeContextScope;
  search?: {
    need: 'yes' | 'no' | 'optional';
    reason: string;
    queries: string[];
    freshness: 'any' | 'week' | 'month' | 'year';
  };
}

/**
 * 解析 `/agent/answer-mode` 的模型输出（纯函数；导出供单测）。
 * - mode/reason/search 的既有解析语义保持不变；
 * - contextScope 可选，仅接受 page/document/cross；缺失或非法时丢弃，不影响模式与联网解析。
 */
export function parseAnswerModeRouteOutput(
  answer: string,
  webAvailable: boolean
): ParsedAnswerModeRouteOutput | null {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  let parsed: Record<string, unknown> | null = null;
  if (start >= 0 && end > start) {
    try { parsed = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>; } catch { parsed = null; }
  }
  const mode = parsed && (parsed.mode === 'only-source' || parsed.mode === 'source-first' || parsed.mode === 'open') ? parsed.mode : null;
  if (!mode) return null;
  const reason = typeof parsed?.reason === 'string' ? parsed.reason.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  const rawScope = parsed?.contextScope;
  const contextScope: AnswerModeContextScope | undefined =
    rawScope === 'page' || rawScope === 'document' || rawScope === 'cross' ? rawScope : undefined;
  let search: ParsedAnswerModeRouteOutput['search'];
  const rawSearch = parsed?.search && typeof parsed.search === 'object' && !Array.isArray(parsed.search) ? parsed.search as Record<string, unknown> : null;
  if (webAvailable && rawSearch) {
    const need = rawSearch.need === 'yes' || rawSearch.need === 'no' || rawSearch.need === 'optional' ? rawSearch.need : 'optional';
    const queries = Array.isArray(rawSearch.queries)
      ? rawSearch.queries.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean).slice(0, 3).map((item) => item.slice(0, 128))
      : [];
    const freshness = rawSearch.freshness === 'week' || rawSearch.freshness === 'month' || rawSearch.freshness === 'year' ? rawSearch.freshness : 'any';
    search = {
      need,
      reason: typeof rawSearch.reason === 'string' ? rawSearch.reason.replace(/\s+/g, ' ').trim().slice(0, 60) : '',
      queries,
      freshness
    };
  }
  return {
    mode,
    reason,
    ...(contextScope ? { contextScope } : {}),
    ...(search ? { search } : {})
  };
}

/**
 * Read-only Agent routes for the Phase 1 MCP bridge.
 * Scope grants are in-memory for now; replace with agent_grants persistence and UI approval later.
 */
export function registerAgentRoutes(app: FastifyInstance, options: AgentRouteOptions): void {
  const scopes = new AgentScopeStore(createStoreAgentScopeRepository(options.store));
  // 启动时清掉已过期授权；不会触碰未过期 grant。
  scopes.pruneExpired();
  const deps: AgentDeps = {
    store: options.store,
    version: options.version,
    search: (query, kinds) => searchLibrary(options.store, query, kinds),
    projectDocumentIds: (projectId) => options.store.listProjectDocuments(projectId).map((document) => document.id),
    ocrStatuses: (documentIds) => ocrOverview(options.store, documentIds),
    // 写入路径（notes/annotations create/update）命中本机规则后的二次复核：复用对话同一套
    // moderation + 安全审核模型逻辑；回调由 Core 注入，agent-core 不接触密钥与模型配置。
    reviewGeneratedContent: (text) => reviewGeneratedContentWith(options.store, options.secrets, text),
    recordContentGuardHit: (hit, tool, action) =>
      recordAgentContentGuardEvent(options.store.dataDir, hit, tool, action),
    workspace: {
      listProjects: () => options.store.listProjects(),
      getProject: (id) => options.store.getProject(id),
      listSubmissions: () => options.store.listSubmissions(),
      getSubmission: (id) => options.store.getSubmission(id),
      listAllAnnotations: () => options.store.listDocuments(false).flatMap((document) => options.store.listAnnotations(document.id)),
      listProjectsForDocument: (documentId) => options.store.listProjects()
        .filter((project) => options.store.listProjectDocuments(project.id).some((document) => document.id === documentId))
        .map((project) => ({ id: project.id, name: project.name, description: project.description })),
      referenceGraph: () => options.store.getReferenceGraph({ all: true })
    },
    compute: {
      // 范围 OCR：本机识别同步跑；MinerU/视觉模型立即返回「需要确认」，批准后由 Core 后台识别（策略 B1）。
      ocrPages: (documentId, start, end, agentName) =>
        runAgentOcr({ store: options.store, secrets: options.secrets, agentName, documentId, start, end }),
      translateStart: (documentId, targetLanguage) => options.translationService.start(documentId, { targetLanguage }),
      ask: async (documentId, question, page, pageEnd) => {
        const context = computePages(options.store, documentId, page, pageEnd);
        if (!context.text) throw new Error('core_error: no page text in the requested range');
        const answer = await computeCompletion(
          options.store,
          options.secrets,
          '你是严谨的文献阅读助手。只依据给定的页文字回答，不编造；每个结论后用 [第 N 页] 标注依据。',
          '问题：' + question + '\n\n页文字：\n' + context.text,
          { task: 'agent.ask' }
        );
        return { ...answer, documentId, pages: context.pages, citations: context.pages.map((item) => ({ documentId, page: item })) };
      },
      summary: async (documentId, page, pageEnd) => {
        const context = computePages(options.store, documentId, page, pageEnd);
        if (!context.text) throw new Error('core_error: no page text in the requested range');
        const result = await computeCompletion(
          options.store,
          options.secrets,
          '你是严谨的学术文献摘要助手。只依据给定页文字，输出简短摘要与关键点；每条关键点标注 [第 N 页]，不编造。',
          '页文字：\n' + context.text,
          { disableThinking: true, task: 'agent.summary' }
        );
        return { ...result, documentId, pages: context.pages, citations: context.pages.map((item) => ({ documentId, page: item })) };
      },
    },
    // 结构拆解：只有 start（异步）+ status；提交与渲染都在服务里，agent 拿不到写闸的原语。
    structure: options.structure
      ? {
          extract: (documentId, entry) => options.structure!.start(documentId, entry),
          status: (taskId) => options.structure!.status(taskId),
        }
      : undefined,
    // G6 论证建议：只读守卫在 argument-model/advice.ts；未通过验证/未受控的内容不会进入工具结果。
    argumentAdvice: {
      lookup: (adviceOptions) => lookupArgumentAdvice(options.store, adviceOptions ?? {})
    },
  };

  app.post(API_PREFIX + '/agent/session-title', async (request, reply) => {
    const body = (request.body ?? {}) as { question?: unknown; answer?: unknown };
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) return badRequest(reply, 'question 不能为空');
    const answer = typeof body.answer === 'string' ? body.answer.trim().slice(0, 1600) : '';
    const fallback = question.replace(/\s+/g, ' ').slice(0, 20);
    try {
      const result = await computeCompletion(
        options.store,
        options.secrets,
        '你是对话标题生成器。根据用户第一轮问题和助手回答，生成一个简短、具体、可区分的中文标题。只输出标题本身，不加引号、句号、编号或“标题：”前缀；不超过 18 个汉字，英文不超过 8 个词。',
        '用户：' + question.slice(0, 1200) + (answer ? '\n助手：' + answer : ''),
        { disableThinking: true, task: 'agent.session-title' }
      );
      const firstLine = result.answer.split(/\r?\n/)[0] ?? '';
      const title = firstLine
        .trim()
        .replace(/^["'“”「」《》]+|["'“”「」《》]+$/g, '')
        .replace(/^标题[:：]\s*/, '')
        .slice(0, 30)
        .trim();
      return { ok: true, title: title || fallback };
    } catch {
      // 没有可用模型或标题请求失败时，仍然给一个可读的本地标题。
      return { ok: true, title: fallback };
    }
  });

  /**
   * 回答模式自动判定（Phase 5.1）：只根据问题与 scope 元信息调用已配置的计算模型，
   * 不读取文献正文。模型不可用时返回 503，由前端回退规则。
   */
  /**
   * claim–quote 语义支持度 judge（Phase 5.2，可选/抽样）：
   * 只对规则判不了的少数 claim 调用一次模型；没有模型时返回 503，由前端跳过。
   */
  app.post(API_PREFIX + '/agent/claim-support', async (request, reply) => {
    const body = (request.body ?? {}) as { items?: unknown };
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const items = rawItems
      .filter((item): item is { claim: string; quote: string } => Boolean(item) && typeof item === 'object'
        && typeof (item as { claim?: unknown }).claim === 'string'
        && typeof (item as { quote?: unknown }).quote === 'string')
      .map((item) => ({ claim: item.claim.trim().slice(0, 400), quote: item.quote.trim().slice(0, 600) }))
      .filter((item) => item.claim && item.quote)
      .slice(0, 8);
    if (items.length === 0) return badRequest(reply, 'items 不能为空');
    const prompt = buildClaimSupportJudgePrompt(items);
    let answer = '';
    try {
      const result = await computeCompletion(options.store, options.secrets, prompt.system, prompt.user, {
        disableThinking: true,
        jsonObject: true,
        task: 'agent.claim-support'
      });
      answer = typeof result.answer === 'string' ? result.answer : '';
    } catch (error) {
      return reply.code(503).send({ error: 'model_unavailable', message: error instanceof Error ? error.message : '没有可用的计算模型' });
    }
    return { ok: true, results: parseClaimSupportJudgeResult(answer, items.length) };
  });

  /**
   * 本轮回答规划（Phase 5.1 + P6.2）：一次小调用同时给出回答模式与联网建议。
   * 只根据问题与信号，不读文献正文；模型不可用时返回 503，由前端回退规则。
   */
  app.post(API_PREFIX + '/agent/answer-mode', async (request, reply) => {
    const body = (request.body ?? {}) as { question?: unknown; signals?: unknown };
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) return badRequest(reply, 'question 不能为空');
    const rawSignals = body.signals && typeof body.signals === 'object' ? body.signals as Record<string, unknown> : {};
    const flag = (key: string): string => (rawSignals[key] === true ? '是' : '否');
    const webAvailable = rawSignals.webAvailable === true;
    const system = [
      '你是本轮回答规划器。根据用户问题和信号判断回答模式与建议的阅读范围；联网可用时再判断是否需要检索。',
      '模式：only-source（只依据文献，补充内容会被拒绝）、source-first（文献优先，推断/补充需单列）、open（允许文献外补充与建议）。',
      'contextScope 只表示建议的阅读起点，不改变工具/权限：page=当前页/这段/图表等页内指示；document=全文/方法/证据/论证或不确定；cross=多篇比较/综述/这几篇。',
      '只输出一行 JSON：',
      '{"mode":"only-source|source-first|open","reason":"不超过30字理由","contextScope":"page|document|cross","search":{"need":"yes|no|optional","reason":"不超过30字","queries":["1-3个短检索词"],"freshness":"any|week|month|year"}}',
      '规则：联网不可用时不要输出 search；检索建议不是硬限制，无法判断时给 optional；不要用记忆代替可检索的外部事实，也不要因为问题看起来常见就默认不检索；queries 用短检索词，可用 site:、after: 等搜索语法收紧官方/学术来源；不得输出其它内容。'
    ].join('');
    const user = '问题：' + question.slice(0, 800) + '\n' +
      '信号：文献指向=' + flag('pointsToLiterature') +
      '；要求文献外内容=' + flag('asksExternal') +
      '；要求建议/写作=' + flag('asksAdvice') +
      '；有文献上下文=' + flag('hasDocumentContext') +
      '；有项目上下文=' + flag('hasProjectContext') +
      '；用户显式只用文献=' + flag('explicitOnlySource') +
      '；用户显式允许补充=' + flag('explicitOpen') +
      '；联网可用=' + (webAvailable ? '是' : '否');
    let answer = '';
    try {
      const result = await computeCompletion(options.store, options.secrets, system, user, {
        disableThinking: true,
        jsonObject: true,
        task: 'agent.answer-mode'
      });
      answer = typeof result.answer === 'string' ? result.answer : '';
    } catch (error) {
      return reply.code(503).send({
        error: 'model_unavailable',
        message: error instanceof Error ? error.message : '没有可用的计算模型'
      });
    }
    const parsedOutput = parseAnswerModeRouteOutput(answer, webAvailable);
    if (!parsedOutput) return reply.code(502).send({ error: 'bad_model_output', message: '无法解析回答模式判定' });
    return { ok: true, ...parsedOutput };
  });

  app.post(API_PREFIX + '/agent/scope/request', async (request, reply) => {
    const body = (request.body ?? {}) as Partial<AgentScopeRequest> & { internal?: unknown };
    if (typeof body.agentName !== 'string' || !body.agentName.trim()) {
      return badRequest(reply, 'agentName 必须是字符串');
    }
    try {
      let locator = body.locator as ScopeLocator | undefined;
      if (locator?.kind === 'section') {
        const documentId = Array.isArray(body.documentIds) ? body.documentIds.find((id): id is string => typeof id === 'string') : undefined;
        if (!documentId) return badRequest(reply, 'section locator 需要 documentIds 指定文献');
        const title = locator.title;
        let resolved: { title: string; page: number; endPage: number; resolvedBy: 'structure' | 'blocks'; confidence: 'high' } | null = null;
        const sections = await options.store.getStructure(documentId);
        if (Array.isArray(sections)) {
          const found = sections.find((section) => typeof (section as { title?: unknown }).title === 'string' && (section as { title: string }).title === title) as { title: string; page?: number; endPage?: number } | undefined;
          if (found) resolved = { title: found.title, page: Math.max(1, found.page ?? 1), endPage: Math.max(found.page ?? 1, found.endPage ?? found.page ?? 1), resolvedBy: 'structure', confidence: 'high' };
        }
        if (!resolved) {
          try {
            const blocks = await options.store.getDocumentBlocks(documentId);
            const found = blocks.sections.find((section) => section.title === title);
            if (found) resolved = { title: found.title, page: Math.max(1, found.pageStart), endPage: Math.max(found.pageStart, found.pageEnd), resolvedBy: 'blocks', confidence: 'high' };
          } catch {
            // 结构不可用时继续走检索 fallback。
          }
        }
        if (!resolved) {
          const hits = searchLibrary(options.store, title, ['chunk', 'annotation', 'note']).filter((hit) => hit.documentId === documentId && typeof hit.page === 'number');
          if (hits.length > 0) {
            const pages = hits.map((hit) => hit.page as number);
            resolved = { title, page: Math.min(...pages), endPage: Math.min(...pages), resolvedBy: 'structure', confidence: 'high' };
            // 检索只能定位标题命中页，无法可靠给出章节终点：标低置信度，交给授权 UI 确认。
            locator = { kind: 'section', title, startPage: Math.min(...pages), endPage: Math.min(...pages), resolvedBy: 'search', confidence: 'low' };
          }
        }
        if (!resolved) return badRequest(reply, '未找到指定章节；请改用 pages 或 selection locator');
        if (!locator || locator.kind !== 'section' || locator.resolvedBy !== 'search') {
          locator = { kind: 'section', title: resolved.title, startPage: resolved.page, endPage: resolved.endPage, resolvedBy: resolved.resolvedBy, confidence: resolved.confidence };
        }
      }
      const caps: AgentCap[] = Array.isArray(body.caps) ? body.caps : ['read'];
      // 内置助手（勘读自己托管的 PI）的只读请求自动授予：用户不必为“看一眼当前文献”再点一次批准。
      // 写/整理（caps 含 write 或 organize）与外部 MCP 应用一律仍走 pending，由用户在勘读里确认。
      const internalReadOnly = body.internal === true && caps.length > 0 && caps.every((cap) => cap === 'read');
      const requested: AgentScopeRequest = {
        agentName: body.agentName,
        projectId: typeof body.projectId === 'string' ? body.projectId : null,
        documentIds: Array.isArray(body.documentIds) ? body.documentIds.filter((id): id is string => typeof id === 'string') : [],
        page: typeof body.page === 'number' ? body.page : null,
        pageEnd: typeof body.pageEnd === 'number' ? body.pageEnd : null,
        locator,
        anchorQuote: typeof body.anchorQuote === 'string' ? body.anchorQuote : '',
        anchorRects: typeof body.anchorRects === 'string' ? body.anchorRects : '',
        selection: typeof body.selection === 'string' ? body.selection : '',
        caps,
      };
      const scope = internalReadOnly ? scopes.request(requested) : scopes.requestPending(requested);
      return { status: scope.status, requestId: scope.id, scope };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建 scope 失败');
    }
  });

  app.get(API_PREFIX + '/agent/grants', async () => ({ grants: scopes.list() }));

  /**
   * 远端识别确认（策略 B1）：MinerU / 视觉模型会外发页面图像，助手调用 compute.ocr 时
   * 立即登记 pending 并返回「需要确认」，不再占用宿主的 MCP 工具超时；
   * 用户批准后由这里启动后台识别，完成后再供助手读取。
   */
  app.get(API_PREFIX + '/agent/ocr-requests', async (request) => {
    const query = request.query as { agent?: string };
    const agentName = typeof query.agent === 'string' ? query.agent.trim() : '';
    return { requests: agentOcrApprovals.list(agentName || undefined) };
  });

  app.post(API_PREFIX + '/agent/ocr-requests/:id/approve', async (request, reply) => {
    const params = request.params as { id?: string };
    const id = typeof params.id === 'string' ? params.id : '';
    if (!id) return badRequest(reply, 'id 必须是字符串');
    const decided = agentOcrApprovals.decide(id, 'approved');
    if (!decided) return reply.code(404).send({ error: 'not_found', message: '识别请求不存在或已被处理' });
    // 批准即启动后台识别：工具调用早已返回，不依赖任何 MCP 工具超时。
    beginApprovedOcr(options.store, options.secrets, id);
    return { request: agentOcrApprovals.get(id) ?? decided };
  });

  app.post(API_PREFIX + '/agent/ocr-requests/:id/deny', async (request, reply) => {
    const params = request.params as { id?: string };
    const id = typeof params.id === 'string' ? params.id : '';
    if (!id) return badRequest(reply, 'id 必须是字符串');
    const decided = agentOcrApprovals.decide(id, 'denied');
    if (!decided) return reply.code(404).send({ error: 'not_found', message: '识别请求不存在或已被处理' });
    return { request: decided };
  });

  /** 外部 MCP 客户端取消工具调用时，取消它尚未确认的识别请求（由 bridge 转发）。 */
  app.post(API_PREFIX + '/agent/ocr-requests/cancel', async (request, reply) => {
    const body = (request.body ?? {}) as { agentName?: unknown; documentId?: unknown };
    const agentName = typeof body.agentName === 'string' ? body.agentName.trim() : '';
    if (!agentName) return badRequest(reply, 'agentName 必须是字符串');
    const documentId = typeof body.documentId === 'string' ? body.documentId.trim() : undefined;
    return { cancelled: agentOcrApprovals.cancelForAgent(agentName, documentId || undefined) };
  });

  app.post(API_PREFIX + '/agent/grants/:id/approve', async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id) return badRequest(reply, 'id 必须是字符串');
    const grant = scopes.list().find((item) => item.id === params.id);
    if (!grant) return reply.code(404).send({ error: 'not_found', message: 'grant not found' });
    const body = (request.body ?? {}) as { caps?: unknown };
    const caps = Array.isArray(body.caps) ? body.caps.filter((cap): cap is string => typeof cap === 'string') : undefined;
    const approved = scopes.approve(grant.agentName, caps as never);
    return approved ? { grant: approved } : reply.code(404).send({ error: 'not_found', message: 'grant not found' });
  });


  app.get(API_PREFIX + '/agent/operations', async () => ({ operations: options.store.listAgentOperations(50) }));

  app.delete(API_PREFIX + '/agent/operations/:id', async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id) return badRequest(reply, 'id 必须是字符串');
    const deleted = options.store.deleteAgentOperation(params.id);
    if (!deleted) return reply.code(404).send({ error: 'not_found', message: 'operation not found' });
    return { ok: true, deleted: 1 };
  });

  app.delete(API_PREFIX + '/agent/operations', async () => ({
    ok: true,
    deleted: options.store.clearAgentOperations()
  }));


  app.post(API_PREFIX + '/agent/operations/:id/apply', async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id) return badRequest(reply, 'id 必须是字符串');
    try {
      return approvePendingChangeset(deps, params.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = message.split(':')[0]?.trim();
      return reply.code(errorStatus(code ?? 'core_error')).send({ error: code || 'core_error', message });
    }
  });

  app.post(API_PREFIX + '/agent/operations/:id/undo', async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id) return badRequest(reply, 'id 必须是字符串');
    const operation = options.store.getAgentOperation(params.id);
    if (!operation) return reply.code(404).send({ error: 'not_found', message: 'operation not found' });
    const agentName = String(operation.agentName ?? '');
    const active = scopes.get(agentName);
    const scope: AgentScope = active ?? {
      id: 'ui-undo',
      agentName,
      projectId: null,
      documentIds: [],
      page: null,
      pageEnd: null,
      locator: { kind: 'document' },
      anchorQuote: '',
      anchorRects: '',
      selection: '',
      caps: ['read', 'organize'],
      status: 'granted',
      created: new Date().toISOString(),
      expiresAt: null,
    };
    try {
      return { result: undoOperation(deps, scope, params.id) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = message.split(':')[0]?.trim();
      return reply.code(errorStatus(code ?? 'core_error')).send({ error: code || 'core_error', message });
    }
  });

  app.post(API_PREFIX + '/agent/grants/:id/revoke', async (request, reply) => {
    const params = request.params as { id?: string };
    if (!params.id) return badRequest(reply, 'id 必须是字符串');
    return { revoked: scopes.revokeById(params.id) };
  });

  app.get(API_PREFIX + '/agent/scope', async (request, reply) => {
    const query = request.query as { agent?: string };
    if (typeof query.agent !== 'string' || !query.agent.trim()) return badRequest(reply, 'agent 必须是字符串');
    // 返回 pending，供 bridge 的 scope.request 轮询并在批准后自动继续；
    // capabilities / 工具执行仍用 scopes.get()，只接受 granted。
    const scope = scopes.current(query.agent);
    if (!scope) return { scope: null, readingPosition: null };
    // 当前阅读位置：scope 只覆盖一篇文献时直接读 `documents.current_page`（阅读器换页即时落库），
    // 不新增状态、不加迁移；多篇或全库 scope 没有唯一「当前页」，返回 null。
    let readingPosition: { documentId: string; page: number; title: string } | null = null;
    if (scope.status === 'granted' && scope.documentIds.length === 1) {
      const document = options.store.getDocument(scope.documentIds[0]!);
      if (document) {
        readingPosition = {
          documentId: document.id,
          page: document.currentPage,
          title: document.name
        };
      }
    }
    return { scope, readingPosition };
  });

  app.post(API_PREFIX + '/agent/scope/revoke', async (request, reply) => {
    const body = (request.body ?? {}) as { agentName?: unknown };
    if (typeof body.agentName !== 'string' || !body.agentName.trim()) return badRequest(reply, 'agentName 必须是字符串');
    return { revoked: scopes.revoke(body.agentName) };
  });

  app.get(API_PREFIX + '/agent/capabilities', async (request, reply) => {
    const query = request.query as { agent?: string };
    if (typeof query.agent !== 'string' || !query.agent.trim()) return badRequest(reply, 'agent 必须是字符串');
    const scope = scopes.get(query.agent);
    if (!scope) return reply.code(403).send({ error: 'scope_missing', message: 'No read scope for ' + query.agent });
    return { scope, capabilities: listCapabilities(scope) };
  });

  app.post(API_PREFIX + '/agent/tools', async (request, reply) => {
    const body = (request.body ?? {}) as {
      agentName?: unknown;
      tool?: unknown;
      action?: unknown;
      args?: unknown;
    };
    if (typeof body.agentName !== 'string' || !body.agentName.trim()) return badRequest(reply, 'agentName 必须是字符串');
    if (typeof body.tool !== 'string' || typeof body.action !== 'string') return badRequest(reply, 'tool/action 必须是字符串');
    const scope = scopes.get(body.agentName);
    if (!scope) return reply.code(403).send({ error: 'scope_missing', message: 'No read scope for ' + body.agentName });
    const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? body.args as Record<string, unknown> : {};
    const result = await runAgentTool(deps, scope, body.tool, body.action, args);
    if (!result.ok) return reply.code(errorStatus(result.error.code)).send({ error: result.error.code, message: result.error.message });
    return result;
  });

  /**
   * 按需解析聊天附件里的 PDF：只有模型调用 `files.read` 到 .pdf 时才触发，
   * 不做上传期预处理。单次最多 20 页 / 6 万字符，超出返回 nextPage 让模型续读。
   */
  app.post(API_PREFIX + '/agent/pdf', async (request, reply) => {
    const body = (request.body ?? {}) as {
      agentName?: unknown;
      attachmentId?: unknown;
      page?: unknown;
      pageEnd?: unknown;
      maxChars?: unknown;
    };
    if (typeof body.agentName !== 'string' || !body.agentName.trim()) return badRequest(reply, 'agentName 必须是字符串');
    if (typeof body.attachmentId !== 'string' || !body.attachmentId.trim()) return badRequest(reply, 'attachmentId 必须是字符串');
    const scope = scopes.get(body.agentName);
    if (!scope) return reply.code(403).send({ error: 'scope_missing', message: 'No read scope for ' + body.agentName });
    if (!scope.caps.includes('read')) return reply.code(403).send({ error: 'cap_missing', message: 'read cap required' });
    const file = readChatAttachmentFile(options.store.dataDir, body.attachmentId.trim());
    if (!file) return reply.code(404).send({ error: 'not_found', message: '附件不存在' });
    if (!/\.pdf$/i.test(file.fileName)) return badRequest(reply, '该附件不是 PDF');
    const requestedPage = typeof body.page === 'number' && Number.isFinite(body.page) ? Math.max(1, Math.floor(body.page)) : 1;
    const requestedEnd = typeof body.pageEnd === 'number' && Number.isFinite(body.pageEnd) ? Math.floor(body.pageEnd) : requestedPage;
    const maxPages = 20;
    const maxChars = Math.max(1000, Math.min(120_000, typeof body.maxChars === 'number' && Number.isFinite(body.maxChars) ? Math.floor(body.maxChars) : 60_000));
    try {
      const parsed = await parsePdfOffMainThread(file.bytes, { signal: AbortSignal.timeout(60_000) });
      const startPage = Math.min(requestedPage, Math.max(1, parsed.pages));
      const endPage = Math.max(startPage, Math.min(requestedEnd, startPage + maxPages - 1, Math.max(1, parsed.pages)));
      const byPage = new Map<number, string>();
      for (const chunk of parsed.chunks) byPage.set(chunk.page, `${byPage.get(chunk.page) ?? ''}${chunk.text}\n`);
      const pages: Array<{ page: number; text: string; hasTextLayer: boolean }> = [];
      const noTextPages: number[] = [];
      let chars = 0;
      let truncated: 'chars' | null = null;
      for (let page = startPage; page <= endPage; page += 1) {
        const text = byPage.get(page) ?? '';
        pages.push({ page, text, hasTextLayer: isUsableTextLayer(text) });
        if (!isUsableTextLayer(text)) noTextPages.push(page);
        chars += text.length;
        if (chars > maxChars) {
          truncated = 'chars';
          break;
        }
      }
      const nextPage = truncated === 'chars' ? pages[pages.length - 1]!.page + 1 : endPage < parsed.pages ? endPage + 1 : null;
      return {
        attachmentId: body.attachmentId.trim(),
        fileName: file.fileName,
        totalPages: parsed.pages,
        startPage,
        endPage: pages[pages.length - 1]?.page ?? startPage,
        truncated: truncated ?? (endPage < parsed.pages ? 'pages' : null),
        nextPage,
        chars,
        pages,
        noTextPages
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = /abort|timeout/i.test(message) ? 'pdf_timeout' : 'pdf_parse_failed';
      return reply.code(errorStatus(code)).send({ error: code, message });
    }
  });

  /**
   * 附件 OCR（扫描版 PDF / 图片）：只走本机 Tesseract，离线、不外发。
   * 语言包缺失直接返回 local_ocr_unavailable（不自动联网下载）；单次最多 8 页。
   */
  app.post(API_PREFIX + '/agent/ocr-attachment', async (request, reply) => {
    const body = (request.body ?? {}) as {
      agentName?: unknown;
      attachmentId?: unknown;
      page?: unknown;
      pageEnd?: unknown;
    };
    if (typeof body.agentName !== 'string' || !body.agentName.trim()) return badRequest(reply, 'agentName 必须是字符串');
    if (typeof body.attachmentId !== 'string' || !body.attachmentId.trim()) return badRequest(reply, 'attachmentId 必须是字符串');
    const scope = scopes.get(body.agentName);
    if (!scope) return reply.code(403).send({ error: 'scope_missing', message: 'No read scope for ' + body.agentName });
    if (!scope.caps.includes('read')) return reply.code(403).send({ error: 'cap_missing', message: 'read cap required' });
    const file = readChatAttachmentFile(options.store.dataDir, body.attachmentId.trim());
    if (!file) return reply.code(404).send({ error: 'not_found', message: '附件不存在' });
    const ext = (file.fileName.toLowerCase().match(/\.[a-z0-9]+$/) ?? [''])[0];
    const isPdf = ext === '.pdf';
    const isImage = ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp';
    if (!isPdf && !isImage) return badRequest(reply, '只有 PDF 或图片附件需要 OCR');
    try {
      await ensureOcrLanguageData(options.store);
    } catch (error) {
      return reply.code(422).send({
        error: 'local_ocr_unavailable',
        message: error instanceof Error ? error.message : '本机 OCR 语言包尚未就绪；请在设置里下载识别语言包。'
      });
    }
    const maxPages = 8;
    const requestedPage = typeof body.page === 'number' && Number.isFinite(body.page) ? Math.max(1, Math.floor(body.page)) : 1;
    const requestedEnd = typeof body.pageEnd === 'number' && Number.isFinite(body.pageEnd) ? Math.floor(body.pageEnd) : requestedPage;
    try {
      if (isPdf) {
        const pdf = await PDFDocument.load(file.bytes, { ignoreEncryption: true });
        const total = Math.max(1, pdf.getPageCount());
        const start = Math.min(requestedPage, total);
        const end = Math.min(Math.max(start, requestedEnd), start + maxPages - 1, total);
        const pages: Array<{ page: number; text: string; chars: number }> = [];
        for (let page = start; page <= end; page += 1) {
          const rendered = await renderPageOffMainThread({
            pdfPath: file.filePath,
            page,
            scale: 2,
            maxScale: RENDER_LIMITS.ocr.maxScale,
            maxLongEdge: RENDER_LIMITS.ocr.maxLongEdge,
            minScale: 1
          });
          const recognized = await recognizeAttachmentImage(options.store, rendered.png, AbortSignal.timeout(120_000));
          pages.push({ page, text: recognized.text, chars: recognized.text.length });
        }
        return {
          attachmentId: body.attachmentId.trim(),
          fileName: file.fileName,
          mode: 'local',
          engine: 'tesseract.js',
          totalPages: total,
          startPage: start,
          endPage: pages[pages.length - 1]?.page ?? start,
          truncated: end < total ? 'pages' : null,
          nextPage: end < total ? end + 1 : null,
          pages
        };
      }
      const recognized = await recognizeAttachmentImage(options.store, file.bytes, AbortSignal.timeout(120_000));
      return {
        attachmentId: body.attachmentId.trim(),
        fileName: file.fileName,
        mode: 'local',
        engine: 'local-image',
        totalPages: 1,
        startPage: 1,
        endPage: 1,
        truncated: null,
        nextPage: null,
        pages: [{ page: 1, text: recognized.text, chars: recognized.text.length }]
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = /abort|timeout/i.test(message) ? 'ocr_timeout' : 'ocr_failed';
      return reply.code(errorStatus(code)).send({ error: code, message });
    }
  });

  /**
   * 自动批准模式的权限预判：只看用户自己发送的消息与结构化权限信息。
   * 判定不可用/输出异常一律回退 review，由用户最终裁决；绝不因模型失败自动放行。
   */
  app.post(`${API_PREFIX}/agent/permission/evaluate`, async (request) => {
    const input = normalizeAgentPermissionInput(request.body);
    if (!input) return { ok: false, decision: 'review', reason: '权限请求信息不完整，无法自动判断，请人工审批。' };
    const prompt = buildAgentPermissionPrompt(input);
    try {
      const result = await computeCompletion(
        options.store,
        options.secrets,
        prompt.system,
        prompt.user,
        { disableThinking: true, jsonObject: true, task: 'agent.permission' }
      );
      return parseAgentPermissionEvaluation(result.answer);
    } catch {
      return { ok: false, decision: 'review', reason: '自动判定所需模型不可用，已改为人工审批。' };
    }
  });
}
