import type { AnnotationRecord, DocumentOcrStatus, LibrarySearchKind, NoteRecord } from '@studianda/shared';
import type { AgentDeps, AgentResult, AgentScope, AgentStore } from './types.js';
import type { UpdateAnnotationInput, UpdateNoteInput } from '@studianda/shared';
import { applyChangeset, buildChangeset, undoOperation } from './changeset.js';
import { normalizeQuote, quoteOverlaps, rectsOverlap } from './quote.js';
import { API_VERSION, APP_NAME, scanGeneratedContent } from '@studianda/shared';
import type { SafetyReviewResult } from '@studianda/shared';
import { locateLineRange } from './line-locate.js';
import { STRUCTURE_GUIDE } from './structure-guide.js';

export interface AgentOp {
  tool: string;
  action: string;
  capability: 'read' | 'write' | 'organize';
  /** 仅内置助手（pi / pi-workspace）可见、可调用的内部工具：不向外部 scope 的 capabilities 暴露。 */
  internal?: boolean;
  run(deps: AgentDeps, scope: AgentScope, args: Record<string, unknown>): Promise<unknown> | unknown;
}

function str(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function num(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function allowedDocumentIds(deps: AgentDeps, scope: AgentScope): Set<string> | null {
  if (scope.documentIds.length > 0) return new Set(scope.documentIds);
  if (scope.projectId) return new Set(deps.projectDocumentIds(scope.projectId));
  return null;
}

function requireWorkspace(deps: AgentDeps): NonNullable<AgentDeps['workspace']> {
  if (!deps.workspace) throw new Error('core_error: workspace data is not available');
  return deps.workspace;
}

/**
 * 写入前的内容安全拦截：AI 代写的笔记/批注命中「明确违法内容」规则后，先记录命中，
 * 再交给 Core 注入的复核回调做二次判定；只有 verdict === 'safe' 才允许写入。
 * 复核判违规、不可用、抛错或未接线（未注入回调）时一律拒绝写入（保守）。
 */
async function assertGeneratedContentAllowed(
  deps: AgentDeps,
  content: string,
  tool: 'notes' | 'annotations',
  action: 'create' | 'update'
): Promise<void> {
  const hit = scanGeneratedContent(content);
  if (!hit) return;
  try {
    deps.recordContentGuardHit?.(hit, tool, action);
  } catch {
    // 记录失败不影响拦截本身。
  }
  let review: SafetyReviewResult | null = null;
  if (deps.reviewGeneratedContent) {
    try {
      review = await deps.reviewGeneratedContent(content);
    } catch {
      review = null;
    }
  }
  if (review?.verdict === 'safe') return;
  const suffix =
    review?.verdict === 'unsafe'
      ? '（复核判定违规）'
      : review?.verdict === 'unavailable'
        ? '（复核不可用）'
        : '';
  throw new Error('content_blocked: 内容安全策略拦截（疑似' + hit.label + '），已拒绝写入' + suffix);
}

/** 项目、投稿、关系图等整库领域数据只在全库范围开放；文献范围只给单篇上下文。 */
function assertBroadWorkspace(scope: AgentScope): void {
  if (scope.documentIds.length > 0 || scope.projectId) {
    throw new Error('not_in_scope: whole-library data requires whole-library scope');
  }
}

function assertDocumentAllowed(deps: AgentDeps, scope: AgentScope, documentId: string): void {
  const locator = scope.locator;
  if (locator.kind === 'selection' && locator.documentId && locator.documentId !== documentId) {
    throw new Error('not_in_scope: document is outside the shared selection');
  }
  const allowed = allowedDocumentIds(deps, scope);
  if (allowed && !allowed.has(documentId)) {
    throw new Error('not_in_scope: document ' + documentId + ' is outside the shared scope');
  }
}

/** 该页正文现在的来源：native=PDF 原生文字层，ocr=已识别，user=用户校订，none=没文字层也没识别过。 */
type PageTextSource = 'native' | 'ocr' | 'user' | 'none';

/**
 * 给每页标注正文来源。工具结果必须能区分「这页识别过但没有文字」和「这页还没识别」：
 * 前者（origin='ocr'、正文为空）多为空白页/图版页，后者（none）多为扫描页——
 * 否则助手会把未识别的扫描页当成空页，或反过来反复识别已识别过的页。
 */
function pageTextSource(deps: AgentDeps, documentId: string, page: number, text: string): PageTextSource {
  const edit = deps.store.getPageEdit?.(documentId, page) ?? null;
  if (edit?.origin === 'ocr') return 'ocr';
  if (edit && edit.text.trim()) return 'user';
  return text.trim() ? 'native' : 'none';
}

/** 单篇文献的 OCR 覆盖；宿主没接线时返回 null（老宿主/测试桩兼容）。 */
function ocrStatusFor(deps: AgentDeps, documentId: string): DocumentOcrStatus | null {
  return deps.ocrStatuses?.([documentId])[0] ?? null;
}

/** 单次 compute.ocr 最多识别的页数：整本扫描件应走阅读器的「整本 OCR」任务，不在对话里跑。 */
const OCR_MAX_PAGES_PER_CALL = 8;

const readOps: AgentOp[] = [
  {
    tool: 'system',
    action: 'health',
    capability: 'read',
    run(deps) {
      // 只读健康检查：不带 scope/文档信息，版本取自 Core 启动参数。
      return { ok: true, application: APP_NAME, version: deps.version, api_version: API_VERSION };
    },
  },
  {
    tool: 'library',
    action: 'list',
    capability: 'read',
    run(deps, scope) {
      const allowed = allowedDocumentIds(deps, scope);
      const documents = deps.store.listDocuments(false).filter((doc) => !allowed || allowed.has(doc.id));
      // 列表带上 OCR 覆盖：助手能先看出哪些文献是扫描版、还差多少页，再决定打开哪篇。
      if (!deps.ocrStatuses || documents.length === 0) return documents;
      const statuses = new Map(
        deps.ocrStatuses(documents.map((doc) => doc.id)).map((status) => [status.documentId, status])
      );
      return documents.map((doc) => ({ ...doc, ocr: statuses.get(doc.id) ?? null }));
    },
  },
  {
    tool: 'library',
    action: 'get',
    capability: 'read',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      const document = deps.store.getDocument(documentId);
      if (!document) throw new Error('not_found: document not found');
      return {
        ...document,
        projects: deps.workspace?.listProjectsForDocument(documentId) ?? [],
        ocr: ocrStatusFor(deps, documentId)
      };
    },
  },
  {
    tool: 'library',
    action: 'pages',
    capability: 'read',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      const document = deps.store.getDocument(documentId);
      if (!document) throw new Error('not_found: document not found');
      const fallbackStart =
        Number.isFinite(document.currentPage) && Number.isInteger(document.currentPage) && document.currentPage > 0
          ? document.currentPage
          : 1;
      const requestedStart = Math.max(1, Math.floor(num(args, 'page') ?? fallbackStart));
      const count = Math.min(8, Math.max(1, Math.floor(num(args, 'pages') ?? 3)));
      const scopeStart = scope.page ?? 1;
      const scopeEnd = scope.page === null ? document.pages : (scope.pageEnd ?? scope.page);
      const start = Math.max(requestedStart, scopeStart);
      const end = Math.min(start + count - 1, scopeEnd, document.pages);
      const pages = [];
      // 行元数据只在引用型结果（search）里补：pages 不额外触发整篇版面解析。
      for (let page = start; page <= end; page += 1) {
        const text = deps.store.getPageText(documentId, page);
        pages.push({ page, text, textSource: pageTextSource(deps, documentId, page, text) });
      }
      return {
        documentId,
        pages,
        totalPages: document.pages,
        next: end + 1 <= scopeEnd ? end + 1 : null,
        ocr: ocrStatusFor(deps, documentId)
      };
    },
  },
  {
    tool: 'library',
    action: 'outline',
    capability: 'read',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      const sections = await deps.store.getStructure(documentId);
      if (scope.page === null || !Array.isArray(sections)) return { documentId, sections };
      const end = scope.pageEnd ?? scope.page;
      return {
        documentId,
        sections: sections.filter((section) => {
          const item = section as { page?: unknown; endPage?: unknown };
          const page = typeof item.page === 'number' ? item.page : null;
          const endPage = typeof item.endPage === 'number' ? item.endPage : page;
          return page === null || (endPage !== null && endPage >= scope.page! && page <= end);
        }),
      };
    },
  },
  {
    tool: 'library',
    action: 'annotations',
    capability: 'read',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      return deps.store.listAnnotations(documentId);
    },
  },
  {
    tool: 'library',
    action: 'search',
    capability: 'read',
    async run(deps, scope, args) {
      const query = str(args, 'query');
      if (!query) throw new Error('bad_request: query is required');
      const kinds = Array.isArray(args.kinds) ? (args.kinds.filter((kind): kind is LibrarySearchKind => typeof kind === 'string') as LibrarySearchKind[]) : [];
      const allowed = allowedDocumentIds(deps, scope);
      const hits = deps.search(query, kinds).filter((hit) => {
        if (allowed && !allowed.has(hit.documentId)) return false;
        return hit.page === undefined || pageAllowed(scope, hit.page);
      });
      if (!deps.store.getPageLines) return hits;
      return await Promise.all(hits.map(async (hit) => {
        if (hit.page === undefined) return hit;
        const lines = await deps.store.getPageLines!(hit.documentId, hit.page);
        const range = locateLineRange(lines, hit.match ?? hit.snippet ?? '');
        return range ? { ...hit, ...range } : hit;
      }));
    },
  },
  {
    tool: 'notes',
    action: 'list',
    capability: 'read',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      const kind = str(args, 'kind');
      const ideaStatus = str(args, 'ideaStatus');
      // kind / ideaStatus 是可选过滤：agent 可用 kind='idea' 读灵感收件箱，不额外开工具。
      const matches = (note: { kind?: string; ideaStatus?: string }): boolean =>
        (!kind || note.kind === kind) && (!ideaStatus || note.ideaStatus === ideaStatus);
      if (documentId) {
        assertDocumentAllowed(deps, scope, documentId);
        return deps.store
          .listNotes(documentId, args.trash === true)
          .filter((note) => matches(note) && pageAllowed(scope, note.page));
      }
      const allowed = allowedDocumentIds(deps, scope);
      return deps.store
        .listAllNotes()
        .filter(
          (note) =>
            matches(note) &&
            (!note.documentId || !allowed || allowed.has(note.documentId)) &&
            pageAllowed(scope, note.page)
        );
    },
  },
  {
    tool: 'notes',
    action: 'get',
    capability: 'read',
    run(deps, scope, args) {
      const noteId = str(args, 'id') ?? str(args, 'noteId');
      if (!noteId) throw new Error('bad_request: id is required');
      const note = deps.store.getNote(noteId);
      if (!note) throw new Error('not_found: note not found');
      if (note.documentId) assertDocumentAllowed(deps, scope, note.documentId);
      assertPageAllowed(scope, note.page);
      return note;
    },
  },
  {
    tool: 'reading',
    action: 'sessions',
    capability: 'read',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (documentId) assertDocumentAllowed(deps, scope, documentId);
      const allowed = allowedDocumentIds(deps, scope);
      const documentSessions = documentId
        ? deps.store.listChatSessions(documentId).filter((session) => {
            if (scope.page === null) return true;
            return deps.store.listMessages(session.id).some((message) => messageMatchesLocator(scope, message));
          })
        : [];
      const corpusSessions = deps.store.listCorpusSessions().filter((session) => {
        const ids = deps.store.listCorpusSessionDocumentIds(session.id);
        // 旧会话可能引用已删除文献：读取时跳过，避免把悬空快照当成有效范围。
        if (ids.length === 0 || ids.some((id) => !deps.store.getDocument(id))) return false;
        if (allowed && !ids.every((id) => allowed.has(id))) return false;
        if (scope.page === null) return true;
        return deps.store.listMessages(session.id).some((message) => messageMatchesLocator(scope, message));
      });
      return { sessions: [...documentSessions, ...corpusSessions] };
    },
  },
  {
    tool: 'reading',
    action: 'messages',
    capability: 'read',
    run(deps, scope, args) {
      const sessionId = str(args, 'sessionId');
      if (!sessionId) throw new Error('bad_request: sessionId is required');
      const allowed = allowedDocumentIds(deps, scope);
      const messages = deps.store.listMessages(sessionId);
      if (messages.length === 0) return { sessionId, messages: [] };
      const scopeKind = messages[0]?.scopeKind ?? 'document';
      if (scopeKind === 'corpus') {
        const ids = deps.store.listCorpusSessionDocumentIds(sessionId);
        if (ids.length === 0 || ids.some((id) => !deps.store.getDocument(id))) {
          throw new Error('conflict: session references deleted documents');
        }
        if (allowed && !ids.every((id) => allowed.has(id))) throw new Error('not_in_scope: session spans documents outside the scope');
      } else {
        for (const message of messages) {
          if (message.documentId) {
            assertDocumentAllowed(deps, scope, message.documentId);
            if (!deps.store.getDocument(message.documentId)) throw new Error('conflict: session references deleted documents');
          }
        }
      }
      return { sessionId, scopeKind, messages: messages.filter((message) => messageMatchesLocator(scope, message)) };
    },
  },
  {
    tool: 'reading',
    action: 'tasks',
    capability: 'read',
    run(deps, scope) {
      const allowed = allowedDocumentIds(deps, scope);
      return {
        tasks: deps.store.listReadingTasks().filter((task) => {
          if (task.documents.some((id) => !deps.store.getDocument(id))) return false;
          if (allowed && !task.documents.every((id) => allowed.has(id))) return false;
          return taskMatchesLocator(scope, task.payload);
        }),
      };
    },
  },

  {
    tool: 'reading',
    action: 'get',
    capability: 'read',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      const document = deps.store.getDocument(documentId);
      if (!document) throw new Error('not_found: document not found');
      return { documentId, page: document.currentPage ?? 1, pages: document.pages };
    },
  },
  {
    tool: 'annotations',
    action: 'list',
    capability: 'read',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      return deps.store.listAnnotations(documentId, args.trash === true).filter((annotation) => pageAllowed(scope, annotation.page));
    },
  },
  {
    tool: 'workspace',
    action: 'projects',
    capability: 'read',
    run(deps, scope) {
      assertBroadWorkspace(scope);
      return requireWorkspace(deps).listProjects();
    },
  },
  {
    tool: 'workspace',
    action: 'project',
    capability: 'read',
    run(deps, scope, args) {
      assertBroadWorkspace(scope);
      const id = str(args, 'projectId');
      if (!id) throw new Error('bad_request: projectId is required');
      const project = requireWorkspace(deps).getProject(id);
      if (!project) throw new Error('not_found: project not found');
      return project;
    },
  },
  {
    tool: 'workspace',
    action: 'project_documents',
    capability: 'read',
    run(deps, scope, args) {
      assertBroadWorkspace(scope);
      const id = str(args, 'projectId');
      if (!id) throw new Error('bad_request: projectId is required');
      return deps.projectDocumentIds(id)
        .map((documentId) => deps.store.getDocument(documentId))
        .filter((document) => document !== null);
    },
  },
  {
    tool: 'workspace',
    action: 'submissions',
    capability: 'read',
    run(deps, scope) {
      assertBroadWorkspace(scope);
      return requireWorkspace(deps).listSubmissions();
    },
  },
  {
    tool: 'workspace',
    action: 'submission',
    capability: 'read',
    run(deps, scope, args) {
      assertBroadWorkspace(scope);
      const id = str(args, 'submissionId');
      if (!id) throw new Error('bad_request: submissionId is required');
      const submission = requireWorkspace(deps).getSubmission(id);
      if (!submission) throw new Error('not_found: submission not found');
      return submission;
    },
  },
  {
    tool: 'workspace',
    action: 'standalone_notes',
    capability: 'read',
    run(deps, scope) {
      assertBroadWorkspace(scope);
      // 灵感（kind='idea'）走 notes.list kind='idea'，不混进独立笔记列表。
      return deps.store
        .listAllNotes()
        .filter((note) => !note.documentId && note.kind !== 'idea');
    },
  },
  {
    tool: 'workspace',
    action: 'annotations',
    capability: 'read',
    run(deps, scope) {
      assertBroadWorkspace(scope);
      return requireWorkspace(deps).listAllAnnotations();
    },
  },
  {
    tool: 'workspace',
    action: 'graph',
    capability: 'read',
    run(deps, scope) {
      assertBroadWorkspace(scope);
      return requireWorkspace(deps).referenceGraph();
    },
  },
  {
    tool: 'workspace',
    action: 'document_context',
    capability: 'read',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      const document = deps.store.getDocument(documentId);
      if (!document) throw new Error('not_found: document not found');
      const workspace = deps.workspace;
      return {
        document,
        projects: workspace?.listProjectsForDocument(documentId) ?? [],
        annotations: deps.store.listAnnotations(documentId),
        notes: deps.store.listNotes(documentId),
        ocr: ocrStatusFor(deps, documentId),
      };
    },
  },
];


