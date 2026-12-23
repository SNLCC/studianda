/**
 * 论文结构建模（structure 域）：跨层共用的记录类型。
 *
 * 口径（原生结构域，现状与未决见 dev-notes/roadmap/ROADMAP.md §1.8、§2.5）：
 * - 篇目与写作模型以 **文件为权威**（`<dataDir>/structure/篇目|<写作模型>/<slug>.md`），
 *   文件带 YAML front matter 承载索引字段，正文给人读；表里的行是**派生索引**，可删可重建。
 * - 标签库 / 类型库 / 闭包映射 / 锚点以**表为权威**，同名 markdown 是单向渲染的镜像。
 * - `needs_review` 是 agent 发起拆解后的待审态：不进检索、不进建模取样，需人在页面通过。
 *
 * 这些类型只描述接口边界；解析、校验、渲染都在 core 的 `structure-model/` 里。
 */

/** 篇目记录状态：ok = 生效；needs_review = 待审；stale = 原文/识别变过，未复核。 */
export type StructureReportStatus = 'ok' | 'needs_review' | 'stale';

/**
 * 拆解准入（文献结构拆解与论证拆解共用）：
 * 只拆论文；著作（docCategory=book）与超过 50 页的文献自动排除，避免长文/著作的巨额 token 消耗与失败。
 * 页面候选过滤与服务端抽取入口都走这一个判断，避免两处口径漂移。
 */
export const EXTRACT_MAX_PAGES = 50;

export function isExtractableDocument(document: { docCategory?: string; pages?: number }): boolean {
  return document.docCategory !== 'book' && typeof document.pages === 'number' && document.pages <= EXTRACT_MAX_PAGES;
}

/** 篇级边界判定（沿用原插件分类）。 */
export type StructureBoundary = 'single' | 'collection' | 'volume_chapter';

/** 索引行：列表、看板、检索都用它，不带正文。 */
export interface StructureReportSummary {
  slug: string;
  /** 关联的文献 id；库外文件为空串（P1 不产生这种行）。 */
  documentId: string;
  title: string;
  authors: string;
  year: string;
  venue: string;
  boundary: StructureBoundary;
  status: StructureReportStatus;
  lowDecomposability: boolean;
  /** 篇级总分 1–10；没有篇级评分时为 null。 */
  articleScore: number | null;
  /** 评分来源：ai = 拆解模型给出；user = 库主在详情里人工校准过。 */
  articleScoreSource?: 'ai' | 'user';
  /** 人工校准理由（可选）。 */
  articleScoreNote?: string;
  slotCount: number;
  /** 识别版本：与 DocumentBlocks 同口径，用来判断记录是否过期。 */
  revision: string;
  parserVersion: string;
  origin: 'agent' | 'user';
  agentName: string;
  generatedOn: string;
  tags: string[];
  /** 该篇宣告的新类型名（没有则为 undefined）；类型裁决的候选来源。 */
  newType?: string;
}

/** 单篇详情：摘要 + 文件正文（给 report 工具与页面阅读用）。 */
export interface StructureReportDetail extends StructureReportSummary {
  /** 文件全文（含 front matter 与显式 AI 标识行）。 */
  content: string;
  /** 相对 dataDir 的路径。 */
  path: string;
  /** 文件指纹（sha256 前 16 位），用于发现人工改动。 */
  fileStamp: string;
  /** 落格对应的原文块锚点（从正文末尾的机器注释解析；没有则为空）。 */
  anchors?: StructureAnchorRef[];
}

/** 一条落格 → 原文块的锚点（跳原文用：documentId 取篇目上的，page 来自块）。 */
export interface StructureAnchorRef {
  slot: number;
  blockId: string;
  hash: string;
  page?: number;
}

/** 写作模型条目（派生索引；文件为权威）。 */
export interface StructureModelSummary {
  id: string;
  typeName: string;
  kind: 'type' | 'tactic';
  version: number;
  sampleSize: number;
  generatedOn: string;
  /**
   * 生成时样本指纹（文件 front matter 里的 fingerprint）；旧模型/库外导入可能为空。
   * 页面用它判断「当前样本是否已经变化」，变了才提示重新归纳。
   */
  fingerprint?: string;
  /**
   * 生成时用的篇目 slug（文件 front matter 里的 samples）。
   * 页面先比对样本集合，再比对指纹，避免旧模型被误报「有新样本」。
   */
  sampleSlugs?: string[];
  /** 相对 dataDir 的路径。 */
  path: string;
}

