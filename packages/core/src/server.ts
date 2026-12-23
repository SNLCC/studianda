import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import {
  API_ERROR_CODES,
  API_PREFIX,
  API_VERSION,
  APP_NAME,
  TOKEN_HEADER,
  type ClearUserDataResult,
  type CreateAnnotationLinkInput,
  type FileHealthReport,
  type HealthResponse,
  type MaintenanceStatus,
  type OutlineResult,
} from '@studianda/shared';
import { listBackups } from './backup.js';
import { registerAgentRoutes } from './server/agent-routes.js';
import { registerAgentTaskRoutes } from './server/agent-task-routes.js';
import { registerStructureRoutes } from './server/structure-routes.js';
import { registerArgumentRoutes } from './server/argument-routes.js';
import { createStructureService } from './structure-model/service.js';
import { createArgumentService } from './argument-model/service.js';
import { createModelInfer } from './structure-model/infer.js';
import type { InferFn } from './structure-model/infer.js';
import { registerWebSearchRoutes } from './server/web-search-routes.js';
import { registerBackupRoutes } from './server/backup-routes.js';
import { registerNoteAssetRoutes } from './server/note-assets-routes.js';
import { registerDocumentNotesRoute, registerNotesRoutes } from './server/notes-routes.js';
import { registerDocumentImportRoutes } from './server/document-import-routes.js';
import { registerDocumentManageRoutes } from './server/document-manage-routes.js';
import { registerMetadataEnrichRoutes } from './server/metadata-enrich-routes.js';
import { registerBookmarkRoutes } from './server/bookmark-routes.js';
import { registerSubmissionRoutes } from './server/submission-routes.js';
import { registerTodoRoutes } from './server/todos-routes.js';
import { registerWritingRoutes } from './server/writing-routes.js';
import { registerCitationRoutes } from './server/citation-routes.js';
import { registerCitationStyleRoutes } from './server/citation-style-routes.js';
import { registerStoredCitationStyles } from './server/citation-style-store.js';
import { registerWordAddinRoutes } from './server/word-addin-routes.js';
import { registerTypesetRoutes } from './server/typeset-routes.js';
import { registerTypesetTemplateRoutes } from './server/typeset-template-routes.js';
import { registerTypesetProfileRoutes } from './server/typeset-profile-routes.js';
import { registerChatAttachmentRoutes } from './server/chat-attachment-routes.js';
import { registerChatHistoryRoutes } from './server/chat-history-routes.js';
import { registerWordAddinActionRoutes } from './server/word-addin-action-routes.js';
import { registerDashboardRoutes } from './server/dashboard-routes.js';
import { DocumentRequestRegistry } from './server/document-request-registry.js';
import { registerDocumentPageRoutes, registerDocumentExportRoutes } from './server/document-pages-routes.js';
import { registerDocumentStructureRoutes } from './server/document-structure-routes.js';
import { registerLibraryRoutes } from './server/library-routes.js';
import { registerReferenceGraphRoutes } from './server/reference-graph-routes.js';
import { registerSettingsRoutes, registerSettingsUpdateRoutes } from './server/settings-routes.js';
import { registerModelRoutes } from './server/model-routes.js';
import { registerZoteroRoutes } from './server/zotero-routes.js';
import { sendJsonMaybeGzip } from './server/json-response.js';
import { registerOcrRoutes } from './server/ocr-routes.js';
import { registerTranslationRoutes } from './server/translation-routes.js';
import { registerSafetyRoutes } from './server/safety-routes.js';
import { readComputeConfig, saveComputeConfig } from './compute-config.js';
import { TranslationService } from './translation-service.js';
import {
  createDiagnosticsPackage,
  generateDiagnostics,
  listDiagnosticsPackages,
  recoverPreviousSession
} from './diagnostics.js';
import { appendErrorLog, redactSensitive } from './error-log.js';
import { searchLibrary, searchLibraryDocuments } from './library-search.js';
import {
  ParsingConfigError,
  checkParsingService,
  getParsingConfig,
  saveParsingConfig
} from './parsing-config.js';
import { downloadOcrLanguages, ocrLanguageStatus } from './ocr-languages.js';
import type { SecretStore } from './secrets.js';
import { AttachmentChangedError, type Store } from './store.js';

export interface ServerOptions {
  token: string;
  version: string;
  store: Store;
  secrets: SecretStore;
  isClosing?: () => boolean;
  /** 网页抓取域名解析（测试注入，默认系统 DNS）。 */
  webSearchResolver?: (host: string) => Promise<string[]>;
  /** 测试注入：写作助手的模型推断；生产用 secrets + 模型设置创建默认推断。 */
  writingInfer?: InferFn;
}

import { badRequest, notFound } from './server/http.js';