/**
 * 跨会话记忆：只读检索内置助手的历史会话（schema 48 的 chat_messages）。
 * store 未实现对应方法时（旧 Core / 测试替身）返回空，不报错。
 */
const memoryOps: AgentOp[] = [
  {
    tool: 'memory',
    action: 'search',
    capability: 'read',
    internal: true,
    run(deps, scope, args) {
      const query = str(args, 'query');
      if (!query) throw new Error('bad_request: query is required');
      const requested = num(args, 'limit');
      const limit = Math.min(20, Math.max(1, Math.floor(requested ?? 8)));
      const rows = deps.store.searchAssistantChatMessages?.(query, { limit }) ?? [];
      return rows.map((row) => ({
        ...row,
        citation: `[[chat:${row.sessionId}#${row.messageId}]]`
      }));
    }
  },
  {
    tool: 'memory',
    action: 'sessions',
    capability: 'read',
    internal: true,
    run(deps, scope, args) {
      const requested = num(args, 'limit');
      const limit = Math.min(50, Math.max(1, Math.floor(requested ?? 20)));
      return deps.store.listAssistantChatSessions?.({ limit }) ?? [];
    }
  },
  {
    tool: 'memory',
    action: 'get',
    capability: 'read',
    internal: true,
    run(deps, scope, args) {
      const sessionId = str(args, 'sessionId');
      if (!sessionId) throw new Error('bad_request: sessionId is required');
      const requested = num(args, 'limit');
      const limit = Math.min(200, Math.max(1, Math.floor(requested ?? 50)));
      return {
        sessionId,
        messages: deps.store.listAssistantChatMessages?.(sessionId, limit) ?? []
      };
    }
  }
];



function strArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const value = args[key];
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim());
}

function assertNoteAllowed(deps: AgentDeps, scope: AgentScope, note: NoteRecord): void {
  if (note.documentId) assertDocumentAllowed(deps, scope, note.documentId);
  else if (scope.documentIds.length > 0 || scope.projectId) throw new Error('not_in_scope: standalone note is outside the shared scope');
  assertPageAllowed(scope, note.page);
}

/**
 * Agent 写入只允许 origin='ai' 的 AI 图层；用户行与来源未知行一律拒绝。
 * 这是共享 AI 图层，不按 agentName 做每 Agent 隔离（agentName 可自报，不能当权限依据）。
 */
function assertAgentOwned(record: { origin?: string | null }, kind: 'note' | 'annotation', action: string): void {
  if (record.origin !== 'ai') {
    throw new Error(`not_ai_owned: agent cannot ${action} this ${kind}; only origin='ai' content is editable`);
  }
}

function getNoteOrThrow(deps: AgentDeps, id: string, includeDeleted = false): NoteRecord {
  const note = deps.store.getNote(id, includeDeleted);
  if (!note) throw new Error('not_found: note not found');
  return note;
}

function getAnnotationOrThrow(deps: AgentDeps, documentId: string, id: string, includeDeleted = false): AnnotationRecord {
  const annotation = deps.store.listAnnotations(documentId).find((item) => item.id === id)
    ?? (includeDeleted ? deps.store.listAnnotations(documentId, true).find((item) => item.id === id) : undefined);
  if (!annotation) throw new Error('not_found: annotation not found in document');
  return annotation;
}