/** 待审/失败待办。 */
export interface StructurePendingItem {
  id: string;
  source: string;
  stage: string;
  error: string;
  attempts: number;
  updated: string;
}

/** 库概况（library 工具与页面看板）。 */
export interface StructureLibraryOverview {
  reports: number;
  byStatus: Record<StructureReportStatus, number>;
  models: number;
  anchors: number;
  tags: number;
  types: number;
  pending: number;
}

/** 检索命中的一条片段。 */
export interface StructureSearchLine {
  /** 文件内行号（1 起）。 */
  line: number;
  text: string;
}

/** 检索命中：一个文件一条，按 score 降序。 */
export interface StructureSearchHit {
  kind: 'report' | 'model' | 'anchor';
  /** 篇目 slug / 模型 id / 锚点 id。 */
  id: string;
  title: string;
  score: number;
  hits: StructureSearchLine[];
}

export interface StructureSearchResult {
  query: string;
  tokens: string[];
  hits: StructureSearchHit[];
}

/** 允许检索的范围过滤（与工具的 kind 参数对应）。 */
export type StructureSearchKind = 'report' | 'model' | 'anchor' | 'library';

/** 拆解任务状态（进程内队列；重启即丢，失败会落 structure_pending）。 */
export interface StructureTaskStatus {
  taskId: string;
  status: 'running' | 'done' | 'failed';
  /** 当前阶段：load / prompt / infer / parse / validate / commit。 */
  stage: string;
  /** 长文分块时的进度；单次调用时 done=total=1。 */
  done: number;
  total: number;
  /** 完成后的篇目 slug。 */
  slug?: string;
  /** 失败原因（给人看的中文）。 */
  error?: string;
  /** 校验没过时的逐条错误（最多 20 条）。 */
  errors?: string[];
  /** 提议类任务的产出（查重 / 类型推荐）；写入类任务为空。 */
  result?: unknown;
}

/** 发起拆解的结果：立即返回 taskId，用 status 轮询。 */
export interface StructureExtractStart {
  taskId: string;
  documentId: string;
}

/** 标签库一行（表为权威，md 是镜像）。 */
export interface StructureTagRow {
  label: string;
  firstReport: string;
  firstOn: string;
  action: string;
  /** active / merged:<目标类型> */
  status: string;
  note: string;
}

/** 类型库一行。 */
export interface StructureTypeRow {
  name: string;
  definition: string;
  mergedFrom: string[];
  subsyntax: string;
  /** candidate / active / rejected / merged:<目标> */
  status: string;
  reportCount: number;
}

/** 闭包映射一行（永远单跳）。 */
export interface StructureMapRow {
  original: string;
  current: string;
  pinned: boolean;
}

/** 标签疑似对 + 裁决。 */
export interface StructurePairRow {
  pairKey: string;
  a: string;
  b: string;
  evidence: string;
  suggestedOn: string;
  /** '' / merged / independent */
  decision: string;
  decidedOn: string;
  round: number;
}

/** 锚点样本一行。 */
export interface StructureAnchorRow {
  id: string;
  reportSlug: string;
  title: string;
  authors: string;
  year: string;
  venue: string;
  textType: string;
  score: number;
  rationale: string;
  anchorOn: string;
  recordedBy: string;
  entryRef: string;
}

/** 类型候选：篇目宣告过、还没裁决掉的类型名。 */
export interface StructureTypeCandidate {
  name: string;
  reports: string[];
}

/** 裁决页一次取全（标签/类型/映射/疑似对/锚点/候选）。 */
export interface StructureCurationPayload {
  tags: StructureTagRow[];
  types: StructureTypeRow[];
  map: StructureMapRow[];
  pairs: StructurePairRow[];
  anchors: StructureAnchorRow[];
  typeCandidates: StructureTypeCandidate[];
}

/** 篇目正文里解析出的一条落格（用于 diff；不含引文之外的重排）。 */
export interface StructureSlotRow {
  index: number;
  label: string;
  action: string;
  object: string;
  purpose: string;
  evidence: string;
}

