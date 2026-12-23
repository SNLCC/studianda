import type {
  AnnotationRecord,
  ArgumentAdviceLookup,
  CreateAnnotationInput,
  CreateNoteInput,
  DocumentBlocks,
  DocumentDetail,
  DocumentOcrStatus,
  DocumentReferences,
  DocumentSummary,
  GeneratedContentHit,
  LibrarySearchHit,
  LibrarySearchKind,
  NoteRecord,
  SafetyReviewResult,
  StructureLibraryOverview,
  StructureModelSummary,
  StructureReportDetail,
  StructureReportSummary,
  StructureSearchKind,
  StructureSearchResult,
  StructureTaskStatus,
  UpdateAnnotationInput,
  UpdateNoteInput,
} from '@studianda/shared';

export type AgentCap = 'read' | 'write' | 'organize';

export type ScopeLocator =
  | { kind: 'document' }
  | { kind: 'pages'; start: number; end: number }
  | { kind: 'section'; title: string; startPage: number; endPage: number; blockIds?: string[]; resolvedBy?: 'structure' | 'blocks' | 'search'; confidence?: 'high' | 'low' }
  | { kind: 'selection'; documentId: string; page: number; quote: string; rects: string };

export interface CitationV1 {
  version: 1;
  citations: Array<{
    documentId?: string;
    page: number;
    quote?: string;
    blockId?: string;
    sectionTitle?: string;
    rects?: string;
  }>;
}

export interface AgentScope {
  id: string;
  agentName: string;
  projectId: string | null;
  documentIds: string[];
  page: number | null;
  pageEnd: number | null;
  locator: ScopeLocator;
  anchorQuote: string;
  anchorRects: string;
  selection: string;
  caps: AgentCap[];
  status: 'pending' | 'granted';
  created: string;
  expiresAt: string | null;
}

export interface AgentScopeRepository {
  get(agentName: string): AgentScope | null;
  save(scope: AgentScope): void;
  delete(agentName: string): boolean;
  list(): AgentScope[];
  pruneExpired(now: string): number;
}

export interface AgentScopeRequest {
  agentName: string;
  projectId?: string | null;
  documentIds?: string[];
  page?: number | null;
  pageEnd?: number | null;
  locator?: ScopeLocator;
  anchorQuote?: string;
  anchorRects?: string;
  selection?: string;
  caps?: AgentCap[];
}

export interface AgentStore {
  listDocuments(trash?: boolean): DocumentSummary[];
  getDocument(id: string): DocumentDetail | null;
  /** 结构库：篇目索引（宿主扫描 `structure/篇目/*.md`）；不可用时 structure 工具返回空库。 */
  listStructureReports?(): StructureReportSummary[];
  getStructureReport?(slug: string): StructureReportDetail | null;
  structureOverview?(): StructureLibraryOverview;
  listStructureModels?(typeName?: string): StructureModelSummary[];
  searchStructure?(query: string, options?: { limit?: number; kind?: StructureSearchKind }): StructureSearchResult;
  /** 内容块（章节 + 段落级，带稳定 id 与 hash）；不可用时 library.blocks 返回 core_error。 */
  getDocumentBlocks?(documentId: string): Promise<DocumentBlocks>;
  /** 文末参考文献与页下注条目；不可用时 library.references 返回 core_error。 */
  getDocumentReferences?(documentId: string): Promise<DocumentReferences>;
  getPageText(documentId: string, page: number): string;
  /** 读取某页的校订/OCR 记录（origin='ocr' 表示识别结果，'user' 表示用户校订）；不可用时只按文本是否为空归类。 */
  getPageEdit?(documentId: string, page: number): { text: string; origin: string } | null;
  /** Phase 5.2：页面文本行（供工具结果补 lineStart/lineEnd）；不可用时省略。 */
  getPageLines?(documentId: string, page: number): Promise<string[]> | string[];
  getStructure(documentId: string): Promise<unknown>;
  listAnnotations(documentId: string, trash?: boolean): AnnotationRecord[];
  listNotes(documentId: string, trash?: boolean): NoteRecord[];
  getNote(id: string, includeDeleted?: boolean): NoteRecord | null;
  listAllNotes(): NoteRecord[];
  listChatSessions(documentId: string): ChatSessionRecord[];
  listCorpusSessions(): ChatSessionRecord[];
  listCorpusSessionDocumentIds(sessionId: string): string[];
  listMessages(sessionId: string): ChatMessageRecord[];
  /** 内置助手会话历史（schema 48）：跨会话记忆检索；不可用时 memory 工具返回空。 */
  searchAssistantChatMessages?(query: string, options?: { surface?: string; limit?: number; excludeSessionId?: string }): Array<{
    sessionId: string;
    sessionTitle: string;
    messageId: string;
    role: string;
    text: string;
    created: string;
  }>;
  listAssistantChatSessions?(options?: { surface?: string; limit?: number }): Array<{
    id: string;
    backend: string;
    surface: string;
    title: string;
    updated: string;
    messageCount: number;
  }>;
  listAssistantChatMessages?(sessionId: string, limit?: number): Array<{
    id: string;
    role: string;
    text: string;
    created: string;
    meta: unknown;
  }>;
  listReadingTasks(): ReadingTaskRecord[];
  createNote(input: CreateNoteInput & { tags?: string[] }): NoteRecord;
  updateNote(id: string, input: UpdateNoteInput): NoteRecord;
  deleteNote(id: string): void;
  restoreNote(id: string): void;
  setNoteTags(id: string, tags: string[]): { ok: boolean; tags: string[] };
  moveNoteToFolder(id: string, folderPath: string): unknown;
  createAnnotation(input: CreateAnnotationInput): AnnotationRecord;
  updateAnnotation(id: string, input: UpdateAnnotationInput): AnnotationRecord | null;
  deleteAnnotation(id: string): void;
  restoreAnnotation(id: string): void;
  updateDocument(id: string, input: {
    currentPage?: number;
    name?: string;
    author?: string;
    year?: string;
    volume?: string;
    issue?: string;
    pageRange?: string;
    docType?: string;
    folderId?: string;
  }): DocumentDetail | null;
  moveDocument(id: string, input: { beforeId?: string | null; afterId?: string | null }): DocumentDetail;
  setDocumentTags(id: string, tags: string[]): string[];
  deleteDocument(id: string): void;
  restoreDocument(id: string): void;
  withTransaction<T>(fn: () => T): T;
  recordAgentOperation(input: {
    agentName: string;
    tool: string;
    action: string;
    status: string;
    dryRun?: boolean;
    request?: unknown;
    result?: unknown;
    before?: unknown;
    after?: unknown;
  }): { id: string };
  getAgentOperation(id: string): Record<string, unknown> | null;
  markAgentOperationApplied(id: string): void;
  markAgentOperationUndone(id: string): void;
}