const writeOps: AgentOp[] = [
  {
    tool: 'reading',
    action: 'set_position',
    capability: 'write',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      const page = num(args, 'page');
      if (!documentId || page === undefined) throw new Error('bad_request: documentId and page are required');
      assertDocumentAllowed(deps, scope, documentId);
      const document = deps.store.getDocument(documentId);
      if (!document) throw new Error('not_found: document not found');
      const next = Math.min(document.pages, Math.max(1, Math.floor(page)));
      assertPageAllowed(scope, next);
      deps.store.updateDocument(documentId, { currentPage: next });
      return { ok: true, documentId, page: next };
    },
  },
  {
    tool: 'notes',
    action: 'create',
    capability: 'write',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId') ?? '';
      if (documentId) assertDocumentAllowed(deps, scope, documentId);
      else if (scope.documentIds.length > 0 || scope.projectId) throw new Error('not_in_scope: standalone note is outside the shared scope');
      assertPageAllowed(scope, Math.floor(num(args, 'page') ?? 0));
      assertAnchor(scope, str(args, 'quote'));
      await assertGeneratedContentAllowed(deps, str(args, 'content') ?? '', 'notes', 'create');
      const note = deps.store.createNote({
        documentId,
        page: Math.max(0, Math.floor(num(args, 'page') ?? 0)),
        quote: str(args, 'quote') ?? '',
        content: str(args, 'content') ?? '',
        tags: strArray(args, 'tags'),
        // kind='idea' 时创建灵感并默认进入收件箱；其余仍是普通笔记。
        ...(str(args, 'kind') === 'idea' ? { kind: 'idea' as const } : {}),
        origin: 'ai',
        agentName: scope.agentName,
      });
      recordWrite(deps, scope, 'notes', 'create', {}, note, { documentId });
      return note;
    },
  },
  {
    tool: 'notes',
    action: 'update',
    capability: 'write',
    async run(deps, scope, args) {
      const id = str(args, 'id') ?? str(args, 'noteId');
      if (!id) throw new Error('bad_request: id is required');
      const note = getNoteOrThrow(deps, id);
      assertNoteAllowed(deps, scope, note);
      assertPageAllowed(scope, note.page);
      const patch: Record<string, unknown> = {};
      const content = str(args, 'content');
      if (content !== undefined) await assertGeneratedContentAllowed(deps, content, 'notes', 'update');
      const quote = str(args, 'quote');
      const page = num(args, 'page');
      const folderPath = str(args, 'folderPath');
      const tags = strArray(args, 'tags');
      if (content !== undefined) patch.content = content;
      if (quote !== undefined) patch.quote = quote;
      if (page !== undefined) { assertPageAllowed(scope, page); patch.page = page; }
      if (folderPath !== undefined) patch.folderPath = folderPath;
      if (tags !== undefined) patch.tags = tags;
      // 研究助手可以整理用户原有笔记/灵感并写回；写回后必须升为 AI 来源并记录执行者，
      // 让列表/导出/同步都显示 AI 标识（origin 不可再由用户侧降回 user）。
      // 删除、恢复、改标签、移动仍只允许操作已有的 AI 图层。
      if (note.origin !== 'ai') {
        patch.origin = 'ai';
        patch.agentName = scope.agentName;
      }
      const updated = deps.store.updateNote(id, patch as UpdateNoteInput);
      recordWrite(deps, scope, 'notes', 'update', note, updated, { id });
      return updated;
    },
  },
  {
    tool: 'notes',
    action: 'delete',
    capability: 'write',
    run(deps, scope, args) {
      const id = str(args, 'id') ?? str(args, 'noteId');
      if (!id) throw new Error('bad_request: id is required');
      const note = getNoteOrThrow(deps, id);
      assertNoteAllowed(deps, scope, note);
      assertAgentOwned(note, 'note', 'delete');
      deps.store.deleteNote(id);
      recordWrite(deps, scope, 'notes', 'delete', note, { id }, { id });
      return { ok: true, id };
    },
  },
  {
    tool: 'notes',
    action: 'restore',
    capability: 'write',
    run(deps, scope, args) {
      const id = str(args, 'id') ?? str(args, 'noteId');
      if (!id) throw new Error('bad_request: id is required');
      const note = getNoteOrThrow(deps, id, true);
      assertNoteAllowed(deps, scope, note);
      assertAgentOwned(note, 'note', 'restore');
      deps.store.restoreNote(id);
      recordWrite(deps, scope, 'notes', 'restore', { id }, note, { id });
      return { ok: true, id };
    },
  },
  {
    tool: 'notes',
    action: 'set_tags',
    capability: 'write',
    run(deps, scope, args) {
      const id = str(args, 'id') ?? str(args, 'noteId');
      if (!id) throw new Error('bad_request: id is required');
      const note = getNoteOrThrow(deps, id);
      assertNoteAllowed(deps, scope, note);
      assertAgentOwned(note, 'note', 'update tags of');
      const result = deps.store.setNoteTags(id, strArray(args, 'tags') ?? []);
      recordWrite(deps, scope, 'notes', 'update', note, { ...note, tags: result.tags }, { id });
      return result;
    },
  },
  {
    tool: 'notes',
    action: 'move',
    capability: 'write',
    run(deps, scope, args) {
      const id = str(args, 'id') ?? str(args, 'noteId');
      if (!id) throw new Error('bad_request: id is required');
      const note = getNoteOrThrow(deps, id);
      assertNoteAllowed(deps, scope, note);
      assertAgentOwned(note, 'note', 'move');
      const result = deps.store.moveNoteToFolder(id, str(args, 'folderPath') ?? '');
      recordWrite(deps, scope, 'notes', 'update', note, { ...note, folderPath: str(args, 'folderPath') ?? '' }, { id });
      return result;
    },
  },
  {
    tool: 'annotations',
    action: 'create',
    capability: 'write',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      assertPageAllowed(scope, Math.floor(num(args, 'page') ?? 1));
      assertAnchor(scope, str(args, 'quote'), str(args, 'rects'));
      await assertGeneratedContentAllowed(deps, str(args, 'content') ?? '', 'annotations', 'create');
      const annotation = deps.store.createAnnotation({
        documentId,
        page: Math.max(1, Math.floor(num(args, 'page') ?? 1)),
        quote: str(args, 'quote') ?? '',
        content: str(args, 'content') ?? '',
        rects: str(args, 'rects') ?? '',
        color: str(args, 'color') ?? 'yellow',
        style: str(args, 'style') ?? 'highlight',
        origin: 'ai',
        agentName: scope.agentName,
      });
      recordWrite(deps, scope, 'annotations', 'create', {}, annotation, { documentId });
      return annotation;
    },
  },
  {
    tool: 'annotations',
    action: 'update',
    capability: 'write',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      const id = str(args, 'id') ?? str(args, 'annotationId');
      if (!documentId || !id) throw new Error('bad_request: documentId and id are required');
      assertDocumentAllowed(deps, scope, documentId);
      const annotation = getAnnotationOrThrow(deps, documentId, id);
      assertAgentOwned(annotation, 'annotation', 'update');
      assertPageAllowed(scope, annotation.page);
      const patch: Record<string, unknown> = {};
      const content = str(args, 'content');
      if (content !== undefined) await assertGeneratedContentAllowed(deps, content, 'annotations', 'update');
      const quote = str(args, 'quote');
      if (content !== undefined) patch.content = content;
      if (quote !== undefined) patch.quote = quote;
      const updated = deps.store.updateAnnotation(id, patch as UpdateAnnotationInput);
      recordWrite(deps, scope, 'annotations', 'update', annotation, updated, { documentId, id });
      return updated;
    },
  },
  {
    tool: 'annotations',
    action: 'delete',
    capability: 'write',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      const id = str(args, 'id') ?? str(args, 'annotationId');
      if (!documentId || !id) throw new Error('bad_request: documentId and id are required');
      assertDocumentAllowed(deps, scope, documentId);
      const annotation = getAnnotationOrThrow(deps, documentId, id);
      assertAgentOwned(annotation, 'annotation', 'delete');
      assertPageAllowed(scope, annotation.page);
      deps.store.deleteAnnotation(id);
      recordWrite(deps, scope, 'annotations', 'delete', annotation, { documentId, id }, { documentId, id });
      return { ok: true, id };
    },
  },
  {
    tool: 'annotations',
    action: 'restore',
    capability: 'write',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      const id = str(args, 'id') ?? str(args, 'annotationId');
      if (!documentId || !id) throw new Error('bad_request: documentId and id are required');
      assertDocumentAllowed(deps, scope, documentId);
      const annotation = getAnnotationOrThrow(deps, documentId, id, true);
      assertAgentOwned(annotation, 'annotation', 'restore');
      assertPageAllowed(scope, annotation.page);
      deps.store.restoreAnnotation(id);
      recordWrite(deps, scope, 'annotations', 'restore', { documentId, id }, annotation, { documentId, id });
      return { ok: true, id };
    },
  },
  {
    tool: 'organize',
    action: 'update_document',
    capability: 'organize',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      const source = args.patch && typeof args.patch === 'object' && !Array.isArray(args.patch)
        ? args.patch as Record<string, unknown>
        : args;
      const patch: Record<string, unknown> = {};
      for (const key of ['currentPage', 'name', 'author', 'year', 'volume', 'issue', 'pageRange', 'docType', 'folderId']) {
        if (source[key] !== undefined) patch[key] = source[key];
      }
      return deps.store.updateDocument(documentId, patch as Parameters<AgentStore['updateDocument']>[1]);
    },
  },
  {
    tool: 'organize',
    action: 'tags',
    capability: 'organize',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      return deps.store.setDocumentTags(documentId, strArray(args, 'tags') ?? []);
    },
  },
  {
    tool: 'organize',
    action: 'folder',
    capability: 'organize',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      return deps.store.updateDocument(documentId, { folderId: str(args, 'folderId') ?? '' });
    },
  },
  {
    tool: 'organize',
    action: 'move',
    capability: 'organize',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      return deps.store.moveDocument(documentId, {
        beforeId: str(args, 'beforeId') ?? null,
        afterId: str(args, 'afterId') ?? null,
      });
    },
  },
  {
    tool: 'organize',
    action: 'trash',
    capability: 'organize',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      deps.store.deleteDocument(documentId);
      return { ok: true, documentId };
    },
  },
  {
    tool: 'organize',
    action: 'restore',
    capability: 'organize',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      deps.store.restoreDocument(documentId);
      return { ok: true, documentId };
    },
  },

];