export interface StructureScoreRow {
  level: string;
  target: string;
  score: number;
  rationale: string;
}

/** 两篇的结构差异：按「位置」对齐，只在一篇出现的单列。 */
export interface StructureDiffRow {
  label: string;
  a?: StructureSlotRow;
  b?: StructureSlotRow;
  /** 两篇都有的位置，动作文本是否一致（归一后比较）。 */
  actionSame: boolean;
}

export interface StructureDiff {
  a: { slug: string; title: string; articleScore: number | null };
  b: { slug: string; title: string; articleScore: number | null };
  scoreDelta: number | null;
  rows: StructureDiffRow[];
  onlyA: number;
  onlyB: number;
  shared: number;
  scoresA: StructureScoreRow[];
  scoresB: StructureScoreRow[];
}

/** 从写作模型导出的提纲（Markdown，零依赖下载）。 */
export interface StructureOutline {
  filename: string;
  markdown: string;
  /** 解析出的条目数；0 表示只能整段输出正文。 */
  entries: number;
}

// ---------------------------------------------------------------------------
// 论证建模（P1 探索性最小切片，schema 55）
// 仅实例层：论证记录（锚定原文的环节/命题/材料/问题）与抽取任务。
// 类型簇、路线归纳、证据审阅流水线不在 P1；记录只存本机，不进 agent 取用面。
// ---------------------------------------------------------------------------

/** 论证记录整体状态：candidate=模型/草稿待审；reviewed=至少经人工标记审阅（P1 由页面动作产生）；not_applicable=该文献不适用论证拆解。 */
export type ArgumentRecordStatus = 'candidate' | 'reviewed' | 'not_applicable';

/** 论证环节状态（P1 简化）：candidate 待审 / reviewed 已通过 / rejected 已驳回。 */
export type ArgumentStepStatus = 'candidate' | 'reviewed' | 'rejected';

/** 原文锚点：blockId + hash 必须与当前块结构一致；quote 必须逐字落在该块内（8–200 字）。 */
export interface ArgumentAnchor {
  blockId: string;
  hash: string;
  page?: number;
  quote: string;
}

export interface ArgumentTargetLink {
  propositionId: string;
  /** establish / attack / qualify / clarify / other（P1 为自由文本，不做枚举校验） */
  stance: string;
  /** stated / inferred */
  basis: string;
  label?: string;
}

export interface ArgumentOfferLink {
  materialId?: string;
  text?: string;
  basis?: string;
  label?: string;
}

export interface ArgumentBuildsOnLink {
  stepId?: string;
  propositionId?: string;
  text?: string;
  basis?: string;
  label?: string;
}

export interface ArgumentFacets {
  dialecticalFunction: string[];
  inferenceForm: string[];
  materialKind: string[];
  targetKind: string[];
  notes?: string;
}

/** 三副镜片可各自为 null/缺省（未记录），结构开放；P1 只存储与展示，不提供专门编辑助手。 */
export interface ArgumentLensSet {
  formal?: unknown;
  pragma?: unknown;
  dialecticalLogic?: unknown;
  lensConflicts?: unknown[];
}

/** P4：镜片人工确认记录（目前只要求形式逻辑整理/还原前提可人工确认；不改变语义，不自动判真/谬误）。 */
export interface ArgumentFormalLensReview {
  confirmed?: boolean;
  confirmedAt?: string;
  note?: string;
}

export interface ArgumentStepLensReview {
  formal?: ArgumentFormalLensReview;
  [key: string]: unknown;
}

export interface ArgumentStep {
  id: string;
  anchors: ArgumentAnchor[];
  summary: string;
  targets: ArgumentTargetLink[];
  question?: string | null;
  buildsOn?: ArgumentBuildsOnLink[];
  offers?: ArgumentOfferLink[];
  qualifier?: Array<Record<string, unknown>>;
  addresses?: Array<Record<string, unknown>>;
  facets: ArgumentFacets;
  lenses?: ArgumentLensSet;
  lensReview?: ArgumentStepLensReview;
  status?: ArgumentStepStatus;
  uncertainty?: unknown[];
  sharedSpan?: boolean;
  [key: string]: unknown;
}