export interface ChatSessionRecord {
  id: string;
  documentId: string;
  scopeKind: 'document' | 'corpus';
  title: string;
  created: string;
  updated: string;
}

export interface ChatMessageRecord {
  id: number;
  documentId: string;
  role: string;
  content: string;
  created: string;
  sessionId: string;
  scopeKind: 'document' | 'corpus';
  sources: string;
  metadata: string;
}

export interface ReadingTaskRecord {
  task: string;
  payload: string;
  documents: string[];
  updated: number;
}

export interface AgentDeps {
  store: AgentStore;
  version: string;
  search(query: string, kinds: LibrarySearchKind[]): LibrarySearchHit[];
  projectDocumentIds(projectId: string): string[];
  /**
   * 本机规则命中后的内容安全二次复核（Core 注入；agent-core 不接触密钥与模型配置）。
   * 只有 verdict === 'safe' 才允许写入；unsafe、unavailable 或未接线都拒绝。
   */
  reviewGeneratedContent?: (text: string) => Promise<SafetyReviewResult>;
  /** 写入路径命中本机规则时的本机记录回调（只含规则标签与工具来源，不含正文）。 */
  recordContentGuardHit?: (hit: GeneratedContentHit, tool: string, action: string) => void;
  /** 文献 OCR 覆盖（逐页识别记录的统计）；宿主不提供时工具结果里的 ocr 为 null。 */
  ocrStatuses?(documentIds: string[]): DocumentOcrStatus[];
  compute?: {
    /** 范围 OCR（start..end 闭区间，单次页数由 registry 限制）；agentName 用于确认与自动识别预算。 */
    ocrPages?(documentId: string, start: number, end: number, agentName: string): Promise<unknown>;
    translateStart?(documentId: string, targetLanguage?: string): unknown;
    ask?(documentId: string, question: string, page: number, pageEnd: number): Promise<unknown>;
    summary?(documentId: string, page: number, pageEnd: number): Promise<unknown>;
  };
  /** 结构拆解：发起（异步）与查进度；提交/渲染在 Core 服务里，工具面拿不到写闸原语。 */
  structure?: {
    extract(documentId: string, entry: { initiatedBy: 'page' | 'agent'; agentName: string }): { taskId: string };
    status(taskId: string): StructureTaskStatus | null;
  };
  /**
   * G6 论证建议只读取数（不写库）：由 Core 的 argument-model/advice.ts 守卫
   * （仅已发布 + 可推荐 + 留出/采纳验证就绪 + 引用受控簇的路线；示例仅 reviewed 步骤）。
   * 未接线时 structure.advice 返回 core_error；不自动降级为编造。
   */
  argumentAdvice?: {
    lookup(options?: { routeId?: string; targetType?: string }): ArgumentAdviceLookup;
  };
  /** 研究助手可见的整库领域数据：项目、投稿、独立笔记、批注、引用关系图。 */
  workspace?: {
    listProjects(): unknown;
    getProject(id: string): unknown;
    listSubmissions(): unknown;
    getSubmission(id: string): unknown;
    listAllAnnotations(): unknown;
    listProjectsForDocument(documentId: string): unknown;
    referenceGraph(): unknown;
  };
}

export interface AgentError {
  code:
    | 'scope_missing'
    | 'scope_denied'
    | 'scope_revoked'
    | 'not_in_scope'
    | 'not_ai_owned'
    | 'not_found'
    | 'unknown_action'
    | 'bad_request'
    | 'content_blocked'
    | 'core_error';
  message: string;
}

export type AgentResult<T> = { ok: true; data: T } | { ok: false; error: AgentError };