const computeOps: AgentOp[] = [
  {
    tool: 'compute',
    action: 'ask',
    capability: 'read',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      const question = str(args, 'question');
      if (!documentId || !question) throw new Error('bad_request: documentId and question are required');
      assertDocumentAllowed(deps, scope, documentId);
      const page = Math.max(1, Math.floor(num(args, 'page') ?? 1));
      const pageEnd = Math.max(page, Math.floor(num(args, 'pageEnd') ?? page));
      assertPageAllowed(scope, page);
      assertPageAllowed(scope, pageEnd);
      if (!deps.compute?.ask) throw new Error('core_error: compute.ask is not wired');
      return deps.compute.ask(documentId, question, page, pageEnd);
    },
  },
  {
    tool: 'compute',
    action: 'summary',
    capability: 'read',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      const page = Math.max(1, Math.floor(num(args, 'page') ?? 1));
      const pageEnd = Math.max(page, Math.floor(num(args, 'pageEnd') ?? page));
      assertPageAllowed(scope, page);
      assertPageAllowed(scope, pageEnd);
      if (!deps.compute?.summary) throw new Error('core_error: compute.summary is not wired');
      return deps.compute.summary(documentId, page, pageEnd);
    },
  },

  {
    tool: 'compute',
    action: 'ocr',
    capability: 'read',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      const page = num(args, 'page');
      if (!documentId || page === undefined) throw new Error('bad_request: documentId and page are required');
      assertDocumentAllowed(deps, scope, documentId);
      if (!deps.compute?.ocrPages) throw new Error('core_error: OCR is not wired');
      const document = deps.store.getDocument(documentId);
      if (!document) throw new Error('not_found: document not found');
      // 页码夹到文献范围后再按 scope 页范围校验：页范围授权是识别（尤其远端识别会外发页面图像）
      // 的边界，不能因为这里少一步校验就允许助手识别 scope 外的页。
      const start = Math.min(document.pages, Math.max(1, Math.floor(page)));
      const requestedEnd = num(args, 'pageEnd');
      const end = Math.min(document.pages, Math.max(start, Math.floor(requestedEnd ?? start)));
      assertPageAllowed(scope, start);
      assertPageAllowed(scope, end);
      if (end - start + 1 > OCR_MAX_PAGES_PER_CALL) {
        throw new Error(
          'bad_request: 单次最多识别 ' + OCR_MAX_PAGES_PER_CALL + ' 页；整本扫描件请让用户在阅读器里发起「整本 OCR」'
        );
      }
      return deps.compute.ocrPages(documentId, start, end, scope.agentName);
    },
  },
  {
    tool: 'compute',
    action: 'translate',
    capability: 'write',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      if (!deps.compute?.translateStart) throw new Error('core_error: translation is not wired');
      return deps.compute.translateStart(documentId, str(args, 'targetLanguage'));
    },
  },
];