export interface ArgumentProposition {
  id: string;
  statement: string;
  role?: string;
  basis?: string;
  anchors: ArgumentAnchor[];
  targetKind?: string;
  [key: string]: unknown;
}

export interface ArgumentMaterial {
  id: string;
  label: string;
  kindFree?: string;
  basis?: string;
  anchor: ArgumentAnchor;
  [key: string]: unknown;
}

export interface ArgumentQuestion {
  id: string;
  text: string;
  basis?: string;
  anchors?: ArgumentAnchor[];
  [key: string]: unknown;
}

/**
 * 长文分段抽取的原文输入覆盖口径（只表示可用原文块是否全部送入，不表示模型标注完整或正确）。
 * v1：单块超预算允许按句读/空白/硬切二次切块（片段保留原 blockId/hash）；记录切块片数、
 *     边界空白规范化、不可切分告警、跨段保守去重计数；旧 v0 无这些字段按缺省 0 兼容展示。
 */
export type ArgumentExtractionCoverageVersion = 'argument-coverage-v1';

export interface ArgumentExtractionChunkCoverage {
  /** 1 起始的分段序号（按原文块顺序确定性切分）。 */
  index: number;
  blockCount: number;
  blockIds: string[];
  /** 本段块文字（规范化空白后）的总字符数。 */
  inputChars: number;
  /** 本段带 [[blockId|hash]] 标记的输入字符数（含分隔换行）。 */
  promptChars: number;
  /** 本段净化后合并进最终记录的步骤数。 */
  steps: number;
  /** 单块文本超过单段输入预算：整块单独成段且未截断。 */
  oversized: boolean;
  /** 本段是否为超大单块二次切出的片段（整段只含该原块的一片，blockId/hash 保持原块）。 */
  split?: boolean;
  splitBlockId?: string;
  pieceIndex?: number;
  pieceCount?: number;
  /** 自适应超时再切分产生的叶子：树路径、本次片段预算与深度（普通叶子缺省）。 */
  adaptivePath?: string;
  adaptiveBudget?: number;
  adaptiveDepth?: number;
}

/** 一次超时自适应再切分事件：记录父子路径、预算/深度与来源原块（如实追溯，不冒充原计划）。 */
export interface ArgumentAdaptiveChunkSplitEvent {
  parentPath: string;
  parentBudget: number;
  parentDepth: number;
  reason: 'timeout';
  childPaths: string[];
  childBudgets: number[];
  childBlockIds: string[][];
  childPromptChars: number[];
}

export interface ArgumentExtractionCoverage {
  version: ArgumentExtractionCoverageVersion;
  maxInputChars: number;
  chunkCount: number;
  completedChunks: number;
  totalBlocks: number;
  coveredBlocks: number;
  totalChars: number;
  coveredChars: number;
  /** 全部可用块是否均整块进入分段输入（不表示语义覆盖/模型正确）。 */
  fullCoverage: boolean;
  oversizedBlocks: number;
  oversizedBlockIds: string[];
  /** 原始整块超过单段预算、已做确定性二次切块的块数/块 id/切片总数（已成功切分）。 */
  splitBlocks: number;
  splitBlockIds: string[];
  splitPieces: number;
  /** 超预算且预算小到无法再切（如连标记行都容不下）的原块：单段 oversized 告警，不强称已切。 */
  unsplittableBlocks: number;
  unsplittableBlockIds: string[];
  /** 二次切块时被规范化掉的边界空白字符数；coveredChars + 此数 + 其它丢失 = totalChars。 */
  boundaryWhitespaceNormalized: number;
  /** 跨段保守确定性去重删除的重复条目数（不丢不同锚点/不同摘要等无法确定的步骤）。 */
  dedupedSteps: number;
  dedupedPropositions: number;
  dedupedMaterials: number;
  dedupedQuestions: number;
  uncoveredReasons: string[];
  chunks: ArgumentExtractionChunkCoverage[];
  /** 超时自适应再切分汇总（未发生时不写字段，保持旧记录/toEqual 兼容）。 */
  adaptiveSplits?: number;
  maxAdaptiveDepth?: number;
  adaptiveEvents?: ArgumentAdaptiveChunkSplitEvent[];
}