/** 允许的 Host 主机名：本机回环名 + Fastify inject/测试用的 testserver。 */
const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'testserver']);
/** 允许页面来源的本机主机名（开发时 vite 在 localhost:5173）。 */
const LOCAL_ORIGIN_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/** 从 Host 头取主机名：去掉端口；IPv6 支持 `[::1]:8765` 与裸 `::1`。 */
function hostnameOfHostHeader(value: string | undefined): string {
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end > 0 ? raw.slice(1, end) : '';
  }
  const colon = raw.lastIndexOf(':');
  // 只有一个冒号才当"主机:端口"；多个冒号是裸 IPv6 地址。
  if (colon >= 0 && raw.indexOf(':') === colon) return raw.slice(0, colon);
  return raw;
}

/**
 * Origin 是否来自本应用页面。
 *
 * - `null`：Electron 生产页面来自 file://，Chromium 对 fetch 会发 `Origin: null`；
 * - `file://...`：部分环境直接给完整 file URL；
 * - `app://studianda`：自定义协议的备用来源；
 * - `http://localhost|127.0.0.1|[::1]:<port>`：开发时 renderer（vite 5173 / 任意本机端口）。
 */
function isAllowedOrigin(value: string): boolean {
  const origin = value.trim();
  if (!origin) return true;
  if (origin === 'null') return true;
  if (origin === 'app://studianda') return true;
  if (origin.startsWith('file://')) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  return LOCAL_ORIGIN_HOSTS.has(host);
}