const changesetOps: AgentOp[] = [
  {
    tool: 'organize',
    action: 'preview',
    capability: 'organize',
    run(deps, scope, args) {
      return buildChangeset(deps, scope, args.changeType, args.targets);
    },
  },
  {
    tool: 'organize',
    action: 'apply',
    capability: 'organize',
    run(deps, scope, args) {
      return applyChangeset(deps, scope, args.changeType, args.targets);
    },
  },
  {
    tool: 'organize',
    action: 'undo',
    capability: 'organize',
    run(deps, scope, args) {
      const operationId = str(args, 'operationId');
      if (!operationId) throw new Error('bad_request: operationId is required');
      return undoOperation(deps, scope, operationId);
    },
  },
];


function pageAllowed(scope: AgentScope, page: number | null | undefined): boolean {
  if (page === null || page === undefined) return true;
  if (scope.page === null) return true;
  const end = scope.pageEnd ?? scope.page;
  return page >= scope.page && page <= end;
}

function assertPageAllowed(scope: AgentScope, page: number | null | undefined): void {
  if (!pageAllowed(scope, page)) throw new Error('not_in_scope: page is outside the shared range');
}

function assertAnchor(scope: AgentScope, quote: string | undefined, rects?: string): void {
  if (scope.anchorQuote && (!quote || !quoteOverlaps(quote, scope.anchorQuote))) {
    throw new Error('not_in_scope: quote is outside the shared anchor');
  }
  if (scope.anchorRects && rects && !rectsOverlap(scope.anchorRects, rects)) {
    throw new Error('not_in_scope: rects do not overlap the shared selection');
  }
}


interface Citation {
  documentId?: string;
  page?: number;
  quote?: string;
  blockId?: string;
  sectionTitle?: string;
  rects?: string;
}

