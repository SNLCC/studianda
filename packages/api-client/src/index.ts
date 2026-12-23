import type {
  AnnotationLinkRecord,
  DocumentCreator,
  AnnotationMergeResult,
  AnnotationMergeUndoResult,
  AnnotationRecord,
  AnnotationSplitResult,
  ApiErrorBody,
  BacklinkRecord,
  BackupRecord,
  BackupVerification,
  BookmarkRecord,
  CreateBookmarkInput,
  UpdateBookmarkInput,
  CreateSubmissionInput,
  CreateSubmissionStageInput,
  CreateTodoInput,
  CreateManuscriptInput,
  ManuscriptEnvelope,
  ManuscriptFile,
  DuplicateManuscriptInput,
  DuplicateManuscriptResult,
  SavedCitationPart,
  SaveCitationPartInput,
  RecordLearningActivityInput,
  RecordLearningActivityResult,
  ManuscriptRecord,
  ExternalWritingRecord,
  LinkExternalWritingInput,
  CreateExternalWordInput,
  ExportManuscriptResult,
  PreflightReport,
  AiUseEvent,
  AppendAiUseEventInput,
  WritingAiLedgerResponse,
  WritingAiStatementPreview,
  WritingAiStatementExportResult,
  WritingAssistantSendResult,
  WritingAssistantSession,
  ManuscriptRenderResult,
  ManuscriptSummary,
  SaveManuscriptInput,
  WritingRenderResult,
  CitationClusterRenderRequest,
  CitationClusterRenderResult,
  CitationRenderRequest,
  CitationStyleOption,
  WordAddinPickRequest,
  WordAddinTypesetSettings,
  CitationStyleInfo,
  CitationStyleDetail,
  CitationStylePreview,
  CitationStyleFormOptions,
  CitationStyleAttribution,
  WordAddinDocumentSection,
  StoredCitationStyle,
  TypesetPreset,
  TypesetInspectResult,
  TypesetTemplateSummary,
  TypesetTemplateManifest,
  TypesetTemplateLicense,
  TypesetTemplateApplyOptions,
  TypesetTemplateDetail,
  TypesetProfile,
  TypesetProfileSummary,
  TypesetProfileDetail,
  TypesetProfileSaveResult,
  TypesetProfileExtraction,
  TypesetProfileExtractInput,
  TypesetProfileImportInput,
  TypesetProfileMaterializeResult,
  ChatAttachmentEntry,
  AgentTaskInfo,
  AgentPermissionEvaluateInput,
  AgentPermissionEvaluation,
  ChatAttachmentIngestResult,
  WordAddinQueuedAction,
  WordAddinQueuedActionCheck,
  WordAddinDocumentFormatSnapshot,
  WordAddinTypesetApplyFlags,
  WordAddinAuditCitation,
  DashboardOverview,
  RecordReadingInput,
  RecordReadingResult,
  TodoFilter,
  TodoListResult,
  TodoRecord,
  UpdateTodoInput,
  JournalRecord,
  SubmissionListResult,
  SubmissionRecord,
  SubmissionStats,
  UpdateSubmissionInput,
  UpdateSubmissionStageInput,
  ClearUserDataResult,
  CreateAnnotationInput,
  CreateAnnotationLinkInput,
  CreateNoteInput,
  CreateProjectInput,
  DocumentDetail,
  DocumentFileLocation,
  DocumentSummary,
  DiagnosticsPackageRecord,
  DiagnosticsReport,
  ModelCatalogRecord,
  ModelProviderRecord,
  ModelTaskId,
  FolderOverview,
  FolderSummary,
  FileHealthReport,
  StoredPdfRenameReport,
  BackupJobRecord,
  HealthResponse,
  IdeaListResult,
  IdeaStatus,
  ImportJobRecord,
  NoteAssetRecord,
  NoteAssetProvenanceEntry,
  NoteAssetGcReport,
  NoteAssetUsage,
  NoteFolderOperationResult,
  NoteFolderRecord,
  NoteAssetReindexJob,
  NoteAssetReindexResult,
  NotePurgeResult,
  ReferenceGraph,
  ReferenceNodeKind,
  LegacyMigrationReport,
  MaintenanceStatus,
  MaskIndexStatus,
  RelinkResult,
  LibrarySearchHit,
  SearchHit,
  DocumentTextSearchResult,
  SearchLocateResult,
  LibrarySearchKind,
  NavigationStatus,
  TocNavigationPreview,
  NavigationPreview,
  ComputeConfigRecord,
  ComputeConfigUpdate,
  TranslationAnchorRecord,
  TranslationConfigRecord,
  TranslationConfigUpdate,
  TranslationProbeResult,
  TranslationPagePayload,
  TranslationPageSummary,
  TranslationJobRecord,
  TranslationSegmentRecord,
  DocumentTranslationSummary,
  OcrPageResult,
  OcrJobRecord,
  BookOcrJobRecord,
  DocumentOcrStatus,
  OcrLanguageStatus,
  OutlineResult,
  RegionOcrResult,
  PageData,
  PageTextRecord,
  NoteRecord,
  NotesChangeEvent,
  PageMaskRecord,
  ParsingCheckResult,
  ParsingConfigRecord,
  ParsingConfigUpdate,
  PendingRestore,
  ProjectDeleteResult,
  ProjectDocumentRecord,
  ProjectFolderRecord,
  ProjectItemKind,
  ProjectItemMetaInput,
  ProjectSummary,
  WritingFolderRecord,
  QuoteLocation,
  DocumentBlocks,
  DocumentExclusionZones,
  DocumentReferences,
  ReferenceEntryInput,
  SettingsMap,
  StructureNode,
  UpdateAnnotationInput,
  UpdateNoteInput,
  UpdateProjectInput,
  WorkDetail,
  WorkMemberRemoval,
  WorkSuggestionList,
  ZoteroPdfAttachment,
  ZoteroConfigRecord,
  ZoteroCollection,
  ZoteroCollectionSyncReport,
  ZoteroItem,
  ZoteroAnnotationImportReport,
  ZoteroProbeResult,
  AgentTurnContextInput,
  WebSearchCheckResult,
  WebSearchConfigRecord,
  WebSearchConfigUpdate,
  WebSearchResponse,
  WebFetchResponse,
  SafetyReviewResult
} from '@studianda/shared';
import { API_PREFIX, TOKEN_HEADER } from '@studianda/shared';


export interface ApiClientOptions {
  baseUrl: string;
  token: string;
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

import type {
  StructureCurationPayload,
  StructureDiff,
  StructureExtractStart,
  StructureLibraryOverview,
  ArgumentRecord,
  ArgumentRecordHistoryEntry,
  ArgumentRecordSummary,
  ArgumentTaskStatus,
  ArgumentClusterCreateInput,
  ArgumentClusterLogEntry,
  ArgumentClusterRecord,
  ArgumentClusterSplitInput,
  ArgumentClusterSummary,
  ArgumentClusterUpdateInput,
  ArgumentRouteCreateInput,
  ArgumentRouteEvaluationInput,
  ArgumentRouteEvaluationRecord,
  ArgumentRouteEvaluationState,
  ArgumentRouteHistoryEntry,
  ArgumentRouteRecord,
  ArgumentRouteSummary,
  ArgumentRouteUpdateInput,
  ArgumentRouteValidationReport,
  ArgumentRouteValidationReportInput,
  ArgumentRouteValidationReviewInput,
  StructureModelSummary,
  StructureOutline,
  StructurePendingItem,
  StructureReportDetail,
  StructureReportStatus,
  StructureReportSummary,
  StructureSearchKind,
  StructureSearchResult,
  StructureTaskStatus
} from '@studianda/shared';

export interface ApiClient {
  health(): Promise<HealthResponse>;
  listDocuments(trash?: boolean): Promise<DocumentSummary[]>;
  getDocument(id: string): Promise<DocumentDetail>;
  /** 文献的常用析出条目（序言/章节等）：列表 / 新建 / 更新 / 删除。 */
  listCitationParts(documentId: string): Promise<SavedCitationPart[]>;
  createCitationPart(documentId: string, input: SaveCitationPartInput): Promise<SavedCitationPart>;
  updateCitationPart(
    documentId: string,
    partId: string,
    input: SaveCitationPartInput
  ): Promise<SavedCitationPart>;
  deleteCitationPart(documentId: string, partId: string): Promise<{ deleted: boolean }>;
  /** 文献本地文件位置（「在文件夹中显示」用）。 */
  getDocumentFileLocation(id: string): Promise<DocumentFileLocation>;
  /**
   * 导入文献。`confirmDuplicate` 只表示「允许作为新文献导入」；
   * `groupAsVersion` 才表示「这是同一著作的另一版本，导入后归组」。
   */
  importDocument(
    path: string,
    confirmLarge?: boolean,
    confirmDuplicate?: boolean,
    groupAsVersion?: boolean
  ): Promise<DocumentDetail>;
  /** 启动后台导入任务；用 getDocumentImportJob 轮询进度。 */
  startDocumentImport(
    path: string,
    confirmLarge?: boolean,
    confirmDuplicate?: boolean,
    groupAsVersion?: boolean
  ): Promise<{ jobId: string }>;
  /** 上传并启动后台导入任务（文件型宿主：DSH/Web）。 */
  startDocumentUpload(
    file: Blob,
    filename: string,
    confirmLarge?: boolean,
    confirmDuplicate?: boolean,
    groupAsVersion?: boolean
  ): Promise<{ jobId: string }>;
  getDocumentImportJob(id: string): Promise<ImportJobRecord>;
  /** 请求取消导入：解析阶段结束后、写库前生效。 */
  cancelDocumentImport(id: string): Promise<ImportJobRecord>;
  uploadDocument(
    file: Blob,
    filename: string,
    confirmLarge?: boolean,
    confirmDuplicate?: boolean,
    groupAsVersion?: boolean
  ): Promise<DocumentDetail & { chunks?: number }>;
  relinkDocument(id: string, path: string, confirmLarge?: boolean): Promise<RelinkResult>;
  /** 上传新文件并重新连接（文件型宿主：DSH/Web）。 */
  relinkDocumentFile(
    id: string,
    file: Blob,
    confirmLarge?: boolean
  ): Promise<RelinkResult>;
  getDocumentFile(id: string): Promise<ArrayBuffer>;
  getDocumentFileSource(id: string): {
    url: string;
    httpHeaders: Record<string, string>;
  };
  updateDocument(
    id: string,
    input: {
      currentPage?: number;
      name?: string;
      /** 题录责任者（作者/编辑/译者/贡献者/审稿人）；写入时同步 author 展示文本。 */
      creators?: DocumentCreator[];
      /** 发表年份（4 位数字文本）。 */
      year?: string;
      /** 卷号（如 12 / Vol. 12）。 */
      volume?: string;
      /** 期数（如 3 / 2024-3）。 */
      issue?: string;
      /** 文献页码/起止页（如 123-145）。 */
      pageRange?: string;
      /** 期刊 / 会议 / 出版社；空串清空。 */
      publication?: string;
      /** 图书出版地；空串清空；期刊论文留空。 */
      publisherPlace?: string;
      /** DOI 或稳定标识；空串清空。 */
      doi?: string;
      /** 文献体裁（Zotero itemType 原文）；空串恢复未分类。 */
      docType?: string;
      /** 文件夹 id；空串移到未分类。 */
      folderId?: string;
      /** 版本标注（如「中译本」「第 2 版」）；空串清空。 */
      versionLabel?: string;
      /** 题录语言：'' = 未设置（自动识别）/ zh-CN / en-US。 */
      language?: string;
    }
  ): Promise<DocumentDetail>;
  /**
   * 按 DOI 向 Crossref 查询并补全题录（来源记为 network：只补空或覆盖更低优先级来源，
   * 不覆盖手改/Zotero 值）。不传 doi 时用文献当前保存的 DOI。
   */
  enrichDocumentFromDoi(
    id: string,
    input?: { doi?: string }
  ): Promise<{ ok: boolean; document: DocumentDetail; appliedFields: string[] }>;
  /** 文件夹：单层、单归属；未分类是 id='' 的虚拟集合。 */
  listFolders(): Promise<FolderOverview>;
  createFolder(name: string): Promise<FolderSummary>;
  renameFolder(id: string, name: string): Promise<FolderSummary>;
  deleteFolder(id: string): Promise<{ movedDocuments: number }>;
  /** 默认排序：把文献移动到 beforeId 与 afterId 之间（两者为当前显示顺序里的邻居，可空）。 */
  moveDocument(
    id: string,
    input: { beforeId?: string | null; afterId?: string | null }
  ): Promise<DocumentDetail>;
  /**
   * 逻辑项目（schema 22）：不绑目录的文献分组。
   * 默认列表不含归档项目；includeArchived=true 连归档一起列出。
   */
  listProjects(includeArchived?: boolean): Promise<ProjectSummary[]>;
  createProject(input: CreateProjectInput): Promise<ProjectSummary>;
  /** 改名/改描述/归档：只更新传了的字段，返回更新后的项目。 */
  updateProject(id: string, input: UpdateProjectInput): Promise<ProjectSummary>;
  /** 删项目只解除文献链接，文献本身保留；返回被解除关联的文献数。 */
  deleteProject(id: string): Promise<ProjectDeleteResult>;
  /** 项目下的文献（只读链接；回收站里的文献不返回，恢复后自动重新出现）。 */
  listProjectDocuments(id: string): Promise<ProjectDocumentRecord[]>;
  /** 把文献加入项目（重复加入幂等），返回带 projectId/addedAt 的文献记录。 */
  addProjectDocument(id: string, documentId: string): Promise<ProjectDocumentRecord>;
  /** 把文献移出项目（只删链接，文献本身保留）。 */
  deleteProjectDocument(id: string, documentId: string): Promise<{ ok: boolean }>;
  /** 项目内部文件夹：列表 / 新建 / 重命名 / 删除（删除时条目移到上级，不删条目）。 */
  listProjectFolders(projectId: string): Promise<ProjectFolderRecord[]>;
  createProjectFolder(projectId: string, path: string): Promise<ProjectFolderRecord>;
  renameProjectFolder(projectId: string, from: string, to: string): Promise<{ ok: boolean }>;
  deleteProjectFolder(projectId: string, path: string): Promise<{ ok: boolean }>;
  /** 修改项目内某条关联项的文件夹或置顶状态。 */
  updateProjectItem(
    projectId: string,
    kind: ProjectItemKind,
    itemId: string,
    input: ProjectItemMetaInput
  ): Promise<{ ok: boolean }>;
  /**
   * 著作分组（schema 39）：同一著作的多个版本/译本。
   * 分组只表达关系；题录/标签/批注/译文仍逐条独立。
   */
  getWork(id: string): Promise<WorkDetail>;
  /** 建组：至少 2 条未删除、且不属于其它分组的文献。 */
  createWork(input: {
    documentIds: string[];
    primaryDocumentId?: string;
  }): Promise<WorkDetail>;
  /** 换主版本（组行展示的题录随之改变）。 */
  setWorkPrimary(id: string, primaryDocumentId: string): Promise<WorkDetail>;
  /** 解散分组：只清归属、不删文献。 */
  dissolveWork(id: string): Promise<{ dissolved: true }>;
  /** 把文献加入分组（重复加入幂等）。 */
  addWorkDocument(id: string, documentId: string): Promise<WorkDetail>;
  /** 移出成员；成员不足 2 条时分组自动解散。 */
  removeWorkDocument(id: string, documentId: string): Promise<WorkMemberRemoval>;
  /** 「疑似同一著作」建议（P2）：只发现未分组候选，不自动建组。 */
  listWorkSuggestions(): Promise<WorkSuggestionList>;
  /** 忽略一条「疑似同一著作」建议（按 key 持久化）。 */
  dismissWorkSuggestion(key: string): Promise<{ dismissed: boolean }>;
  /** 上传笔记/批注里粘贴或选择的本地图片，返回可写进 Markdown 的 studianda-asset 地址。 */
  uploadNoteAsset(input: { dataUrl: string; filename?: string }): Promise<NoteAssetRecord>;
  /** 已检测出 AI 生成/合成标识的图片资源（只读；旧数据按需补检测）。 */
  listNoteAssetAiSources(): Promise<NoteAssetProvenanceEntry[]>;
  /** 读取笔记/批注图片原始字节（非 Electron 宿主用 HTTP 地址显示时可走这里）。 */
  getNoteAsset(file: string): Promise<Blob>;
  /** 反向链接：哪些笔记/批注引用了当前目标。 */
  listBacklinks(input: {
    kind: 'note' | 'annotation' | 'document';
    documentId: string;
    id?: string;
  }): Promise<BacklinkRecord[]>;
  /** 全库引用网络（关系图）。all=true 一次取全量（超硬上限由服务端标注 truncated）；否则按节点分页。 */
  getReferenceGraph(options?: {
    limit?: number;
    offset?: number;
    kinds?: ReferenceNodeKind[];
    search?: string;
    all?: boolean;
  }): Promise<ReferenceGraph>;
  /** 清理没有任何笔记/批注引用的本地图片资源；dryRun 只统计不删除。 */
  gcNoteAssets(dryRun?: boolean, includeDeleted?: boolean): Promise<NoteAssetGcReport>;
  /** 本地图片资源使用情况（文件数/占用/孤儿/上次清理）。 */
  getNoteAssetUsage(): Promise<NoteAssetUsage>;
  /** 彻底删除笔记（不可恢复）并回收其独占图片资源。 */
  purgeNote(id: string): Promise<NotePurgeResult>;
  /** 彻底删除批注（不可恢复）并回收其独占图片资源。 */
  purgeAnnotation(id: string): Promise<NotePurgeResult>;
  /** 从回收站恢复软删除的批注。 */
  restoreAnnotation(id: string): Promise<{ ok: boolean }>;
  /**
   * 订阅笔记域变更（SSE；返回取消订阅函数）。
   *
   * 笔记域任何写入都会推送事件；界面可把任意事件当作“可能已变化”的刷新信号
   * （250ms 合并），不需要比较 revision。
   */
  subscribeNotesChanges(
    handler: (event: NotesChangeEvent) => void,
    options?: {
      onError?: (error: Event) => void;
      onOpen?: () => void;
    }
  ): () => void;
  /** 笔记文件夹 CRUD。 */
  listNoteFolders(): Promise<NoteFolderRecord[]>;
  createNoteFolder(path: string): Promise<NoteFolderRecord>;
  renameNoteFolder(from: string, to: string): Promise<NoteFolderOperationResult>;
  deleteNoteFolder(path: string): Promise<NoteFolderOperationResult>;
  moveNoteToFolder(id: string, folderPath: string): Promise<{ ok: boolean }>;
  /** 拖拽排序：ids 为该文件夹内的目标顺序，返回操作后的文件夹与笔记快照。 */
  reorderStandaloneNotes(
    folderPath: string,
    ids: string[]
  ): Promise<{
    ok: boolean;
    folders: NoteFolderRecord[];
    notes: Array<{ id: string; folderPath: string }>;
  }>;
  /** 批量软删除独立笔记（进回收站）；返回实际删除条数。 */
  batchDeleteStandaloneNotes(ids: string[]): Promise<{ ok: boolean; deleted: number }>;
  /** 批量移动独立笔记到指定文件夹（'' = 根目录）。 */
  batchMoveStandaloneNotes(ids: string[], folderPath: string): Promise<{ ok: boolean; moved: number }>;
  /** 笔记标签：列出全部标签 / 更新某条笔记标签。 */
  listNoteTags(): Promise<string[]>;
  setNoteTags(id: string, tags: string[]): Promise<{ ok: boolean; tags: string[] }>;
  /** 重新扫描所有笔记/批注内容，重建图片资源引用索引。 */
  reindexNoteAssets(): Promise<NoteAssetReindexResult>;
  /** 后台分块重建图片资源索引（带进度）。 */
  startNoteAssetReindex(): Promise<NoteAssetReindexJob>;
  getNoteAssetReindexStatus(): Promise<NoteAssetReindexJob>;
  deleteDocument(id: string): Promise<{ ok: boolean }>;
  exportDocument(id: string): Promise<string>;
  exportAnnotatedPdf(id: string): Promise<{
    bytes: ArrayBuffer;
    placed: number;
    unplaced: number;
  }>;
  restoreDocument(id: string): Promise<{ ok: boolean }>;
  purgeDocument(id: string, confirmName: string): Promise<{ ok: boolean }>;
  setDocumentTags(id: string, tags: string[]): Promise<{ ok: boolean; tags: string[] }>;
  setDocumentAuthor(id: string, author: string): Promise<DocumentDetail>;
  listAnnotations(documentId: string, trash?: boolean): Promise<AnnotationRecord[]>;
  createAnnotation(input: CreateAnnotationInput): Promise<AnnotationRecord>;
  updateAnnotation(id: string, input: UpdateAnnotationInput): Promise<AnnotationRecord>;
  /** 把源批注并入目标批注（多段），源批注进回收站，可用返回的 mergeId 撤销。 */
  mergeAnnotations(targetId: string, sourceId: string): Promise<AnnotationMergeResult>;
  /** 撤销一次合并（只能撤销该目标最近一次）。 */
  undoAnnotationMerge(mergeId: string): Promise<AnnotationMergeUndoResult>;
  /** 把一条多段批注拆成多条独立批注（原批注保留第一段）。 */
  splitAnnotation(id: string): Promise<AnnotationSplitResult>;
  /** 这篇文献里两条批注之间的关系边（两端都未删除）。 */
  listAnnotationLinks(documentId: string): Promise<AnnotationLinkRecord[]>;
  /** 建立两条批注之间的关系（对称边；同一对同一类型只会有一条）。 */
  createAnnotationLink(input: CreateAnnotationLinkInput): Promise<AnnotationLinkRecord>;
  /** 解除一条批注关系。 */
  deleteAnnotationLink(id: string): Promise<void>;
  deleteAnnotation(id: string): Promise<void>;
  /** 页边书签：读取/新建/改样式/删除；同一页可多条。 */
  listBookmarks(documentId: string): Promise<BookmarkRecord[]>;
  createBookmark(documentId: string, input: CreateBookmarkInput): Promise<BookmarkRecord>;
  updateBookmark(
    documentId: string,
    bookmarkId: string,
    input: UpdateBookmarkInput
  ): Promise<BookmarkRecord>;
  deleteBookmark(documentId: string, bookmarkId: string): Promise<void>;
  /** 投稿台：列表/详情/增改删、阶段、提醒与统计。 */
  listSubmissions(filters?: {
    q?: string;
    status?: string;
    level?: string;
    journalId?: string;
    manuscriptId?: string;
    writingId?: string;
    tag?: string;
    from?: string;
    to?: string;
    archived?: boolean;
    due?: boolean;
    limit?: number;
    offset?: number;
    sort?: string;
  }): Promise<SubmissionListResult>;
  getSubmission(id: string): Promise<SubmissionRecord>;
  createSubmission(input: CreateSubmissionInput): Promise<SubmissionRecord>;
  updateSubmission(id: string, input: UpdateSubmissionInput): Promise<SubmissionRecord>;
  deleteSubmission(id: string): Promise<void>;
  addSubmissionStage(id: string, input: CreateSubmissionStageInput): Promise<SubmissionRecord>;
  updateSubmissionStage(
    id: string,
    stageId: string,
    input: UpdateSubmissionStageInput
  ): Promise<SubmissionRecord>;
  deleteSubmissionStage(id: string, stageId: string): Promise<SubmissionRecord>;
  ackSubmissionReminder(id: string): Promise<SubmissionRecord>;
  snoozeSubmissionReminder(id: string, days: number): Promise<SubmissionRecord>;
  listDueSubmissions(): Promise<SubmissionRecord[]>;
  getDashboard(days?: number): Promise<DashboardOverview>;
  recordReading(input: RecordReadingInput): Promise<RecordReadingResult>;
  /** 学习活动心跳（写作稿 / 结构拆解条目与模型 / 独立笔记 / 研究助手会话）。 */
  recordLearningActivity(input: RecordLearningActivityInput): Promise<RecordLearningActivityResult>;
  listTodos(status?: TodoFilter): Promise<TodoListResult>;
  createTodo(input: CreateTodoInput): Promise<TodoRecord>;
  updateTodo(id: string, input: UpdateTodoInput): Promise<TodoRecord>;
  deleteTodo(id: string): Promise<{ deleted: boolean }>;
  listWritings(options?: { projectId?: string; sourceNoteId?: string }): Promise<ManuscriptSummary[]>;
  /** 外部写作：本地 Word 文档链接列表 / 新增链接 / 取消链接 / 新建空白 Word。 */
  listExternalWritings(): Promise<ExternalWritingRecord[]>;
  linkExternalWriting(input: LinkExternalWritingInput): Promise<ExternalWritingRecord>;
  unlinkExternalWriting(id: string): Promise<{ deleted: boolean }>;
  /** 设置外部 Word 链接的项目归属（null / '' 解除关联）。 */
  setExternalWritingProject(
    id: string,
    projectId: string | null
  ): Promise<ExternalWritingRecord>;
  createExternalWord(input: CreateExternalWordInput): Promise<ExternalWritingRecord>;
  /** 项目「稿件」分栏。 */
  listProjectWritings(projectId: string): Promise<ManuscriptSummary[]>;
  /** 由独立笔记 / 灵感生成写作稿件（保留来源与项目归属）。 */
  createWritingFromNote(noteId: string, input?: { title?: string }): Promise<ManuscriptFile>;
  /** 设置或解除（null / ''）写作稿的项目归属。 */
  setWritingProject(id: string, projectId: string | null): Promise<{ ok: boolean }>;
  /** 稿件文件夹：列表 / 新建 / 重命名 / 删除 / 移动稿件。 */
  listWritingFolders(): Promise<WritingFolderRecord[]>;
  createWritingFolder(path: string): Promise<WritingFolderRecord>;
  renameWritingFolder(from: string, to: string): Promise<{ ok: boolean }>;
  deleteWritingFolder(path: string): Promise<{ ok: boolean }>;
  setWritingFolder(id: string, folderPath: string | null): Promise<{ ok: boolean }>;
  setExternalWritingFolder(id: string, folderPath: string | null): Promise<{ ok: boolean }>;