/** 一篇文献的完整论证记录（实例层）；documentId 是主键，本文档只保存本机。 */
export interface ArgumentRecord {
  documentId: string;
  title: string;
  status: ArgumentRecordStatus;
  paperSummary?: string;
  questions: ArgumentQuestion[];
  propositions: ArgumentProposition[];
  materials: ArgumentMaterial[];
  steps: ArgumentStep[];
  revision?: string;
  parserVersion?: string;
  model?: string;
  promptVersion?: string;
  scope?: string;
  updated?: string;
  /** 读取时由服务端计算（不落库）：原文 revision/parserVersion 变化或锚点不再通过校验。 */
  stale?: boolean;
  staleReason?: string;
  /** 模型初标时被净化器丢弃/修正的输出问题（如引文不匹配、锚点被丢弃）；供审阅页提醒，不是事实。 */
  generationWarnings?: Array<{ path: string; message: string }>;
  /** 长文按原文块分段抽取时的输入覆盖元数据（单段也记录；只读展示，不参与质量判断）。 */
  extractionCoverage?: ArgumentExtractionCoverage;
  [key: string]: unknown;
}

/** 重新抽取时归档的旧论证记录（history 只增；P1 不做页面历史恢复入口）。 */
export interface ArgumentRecordHistoryEntry {
  id: number;
  documentId: string;
  status: string;
  reason: string;
  archived: string;
  payload: ArgumentRecord;
}

export interface ArgumentRecordSummary {
  documentId: string;
  title: string;
  status: ArgumentRecordStatus;
  stepCount: number;
  candidateCount: number;
  reviewedCount: number;
  rejectedCount: number;
  updated: string;
  paperSummary?: string;
}

export interface ArgumentTaskStatus {
  taskId: string;
  documentId: string;
  status: 'running' | 'done' | 'failed';
  stage: 'load' | 'infer' | 'validate' | 'commit' | 'done' | 'failed';
  done: number;
  total: number;
  error?: string;
  /** P2：任务种类（缺省按 extract 处理）；cluster-induct = 归纳候选类型簇。 */
  kind?: 'extract' | 'cluster-induct' | 'route-induct';
  createdClusterIds?: string[];
  createdRouteIds?: string[];
  /** 失败但保留有效检查点时=true：可重新发起同一文献从已完成叶子段继续（不暴露原文/摘要）。 */
  resumable?: boolean;
  /** 本次任务内已发生的超时自适应再切分次数（仅计数）。 */
  adaptiveSplits?: number;
  created?: string;
  updated?: string;
}

// ---------------------------------------------------------------------------
// 论证建模 P2：类型簇（探索性；候选→人审受控；只存本机）
// ---------------------------------------------------------------------------

export type ArgumentClusterStatus = 'candidate' | 'reviewed' | 'merged' | 'deprecated';

export interface ArgumentClusterProfile {
  dialecticalFunction?: string[];
  inferenceForm?: string[];
  materialKind?: string[];
  targetKind?: string[];
  /** P4：语用辩证法的批评性问题（随簇呈现；追问视角，不自动判谬误）。 */
  criticalQuestions?: string[];
  notes?: string;
}

export interface ArgumentClusterMemberInput {
  documentId: string;
  stepId: string;
}

export interface ArgumentClusterMember extends ArgumentClusterMemberInput {
  paperTitle?: string;
  stepSummary?: string;
  anchorQuote?: string;
  anchorPage?: number;
  stepStatus?: string;
}