function collectCitations(value: unknown, out: Citation[]): void {
  if (typeof value === 'string') {
    if (!value.trim()) return;
    try {
      collectCitations(JSON.parse(value), out);
    } catch {
      // 非 JSON 字符串没有结构化引用。
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectCitations(item, out);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  const page = typeof record.page === 'number' ? Math.floor(record.page) : typeof record.page_start === 'number' ? Math.floor(record.page_start) : undefined;
  const quote = typeof record.quote === 'string' ? record.quote : typeof record.excerpt === 'string' ? record.excerpt : undefined;
  const blockId = typeof record.blockId === 'string' ? record.blockId : typeof record.block_id === 'string' ? record.block_id : undefined;
  const sectionTitle = typeof record.sectionTitle === 'string' ? record.sectionTitle : typeof record.section_title === 'string' ? record.section_title : undefined;
  const documentId = typeof record.documentId === 'string' ? record.documentId : typeof record.document_id === 'string' ? record.document_id : undefined;
  const rects = typeof record.rects === 'string' ? record.rects : Array.isArray(record.rects) ? JSON.stringify(record.rects) : undefined;
  if (page !== undefined || quote || blockId || sectionTitle) {
    out.push({ documentId, page, quote, blockId, sectionTitle, rects });
  }
  for (const child of Object.values(record)) collectCitations(child, out);
}

function messageCitations(message: { sources: string; metadata: string }): Citation[] {
  const citations: Citation[] = [];
  collectCitations(message.sources, citations);
  collectCitations(message.metadata, citations);
  return citations;
}

function citationMatchesLocator(scope: AgentScope, citation: Citation): boolean {
  const locator = scope.locator;
  if (locator.kind === 'document') return true;
  if (locator.kind === 'pages') return citation.page !== undefined && citation.page >= locator.start && citation.page <= locator.end;
  if (locator.kind === 'section') {
    if (citation.page !== undefined && citation.page >= locator.startPage && citation.page <= locator.endPage) return true;
    if (citation.blockId && locator.blockIds?.includes(citation.blockId)) return true;
    return Boolean(citation.sectionTitle && normalizeQuote(citation.sectionTitle) === normalizeQuote(locator.title));
  }
  if (citation.documentId && citation.documentId !== locator.documentId) return false;
  if (citation.page !== locator.page) return false;
  if (locator.rects && citation.rects && !rectsOverlap(locator.rects, citation.rects)) return false;
  return Boolean(citation.quote && locator.quote && quoteOverlaps(citation.quote, locator.quote));
}

function contentFallback(scope: AgentScope, content: string): boolean {
  if (scope.locator.kind === 'document') return true;
  if (!content) return false;
  const normalized = normalizeQuote(content);
  if (scope.locator.kind === 'selection') return Boolean(scope.locator.quote && normalized.includes(normalizeQuote(scope.locator.quote)));
  if (scope.locator.kind === 'section') return normalized.includes(normalizeQuote(scope.locator.title));
  const marker = /(?:第\s*(\d+)\s*页|\[\s*p?\.?\s*(\d+)\s*\])/gi;
  for (const match of content.matchAll(marker)) {
    const page = Number(match[1] ?? match[2]);
    if (Number.isFinite(page) && page >= scope.locator.start && page <= scope.locator.end) return true;
  }
  return false;
}

function messageMatchesLocator(scope: AgentScope, message: { sources: string; metadata: string; content: string }): boolean {
  if (scope.locator.kind === 'document') return true;
  if (messageCitations(message).some((citation) => citationMatchesLocator(scope, citation))) return true;
  return contentFallback(scope, message.content);
}

function taskMatchesLocator(scope: AgentScope, payload: string): boolean {
  if (scope.locator.kind === 'document') return true;
  const citations: Citation[] = [];
  collectCitations(payload, citations);
  return citations.some((citation) => citationMatchesLocator(scope, citation)) || contentFallback(scope, payload);
}



function recordWrite(
  deps: AgentDeps,
  scope: AgentScope,
  tool: string,
  action: string,
  before: unknown,
  after: unknown,
  request: Record<string, unknown> = {},
): void {
  deps.store.recordAgentOperation({
    agentName: scope.agentName,
    tool,
    action,
    status: 'applied',
    request,
    before,
    after,
  });
}

/**
 * 结构库（schema 49）：取用面。
 *
 * 取用面只读（外加受控 extract）；拆解/建模/裁决都在页面（Core 路由），
 * 现状见 dev-notes/roadmap/ROADMAP.md §1.8、§1.10。
 */
const structureOps: AgentOp[] = [
  {
    tool: 'structure',
    action: 'guide',
    capability: 'read',
    run() {
      return { text: STRUCTURE_GUIDE };
    },
  },
  {
    tool: 'structure',
    action: 'library',
    capability: 'read',
    run(deps) {
      if (!deps.store.structureOverview) throw new Error('core_error: structure library is not wired');
      return deps.store.structureOverview();
    },
  },
  {
    tool: 'structure',
    action: 'search',
    capability: 'read',
    run(deps, scope, args) {
      const query = str(args, 'query');
      if (!query) throw new Error('bad_request: query is required');
      if (!deps.store.searchStructure) throw new Error('core_error: structure search is not wired');
      const rawKind = str(args, 'kind');
      const kind =
        rawKind === 'report' || rawKind === 'model' || rawKind === 'anchor' || rawKind === 'library'
          ? rawKind
          : undefined;
      const result = deps.store.searchStructure(query, { limit: num(args, 'limit'), kind });
      const allowed = allowedDocumentIds(deps, scope);
      if (!allowed || result.hits.length === 0) return result;
      // 文献范围内的会话只看得到自己有权访问的篇目；模型与锚点是跨篇聚合，不按文献过滤。
      return {
        ...result,
        hits: result.hits.filter((hit) => {
          if (hit.kind !== 'report') return true;
          const report = deps.store.getStructureReport?.(hit.id);
          return !report?.documentId || allowed.has(report.documentId);
        }),
      };
    },
  },
  {
    tool: 'structure',
    action: 'report',
    capability: 'read',
    run(deps, scope, args) {
      const slug = str(args, 'slug');
      if (!slug) throw new Error('bad_request: slug is required');
      if (!deps.store.getStructureReport) throw new Error('core_error: structure reports are not wired');
      const report = deps.store.getStructureReport(slug);
      if (!report) throw new Error('not_found: structure report not found');
      if (report.documentId) assertDocumentAllowed(deps, scope, report.documentId);
      return report;
    },
  },
  {
    tool: 'structure',
    action: 'models',
    capability: 'read',
    run(deps, scope, args) {
      if (!deps.store.listStructureModels) throw new Error('core_error: structure models are not wired');
      return deps.store.listStructureModels(str(args, 'typeName'));
    },
  },
  {
    tool: 'structure',
    action: 'advice',
    capability: 'read',
    run(deps, scope, args) {
      // 论证路线是跨文献汇总，只在整库范围开放；文献/项目范围不暴露其它文献的示例。
      assertBroadWorkspace(scope);
      if (!deps.argumentAdvice?.lookup) throw new Error('core_error: argument advice is not wired');
      const routeId = str(args, 'routeId');
      const targetType = str(args, 'targetType');
      return deps.argumentAdvice.lookup({
        ...(routeId ? { routeId } : {}),
        ...(targetType ? { targetType } : {})
      });
    },
  },
  {
    tool: 'library',
    action: 'blocks',
    capability: 'read',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      if (!deps.store.getDocumentBlocks) throw new Error('core_error: content blocks are not wired');
      const blocks = await deps.store.getDocumentBlocks(documentId);
      // 与 library.pages 同一套范围口径：给了页范围就只回与该范围相交的块/节。
      const rangeStart = scope.page ?? 1;
      const rangeEnd = scope.page === null ? null : (scope.pageEnd ?? scope.page);
      const intersects = (start: number, end: number): boolean =>
        rangeEnd === null || (end >= rangeStart && start <= rangeEnd);
      const withText = args.text !== false;
      const project = <T extends { text: string }>(block: T): T =>
        withText ? block : ({ ...block, text: '' } as T);
      return {
        documentId,
        revision: blocks.revision,
        parserVersion: blocks.parserVersion,
        sections: blocks.sections.filter((section) => intersects(section.pageStart, section.pageEnd)),
        blocks: blocks.blocks
          .filter((block) => intersects(block.page, block.page))
          .map((block) => project(block)),
        stats: blocks.stats,
        textIncluded: withText,
      };
    },
  },
  {
    tool: 'library',
    action: 'references',
    capability: 'read',
    async run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      if (!deps.store.getDocumentReferences) throw new Error('core_error: references are not wired');
      const references = await deps.store.getDocumentReferences(documentId);
      const rangeEnd = scope.page === null ? null : (scope.pageEnd ?? scope.page);
      const inRange = (page: number): boolean =>
        rangeEnd === null || (page >= (scope.page ?? 1) && page <= rangeEnd);
      return {
        documentId,
        version: references.version,
        entries: references.entries.filter((entry) => inRange(entry.page)),
        citations: Object.fromEntries(
          Object.entries(references.citations).filter(([page]) => inRange(Number(page)))
        ),
        stats: references.stats,
      };
    },
  },
  {
    tool: 'structure',
    action: 'extract',
    capability: 'write',
    run(deps, scope, args) {
      const documentId = str(args, 'documentId');
      if (!documentId) throw new Error('bad_request: documentId is required');
      assertDocumentAllowed(deps, scope, documentId);
      // 只有整篇范围才允许拆：按页/选区拆出来的是残缺记录，会污染建模样本。
      if (scope.locator.kind === 'pages' || scope.locator.kind === 'selection') {
        throw new Error('not_in_scope: 拆解需要整篇范围，请把阅读范围切到整篇');
      }
      if (!deps.structure?.extract) throw new Error('core_error: structure extraction is not wired');
      return deps.structure.extract(documentId, { initiatedBy: 'agent', agentName: scope.agentName });
    },
  },
  {
    tool: 'structure',
    action: 'status',
    capability: 'read',
    run(deps, scope, args) {
      const taskId = str(args, 'taskId');
      if (!taskId) throw new Error('bad_request: taskId is required');
      if (!deps.structure?.status) throw new Error('core_error: structure extraction is not wired');
      const status = deps.structure.status(taskId);
      if (!status) throw new Error('not_found: structure task not found');
      return status;
    },
  },
];