  // 结构库（schema 49）：页面用；agent 走 structure 工具的只读 action。
  structureOverview(): Promise<StructureLibraryOverview>;
  // 论证建模（P1 探索性最小切片，schema 55）：只给页面用，不暴露给 agent 工具。
  listArgumentRecords(): Promise<ArgumentRecordSummary[]>;
  getArgumentRecord(documentId: string): Promise<ArgumentRecord>;
  saveArgumentRecord(record: ArgumentRecord): Promise<ArgumentRecord>;
  startArgumentExtract(documentId: string, options?: { force?: boolean }): Promise<{ taskId: string }>;
  getArgumentTask(taskId: string): Promise<ArgumentTaskStatus>;
  listArgumentTasks(options?: { kind?: 'extract' | 'cluster-induct' | 'route-induct'; status?: 'running' | 'done' | 'failed'; limit?: number }): Promise<ArgumentTaskStatus[]>;
  getArgumentRecordHistory(documentId: string): Promise<ArgumentRecordHistoryEntry[]>;
  restoreArgumentRecordVersion(documentId: string, historyId: number): Promise<ArgumentRecord>;
  // 论证 P2 类型层（探索性）：环节类型簇归纳/审阅/合并/拆分；不暴露给 agent。
  listArgumentClusters(): Promise<ArgumentClusterSummary[]>;
  getArgumentCluster(id: string): Promise<ArgumentClusterRecord>;
  getArgumentClusterLog(id: string): Promise<ArgumentClusterLogEntry[]>;
  createArgumentCluster(input: ArgumentClusterCreateInput): Promise<ArgumentClusterRecord>;
  updateArgumentCluster(id: string, input: ArgumentClusterUpdateInput): Promise<ArgumentClusterRecord>;
  mergeArgumentClusters(id: string, targetId: string): Promise<ArgumentClusterRecord>;
  splitArgumentCluster(id: string, input: ArgumentClusterSplitInput): Promise<ArgumentClusterRecord>;
  startArgumentClusterInduct(): Promise<{ taskId: string }>;
  // 论证 P3 路线层（探索性）：候选路线归纳/审阅发布/质量等级/编辑；未接入 agent。
  listArgumentRoutes(): Promise<ArgumentRouteSummary[]>;
  getArgumentRoute(id: string): Promise<ArgumentRouteRecord>;
  createArgumentRoute(input: ArgumentRouteCreateInput): Promise<ArgumentRouteRecord>;
  updateArgumentRoute(id: string, input: ArgumentRouteUpdateInput): Promise<ArgumentRouteRecord>;
  startArgumentRouteInduct(): Promise<{ taskId: string }>;
  listArgumentRouteHistory(id: string): Promise<ArgumentRouteHistoryEntry[]>;
  restoreArgumentRoute(id: string, historyId: number): Promise<ArgumentRouteRecord>;
  getArgumentRouteEvaluations(id: string): Promise<ArgumentRouteEvaluationState>;
  createArgumentRouteEvaluation(id: string, input: ArgumentRouteEvaluationInput): Promise<ArgumentRouteEvaluationRecord>;
  listArgumentRouteValidationReports(id: string): Promise<ArgumentRouteValidationReport[]>;
  generateArgumentRouteValidationReport(id: string, input?: ArgumentRouteValidationReportInput): Promise<ArgumentRouteValidationReport>;
  reviewArgumentRouteValidationReport(
    id: string,
    reportId: number,
    input: ArgumentRouteValidationReviewInput
  ): Promise<ArgumentRouteValidationReport>;
  listStructureReports(status?: StructureReportStatus): Promise<StructureReportSummary[]>;
  getStructureReport(slug: string): Promise<StructureReportDetail>;
  searchStructure(
    query: string,
    options?: { kind?: StructureSearchKind; limit?: number }
  ): Promise<StructureSearchResult>;
  listStructureModels(typeName?: string): Promise<StructureModelSummary[]>;
  listStructurePending(): Promise<StructurePendingItem[]>;
  reindexStructure(): Promise<{ reports: number; models: number; anchors: number }>;
  startStructureExtract(
    documentId: string,
    options?: { replaceSlug?: string }
  ): Promise<StructureExtractStart>;
  getStructureTask(taskId: string): Promise<StructureTaskStatus>;
  reviewStructureReport(
    slug: string,
    action: 'accept' | 'reject'
  ): Promise<{ ok: boolean; action: string; slug: string }>;
  deleteStructureReport(slug: string): Promise<{ ok: boolean; slug: string }>;
  setStructureReportScore(
    slug: string,
    score: number,
    note?: string
  ): Promise<{ ok: boolean; slug: string; articleScore: number }>;
  getStructureCuration(): Promise<StructureCurationPayload>;
  suggestStructurePairs(threshold?: number): Promise<{
    scanned: number;
    written: number;
    candidates: Array<{ a: string; b: string; papers: number }>;
  }>;
  decideStructurePair(input: { pairKey: string; reason?: string }): Promise<{
    ok: boolean;
    pairKey: string;
    decision: string;
  }>;
  mergeStructureTag(input: {
    mergedLabel: string;
    target: string;
    evidence?: string;
  }): Promise<{ ok: boolean; merged: string; now: string; idempotent: boolean }>;
  ruleStructureType(input: {
    action: 'create' | 'merge' | 'reject';
    name: string;
    target?: string;
    definition?: string;
    reason?: string;
  }): Promise<{ ok: boolean; action: string; name: string; now?: string }>;
  normalizeStructureMap(): Promise<{ changed: number; rows: number; cycle: string[] }>;
  createStructureAnchor(input: {
    id: string;
    reportSlug?: string;
    title: string;
    authors?: string;
    year?: string;
    venue?: string;
    textType: string;
    score: number;
    rationale: string;
    anchorOn?: string;
    recordedBy?: string;
    entryRef?: string;
  }): Promise<{ ok: boolean; id: string }>;
  compareStructureAnchor(input: { anchorId: string; blindScore: number }): Promise<{
    ok: boolean;
    anchorScore: number;
    blindScore: number;
    diff: number;
    threshold: number;
    pass: boolean;
  }>;
  generateStructureModel(input: { kind: 'type' | 'tactic'; target: string }): Promise<{ taskId: string }>;
  proposeStructure(
    input:
      | { kind: 'tag-merge' }
      | { kind: 'tag-pair'; pairKey: string }
      | { kind: 'type-target'; target: string }
      | { kind: 'partition' }
  ): Promise<{ taskId: string }>;
  getStructureModel(id: string): Promise<{ id: string; content: string; path: string }>;
  getStructureDiff(a: string, b: string): Promise<StructureDiff>;
  getStructureOutline(id: string): Promise<StructureOutline>;
  deleteStructureModel(id: string): Promise<{ ok: boolean; id: string }>;
  retryStructurePending(id: string): Promise<{ taskId: string }>;
  dismissStructurePending(id: string): Promise<{ ok: boolean }>;
  getWriting(id: string): Promise<ManuscriptEnvelope>;
  createWriting(input: CreateManuscriptInput): Promise<ManuscriptFile>;
  saveWriting(id: string, input: SaveManuscriptInput): Promise<ManuscriptFile>;
  /** 复制稿件为新稿件（含 AI 使用账本 fork）。 */
  duplicateWriting(id: string, input?: DuplicateManuscriptInput): Promise<DuplicateManuscriptResult>;
  deleteWriting(id: string): Promise<{ deleted: boolean }>;
  renderWriting(
    id: string,
    input?: { manuscript?: ManuscriptFile }
  ): Promise<ManuscriptRenderResult>;
  preflightWriting(id: string, input?: { manuscript?: ManuscriptFile }): Promise<PreflightReport>;
  exportWriting(
    id: string,
    input?: { manuscript?: ManuscriptFile; outputPath?: string }
  ): Promise<ExportManuscriptResult>;
  getWritingAssistant(id: string): Promise<{ session: WritingAssistantSession }>;
  sendWritingAssistantMessage(
    id: string,
    input: { text: string; manuscript?: ManuscriptFile; routeId?: string; targetType?: string }
  ): Promise<WritingAssistantSendResult>;
  getWritingAiLedger(id: string): Promise<WritingAiLedgerResponse>;
  appendWritingAiEvent(
    id: string,
    input: AppendAiUseEventInput
  ): Promise<WritingAiLedgerResponse & { event: AiUseEvent }>;
  withdrawWritingAiEvent(
    id: string,
    eventId: string
  ): Promise<{ ledger: WritingAiLedgerResponse['ledger']; statement: WritingAiLedgerResponse['statement'] }>;
  previewWritingAiStatement(id: string): Promise<WritingAiStatementPreview>;
  exportWritingAiStatement(id: string): Promise<WritingAiStatementExportResult>;
  listCitationStyles(): Promise<CitationStyleOption[]>;
  /** 引用样式库：内置只读 + 导入只读 + 自定义可编辑。 */
  getCitationStyleLibrary(): Promise<{ styles: CitationStyleInfo[] }>;
  getCitationStyleDetail(id: string): Promise<CitationStyleDetail>;
  importCitationStyle(path: string): Promise<StoredCitationStyle>;
  createCitationStyle(input: {
    name: string;
    csl: string;
    formOptions?: CitationStyleFormOptions;
    attribution?: CitationStyleAttribution;
  }): Promise<StoredCitationStyle>;
  copyCitationStyle(id: string): Promise<StoredCitationStyle>;
  updateCitationStyle(
    id: string,
    patch: {
      name?: string;
      csl?: string;
      formOptions?: CitationStyleFormOptions;
      attribution?: CitationStyleAttribution;
    }
  ): Promise<StoredCitationStyle>;
  deleteCitationStyle(id: string): Promise<{ ok: boolean }>;
  previewCitationStyle(input: {
    csl?: string;
    styleId?: string;
    locale?: string;
  }): Promise<CitationStylePreview>;
  renderCitations(input: CitationRenderRequest): Promise<WritingRenderResult>;
  /** 按引文簇渲染（Word 加载项：一次插入多篇 / 一个脚注多篇）。 */
  renderCitationClusters(input: CitationClusterRenderRequest): Promise<CitationClusterRenderResult>;
  /** Word 加载项请求（M3）：创建/轮询/完成/取消，供加载项与勘读窗口通过 Core 交接。 */
  createWordAddinRequest(input: {
    kind:
      | 'citation'
      | 'document-settings'
      | 'author-note'
      | 'document-audit'
      | 'typeset-settings'
      | 'typeset-library'
      | 'citation-styles'
      | 'journal-abbreviations';
    styleId?: string;
    locale?: string;
    noteStyle?: boolean;
    hasCitations?: boolean;
    autoBibliography?: boolean;
    citationFormat?: 'follow' | 'superscript' | 'normal';
    noteTarget?: 'footnote' | 'endnote';
    documentIds?: string[];
    citationCount?: number;
    useJournalAbbreviations?: boolean;
    authorNoteMode?: 'unnumbered' | 'asterisk' | 'dagger' | 'custom';
    authorNoteMark?: string;
    authorNoteText?: string;
    authorNoteEveryLine?: boolean;
    citations?: WordAddinAuditCitation[];
    typeset?: WordAddinTypesetSettings;
    sectionCount?: number;
    /** typeset-library：文档当前分节信息（分节映射界面）。 */
    sections?: WordAddinDocumentSection[];
  }): Promise<WordAddinPickRequest>;
  listWordAddinRequests(status?: 'pending'): Promise<WordAddinPickRequest[]>;
  getWordAddinRequest(id: string): Promise<WordAddinPickRequest>;
  completeWordAddinRequest(
    id: string,
    input: {
      documentIds?: string[];
      /**
       * 逐条选择结果（citation complete）：每条可带本次引用定位 locator。
       * 旧 Word 端只读 documentIds；新 Word 端优先读 acceptedItems。
       */
      acceptedItems?: Array<{
        documentId: string;
        locator?: { label: string; value: string };
      }>;
      styleId?: string;
      locale?: string;
      noteTarget?: 'footnote' | 'endnote';
      autoBibliography?: boolean;
      citationFormat?: 'follow' | 'superscript' | 'normal';
      useJournalAbbreviations?: boolean;
      authorNoteMode?: 'unnumbered' | 'asterisk' | 'dagger' | 'custom';
      authorNoteMark?: string;
      authorNoteText?: string;
      authorNoteEveryLine?: boolean;
      selectedIndex?: number;
      typeset?: WordAddinTypesetSettings;
      templateId?: string;
      mode?: 'copy-sections' | 'merge';
      apply?: WordAddinTypesetApplyFlags;
      coverValues?: Record<string, string>;
      coverMode?: 'none' | 'keep' | 'fill';
      coverReplacements?: string[];
      sectionMap?: number[];
    }
  ): Promise<WordAddinPickRequest>;
  cancelWordAddinRequest(id: string): Promise<WordAddinPickRequest>;
  /** 窗口编辑期间保活：把请求过期时间往后推（样式库/排版库面板用）。 */
  touchWordAddinRequest(id: string): Promise<WordAddinPickRequest>;
  listTypesetPresets(): Promise<{ presets: TypesetPreset[] }>;
  saveTypesetPreset(input: { name: string; settings: WordAddinTypesetSettings }): Promise<TypesetPreset>;
  deleteTypesetPreset(id: string): Promise<{ ok: boolean }>;
  inspectTypesetInstructions(path: string): Promise<TypesetInspectResult>;
  listTypesetTemplates(): Promise<{ templates: TypesetTemplateSummary[] }>;
  importTypesetTemplate(input: {
    path: string;
    name?: string;
    license?: TypesetTemplateLicense;
  }): Promise<TypesetTemplateManifest>;
  getTypesetTemplate(id: string): Promise<TypesetTemplateDetail>;
  updateTypesetTemplate(
    id: string,
    patch: {
      name?: string;
      notes?: string;
      license?: TypesetTemplateLicense;
      apply?: TypesetTemplateApplyOptions;
    }
  ): Promise<TypesetTemplateManifest>;
  deleteTypesetTemplate(id: string): Promise<{ ok: boolean }>;
  /** 从模板/范文/说明文档抽排版规格（TypesetProfile），不保存。 */
  extractTypesetProfile(input: TypesetProfileExtractInput): Promise<TypesetProfileExtraction>;
  /** 抽规格并保存为规格预设（同名覆盖）。 */
  importTypesetProfile(input: TypesetProfileImportInput): Promise<TypesetProfileSaveResult>;
  listTypesetProfiles(): Promise<{ profiles: TypesetProfileSummary[] }>;
  getTypesetProfile(id: string): Promise<TypesetProfileDetail>;
  saveTypesetProfile(input: { name: string; profile: TypesetProfile }): Promise<TypesetProfileSaveResult>;
  updateTypesetProfile(
    id: string,
    patch: { name?: string; profile?: TypesetProfile }
  ): Promise<TypesetProfileSaveResult>;
  deleteTypesetProfile(id: string): Promise<{ ok: boolean }>;
  /** 「按规格排版」：把规格物化成模板库条目（Word 端走现有排版库套用通道）。 */
  materializeTypesetProfile(id: string): Promise<TypesetProfileMaterializeResult>;
  /**
   * 内置对话附件：把文件 base64 交给 Core 做确定性入库
   * （模板/范文 → 模板库 + 规格；.csl → 引用样式；文本 → 存盘），返回给模型的一行摘要。
   */
  ingestChatAttachment(input: { fileName: string; base64: string; sessionId?: string }): Promise<ChatAttachmentIngestResult>;
  /** 把一批附件归属到某个会话（上传时还不知道会话 id 时用）。 */
  bindChatAttachments(input: { sessionId: string; attachmentIds: string[] }): Promise<{ bound: number }>;
  /** 列出某个会话的附件（研究助手侧栏）。 */
  listChatAttachments(sessionId: string): Promise<{ attachments: ChatAttachmentEntry[] }>;
  /** 删除单个附件。 */
  deleteChatAttachment(id: string): Promise<{ deleted: number }>;
  /** 删除某个会话的全部附件（删除会话时同步清理）。 */
  deleteSessionChatAttachments(sessionId: string): Promise<{ deleted: number }>;
  /** 读取附件字节（图片缩略图）。 */
  getChatAttachmentFile(id: string): Promise<Blob>;
  /** 清理改造前遗留的未绑定会话附件（dryRun 只统计）。 */
  cleanupChatAttachments(input: { dryRun: boolean }): Promise<{
    dryRun: boolean;
    unbound: number;
    orphans: number;
    bytes: number;
    samples: string[];
  }>;
  /** 内置助手会话历史：整段会话 upsert（按消息 id 幂等），作为跨会话记忆的真源。 */
  appendChatHistory(input: {
    sessionId: string;
    backend: string;
    surface: 'reader' | 'workspace';
    title?: string;
    messages: Array<{ id: string; role: 'user' | 'assistant'; text: string; created?: string; meta?: unknown }>;
  }): Promise<{ written: number }>;
  /** 读取某个会话的历史消息（断线/换机器后恢复用）。 */
  getChatHistory(sessionId: string): Promise<{
    messages: Array<{ id: string; role: string; text: string; created: string; meta: unknown }>;
  }>;
  /** 列出历史会话（跨会话记忆概览）。 */
  listChatHistorySessions(options?: { surface?: 'reader' | 'workspace'; limit?: number }): Promise<{
    sessions: Array<{ id: string; backend: string; surface: string; title: string; updated: string; messageCount: number }>;
  }>;
  /** 删除某个会话的历史（删除会话时同步清理）。 */
  deleteChatHistory(sessionId: string): Promise<{ deleted: number }>;
  /** 后台长任务：列出某个会话的任务。 */
  listAgentTasks(options?: { sessionId?: string; limit?: number }): Promise<{ tasks: AgentTaskInfo[] }>;
  /** 停止一个后台任务（在轮次边界生效）。 */
  cancelAgentTask(taskId: string): Promise<{ task: AgentTaskInfo }>;
  /** 续跑一个被停止/中断/失败的任务。 */
  resumeAgentTask(taskId: string): Promise<{ task: AgentTaskInfo }>;
  /** 自动批准模式：按用户消息预判这项权限是否应当自动放行（不通过则交用户裁决）。 */
  evaluateAgentPermission(input: AgentPermissionEvaluateInput): Promise<AgentPermissionEvaluation>;
  /** Word 侧待执行队列（P2）：agent 排队，Word 加载项取到后弹确认再执行。 */
  listWordAddinActions(): Promise<{ actions: WordAddinQueuedAction[] }>;
  queueWordAddinAction(input: {
    kind: 'typeset-profile';
    profileId: string;
    requestedBy?: string;
  }): Promise<WordAddinQueuedAction>;
  cancelWordAddinAction(id: string): Promise<{ ok: boolean }>;
  checkWordAddinActions(input: {
    currentFormat?: WordAddinDocumentFormatSnapshot;
    documentName?: string;
  }): Promise<WordAddinQueuedActionCheck>;
  reportWordAddinActionResult(
    id: string,
    input: { status: 'applied' | 'failed' | 'skipped'; message?: string }
  ): Promise<{ ok: boolean }>;
  listJournals(): Promise<JournalRecord[]>;
  listManuscripts(options?: { writingId?: string }): Promise<ManuscriptRecord[]>;
  renameManuscript(
    id: string,
    title: string,
    options?: { syncWriting?: boolean }
  ): Promise<ManuscriptRecord>;
  /** 给稿件系列绑定 / 解绑语义写作稿（'' = 解除）。 */
  linkManuscriptWriting(id: string, writingId: string): Promise<ManuscriptRecord>;
  deleteManuscript(id: string, cascade?: boolean): Promise<void>;
  submissionStats(range?: { from?: string; to?: string }): Promise<SubmissionStats>;
  undoSubmissionOperation(operationId: string): Promise<SubmissionRecord>;
  listNotes(documentId: string, trash?: boolean): Promise<NoteRecord[]>;
  /** 独立笔记（不属于任何文献）：存于 notes.document_id=''；trash=true 查询回收站；projectId 过滤关联项目。 */
  listStandaloneNotes(trash?: boolean, projectId?: string): Promise<NoteRecord[]>;
  /** 灵感收件箱：跨文献 + 独立灵感；status / projectId 过滤（空=全部），counts 始终是全量。 */
  listIdeas(status?: IdeaStatus | '', limit?: number, projectId?: string): Promise<IdeaListResult>;
  createStandaloneNote(content: string): Promise<NoteRecord>;
  createNote(input: CreateNoteInput): Promise<NoteRecord>;
  updateNote(id: string, input: UpdateNoteInput): Promise<NoteRecord>;
  deleteNote(id: string): Promise<void>;
  restoreNote(id: string): Promise<{ ok: boolean }>;
  listNavigation(
    documentId: string
  ): Promise<Array<{ page: number; kind: string; label: string }>>;
  getNavigationStatus(documentId: string): Promise<NavigationStatus>;
  saveNavigation(
    documentId: string,
    nodes: Array<{ page: number; label: string }>,
    options?: { materialize?: boolean }
  ): Promise<Array<{ page: number; kind: string; label: string }>>;
  listSections(documentId: string): Promise<Array<{ page: number; kind: string; label: string }>>;
  buildNavigation(
    documentId: string,
    options?: { rebuild?: boolean; tocPages?: number[] }
  ): Promise<NavigationStatus>;
  /** 预览「按目录页生成目录」：解析目录页并估计页码偏移，不保存。 */
  previewTocNavigation(documentId: string, tocPages: number[]): Promise<TocNavigationPreview>;
  setNavigationEnabled(documentId: string, enabled: boolean): Promise<NavigationStatus>;
  getStructure(documentId: string): Promise<StructureNode[]>;
  /**
   * 内容块/章节识别（段落、标题、列表、题注、公式、脚注、参考文献）。
   * `lines: true` 额外返回逐行记录（行级定位用，体量大）；`text: false` 省略块文字。
   */
  getDocumentBlocks(
    documentId: string,
    options?: { text?: boolean; lines?: boolean }
  ): Promise<DocumentBlocks>;
  /**
   * 选区/复制要排除的区域（页眉页脚、页边页码、脚注块）。
   * 与内容块识别同源同版本，只回框不回文字。
   */
  getDocumentExclusionZones(documentId: string): Promise<DocumentExclusionZones>;
  /** 本篇文献全文检索（扫描整页文本，支持中文逐字空格与分页）。 */
  searchDocumentText(
    documentId: string,
    query: string,
    limit?: number,
    offset?: number
  ): Promise<DocumentTextSearchResult>;
  /**
   * 检索命中定位：扫描页先用本机 OCR 补行框，再按命中上下文对齐到具体一行。
   * 返回 `ready=false` 时说明这页暂时没有行坐标（message 可直接展示）。
   */
  locateSearchHit(
    documentId: string,
    page: number,
    input: { query: string; match?: string; snippet?: string; start?: number }
  ): Promise<SearchLocateResult>;
  /** 参考文献识别（文末列表 + 页下注条目 + 页面内引用标记）。 */
  getReferences(documentId: string): Promise<DocumentReferences>;
  /** 修改一条参考文献（识别条目 → 覆盖；手动条目 → 合并）。 */
  updateReferenceEntry(
    documentId: string,
    entryId: string,
    patch: ReferenceEntryInput
  ): Promise<DocumentReferences>;
  /** 新增一条手动参考文献条目。 */
  addReferenceEntry(documentId: string, input: ReferenceEntryInput): Promise<DocumentReferences>;
  /** 删除一条参考文献（识别条目隐藏，手动条目移除）。 */
  deleteReferenceEntry(documentId: string, entryId: string): Promise<DocumentReferences>;
  /** 清空该文献的全部参考文献编辑，恢复自动识别结果。 */
  resetReferenceEdits(documentId: string): Promise<DocumentReferences>;
  /** 目录预览：前 120 条 + 截断标记 + 状态（完整列表仍走 getNavigation）。 */
  getNavigationPreview(documentId: string): Promise<NavigationPreview>;
  /** 著作章节（目录派生）：目录不足/非著作时 available=false。 */
  getChapters(documentId: string): Promise<{
    chapters: Array<{ index: number; title: string; page: number; end_page: number; level: number }>;
    total_pages: number;
    available: boolean;
    source: 'navigation' | 'structure';
  }>;
  locateQuote(
    documentId: string,
    page: number,
    quote: string,
    region?: [number, number, number, number],
    options?: { pageOnly?: boolean }
  ): Promise<QuoteLocation>;
  listPageMasks(documentId: string): Promise<PageMaskRecord[]>;
  addPageMask(
    documentId: string,
    input: {
      page: number;
      scope?: 'page' | 'all' | 'odd' | 'even' | 'range' | 'exclude';
      rangeStart?: number;
      rangeEnd?: number;
      excludePages?: number[];
      x0: number;
      y0: number;
      x1: number;
      y1: number;
    }
  ): Promise<PageMaskRecord>;
  updatePageMask(
    documentId: string,
    maskId: string,
    input: {
      scope?: 'page' | 'all' | 'odd' | 'even' | 'range' | 'exclude';
      page?: number;
      rangeStart?: number;
      rangeEnd?: number;
      excludePages?: number[];
      x0?: number;
      y0?: number;
      x1?: number;
      y1?: number;
    }
  ): Promise<PageMaskRecord>;
  deletePageMask(documentId: string, maskId: string): Promise<void>;
  /** 页遮罩重建索引的进度/状态（改规则后进度条与失败原因）。 */
  getMaskIndexStatus(documentId: string): Promise<MaskIndexStatus>;
  getSettings(): Promise<SettingsMap>;
  /** 联网搜索设置（密钥只返回 has_key）。 */
  getWebSearchConfig(): Promise<WebSearchConfigRecord>;
  saveWebSearchConfig(input: WebSearchConfigUpdate): Promise<WebSearchConfigRecord>;
  testWebSearch(): Promise<WebSearchCheckResult>;
  /** 发送消息前写入本轮模式/联网开关，供 Core 做门禁与每轮预算。 */
  setAgentTurnContext(input: AgentTurnContextInput): Promise<{ ok: boolean }>;
  /** MCP bridge 专用：Core 联网检索（不供界面直接调用，保留路由契约）。 */
  webSearch(input: { agentName: string; queries: string[]; count?: number; question?: string }): Promise<{ ok: boolean; data: WebSearchResponse }>;
  /** MCP bridge 专用：Core 网页抓取。 */
  webFetch(input: { agentName: string; url: string }): Promise<{ ok: boolean; data: WebFetchResponse }>;
  listBackups(): Promise<BackupRecord[]>;
  createBackup(includeLogs?: boolean): Promise<{ backup: BackupRecord; files: number }>;
  verifyBackup(name: string): Promise<BackupVerification>;
  restoreBackup(name: string): Promise<{ marker: string; pending: PendingRestore }>;
  getDiagnostics(): Promise<DiagnosticsReport>;
  getMaintenanceStatus(): Promise<MaintenanceStatus>;
  /** 清空全部本地用户数据（文献、笔记、批注、索引、缓存、备份）；不可恢复。 */
  clearUserData(): Promise<ClearUserDataResult>;
  /** 文件健康检查：只 stat 文献文件是否存在，不读正文。 */
  getFileHealth(): Promise<FileHealthReport>;
  /** 按题录重命名资料目录里的 PDF 副本（历史 sha256 文件名会被整理）。 */
  renameStoredPdfs(): Promise<StoredPdfRenameReport>;
  startBackupJob(includeLogs?: boolean): Promise<{ jobId: string }>;
  getBackupJob(id: string): Promise<BackupJobRecord>;
  cancelBackupJob(id: string): Promise<BackupJobRecord>;
  createDiagnosticsPackage(): Promise<{ path: string; name: string; bytes: number }>;
  listDiagnosticsPackages(): Promise<DiagnosticsPackageRecord[]>;
  getZoteroConfig(): Promise<ZoteroConfigRecord>;
  updateZoteroConfig(input: {
    mode?: 'local' | 'cloud' | 'webdav';
    library_type?: 'users' | 'groups';
    library_id?: string;
    webdav_url?: string;
    webdav_user?: string;
    api_key?: string;
    webdav_password?: string;
    clear_key?: boolean;
    clear_password?: boolean;
  }): Promise<ZoteroConfigRecord>;
  testZotero(): Promise<ZoteroProbeResult>;
  /** Zotero 只读诊断：连接模式、成功/失败原因与细节；不含任何密钥。 */
  diagnoseZotero(): Promise<{
    mode: 'local' | 'cloud' | 'webdav';
    mode_name: string;
    ok: boolean;
    message: string;
    detail: string[];
    suggested_library_id?: string;
  }>;
  listZoteroCollections(): Promise<ZoteroCollection[]>;
  /**
   * 增量同步一个 Zotero collection 到本地文献库（只读 Zotero，不写回）。
   * 新增插入、已有条目按 key 就地更新；Zotero 侧删除只标记 `zotero_missing`，
   * 不删除本地文献/标签/笔记/批注；连续调用幂等。
   */
  syncZoteroCollection(collectionKey: string): Promise<ZoteroCollectionSyncReport>;
  listZoteroItems(collection?: string, start?: number, q?: string): Promise<ZoteroItem[]>;
  openZoteroItem(
    itemKey: string,
    confirmDuplicate?: boolean,
    groupAsVersion?: boolean
  ): Promise<DocumentDetail>;
  /** 一个 Zotero 条目下的全部 PDF 附件（P2；第一条为「默认」）。 */
  listZoteroAttachments(itemKey: string): Promise<ZoteroPdfAttachment[]>;
  snapshotZoteroDocument(documentId: string): Promise<DocumentDetail>;
  previewZoteroAnnotations(documentId: string): Promise<ZoteroAnnotationImportReport>;
  importZoteroAnnotations(documentId: string): Promise<ZoteroAnnotationImportReport>;
  getParsingConfig(): Promise<ParsingConfigRecord>;
  updateParsingConfig(input: ParsingConfigUpdate): Promise<ParsingConfigRecord>;
  /** 本机 Tesseract 语言包目录/安装状态/当前选择（不联网）。 */
  getOcrLanguages(): Promise<OcrLanguageStatus>;
  /** 显式触发后台下载语言包；立即返回 job.running=true 的状态，界面轮询 getOcrLanguages。 */
  downloadOcrLanguages(codes: string[]): Promise<OcrLanguageStatus>;
  checkParsing(): Promise<ParsingCheckResult>;
  recognizePage(documentId: string, page: number, scale?: number): Promise<OcrPageResult>;
  getOutline(documentId: string): Promise<OutlineResult>;
  recognizeRegion(
    documentId: string,
    page: number,
    region: { x0: number; y0: number; x1: number; y1: number }
  ): Promise<RegionOcrResult>;
  startOcrRegionJob(
    documentId: string,
    page: number,
    region: { x0: number; y0: number; x1: number; y1: number }
  ): Promise<{ jobId: string }>;
  getOcrRegionJob(documentId: string, jobId: string): Promise<OcrJobRecord>;
  cancelOcrRegionJob(documentId: string, jobId: string): Promise<OcrJobRecord>;
  /** 整本书 OCR（逐页识别并写入页文本）；同一篇文献同时只跑一个任务。 */
  startBookOcr(
    documentId: string,
    options?: { fromPage?: number; scale?: number }
  ): Promise<BookOcrJobRecord>;
  getBookOcrJob(documentId: string): Promise<BookOcrJobRecord>;
  pauseBookOcr(documentId: string, jobId: string): Promise<BookOcrJobRecord>;
  resumeBookOcr(documentId: string, jobId: string): Promise<BookOcrJobRecord>;
  cancelBookOcr(documentId: string, jobId: string): Promise<BookOcrJobRecord>;
  /** 所有整本 OCR 任务（含刚结束的，用于工作台展示进度）。 */
  listBookOcrJobs(): Promise<{ jobs: BookOcrJobRecord[] }>;
  /**
   * 批量 OCR 覆盖（持久状态）：卡片/阅读工具栏的「OCR 32/480」「已完整」标识。
   * 与 listBookOcrJobs 不同，它查库，任务结束与重启后仍然有效。
   */
  getOcrOverview(documentIds: string[]): Promise<DocumentOcrStatus[]>;
  getPageText(documentId: string, page: number): Promise<PageTextRecord>;
  /** 页数据：归一化行坐标 + 该页生效遮罩（文字层/高亮对齐用）。 */
  getPageData(documentId: string, page: number): Promise<PageData>;
  /** 页图 PNG（可请求缩小宽度；服务端只缩小不放大）。 */
  getPageImage(documentId: string, page: number, width?: number): Promise<Blob>;
  /** 缩略图 PNG（固定小宽度）。 */
  getThumbnail(documentId: string, page: number): Promise<Blob>;
  savePageText(
    documentId: string,
    page: number,
    text: string
  ): Promise<{ text: string; origin: string; boxes: string }>;
  /* ---- Agent compute 模型（独立于翻译模型） ---- */
  getComputeConfig(): Promise<ComputeConfigRecord>;
  updateComputeConfig(input: ComputeConfigUpdate): Promise<ComputeConfigRecord>;
  /* ---- 模型服务：服务商注册表 + 用途分配 ---- */
  getModelCatalog(): Promise<ModelCatalogRecord>;
  saveModelProviders(providers: ModelProviderRecord[]): Promise<ModelCatalogRecord>;
  setModelTask(task: ModelTaskId, profileId: string | null): Promise<ModelCatalogRecord>;
  /* ---- 翻译 ---- */
  getTranslationConfig(): Promise<TranslationConfigRecord>;
  updateTranslationConfig(input: TranslationConfigUpdate): Promise<TranslationConfigRecord>;
  probeTranslation(targetLanguage?: string): Promise<TranslationProbeResult>;
  getTranslationSummary(documentId: string): Promise<DocumentTranslationSummary>;
  /** 锚点详情（译文段 + 原文位置/行框）；调试图或外部宿主按锚点定位时用。 */
  getTranslationAnchor(
    documentId: string,
    anchorId: string
  ): Promise<{ anchor: TranslationAnchorRecord; segment: TranslationSegmentRecord | null }>;
  getTranslationSecretStatus(): Promise<{ name: string; configured: boolean }>;
  getTranslationPages(documentId: string): Promise<TranslationPageSummary[]>;
  getTranslationPage(
    documentId: string,
    page: number,
    targetLanguage?: string
  ): Promise<TranslationPagePayload>;
  getTranslationJob(documentId: string): Promise<TranslationJobRecord>;
  startTranslation(
    documentId: string,
    options?: { page?: number | 'all'; targetLanguage?: string; force?: boolean }
  ): Promise<TranslationJobRecord>;
  stopTranslation(documentId: string): Promise<TranslationJobRecord>;
  editTranslationSegment(
    documentId: string,
    segmentId: string,
    text: string
  ): Promise<TranslationSegmentRecord>;
  restoreTranslationSegment(
    documentId: string,
    segmentId: string
  ): Promise<TranslationSegmentRecord>;
  retranslateTranslationSegment(
    documentId: string,
    segmentId: string,
    targetLanguage?: string
  ): Promise<TranslationSegmentRecord>;
  updateSettings(patch: SettingsMap): Promise<SettingsMap>;
  /** 内容安全二次判定：调用模型服务商的 moderation 接口（始终开启，无用户开关）。 */
  reviewGeneratedContent(input: { text: string }): Promise<SafetyReviewResult>;
  searchLibrary(query: string, kinds: LibrarySearchKind[]): Promise<LibrarySearchHit[]>;
  /** 命中检索条件的文献 id（文献库的搜索过滤用）。 */
  searchLibraryDocuments(query: string, kinds: LibrarySearchKind[]): Promise<string[]>;
  migrateLegacy(legacyDir: string): Promise<LegacyMigrationReport>;
}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  const body = text ? (JSON.parse(text) as T | ApiErrorBody) : null;
  if (!response.ok) {
    const error = body as ApiErrorBody | null;
    throw new ApiRequestError(
      response.status,
      error?.message ?? error?.error ?? `HTTP ${response.status}`,
      error?.error,
      error?.details
    );
  }
  return body as T;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  // base 统一带上 API 前缀：下面所有路径都不再硬编码 ``。
  const base = `${options.baseUrl.replace(/\/+$/, '')}${API_PREFIX}`;
  const headers = { [TOKEN_HEADER]: options.token };

  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers: { ...headers, ...(init?.body ? { 'content-type': 'application/json' } : {}) }
    });
    return readJson<T>(response);
  };

  /** GET 任务状态的有限重试：网络错误/5xx/截断 gzip 时重试，4xx 不重试。 */
  const requestRetry = async <T>(
    path: string,
    attempts = 3
  ): Promise<T> => {
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await request<T>(path);
      } catch (error) {
        lastError = error;
        if (error instanceof ApiRequestError && error.status < 500) throw error;
        if (attempt < attempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }
    throw lastError;
  };

  /** 二进制下载（页图/缩略图）：错误响应仍是 JSON，按 ApiRequestError 抛出。 */
  const requestBlob = async (path: string): Promise<Blob> => {
    const response = await fetch(`${base}${path}`, { headers });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      let payload: ApiErrorBody | null = null;
      try {
        payload = text ? (JSON.parse(text) as ApiErrorBody) : null;
      } catch {
        payload = null;
      }
      throw new ApiRequestError(
        response.status,
        (payload?.message ?? payload?.error ?? text) || `HTTP ${response.status}`,
        payload?.error,
        payload?.details
      );
    }
    return response.blob();
  };

  return {
    reviewGeneratedContent: (input) =>
      request<SafetyReviewResult>('/safety/review', {
        method: 'POST',
        body: JSON.stringify({ text: input.text })
      }),

    health: () => request<HealthResponse>('/health'),

    listDocuments: (trash) =>
      request<DocumentSummary[]>(`/documents${trash ? '?trash=true' : ''}`),

    getDocument: (id) => request<DocumentDetail>(`/documents/${encodeURIComponent(id)}`),

    listCitationParts: (documentId) =>
      request<{ parts: SavedCitationPart[] }>(
        `/documents/${encodeURIComponent(documentId)}/citation-parts`
      ).then((payload) => payload.parts ?? []),

    createCitationPart: (documentId, input) =>
      request<SavedCitationPart>(`/documents/${encodeURIComponent(documentId)}/citation-parts`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    updateCitationPart: (documentId, partId, input) =>
      request<SavedCitationPart>(
        `/documents/${encodeURIComponent(documentId)}/citation-parts/${encodeURIComponent(partId)}`,
        { method: 'PUT', body: JSON.stringify(input) }
      ),

    deleteCitationPart: (documentId, partId) =>
      request<{ deleted: boolean }>(
        `/documents/${encodeURIComponent(documentId)}/citation-parts/${encodeURIComponent(partId)}`,
        { method: 'DELETE' }
      ),

    getDocumentFileLocation: (id) =>
      request<DocumentFileLocation>(
        `/documents/${encodeURIComponent(id)}/file-location`
      ),

    importDocument: (path, confirmLarge = false, confirmDuplicate = false, groupAsVersion = false) =>
      request<DocumentDetail>('/documents/import', {
        method: 'POST',
        body: JSON.stringify({ path, confirmLarge, confirmDuplicate, groupAsVersion })
      }),

    startDocumentImport: (path, confirmLarge = false, confirmDuplicate = false, groupAsVersion = false) =>
      request<{ jobId: string }>('/documents/import/start', {
        method: 'POST',
        body: JSON.stringify({ path, confirmLarge, confirmDuplicate, groupAsVersion })
      }),

    async startDocumentUpload(
      file,
      filename,
      confirmLarge = false,
      confirmDuplicate = false,
      groupAsVersion = false
    ) {
      const form = new FormData();
      form.append('file', file, filename);
      const response = await fetch(`${base}/documents/import/start`, {
        method: 'POST',
        headers: {
          ...headers,
          ...(confirmLarge ? { 'x-studianda-confirm-large': 'true' } : {}),
          ...(confirmDuplicate ? { 'x-studianda-confirm-duplicate': 'true' } : {}),
          ...(groupAsVersion ? { 'x-studianda-group-version': 'true' } : {})
        },
        body: form
      });
      return readJson<{ jobId: string }>(response);
    },

    getDocumentImportJob: (id) =>
      request<ImportJobRecord>(`/documents/import/jobs/${encodeURIComponent(id)}`),

    cancelDocumentImport: (id) =>
      request<ImportJobRecord>(`/documents/import/jobs/${encodeURIComponent(id)}/cancel`, {
        method: 'POST'
      }),

    async uploadDocument(
      file,
      filename,
      confirmLarge = false,
      confirmDuplicate = false,
      groupAsVersion = false
    ) {
      const form = new FormData();
      form.append('file', file, filename);
      const response = await fetch(`${base}/documents`, {
        method: 'POST',
        headers: {
          ...headers,
          ...(confirmLarge ? { 'x-studianda-confirm-large': 'true' } : {}),
          ...(confirmDuplicate ? { 'x-studianda-confirm-duplicate': 'true' } : {}),
          ...(groupAsVersion ? { 'x-studianda-group-version': 'true' } : {})
        },
        body: form
      });
      return readJson<DocumentDetail & { chunks?: number }>(response);
    },

    relinkDocument: (id, path, confirmLarge = false) =>
      request<RelinkResult>(`/documents/${encodeURIComponent(id)}/relink`, {
        method: 'POST',
        body: JSON.stringify({ path, confirmLarge })
      }),

    async relinkDocumentFile(id, file, confirmLarge = false) {
      const form = new FormData();
      form.append('file', file, 'replacement.pdf');
      const response = await fetch(`${base}/documents/${encodeURIComponent(id)}/relink`, {
        method: 'POST',
        headers: {
          ...headers,
          ...(confirmLarge ? { 'x-studianda-confirm-large': 'true' } : {})
        },
        body: form
      });
      return readJson<RelinkResult>(response);
    },

    getDocumentFileSource: (id) => ({
      url: `${base}/documents/${encodeURIComponent(id)}/file`,
      httpHeaders: headers
    }),

    async getDocumentFile(id) {
      const response = await fetch(`${base}/documents/${encodeURIComponent(id)}/file`, {
        headers
      });
      if (!response.ok) {
        const text = await response.text();
        let message = `HTTP ${response.status}`;
        try {
          const body = JSON.parse(text) as ApiErrorBody;
          message = body.message ?? body.error ?? message;
        } catch {
          // 保持 HTTP 状态码
        }
        throw new Error(message);
      }
      return response.arrayBuffer();
    },

    updateDocument: (id, input) =>
      request<DocumentDetail>(`/documents/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input)
      }),

    enrichDocumentFromDoi: (id, input) =>
      request<{ ok: boolean; document: DocumentDetail; appliedFields: string[] }>(
        `/documents/${encodeURIComponent(id)}/enrich-doi`,
        {
          method: 'POST',
          body: JSON.stringify(input ?? {})
        }
      ),

    listFolders: () => request<FolderOverview>('/folders'),

    createFolder: (name) =>
      request<FolderSummary>('/folders', {
        method: 'POST',
        body: JSON.stringify({ name })
      }),

    renameFolder: (id, name) =>
      request<FolderSummary>(`/folders/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name })
      }),

    deleteFolder: (id) =>
      request<{ movedDocuments: number }>(`/folders/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      }),

    moveDocument: (id, input) =>
      request<DocumentDetail>(`/documents/${encodeURIComponent(id)}/move`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    listProjects: (includeArchived) =>
      request<ProjectSummary[]>(`/projects${includeArchived ? '?archived=true' : ''}`),

    createProject: (input) =>
      request<ProjectSummary>('/projects', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    updateProject: (id, input) =>
      request<ProjectSummary>(`/projects/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input)
      }),

    deleteProject: (id) =>
      request<ProjectDeleteResult>(`/projects/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      }),

    listProjectDocuments: (id) =>
      request<ProjectDocumentRecord[]>(`/projects/${encodeURIComponent(id)}/documents`),

    addProjectDocument: (id, documentId) =>
      request<ProjectDocumentRecord>(`/projects/${encodeURIComponent(id)}/documents`, {
        method: 'POST',
        body: JSON.stringify({ documentId })
      }),

    deleteProjectDocument: (id, documentId) =>
      request<{ ok: boolean }>(
        `/projects/${encodeURIComponent(id)}/documents/${encodeURIComponent(documentId)}`,
        { method: 'DELETE' }
      ),

    listProjectFolders: (projectId) =>
      request<ProjectFolderRecord[]>(`/projects/${encodeURIComponent(projectId)}/folders`),

    createProjectFolder: (projectId, path) =>
      request<ProjectFolderRecord>(`/projects/${encodeURIComponent(projectId)}/folders`, {
        method: 'POST',
        body: JSON.stringify({ path })
      }),

    renameProjectFolder: (projectId, from, to) =>
      request<{ ok: boolean }>(`/projects/${encodeURIComponent(projectId)}/folders`, {
        method: 'PATCH',
        body: JSON.stringify({ from, to })
      }),

    deleteProjectFolder: (projectId, path) =>
      request<{ ok: boolean }>(
        `/projects/${encodeURIComponent(projectId)}/folders?path=${encodeURIComponent(path)}`,
        { method: 'DELETE' }
      ),

    updateProjectItem: (projectId, kind, itemId, input) =>
      request<{ ok: boolean }>(
        `/projects/${encodeURIComponent(projectId)}/items/${encodeURIComponent(kind)}/${encodeURIComponent(itemId)}`,
        { method: 'PATCH', body: JSON.stringify(input) }
      ),

    getWork: (id) => request<WorkDetail>(`/works/${encodeURIComponent(id)}`),

    createWork: (input) =>
      request<WorkDetail>('/works', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    setWorkPrimary: (id, primaryDocumentId) =>
      request<WorkDetail>(`/works/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ primaryDocumentId })
      }),

    dissolveWork: (id) =>
      request<{ dissolved: true }>(`/works/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    addWorkDocument: (id, documentId) =>
      request<WorkDetail>(`/works/${encodeURIComponent(id)}/documents`, {
        method: 'POST',
        body: JSON.stringify({ documentId })
      }),

    removeWorkDocument: (id, documentId) =>
      request<WorkMemberRemoval>(
        `/works/${encodeURIComponent(id)}/documents/${encodeURIComponent(documentId)}`,
        { method: 'DELETE' }
      ),

    listWorkSuggestions: () => request<WorkSuggestionList>('/works/suggestions'),

    dismissWorkSuggestion: (key) =>
      request<{ dismissed: boolean }>('/works/suggestions/dismiss', {
        method: 'POST',
        body: JSON.stringify({ key })
      }),

    uploadNoteAsset: (input) =>
      request<NoteAssetRecord>('/note-assets', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    listNoteAssetAiSources: () =>
      request<{ assets: NoteAssetProvenanceEntry[] }>('/note-assets/provenance').then(
        (body) => body.assets ?? []
      ),

    getNoteAsset: (file) => requestBlob(`/note-assets/${encodeURIComponent(file)}`),

    listBacklinks: (input) => {
      const query = new URLSearchParams({
        kind: input.kind,
        documentId: input.documentId
      });
      if (input.id) query.set('id', input.id);
      return request<BacklinkRecord[]>(`/backlinks?${query.toString()}`);
    },

    getReferenceGraph: (options) => {
      const query = new URLSearchParams();
      if (options?.all === true) query.set('all', '1');
      if (typeof options?.limit === 'number') query.set('limit', String(options.limit));
      if (typeof options?.offset === 'number') query.set('offset', String(options.offset));
      if (options?.kinds && options.kinds.length > 0) query.set('kinds', options.kinds.join(','));
      const search = options?.search?.trim();
      if (search) query.set('search', search);
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<ReferenceGraph>(`/reference-graph${suffix}`);
    },

    gcNoteAssets: (dryRun = false, includeDeleted = false) =>
      request<NoteAssetGcReport>('/note-assets/gc', {
        method: 'POST',
        body: JSON.stringify({ dryRun, includeDeleted })
      }),

    getNoteAssetUsage: () => request<NoteAssetUsage>('/note-assets/usage'),

    purgeNote: (id) =>
      request<NotePurgeResult>(`/notes/${encodeURIComponent(id)}/purge`, {
        method: 'DELETE'
      }),

    purgeAnnotation: (id) =>
      request<NotePurgeResult>(`/annotations/${encodeURIComponent(id)}/purge`, {
        method: 'DELETE'
      }),

    restoreAnnotation: (id) =>
      request<{ ok: boolean }>(`/annotations/${encodeURIComponent(id)}/restore`, {
        method: 'POST'
      }),

    subscribeNotesChanges: (handler, eventOptions) => {
      if (typeof EventSource === 'undefined') {
        try {
          eventOptions?.onError?.(new Event('error'));
        } catch {
          // 忽略环境异常
        }
        return () => undefined;
      }
      const source = new EventSource(
        `${base}/notes/events?token=${encodeURIComponent(options.token)}`
      );
      source.onopen = () => eventOptions?.onOpen?.();
      source.onerror = (event) => eventOptions?.onError?.(event);
      source.onmessage = (event) => {
        try {
          handler(JSON.parse(event.data) as NotesChangeEvent);
        } catch {
          // 忽略单条损坏事件
        }
      };
      return () => source.close();
    },

    listNoteFolders: () => request<NoteFolderRecord[]>('/notes/folders'),

    createNoteFolder: (path) =>
      request<NoteFolderRecord>('/notes/folders', {
        method: 'POST',
        body: JSON.stringify({ path })
      }),

    renameNoteFolder: (from, to) =>
      request<NoteFolderOperationResult>('/notes/folders/rename', {
        method: 'POST',
        body: JSON.stringify({ from, to })
      }),

    deleteNoteFolder: (path) =>
      request<NoteFolderOperationResult>(
        `/notes/folders?path=${encodeURIComponent(path)}`,
        { method: 'DELETE' }
      ),

    moveNoteToFolder: (id, folderPath) =>
      request<{ ok: boolean }>(`/notes/${encodeURIComponent(id)}/folder`, {
        method: 'PATCH',
        body: JSON.stringify({ folderPath })
      }),

    reorderStandaloneNotes: (folderPath, ids) =>
      request<{
        ok: boolean;
        folders: NoteFolderRecord[];
        notes: Array<{ id: string; folderPath: string }>;
      }>('/notes/reorder', {
        method: 'POST',
        body: JSON.stringify({ folderPath, ids })
      }),

    batchDeleteStandaloneNotes: (ids) =>
      request<{ ok: boolean; deleted: number }>('/notes/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ ids })
      }),

    batchMoveStandaloneNotes: (ids, folderPath) =>
      request<{ ok: boolean; moved: number }>('/notes/batch-move', {
        method: 'POST',
        body: JSON.stringify({ ids, folderPath })
      }),

    listNoteTags: () => request<string[]>('/notes/tags'),

    setNoteTags: (id, tags) =>
      request<{ ok: boolean; tags: string[] }>(`/notes/${encodeURIComponent(id)}/tags`, {
        method: 'PUT',
        body: JSON.stringify({ tags })
      }),

    reindexNoteAssets: () =>
      request<NoteAssetReindexResult>('/note-assets/reindex', {
        method: 'POST'
      }),

    startNoteAssetReindex: () =>
      request<NoteAssetReindexJob>('/note-assets/reindex/start', {
        method: 'POST'
      }),

    getNoteAssetReindexStatus: () =>
      request<NoteAssetReindexJob>('/note-assets/reindex/status'),

    deleteDocument: (id) =>
      request<{ ok: boolean }>(`/documents/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      }),

    async exportDocument(id) {
      const response = await fetch(`${base}/documents/${encodeURIComponent(id)}/export`, {
        headers
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `HTTP ${response.status}`);
      }
      return response.text();
    },

    async exportAnnotatedPdf(id) {
      const response = await fetch(
        `${base}/documents/${encodeURIComponent(id)}/annotated.pdf`,
        { headers }
      );
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `HTTP ${response.status}`);
      }
      return {
        bytes: await response.arrayBuffer(),
        placed: Number(response.headers.get('x-studianda-placed') ?? 0),
        unplaced: Number(response.headers.get('x-studianda-unplaced') ?? 0)
      };
    },

    restoreDocument: (id) =>
      request<{ ok: boolean }>(`/documents/${encodeURIComponent(id)}/restore`, {
        method: 'POST'
      }),

    purgeDocument: (id, confirmName) =>
      request<{ ok: boolean }>(`/documents/${encodeURIComponent(id)}/purge`, {
        method: 'POST',
        body: JSON.stringify({ confirmName })
      }),

    setDocumentTags: (id, tags) =>
      request<{ ok: boolean; tags: string[] }>(
        `/documents/${encodeURIComponent(id)}/tags`,
        { method: 'PUT', body: JSON.stringify({ tags }) }
      ),

    setDocumentAuthor: (id, author) =>
      request<DocumentDetail>(`/documents/${encodeURIComponent(id)}/author`, {
        method: 'PUT',
        body: JSON.stringify({ author })
      }),

    listAnnotations: (documentId, trash = false) =>
      request<AnnotationRecord[]>(
        `/documents/${encodeURIComponent(documentId)}/annotations${trash ? '?trash=true' : ''}`
      ),

    createAnnotation: (input) =>
      request<AnnotationRecord>('/annotations', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    updateAnnotation: (id, input) =>
      request<AnnotationRecord>(`/annotations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input)
      }),

    mergeAnnotations: (targetId, sourceId) =>
      request<AnnotationMergeResult>('/annotations/merge', {
        method: 'POST',
        body: JSON.stringify({ targetId, sourceId })
      }),

    undoAnnotationMerge: (mergeId) =>
      request<AnnotationMergeUndoResult>(
        `/annotation-merges/${encodeURIComponent(mergeId)}/undo`,
        { method: 'POST', body: '{}' }
      ),

    splitAnnotation: (id) =>
      request<AnnotationSplitResult>(`/annotations/${encodeURIComponent(id)}/split`, {
        method: 'POST',
        body: '{}'
      }),

    listAnnotationLinks: (documentId) =>
      request<{ links: AnnotationLinkRecord[] }>(
        `/documents/${encodeURIComponent(documentId)}/annotation-links`
      ).then((payload) => payload.links ?? []),

    createAnnotationLink: (input) =>
      request<AnnotationLinkRecord>('/annotation-links', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    async deleteAnnotationLink(id) {
      const response = await fetch(`${base}/annotation-links/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `HTTP ${response.status}`);
      }
    },

    async deleteAnnotation(id) {
      const response = await fetch(`${base}/annotations/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `HTTP ${response.status}`);
      }
    },

    listBookmarks: (documentId) =>
      request<{ bookmarks: BookmarkRecord[] }>(
        `/documents/${encodeURIComponent(documentId)}/bookmarks`
      ).then((payload) => payload.bookmarks ?? []),

    createBookmark: (documentId, input) =>
      request<BookmarkRecord>(`/documents/${encodeURIComponent(documentId)}/bookmarks`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    updateBookmark: (documentId, bookmarkId, input) =>
      request<BookmarkRecord>(
        `/documents/${encodeURIComponent(documentId)}/bookmarks/${encodeURIComponent(bookmarkId)}`,
        { method: 'PATCH', body: JSON.stringify(input) }
      ),

    async deleteBookmark(documentId, bookmarkId) {
      await request<{ ok: boolean }>(
        `/documents/${encodeURIComponent(documentId)}/bookmarks/${encodeURIComponent(bookmarkId)}`,
        { method: 'DELETE' }
      );
    },

    async listSubmissions(filters = {}) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value === undefined || value === '') continue;
        params.set(
          key === 'journalId'
            ? 'journal_id'
            : key === 'manuscriptId'
              ? 'manuscript_id'
              : key === 'writingId'
                ? 'writing_id'
                : key,
          typeof value === 'boolean' ? (value ? '1' : '0') : String(value)
        );
      }
      const suffix = params.toString() ? `?${params.toString()}` : '';
      return request<SubmissionListResult>(`/submissions${suffix}`);
    },

    getSubmission: (id) => request<SubmissionRecord>(`/submissions/${encodeURIComponent(id)}`),

    createSubmission: (input) =>
      request<SubmissionRecord>('/submissions', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    updateSubmission: (id, input) =>
      request<SubmissionRecord>(`/submissions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input)
      }),

    async deleteSubmission(id) {
      await request<{ ok: boolean }>(`/submissions/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      });
    },

    addSubmissionStage: (id, input) =>
      request<SubmissionRecord>(`/submissions/${encodeURIComponent(id)}/stages`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    updateSubmissionStage: (id, stageId, input) =>
      request<SubmissionRecord>(
        `/submissions/${encodeURIComponent(id)}/stages/${encodeURIComponent(stageId)}`,
        { method: 'PATCH', body: JSON.stringify(input) }
      ),

    deleteSubmissionStage: (id, stageId) =>
      request<SubmissionRecord>(
        `/submissions/${encodeURIComponent(id)}/stages/${encodeURIComponent(stageId)}`,
        { method: 'DELETE' }
      ),

    ackSubmissionReminder: (id) =>
      request<SubmissionRecord>(`/submissions/${encodeURIComponent(id)}/reminder/ack`, {
        method: 'POST'
      }),

    snoozeSubmissionReminder: (id, days) =>
      request<SubmissionRecord>(`/submissions/${encodeURIComponent(id)}/reminder/snooze`, {
        method: 'POST',
        body: JSON.stringify({ days })
      }),

    listDueSubmissions: () =>
      request<{ submissions: SubmissionRecord[] }>('/submissions/reminders/due').then(
        (payload) => payload.submissions ?? []
      ),

    // 工作台：一次取一屏所需统计；心跳按增量上报。
    getDashboard: (days = 365) =>
      request<DashboardOverview>(`/dashboard?days=${encodeURIComponent(String(days))}`),

    recordReading: (input) =>
      request<RecordReadingResult>('/dashboard/reading', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    recordLearningActivity: (input) =>
      request<RecordLearningActivityResult>('/dashboard/activity', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    listTodos: (status = 'open') =>
      request<TodoListResult>(`/todos?status=${encodeURIComponent(status)}`),

    createTodo: (input) =>
      request<TodoRecord>('/todos', { method: 'POST', body: JSON.stringify(input) }),

    updateTodo: (id, input) =>
      request<TodoRecord>(`/todos/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input)
      }),

    deleteTodo: (id) =>
      request<{ deleted: boolean }>(`/todos/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    listWritings: (options = {}) => {
      const params = new URLSearchParams();
      if (options.projectId) params.set('projectId', options.projectId);
      if (options.sourceNoteId) params.set('sourceNoteId', options.sourceNoteId);
      const suffix = params.toString() ? `?${params.toString()}` : '';
      return request<ManuscriptSummary[]>(`/writings${suffix}`);
    },

    listExternalWritings: () =>
      request<{ writings: ExternalWritingRecord[] }>('/external-writings').then(
        (payload) => payload.writings ?? []
      ),

    linkExternalWriting: (input) =>
      request<ExternalWritingRecord>('/external-writings', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    createExternalWord: (input) =>
      request<ExternalWritingRecord>('/external-writings/new-docx', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    unlinkExternalWriting: (id) =>
      request<{ deleted: boolean }>(`/external-writings/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      }),

    setExternalWritingProject: (id, projectId) =>
      request<ExternalWritingRecord>(`/external-writings/${encodeURIComponent(id)}/project`, {
        method: 'PATCH',
        body: JSON.stringify({ projectId })
      }),

    listProjectWritings: (projectId) =>
      request<{ writings: ManuscriptSummary[] }>(
        `/projects/${encodeURIComponent(projectId)}/writings`
      ).then((payload) => payload.writings ?? []),

    createWritingFromNote: (noteId, input = {}) =>
      request<ManuscriptFile>(`/writings/from-note/${encodeURIComponent(noteId)}`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    setWritingProject: (id, projectId) =>
      request<{ ok: boolean }>(`/writings/${encodeURIComponent(id)}/project`, {
        method: 'PATCH',
        body: JSON.stringify({ projectId })
      }),

    listWritingFolders: () => request<WritingFolderRecord[]>('/writing-folders'),

    createWritingFolder: (path) =>
      request<WritingFolderRecord>('/writing-folders', {
        method: 'POST',
        body: JSON.stringify({ path })
      }),

    renameWritingFolder: (from, to) =>
      request<{ ok: boolean }>('/writing-folders', {
        method: 'PATCH',
        body: JSON.stringify({ from, to })
      }),

    deleteWritingFolder: (path) =>
      request<{ ok: boolean }>(`/writing-folders?path=${encodeURIComponent(path)}`, {
        method: 'DELETE'
      }),

    setWritingFolder: (id, folderPath) =>
      request<{ ok: boolean }>(`/writings/${encodeURIComponent(id)}/folder`, {
        method: 'PATCH',
        body: JSON.stringify({ folderPath })
      }),

    setExternalWritingFolder: (id, folderPath) =>
      request<{ ok: boolean }>(`/external-writings/${encodeURIComponent(id)}/folder`, {
        method: 'PATCH',
        body: JSON.stringify({ folderPath })
      }),

    structureOverview: () => request<StructureLibraryOverview>('/structure/library'),

    listArgumentRecords: () => request<ArgumentRecordSummary[]>('/argument/records'),

    getArgumentRecord: (documentId) =>
      request<ArgumentRecord>(`/argument/records/${encodeURIComponent(documentId)}`),

    saveArgumentRecord: (record) =>
      request<ArgumentRecord>(`/argument/records/${encodeURIComponent(record.documentId)}`, {
        method: 'PUT',
        body: JSON.stringify(record)
      }),

    startArgumentExtract: (documentId, options = {}) =>
      request<{ taskId: string }>(`/argument/records/${encodeURIComponent(documentId)}/extract`, {
        method: 'POST',
        body: JSON.stringify({ ...(options.force ? { force: true } : {}) })
      }),

    getArgumentTask: (taskId) =>
      request<ArgumentTaskStatus>(`/argument/tasks/${encodeURIComponent(taskId)}`),

    listArgumentTasks: (options = {}) => {
      const params = new URLSearchParams();
      if (options.kind) params.set('kind', options.kind);
      if (options.status) params.set('status', options.status);
      if (options.limit) params.set('limit', String(options.limit));
      const query = params.toString();
      return request<ArgumentTaskStatus[]>(`/argument/tasks${query ? `?${query}` : ''}`);
    },

    getArgumentRecordHistory: (documentId) =>
      request<ArgumentRecordHistoryEntry[]>(`/argument/records/${encodeURIComponent(documentId)}/history`),

    restoreArgumentRecordVersion: (documentId, historyId) =>
      request<ArgumentRecord>(
        `/argument/records/${encodeURIComponent(documentId)}/history/${encodeURIComponent(String(historyId))}/restore`,
        { method: 'POST' }
      ),

    listArgumentClusters: () => request<ArgumentClusterSummary[]>('/argument/clusters'),

    getArgumentCluster: (id) =>
      request<ArgumentClusterRecord>(`/argument/clusters/${encodeURIComponent(id)}`),

    getArgumentClusterLog: (id) =>
      request<ArgumentClusterLogEntry[]>(`/argument/clusters/${encodeURIComponent(id)}/log`),

    createArgumentCluster: (input) =>
      request<ArgumentClusterRecord>('/argument/clusters', { method: 'POST', body: JSON.stringify(input) }),

    updateArgumentCluster: (id, input) =>
      request<ArgumentClusterRecord>(`/argument/clusters/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(input)
      }),

    mergeArgumentClusters: (id, targetId) =>
      request<ArgumentClusterRecord>(`/argument/clusters/${encodeURIComponent(id)}/merge`, {
        method: 'POST',
        body: JSON.stringify({ targetId })
      }),

    splitArgumentCluster: (id, input) =>
      request<ArgumentClusterRecord>(`/argument/clusters/${encodeURIComponent(id)}/split`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    startArgumentClusterInduct: () =>
      request<{ taskId: string }>('/argument/clusters/induct', { method: 'POST' }),

    listArgumentRoutes: () => request<ArgumentRouteSummary[]>('/argument/routes'),

    getArgumentRoute: (id) =>
      request<ArgumentRouteRecord>(`/argument/routes/${encodeURIComponent(id)}`),

    createArgumentRoute: (input) =>
      request<ArgumentRouteRecord>('/argument/routes', { method: 'POST', body: JSON.stringify(input) }),

    updateArgumentRoute: (id, input) =>
      request<ArgumentRouteRecord>(`/argument/routes/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(input)
      }),

    startArgumentRouteInduct: () =>
      request<{ taskId: string }>('/argument/routes/induct', { method: 'POST' }),

    listArgumentRouteHistory: (id) =>
      request<ArgumentRouteHistoryEntry[]>(`/argument/routes/${encodeURIComponent(id)}/history`),

    restoreArgumentRoute: (id, historyId) =>
      request<ArgumentRouteRecord>(`/argument/routes/${encodeURIComponent(id)}/restore`, {
        method: 'POST',
        body: JSON.stringify({ historyId })
      }),

    getArgumentRouteEvaluations: (id) =>
      request<ArgumentRouteEvaluationState>(`/argument/routes/${encodeURIComponent(id)}/evaluations`),

    createArgumentRouteEvaluation: (id, input) =>
      request<ArgumentRouteEvaluationRecord>(`/argument/routes/${encodeURIComponent(id)}/evaluations`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    listArgumentRouteValidationReports: (id) =>
      request<ArgumentRouteValidationReport[]>(`/argument/routes/${encodeURIComponent(id)}/validation-reports`),

    generateArgumentRouteValidationReport: (id, input) =>
      request<ArgumentRouteValidationReport>(`/argument/routes/${encodeURIComponent(id)}/validation-reports`, {
        method: 'POST',
        body: JSON.stringify(input ?? {})
      }),

    reviewArgumentRouteValidationReport: (id, reportId, input) =>
      request<ArgumentRouteValidationReport>(
        `/argument/routes/${encodeURIComponent(id)}/validation-reports/${encodeURIComponent(String(reportId))}/review`,
        {
          method: 'POST',
          body: JSON.stringify(input)
        }
      ),

    listStructureReports: (status) =>
      request<StructureReportSummary[]>(
        `/structure/reports${status ? '?status=' + encodeURIComponent(status) : ''}`
      ),

    getStructureReport: (slug) =>
      request<StructureReportDetail>(`/structure/reports/${encodeURIComponent(slug)}`),

    searchStructure: (query, options = {}) => {
      const params = new URLSearchParams({ q: query });
      if (options.kind) params.set('kind', options.kind);
      if (options.limit) params.set('limit', String(options.limit));
      return request<StructureSearchResult>(`/structure/search?${params.toString()}`);
    },

    listStructureModels: (typeName) =>
      request<StructureModelSummary[]>(
        `/structure/models${typeName ? '?type=' + encodeURIComponent(typeName) : ''}`
      ),

    listStructurePending: () => request<StructurePendingItem[]>('/structure/pending'),

    reindexStructure: () =>
      request<{ reports: number; models: number; anchors: number }>('/structure/reindex', { method: 'POST' }),

    startStructureExtract: (documentId, options = {}) =>
      request<StructureExtractStart>('/structure/extract', {
        method: 'POST',
        body: JSON.stringify({
          documentId,
          ...(options.replaceSlug ? { replaceSlug: options.replaceSlug } : {})
        })
      }),

    getStructureTask: (taskId) =>
      request<StructureTaskStatus>(`/structure/tasks/${encodeURIComponent(taskId)}`),

    reviewStructureReport: (slug, action) =>
      request<{ ok: boolean; action: string; slug: string }>(
        `/structure/reports/${encodeURIComponent(slug)}/review`,
        { method: 'POST', body: JSON.stringify({ action }) }
      ),

    deleteStructureReport: (slug) =>
      request<{ ok: boolean; slug: string }>(`/structure/reports/${encodeURIComponent(slug)}`, {
        method: 'DELETE'
      }),

    setStructureReportScore: (slug, score, note) =>
      request<{ ok: boolean; slug: string; articleScore: number }>(
        `/structure/reports/${encodeURIComponent(slug)}/score`,
        { method: 'POST', body: JSON.stringify({ score, note }) }
      ),

    getStructureCuration: () => request<StructureCurationPayload>('/structure/curation'),

    suggestStructurePairs: (threshold) =>
      request<{ scanned: number; written: number; candidates: Array<{ a: string; b: string; papers: number }> }>(
        '/structure/pairs/suggest',
        { method: 'POST', body: JSON.stringify({ threshold }) }
      ),

    decideStructurePair: (input) =>
      request<{ ok: boolean; pairKey: string; decision: string }>('/structure/pairs/decision', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    mergeStructureTag: (input) =>
      request<{ ok: boolean; merged: string; now: string; idempotent: boolean }>('/structure/tags/merge', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    ruleStructureType: (input) =>
      request<{ ok: boolean; action: string; name: string; now?: string }>('/structure/types/ruling', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    normalizeStructureMap: () =>
      request<{ changed: number; rows: number; cycle: string[] }>('/structure/map/normalize', { method: 'POST' }),

    createStructureAnchor: (input) =>
      request<{ ok: boolean; id: string }>('/structure/anchors', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    compareStructureAnchor: (input) =>
      request<{ ok: boolean; anchorScore: number; blindScore: number; diff: number; threshold: number; pass: boolean }>(
        '/structure/anchors/compare',
        { method: 'POST', body: JSON.stringify(input) }
      ),

    generateStructureModel: (input) =>
      request<{ taskId: string }>('/structure/models/generate', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    proposeStructure: (input) =>
      request<{ taskId: string }>('/structure/models/propose', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    getStructureModel: (id) =>
      request<{ id: string; content: string; path: string }>(`/structure/models/${encodeURIComponent(id)}`),

    getStructureDiff: (a, b) =>
      request<StructureDiff>(`/structure/diff?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`),

    getStructureOutline: (id) =>
      request<StructureOutline>(`/structure/models/${encodeURIComponent(id)}/outline`),

    deleteStructureModel: (id) =>
      request<{ ok: boolean; id: string }>(`/structure/models/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      }),

    retryStructurePending: (id) =>
      request<{ taskId: string }>(`/structure/pending/${encodeURIComponent(id)}/retry`, { method: 'POST' }),

    dismissStructurePending: (id) =>
      request<{ ok: boolean }>(`/structure/pending/${encodeURIComponent(id)}/dismiss`, { method: 'POST' }),

    getWriting: (id) =>
      request<ManuscriptEnvelope>(`/writings/${encodeURIComponent(id)}`),

    createWriting: (input) =>
      request<ManuscriptFile>('/writings', { method: 'POST', body: JSON.stringify(input) }),

    saveWriting: (id, input) =>
      request<ManuscriptFile>(`/writings/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(input)
      }),

    deleteWriting: (id) =>
      request<{ deleted: boolean }>(`/writings/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    duplicateWriting: (id, input) =>
      request<DuplicateManuscriptResult>(`/writings/${encodeURIComponent(id)}/duplicate`, {
        method: 'POST',
        body: JSON.stringify(input ?? {})
      }),

    renderWriting: (id, input) =>
      request<ManuscriptRenderResult>(`/writings/${encodeURIComponent(id)}/render`, {
        method: 'POST',
        body: JSON.stringify(input ?? {})
      }),

    preflightWriting: (id, input) =>
      request<PreflightReport>(`/writings/${encodeURIComponent(id)}/preflight`, {
        method: 'POST',
        body: JSON.stringify(input ?? {})
      }),

    exportWriting: (id, input) =>
      request<ExportManuscriptResult>(`/writings/${encodeURIComponent(id)}/export-docx`, {
        method: 'POST',
        body: JSON.stringify(input ?? {})
      }),

    getWritingAssistant: (id) =>
      request<{ session: WritingAssistantSession }>(`/writings/${encodeURIComponent(id)}/assistant`),

    sendWritingAssistantMessage: (id, input) =>
      request<WritingAssistantSendResult>(`/writings/${encodeURIComponent(id)}/assistant/messages`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    getWritingAiLedger: (id) =>
      request<WritingAiLedgerResponse>(`/writings/${encodeURIComponent(id)}/ai-ledger`),

    appendWritingAiEvent: (id, input) =>
      request<WritingAiLedgerResponse & { event: AiUseEvent }>(`/writings/${encodeURIComponent(id)}/ai-events`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    withdrawWritingAiEvent: (id, eventId) =>
      request<{ ledger: WritingAiLedgerResponse['ledger']; statement: WritingAiLedgerResponse['statement'] }>(
        `/writings/${encodeURIComponent(id)}/ai-events/${encodeURIComponent(eventId)}/withdraw`,
        { method: 'POST', body: '{}' }
      ),

    previewWritingAiStatement: (id) =>
      request<WritingAiStatementPreview>(`/writings/${encodeURIComponent(id)}/ai-statement/preview`, {
        method: 'POST',
        body: '{}'
      }),

    exportWritingAiStatement: (id) =>
      request<WritingAiStatementExportResult>(`/writings/${encodeURIComponent(id)}/ai-statement/export`, {
        method: 'POST',
        body: '{}'
      }),

    listCitationStyles: () => request<CitationStyleOption[]>('/citations/styles'),
    getCitationStyleLibrary: () => request<{ styles: CitationStyleInfo[] }>('/citation-styles'),

    getCitationStyleDetail: (id) =>
      request<CitationStyleDetail>(`/citation-styles/${encodeURIComponent(id)}`),

    importCitationStyle: (path) =>
      request<StoredCitationStyle>('/citation-styles/import', {
        method: 'POST',
        body: JSON.stringify({ path })
      }),

    createCitationStyle: (input) =>
      request<StoredCitationStyle>('/citation-styles', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    copyCitationStyle: (id) =>
      request<StoredCitationStyle>(`/citation-styles/${encodeURIComponent(id)}/copy`, {
        method: 'POST'
      }),

    updateCitationStyle: (id, patch) =>
      request<StoredCitationStyle>(`/citation-styles/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(patch)
      }),

    deleteCitationStyle: (id) =>
      request<{ ok: boolean }>(`/citation-styles/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    previewCitationStyle: (input) =>
      request<CitationStylePreview>('/citation-styles/preview', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    renderCitations: (input) =>
      request<WritingRenderResult>('/citations/render', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    renderCitationClusters: (input) =>
      request<CitationClusterRenderResult>('/citations/render-clusters', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    createWordAddinRequest: (input) =>
      request<WordAddinPickRequest>('/word-addin/requests', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    listWordAddinRequests: (status) =>
      request<WordAddinPickRequest[]>(`/word-addin/requests${status ? `?status=${status}` : ''}`),

    getWordAddinRequest: (id) =>
      request<WordAddinPickRequest>(`/word-addin/requests/${encodeURIComponent(id)}`),

    completeWordAddinRequest: (id, input) =>
      request<WordAddinPickRequest>(`/word-addin/requests/${encodeURIComponent(id)}/complete`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    cancelWordAddinRequest: (id) =>
      request<WordAddinPickRequest>(`/word-addin/requests/${encodeURIComponent(id)}/cancel`, {
        method: 'POST'
      }),

    touchWordAddinRequest: (id) =>
      request<WordAddinPickRequest>(`/word-addin/requests/${encodeURIComponent(id)}/touch`, {
        method: 'POST'
      }),

    listTypesetPresets: () => request<{ presets: TypesetPreset[] }>('/typeset/presets'),

    saveTypesetPreset: (input) =>
      request<TypesetPreset>('/typeset/presets', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    deleteTypesetPreset: (id) =>
      request<{ ok: boolean }>(`/typeset/presets/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    inspectTypesetInstructions: (path) =>
      request<TypesetInspectResult>('/typeset/inspect', {
        method: 'POST',
        body: JSON.stringify({ path })
      }),

    listTypesetTemplates: () =>
      request<{ templates: TypesetTemplateSummary[] }>('/typeset/templates'),

    importTypesetTemplate: (input) =>
      request<TypesetTemplateManifest>('/typeset/templates/import', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    getTypesetTemplate: (id) =>
      request<TypesetTemplateDetail>(`/typeset/templates/${encodeURIComponent(id)}`),

    updateTypesetTemplate: (id, patch) =>
      request<TypesetTemplateManifest>(`/typeset/templates/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }),

    deleteTypesetTemplate: (id) =>
      request<{ ok: boolean }>(`/typeset/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    extractTypesetProfile: (input) =>
      request<TypesetProfileExtraction>('/typeset/profiles/extract', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    importTypesetProfile: (input) =>
      request<TypesetProfileSaveResult>('/typeset/profiles/import', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    listTypesetProfiles: () =>
      request<{ profiles: TypesetProfileSummary[] }>('/typeset/profiles'),

    getTypesetProfile: (id) =>
      request<TypesetProfileDetail>(`/typeset/profiles/${encodeURIComponent(id)}`),

    saveTypesetProfile: (input) =>
      request<TypesetProfileSaveResult>('/typeset/profiles', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    updateTypesetProfile: (id, patch) =>
      request<TypesetProfileSaveResult>(`/typeset/profiles/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }),

    deleteTypesetProfile: (id) =>
      request<{ ok: boolean }>(`/typeset/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    materializeTypesetProfile: (id) =>
      request<TypesetProfileMaterializeResult>(`/typeset/profiles/${encodeURIComponent(id)}/materialize`, {
        method: 'POST'
      }),

    ingestChatAttachment: (input) =>
      request<ChatAttachmentIngestResult>('/chat/attachments', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    bindChatAttachments: (input) =>
      request<{ bound: number }>('/chat/attachments/bind', { method: 'POST', body: JSON.stringify(input) }),

    listChatAttachments: (sessionId) =>
      request<{ attachments: ChatAttachmentEntry[] }>(`/chat/attachments?session=${encodeURIComponent(sessionId)}`),

    deleteChatAttachment: (id) =>
      request<{ deleted: number }>(`/chat/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    deleteSessionChatAttachments: (sessionId) =>
      request<{ deleted: number }>(`/chat/attachments?session=${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),

    getChatAttachmentFile: (id) => requestBlob(`/chat/attachments/${encodeURIComponent(id)}/file`),

    cleanupChatAttachments: (input) =>
      request<{ dryRun: boolean; unbound: number; orphans: number; bytes: number; samples: string[] }>(
        '/chat/attachments/cleanup',
        { method: 'POST', body: JSON.stringify(input) }
      ),

    appendChatHistory: (input) =>
      request<{ written: number }>('/chat/history/messages', { method: 'POST', body: JSON.stringify(input) }),

    getChatHistory: (sessionId) =>
      request<{ messages: Array<{ id: string; role: string; text: string; created: string; meta: unknown }> }>(
        `/chat/history?session=${encodeURIComponent(sessionId)}`
      ),

    listChatHistorySessions: (options) => {
      const params = new URLSearchParams();
      if (options?.surface) params.set('surface', options.surface);
      if (typeof options?.limit === 'number') params.set('limit', String(options.limit));
      const suffix = params.toString() ? `?${params.toString()}` : '';
      return request<{ sessions: Array<{ id: string; backend: string; surface: string; title: string; updated: string; messageCount: number }> }>(
        `/chat/history/sessions${suffix}`
      );
    },

    deleteChatHistory: (sessionId) =>
      request<{ deleted: number }>(`/chat/history?session=${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),

    listAgentTasks: (options) => {
      const params = new URLSearchParams();
      if (options?.sessionId) params.set('session', options.sessionId);
      if (typeof options?.limit === 'number') params.set('limit', String(options.limit));
      const suffix = params.toString() ? `?${params.toString()}` : '';
      return request<{ tasks: AgentTaskInfo[] }>(`/agent/tasks${suffix}`);
    },

    cancelAgentTask: (taskId) =>
      request<{ task: AgentTaskInfo }>(`/agent/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' }),

    resumeAgentTask: (taskId) =>
      request<{ task: AgentTaskInfo }>(`/agent/tasks/${encodeURIComponent(taskId)}/resume`, { method: 'POST' }),

    evaluateAgentPermission: (input) =>
      request<AgentPermissionEvaluation>('/agent/permission/evaluate', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    listWordAddinActions: () =>
      request<{ actions: WordAddinQueuedAction[] }>('/word-addin/actions'),

    queueWordAddinAction: (input) =>
      request<WordAddinQueuedAction>('/word-addin/actions', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    cancelWordAddinAction: (id) =>
      request<{ ok: boolean }>(`/word-addin/actions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    checkWordAddinActions: (input) =>
      request<WordAddinQueuedActionCheck>('/word-addin/actions/check', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    reportWordAddinActionResult: (id, input) =>
      request<{ ok: boolean }>(`/word-addin/actions/${encodeURIComponent(id)}/result`, {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    listJournals: () =>
      request<{ journals: JournalRecord[] }>('/submissions/journals').then(
        (payload) => payload.journals ?? []
      ),

    listManuscripts: (options = {}) => {
      const query = options.writingId ? `?writing_id=${encodeURIComponent(options.writingId)}` : '';
      return request<{ manuscripts: ManuscriptRecord[] }>(`/submissions/manuscripts${query}`).then(
        (payload) => payload.manuscripts ?? []
      );
    },

    renameManuscript: (id, title, options = {}) =>
      request<ManuscriptRecord>(
        `/submissions/manuscripts/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ title, ...(options.syncWriting ? { syncWriting: true } : {}) }) }
      ),

    linkManuscriptWriting: (id, writingId) =>
      request<ManuscriptRecord>(
        `/submissions/manuscripts/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ writingId }) }
      ),

    deleteManuscript: (id, cascade = false) =>
      request<{ ok: boolean }>(
        `/submissions/manuscripts/${encodeURIComponent(id)}${cascade ? '?cascade=1' : ''}`,
        { method: 'DELETE' }
      ).then(() => undefined),

    submissionStats: (range = {}) => {
      const params = new URLSearchParams();
      if (range.from) params.set('from', range.from);
      if (range.to) params.set('to', range.to);
      const suffix = params.toString() ? `?${params.toString()}` : '';
      return request<SubmissionStats>(`/submissions/stats${suffix}`);
    },

    undoSubmissionOperation: (operationId) =>
      request<SubmissionRecord>(
        `/submissions/operations/${encodeURIComponent(operationId)}/undo`,
        { method: 'POST' }
      ),

    listNotes: (documentId, trash = false) =>
      request<NoteRecord[]>(
        `/documents/${encodeURIComponent(documentId)}/notes${trash ? '?trash=true' : ''}`
      ),

    listStandaloneNotes: (trash = false, projectId = '') =>
      request<NoteRecord[]>(
        `/notes/standalone?${trash ? 'trash=true&' : ''}${
          projectId ? `projectId=${encodeURIComponent(projectId)}` : ''
        }`
      ),

    listIdeas: (status = '', limit = 200, projectId = '') =>
      request<IdeaListResult>(
        `/notes/ideas?limit=${encodeURIComponent(String(limit))}${
          status ? `&status=${encodeURIComponent(status)}` : ''
        }${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`
      ),

    createStandaloneNote: (content) =>
      request<NoteRecord>('/notes', {
        method: 'POST',
        body: JSON.stringify({ documentId: '', page: 0, content })
      }),

    createNote: (input) =>
      request<NoteRecord>('/notes', {
        method: 'POST',
        body: JSON.stringify(input)
      }),

    updateNote: (id, input) =>
      request<NoteRecord>(`/notes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input)
      }),

    async deleteNote(id) {
      const response = await fetch(`${base}/notes/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `HTTP ${response.status}`);
      }
    },

    restoreNote: (id) =>
      request<{ ok: boolean }>(`/notes/${encodeURIComponent(id)}/restore`, {
        method: 'POST'
      }),

    listNavigation: (documentId) =>
      request<Array<{ page: number; kind: string; label: string }>>(
        `/documents/${encodeURIComponent(documentId)}/navigation`
      ),

    getNavigationStatus: (documentId) =>
      request<NavigationStatus>(
        `/documents/${encodeURIComponent(documentId)}/navigation/status`
      ),

    listSections: (documentId) =>
      request<Array<{ page: number; kind: string; label: string }>>(
        `/documents/${encodeURIComponent(documentId)}/sections`
      ),

    saveNavigation: (documentId, nodes, options) =>
      request<Array<{ page: number; kind: string; label: string }>>(
        `/documents/${encodeURIComponent(documentId)}/navigation/entries`,
        {
          method: 'POST',
          body: JSON.stringify({
            nodes,
            ...(options?.materialize ? { source: 'materialize' } : {})
          })
        }
      ),

    buildNavigation: (documentId, options) =>
      request<NavigationStatus>(
        `/documents/${encodeURIComponent(documentId)}/navigation`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(options?.rebuild !== undefined ? { rebuild: options.rebuild } : {}),
            ...(options?.tocPages !== undefined ? { toc_pages: options.tocPages } : {})
          })
        }
      ),

    previewTocNavigation: (documentId, tocPages) =>
      request<TocNavigationPreview>(
        `/documents/${encodeURIComponent(documentId)}/navigation/toc-preview`,
        { method: 'POST', body: JSON.stringify({ toc_pages: tocPages }) }
      ),

    setNavigationEnabled: (documentId, enabled) =>
      request<NavigationStatus>(
        `/documents/${encodeURIComponent(documentId)}/navigation/enabled`,
        { method: 'PUT', body: JSON.stringify({ enabled }) }
      ),

    getReferences: (documentId) =>
      request<DocumentReferences>(
        `/documents/${encodeURIComponent(documentId)}/references`
      ),

    updateReferenceEntry: (documentId, entryId, patch) =>
      request<DocumentReferences>(
        `/documents/${encodeURIComponent(documentId)}/references/entries/${encodeURIComponent(entryId)}`,
        { method: 'PUT', body: JSON.stringify(patch) }
      ),

    addReferenceEntry: (documentId, input) =>
      request<DocumentReferences>(
        `/documents/${encodeURIComponent(documentId)}/references/entries`,
        { method: 'POST', body: JSON.stringify(input) }
      ),

    deleteReferenceEntry: (documentId, entryId) =>
      request<DocumentReferences>(
        `/documents/${encodeURIComponent(documentId)}/references/entries/${encodeURIComponent(entryId)}`,
        { method: 'DELETE' }
      ),

    resetReferenceEdits: (documentId) =>
      request<DocumentReferences>(
        `/documents/${encodeURIComponent(documentId)}/references/reset`,
        { method: 'POST' }
      ),

    getStructure: (documentId) =>
      request<StructureNode[]>(
        `/documents/${encodeURIComponent(documentId)}/structure`
      ),

    getDocumentBlocks: (documentId, options) => {
      const query: string[] = [];
      if (options?.text === false) query.push('text=0');
      if (options?.lines) query.push('lines=1');
      const suffix = query.length > 0 ? `?${query.join('&')}` : '';
      return request<DocumentBlocks>(
        `/documents/${encodeURIComponent(documentId)}/blocks${suffix}`
      );
    },

    getDocumentExclusionZones: (documentId) =>
      request<DocumentExclusionZones>(
        `/documents/${encodeURIComponent(documentId)}/exclusion-zones`
      ),

    searchDocumentText: (documentId, query, limit = 100, offset = 0) =>
      request<DocumentTextSearchResult>(
        `/documents/${encodeURIComponent(documentId)}/search?q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`
      ),

    locateSearchHit: (documentId, page, input) =>
      request<SearchLocateResult>(
        `/documents/${encodeURIComponent(documentId)}/search-locate`,
        {
          method: 'POST',
          body: JSON.stringify({
            page,
            query: input.query,
            match: input.match,
            snippet: input.snippet,
            start: input.start
          })
        }
      ),

    getNavigationPreview: (documentId) =>
      request<NavigationPreview>(
        `/documents/${encodeURIComponent(documentId)}/navigation/preview`
      ),

    getChapters: (documentId) =>
      request<{
        chapters: Array<{ index: number; title: string; page: number; end_page: number; level: number }>;
        total_pages: number;
        available: boolean;
        source: 'navigation' | 'structure';
      }>(`/documents/${encodeURIComponent(documentId)}/chapters`),

    locateQuote: (documentId, page, quote, region, options) =>
      request<QuoteLocation>(
        `/documents/${encodeURIComponent(documentId)}/quote-locate`,
        {
          method: 'POST',
          body: JSON.stringify({
            page,
            quote,
            ...(region ? { region } : {}),
            ...(options?.pageOnly ? { pageOnly: true } : {})
          })
        }
      ),

    listPageMasks: (documentId) =>
      request<PageMaskRecord[]>(
        `/documents/${encodeURIComponent(documentId)}/masks`
      ),

    addPageMask: (documentId, input) =>
      request<PageMaskRecord>(
        `/documents/${encodeURIComponent(documentId)}/masks`,
        { method: 'POST', body: JSON.stringify(input) }
      ),

    updatePageMask: (documentId, maskId, input) =>
      request<PageMaskRecord>(
        `/documents/${encodeURIComponent(documentId)}/masks/${encodeURIComponent(maskId)}`,
        { method: 'PATCH', body: JSON.stringify(input) }
      ),

    async deletePageMask(documentId, maskId) {
      const response = await fetch(
        `${base}/documents/${encodeURIComponent(documentId)}/masks/${encodeURIComponent(maskId)}`,
        { method: 'DELETE', headers }
      );
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `HTTP ${response.status}`);
      }
    },

    getMaskIndexStatus: (documentId) =>
      request<MaskIndexStatus>(
        `/documents/${encodeURIComponent(documentId)}/masks/status`
      ),

    getComputeConfig: () => request<ComputeConfigRecord>('/compute/config'),
    updateComputeConfig: (input) =>
      request<ComputeConfigRecord>('/compute/config', {
        method: 'PUT',
        body: JSON.stringify(input)
      }),
    getModelCatalog: () => request<ModelCatalogRecord>('/model/catalog'),
    saveModelProviders: (providers) =>
      request<ModelCatalogRecord>('/model/providers', {
        method: 'PUT',
        body: JSON.stringify({ providers })
      }),
    setModelTask: (task, profileId) =>
      request<ModelCatalogRecord>('/model/tasks', {
        method: 'PUT',
        body: JSON.stringify({ task, profile_id: profileId })
      }),
    getTranslationConfig: () => request<TranslationConfigRecord>('/translation/config'),
    updateTranslationConfig: (input) =>
      request<TranslationConfigRecord>('/translation/config', {
        method: 'PUT',
        body: JSON.stringify(input)
      }),
    probeTranslation: (targetLanguage) =>
      request<TranslationProbeResult>('/translation/probe', {
        method: 'POST',
        body: JSON.stringify(
          targetLanguage ? { target_language: targetLanguage } : {}
        )
      }),
    getTranslationAnchor: (documentId, anchorId) =>
      request<{ anchor: TranslationAnchorRecord; segment: TranslationSegmentRecord | null }>(
        `/documents/${encodeURIComponent(documentId)}/translation/anchors/${encodeURIComponent(anchorId)}`
      ),
    getTranslationSecretStatus: () =>
      request<{ name: string; configured: boolean }>('/translation/secret-status'),
    getTranslationSummary: (documentId) =>
      request<DocumentTranslationSummary>(
        `/documents/${encodeURIComponent(documentId)}/translation/summary`
      ),
    getTranslationPages: (documentId) =>
      request<TranslationPageSummary[]>(
        `/documents/${encodeURIComponent(documentId)}/translation/pages`
      ),
    getTranslationPage: (documentId, page, targetLanguage) => {
      const query = new URLSearchParams({ page: String(page) });
      if (targetLanguage) query.set('target_language', targetLanguage);
      return request<TranslationPagePayload>(
        `/documents/${encodeURIComponent(documentId)}/translation?${query.toString()}`
      );
    },
    getTranslationJob: (documentId) =>
      request<TranslationJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/translation/job`
      ),
    startTranslation: (documentId, options) =>
      request<TranslationJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/translation`,
        {
          method: 'POST',
          body: JSON.stringify({
            page: options?.page === undefined ? 'all' : options.page,
            ...(options?.targetLanguage ? { target_language: options.targetLanguage } : {}),
            force: options?.force === true
          })
        }
      ),
    stopTranslation: (documentId) =>
      request<TranslationJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/translation/stop`,
        { method: 'POST' }
      ),
    editTranslationSegment: (documentId, segmentId, text) =>
      request<TranslationSegmentRecord>(
        `/documents/${encodeURIComponent(documentId)}/translation/segments/${encodeURIComponent(segmentId)}`,
        { method: 'PATCH', body: JSON.stringify({ text }) }
      ),
    restoreTranslationSegment: (documentId, segmentId) =>
      request<TranslationSegmentRecord>(
        `/documents/${encodeURIComponent(documentId)}/translation/segments/${encodeURIComponent(segmentId)}/restore`,
        { method: 'POST' }
      ),
    retranslateTranslationSegment: (documentId, segmentId, targetLanguage) =>
      request<TranslationSegmentRecord>(
        `/documents/${encodeURIComponent(documentId)}/translation/segments/${encodeURIComponent(segmentId)}/retranslate`,
        {
          method: 'POST',
          body: JSON.stringify(
            targetLanguage ? { target_language: targetLanguage } : {}
          )
        }
      ),
    getSettings: () => request<SettingsMap>('/settings'),
    getWebSearchConfig: () => request<WebSearchConfigRecord>('/web-search/config'),
    saveWebSearchConfig: (input) =>
      request<WebSearchConfigRecord>('/web-search/config', {
        method: 'PUT',
        body: JSON.stringify(input)
      }),
    testWebSearch: () =>
      request<WebSearchCheckResult>('/web-search/test', { method: 'POST', body: '{}' }),
    setAgentTurnContext: (input) =>
      request<{ ok: boolean }>('/agent/turn-context', {
        method: 'POST',
        body: JSON.stringify(input)
      }),
    webSearch: (input) =>
      request<{ ok: boolean; data: WebSearchResponse }>('/agent/web/search', {
        method: 'POST',
        body: JSON.stringify(input)
      }),
    webFetch: (input) =>
      request<{ ok: boolean; data: WebFetchResponse }>('/agent/web/fetch', {
        method: 'POST',
        body: JSON.stringify(input)
      }),
    listBackups: () => request<BackupRecord[]>('/backups'),
    createBackup: (includeLogs) =>
      request<{ backup: BackupRecord; files: number }>('/backups', {
        method: 'POST',
        body: JSON.stringify({ include_logs: includeLogs === true })
      }),
    startBackupJob: (includeLogs = false) =>
      request<{ jobId: string }>('/backups/start', {
        method: 'POST',
        body: JSON.stringify({ include_logs: includeLogs })
      }),
    getBackupJob: (id) => request<BackupJobRecord>(`/backups/jobs/${encodeURIComponent(id)}`),
    cancelBackupJob: (id) =>
      request<BackupJobRecord>(`/backups/jobs/${encodeURIComponent(id)}/cancel`, {
        method: 'POST'
      }),
    verifyBackup: (name) =>
      request<BackupVerification>(
        `/backups/${encodeURIComponent(name)}/verify`,
        { method: 'POST', body: '{}' }
      ),
    restoreBackup: (name) =>
      request<{ marker: string; pending: PendingRestore }>(
        `/backups/${encodeURIComponent(name)}/restore`,
        { method: 'POST', body: '{}' }
      ),
    getDiagnostics: () => request<DiagnosticsReport>('/diagnostics'),
    getMaintenanceStatus: () =>
      request<MaintenanceStatus>('/maintenance/status'),
    clearUserData: () =>
      request<ClearUserDataResult>('/maintenance/clear-user-data', {
        method: 'POST',
        body: JSON.stringify({ confirm: true })
      }),
    getFileHealth: () => request<FileHealthReport>('/maintenance/file-health'),
    renameStoredPdfs: () =>
      request<StoredPdfRenameReport>('/maintenance/rename-pdfs', {
        method: 'POST',
        body: '{}'
      }),
    createDiagnosticsPackage: () =>
      request<{ path: string; name: string; bytes: number }>(
        '/maintenance/diagnostics',
        { method: 'POST', body: JSON.stringify({}) }
      ),
    listDiagnosticsPackages: () =>
      request<DiagnosticsPackageRecord[]>('/maintenance/diagnostics'),
    getZoteroConfig: () => request<ZoteroConfigRecord>('/zotero/config'),
    updateZoteroConfig: (input) =>
      request<ZoteroConfigRecord>('/zotero/config', {
        method: 'PUT',
        body: JSON.stringify(input)
      }),
    testZotero: () =>
      request<ZoteroProbeResult>('/zotero/test', {
        method: 'POST',
        body: '{}'
      }),
    diagnoseZotero: () =>
      request<{
        mode: 'local' | 'cloud' | 'webdav';
        mode_name: string;
        ok: boolean;
        message: string;
        detail: string[];
        suggested_library_id?: string;
      }>('/zotero/diagnose'),
    listZoteroCollections: () => request<ZoteroCollection[]>('/zotero/collections'),
    syncZoteroCollection: (collectionKey) =>
      request<ZoteroCollectionSyncReport>(
        `/zotero/collections/${encodeURIComponent(collectionKey)}/sync`,
        { method: 'POST', body: '{}' }
      ),
    listZoteroItems: (collection, start, q) => {
      const params = new URLSearchParams();
      params.set('collection', collection ?? '');
      params.set('start', String(start ?? 0));
      if (q?.trim()) params.set('q', q.trim());
      return request<ZoteroItem[]>(`/zotero/items?${params.toString()}`);
    },
    openZoteroItem: (itemKey, confirmDuplicate = false, groupAsVersion = false) =>
      request<DocumentDetail>(
        `/zotero/items/${encodeURIComponent(itemKey)}/open`,
        { method: 'POST', body: JSON.stringify({ confirmDuplicate, groupAsVersion }) }
      ),
    listZoteroAttachments: (itemKey) =>
      request<ZoteroPdfAttachment[]>(
        `/zotero/items/${encodeURIComponent(itemKey)}/attachments`
      ),
    snapshotZoteroDocument: (documentId) =>
      request<DocumentDetail>(
        `/documents/${encodeURIComponent(documentId)}/snapshot`,
        { method: 'POST', body: '{}' }
      ),
    previewZoteroAnnotations: (documentId) =>
      request<ZoteroAnnotationImportReport>(
        `/documents/${encodeURIComponent(documentId)}/zotero-annotations/preview`,
        { method: 'POST', body: '{}' }
      ),
    importZoteroAnnotations: (documentId) =>
      request<ZoteroAnnotationImportReport>(
        `/documents/${encodeURIComponent(documentId)}/zotero-annotations/import`,
        { method: 'POST', body: '{}' }
      ),
    getParsingConfig: () =>
      request<ParsingConfigRecord>('/parsing/config'),

    updateParsingConfig: (input) =>
      request<ParsingConfigRecord>('/parsing/config', {
        method: 'PUT',
        body: JSON.stringify(input)
      }),

    getOcrLanguages: () =>
      request<OcrLanguageStatus>('/parsing/ocr-languages'),

    downloadOcrLanguages: (codes) =>
      request<OcrLanguageStatus>('/parsing/ocr-languages/download', {
        method: 'POST',
        body: JSON.stringify({ codes })
      }),

    checkParsing: () =>
      request<ParsingCheckResult>('/parsing/check', {
        method: 'POST',
        body: JSON.stringify({})
      }),

    getOutline: (documentId) =>
      request<OutlineResult>(
        `/documents/${encodeURIComponent(documentId)}/outline`
      ),

    recognizePage: (documentId, page, scale) =>
      request<OcrPageResult>(
        `/documents/${encodeURIComponent(documentId)}/ocr/pages/${page}`,
        { method: 'POST', body: JSON.stringify(scale ? { scale } : {}) }
      ),

    recognizeRegion: (documentId, page, region) =>
      request<RegionOcrResult>(
        `/documents/${encodeURIComponent(documentId)}/ocr`,
        { method: 'POST', body: JSON.stringify({ page, ...region }) }
      ),

    startOcrRegionJob: (documentId, page, region) =>
      request<{ jobId: string }>(`/documents/${encodeURIComponent(documentId)}/ocr/start`, {
        method: 'POST',
        body: JSON.stringify({ page, ...region })
      }),

    getOcrRegionJob: (documentId, jobId) =>
      request<OcrJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/ocr/jobs/${encodeURIComponent(jobId)}`
      ),

    cancelOcrRegionJob: (documentId, jobId) =>
      request<OcrJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/ocr/jobs/${encodeURIComponent(jobId)}/cancel`,
        { method: 'POST' }
      ),
    startBookOcr: (documentId, options) =>
      request<BookOcrJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/ocr/book/start`,
        { method: 'POST', body: JSON.stringify(options ?? {}) }
      ),
    getBookOcrJob: (documentId) =>
      request<BookOcrJobRecord>(`/documents/${encodeURIComponent(documentId)}/ocr/book`),
    pauseBookOcr: (documentId, jobId) =>
      request<BookOcrJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/ocr/book/${encodeURIComponent(jobId)}/pause`,
        { method: 'POST' }
      ),
    resumeBookOcr: (documentId, jobId) =>
      request<BookOcrJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/ocr/book/${encodeURIComponent(jobId)}/resume`,
        { method: 'POST' }
      ),
    cancelBookOcr: (documentId, jobId) =>
      request<BookOcrJobRecord>(
        `/documents/${encodeURIComponent(documentId)}/ocr/book/${encodeURIComponent(jobId)}/cancel`,
        { method: 'POST' }
      ),
    listBookOcrJobs: () => request<{ jobs: BookOcrJobRecord[] }>('/ocr/book-jobs'),

    getOcrOverview: (documentIds) =>
      request<DocumentOcrStatus[]>(
        `/ocr/overview?ids=${encodeURIComponent(documentIds.join(','))}`
      ),

    getPageText: (documentId, page) =>
      request<PageTextRecord>(
        `/documents/${encodeURIComponent(documentId)}/pages/${page}/text`
      ),

    getPageData: (documentId, page) =>
      request<PageData>(
        `/documents/${encodeURIComponent(documentId)}/pages/${page}`
      ),

    getPageImage: (documentId, page, width) => {
      const query =
        typeof width === 'number' && Number.isFinite(width) && width > 0
          ? `?width=${Math.round(width)}`
          : '';
      return requestBlob(
        `/documents/${encodeURIComponent(documentId)}/pages/${page}/image${query}`
      );
    },

    getThumbnail: (documentId, page) =>
      requestBlob(
        `/documents/${encodeURIComponent(documentId)}/pages/${page}/thumbnail`
      ),

    savePageText: (documentId, page, text) =>
      request<{ text: string; origin: string; boxes: string }>(
        `/documents/${encodeURIComponent(documentId)}/pages/${page}/text`,
        { method: 'PUT', body: JSON.stringify({ text }) }
      ),

    updateSettings: (patch) =>
      request<SettingsMap>('/settings', {
        method: 'PUT',
        body: JSON.stringify(patch)
      }),

    searchLibrary: (query, kinds) =>
      request<LibrarySearchHit[]>(
        `/library-search?q=${encodeURIComponent(query)}&types=${encodeURIComponent(
          kinds.join(',')
        )}`
      ),

    searchLibraryDocuments: (query, kinds) =>
      request<string[]>(
        `/library-search/documents?q=${encodeURIComponent(
          query
        )}&types=${encodeURIComponent(kinds.join(','))}`
      ),

    migrateLegacy: (legacyDir) =>
      request<LegacyMigrationReport>('/migrate/legacy', {
        method: 'POST',
        body: JSON.stringify({ path: legacyDir })
      })
  };
}