/** 一条候选/受控的论证环节类型簇（P2 首期只做 kind='step'）。 */
export interface ArgumentClusterRecord {
  id: string;
  kind: 'step';
  name: string;
  definition: string;
  inclusion: string;
  exclusion: string;
  profile: ArgumentClusterProfile;
  scope: string;
  status: ArgumentClusterStatus;
  version: number;
  aliases: string[];
  members: ArgumentClusterMember[];
  /** 读取时按当前依赖计算（不落库）：受控簇的成员步骤/原文依赖已失效时需重新审阅。 */
  stale?: boolean;
  staleReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ArgumentClusterSummary {
  id: string;
  name: string;
  definition: string;
  status: ArgumentClusterStatus;
  version: number;
  memberCount: number;
  distinctPapers: number;
  /** 读取时按当前依赖计算（不落库）：受控状态已因成员或原文依赖失效而不可直接取用。 */
  stale?: boolean;
  staleReason?: string;
  updated: string;
}

export interface ArgumentClusterLogEntry {
  action: string;
  detail: string;
  created: string;
}

export interface ArgumentClusterCreateInput {
  name: string;
  definition?: string;
  inclusion?: string;
  exclusion?: string;
  profile?: ArgumentClusterProfile;
  scope?: string;
  members?: ArgumentClusterMemberInput[];
}

export interface ArgumentClusterUpdateInput {
  name?: string;
  definition?: string;
  inclusion?: string;
  exclusion?: string;
  profile?: ArgumentClusterProfile;
  scope?: string;
  status?: ArgumentClusterStatus;
}

export interface ArgumentClusterSplitInput {
  name: string;
  definition: string;
  inclusion?: string;
  exclusion?: string;
  profile?: ArgumentClusterProfile;
  scope?: string;
  members: ArgumentClusterMemberInput[];
}

// ---------------------------------------------------------------------------
// 论证建模 P3：论证路线（图式层，探索性；仅候选/受控/已发布，暂不接入 agent）
// ---------------------------------------------------------------------------

export type ArgumentRouteStatus = 'candidate' | 'reviewed' | 'deprecated';
/** 质量等级：recordOnly=仅记录（默认）；recommended=可推荐（P3 只在页面展示，尚未开放给 agent/writing）。 */
export type ArgumentRouteQuality = 'recordOnly' | 'recommended';

export interface ArgumentRouteNode {
  id: string;
  /** 引用的受控环节类型簇 id；可为空（说明性节点）。 */
  clusterId?: string;
  label: string;
  role?: string;
  /** 读取时由服务端补全的当前簇名/状态（只读，不落库）。 */
  clusterName?: string;
  clusterStatus?: string;
}

export interface ArgumentRouteEdge {
  from: string;
  to: string;
  label?: string;
  /** 边组语义（字符串，建议 AND/OR/SEQ；P3 不做自动推导）。 */
  groupType?: string;
}

export interface ArgumentRouteEvidence {
  documentIds: string[];
  clusterIds: string[];
  notes?: string;
}

export interface ArgumentRouteRecord {
  id: string;
  name: string;
  definition: string;
  /** 入口问题/论证任务（人读描述，P3 不做类型簇关联）。 */
  questionType: string;
  targetType: string;
  scope: string;
  status: ArgumentRouteStatus;
  quality: ArgumentRouteQuality;
  version: number;
  nodes: ArgumentRouteNode[];
  edges: ArgumentRouteEdge[];
  materials: string[];
  criticalQuestions: string[];
  failureModes: string[];
  conditions: string[];
  evidence: ArgumentRouteEvidence;
  /** 读取时按当前依赖计算（不落库）：已发布路线引用的簇/验证依赖失效，禁止直接取用或标可推荐。 */
  stale?: boolean;
  staleReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ArgumentRouteSummary {
  id: string;
  name: string;
  definition: string;
  status: ArgumentRouteStatus;
  quality: ArgumentRouteQuality;
  version: number;
  nodeCount: number;
  paperCount: number;
  questionType: string;
  stale?: boolean;
  staleReason?: string;
  updated: string;
}

export interface ArgumentRouteUpdateInput {
  name?: string;
  definition?: string;
  questionType?: string;
  targetType?: string;
  scope?: string;
  status?: ArgumentRouteStatus;
  quality?: ArgumentRouteQuality;
  nodes?: ArgumentRouteNode[];
  edges?: ArgumentRouteEdge[];
  materials?: string[];
  criticalQuestions?: string[];
  failureModes?: string[];
  conditions?: string[];
  evidence?: ArgumentRouteEvidence;
}

export interface ArgumentRouteCreateInput extends ArgumentRouteUpdateInput {
  name: string;
}

/** 路线历史快照（每次更新前归档旧版本；恢复时作为新版本候选写回）。 */
export interface ArgumentRouteHistoryEntry {
  id: number;
  routeId: string;
  version: number;
  action: string;
  archived: string;
  payload: ArgumentRouteRecord;
}

/** P3 质量/留出验证：可推荐不能只靠结构门槛，必须针对当前路线内容记录通过的留出验证与库主采纳。 */
export type ArgumentRouteEvaluationKind = 'holdout' | 'quality' | 'adoption';
export type ArgumentRouteEvaluationDecision = 'passed' | 'failed';

export interface ArgumentRouteEvaluationInput {
  kind: ArgumentRouteEvaluationKind;
  decision: ArgumentRouteEvaluationDecision;
  /** 实际做了什么、覆盖哪些留出论文/为何采纳或拒绝；通过时必须写明依据。 */
  summary: string;
  /** 仅 holdout：参与的留出文献篇数（通过时至少 1）。 */
  holdoutPapers?: number;
  evaluator?: string;
  /** 由产品内验证报告复核后登记时提供；报告必须属于当前路线内容指纹且已复核采纳。 */
  reportId?: number;
}

export interface ArgumentRouteEvaluationRecord {
  id: number;
  routeId: string;
  routeVersion: number;
  /** 被评估的路线内容指纹；路线语义变化后旧评估不再满足可推荐门槛。 */
  contentKey: string;
  kind: ArgumentRouteEvaluationKind;
  decision: ArgumentRouteEvaluationDecision;
  summary: string;
  holdoutPapers: number;
  evaluator: string;
  /** manual=库内人工登记；validation_report=基于已复核的产品内验证报告登记。 */
  evidenceSource?: 'manual' | 'validation_report';
  reportId?: number;
  created: string;
}

export interface ArgumentRouteEvaluationReadiness {
  contentKey: string;
  holdout: boolean;
  adoption: boolean;
  quality: boolean;
  /** 结构门槛之外：当前内容同时有 passed 的 holdout 与 adoption 记录。 */
  recommendable: boolean;
}

export interface ArgumentRouteEvaluationState {
  items: ArgumentRouteEvaluationRecord[];
  readiness: ArgumentRouteEvaluationReadiness;
}

/**
 * P3/G8 路线自动验证报告闭环（schema 61，探索性）：
 * - 自动检查只覆盖可计算的锚点/结构/依赖；
 * - G1/G3/G5 独立人工证据缺省为 not_measured，不伪造 go；
 * - 报告绑定当前路线内容指纹，语义改动后旧报告保留但须重新生成/复核。
 */
export type ArgumentRouteValidationReviewStatus = 'pending' | 'accepted' | 'rejected';

export interface ArgumentRouteValidationGateResult {
  id: string;
  status: 'pass' | 'fail' | 'not_measured';
  detail: string;
  blockers: string[];
}

export interface ArgumentRouteValidationCheck {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

export interface ArgumentRouteValidationMetrics {
  clusterCount: number;
  nodeCount: number;
  edgeCount: number;
  reviewedMemberCount: number;
  distinctPapers: number;
  checkedRecordCount: number;
  anchorsChecked: number;
  validAnchors: number;
  invalidAnchors: number;
  externalEvidenceProvided: boolean;
}

/** 可选的独立证据输入（缺省则由自动报告明确标 not_measured；本机库主可在复核时确认）。 */
export interface ArgumentRouteValidationExternalEvidence {
  humanAgreement?: {
    independentAnnotators: number;
    stepF1?: number | null;
    coreFacetAlpha?: number | null;
    attachmentKappa?: number | null;
    expertPrecision?: number | null;
    expertRecall?: number | null;
  } | null;
  routeHoldout?: {
    papers: number;
    independentReaders: number;
    assessedPapers?: number | null;
    /** 可细分 full / partial / none；若给出则 fullOrPartialPapers 可由 full+partial 推导。 */
    fullPapers?: number | null;
    partialPapers?: number | null;
    nonePapers?: number | null;
    fullOrPartialPapers?: number | null;
    substantiveErrors?: number | null;
  } | null;
  qualityValidity?: {
    gradedItems: number;
    highLowSamples?: number | null;
    distinguished?: boolean | null;
  } | null;
  agentBlind?: {
    independentReviews: number;
    evaluable: number;
    metThreshold: number;
  } | null;
  notes?: string;
}

/** 报告从独立证据推导并保存的留出覆盖指标（仅用于复核展示，不替代独立读者原始判定）。 */
export interface ArgumentRouteValidationHoldoutCoverage {
  papers: number;
  independentReaders: number;
  assessedPapers: number | null;
  fullPapers: number | null;
  partialPapers: number | null;
  nonePapers: number | null;
  fullOrPartialPapers: number | null;
  /** (full + partial) / assessedPapers；无评估篇数时为 null。 */
  fullOrPartialCoverageRatio: number | null;
  /** full / assessedPapers；未提供 fullPapers 时为 null。 */
  fullCoverageRatio: number | null;
  substantiveErrors: number | null;
}

export interface ArgumentRouteValidationReportInput {
  generatedBy?: string;
  /** 可选外部独立证据；没有就留空，自动报告保持 not_measured/no-go。 */
  evidence?: ArgumentRouteValidationExternalEvidence;
}

export interface ArgumentRouteValidationReviewInput {
  decision: 'accepted' | 'rejected';
  note?: string;
  evaluator?: string;
}

export interface ArgumentRouteValidationReport {
  id: number;
  routeId: string;
  routeVersion: number;
  /** 报告绑定的路线内容指纹；当前路线语义改动后需重新生成。 */
  contentKey: string;
  thresholdVersion: string;
  decision: 'go' | 'no-go';
  closureStatus: 'pass' | 'fail' | 'not_measured';
  generatedBy: string;
  created: string;
  gates: ArgumentRouteValidationGateResult[];
  blockers: string[];
  structuralChecks: ArgumentRouteValidationCheck[];
  metrics: ArgumentRouteValidationMetrics;
  reviewStatus: ArgumentRouteValidationReviewStatus;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  /** 由该报告登记的评估记录 id（便于审计/追溯）。 */
  evaluationIds: number[];
  /** 生成本报告时提交的外部独立证据原文（可选；便于复核追溯）。 */
  externalEvidence?: ArgumentRouteValidationExternalEvidence;
  /** 独立留出覆盖指标推导（无 routeHoldout 证据时为 null）。 */
  holdoutCoverage?: ArgumentRouteValidationHoldoutCoverage | null;
}

// ---------------------------------------------------------------------------
// G6 论证建议交付契约 v0（只读、分层出处；先定义字段与守卫，尚未接入实际 agent/writing）
// ---------------------------------------------------------------------------

/** 单个原实例锚点示例：仅来自 status='reviewed' 的步骤；用于 agent/写作助手回跳，不是论断真值依据。 */
export interface ArgumentAdviceExample {
  documentId: string;
  paperTitle?: string;
  stepId: string;
  stepSummary: string;
  anchorPage?: number;
  anchorQuote: string;
}

/** 路线节点引用的受控簇及其可追问的批评性问题与示例。 */
export interface ArgumentAdviceCluster {
  clusterId: string;
  name: string;
  definition: string;
  criticalQuestions: string[];
  examples: ArgumentAdviceExample[];
}

/** 可供 agent 读取的已发布、可推荐且验证就绪的路线包（库内归纳 + 实例出处）。 */
export interface ArgumentAdviceRoutePacket {
  routeId: string;
  version: number;
  name: string;
  definition: string;
  questionType: string;
  targetType: string;
  scope: string;
  nodes: Array<{ id: string; label: string; role?: string; clusterId?: string; clusterName?: string }>;
  edges: Array<{ from: string; to: string; label?: string; groupType?: string }>;
  materials: string[];
  criticalQuestions: string[];
  failureModes: string[];
  conditions: string[];
  clusters: ArgumentAdviceCluster[];
  evidenceDocumentCount: number;
  /** 以下三层出处必须在建议中分开表述。 */
  provenance: {
    source: 'argument_route_library';
    routeId: string;
    routeVersion: number;
    clusterIds: string[];
    instanceDocumentIds: string[];
  };
}

export interface ArgumentAdviceMatched {
  matched: true;
  contractVersion: 'argument-advice-v0';
  route: ArgumentAdviceRoutePacket;
  /** 迁移到用户话题只能标为 agent 推断，不得冒充库内结论。 */
  transferNotice: string;
}

export interface ArgumentAdviceNoMatch {
  matched: false;
  contractVersion: 'argument-advice-v0';
  fallback: 'generalArgumentation';
  reason: 'no_eligible_route';
  disclaimer: string;
}

export type ArgumentAdviceLookup = ArgumentAdviceMatched | ArgumentAdviceNoMatch;