const ops: AgentOp[] = [
  ...readOps,
  ...memoryOps,
  ...writeOps,
  ...computeOps,
  ...changesetOps,
  ...structureOps,
];

export const AGENT_OPS = ops;

/**
 * 内置助手（勘读自己托管的 PI）的 agentName：desktop 以 `--internal` 启动 bridge 时使用这两个名字。
 * 只有它们的 scope 会在 capabilities 里看到并调用 `internal` 工具（如 memory）；
 * 外部 MCP 客户端与 DSH 的 agentName 不在白名单里。
 */
const INTERNAL_AGENT_NAMES: ReadonlySet<string> = new Set(['pi', 'pi-workspace']);

export function listCapabilities(scope: AgentScope) {
  const includeInternal = INTERNAL_AGENT_NAMES.has(scope.agentName);
  return ops
    .filter((op) => (!op.internal || includeInternal) && scope.caps.includes(op.capability))
    .map((op) => ({ tool: op.tool, action: op.action, capability: op.capability }));
}

export async function runAgentTool(
  deps: AgentDeps,
  scope: AgentScope,
  tool: string,
  action: string,
  args: Record<string, unknown>,
): Promise<AgentResult<unknown>> {
  const op = ops.find((candidate) => candidate.tool === tool && candidate.action === action);
  // 内部工具对外部 scope 与未知 action 同样返回 unknown_action：不靠隐藏列表来充当权限边界。
  if (!op || (op.internal && !INTERNAL_AGENT_NAMES.has(scope.agentName))) {
    return { ok: false, error: { code: 'unknown_action', message: 'Unknown tool action: ' + tool + '.' + action } };
  }
  if (!scope.caps.includes(op.capability)) {
    return { ok: false, error: { code: 'scope_denied', message: 'Scope does not allow ' + op.capability } };
  }
  try {
    return { ok: true, data: await op.run(deps, scope, args) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const separator = message.indexOf(':');
    const code = separator > 0 ? message.slice(0, separator).trim() : '';
    const known = ['bad_request', 'not_in_scope', 'not_ai_owned', 'not_found', 'unknown_action', 'content_blocked'].includes(code);
    return {
      ok: false,
      error: {
        code: known ? (code as 'bad_request' | 'not_in_scope' | 'not_ai_owned' | 'not_found' | 'unknown_action' | 'content_blocked') : 'core_error',
        message,
      },
    };
  }
}