export function buildServer(options: ServerOptions): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024 });
  // 维护状态里的运行时长：进程启动即记录，只用于展示，不持久化。
  const startedAt = Date.now();
  // 进行中的请求按文献登记：彻底删除文献之前先取消这些请求，避免后台任务继续
  // 读写已删除的数据。每实例一张表：本机区域 OCR 后台任务登记，purge 与清空数据两处消费，
  // 因此不能做成模块级单例（会跨 server 实例泄漏）。
  const documentRequests = new DocumentRequestRegistry();
  const translationService = new TranslationService(options.store, options.secrets, documentRequests);
  // 结构拆解：页面与 agent 工具共用同一个服务实例（任务表与并发闸都在实例内）。
  const structureService = createStructureService({
    store: options.store,
    infer: createModelInfer(options.store, options.secrets)
  });
  // 论证建模 P1（探索性最小切片）：实例层抽取任务；页面与路由共用同一实例；不接入 agent。
  const argumentService = createArgumentService({ store: options.store, infer: createModelInfer(options.store, options.secrets) });
  // 崩溃恢复：上次进程异常退出时补一条 previous_session_unfinished 诊断标记
  // （最近 7 天内已有则不重复写），并把遗留的 running 任务按 error 计入诊断统计。
  // 只读诊断语义：不改写任务表；正常启动时这里是空操作。
  recoverPreviousSession(options.store);
  // 关停清理：全仓此前没有任何 `onClose` 接线（grep 确认），这是唯一一处，不新开第二个
  // 清理 hook。顺序按"共享中止通道 → 准入锁 → 任务状态"分层：
  // 1) 先 abort 在途请求：abort 只是发停止信号，让在途请求/后台 run 的 finally 收尾
  //    （释放锁、落库）仍可正常执行；它是 chat / 翻译单页 / 全书摘要 / 区域 OCR 后台任务
  //    四处共用的唯一中止通道；
  // 2) 再 close 轮次锁：拒绝后续 begin，是"不再接新轮次"的最后一道门；
  // 3) 最后 close 全书摘要运行器：中止它自己的 controller 并清空 job 表，让恢复中的 run
  //    因身份比较/closed 而放弃回写。三者都同步、不 await、各自容错：单个失败只记日志，
  //    不能阻断 app.close()。store 由调用方（index.ts shutdown / 测试 teardown）在
  //    app.close() 之后关闭，不并入这里。
  app.addHook('onClose', async () => {
    try {
      documentRequests.abortAll();
    } catch (error) {
      console.error('[core] onClose abortAll failed:', error instanceof Error ? error.message : error);
    }
  });
  void app.register(multipart, {
    limits: {
      files: 1,
      // 技术安全上限，远高于提醒阈值；普通文件不会被这里拒绝。
      fileSize: 4 * 1024 * 1024 * 1024
    }
  });
  registerBackupRoutes(app, options.store);
  registerOcrRoutes(app, {
    store: options.store,
    secrets: options.secrets,
    // 区域 OCR 后台任务也是「文档级在途任务」：必须按文献登记，purge 时才能中止。
    documentRequests
  });

  app.addHook('onRequest', async (request, reply) => {
    // 安全边界：
    // 1) Host 必须是本机名字符串，防 DNS rebinding / 跨站访问本机服务；
    // 2) 有 Origin 时必须来自本应用页面：Electron 生产页面是 file://（Chromium 常发
    //    `Origin: null`）或 app://studianda，开发时 renderer 在 http://localhost:<port>。
    // 顺序：先校验 Host/Origin，再设 CORS 头，最后才是预检 204 与 token 校验。
    const host = hostnameOfHostHeader(request.headers.host);
    if (!ALLOWED_HOSTS.has(host)) {
      return reply.code(403).send({ error: API_ERROR_CODES.forbidden, message: 'Invalid host' });
    }
    const origin =
      typeof request.headers.origin === 'string' ? request.headers.origin : '';
    if (origin && !isAllowedOrigin(origin)) {
      return reply.code(403).send({ error: API_ERROR_CODES.forbidden, message: 'Invalid origin' });
    }
    // CORS 只对浏览器有意义：有合法 Origin 时**回显该 Origin**（不能用 *，
    // 否则任意站点都能读到本机接口的响应），无 Origin 的本机进程/curl 请求不需要 CORS 头。
    if (origin) {
      reply.header('access-control-allow-origin', origin);
      reply.header('vary', 'origin');
    }
    reply.header('access-control-allow-headers', `${TOKEN_HEADER}, content-type, range`);
    reply.header('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    reply.header('access-control-expose-headers', 'content-range, content-length, accept-ranges');
    if (request.method === 'OPTIONS') return reply.code(204).send();
    // 仅 SSE 允许 query token（EventSource 不能自定义 header）：笔记变更事件。
    const urlPath = String(request.url ?? '').split('?')[0];
    const isSseEvents = request.method === 'GET' && urlPath === `${API_PREFIX}/notes/events`;
    const headerToken = request.headers[TOKEN_HEADER];
    let token: string | null = typeof headerToken === 'string' ? headerToken : null;
    if (isSseEvents && !token) {
      try {
        token = new URL(String(request.url ?? ''), 'http://127.0.0.1').searchParams.get('token');
      } catch {
        token = null;
      }
    }
    if (token !== options.token) {
      return reply.code(401).send({ error: API_ERROR_CODES.unauthorized });
    }
  });

  app.setErrorHandler((error, request, reply) => {
    const summary = error instanceof Error ? error.message : String(error);
    console.error('[core] request failed:', redactSensitive(summary));
    // 日志上下文走白名单：只留 method + 去掉查询串的 route（避免 token 进日志）；
    // requestId 沿用 Fastify 的 request.id，便于在设置页按 ID 检索这次失败请求。
    const requestId = typeof request.id === 'string' ? request.id : '';
    appendErrorLog(
      options.store.dataDir,
      { method: request.method, route: request.url },
      error,
      requestId
    );
    if (requestId) void reply.header('x-request-id', requestId);
    const message = summary;
    // Zotero 本机附件被外部替换：索引指向旧文件，必须让用户重新连接（返回 409）。
    if (error instanceof AttachmentChangedError) {
      return reply.code(409).send({ error: API_ERROR_CODES.attachmentChanged, message: error.message });
    }
    void reply.code(500).send({ error: API_ERROR_CODES.internal, message });
  });

  app.get(`${API_PREFIX}/health`, async (): Promise<HealthResponse> => ({
    application: APP_NAME,
    version: options.version,
    api_version: API_VERSION,
    closing: options.isClosing?.() ?? false
  }));

  // 只读 Agent 路由（scope + 工具分发）：Phase 1 的 MCP bridge 使用。
  registerAgentRoutes(app, {
    store: options.store,
    version: options.version,
    secrets: options.secrets,
    translationService,
    structure: structureService
  });

  // 联网搜索：/web-search/config + /agent/web/* + /agent/turn-context。
  registerWebSearchRoutes(app, {
    store: options.store,
    secrets: options.secrets,
    ...(options.webSearchResolver ? { resolveHost: options.webSearchResolver } : {})
  });

  // 文献列表、单层文件夹、逻辑项目（文献分组）路由见 server/library-routes.ts。
  registerLibraryRoutes(app, { store: options.store });

  // 笔记/批注图片资源（note-assets）路由见 server/note-assets-routes.ts。
  registerNoteAssetRoutes(app, { store: options.store });

  // 全库引用关系图与反向链接见 server/reference-graph-routes.ts。
  registerReferenceGraphRoutes(app, { store: options.store });

  // 文献上传与导入任务路由见 server/document-import-routes.ts。
  registerDocumentImportRoutes(app, { store: options.store });
  // Zotero 连接/分类/条目/诊断/附件与批注导入路由见 server/zotero-routes.ts。
  registerZoteroRoutes(app, { store: options.store, secrets: options.secrets });

  app.get(`${API_PREFIX}/diagnostics`, async () =>
    generateDiagnostics(options.store, { name: APP_NAME, version: options.version })
  );

  // 文件健康检查：只 stat 文献文件是否存在，不读正文、不修改记录；缺失的可在文献列表里手动重连。
  app.post(`${API_PREFIX}/maintenance/rename-pdfs`, async () =>
    options.store.renameStoredPdfFiles()
  );

  app.get(`${API_PREFIX}/maintenance/file-health`, async (): Promise<FileHealthReport> => {
    const rows = options.store.documentHealth();
    const issues = rows
      .filter((row) => row.missing)
      .map((row) => ({ documentId: row.documentId, name: row.name, path: row.path }));
    return {
      checked: rows.length,
      ok: rows.length - issues.length,
      missing: issues.length,
      issues
    };
  });

  // 运维维护状态：只做 stat/目录计数，不读用户正文或 PDF。任何一步失败都给 0/空，不 500。
  app.get(`${API_PREFIX}/maintenance/status`, async (): Promise<MaintenanceStatus> => {
    const dataDir = options.store.dataDir;
    const sizeOf = (file: string): number => {
      try {
        const info = statSync(file);
        return info.isFile() ? info.size : 0;
      } catch {
        return 0;
      }
    };
    let diagnosticsCount = 0;
    try {
      const folder = path.join(dataDir, 'diagnostics');
      if (existsSync(folder)) {
        diagnosticsCount = readdirSync(folder).filter(
          (name) => name.startsWith('studianda-diagnostics-') && name.endsWith('.zip')
        ).length;
      }
    } catch {
      diagnosticsCount = 0;
    }
    let backups: ReturnType<typeof listBackups> = [];
    try {
      backups = listBackups(dataDir);
    } catch {
      backups = [];
    }
    return {
      version: options.version,
      data_dir: dataDir,
      database_bytes: sizeOf(path.join(dataDir, 'reader.sqlite3')),
      log_bytes:
        sizeOf(path.join(dataDir, 'application.log')) +
        sizeOf(path.join(dataDir, 'application.log.1')),
      diagnostics_count: diagnosticsCount,
      backups_count: backups.length,
      ...(backups[0]?.name ? { last_backup: backups[0].name } : {}),
      platform: process.platform,
      uptime_seconds: Math.max(0, Math.round((Date.now() - startedAt) / 1000)),
      // 当前 core 进程 PID；孤儿 core 进程守护尚未实现（不伪称已守护）。
      core_pid: process.pid
    };
  });

  // 诊断包：只含脱敏诊断报告 + 最近错误日志，不含 PDF/正文；最多保留 5 个。
  app.post(`${API_PREFIX}/maintenance/diagnostics`, async (_request, reply) => {
    try {
      return createDiagnosticsPackage(options.store, {
        name: APP_NAME,
        version: options.version
      });
    } catch (error) {
      return reply.code(500).send({
        error: API_ERROR_CODES.diagnosticsFailed,
        message: error instanceof Error ? error.message : '生成诊断包失败'
      });
    }
  });

  app.get(`${API_PREFIX}/maintenance/diagnostics`, async () =>
    listDiagnosticsPackages(options.store)
  );

  // 清空全部本地用户数据（合规整改 P1-6）：必须显式 `confirm: true`，避免误触/误调。
  // 只删用户内容（文献/笔记/批注/索引/缓存/备份/诊断包）；settings 与 secrets（Zotero 等本机服务凭据）保留。
  // 返回 shared 的 ClearUserDataResult。
  app.post(
    `${API_PREFIX}/maintenance/clear-user-data`,
    async (request, reply): Promise<ClearUserDataResult | FastifyReply> => {
      const body = request.body as { confirm?: unknown } | null | undefined;
      if (body?.confirm !== true) {
        return badRequest(reply, '清空数据需要显式确认（confirm: true）');
      }
      // 先取消所有进行中的文献请求：避免后台任务在删除后继续写回已删数据。
      documentRequests.abortAll();
      try {
        return options.store.clearUserData();
      } catch (error) {
        return reply.code(500).send({
          error: API_ERROR_CODES.internal,
          message: error instanceof Error ? error.message : '清空用户数据失败'
        });
      }
    }
  );

  app.get(`${API_PREFIX}/parsing/config`, async () =>
    getParsingConfig(options.store, options.secrets)
  );

  app.put(`${API_PREFIX}/parsing/config`, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    try {
      return saveParsingConfig(options.store, options.secrets, {
        mode: typeof body.mode === 'string' ? (body.mode as never) : undefined,
        mineru_online_model:
          body.mineru_online_model === 'vlm' || body.mineru_online_model === 'pipeline'
            ? body.mineru_online_model
            : undefined,
        allow_remote: typeof body.allow_remote === 'boolean' ? body.allow_remote : undefined,
        auto_ocr: typeof body.auto_ocr === 'boolean' ? body.auto_ocr : undefined,
        region_deepseek_ocr:
          typeof body.region_deepseek_ocr === 'boolean' ? body.region_deepseek_ocr : undefined,
        ocr_langs: Array.isArray(body.ocr_langs) ? (body.ocr_langs as string[]) : undefined,
        service_key: typeof body.service_key === 'string' ? body.service_key : undefined,
        clear_service_key: body.clear_service_key === true
      });
    } catch (error) {
      if (error instanceof ParsingConfigError) {
        return reply.code(error.status).send({ error: API_ERROR_CODES.badRequest, message: error.message });
      }
      return badRequest(reply, error instanceof Error ? error.message : '保存识别配置失败');
    }
  });

  // 本机识别只读自检：不发送页面内容、不写库、不发起网络探测。
  app.post(`${API_PREFIX}/parsing/check`, async () =>
    checkParsingService(options.store, options.secrets)
  );

  // 本机 Tesseract 语言包：只读目录/安装状态；下载必须显式 POST（不自动联网）。
  app.get(`${API_PREFIX}/parsing/ocr-languages`, async () =>
    ocrLanguageStatus(options.store)
  );

  app.post(`${API_PREFIX}/parsing/ocr-languages/download`, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const codes = Array.isArray(body.codes)
      ? body.codes.filter((code): code is string => typeof code === 'string')
      : [];
    try {
      return downloadOcrLanguages(options.store, codes);
    } catch (error) {
      return reply.code(400).send({
        error: API_ERROR_CODES.badRequest,
        message: error instanceof Error ? error.message : '下载语言包失败'
      });
    }
  });

  // 页数据/页文本/页图/缩略图见 server/document-pages-routes.ts。
  registerDocumentPageRoutes(app, { store: options.store, secrets: options.secrets });

  // 文献导出（Markdown / 批注 PDF）见 server/document-pages-routes.ts。
  registerDocumentExportRoutes(app, { store: options.store, secrets: options.secrets });

  // 文献元数据/排序/回收站/标签/重新连接见 server/document-manage-routes.ts。
  registerDocumentManageRoutes(app, {
    store: options.store,
    abortDocumentRequests: (id) => documentRequests.abort(id)
  });
  // 按 DOI 从 Crossref 补全题录（来源 network，用户显式触发）。
  registerMetadataEnrichRoutes(app, { store: options.store });

  app.get(`${API_PREFIX}/documents/:id/file`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const filePath = options.store.getDocumentPath(id);
    if (!filePath) return notFound(reply, '文档文件不存在');
    const size = statSync(filePath).size;
    const range = request.headers.range;
    reply.header('accept-ranges', 'bytes');
    reply.header('content-type', 'application/pdf');
    reply.header('content-disposition', 'inline');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match) {
        return reply.code(416).header('content-range', `bytes */${size}`).send();
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        return reply.code(416).header('content-range', `bytes */${size}`).send();
      }
      return reply
        .code(206)
        .header('content-range', `bytes ${start}-${end}/${size}`)
        .header('content-length', String(end - start + 1))
        .send(createReadStream(filePath, { start, end }));
    }
    return reply.header('content-length', String(size)).send(createReadStream(filePath));
  });

  app.get(`${API_PREFIX}/documents/:id/annotations`, async (request) => {
    const { id } = request.params as { id: string };
    const query = request.query as { trash?: string };
    return options.store.listAnnotations(id, query.trash === 'true' || query.trash === '1');
  });

  app.post(`${API_PREFIX}/annotations`, async (request, reply) => {
    const body = request.body as
      | {
          documentId?: unknown;
          page?: unknown;
          quote?: unknown;
          content?: unknown;
          rects?: unknown;
          color?: unknown;
          style?: unknown;
          origin?: unknown;
          segments?: unknown;
        }
      | null;
    if (!body || typeof body.documentId !== 'string' || typeof body.page !== 'number') {
      return badRequest(reply, '需要 documentId 与 page');
    }
    if (!options.store.getDocument(body.documentId)) return notFound(reply, '文档不存在');
    try {
      return options.store.createAnnotation({
        documentId: body.documentId,
        page: body.page,
        quote: typeof body.quote === 'string' ? body.quote : '',
        content: typeof body.content === 'string' ? body.content : '',
        rects: typeof body.rects === 'string' ? body.rects : '',
        color: typeof body.color === 'string' ? body.color : 'yellow',
        style: typeof body.style === 'string' ? body.style : 'highlight',
        // 用户把 AI 生成内容手动加为批注时，显式补标来源。
        origin: body.origin === 'ai' ? 'ai' : body.origin === 'user' ? 'user' : undefined,
        // 多段区间：传了就由 Store 严格校验并派生 page/rects/quote。
        segments: typeof body.segments === 'string' ? body.segments : undefined
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存批注失败');
    }
  });

  app.patch(`${API_PREFIX}/annotations/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      content?: unknown;
      quote?: unknown;
      color?: unknown;
      style?: unknown;
      origin?: unknown;
      segments?: unknown;
    };
    try {
      const annotation = options.store.updateAnnotation(id, {
        content: typeof body.content === 'string' ? body.content : undefined,
        quote: typeof body.quote === 'string' ? body.quote : undefined,
        color: typeof body.color === 'string' ? body.color : undefined,
        style: typeof body.style === 'string' ? body.style : undefined,
        origin: body.origin === 'ai' ? 'ai' : body.origin === 'user' ? 'user' : undefined,
        segments: typeof body.segments === 'string' ? body.segments : undefined
      });
      return annotation ?? notFound(reply, '批注不存在');
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存批注失败');
    }
  });

  // 合并两条批注：目标拿到全部原文区间，源批注软删除并留在回收站（可撤销）。
  app.post(`${API_PREFIX}/annotations/merge`, async (request, reply) => {
    const body = request.body as { targetId?: unknown; sourceId?: unknown } | null;
    if (
      !body ||
      typeof body.targetId !== 'string' ||
      typeof body.sourceId !== 'string' ||
      !body.targetId.trim() ||
      !body.sourceId.trim()
    ) {
      return badRequest(reply, '需要 targetId 与 sourceId');
    }
    try {
      return options.store.mergeAnnotations(body.targetId.trim(), body.sourceId.trim());
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '合并批注失败');
    }
  });

  // 撤销合并：只能撤销该目标最近一次合并（快照按顺序叠加，跳过会丢段）。
  app.post(`${API_PREFIX}/annotation-merges/:id/undo`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return options.store.undoAnnotationMerge(id);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '撤销合并失败');
    }
  });

  // 拆分多段批注：原批注保留第一段，其余每段成为独立批注。
  app.post(`${API_PREFIX}/annotations/:id/split`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return { annotations: options.store.splitAnnotation(id) };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '拆分批注失败');
    }
  });

  // 批注关系：同一篇文献里两条批注之间的对称边（相关/互相支持/观点对立/同一主题）。
  app.get(`${API_PREFIX}/documents/:id/annotation-links`, async (request) => {
    const { id } = request.params as { id: string };
    return { links: options.store.listAnnotationLinks(id) };
  });

  app.post(`${API_PREFIX}/annotation-links`, async (request, reply) => {
    const body = request.body as
      | { fromId?: unknown; toId?: unknown; kind?: unknown; note?: unknown }
      | null;
    if (
      !body ||
      typeof body.fromId !== 'string' ||
      typeof body.toId !== 'string' ||
      !body.fromId.trim() ||
      !body.toId.trim()
    ) {
      return badRequest(reply, '需要 fromId 与 toId');
    }
    try {
      const input: CreateAnnotationLinkInput = {
        fromId: body.fromId.trim(),
        toId: body.toId.trim(),
        kind:
          typeof body.kind === 'string'
            ? (body.kind as CreateAnnotationLinkInput['kind'])
            : undefined,
        note: typeof body.note === 'string' ? body.note : ''
      };
      return options.store.createAnnotationLink(input);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '建立关联失败');
    }
  });

  app.delete(`${API_PREFIX}/annotation-links/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      options.store.deleteAnnotationLink(id);
      return reply.code(204).send();
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '关联不存在');
    }
  });

  app.delete(`${API_PREFIX}/annotations/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    options.store.deleteAnnotation(id);
    return reply.code(204).send();
  });

  // 彻底删除批注（不可恢复）并回收其独占图片资源。
  app.delete(`${API_PREFIX}/annotations/:id/purge`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return options.store.purgeAnnotation(id);
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '批注不存在');
    }
  });

  // 从回收站恢复软删除的批注。
  app.post(`${API_PREFIX}/annotations/:id/restore`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      options.store.restoreAnnotation(id);
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : '恢复批注失败';
      if (message === '批注不存在') return notFound(reply, message);
      return badRequest(reply, message);
    }
  });

  // 页边书签（阅读界面专用）：随文献存在，不进检索/问答。
  registerBookmarkRoutes(app, { store: options.store });

  // 投稿台（本地工作流）：期刊、投稿、阶段、提醒与统计。
  registerSubmissionRoutes(app, { store: options.store });

  // 单篇文献的笔记清单（其余笔记路由见 server/notes-routes.ts）。
  registerDocumentNotesRoute(app, { store: options.store });

  app.get(`${API_PREFIX}/documents/:id/navigation`, async (request) => {
    const { id } = request.params as { id: string };
    return options.store.listNavigation(id);
  });

  app.post(`${API_PREFIX}/documents/:id/navigation/entries`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { nodes?: unknown; source?: unknown };
    if (!Array.isArray(body.nodes)) return badRequest(reply, '需要 nodes');
    if (
      body.source !== undefined &&
      body.source !== 'manual' &&
      body.source !== 'materialize'
    ) {
      return badRequest(reply, 'source 只能是 manual 或 materialize');
    }
    const nodes = body.nodes.filter(
      (node): node is { page: number; label: string } =>
        Boolean(node) &&
        typeof node === 'object' &&
        Number.isInteger((node as { page?: unknown }).page) &&
        typeof (node as { label?: unknown }).label === 'string'
    );
    try {
      // materialize：勾选启用时把 PDF 内置目录保存成本地副本；manual：用户编辑/手动添加后保存。
      return options.store.saveNavigation(
        id,
        nodes,
        body.source === 'materialize' ? 'materialized' : 'manual'
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存目录失败');
    }
  });

  app.get(`${API_PREFIX}/documents/:id/sections`, async (request) => {
    const { id } = request.params as { id: string };
    return options.store.listNavigation(id);
  });


  app.get(`${API_PREFIX}/documents/:id/outline`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const document = options.store.getDocument(id);
    if (!document) return notFound(reply, '文档不存在');
    const tree = await options.store.getStructure(id);
    const origins = [...new Set(tree.map((node) => node.origin).filter(Boolean))].sort();
    const message = !tree.length
      ? '这份文献没有可用的目录信息：可先用缩略图或页码跳转。'
      : origins.length === 1 && origins[0] === 'PDF 目录'
        ? '目录来自 PDF 自带书签。'
        : 'PDF 没有自带书签，目录由标题规则识别，可能不完整。';
    const result: OutlineResult = {
      sections: tree.slice(0, 500).map((node) => ({
        title: node.title,
        page: node.page,
        level: node.level,
        end_page: node.endPage,
        origin: node.origin
      })),
      total_pages: document.pages,
      origins,
      message
    };
    return result;
  });

  app.get(`${API_PREFIX}/documents/:id/navigation/status`, async (request) => {
    const { id } = request.params as { id: string };
    return options.store.navigationStatus(id);
  });

  // 目录预览：限制条数并带上截断标记与状态（GET /navigation 仍返回完整数组，兼容旧客户端）。
  app.get(`${API_PREFIX}/documents/:id/navigation/preview`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const nodes = options.store.listNavigation(id);
    const limit = 120;
    return {
      status: options.store.navigationStatus(id),
      nodes: nodes.slice(0, limit),
      nodes_truncated: nodes.length > limit,
      total_nodes: nodes.length
    };
  });

  // 「按目录页生成目录」预览：只解析目录页并估计页码偏移，不保存、不改现有目录。
  app.post(`${API_PREFIX}/documents/:id/navigation/toc-preview`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const body = (request.body ?? {}) as { toc_pages?: unknown };
    if (!Array.isArray(body.toc_pages) || body.toc_pages.length === 0) {
      return badRequest(reply, '需要 toc_pages（目录页页码数组，1 起）');
    }
    const pages = body.toc_pages.map((value) => Number(value));
    if (pages.some((page) => !Number.isInteger(page) || page < 1)) {
      return badRequest(reply, 'toc_pages 必须是正整数数组');
    }
    try {
      return await sendJsonMaybeGzip(
        request,
        reply,
        await options.store.previewTocNavigation(id, pages)
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '识别目录页失败');
    }
  });

  app.post(`${API_PREFIX}/documents/:id/navigation`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      rebuild?: unknown;
      enabled?: unknown;
      toc_pages?: unknown;
    };
    let tocPages: number[] | undefined;
    if (body.toc_pages !== undefined) {
      if (!Array.isArray(body.toc_pages)) return badRequest(reply, 'toc_pages 必须是数组');
      tocPages = body.toc_pages.map((value) => Number(value));
      if (tocPages.some((page) => !Number.isInteger(page) || page < 1)) {
        return badRequest(reply, 'toc_pages 必须是正整数数组');
      }
    }
    try {
      // 默认仍强制重建（旧客户端/「生成」按钮行为不变）；显式 rebuild=false 时已最新就不重算。
      const status = await options.store.buildNavigation(id, body.rebuild !== false, {
        ...(tocPages !== undefined ? { tocPages } : {})
      });
      // NavigationBuildInput：body.enabled 存在时，构建后按该值启用/停用并返回最新状态。
      if (typeof body.enabled === 'boolean') {
        return options.store.setNavigationEnabled(id, body.enabled);
      }
      return status;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '生成目录失败');
    }
  });

  // 目录启用开关（独立路由）。
  app.put(`${API_PREFIX}/documents/:id/navigation/enabled`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const body = (request.body ?? {}) as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') return badRequest(reply, 'enabled 必须是布尔值');
    try {
      return options.store.setNavigationEnabled(id, body.enabled);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '更新目录启用状态失败');
    }
  });

  // 结构/内容块/参考文献/章节/引文定位/页遮罩见 server/document-structure-routes.ts。
  registerDocumentStructureRoutes(app, { store: options.store, secrets: options.secrets });

  // 独立笔记（不含文献）：CRUD/回收站/批量操作/虚拟文件夹/标签，见 server/notes-routes.ts。
  registerNotesRoutes(app, { store: options.store });

  // 设置读取、密钥状态与增删路由见 server/settings-routes.ts。
  registerSafetyRoutes(app, { store: options.store, secrets: options.secrets });
  registerSettingsRoutes(app, { store: options.store, secrets: options.secrets });
  registerModelRoutes(app, { store: options.store, secrets: options.secrets });
  registerTranslationRoutes(app, {
    store: options.store,
    secrets: options.secrets,
    documentRequests,
    service: translationService
  });


  app.get(`${API_PREFIX}/compute/config`, async () => readComputeConfig(options.store, options.secrets));
  app.put(`${API_PREFIX}/compute/config`, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    try {
      return saveComputeConfig(options.store, options.secrets, {
        base_url: typeof body.base_url === 'string' ? body.base_url : undefined,
        model: typeof body.model === 'string' ? body.model : undefined,
        api_key: typeof body.api_key === 'string' ? body.api_key : undefined,
        clear_api_key: body.clear_api_key === true,
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存 compute 配置失败');
    }
  });

  app.get(`${API_PREFIX}/library-search`, async (request, reply) => {
    const query = request.query as { q?: string; types?: string };
    if (!query.q?.trim()) return badRequest(reply, '需要 q');
    const allowed = new Set(['document', 'tag', 'annotation', 'note', 'chunk']);
    const kinds = (query.types ?? '')
      .split(',')
      .filter((kind) => allowed.has(kind)) as Array<
      'document' | 'tag' | 'annotation' | 'note' | 'chunk'
    >;
    return searchLibrary(
      options.store,
      query.q,
      kinds.length > 0 ? kinds : ['document', 'tag', 'annotation', 'note', 'chunk']
    );
  });

  // 文献列表的搜索过滤：只返回命中的文献 id，不返回命中段落（界面直接过滤下方列表）。
  app.get(`${API_PREFIX}/library-search/documents`, async (request, reply) => {
    const query = request.query as { q?: string; types?: string };
    if (!query.q?.trim()) return badRequest(reply, '需要 q');
    const allowed = new Set(['document', 'tag', 'annotation', 'note', 'chunk']);
    const kinds = (query.types ?? '')
      .split(',')
      .filter((kind) => allowed.has(kind)) as Array<
      'document' | 'tag' | 'annotation' | 'note' | 'chunk'
    >;
    return searchLibraryDocuments(
      options.store,
      query.q,
      kinds.length > 0 ? kinds : ['document', 'tag', 'annotation', 'note', 'chunk']
    );
  });

  // 说明：原 GET/POST /search（项目/文内语义检索，含 retrieval/embedding/rerank）已随 AI 移除；
  // 按项目/文内检索待后续以词法方式（FTS/trigram）重建，不在本次实现。

  app.post(`${API_PREFIX}/migrate/legacy`, async (request, reply) => {
    const body = (request.body ?? {}) as { path?: unknown };
    if (typeof body.path !== 'string' || body.path.trim() === '') {
      return badRequest(reply, '需要旧版 data 目录路径');
    }
    try {
      return options.store.migrateLegacy(body.path.trim());
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '迁移失败');
    }
  });

  // 设置写入路由见 server/settings-routes.ts。

  registerSettingsUpdateRoutes(app, { store: options.store, secrets: options.secrets });

  // 工作台（默认首页）：每日学习统计与本地待办。
  // 注册在最后：route-order 基线按「已有路由顺序 + 末尾新增」比较，避免插入中段造成整体位移。
  registerDashboardRoutes(app, { store: options.store });
  registerTodoRoutes(app, { store: options.store });
  registerWritingRoutes(app, {
    store: options.store,
    secrets: options.secrets,
    version: options.version,
    ...(options.writingInfer ? { infer: options.writingInfer } : {})
  });
  registerStoredCitationStyles(options.store.dataDir);
  registerCitationRoutes(app, { store: options.store });
  registerCitationStyleRoutes(app, { store: options.store });
  registerWordAddinRoutes(app, { store: options.store });
  registerTypesetRoutes(app, { store: options.store });
  registerTypesetTemplateRoutes(app, { store: options.store });
  registerTypesetProfileRoutes(app, { store: options.store });
  registerChatAttachmentRoutes(app, { store: options.store });
  registerChatHistoryRoutes(app, { store: options.store });
  registerAgentTaskRoutes(app, { store: options.store });
  registerWordAddinActionRoutes(app, { store: options.store });
  registerStructureRoutes(app, { store: options.store, structure: structureService });
  registerArgumentRoutes(app, { store: options.store, argument: argumentService });

  return app;
}
