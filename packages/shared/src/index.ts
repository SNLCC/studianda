import type { DocumentCreator } from './metadata/creators.js';
import type { CitationPart } from './writing/manuscript.js';

export const APP_NAME = 'studianda' as const;
export const API_PREFIX = '/api/v1' as const;
export const API_VERSION = 1 as const;

/**
 * HTTP 错误码（`{ error, message, details? }` 中的 `error`）。
 * 服务端与客户端共用，避免各处自造字符串；`message` 始终保留人类可读的中文说明。
 */
export const API_ERROR_CODES = {
  badRequest: 'bad_request',
  unauthorized: 'unauthorized',
  forbidden: 'forbidden',
  notFound: 'not_found',
  conflict: 'conflict',
  duplicateRequired: 'duplicate_required',
  confirmationRequired: 'confirmation_required',
  attachmentChanged: 'attachment_changed',
  scanUnavailable: 'scan_unavailable',
  resultMissing: 'result_missing',
  exportFailed: 'export_failed',
  backupFailed: 'backup_failed',
  diagnosticsFailed: 'diagnostics_failed',
  badGateway: 'bad_gateway',
  tooManyRequests: 'too_many_requests',
  busy: 'busy',
  cancelled: 'cancelled',
  internal: 'internal'
} as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];
/**
 * 本地 Core 与所有客户端共用的鉴权头名。
 *
 * 放在 shared 里是为了只有一个事实源：server 的 CORS/鉴权、api-client、桌面主进程
 * （Core 健康检查与密钥推送）都从常量取值，避免改一处漏一处。
 */
export const TOKEN_HEADER = 'x-studianda-token' as const;
/** Core 启动握手文件名（写在数据目录下，内容为 RuntimeInfo）。 */
export const RUNTIME_FILE_NAME = 'runtime.json' as const;
/**
 * Word 加载项读取的桥接文件名。
 *
 * 放在应用配置目录（Windows: %APPDATA%\Studianda，macOS: ~/Library/Application Support/Studianda）
 * 而不是数据目录：数据目录可以改名/移动，加载项不该跟着变；桥接文件里带 dataDir 只作诊断。
 */
export const WORD_ADDIN_BRIDGE_FILE_NAME = 'word-addin.json' as const;
/** 桥接文件格式版本；加载项只接受这个版本，避免旧格式被误读。 */
export const WORD_ADDIN_BRIDGE_VERSION = 1 as const;

/**
 * 「用 AI 生成排版模板」提示词。
 *
 * 同一份文本给两个入口用：Word 排版库面板里的「复制提示词」（用户发给外部 AI），
 * 以及勘读 MCP 的 `word_addin action=agent_prompt`（宿主 AI 直接读）。
 * 提示词要求 AI 生成 .docx 后**直接调用 MCP 导入**，导入完在排版库里刷新即可用；
 * 末尾给出更轻的替代方案：用 `typeset` 工具直接抽排版规格（不生成 .docx）。
 */
export const WORD_ADDIN_TEMPLATE_AGENT_PROMPT = `你是学位论文排版助手。请按用户提供的学校规范生成一个 Word 模板文件（.docx），
然后用 word_addin 工具导入勘读：
1. 用 python-docx 建文档：设置纸张、页边距、正文/各级标题字体字号行距、页眉页脚与页码；
2. 用「节」（section break）区分封面节与正文节；封面直接写学校要求的内容，需要用户填的地方
   用 {{学校名称}} {{学院}} {{专业}} {{姓名}} {{学号}} {{导师}} {{日期}} 这类占位符；
   也可以直接写「学校名称：XX大学」这种纯文本（识别器支持纯文本标签）；
3. 在正文开始处放一个单独段落 {{正文}}（保真合并会把用户正文插到这里）；
4. 样式名沿用 Word 内置（正文/Normal、标题 1/2/3）或学校常用名（如「一级标题」）；
5. 调用 word_addin：action=import_template_data，fileName=<文件名>.docx，base64=<附件 base64>；
   若宿主不支持附件，就把文件保存到本机后调用 import_template {path}；
6. 导入后调用 get_template 检查 capabilities / cover.textFields / bodyPlaceholder 是否符合预期，
   再请在 Word 里「排版 → 排版库…」选择该模板（打开着的排版库会自动刷新）。
可选（更轻，不需要生成 .docx）：把学校模板 / 已排版范文 / 格式说明直接交给 typeset 工具，
action=extract_profile（kind=template / sample / instructions）得到结构化排版规格；
先看 profile.warnings 与 profile.evidence，确认后再 import_profile 存成规格预设；
返回的 settings 就是现有「排版设置」面板能应用的参数。
注意：只能创建新模板，不要声称修改了用户的原始文件。`;


/**
 * 密钥白名单与 `secrets.json` 格式拆到独立模块（含 Electron / 未来宿主的加密落盘逻辑），
 * 这里只做 re-export，保持 `@studianda/shared` 对外入口不变。
 */
export {
  SECRETS_FILE_VERSION,
  SECRET_ENCRYPTION_UNAVAILABLE_MESSAGE,
  isAllowedSecretName,
  emptySecretsFile,
  parseSecretsFile,
  serializeSecretsFile,
  encryptSecretValue,
  clearSecretFromFile,
  decryptSecretsFile,
  SecretFileStore,
  type EncryptedSecretsFile,
  type SecretsFileCipher,
  type SecretsFileStorage,
  type SecretsFileStatus
} from './secrets-file.js';

export interface HealthResponse {
  application: typeof APP_NAME;
  version: string;
  api_version: number;
  closing: boolean;
}

export interface RuntimeInfo {
  port: number;
  token: string;
  pid: number;
  version: string;
  startedAt: string;
}

/**
 * Word 加载项桥接文件内容（`word-addin.json`）。
 *
 * 与 RuntimeInfo 的区别：多一个 version（格式版本）和 dataDir（诊断用）。
 * 加载项每次操作都重新读这个文件，再用 port+token 请求 `/health` 校验：
 * 应用已退出但文件残留时，健康检查失败，加载项提示「请先打开勘读」。
 */
export interface WordAddinBridgeInfo {
  version: typeof WORD_ADDIN_BRIDGE_VERSION;
  port: number;
  token: string;
  pid: number;
  dataDir: string;
  appVersion: string;
  startedAt: string;
}

export interface ApiErrorBody {
  error: string;
  message?: string;
  details?: unknown;
}

export interface FileState {
  state: 'ok' | 'missing' | 'changed' | 'unknown';
  detail: string;
  storageKind: string;
}

/** 文献体裁：Zotero itemType 原文（小写驼峰，如 book / journalArticle）；空串 = 未分类。 */
export type DocumentType = string;

/** 文献库分栏用的粗分类：著作 / 论文 / 其他 / 未分类。 */
export type DocumentCategory = 'book' | 'paper' | 'other' | 'unknown';

/** 文件夹里的各分类数量（全部+四个分栏）。 */
export interface DocumentCategoryCounts {
  total: number;
  book: number;
  paper: number;
  other: number;
  unknown: number;
}

/** 单层文件夹；`id === ''` 表示「未分类」这个虚拟集合。 */
export interface FolderSummary {
  id: string;
  name: string;
  created: string;
  counts: DocumentCategoryCounts;
}

/** 侧栏文件树：真实文件夹 + 未分类集合。 */
export interface FolderOverview {
  folders: FolderSummary[];
  unfiled: FolderSummary;
}

/** 稿件文件夹（writings / external_writings 的 folder_path 归类；路径可用 / 分层）。 */
export interface WritingFolderRecord {
  path: string;
  name: string;
  itemCount: number;
  createdAt: string;
}

/** 项目内部文件夹：项目里的文献、灵感、笔记、稿件共用一套文件夹。 */
export interface ProjectFolderRecord {
  path: string;
  name: string;
  itemCount: number;
  createdAt: string;
}

/** 项目内可归类的关联条目类型。 */
export type ProjectItemKind = 'document' | 'idea' | 'note' | 'writing' | 'external-writing';

/** 修改某条项目关联项的文件夹 / 置顶状态（字段缺省 = 不改）。 */
export interface ProjectItemMetaInput {
  folderPath?: string;
  pinned?: boolean;
}

/**
 * 逻辑项目（schema_version 22）：**不绑定目录**，只给文献做逻辑分组。
 *
 * 文献本身仍全局唯一（documents 表）；项目只保存链接（project_documents）。
 * 一个文献可以同时属于多个项目；删项目只删链接、不删文献，删文献才连带删链接。
 * 名称唯一性由数据库唯一索引保证（大小写不敏感）。
 */
export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  /** 归档时间（ISO 文本）；空串 = 未归档。归档项目默认不出现在列表里。 */
  archivedAt: string;
  createdAt: string;
  updatedAt: string;
  /**
   * 关联文献数（不含应用回收站里的文献）。
   *
   * 与「按项目检索/精读」解析出的范围**同一口径**（`listProjectDocuments` 只返回未进回收站
   * 的文献），所以客户端直接用这个数就知道项目里有多少文献可用于检索/阅读，不需要再加字段。
   */
  documentCount: number;
}

/** `POST /projects` 的入参。 */
export interface CreateProjectInput {
  name: string;
  description?: string;
}

/** `PATCH /projects/:id` 的入参（只更新传了的字段）。 */
export interface UpdateProjectInput {
  name?: string;
  description?: string;
  /** true = 归档；false = 取消归档。不传则不改归档状态。 */
  archived?: boolean;
}

/** `DELETE /projects/:id` 的结果：只解除文献链接，文献本身保留。 */
export interface ProjectDeleteResult {
  id: string;
  deleted: boolean;
  /** 被解除关联的文献数（文献本身仍在文献库里）。 */
  detachedDocuments: number;
}

/**
 * Zotero itemType → 中文类型名。
 *
 * 覆盖 Zotero 常见条目类型；未知类型由界面回退显示原始 itemType，
 * 不因为没登记而丢掉它。
 */
export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  book: '图书',
  bookSection: '图书章节',
  encyclopediaArticle: '百科条目',
  dictionaryEntry: '词典条目',
  journalArticle: '期刊论文',
  magazineArticle: '杂志文章',
  newspaperArticle: '报纸文章',
  conferencePaper: '会议论文',
  thesis: '学位论文',
  report: '报告',
  preprint: '预印本',
  manuscript: '手稿',
  webpage: '网页',
  blogPost: '博客文章',
  forumPost: '论坛帖子',
  document: '文档',
  letter: '信件',
  interview: '访谈',
  presentation: '演示文稿',
  dataset: '数据集',
  patent: '专利',
  standard: '标准',
  artwork: '图像资料',
  film: '影片',
  audioRecording: '音频',
  videoRecording: '视频',
  computerProgram: '软件',
  attachment: '附件',
  note: '笔记',
  annotation: '批注',
  other: '其他'
};

/** 类型选项（顺序按 著作 → 论文 → 其他整理），界面下拉直接用。 */
export interface DocumentTypeOption {
  value: DocumentType;
  label: string;
  category: DocumentCategory;
}

const TYPE_CATEGORY: Record<string, DocumentCategory> = {
  book: 'book',
  bookSection: 'book',
  encyclopediaArticle: 'book',
  dictionaryEntry: 'book',
  journalArticle: 'paper',
  magazineArticle: 'paper',
  newspaperArticle: 'paper',
  conferencePaper: 'paper',
  thesis: 'paper',
  report: 'paper',
  preprint: 'paper',
  manuscript: 'paper'
};

const TYPE_ORDER: DocumentType[] = [
  'book',
  'bookSection',
  'encyclopediaArticle',
  'dictionaryEntry',
  'journalArticle',
  'conferencePaper',
  'thesis',
  'preprint',
  'report',
  'magazineArticle',
  'newspaperArticle',
  'manuscript',
  'webpage',
  'blogPost',
  'forumPost',
  'document',
  'letter',
  'interview',
  'presentation',
  'dataset',
  'patent',
  'standard',
  'artwork',
  'film',
  'audioRecording',
  'videoRecording',
  'computerProgram',
  'attachment',
  'note',
  'annotation',
  'other'
];

export const DOCUMENT_TYPE_OPTIONS: DocumentTypeOption[] = TYPE_ORDER.map((value) => ({
  value,
  label: DOCUMENT_TYPE_LABELS[value] ?? value,
  category: TYPE_CATEGORY[value] ?? 'other'
}));

/** 由 Zotero itemType（或用户手选值）得到分栏分类；空串为未分类。 */
export function documentCategoryOf(type: string | null | undefined): DocumentCategory {
  const value = (type ?? '').trim();
  if (!value) return 'unknown';
  return TYPE_CATEGORY[value] ?? 'other';
}

/** 类型中文名；未登记的类型回退显示原值（不丢信息）。 */
export function documentTypeLabel(type: string | null | undefined): string {
  const value = (type ?? '').trim();
  if (!value) return '未分类';
  return DOCUMENT_TYPE_LABELS[value] ?? value;
}

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  book: '著作',
  paper: '论文',
  other: '其他',
  unknown: '未分类'
};

/**
 * 题录字段（标题/作者/发表处/DOI）的来源（schema_version 26）。
 *
 * 记录的是**当前题录值的最高优先级来源**，而不是每个字段各存一份：
 * - `zotero`：来自 Zotero 条目字段（父条目 title/creators/publicationTitle/DOI）；
 * - `pdf_xmp`：来自 PDF 内嵌元数据（Info 字典 / XMP，如 Title/Author/prism:doi）；
 * - `pdf_first_page`：来自 PDF 首页正文里识别到的 DOI；
 * - `filename`：只有文件名（标题即文件名）；
 * - `network`：联网补全得到（当前版本没有启用这条路径，保留枚举）；
 * - `manual`：用户手动改过题录字段（改名/改作者），自动同步不得再覆盖。
 *
 * 旧库迁移后该字段为空（`NULL`），读取接口按 `null` 返回，**不猜**成某个来源。
 */
export type MetadataSource =
  | 'zotero'
  | 'pdf_xmp'
  | 'pdf_first_page'
  | 'filename'
  | 'network'
  | 'manual';

/** 题录来源优先级：数值越大越可信；自动补全不得用低优先级覆盖高优先级。 */
export const METADATA_SOURCE_PRIORITY: Record<MetadataSource, number> = {
  manual: 5,
  zotero: 4,
  network: 3,
  pdf_xmp: 2,
  pdf_first_page: 1,
  filename: 0
};

export interface DocumentSummary {
  id: string;
  name: string;
  pages: number;
  currentPage: number;
  created: string;
  author: string;
  /**
   * 题录责任者（schema_version 50）：作者 / 编辑 / 译者 / 贡献者 / 审稿人。
   *
   * 写入时以它为准，并同步 `author` 为作者角色的展示文本（列表、搜索、查重
   * 仍读 author）；省略或为空时按 author 文本回填，旧数据因此无需迁移即可渲染。
   */
  creators?: DocumentCreator[];
  /** 期刊、会议或出版社；无法识别时为空。 */
  publication: string;
  /**
   * 图书出版地（schema_version 51，如「示例城」）；空串 = 未知。
   * GB/T 7714 图书类参考文献按「出版地: 出版社」渲染；期刊论文不用。
   */
  publisherPlace?: string;
  /** 发表年份（4 位数字文本）；未知为空串。 */
  year?: string;
  /** 期数（如 3 / 2024-3）；未知为空串。 */
  issue?: string;
  /** 卷号（如 12 / Vol. 12）；未知为空串。 */
  volume?: string;
  /** 文献页码/起止页（如 123-145）；未知为空串。区别于 PDF 总页数。 */
  pageRange?: string;
  /** DOI 或稳定标识（如 10.1000/xyz123）；未知为空串。 */
  doi?: string;
  /**
   * 题录语言（可选）：`zh-CN` / `en-US`；空串或省略 = 未设置，按题录文字自动识别。
   * 引用样式的「自动术语语言」与 Word 文档设置的「自动」优先用它。
   */
  language?: 'zh-CN' | 'en-US' | '';
  sizeBytes: number;
  tags: string[];
  deleted: boolean;
  fileState: FileState;
  /** 附件（应用内副本或 Zotero 外部路径）当前是否缺失；列表可直接显示提示。 */
  missing_file?: boolean;
  /**
   * 题录来源；未知（迁移前的老记录或手工构造的数据）为 `null`。
   * 服务端 DTO 总会带上该字段，未知时明确返回 `null`，不猜来源。
   */
  metadataSource?: MetadataSource | null;
  /**
   * 最近一次 Zotero collection 同步时确认该条目已从 Zotero 侧删除。
   *
   * 只是标记：本地文献、标签、笔记、批注都保留，不自动删除。不是 Zotero
   * 来源的文献（或从未同步过的文献）恒为 `false`。
   */
  zoteroMissing?: boolean;
  /** 文献体裁（Zotero itemType 原文）；空串 = 未分类。服务端 DTO 总会带上。 */
  docType?: DocumentType;
  /** 分栏粗分类（服务端按 docType 算好）；空 = 未分类。 */
  docCategory?: DocumentCategory;
  /** 所属文件夹 id；空串 = 未分类。 */
  folderId?: string;
  /** 「默认排序」的手动位置（越小越靠前）；其它排序方式不改变它。 */
  manualOrder?: number;
  /**
   * 所属著作分组 id（schema_version 39）；空串 = 未分组。
   *
   * 分组只表达「同一著作的多个版本/译本」，不共享题录、标签、批注；
   * 成员至少 2 条，成员不足时分组自动解散（见 works 表不变量）。
   */
  workId?: string;
  /** 在该分组里是否是主版本（组行展示的题录来自它）；未分组或非主版本为 false。 */
  workPrimary?: boolean;
  /** 分组内未删除成员数；未分组为 0。 */
  workDocumentCount?: number;
  /** 版本标注（如「中译本」「第 2 版」「文字版」）；空串 = 未标注（界面回退「年份 · 出版社」）。 */
  versionLabel?: string;
}

export interface DocumentDetail extends DocumentSummary {
  sha256: string;
}

/** 文献本地文件位置（用于「在文件夹中显示」）。 */
export interface DocumentFileLocation {
  /** 本机绝对路径；Zotero 只读链接时为原始附件路径。 */
  path: string;
  /** 资料目录内的相对路径；外部只读链接为空串。 */
  relativePath: string;
  /** 'copy' / 'zotero_cache' / 'zotero' 等存储方式。 */
  storageKind: string;
  /** 文件当前是否存在。 */
  exists: boolean;
  /** true = 资料目录内由应用管理的副本；false = 外部只读链接。 */
  managedCopy: boolean;
}

/** 按题录重命名资料目录 PDF 的结果。 */
export interface StoredPdfRenameReport {
  renamed: number;
  skipped: number;
  failed: Array<{ id: string; name: string; message: string }>;
}

/** 项目里的文献链接（项目只存链接；文献本身仍全局唯一）。 */
export interface ProjectDocumentRecord extends DocumentSummary {
  /** 所属项目 id。 */
  projectId: string;
  /** 加入该项目的时间（ISO 文本）。 */
  addedAt: string;
  /** 项目内文件夹路径（'' = 未分类）。 */
  projectFolderPath?: string;
  /** 是否在项目内置顶。 */
  projectPinned?: boolean;
}

/**
 * 著作分组成员移除结果（schema_version 39）。
 *
 * 移出后成员不足 2 条时分组自动解散：`dissolved=true`、`work=null`；
 * 此时文献本身不受影响（只失去分组）。
 */
export interface WorkMemberRemoval {
  dissolved: boolean;
  work: WorkSummary | null;
}

/**
 * 同一著作的多个版本/译本分组（schema_version 39）。
 *
 * 分组**不存题录**：主版本的题录取自 `primaryDocumentId` 指向的文献行；
 * 题录、标签、批注、译文始终逐条独立。
 */
export interface WorkSummary {
  id: string;
  /** 主版本文献 id（组行展示的题录来自它）。 */
  primaryDocumentId: string;
  /** 分组创建时间（ISO 文本）。 */
  createdAt: string;
  /** 未删除成员数（正常 ≥2；诊断发现异常时可能更少）。 */
  documentCount: number;
}

/** 著作分组详情：摘要 + 成员文献（含各自题录与版本标注）。 */
export interface WorkDetail extends WorkSummary {
  documents: DocumentSummary[];
}

/**
 * 「疑似同一著作」建议（P2）：只从**未分组**文献里发现候选，不自动建组。
 *
 * 发现后由用户选择「归组」或「忽略」；忽略按 key 持久化，不再重复提示。
 */
export interface WorkSuggestion {
  /** 稳定标识（成员 id 排序后拼接），用于「忽略」持久化。 */
  key: string;
  /** doi = DOI 相同；titleAuthor = 标题 + 第一作者相同。 */
  reason: 'doi' | 'titleAuthor';
  documents: DocumentSummary[];
}

/** 「疑似同一著作」建议列表。 */
export interface WorkSuggestionList {
  suggestions: WorkSuggestion[];
}

/** 重新连接（relink）结果：页数可能变化，批注页码可能越界，必须如实告知用户。 */
export interface RelinkResult extends DocumentDetail {
  page_count_before: number;
  page_count_after: number;
  annotations_out_of_range: number;
  warning: string | null;
}

export type ContentOrigin = 'user' | 'ai';

export interface AnnotationRecord {
  id: string;
  documentId: string;
  page: number;
  quote: string;
  content: string;
  rects: string;
  color: string;
  style: string;
  created: string;
  origin?: ContentOrigin;
  agentName?: string;
  /**
   * 这条批注写在译文上时，绑定的原文锚点（内容块）与译文版本。
   *
   * 三个字段都是**快照**：之后重译、改译、甚至源文重新识别，旧批注仍指向
   * 当时的锚点与译文修订；不会因为当前译文变化而丢失位置或引文。
   */
  translationAnchorId?: string;
  translationRevisionId?: string;
  /** 批注时看到的译文摘录（不可变快照；编辑译文不会回写这里）。 */
  translationExcerpt?: string;
  /**
   * 批注正文里引用的图片中，容器元数据带 AI 生成/合成标识的来源标签
   * （如 ['C2PA']）。只读检测，不修改图片本身；为空表示没有带标识的图片。
   */
  aiImageSources?: string[];
  /** 与 aiImageSources 对应的图片文件名（纯文件名，用于渲染层给这些图片加边角标识）。 */
  aiImageFiles?: string[];
  /**
   * 多段原文区间（AnnotationSegment[] 的 JSON 文本）。
   *
   * 空串 = 没有区间记录：按 `page / rects / quote` 合成单段（旧数据、整页批注都走
   * 这条兼容路径，读取规则见 `annotationSegmentsOf`）。`page / rects / quote` 仍然
   * 作为主区间/合并视图随写入一起更新，供旧接口与旧客户端使用。
   */
  segments?: string;
  /** 被并入另一条批注时指向目标批注 id（源批注软删除、留在回收站，可撤销合并）。 */
  mergedInto?: string;
  /** 这次合并的 id（仅被并入的源批注有值）：回收站里撤销合并时使用。 */
  mergeId?: string;
}

export interface CreateAnnotationInput {
  documentId: string;
  page: number;
  quote?: string;
  content?: string;
  rects?: string;
  color?: string;
  style?: string;
  externalKey?: string;
  origin?: ContentOrigin;
  agentName?: string;
  /** 写在译文上时绑定的原文锚点；服务端会校验它属于本文献。 */
  translationAnchorId?: string;
  /** 当时译文修订 id；不传时取该锚点当前修订。 */
  translationRevisionId?: string;
  /** 批注时看到的译文摘录。 */
  translationExcerpt?: string;
  /** 多段原文区间（JSON）；传了就按段写入并同步 page/rects/quote。 */
  segments?: string;
}

export interface UpdateAnnotationInput {
  content?: string;
  /** 原文摘录：框选批注自动 OCR 写入后，允许用户校对/改写。 */
  quote?: string;
  color?: string;
  style?: string;
  /** 由用户补标/取消「AI 生成」来源（粘贴 AI 内容手动加批注的场景）。 */
  origin?: ContentOrigin;
  /** 译文摘录快照（只允许用户校对，不随重译自动变化）。 */
  translationExcerpt?: string;
  /** 多段原文区间（JSON）；传了就按段写入并同步 page/rects/quote。 */
  segments?: string;
}

/** 「合并两条批注」的结果：目标批注、被并入的源批注与这次合并的 id（撤销用）。 */
export interface AnnotationMergeResult {
  mergeId: string;
  target: AnnotationRecord;
  source: AnnotationRecord;
}

/** 「撤销合并」的结果：恢复后的目标批注与被恢复的源批注。 */
export interface AnnotationMergeUndoResult {
  target: AnnotationRecord;
  source: AnnotationRecord;
}

/** 「拆分一条多段批注」的结果：原批注（保留第一段）与拆出的新批注。 */
export interface AnnotationSplitResult {
  annotations: AnnotationRecord[];
}

/**
 * 批注之间的关系类型。
 *
 * 关系是对称的（两条批注"相关/互相支持/观点对立/同一主题"），存储时按 id 字典序
 * 规范化 from/to，同一对批注的同一关系只保留一条，避免两个方向各存一份。
 */
export const ANNOTATION_LINK_KINDS = ['related', 'supports', 'contrasts', 'same_topic'] as const;
export type AnnotationLinkKind = (typeof ANNOTATION_LINK_KINDS)[number];

export const ANNOTATION_LINK_KIND_LABELS: Record<AnnotationLinkKind, string> = {
  related: '相关',
  supports: '互相支持',
  contrasts: '观点对立',
  same_topic: '同一主题'
};

/** 两条批注之间的一条关系边；`fromId`/`toId` 已按 id 字典序规范化。 */
export interface AnnotationLinkRecord {
  id: string;
  documentId: string;
  fromId: string;
  toId: string;
  kind: AnnotationLinkKind;
  /** 可选备注：说明为什么把这两条批注联系在一起。 */
  note: string;
  created: string;
}

export interface CreateAnnotationLinkInput {
  fromId: string;
  toId: string;
  kind?: AnnotationLinkKind;
  note?: string;
}

/** 页边书签的五种剪裁（与前端丝带形状一一对应）。 */
export type BookmarkShape = 'A' | 'B' | 'C' | 'D' | 'E';
/** 页边书签的主题色；颜色名与前端纸感色板一致。 */
export type BookmarkColor =
  | 'celadon'
  | 'vermilion'
  | 'indigo'
  | 'amber'
  | 'plum'
  | 'graphite';
/** 页边书签的原创几何纹样。 */
export type BookmarkPattern = 'ridge' | 'wave' | 'leaf' | 'star' | 'line' | 'grid';

/**
 * 页边书签：只记“哪一页、什么样子、短标签”，不存正文。
 *
 * 同一页可以有多条；顺序按 created 升序，前端从右边缘向左依次排开。
 */
export interface BookmarkRecord {
  id: string;
  documentId: string;
  page: number;
  shape: BookmarkShape;
  color: BookmarkColor;
  pattern: BookmarkPattern;
  label: string;
  created: string;
  updated: string;
}

export interface CreateBookmarkInput {
  page: number;
  shape?: BookmarkShape;
  color?: BookmarkColor;
  pattern?: BookmarkPattern;
  label?: string;
}

export interface UpdateBookmarkInput {
  shape?: BookmarkShape;
  color?: BookmarkColor;
  pattern?: BookmarkPattern;
  label?: string;
}

/** 笔记类型：普通笔记 / 灵感（收件箱里的随手记录，与笔记同表存储）。 */
export type NoteKind = 'note' | 'idea';
/** 灵感的整理状态；普通笔记为空。 */
/**
 * 灵感的处理状态：
 * - inbox：刚记下，未处理；
 * - developing：打磨中（在灵感里补内容、引用材料）；
 * - adopted：已立项（已关联到某篇论文/课题项目，作为资源或选题）；
 * - shelved：搁置（暂缓但保留）。
 * 旧版本（sorted/converted）读到时在存储层归一（见 store/notes.ts）。
 */
export type IdeaStatus = 'inbox' | 'developing' | 'adopted' | 'shelved';
/** 灵感「已转出」指向的目标（转成笔记/待办/批注后的回指）。 */
export interface IdeaConversion {
  kind: 'note' | 'todo' | 'annotation';
  id: string;
}
/** 灵感收件箱一次查询的结果：当前状态列表 + 三个状态的计数（计数始终是全量）。 */
export interface IdeaListResult {
  items: NoteRecord[];
  counts: { inbox: number; developing: number; adopted: number; shelved: number };
}

export interface NoteRecord {
  id: string;
  documentId: string;
  page: number;
  quote: string;
  content: string;
  created: string;
  /** 来源文件夹层级（相对路径，'' = 根目录）。 */
  folderPath?: string;
  /** 笔记标签（规范化、去重后的字符串数组）。 */
  tags?: string[];
  origin?: ContentOrigin;
  agentName?: string;
  /** 笔记类型：'note' 普通笔记（默认）/ 'idea' 灵感。旧数据缺省按 note 处理。 */
  kind?: NoteKind;
  /** 仅 kind='idea'：收件箱状态（inbox 未整理 / sorted 已整理 / converted 已转出）。 */
  ideaStatus?: IdeaStatus;
  /** 仅 kind='idea' 且已转出：转出目标回指（旧版“转笔记/待办”遗留数据，UI 不再主用）。 */
  ideaConverted?: IdeaConversion;
  /** 关联的论文/课题项目 id（灵感与独立笔记都可关联；空 = 未关联）。 */
  projectId?: string;
  /** 列表填充：关联项目名（未关联或项目已删除为空）。 */
  projectName?: string;
  /** 关联项目内的文件夹路径（'' = 未分类）；仅带项目查询时填充。 */
  projectFolderPath?: string;
  /** 是否在关联项目内置顶。 */
  projectPinned?: boolean;
  /** 仅灵感收件箱列表填充：关联文献标题（独立灵感为空）。 */
  documentTitle?: string;
  /** 写在译文上时绑定的原文锚点与译文版本（快照；重译不影响旧笔记）。 */
  translationAnchorId?: string;
  translationRevisionId?: string;
  /** 记笔记时看到的译文摘录（不可变快照）。 */
  translationExcerpt?: string;
  /**
   * 笔记正文里引用的图片中，容器元数据带 AI 生成/合成标识的来源标签
   * （如 ['C2PA']）。只读检测，不修改图片本身；为空表示没有带标识的图片。
   */
  aiImageSources?: string[];
  /** 与 aiImageSources 对应的图片文件名（纯文件名，用于渲染层给这些图片加边角标识）。 */
  aiImageFiles?: string[];
}

export interface CreateNoteInput {
  documentId: string;
  page: number;
  quote?: string;
  content?: string;
  /**
   * 外部来源的稳定标识（例如 Zotero note item key），用于重复导入去重。
   * 应用内手工创建的笔记不传；同一文献内同一 externalKey 只应存在一条。
   */
  externalKey?: string;
  /** 独立笔记的来源文件夹层级。 */
  folderPath?: string;
  /** 笔记标签（规范化、去重后的字符串数组）。 */
  tags?: string[];
  origin?: ContentOrigin;
  agentName?: string;
  /** 笔记类型：默认 'note'；'idea' 创建灵感并默认进入收件箱。 */
  kind?: NoteKind;
  /** 仅 kind='idea'：初始整理状态（默认 inbox）。 */
  ideaStatus?: IdeaStatus;
  translationAnchorId?: string;
  translationRevisionId?: string;
  translationExcerpt?: string;
}

export interface UpdateNoteInput {
  page?: number;
  quote?: string;
  content?: string;
  folderPath?: string;
  tags?: string[];
  /** 由用户补标/取消「AI 生成」来源（粘贴 AI 内容手动记笔记的场景）。 */
  origin?: ContentOrigin;
  /** Agent 写回时记录执行者名称（仅服务端 Agent 路径传入；用户编辑不传）。 */
  agentName?: string;
  /** 仅 kind='idea'：处理状态（inbox/developing/adopted/shelved）。 */
  ideaStatus?: IdeaStatus;
  /** 仅 kind='idea'：转出目标（旧版数据；传 null 清空）。 */
  ideaConverted?: IdeaConversion | null;
  /** 关联的论文/课题项目 id（空串/ null = 取消关联）。灵感与独立笔记都可设置。 */
  projectId?: string | null;
  translationExcerpt?: string;
}

export interface NavigationStatus {
  state: 'missing' | 'ready' | 'stale' | 'building' | 'failed';
  enabled: boolean;
  nodeCount: number;
  builtAt: string;
  sourceHash: string;
  error: string;
  done: number;
  total: number;
  /** 过期原因：文献文件已变化 / 无关区域规则已变化 / 索引已过期。 */
  stale_reason?: string;
  /** 上次被阅读规划实际使用的时间；未用过为空。 */
  last_used?: string;
  /** 用户指定的「目录页」范围；空数组表示按标题规则/PDF 书签生成。 */
  toc_pages?: number[];
  /** 目录是否为用户手动编辑/保存（`build_state='manual'`）。 */
  manual?: boolean;
  /** 目录是否为「PDF 内置目录自动保存的本地副本」（`build_state='materialized'`）。 */
  materialized?: boolean;
}

/** 「按目录页生成目录」预览：解析目录页得到的条目 + 页码偏移估计（不保存）。 */
export interface TocNavigationPreview {
  toc_pages: number[];
  nodes: Array<{ page: number; kind: string; label: string }>;
  entries: Array<{
    title: string;
    printedPage: number | null;
    /** 页码标签原文（`12`、`xii`）。 */
    printedPageLabel?: string;
    /** arabic=阿拉伯页码；roman=罗马数字页码（i/ii/iii）。 */
    pageKind?: 'arabic' | 'roman' | 'none';
    level: number;
    raw: string;
  }>;
  stats: {
    entries: number;
    offset: number;
    offsetConfidence: number;
    /** 罗马数字页码条目数。 */
    romanEntries?: number;
    /** 罗马页码条目的偏移（物理页 = 罗马序号 + offset）。 */
    romanOffset?: number;
    romanOffsetConfidence?: number;
    nodes: number;
    skipped: number;
  };
  warnings: string[];
}

/** 目录预览（`GET /documents/:id/navigation/preview`）：前 120 条 + 截断标记 + 状态。 */
export interface NavigationPreview {
  status: NavigationStatus;
  nodes: Array<{ page: number; kind: string; label: string }>;
  nodes_truncated: boolean;
  total_nodes: number;
}

export interface PageMaskRecord {
  id: string;
  documentId: string;
  page: number;
  scope: 'page' | 'all' | 'odd' | 'even' | 'range' | 'exclude';
  rangeStart?: number;
  rangeEnd?: number;
  excludePages?: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 页遮罩重建索引的进度/状态（`GET /documents/:id/masks/status`）。 */
export interface MaskIndexStatus {
  state: 'idle' | 'rebuilding' | 'ready' | 'failed';
  done: number;
  total: number;
  error: string;
  revision: string;
}

/** 页面数据接口：一行文字 + 它的归一化 bbox（0..1，左上原点）。 */
export interface PageDataLine {
  text: string;
  bbox: [number, number, number, number];
}

/**
 * 一页的版面数据。
 *
 * - `width`/`height` 是**页面尺寸（PDF 点）**，只用于换算比例；行坐标一律归一化 0..1；
 * - `lines` 已按当前页遮罩过滤（被遮住的页眉/页脚等不出现）；
 * - `masks` 是该页生效的遮罩规则，`masks_revision` 是遮罩集合的摘要（变了 = 版面视图需要刷新）。
 */
export interface PageData {
  page: number;
  width: number;
  height: number;
  lines: PageDataLine[];
  /** 文本项粒度（通常词/片段）的归一化框；比 lines 更细，用于选区/高亮对齐。 */
  spans?: PageDataLine[];
  /** PDF 页 viewport 的旋转矩阵（6 个数），与 spans 坐标同一变换。 */
  rotation_matrix?: number[];
  masks: PageMaskRecord[];
  masks_revision: string;
}

/**
 * 识别/解析服务自检结果。
 */
export interface ParsingCheckResult {
  mode: string;
  url: string;
  /** 服务归属层级（本机 / 局域网 / 公网），只描述可达性，不评价优劣。 */
  tier: string;
  ok: boolean;
  message: string;
  detail: string[];
}

/**
 * 本机诊断包（zip）：只含脱敏诊断报告与最近错误日志，**不含 PDF、正文或密钥**。
 * path 是本机绝对路径，界面可显示/交给系统打开所在目录。
 */
export interface DiagnosticsPackageRecord {
  name: string;
  path: string;
  bytes: number;
  createdAt: string;
}

/**
 * 运维维护状态（只做 stat/计数，不读取用户正文或 PDF）。
 * core_pid 是当前提供 API 的 core 进程；孤儿 core 进程守护尚未实现。
 */
export interface MaintenanceStatus {
  version: string;
  data_dir: string;
  database_bytes: number;
  log_bytes: number;
  diagnostics_count: number;
  backups_count: number;
  last_backup?: string;
  platform: string;
  uptime_seconds?: number;
  core_pid?: number;
}

/**
 * 清空全部本地用户数据（文献、笔记、批注、索引、缓存、备份）的结果。
 * 只删除用户资料，不删除程序目录；删除后不可恢复。
 */
export interface ClearUserDataResult {
  ok: true;
  removed: {
    documents: number;
    notes: number;
    annotations: number;
    note_assets: number;
    backups: number;
  };
  /**
   * 逻辑数据已清空、但文件被占用而没能删除的路径（相对资料目录）。
   * 为空/缺省表示文件也全部删除成功；界面据此提示用户关闭占用程序后重试。
   */
  failed?: string[];
}

/** 文件健康检查：仅 stat 文献文件是否存在，不读取正文。 */
export interface FileHealthIssue {
  documentId: string;
  name: string;
  path: string;
}

export interface FileHealthReport {
  /** 参与检查的文献数（不含回收站）。 */
  checked: number;
  /** 文件正常的文献数。 */
  ok: number;
  /** 文件缺失的文献数。 */
  missing: number;
  issues: FileHealthIssue[];
}

/** 导入任务状态（后端后台解析 PDF；前端轮询进度并可请求取消）。 */
export type ImportJobState = 'queued' | 'running' | 'cancelling' | 'done' | 'failed' | 'cancelled';

export interface ImportJobRecord {
  id: string;
  state: ImportJobState;
  /** 0–100；解析阶段是粗粒度估计，不是逐页精确进度。 */
  progress: number;
  /** 当前阶段（reading/hashing/parsing/writing/done）。 */
  stage: string;
  documentId?: string;
  documentName?: string;
  pages?: number;
  error?: {
    code?: string;
    message: string;
    details?: unknown;
  };
  startedAt: string;
  finishedAt?: string;
}

/** 备份任务状态（创建 zip 是本地任务；文件收集阶段可取消）。 */
export type BackupJobState = 'queued' | 'running' | 'cancelling' | 'done' | 'failed' | 'cancelled';

export interface BackupJobRecord {
  id: string;
  state: BackupJobState;
  progress: number;
  stage: string;
  filesDone?: number;
  filesTotal?: number;
  backup?: BackupRecord;
  error?: {
    message: string;
  };
  startedAt: string;
  finishedAt?: string;
}

export interface StructureNode {
  title: string;
  page: number;
  level: number;
  origin: string;
  endPage: number;
  parent: number | null;
}

/** 目录接口：与阅读规划共用同一份结构树，并如实标明来源。 */
export interface OutlineResult {
  sections: Array<{
    title: string;
    page: number;
    level: number;
    end_page: number;
    origin: string;
  }>;
  total_pages: number;
  origins: string[];
  message: string;
}

export interface QuoteBox {
  bbox: [number, number, number, number];
  text: string;
}

/** 摘引定位来源：PDF 文本层字形行 / 扫描页 OCR 行框 / 完全没找到。 */
export type QuoteLocateMethod = 'text_layer' | 'ocr' | 'none';

/**
 * 一次摘引定位的完整结果。
 *
 * - `page`：命中所在的**真实**页码（可能因跨页找回而与请求页不同）；
 * - `corrected`：请求页没找到、在全文其它页找到时为 true；
 * - `method==='none'` 表示这一页和全文都没逐字找到，位置不猜；
 * - `message` 是给用户看的如实说明（可直接展示）。
 */
export interface QuoteLocation {
  boxes: QuoteBox[];
  page: number;
  method: QuoteLocateMethod;
  corrected: boolean;
  message: string;
}

export type ParsingMode =
  | 'local'
  | 'mineru_online'
  | 'mineru_agent'
  | 'provider_vision'
  /** DeepSeek OCR：把页面渲染图发到「模型服务」里已配置的 DeepSeek 服务（api.deepseek.com）。 */
  | 'deepseek_ocr';

export interface ParsingConfigRecord {
  /** 页面识别方式：本机 Tesseract、MinerU、模型视觉识别、DeepSeek OCR。 */
  mode: ParsingMode;
  /** MinerU 在线精准解析的模型版本（vlm = 视觉模型，pipeline = 流水线）。 */
  mineru_online_model: 'vlm' | 'pipeline';
  /** 是否允许把页面图像发送到 mineru.net（远程服务）。 */
  allow_remote: boolean;
  /** 是否在导入/重建索引时自动做整页 OCR（当前仅保留配置，供后续接入）。 */
  auto_ocr: boolean;
  ocr_langs?: string[];
  /** MinerU 在线解析是否已保存 API Token（只返回布尔值，不回传密钥）。 */
  has_key?: boolean;
  /**
   * 选区识别（框选批注/框选提问）是否优先使用 DeepSeek OCR：
   * 开启后把裁出的选区图像发到已配置的 DeepSeek 服务；默认关闭，关闭时仍走
   * 「模型服务 → 用途分配 → 选区识别」绑定或本机 Tesseract。
   */
  region_deepseek_ocr: boolean;
}

export interface ParsingConfigUpdate extends Partial<ParsingConfigRecord> {
  /** 新写入的 MinerU 在线 API Token；只在本机加密保存。 */
  service_key?: string;
  /** 清除已保存的 MinerU Token。 */
  clear_service_key?: boolean;
}

/** 一个本机 Tesseract OCR 语言包的安装状态（目录来自官方 tessdata_fast）。 */
export interface OcrLanguagePack {
  code: string;
  label: string;
  /** 数据目录里已有 `<code>.traineddata` 且不少于 100,000 字节时为 true。 */
  installed: boolean;
  bytes: number;
  /** 来源说明（官方 tessdata_fast 仓库地址）。 */
  source: string;
  /** 许可证说明（Apache-2.0）。 */
  license: string;
}

/** 语言包下载任务（后台进行；同一时间最多一个）。 */
export interface OcrLanguageJob {
  running: boolean;
  codes: string[];
  done: number;
  total: number;
  /** 中文错误摘要；部分失败时保留已成功的包，error 里写清失败项。 */
  error: string;
  /**
   * 本次下载实际达到的核对级别（不固定语言数据版本）：
   * - `size+git-blob-sha`：新下载时 GitHub API 元数据可达，已核对 size 与 git blob sha；
     * - `size-only`：新下载时元数据不可达，仅检查解压后 >=100,000 字节；不覆盖已存在文件的复验。
   */
  integrity?: 'size+git-blob-sha' | 'size-only';
}

export interface OcrLanguageStatus {
  packs: OcrLanguagePack[];
  /** 当前选中的语言（parsing config ocr_langs；空时默认 eng+chi_sim）。 */
  selected: string[];
  job: OcrLanguageJob | null;
  /** 下载与校验目录（`<dataDir>/ocr-tessdata/langs`）；tesseract.js 还会在父目录 `<dataDir>/ocr-tessdata/` 写运行时缓存副本。 */
  dataDir: string;
}

export interface OcrLine {
  text: string;
  confidence: number;
  bbox: [number, number, number, number];
  /** Tesseract 单词框（归一化页面坐标）：把检索命中缩到词一级，也用于精确高亮。 */
  words?: Array<{ text: string; bbox: [number, number, number, number] }>;
}

export interface OcrPageResult {
  page: number;
  text: string;
  lines: OcrLine[];
  image: { width: number; height: number };
  engine: string;
}

/** 框选区域识别（本机 Tesseract OCR）：text 是逐行原文（用于检索/引用），textReflowed 是展示用整段。 */
export interface RegionOcrResult {
  text: string;
  textReflowed: string;
  bbox: [number, number, number, number];
  engine: string;
}

/** 区域 OCR 后台任务：识别在 Core 内异步执行，前端轮询进度；取消只能在识别结束后丢弃结果。 */
export type OcrJobState = 'queued' | 'running' | 'cancelling' | 'done' | 'failed' | 'cancelled';

export interface OcrJobRecord {
  id: string;
  state: OcrJobState;
  progress: number;
  stage: string;
  page: number;
  result?: RegionOcrResult;
  error?: {
    code?: string;
    message: string;
  };
  startedAt: string;
  finishedAt?: string;
}

/**
 * 整本书 OCR 后台任务：逐页识别并写入 page_edits（origin='ocr'），
 * 供扫描版文献建立可检索/可问答的正文；支持暂停、继续与取消。
 */
export type BookOcrJobState =
  | 'idle'
  | 'queued'
  | 'running'
  | 'paused'
  | 'cancelling'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface BookOcrJobRecord {
  id: string;
  documentId: string;
  state: BookOcrJobState;
  /** 文献总页数（本次任务的处理范围 1..total）。 */
  total: number;
  /** 已识别并写库的页数。 */
  done: number;
  /** 已有 OCR 文本而跳过的页数（重跑/续跑时）。 */
  skipped: number;
  /** 识别失败的页数（单页失败不中断整本任务）。 */
  failed: number;
  /**
   * 识别失败的页号（用于把「哪几页没识别成功」直接告诉用户；只保留最近/前 100 页）。
   * 失败原因在 `error`（致命错误）或日志里；单页失败不写错误日志以外的数据。
   */
  failedPages?: number[];
  /** 当前（或最后处理到的）页码。 */
  currentPage: number;
  stage: string;
  scale: number;
  /** 最近一次识别使用的引擎（部分识别方式逐页可能不同）。 */
  engine?: string;
  error?: {
    code?: string;
    message: string;
  };
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
}

/**
 * 一篇文献的 OCR 覆盖（**持久状态**，不是内存里的任务进度）。
 *
 * 工作台卡片与阅读工具栏用它回答「这本 OCR 过多少页、是否整本都识别过」：
 * 计数来自逐页 OCR 记录（`ocr_pages`），所以任务结束后、应用重启后依然有效；
 * 与内存任务记录（BookOcrJobRecord，结束 30 分钟后过期）互补。
 */
export interface DocumentOcrStatus {
  documentId: string;
  /** 文献总页数。 */
  totalPages: number;
  /** 已写入 OCR 结果的页数；识别过但没认出文字的空白页也算（避免反复重识别）。 */
  ocrPages: number;
  /** 识别过但没有文字的页数（空白页 / 纯图版页）；用于解释「已完整但某页没字」。 */
  blankPages: number;
  /** 还没识别过的页数（= totalPages - ocrPages，不小于 0）。 */
  pendingPages: number;
  /** none=没 OCR 过；partial=识别过一部分；complete=1..总页数全部识别过。 */
  status: 'none' | 'partial' | 'complete';
}

export interface PageTextRecord {
  page: number;
  text: string;
  origin: string;
  boxes: string;
}

export interface BackupRecord {
  name: string;
  path: string;
  sizeBytes: number;
  created: string;
}

export interface BackupVerification {
  name: string;
  sizeBytes: number;
  entries: number;
  databases: string[];
  integrity: string;
}

export interface PendingRestore {
  backup: string;
  requestedAt: string;
}

export interface ZoteroConfigRecord {
  mode: 'local' | 'cloud' | 'webdav';
  library_type: 'users' | 'groups';
  library_id: string;
  webdav_url: string;
  webdav_user: string;
  /**
   * 存量 WebDAV 地址是否不可用（含账号密码、`?`、`#`、非 HTTPS 或格式错误）。
   * 新配置保存时会被拒绝，这个标记只用于提示老配置重新填写；本地/云端模式下无意义。
   */
  webdav_url_invalid: boolean;
  has_key: boolean;
  has_password: boolean;
}

export interface ZoteroProbeResult {
  ok: boolean;
  /** 请求的连接方式（= 设置里的 zotero.mode）；字段保持向后兼容。 */
  mode: 'local' | 'cloud' | 'webdav';
  latencyMs: number;
  message: string;
  /** 请求的连接方式（与 mode 相同，显式给出便于界面说明"为什么报的是云端错误"）。 */
  requestedMode?: 'local' | 'cloud' | 'webdav';
  /**
   * 实际探测的 Zotero API 端点：WebDAV 模式的分类/条目仍从 api.zotero.org 读取，
   * 因此这里会是 cloud（local 模式才是 local）。
   */
  actualMode?: 'local' | 'cloud';
  /** 探测步骤说明（只含地址/状态码/耗时，不含 API Key 或 WebDAV 密码）。 */
  detail?: string[];
  /** WebDAV 附件目录探测结果（仅 webdav 模式；含是否已配置凭据）。 */
  webdav?: {
    checked: boolean;
    ok: boolean;
    status: number;
    latencyMs: number;
    message: string;
  };
}

export interface ZoteroCollection {
  key: string;
  name: string;
  parentCollection: string;
}

export interface ZoteroItem {
  key: string;
  title: string;
  creators: string;
  publication: string;
  date: string;
  itemType: string;
}

/**
 * 一个 Zotero 条目下的 PDF 附件（P2：同一条目可能有多份 PDF）。
 *
 * 只列 PDF；`key` 是**附件本身**的 item key，可直接传给「打开/导入 Zotero 附件」。
 */
export interface ZoteroPdfAttachment {
  key: string;
  title: string;
  filename: string;
  /** 顶层（父）条目 key；独立附件时就是它自己。 */
  parentItemKey: string;
  /** 附件大小（字节）；Zotero 未给出时为 0。 */
  sizeBytes: number;
}

/**
 * Zotero collection 增量同步的逐条结果（schema_version 26）。
 *
 * 语义：新增条目插入；已有条目按 Zotero 顶层 item key 就地更新（不重复插入，
 * 不触碰用户标签/笔记/批注）；Zotero 侧已删除的条目只在本地标记
 * `zotero_missing`，**不自动删除本地文献**。
 */
export interface ZoteroCollectionSyncItem {
  /** Zotero 顶层条目 key（父条目；独立附件就是附件自身）。 */
  itemKey: string;
  title: string;
  action: 'inserted' | 'updated' | 'skippedDuplicate' | 'skippedDeleted' | 'error';
  /** 本地文献 id；跳过/失败时为空。 */
  documentId: string;
  /**
   * 本次作为「另一版本」新建条目时，指向本地已存在的那条相似文献。
   *
   * 只在同步遇到「不同 Zotero 条目、题录相近」并选择不静默跳过时出现；表示两者
   * 题录相近但**没有**被合并为同一著作，旧消费方可以忽略该字段。
   */
  variantOf?: string;
  /** 跳过或失败的原因；成功时为空。 */
  message: string;
}

/** 一次 Zotero collection 同步的汇总报告。 */
export interface ZoteroCollectionSyncReport {
  collectionKey: string;
  collectionName: string;
  /** 从 Zotero 顶层条目列表中读到的条目数（含已删除条目）。 */
  fetched: number;
  inserted: number;
  /** 已存在、按 key 就地更新的条目数（内容无变化的重写也计入）。 */
  updated: number;
  /** 本地已有相同/高度相似文献、为避免重复插入而跳过的条目数。 */
  skippedDuplicates: number;
  /** Zotero 侧已删除（trashed）而跳过的条目数。 */
  skippedDeleted: number;
  failed: number;
  /**
   * 本次同步中新条目以外、因 `zotero.sync_preserve_local_title` 开关开启而
   * **保留本地标题**（未采用 Zotero 传入标题）的条目数。
   *
   * 开关关闭时恒为 0；新建条目不参与该计数（没有本地标题，仍用传入值）。
   */
  preserved_titles: number;
  /** 本次在本地新标记为 `zotero_missing` 的文献数。 */
  markedMissing: number;
  /** 仍在 Zotero、但已不在该 collection 中的本地文献数（不删除、不标记缺失）。 */
  removedFromCollection: number;
  /**
   * 是否完整覆盖了该集合：条目数超过单次同步上限时为 false；
   * 此时不会做任何 `zotero_missing` 标记，避免把没读到当成已删除。
   */
  complete: boolean;
  warnings: string[];
  items: ZoteroCollectionSyncItem[];
}

/**
 * Zotero 批注/笔记导入报告（预览与导入共用一次调用）。
 *
 * 向后兼容约定：批注相关字段（`total`/`imported`/`wouldImport`/`skipped*`/
 * `located`/`pageLevel`/`unknownColor`/`items`）保持旧语义不变；笔记相关字段
 * 为 schema_version 7 新增，旧消费方可以忽略。`items` 里新增的 `kind`
 * 为可选字段，已有调用方不依赖它也能继续工作。
 */
export interface ZoteroAnnotationImportReport {
  attachmentKey: string;
  mode: 'preview' | 'import';
  /** 批注条数（不含笔记，旧语义）。 */
  total: number;
  imported: number;
  wouldImport: number;
  skippedExisting: number;
  skippedType: number;
  skippedPage: number;
  skippedEmpty: number;
  located: number;
  pageLevel: number;
  /**
   * 本次按 Zotero 自带 annotationPosition.rects 直接换算位置（不再依赖文本层逐字定位）
   * 的新导入批注条数。预览与导入都计数。
   */
  positioned: number;
  /**
   * 已存在、但仍只有页级位置（rects 为空或 style=page）的批注中，
   * 本次按 Zotero 坐标升级为高亮/下划线位置的条数。预览与导入都计数。
   */
  repositioned: number;
  unknownColor: number;
  warnings: string[];
  message: string;
  items: ZoteroAnnotationImportItem[];
  /** 从父条目 children 里读到的 Zotero 笔记条数（不含已删除）。 */
  noteTotal: number;
  /** 本次实际写入笔记表的笔记条数（预览恒为 0）。 */
  notesImported: number;
  /** 预览时将会写入的笔记条数（导入时恒为 0，与 wouldImport 语义一致）。 */
  notesWouldImport: number;
  /** 因 external_key 已存在而跳过的笔记条数。 */
  notesSkippedExisting: number;
  /** 因笔记正文为空而跳过的条数。 */
  notesSkippedEmpty: number;
  /** 笔记逐条明细；正文只保留前 500 字符，完整正文写入 notes 表。 */
  noteItems: ZoteroNoteImportItem[];
}

export interface ZoteroAnnotationImportItem {
  /** 新增（可选）：区分批注与笔记，旧消费方忽略即可。 */
  kind?: 'annotation' | 'note';
  zoteroKey: string;
  type: string;
  page: number;
  quote: string;
  comment: string;
  action: string;
  reason: string;
}

export interface ZoteroNoteImportItem {
  kind: 'note';
  zoteroKey: string;
  type: 'note';
  /** 整篇文献笔记固定写在第 0 页。 */
  page: number;
  /** HTML 转纯文本后的正文预览（最多 500 字符）。 */
  content: string;
  /** 完整纯文本正文的字符数（未截断）。 */
  contentLength: number;
  action: 'import' | 'would-import' | 'skip' | 'skip-existing';
  reason: string;
}

/**
 * 诊断报告里的模型调用 token 记账（进程内汇总；不落盘、不上传、不改变调用结果）。
 *
 * 用途：为 token 预算/前缀缓存校准提供真实 usage 数据，观察思考模式与缓存命中率。
 */
export interface ModelUsageSummary {
  calls: number;
  /** 输入 token 总数（含缓存命中）。 */
  inputTokens: number;
  /** 输出 token 总数（含推理 token）。 */
  outputTokens: number;
  /** 输入前缀缓存命中的 token 数。 */
  cacheHitTokens: number;
  /** 输入前缀缓存未命中的 token 数。 */
  cacheMissTokens: number;
  /** 思考模式推理 token 数。 */
  reasoningTokens: number;
}

export interface ModelUsageReport extends ModelUsageSummary {
  /** 汇总起点（本进程启动或上次重置时间）。 */
  since: string;
  /** 按用途标签（translation / ocr.vision / agent.session-title…）分组。 */
  byTask: Record<string, ModelUsageSummary>;
  /** 最近若干次调用的逐次快照（最新在前，最多 50 条）。 */
  recent: Array<{
    at: string;
    task: string;
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
    cacheHitTokens: number;
    cacheMissTokens: number;
    reasoningTokens: number;
  }>;
}

export interface DiagnosticsReport {
  generatedAt: string;  app: {
    name: string;
    version: string;
    platform: string;
    node: string;
  };
  counts: Record<string, number>;
  integrity: string;
  missingFiles: number;
  recentErrors: Array<{ timestamp: string; context: string; message: string }>;
  failedTasks: Array<{
    category: string;
    count: number;
    lastContext: string;
    lastMessage: string;
    lastTimestamp: string;
  }>;
  usage: {
    databaseBytes: number;
    papersBytes: number;
    backupsBytes: number;
    backups: number;
  };
  /** 模型调用 usage 记账（进程内内存快照；老版本报告可能没有该字段）。 */
  modelUsage?: ModelUsageReport;
  /** 运行环境与依赖版本（只读；读不到的包列在 missing，不阻断诊断包）。 */
  dependencies?: {
    node: string;
    electron?: string;
    packages: Record<string, string>;
    missing: string[];
  };
}

export interface SettingsMap extends Record<string, string> {}

export type LibrarySearchKind =
  | 'document'
  | 'tag'
  | 'annotation'
  | 'note'
  | 'chunk';

export interface LibrarySearchHit {
  kind: LibrarySearchKind;
  id: string;
  documentId: string;
  documentName: string;
  page?: number;
  title: string;
  snippet: string;
  /** 命中词所在的整行（与全文检索一致）；只对 chunk 命中有效。 */
  match?: string;
}

export interface DocumentTextSearchResult {
  hits: SearchHit[];
  /** 全部命中次数（不受分页限制）。 */
  total: number;
  offset: number;
  limit: number;
}

export interface SearchHit {
  chunkId: string;
  documentId: string;
  documentName: string;
  page: number;
  snippet: string;
  /** 命中词所在的整行（跨标点/空白回退匹配），用于精确高亮；没命中时是首行。 */
  match?: string;
  score: number;
  sourceText?: string;
  warning?: string;
  /**
   * 命中位置所在章节标题（结构与内容块识别的产物）。
   *
   * 只在识别缓存已就绪时给出（不会为了检索结果列表去解析整篇 PDF）；没有时缺省，
   * 界面应照常显示页码。它只说明"命中在文献哪一节"，不是新的证据。
   */
  sectionTitle?: string;
  /** 命中位置所属内容块 id（`b{index}`，见 `ContentBlock`）。 */
  blockId?: string;
  /** 命中块在页内的归一化 bbox（[x0,y0,x1,y1]）；界面据此直接高亮命中段落。 */
  blockBbox?: [number, number, number, number];
  /**
   * 命中词的精确归一化 bbox（[x0,y0,x1,y1]）：已按 OCR 行框对齐到命中所在的**一行**，
   * 并在行内按字符位置缩到命中词本身。界面优先用它高亮；没有时再查文本层/补行框。
   */
  matchBbox?: [number, number, number, number];
  /** 命中词在该页正文（page_edits.text）里的起始偏移：再次定位时用来区分同页重复词。 */
  matchStart?: number;
}

/**
 * 检索命中定位（扫描页补行框后按上下文对齐）。
 *
 * - `ready=false`：这一页暂时没有行坐标（外部解析只回了整页文字、本机 OCR 语言包未装等），
 *   `message` 是给用户看的如实说明；
 * - 补出行框后再次调用（或重新检索）即可拿到 `boxes`。
 */
export interface SearchLocateResult {
  boxes: number[][];
  ready: boolean;
  message: string;
}

/** 旧版目录迁移报告（schema 升级用；只统计本地基础数据，不含 AI 数据）。 */
export interface LegacyMigrationReport {
  documents: number;
  chunks: number;
  annotations: number;
  notes: number;
  settings: number;
  pageEdits: number;
  navigation: number;
  pageMasks: number;
  structures: number;
  skippedDocuments: number;
  /** 从旧版目录复制过来的笔记图片/附件（note-assets）数量。 */
  noteAssets: number;
  /** 旧版笔记/批注引用了、但旧版目录里找不到的图片/附件数量。 */
  noteAssetsMissing: number;
  warnings: string[];
  backupPath?: string;
}
export * from './annotation-segments.js';
export * from './markdown.js';
export * from './answer-contract.js';
export * from './claim-support.js';
export * from './web-search.js';
export * from './update.js';
export * from './content-safety.js';
export * from './reasoning-text.js';
export * from './structure.js';
export * from './agent-permission.js';

/** 图片容器元数据里读到的 AI 生成/合成来源（只读检测，不改像素、不删标识）。 */
export interface NoteAssetAiSource {
  /** 命中的来源标签，固定顺序，如 ['C2PA']、['XMP','IPTC']、['AIGC']。 */
  sources: string[];
  /** 生成方/工具名（C2PA claim_generator、EXIF Software、AIGC 字段的 ContentProducer），可空串。 */
  producer: string;
}

/** 笔记/批注里插入的本地图片资源（存于数据目录 note-assets/）。 */
export interface NoteAssetRecord {
  id: string;
  /** 可直接用于 Markdown 图片地址（studianda-asset://note-assets/...）。 */
  url: string;
  filename: string;
  mime: string;
  sizeBytes: number;
  /** 容器元数据里含 AI 生成/合成标识时返回；普通图片不返回该字段。 */
  aiSource?: NoteAssetAiSource;
}

/** 已检测出 AI 生成/合成标识的图片资源（列表展示/笔记徽标用）。 */
export interface NoteAssetProvenanceEntry extends NoteAssetAiSource {
  filename: string;
  url: string;
}

/** 笔记图片的压缩预览文件后缀：原图 `<sha>.<ext>` 的预览为 `<sha>.preview.jpg`。 */
export const NOTE_ASSET_PREVIEW_SUFFIX = '.preview.jpg';

/** 由原图文件名推导预览文件名（只换扩展名，保留目录无关的纯文件名）。 */
export function noteAssetPreviewName(originalName: string): string {
  const name = String(originalName ?? '');
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return stem + NOTE_ASSET_PREVIEW_SUFFIX;
}

/** 是否为笔记图片的压缩预览文件（不登记为独立资源，由原图的生命周期管理）。 */
export function isNoteAssetPreviewName(name: string): boolean {
  return String(name ?? '').endsWith(NOTE_ASSET_PREVIEW_SUFFIX);
}

/** 反向链接：某条笔记/批注引用了当前目标。 */
export interface BacklinkRecord {
  /** 来源类型：笔记或批注。 */
  kind: 'note' | 'annotation';
  id: string;
  documentId: string;
  documentName: string;
  page: number;
  /** 来源内容里引用处附近的纯文本摘要。 */
  snippet: string;
}

export type BacklinkTargetKind = 'note' | 'annotation' | 'document';

/**
 * 关系图全量模式一次可返回的节点硬上限。
 * 超过该值时服务端退回分页（hasMore=true、truncated=true），避免超大库拖垮渲染。
 */
export const REFERENCE_GRAPH_ALL_NODE_LIMIT = 5000;

/** 全库引用网络：节点 = 文献 / 笔记 / 批注，边 = 内部引用。 */
export type ReferenceNodeKind = 'document' | 'note' | 'annotation' | 'writing';

export interface ReferenceGraphNode {
  /** 全局唯一：`document:<id>` / `note:<id>` / `annotation:<id>`。 */
  id: string;
  kind: ReferenceNodeKind;
  /** 节点显示名：文献名 / 笔记标题（首行）/ 批注摘引或内容摘要。 */
  label: string;
  /** 所属文献；独立笔记为空串。 */
  documentId: string;
  page?: number;
}

export interface ReferenceGraphEdge {
  from: string;
  to: string;
}

export interface ReferenceGraph {
  nodes: ReferenceGraphNode[];
  edges: ReferenceGraphEdge[];
  /** 跨页引用（一端在当前页、另一端在页外）；最多返回 200 条。 */
  crossEdges: ReferenceGraphCrossEdge[];
  /** 跨页引用总数（未截断前）。 */
  crossEdgeTotal: number;
  /** 去重后的悬空引用数：同一来源引用同一不存在目标只计一次。 */
  unresolved: number;
  /** 当前页节点/边；未分页时等于全图。 */
  totalNodes: number;
  totalEdges: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  /**
   * 全库各类型节点总数（不受 kinds/search 过滤影响，便于 UI 提示「只看文献+笔记」）。
   * 旧服务端可能不返回该字段。
   */
  kindCounts?: Record<ReferenceNodeKind, number>;
  /**
   * 是否因超过全量模式硬上限（allNodeLimit）被截断、退回分页。
   * 只有请求带 all=1 且过滤后节点数超限时才会为 true。
   */
  truncated?: boolean;
  /** 本次请求生效的全量模式节点硬上限（仅 all 模式返回，便于 UI 如实提示）。 */
  allNodeLimit?: number;
}

/** 本地图片资源清理报告。 */
export interface NoteAssetGcReport {
  scannedFiles: number;
  referencedFiles: number;
  deletedFiles: number;
  keptFiles: number;
  skippedRecent: number;
  bytesFreed: number;
}

/** 跨页引用：一端在当前页节点、另一端在页外（用于关系图分页时画出“出页/入页”虚线）。 */
export interface ReferenceGraphCrossEdge {
  from: string;
  to: string;
  /** 页外端点 id。 */
  externalId: string;
  /** 页外端点显示名，便于在边界标注。 */
  externalLabel: string;
  /** out = 当前页 → 页外；in = 页外 → 当前页。 */
  direction: 'out' | 'in';
}

/** 本地图片资源使用情况（设置页展示）。 */
export interface NoteAssetUsage {
  fileCount: number;
  totalBytes: number;
  /** 仍被未删除/已删除内容引用的文件数（按资源引用表）。 */
  referencedFiles: number;
  /** 无任何引用（孤儿）的文件数。 */
  orphanFiles: number;
  /** 上次清理完成时间（ISO 字符串；从未清理为空串）。 */
  lastGcAt: string;
  /** 仍被未删除笔记/批注引用的文件数。 */
  activeReferencedFiles: number;
  /** 只被已删除笔记/批注引用的文件数（取消保留后才会清理）。 */
  deletedReferencedFiles: number;
  /** 资源索引重建时间（首次启动迁移/重建；空串表示未记录）。 */
  indexedAt: string;
  /** 资源索引扫描到的文件数。 */
  indexedFiles: number;
  /** 资源索引建立的引用条数。 */
  indexedRefs: number;
}

/** 彻底删除笔记后的资源回收结果。 */
export interface NotePurgeResult {
  freedAssets: number;
  freedBytes: number;
}

/**
 * 笔记域变更事件（`GET /notes/events` SSE）。
 *
 * Agent / MCP 等**不经过界面**的写入也走 Core 的笔记写接口；
 * 界面可把任意一条事件当作“可能已变化”的刷新信号（250ms 合并），无需比较 revision。
 * revision 仅用于 SSE id/调试；它在 Core 重启后会归零，所以不应当作跨重启的版本号。
 * `reason` 只用于日志/调试，客户端不应依赖具体取值。
 */
export interface NotesChangeEvent {
  /** 进程内递增序号；仅作 SSE id/调试，Core 重启后从 0 开始。 */
  revision: number;
  /** 连接建立时的基线事件用 'hello'，其余为写操作类别。 */
  reason: string;
  /** 事件生成时间（ISO 字符串）。 */
  at: string;
}

/** 重建图片资源引用索引后的统计。 */
export interface NoteAssetReindexResult {
  indexedFiles: number;
  indexedRefs: number;
  indexedAt: string;
}

/** 图片资源索引重建任务（后台分块执行，供设置页显示进度）。 */
export interface NoteAssetReindexJob {
  status: 'idle' | 'running' | 'done' | 'error';
  phase: 'idle' | 'scanning' | 'notes' | 'annotations' | 'finalizing';
  total: number;
  done: number;
  indexedFiles: number;
  indexedRefs: number;
  indexedAt: string;
  error: string;
}

/** 笔记文件夹（note_folders 中的虚拟目录，notes.folder_path 引用它）。 */
export interface NoteFolderRecord {
  path: string;
  noteCount: number;
  createdAt: string;
}

/** 文件夹重命名/删除的批量操作结果。 */
export interface NoteFolderOperationResult {
  ok: boolean;
  /** 移动/合并的未删除笔记数。 */
  movedNotes: number;
  /** 顺带移动的回收站笔记数（不计入 movedNotes）。 */
  movedDeletedNotes?: number;
  message?: string;
  /** 操作后的规范文件夹快照（用于前端精确替换缓存）。 */
  folders?: NoteFolderRecord[];
  /** 受影响的笔记及新路径（用于前端精确替换缓存）。 */
  notes?: Array<{ id: string; folderPath: string }>;
}

// ---------------------------------------------------------------------------
// 文献内容块 / 章节识别（结构与内容块，供导航、引用锚定与问答索引使用）
//
// 这些类型是**识别结果**，不是原文证据本身：块的 `text` 来自版面上的同一段文字，
// 识别只是把它归入可引用的单位（章节 / 自然段 / 列表项 / 题注…），不新增原文内容。
// ---------------------------------------------------------------------------

/** 内容块类别。`heading` 之外的类目都带正文，可参与问答索引。 */
export type ContentBlockKind =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'caption'
  | 'table'
  | 'formula'
  | 'footnote'
  | 'reference';

/**
 * 引用精度：`rect` = 有块外接框（可高亮到页面区域）；`page` = 只有页码（没有行坐标，
 * 只能翻到页）；`block` = 只有块 id（无坐标）。
 */
export type ContentBlockPrecision = 'rect' | 'page' | 'block';

export interface ContentBlock {
  /** 文档内稳定 id：按阅读顺序 `b{index}`；重算同一版面结果不变。 */
  id: string;
  page: number;
  kind: ContentBlockKind;
  /** 标题层级（1 起，数字小节号 `2.1` 为 2 级）；非标题块没有。 */
  level?: number;
  /** 所属章节下标（`DocumentBlocks.sections`）；前置部分为 -1。 */
  section: number;
  /** 所属章节 id（`s{index}`）；没有可用章节时为空串。 */
  sectionId: string;
  text: string;
  /** 归一化页面坐标 [x0, y0, x1, y1]，左上原点；多行块为外接框。 */
  bbox: [number, number, number, number];
  /** 组成这一块的行数（1 = 单行块）。 */
  lines: number;
  /**
   * 文档级行序号（1 起，闭区间）：本块首行/末行在 `DocumentBlocks.lines`
   * （以及 `DocumentBlocks.stats.lines`）里的位置。只有进入内容块的行才计数。
   */
  lineStart: number;
  lineEnd: number;
  /**
   * 在规范化全文里的字符区间（闭开区间）：全文 = 各块 `text` 按阅读顺序以换行连接。
   * 块级引用可以靠它在不重新识别的前提下锚定一段文字。
   */
  charStart: number;
  charEnd: number;
  /** 内容指纹（规范化文本的 sha256 前 16 位，非加密校验）：原文变了指纹就变。 */
  hash: string;
  /** 这一块能提供的引用精度。 */
  precision: ContentBlockPrecision;
}

export type DocumentSectionKind = 'front' | 'body' | 'abstract' | 'references' | 'appendix';

export interface DocumentSection {
  /** 下标 = 在 `sections` 数组中的位置。 */
  index: number;
  /** 稳定章节 id：`s{index}`；引用/导航用它，不用下标。 */
  id: string;
  /** 标题文本；前置部分（封面/版权页等）为空字符串。 */
  title: string;
  /** 标题层级；前置部分为 0。 */
  level: number;
  kind: DocumentSectionKind;
  /** 标题来源：PDF 书签目录 / 版面标题规则。 */
  origin: 'outline' | 'heading';
  pageStart: number;
  pageEnd: number;
  /** 章节覆盖的块下标范围（闭区间）；空章节 blockStart > blockEnd。 */
  blockStart: number;
  blockEnd: number;
  /** 父章节下标；顶层为 null。 */
  parent: number | null;
  /** 父章节 id；顶层为 null。 */
  parentId: string | null;
  /** 作为这一节标题的块 id（`ContentBlock.id`）；前置部分或标题未成块时为空串。 */
  titleBlockId: string;
  /** 本节覆盖的文档级行序号区间（1 起，闭区间）；空章节为 0。 */
  lineStart: number;
  lineEnd: number;
  /** 本节覆盖的规范化全文区间（闭开区间）；空章节为 0。 */
  charStart: number;
  charEnd: number;
}

/** 识别出的一行正文（进入内容块的行才计数）。 */
export interface DocumentLine {
  /** 文档级行序号（1 起），与 `ContentBlock.lineStart/lineEnd` 同一套编号。 */
  line: number;
  /** PDF 物理页（1 起）。 */
  page: number;
  text: string;
  /** 归一化页面坐标 [x0, y0, x1, y1]，左上原点。 */
  bbox: [number, number, number, number];
  /** 这一行属于哪个内容块（`ContentBlock.id`）。 */
  blockId: string;
}

export interface DocumentBlocksStats {
  pages: number;
  blocks: number;
  /** 进入内容块的行数（= `DocumentBlocks.lines` 的长度）。 */
  lines: number;
  /** 没有可用文字层的页数（扫描页未 OCR）；这些页无法产生可引用内容。 */
  pagesWithoutText: number;
  headings: number;
  paragraphs: number;
  lists: number;
  tables: number;
  captions: number;
  formulas: number;
  footnotes: number;
  references: number;
  sections: number;
  /** 章节边界的识别依据：PDF 目录 / 标题规则 / 没有可用章节（blocks 仍可用）。 */
  basis: 'outline' | 'heading' | 'none';
}

/** 识别阶段被判为「非正文」的页边文字。 */
export type DocumentNoiseKind = 'margin' | 'page-number';

/**
 * 页边噪声行：跨页重复的页眉/页脚（`margin`）与页边纯页码（`page-number`）。
 *
 * 这些行从内容块识别里被排除，但仍留在页文本与原文证据里；把它们的框一并返回，
 * 阅读页的选区/复制才能用**同一套判定**过滤，不会出现「识别不认、复制却带走」。
 */
export interface DocumentNoiseLine {
  /** PDF 物理页（1 起）。 */
  page: number;
  /** 归一化页面坐标 [x0, y0, x1, y1]，左上原点。 */
  bbox: [number, number, number, number];
  kind: DocumentNoiseKind;
}

export interface DocumentBlocks {
  documentId: string;
  /**
   * 识别所依据的原文版本（文件大小/mtime + 页遮罩 + 页校订 + 识别版本）。
   * 引用带上它：版本不一致就说明原文变过，旧引用不能直接复用。
   */
  revision: string;
  /** 识别模型版本（`blocks/{N}`）；字段语义变化时递增。 */
  parserVersion: string;
  /** 章节按页码/块顺序排列；`index` 与数组下标一致。 */
  sections: DocumentSection[];
  /** 内容块按阅读顺序排列；`id` 稳定。 */
  blocks: ContentBlock[];
  stats: DocumentBlocksStats;
  /**
   * 逐行记录（按阅读顺序，`line` 从 1 起）。接口默认不返回（体量大），
   * 需要行级定位时用 `GET /documents/:id/blocks?lines=1`。
   */
  lines?: DocumentLine[];
  /** 统一结构索引：把版面章节、PDF 书签与生成目录合并（接口按需附带，内部读取不依赖）。 */
  index?: DocumentStructureIndex;
  /**
   * 页眉/页脚/页边页码这些「非正文」行的框。识别时已被排除，不进 `blocks`；
   * 阅读页选区/复制用它们过滤，保证「识别不认的文字，复制也不带走」。
   */
  noise?: DocumentNoiseLine[];
}

/** 选区/复制时要排除的页面区域。 */
export type DocumentExclusionZoneKind = DocumentNoiseKind | 'footnote';

export interface DocumentExclusionZone {
  /** PDF 物理页（1 起）。 */
  page: number;
  /** 归一化页面坐标 [x0, y0, x1, y1]，左上原点。 */
  bbox: [number, number, number, number];
  /**
   * `margin` / `page-number`：永久排除；
   * `footnote`：只在选区还覆盖正文时排除——单独选一段脚注仍要能拿到脚注原文。
   */
  kind: DocumentExclusionZoneKind;
}

/**
 * 一篇文献的选区排除区域（`GET /documents/:id/exclusion-zones`）。
 *
 * 与 `DocumentBlocks` 同源同版本：`revision` / `parserVersion` 对不上说明原文或识别
 * 变过，调用方应重新取，不要沿用旧框。
 */
export interface DocumentExclusionZones {
  documentId: string;
  revision: string;
  parserVersion: string;
  zones: DocumentExclusionZone[];
}

/**
 * 一条可回溯的引用：指向识别出的内容块，并带上原文版本与内容指纹。
 *
 * AI 回答里的引用、用户复制一段文字生成的引用、批注与笔记的跳转目标，都用这一种记录：
 * 校验只有三步——版本对不对、块还在不在、指纹一不一致——任何一步不符都如实降级，
 * 不假装引用仍然成立。
 */
export interface CitationRecord {
  documentId: string;
  /** 识别依据的原文版本（`DocumentBlocks.revision`）。 */
  revision: string;
  parserVersion: string;
  blockId: string;
  sectionId: string;
  page: number;
  /** 归一化页面坐标 [x0, y0, x1, y1]；跳转与高亮用。 */
  bbox: [number, number, number, number];
  lineStart: number;
  lineEnd: number;
  charStart: number;
  charEnd: number;
  /** 引用时的内容指纹；块文字变了就对不上。 */
  hash: string;
  precision: ContentBlockPrecision;
  /** 引用时的摘录（可选）。只用于先渲染，不用于判断真假——真假以当前块原文为准。 */
  quote?: string;
}

/** 引用校验结果。除 `ok` 外都需要如实告知用户「为什么不能跳/为什么要重新确认」。 */
export type CitationStatus =
  | 'ok'
  | 'document_mismatch'
  | 'parser_changed'
  | 'revision_changed'
  | 'block_missing'
  | 'text_changed';

export interface CitationCheck {
  status: CitationStatus;
  /** 校验通过时的当前块（可直接用于跳转与高亮）。 */
  block?: ContentBlock;
  /** 面向用户的说明；`ok` 时为空串。 */
  message: string;
}

/* ------------------------------------------------------------------ */
/* 翻译：模型配置、原文锚点、译文修订、页面视图                           */
/* ------------------------------------------------------------------ */

/** 翻译目标语言（界面下拉；id 直接写进模型提示词）。 */
export interface TranslationTarget {
  id: string;
  name: string;
}

/** 内置目标语言：只用于界面选择，不限制用户填入其它 language id。 */
export const TRANSLATION_TARGETS: readonly TranslationTarget[] = [
  { id: 'zh-CN', name: '简体中文' },
  { id: 'zh-TW', name: '繁體中文' },
  { id: 'en', name: 'English' },
  { id: 'ja', name: '日本語' },
  { id: 'ko', name: '한국어' },
  { id: 'de', name: 'Deutsch' },
  { id: 'fr', name: 'Français' },
  { id: 'es', name: 'Español' },
  { id: 'ru', name: 'Русский' },
  { id: 'pt', name: 'Português' },
  { id: 'it', name: 'Italiano' },
  { id: 'ar', name: 'العربية' }
];

/**
 * 翻译模型配置（OpenAI 兼容的 chat completions 端点）。
 *
 * 只保存非敏感字段；API Key 走 `translation.api_key` 加密密钥链路，不落 settings。
 * `configured` 由服务端按「端点 + 模型 + 密钥」是否齐全给出，界面据此决定能否翻译；
 * 本地 Ollama / LM Studio 等不需要密钥的端点可以在 `requires_api_key=false` 时省略密钥。
 */
export interface TranslationConfigRecord {
  base_url: string;
  model: string;
  target_language: string;
  targets: TranslationTarget[];
  has_api_key: boolean;
  configured: boolean;
}

export interface TranslationConfigUpdate {
  base_url?: string;
  model?: string;
  target_language?: string;
  /** 只用于本次保存；不会写进 settings。 */
  api_key?: string;
  clear_api_key?: boolean;
}

/** Agent compute 模型配置：与翻译模型独立，避免共用端点/密钥。 */
export interface ComputeConfigRecord {
  base_url: string;
  model: string;
  has_api_key: boolean;
  configured: boolean;
}

export interface ComputeConfigUpdate {
  base_url?: string;
  model?: string;
  api_key?: string;
  clear_api_key?: boolean;
}

/** 模型能力标签：用于把服务商模型分配到不同用途。 */
export type ModelCapability = 'chat' | 'vision' | 'audio' | 'reasoning' | 'embedding';

/** 用途分配：每个用途最多绑定一个服务商模型（profile id = providerId|modelId）。 */
export type ModelTaskId = 'chat' | 'translation' | 'vision' | 'audio' | 'region' | 'safety';

export interface ModelProviderModelRecord {
  id: string;
  name: string;
  capabilities: ModelCapability[];
  /** 该模型官方支持的思考档位；在设置里配置/读取模型时获取并保存。 */
  thinking_levels?: string[];
}

/** 服务商协议：OpenAI Chat Completions、Anthropic Messages、OpenAI Responses API。 */
export type ModelApiType = 'openai' | 'anthropic' | 'openai-responses';

/** 用户配置的模型服务商。密钥不在 settings 里，走 agent.provider.<id>.api_key。 */
export interface ModelProviderRecord {
  id: string;
  name: string;
  base_url: string;
  api_type: ModelApiType;
  auth_type: 'api_key' | 'plan';
  headers: Record<string, string>;
  models: ModelProviderModelRecord[];
  /** 该服务商的模型列表是否来自用户读取（用于清理旧版预置模型）。 */
  models_fetched?: boolean;
  /** 只读状态：该服务商是否已保存 API Key（界面据此提示，不参与保存）。 */
  has_key?: boolean;
}

/** 一个可选模型（跨服务商展平），用于对话切换与用途分配。 */
export interface ModelProfileRecord {
  id: string;
  name: string;
  provider_id: string;
  provider_name: string;
  base_url: string;
  model: string;
  capabilities: ModelCapability[];
  thinking_levels: string[];
}

/** 模型目录：服务商模型展平 + 四个用途的当前绑定。 */
export interface ModelCatalogRecord {
  providers: ModelProviderRecord[];
  profiles: ModelProfileRecord[];
  bindings: Partial<Record<ModelTaskId, string>>;
}

/** 设置界面的用途分配操作；profile_id 为 null 表示清空该用途。 */
export interface ModelTaskUpdate {
  task: ModelTaskId;
  profile_id: string | null;
}

export interface TranslationProbeResult {
  ok: boolean;
  message: string;
  latency_ms: number;
  /** 成功时的最小样例译文（便于用户确认模型/语言是否选对）。 */
  sample: string;
}

/** 版式视图里的逐行框（归一化 0..1，左上原点；text 是原文行）。 */
export interface TranslationLineBox {
  text: string;
  bbox: [number, number, number, number];
}

/**
 * 原文锚点：译文定位回原文的稳定落点。
 *
 * `anchor_key` 由「页码 + 归一化原文 + 同页重复序号」决定，而不是由识别时的块 id
 * 决定；因此重译、改译、甚至重新识别导致 `block_id` 变化，只要原文没变，锚点就不变。
 * 锚点只增不删，历史译文修订仍可追溯；译文上不提供批注/笔记/引用。
 */
export interface TranslationAnchorRecord {
  id: string;
  anchorKey: string;
  documentId: string;
  page: number;
  blockId: string;
  /** 页内顺序（0 起），用于逐段排列。 */
  segment: number;
  kind: ContentBlockKind;
  sectionIndex: number;
  sectionTitle: string;
  source: string;
  sourceHash: string;
  bbox: [number, number, number, number];
  lineBoxes: TranslationLineBox[];
  createdAt: string;
  updatedAt: string;
}

/**
 * 当前译文段（每个原文锚点最多一条当前译文；历史修订不可变）。
 *
 * `revision_id` 指向 `translation_revisions` 里这一版译文；旧修订只读保留，
 * 方便追溯“当时译成什么”，重译不会覆盖历史。
 */
export interface TranslationSegmentRecord {
  id: string;
  anchorId: string;
  documentId: string;
  page: number;
  segment: number;
  blockId: string;
  kind: ContentBlockKind;
  sectionTitle: string;
  source: string;
  sourceHash: string;
  text: string;
  engine: string;
  service: string;
  targetLanguage: string;
  revision: number;
  revisionId: string;
  status: 'pending' | 'translating' | 'done' | 'error' | 'stale';
  error: string;
  edited: boolean;
  origin: string;
  previousText: string;
  previousOrigin: string;
  state?: 'reused' | 'edited' | 'missing' | 'stale';
  /** 原文块在页面上的位置（归一化 0..1，左上原点）；没有版面时为 null。 */
  bbox: [number, number, number, number] | null;
  /** 原文逐行框；版式视图按行覆盖译文。没有行框时为空数组。 */
  lineBoxes: TranslationLineBox[];
  createdAt: string;
  updatedAt: string;
}

export interface TranslationPageRecord {
  documentId: string;
  page: number;
  sourceHash: string;
  engine: string;
  /** 这一页译文对应的目标语言；旧数据可能为空串。 */
  targetLanguage?: string;
  status: 'pending' | 'translating' | 'done' | 'error' | 'stale';
  error: string;
  done: number;
  total: number;
  updated: string;
}

export interface TranslationPagePayload {
  documentId: string;
  page: number;
  pageSize: { width: number; height: number } | null;
  targetLanguage: string;
  pageRecord: TranslationPageRecord | null;
  segments: TranslationSegmentRecord[];
  /** 本页原文锚点（未翻译时也有，界面可先展示原文并给出「翻译本页」）。 */
  anchors: TranslationAnchorRecord[];
}

export interface TranslationPageSummary {
  page: number;
  status: 'pending' | 'translating' | 'done' | 'error' | 'stale';
  done: number;
  total: number;
  error: string;
  updated: string;
}

export interface DocumentTranslationSummary {
  documentId: string;
  targetLanguage: string;
  pages: number;
  translatedPages: number;
  totalSegments: number;
  translatedSegments: number;
  status: 'none' | 'partial' | 'running' | 'done' | 'error';
  updated: string;
}

/**
 * 翻译任务状态。
 *
 * - `running`：正在调用模型；
 * - `done`：全部段落已翻译；
 * - `partial`：任务已结束但仍有失败段落（可「继续翻译」补缺失段）；
 * - `stopped`：用户主动停止；
 * - `failed`：连续批次失败或配置类（fatal）错误导致终止；
 * - `interrupted`：应用退出/崩溃时任务还在跑，启动时如实改判（不自动重放请求）。
 */
export type TranslationJobStatus =
  | 'idle'
  | 'running'
  | 'done'
  | 'stopped'
  | 'failed'
  | 'interrupted'
  | 'partial';

/**
 * 翻译任务快照（内存实时值 + `translation_jobs` 表中的持久值）。
 *
 * 任务落库后跨重启仍可读到上次的 done/failed 覆盖情况；`start()` 对
 * interrupted/stopped/failed/partial 采用非 force 续跑：只补缺失/为空的段。
 */
export interface TranslationJobRecord {
  documentId: string;
  targetLanguage: string;
  status: TranslationJobStatus;
  /** 本次任务覆盖的原文锚点总数。 */
  total: number;
  /** 已有非空译文的锚点数（含续跑前已完成的）。 */
  done: number;
  /** 失败锚点数（失败批次里的锚点；续跑时只补这些与未开始的）。 */
  failed: number;
  /** 因非 force 续跑而跳过、本次没有重译的锚点数。 */
  skipped: number;
  currentPage: number | null;
  error: string;
  startedAt: string;
  updatedAt: string;
}

/** 统一结构条目的来源：PDF 书签 / 版面标题规则 / 生成的目录（TOC 页解析）。 */
export type StructureIndexSource = 'outline' | 'heading' | 'toc';

/** 节点可信度：verified 可用于裁阅读范围；needs_review 只展示。 */
export type StructureEntryStatus = 'verified' | 'needs_review';

export interface StructureAnomaly {
  code:
    | 'missing_title'
    | 'span_outlier'
    | 'level_jump'
    | 'overlap'
    | 'gap'
    | 'running_head_mismatch';
  entryId?: string;
  page?: number;
  message: string;
}

export interface StructureIndexEntry {
  /** 稳定 id：`s:<章节下标>` 或 `toc:<序号>`。 */
  id: string;
  title: string;
  level: number;
  pageStart: number;
  /** 含末页。 */
  pageEnd: number;
  source: StructureIndexSource;
  /** 0–1：标题能在起始页找到、与目录条目对齐时更高。 */
  confidence: number;
  /** verified 才可用于裁阅读范围；只有展示用途时可为空（旧数据）。 */
  status?: StructureEntryStatus;
  /** 本页范围内 running head（页眉章节名）与该节标题匹配的页占比（0–1）。 */
  runningHeadCoverage?: number;
  /** 对应 `DocumentBlocks.sections` 下标；仅版面/书签条目有。 */
  sectionIndex?: number;
}

/** 用户对“当前节边界”的局部修正（阅读范围/结构视图立即生效，可撤销）。 */
export type StructurePinAction = 'end' | 'merge';

export interface StructurePinRecord {
  action: StructurePinAction;
  /** 被修正的节起始页（结构节点 pageStart）。 */
  sectionStart: number;
  /** action='end' 时的结束页（含）；merge 不用。 */
  endPage?: number;
  created: string;
}

export interface DocumentStructureIndex {
  documentId: string;
  entries: StructureIndexEntry[];
  /** 目录页码与 PDF 物理页的偏移（目录页码 + offset = 物理页）；无法对齐时为 null。 */
  offset: number | null;
  anomalies?: StructureAnomaly[];
  stats: {
    sections: number;
    toc: number;
    merged: number;
    verified?: number;
    needsReview?: number;
  };
}

// ---------------------------------------------------------------------------
// 参考文献识别（文末参考文献列表 + 页面底部脚注式引用）
//
// 识别结果用于阅读时"这条引用指的是哪篇文献"：条目的 `raw` 是原文条目文字，
// `authors/year/title/venue` 是尽力解析的结构化字段（可能为空），**不是**新的证据。
// ---------------------------------------------------------------------------

export interface ReferenceEntry {
  /** 文档内稳定 id：识别条目 `r{index}`；用户新增条目 `u{...}`。 */
  id: string;
  /** end=文末参考文献列表条目；footnote=页面底部的脚注式引用；manual=用户手动添加。 */
  kind: 'end' | 'footnote' | 'manual';
  /** 条目来源：识别得到 / 用户手动添加。 */
  source: 'recognized' | 'manual';
  /** 是否被用户编辑过（识别条目被覆盖时 true）。 */
  edited?: boolean;
  /** 规范化标签：数字条目为数字字符串（如 `3`），无编号时为空。 */
  label: string;
  /** 原文条目文字（未改动；用户编辑后是用户改后的文字）。 */
  raw: string;
  /** 解析到的作者（可能为空：识别不出就不猜）。 */
  authors: string;
  /** 解析到的年份（4 位；可能为空）。 */
  year: string;
  /** 解析到的标题（可能为空）。 */
  title: string;
  /** 解析到的期刊/出版社/会议等（可能为空）。 */
  venue: string;
  page: number;
  pageEnd: number;
  /** 条目所在内容块 id（`ContentBlock.id`）；手动条目为空。 */
  blockId: string;
  /** 条目所在块的归一化 bbox，用于跳转高亮；手动条目为整页。 */
  bbox: [number, number, number, number];
  /** 所属章节标题（文末列表通常是「参考文献」）。 */
  sectionTitle: string;
}

/** 用户编辑/新增参考文献条目的输入（缺省字段不改）。 */
export interface ReferenceEntryInput {
  label?: string;
  raw?: string;
  authors?: string;
  year?: string;
  title?: string;
  venue?: string;
  /** 手动条目的页码（默认 1）；手动条目没有版面位置，跳转按页。 */
  page?: number;
  /** 手动条目的类别，默认 end。 */
  kind?: 'end' | 'footnote' | 'manual';
}

export interface ReferenceCitation {
  page: number;
  /** 引用标记原文，如 `[1]`、`[1–3]`、`(Smith, 2020)`。 */
  text: string;
  /** 规范化标签（数字或 `surname year`）。 */
  label: string;
  /** 解析到的参考文献条目 id；解析不到时为空数组（不猜）。 */
  entryIds: string[];
  /** 引用所在内容块 id。 */
  blockId: string;
  /** 引用所在块 bbox，用于跳转高亮。 */
  bbox: [number, number, number, number];
}

export interface DocumentReferences {
  documentId: string;
  /** 识别缓存版本（文件 size/mtime + 页遮罩版本）；编辑只对同一版本生效。 */
  version: string;
  /** 文末 + 页下注 + 手动三类条目，按阅读顺序。 */
  entries: ReferenceEntry[];
  /** 页面内引用标记，按页码分组（JSON 对象键为页码字符串）。 */
  citations: Record<string, ReferenceCitation[]>;
  stats: {
    pages: number;
    endEntries: number;
    footnoteEntries: number;
    /** 用户手动添加的条目数。 */
    manualEntries: number;
    /** 被用户编辑过的识别条目数。 */
    editedEntries: number;
    citations: number;
    /** 能解析到条目的引用数。 */
    resolvedCitations: number;
    /** 解析不到条目的引用数（如实统计，不猜）。 */
    unresolvedCitations: number;
    /** 因识别版本变化而失效的用户编辑条数（失效编辑会被忽略并提示）。 */
    staleEdits: number;
  };
}

/**
 * 段落识别（内容块 / 章节识别与阅读区批注共用同一套版式规则）。
 *
 * 放在 shared 是为了让阅读器与 Core 对"同一段文字"的边界判断完全一致。
 */
export {
  paragraphAt,
  paragraphGroups,
  isHeadingLine,
  startsBlockLine,
  type ParagraphLine,
  type ParagraphResult,
  type ParagraphGroup
} from './paragraph.js';

/** 投稿台：一次投稿的生命周期状态。 */
export type SubmissionStatus =
  | 'submitted'
  | 'with_editor'
  | 'under_review'
  | 'revision'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'published';

/** 投稿台：可追加的阶段类型；同一种阶段允许多次（如两轮大修）。 */
export type SubmissionStageKind =
  | 'submitted'
  | 'with_editor'
  | 'under_review'
  | 'reviews_received'
  | 'minor_revision'
  | 'major_revision'
  | 'resubmitted'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'published'
  | 'other';

export type SubmissionReminderMode = 'interval' | 'date';

export interface JournalRecord {
  id: string;
  name: string;
  level: string;
  officialUrl: string;
  created: string;
  updated: string;
}

export interface SubmissionStageRecord {
  id: string;
  submissionId: string;
  kind: SubmissionStageKind;
  label: string;
  occurredOn: string;
  /**
   * 这个阶段的预计完成日期（YYYY-MM-DD，空串 = 没填）。
   *
   * 预计日期属于**阶段**而不是期刊/投稿：当前阶段的预计日期决定「按日期」提醒。
   */
  expectedOn: string;
  feedback: string;
  note: string;
  sortOrder: number;
  created: string;
  updated: string;
}

export interface SubmissionSeriesItem {
  id: string;
  journalName: string;
  status: SubmissionStatus;
  submittedOn: string;
}

/** 投稿台的稿件系列（manuscripts 行）；注意与写作台的 ManuscriptSummary / ManuscriptFile 不同。 */
export interface ManuscriptRecord {
  id: string;
  title: string;
  /** 关联的语义写作稿 id；'' = 未关联。 */
  writingId: string;
  submissionCount: number;
  created: string;
  updated: string;
}

export interface SubmissionRecord {
  id: string;
  manuscriptId: string;
  manuscriptTitle: string;
  /** 关联的语义写作稿 id（来自稿件系列）；'' = 未关联。 */
  writingId?: string;
  journalId: string;
  journalName: string;
  journalLevel: string;
  journalUrl: string;
  status: SubmissionStatus;
  submittedOn: string;
  /**
   * 当前阶段（最新一条阶段记录）的预计完成日期；由阶段派生，只作为列表/提醒的缓存。
   *
   * 兼容旧字段名：老客户端仍读这个字段，写侧请改阶段（`expectedOn` 或在阶段里填）。
   */
  expectedOn: string;
  tags: string[];
  notes: string;
  reminderMode: SubmissionReminderMode;
  reminderIntervalDays: number;
  reminderTime: string;
  reminderNextOn: string;
  reminderLastNotifiedOn: string;
  reminderSnoozedUntil: string;
  reminderEnabled: boolean;
  archived: boolean;
  created: string;
  updated: string;
  stages: SubmissionStageRecord[];
  series: SubmissionSeriesItem[];
}

export interface CreateSubmissionInput {
  manuscriptId?: string;
  manuscriptTitle?: string;
  /** 关联的语义写作稿 id；新系列会记录该关联，已有系列会更新关联。 */
  writingId?: string;
  journalName: string;
  journalLevel?: string;
  journalUrl?: string;
  status?: SubmissionStatus;
  submittedOn: string;
  /** 初始「已投稿」阶段的预计完成日期（兼容旧调用；预计日期属于阶段）。 */
  expectedOn?: string;
  tags?: string[];
  notes?: string;
  reminderMode?: SubmissionReminderMode;
  reminderIntervalDays?: number;
  reminderTime?: string;
  reminderNextOn?: string;
  reminderEnabled?: boolean;
}

export interface UpdateSubmissionInput {
  manuscriptId?: string;
  manuscriptTitle?: string;
  /** 关联的语义写作稿 id；'' = 解除关联。 */
  writingId?: string;
  journalName?: string;
  journalLevel?: string;
  journalUrl?: string;
  status?: SubmissionStatus;
  submittedOn?: string;
  /** 兼容旧调用：等同更新当前阶段的预计完成日期（预计日期属于阶段）。 */
  expectedOn?: string;
  tags?: string[];
  notes?: string;
  reminderMode?: SubmissionReminderMode;
  reminderIntervalDays?: number;
  reminderTime?: string;
  reminderNextOn?: string;
  reminderEnabled?: boolean;
  archived?: boolean;
}

export interface CreateSubmissionStageInput {
  kind: SubmissionStageKind;
  label?: string;
  occurredOn: string;
  /** 这个阶段的预计完成日期（YYYY-MM-DD，可空）。 */
  expectedOn?: string;
  feedback?: string;
  note?: string;
  sortOrder?: number;
}

export interface UpdateSubmissionStageInput {
  kind?: SubmissionStageKind;
  label?: string;
  occurredOn?: string;
  expectedOn?: string;
  feedback?: string;
  note?: string;
  sortOrder?: number;
}

export interface SubmissionStats {
  total: number;
  active: number;
  accepted: number;
  rejected: number;
  withdrawn: number;
  published: number;
  decided: number;
  acceptanceRate: number | null;
  avgFirstDecisionDays: number | null;
  avgAcceptDays: number | null;
  dueReminders: number;
  byStatus: Array<{ status: SubmissionStatus; count: number }>;
  byLevel: Array<{ level: string; count: number; accepted: number }>;
  byJournal: Array<{
    journalId: string;
    journalName: string;
    count: number;
    accepted: number;
    avgDecisionDays: number | null;
    lastSubmittedOn: string;
  }>;
  monthly: Array<{ month: string; submitted: number; decided: number }>;
  byStage: Array<{ kind: SubmissionStageKind; label: string; count: number; avgDays: number | null }>;
}

export interface SubmissionListResult {
  submissions: SubmissionRecord[];
  total: number;
}

// ---------------------------------------------------------------------------
// 工作台（schema 41）：每日学习统计与待办。
// ---------------------------------------------------------------------------

/** 某一本地日里各类「用户产出」的条数；AI 代写内容不计入（由 Core 按 origin/角色过滤）。 */
export interface DailyStudyCounts {
  annotation: number;
  note: number;
  bookmark: number;
  /** 阅读问答里用户提出的问题数（messages.role='user'）。 */
  chat: number;
}

/** 工作台热力图的一格：本地日 + 当日阅读时长与产出计数。 */
export interface DailyStudyBucket {
  /** 本地日期 YYYY-MM-DD。 */
  day: string;
  /** 当日阅读时长（秒）；只在阅读界面可见时累加。 */
  seconds: number;
  counts: DailyStudyCounts;
}

export interface DashboardToday {
  day: string;
  seconds: number;
  counts: DailyStudyCounts;
}

export interface DashboardRange {
  from: string;
  to: string;
}

/** 工作台数字卡与分项数据的累计口径；全部在 Core 聚合。 */
export interface DashboardTotals {
  /** 未删除文献数。 */
  documents: number;
  annotations: number;
  notes: number;
  bookmarks: number;
  /** 各文献当前阅读页相加（Σ currentPage），不是「今天读了几页」。 */
  pagesRead: number;
  /** 0 < currentPage < pages 的文献数。 */
  reading: number;
  /** currentPage ≥ pages 且 pages > 0 的文献数。 */
  finished: number;
}

export interface DashboardWeek {
  /** 本周一 00:00 至今的阅读秒数。 */
  currentSeconds: number;
  /** 上一个完整自然周的阅读秒数。 */
  previousSeconds: number;
}

export interface DashboardStreak {
  /** 截至今天（今天没学不算断）的连续学习天数；学习日 = 当日阅读 ≥ 60 秒。 */
  current: number;
  longest: number;
  /** 最近一个有阅读记录的本地日；从没读过为空串。 */
  lastActiveDay: string;
}

export interface DashboardOverview {
  generatedAt: string;
  range: DashboardRange;
  /** 区间内有数据的日期（稀疏；UI 自行补齐空格子）。 */
  daily: DailyStudyBucket[];
  today: DashboardToday;
  totals: DashboardTotals;
  week: DashboardWeek;
  streak: DashboardStreak;
}

/** 阅读心跳上报：seconds 为上次上报以来的增量，Core 侧按本地日累加。 */
export interface RecordReadingInput {
  documentId: string;
  seconds: number;
}

export interface RecordReadingResult {
  day: string;
  /** 该文献当天的累计秒数（聚合后）。 */
  seconds: number;
}

/**
 * 学习活动来源：只有打开了「具体内容」才计时（稿件正文、结构拆解条目/写作模型、
 * 独立笔记、顶级研究助手会话）；列表页/总览/空会话不计，阅读伙伴与写作助手不单独计
 * （分别由阅读时长和写作稿件时长覆盖，避免同一时间算两次）。
 */
export type LearningActivityKind =
  | 'writing'
  | 'structure-report'
  | 'structure-model'
  | 'note'
  | 'assistant-session';

/** 学习活动心跳上报：seconds 为上次上报以来的增量。 */
export interface RecordLearningActivityInput {
  kind: LearningActivityKind;
  targetId: string;
  seconds: number;
}

export interface RecordLearningActivityResult {
  day: string;
  /** 该（日, 类型, 目标）的累计秒数。 */
  seconds: number;
}

/** 待办筛选：open 只返回未完成；all 返回全部（含已完成）。 */
export type TodoFilter = 'open' | 'all';

export interface TodoRecord {
  id: string;
  title: string;
  done: boolean;
  /** 完成时间；未完成为空串。 */
  doneAt: string;
  /** 截止日 YYYY-MM-DD；空串 = 没有截止日。 */
  dueOn: string;
  /** 关联文献 id；空串 = 不关联。文献删除后保留原 id，由 UI 标注已删除。 */
  documentId: string;
  sortOrder: number;
  created: string;
  updated: string;
}

export interface CreateTodoInput {
  title: string;
  dueOn?: string;
  documentId?: string;
}

/**
 * 写作稿（M1，表 writings）：Markdown 正文 + 引用标记（`[[cite:<documentId>]]`）+ 引用样式。
 * 引用只存文献 id，不复制题录；文献改动后预览与导出会按最新题录重新渲染。
 */
export interface WritingRecord {
  id: string;
  title: string;
  /** 用户导入/自定义并选中的引用样式 id；未选择时为空字符串。 */
  styleId: string;
  body: string;
  created: string;
  updated: string;
}

export interface CreateWritingInput {
  title?: string;
  styleId?: string;
  body?: string;
}

export interface UpdateWritingInput {
  title?: string;
  styleId?: string;
  body?: string;
}

/** 引文簇里的一条文献：旧客户端只传 documentId 字符串，新客户端可带本次引用定位（如页码）。 */
export type CitationClusterRenderItem =
  | string
  | {
      id: string;
      /** CSL locator：label 如 page，value 为本次引用页码（如 45-46）。 */
      locator?: { label: string; value: string };
      /** 可选：按书中析出文献（序言/章节等）引用时的覆盖题录。 */
      part?: CitationPart;
    };

/** 引用渲染请求：按给定顺序渲染多篇文献（Word 加载项等本机客户端使用）。 */
/** Word 加载项一次插入/刷新的一组引文簇（每个簇 = 文档里一个引文位置的若干文献）。 */
export interface CitationClusterRenderRequest {
  styleId: string;
  /**
   * 每项是一簇的文献（按正文里的顺序）。元素可以是旧的 documentId 字符串，
   * 也可以是 `{ id, locator? }`（Word 加载项传入逐条「本次引用页码」时使用）。
   */
  clusters: CitationClusterRenderItem[][];
  locale?: string;
  useJournalAbbreviations?: boolean;
}

/** 渲染后的一个引文簇。 */
export interface RenderedCitationCluster {
  ids: string[];
  citationHtml: string;
  citationText: string;
}

export interface CitationClusterRenderResult {
  styleId: string;
  clusters: RenderedCitationCluster[];
  bibliography: WritingRenderBibliographyEntry[];
  missingDocumentIds: string[];
  bibliographyTitle?: string;
}
export interface CitationRenderRequest {
  styleId: string;
  documentIds: string[];
  /**
   * 语言覆盖（如 `zh-CN` / `en-US`）；不传 = 用样式自带的 default-locale。
   * 只在样式 `locales` 列出的语言里选，术语（et al./等、编者/ed.）随语言变化。
   */
  locale?: string;
  /**
   * 是否用「设置 → 期刊缩写」里的映射替换期刊名。
   * 缺省 false：缩写在 Word 插入引用时由用户逐次选择，不再默认开启。
   */
  useJournalAbbreviations?: boolean;
}

/** 引用样式选项（不含 CSL XML，客户端只用来展示/选择）。 */
export interface CitationStyleOption {
  id: string;
  title: string;
  /** `note` = 注释体（引文进脚注/尾注）；另两种是正文内联。 */
  citationFormat: 'numeric' | 'author-date' | 'note';
  /** CSL `class="note"`：加载项据此把引文插进脚注而不是正文上标。 */
  noteStyle: boolean;
  defaultLocale: string;
  /** 可以切换的语言（CSL locale 术语集）；只有 1 个时不显示语言选择器。 */
  locales: string[];
}

/**
 * Word 加载项 → 勘读窗口的交互请求（M3）。
 *
 * 桥接文件只负责「加载项能找到 Core」；选文献/选样式这类重 UI 放在勘读 Electron 窗口里：
 * 加载项 POST 创建请求 → 窗口轮询到 pending 请求后弹出选择器 → 窗口把结果写回
 * → 加载项轮询取结果并写文档。请求只存在 Core 进程内存里；**pending 请求不按时间
 * 过期**（窗口可以开很久），同类新请求进来时旧请求才会被标成 expired。
 */
export type WordAddinRequestKind =
  | 'citation'
  | 'document-settings'
  | 'author-note'
  | 'document-audit'
  | 'typeset-settings'
  | 'typeset-library'
  | 'citation-styles'
  | 'journal-abbreviations';
export type WordAddinRequestStatus = 'pending' | 'accepted' | 'cancelled' | 'expired';
/** 注释体引文放在脚注还是尾注。 */
export type WordAddinNoteTarget = 'footnote' | 'endnote';
/** 正文引文的字体格式：跟随样式 / 上标 / 普通。 */
export type WordAddinCitationFormat = 'follow' | 'superscript' | 'normal';
/**
 * 作者注/首页地脚的插入方式。
 * - `unnumbered`：首页地脚，正文不放可见序号（脚注区仍按页脚显示）；
 * - `asterisk` / `dagger`：星号 / 剑号自定义标记，不占正文脚注编号；
 * - `custom`：用户自己填标记（如 `**`、`†`、`通信作者`）。
 * 作者注始终用 Word 的自定义标记脚注实现，与正文数字脚注的编号互不影响。
 */
export type WordAddinAuthorNoteMode = 'unnumbered' | 'asterisk' | 'dagger' | 'custom';

/**
 * 排版设置面板（`typeset-settings`）的参数。Word 侧统一用整数传输，避免 VBA 解析小数：
 * - 页边距用 twips（1cm = 567 twips）
 * - 字号用 half-points（12pt = 24）
 * - 行距规则用 Word 的 wdLineSpacing 值（0 单倍 / 1 1.5 倍 / 2 两倍）
 * - 首行缩进用「字符数」（Word 的 CharacterUnitFirstLineIndent）
 */
export interface WordAddinTypesetSettings {
  topMarginTw: number;
  bottomMarginTw: number;
  leftMarginTw: number;
  rightMarginTw: number;
  /** 正文（Normal 样式）字号，half-points。 */
  bodySizeHalfPts: number;
  /** 0 单倍 / 1 1.5 倍 / 2 两倍。 */
  bodyLineRule: number;
  /** 正文首行缩进字符数（0-4）。 */
  bodyIndentChars: number;
  heading1HalfPts: number;
  heading2HalfPts: number;
  heading3HalfPts: number;
  /** 参考文献表字号，half-points。 */
  bibliographyHalfPts: number;
}

/** 模板库应用的字段勾选（扁平结构，便于 VBA 直接读取；与 TypesetTemplateApplyOptions 对应）。 */
export interface WordAddinTypesetApplyFlags {
  pageSetup: boolean;
  body: boolean;
  heading1: boolean;
  heading2: boolean;
  heading3: boolean;
  heading4: boolean;
  heading5: boolean;
  caption: boolean;
  bibliography: boolean;
  headersOdd: boolean;
  headersEven: boolean;
  headersFirst: boolean;
  footersOdd: boolean;
  footersEven: boolean;
  footersFirst: boolean;
  pageNumbers: boolean;
  bibliographyFormat: boolean;
  cover: boolean;
}

/** 模板详情（manifest + 派生信息 + 原件在本机数据目录的绝对路径，供 Word 加载项直接打开）。 */
export interface TypesetTemplateDetail extends TypesetTemplateManifest {
  filePath?: string;
  /**
   * 模板实际能提供的能力：界面据此把模板里没有的字段置灰（勾了也不会生效）。
   * 旧 manifest 没有这个字段时，Core 按 sections/styles/cover 现场推导。
   */
  capabilities: TypesetTemplateCapabilities;
  /** 保真合并时正文插入位置（模板里的 `{{正文}}` 占位符）。 */
  bodyPlaceholder: { found: boolean; sectionIndex: number | null };
  /** 模板里能识别到的章节标题样式名（用于界面展示/判断）。 */
  headingStyles: string[];
}

/** 模板能力（由解析结果推导；字段勾选据此置灰）。 */
export interface TypesetTemplateCapabilities {
  pageSetup: boolean;
  body: boolean;
  /** 模板里实际存在的标题级别（1 起）。 */
  headingLevels: number[];
  caption: boolean;
  bibliography: boolean;
  headersOdd: boolean;
  headersEven: boolean;
  headersFirst: boolean;
  footersOdd: boolean;
  footersEven: boolean;
  footersFirst: boolean;
  pageNumbers: boolean;
  cover: boolean;
  bibliographyFormat: boolean;
}

/** 模板库请求完成后的结果（accepted 时由 Core 写入，VBA 读取后应用）。 */
export interface WordAddinTypesetLibraryResult {
  templateId: string;
  mode: 'copy-sections' | 'merge';
  apply: WordAddinTypesetApplyFlags;
  /** 模板原件绝对路径（Core 解析，VBA 用它打开模板副本）。 */
  filePath: string;
  /**
   * 封面处理：
   * - none：不动封面（复制节模式保留当前文档封面；保真合并时模板封面本来就在）；
   * - keep：保留模板整页封面（保真合并默认；复制节模式下＝用模板第 1 节替换文档第 1 节）；
   * - fill：整页保留 + 替换封面里识别到的文字。
   */
  coverMode?: 'none' | 'keep' | 'fill';
  /** 封面要替换的文字（`查找=替换`；VBA 用 Find/Replace 只在封面范围内替换）。 */
  coverReplacements?: string[];
  /** 文档第 i+1 节套用模板第 sectionMap[i] 节（0 = 不套用）。缺省按顺序。 */
  sectionMap?: number[];
  /** 保真合并时的封面占位符替换：key=value（兼容旧字段）。 */
  coverAssignments?: string[];
}

/**
 * 样式来源与署名（「复制为自定义」时保留）。
 *
 * CSL 生态里的样式大多来自 Zotero 样式库（CC BY-SA 3.0）或期刊官方样式，
 * 复制/派生必须保留原作者、原样式名与许可信息；应用只在本机保存这些字段，
 * 不会把派生样式声称为原创。
 */
export interface CitationStyleAttribution {
  /** 原样式标题（复制来源）。 */
  originalTitle: string;
  /** 原 CSL `<info>` 里声明的作者/译者名字。 */
  authors?: string[];
  /** 原 CSL `<info><rights license="…">`。 */
  license?: { kind: string; holder?: string; url?: string };
  /** 原样式链接（`<link rel="self">` / `<link rel="documentation">`）。 */
  sourceUrl?: string;
  /** 本地派生样式是否已修改过（用于界面提示「已修改」）。 */
  modified?: boolean;
}

/** 引用样式库（第三方导入只读 + 复制为自定义；自定义可编辑；不内置样式）。 */
export interface CitationStyleInfo {
  id: string;
  title: string;
  citationFormat: 'numeric' | 'author-date' | 'note';
  noteStyle: boolean;
  defaultLocale: string;
  source: string;
  authors?: string[];
  readonly: boolean;
  editable: boolean;
  edition: 'builtin' | 'imported' | 'custom';
  license?: { kind: string; holder?: string; url?: string };
  /** 复制/派生来源与署名（自定义样式才有；保证派生样式不丢失原作者与许可）。 */
  attribution?: CitationStyleAttribution;
}

/** 引用样式详情（含 CSL 源，只对可读样式返回）。 */
export interface CitationStyleDetail extends CitationStyleInfo {
  csl: string;
  /** 可视化表单字段（由表单生成/保存的自定义样式才有）。 */
  formOptions?: CitationStyleFormOptions;
}

/** 中英术语对照（同样式可以分别给中文/英文文献用不同写法）。 */
export interface CitationStyleTerms {
  /** 「等」/「et al.」。 */
  etAlZh: string;
  etAlEn: string;
  /** 「和」/「and」。 */
  andZh: string;
  andEn: string;
  /** 「主编」/「ed.」。 */
  editorZh: string;
  editorEn: string;
  /** 「版」/「ed.」。 */
  editionZh: string;
  editionEn: string;
  /** 「日期不详」/「n.d.」。 */
  noDateZh: string;
  noDateEn: string;
}

/**
 * 「自动术语语言」的 CSL 标记：生成样式时写进 `<info><link>`，Core 渲染后按每条
 * 文献的中英文把占位术语换成中文/英文写法。
 *
 * 为什么不用 CSL locale 本身：CSL 1.0 的 `<locale>` 按样式默认语言选术语，一份样式
 * 只能有一种语言；citeproc 的 CSL-M 多语言布局在当前引擎里不可用。所以这里用
 * 「占位术语 + 渲染后替换」，中英文混排的文献也能各自用对连接词。
 */
export const CITATION_AUTO_TERM_MARKER = 'https://studianda.local/term-language/auto' as const;

/**
 * 自动术语语言时写进 CSL 的占位术语（Core 按文献语言替换成真实术语）。
 *
 * 占位符必须以非字母字符开头/结尾：citeproc 在「文字连接词」两侧会按词边界补空格，
 * 纯字母占位符会被渲染成「张三 占位符 李四」，替换后多出空格。
 */
export const CITATION_AUTO_TERM_SENTINELS = {
  and: '@@SD-AND@@',
  etAl: '@@SD-ETAL@@',
  editor: '@@SD-EDITOR@@',
  edition: '@@SD-EDITION@@',
  noDate: '@@SD-NODATE@@'
} as const;


/**
 * 引用样式可视化字段（生成 CSL 的翻译层；保存后随自定义样式持久化，便于再次编辑）。
 *
 * 字段按「引文 / 作者 / 标题与出处 / 参考文献表 / 术语」分组，界面按组展示；
 * 所有字段都能在界面里看到示例，不再需要理解 CSL。
 */
export interface CitationStyleFormOptions {
  citationFormat: 'author-date' | 'numeric' | 'note';
  /** 正文引文序号样式（只决定前缀/后缀；none=不显示序号）；是否上标由 numberSuperscript 单独控制。 */
  numberStyle: 'brackets' | 'parens' | 'plain' | 'circled' | 'none';
  /** 正文序号是否显示为上标（每个序号样式都可以单独开关）。 */
  numberSuperscript: boolean;
  /** 多篇引文之间的分隔符（如 `,` `;` `、`）。 */
  numberDelimiter: string;
  /** 连续序号是否合并为 `1-3`（不合并则 `1,2,3`）。 */
  collapseRanges: boolean;
  /** 页码定位符前缀（如 `: `）。 */
  locatorPrefix: string;
  /** CSL name form：long=全名，short=姓氏。 */
  authorForm: 'long' | 'short';
  /** 姓名顺序：family-given（姓前）/ given-family（名前）。 */
  nameOrder: 'family-given' | 'given-family';
  /** et al. 阈值：作者数达到该值后缩写（0 = 不缩写）。 */
  etAlMin: number;
  /** 缩写时保留前几位作者。 */
  etAlUseFirst: number;
  /** 多位作者连接方式：文字（和/and）/ 符号（&）/ 无连接词（只用分隔符）。 */
  and: 'text' | 'symbol' | 'none';
  /** 作者分隔符（如 `，` `,`）。 */
  delimiter: string;
  titleCase: 'none' | 'title' | 'sentence';
  titleItalic: boolean;
  containerItalic: boolean;
  showVolumeIssuePages: boolean;
  showDoi: boolean;
  showPublisher: boolean;
  hangingIndent: boolean;
  sort: 'author' | 'citation';
  /**
   * 参考文献表序号样式：与正文引文序号分开设置（none=条目不编号）。
   * 旧版只有 numberBibliography 布尔值，读取时自动迁移成本字段。
   */
  bibliographyNumberStyle: 'none' | 'brackets' | 'parens' | 'plain';
  /** 参考文献序号后是否空一格（如 `[1] 作者…`，关闭时紧接作者）。 */
  bibliographyNumberSpace: boolean;
  /** 参考文献条目之间的空行数（CSL entry-spacing）。 */
  entrySpacing: number;
  /**
   * 默认术语语言：中文 / 英文 / 自动。
   *
   * 自动 = 按每条文献本身的中英文分别用中文/英文术语（`和`/`and`、`等`/`et al.`），
   * 适合中英文文献混排的文档；语言由 Core 按题录文字判断，判断不了时按中文。
   */
  locale: 'zh-CN' | 'en-US' | 'auto';
  terms: CitationStyleTerms;
}
/** 自定义/导入引用的样式记录（存于数据目录 citation-styles.json）。 */
export interface StoredCitationStyle {
  id: string;
  name: string;
  csl: string;
  edition: 'imported' | 'custom';
  source: string;
  license: { kind: string; holder?: string; url?: string };
  /** 复制/派生来源与署名（从内置或导入样式复制时写入）。 */
  attribution?: CitationStyleAttribution;
  /** 可视化表单字段（由表单生成/保存的自定义样式才有）。 */
  formOptions?: CitationStyleFormOptions;
  createdAt: string;
  updatedAt: string;
}

/** 引用样式预览（3 条示例文献的正文引文与参考文献；html 带 <sup>/<i> 等格式）。 */
export interface CitationStylePreview {
  citations: string[];
  bibliography: string[];
  /** 带格式的正文引文（供预览直接渲染上标/斜体/带圈）。 */
  citationsHtml: string[];
  /** 带格式的参考文献条目。 */
  bibliographyHtml: string[];
  citationFormat: 'numeric' | 'author-date' | 'note';
}
/** 排版预设（存在 Core 数据目录的 typeset-presets.json）。 */
export interface TypesetPreset {
  id: string;
  name: string;
  settings: WordAddinTypesetSettings;
  updatedAt: string;
}

/** 从「格式说明」文档解析出的排版参数（只返回识别到的字段）与命中提示。 */
export interface TypesetInspectResult {
  settings: Partial<WordAddinTypesetSettings>;
  hints: string[];
  /** 读取到的说明文字（截断，供窗口回显「识别到了什么」）。 */
  text?: string;
}

/**
 * 格式模板库（Word 加载项「排版库」）的 manifest v1。
 * 源文件副本是唯一可信来源；manifest 是解析结果 + 用户可编辑项。现行规格见
 * internal-docs/word-addin/typeset-template-schema.md。
 */
export interface TypesetTemplateApplyOptions {
  pageSetup: boolean;
  styles: {
    body: boolean;
    /** 勾选要应用的标题级别（1 起）。 */
    headingLevels: number[];
    caption: boolean;
    bibliography: boolean;
  };
  headers: { odd: boolean; even: boolean; first: boolean };
  footers: { odd: boolean; even: boolean; first: boolean };
  pageNumbers: boolean;
  cover: boolean;
  bibliographyFormat: boolean;
}

export interface TypesetTemplatePageSetup {
  /** 纸张宽高，twips。 */
  widthTw: number;
  heightTw: number;
  topMarginTw: number;
  bottomMarginTw: number;
  leftMarginTw: number;
  rightMarginTw: number;
  gutterTw: number;
}

export interface TypesetTemplateSection {
  index: number;
  pageSetup?: TypesetTemplatePageSetup;
  header: { odd?: string; even?: string; first?: string };
  footer: { odd?: string; even?: string; first?: string };
  pageNumber?: { style: string; start?: number; linkedToPrevious: boolean };
}

export interface TypesetTemplateStyleSummary {
  name: string;
  type: string;
  eastAsiaFont?: string;
  latinFont?: string;
  sizePt?: number;
}

export interface TypesetTemplateCoverField {
  key: string;
  label: string;
  value: string;
  /** placeholder=模板里写了 `{{学校名称}}`；label=纯文本标签（如「学号：」后面的文字）。 */
  source?: 'placeholder' | 'label';
  /** 纯文本标签字段的当前文字（用于回显，留空则不改）。 */
  current?: string;
}

export interface TypesetTemplateLicense {
  kind: 'unknown' | 'user-provided' | 'cc-by-sa' | 'other';
  holder?: string;
  url?: string;
}

export interface TypesetTemplateManifest {
  schemaVersion: 1;
  id: string;
  name: string;
  editable: boolean;
  source: {
    fileName: string;
    sha256: string;
    size: number;
    importedAt: string;
  };
  license: TypesetTemplateLicense;
  notes: string;
  apply: TypesetTemplateApplyOptions;
  sections: TypesetTemplateSection[];
  cover: {
    sections: number[];
    placeholders: string[];
    fields: TypesetTemplateCoverField[];
    /** 是否识别到封面（有占位符、或首页出现学校/姓名/学号等封面文字）。 */
    detected?: boolean;
    /** 纯文本标签识别的封面字段（不是 `{{}}` 占位符也能识别）。 */
    textFields?: TypesetTemplateCoverField[];
    /** 封面文本片段（界面回显「识别到的是哪一页」）。 */
    previewText?: string;
  };
  /** 解析得到的能力（旧 manifest 可能没有，Core 读详情时现场推导）。 */
  capabilities?: TypesetTemplateCapabilities;
  /** 保真合并时正文插入位置。 */
  bodyPlaceholder?: { found: boolean; sectionIndex: number | null };
  styles: TypesetTemplateStyleSummary[];
  warnings: string[];
}

/** 模板库列表项（不返回完整 sections/styles）。 */
export interface TypesetTemplateSummary {
  id: string;
  name: string;
  editable: boolean;
  sourceFileName: string;
  importedAt: string;
  sectionCount: number;
  coverFieldCount: number;
  hasPageNumbers: boolean;
}


/* ------------------------- 排版规格（TypesetProfile v1） ------------------------- */

/**
 * 排版规格：把「模板 / 范文 / 学校说明」里的排版要求抽成一份可读、可校验的 JSON，
 * 与「格式模板库」互补——模板是复制别人的文件，规格是按参数直接写格式。
 *
 * 单位与 Word 加载项一致：页面/边距/行距用 twips（1cm = 567），字号用 half-points（12pt = 24），
 * 首行缩进用字符数；只描述「样式 + 页面设置 + 页眉页脚 + 封面字段」，不包含正文内容。
 */
export interface TypesetProfileFontFormat {
  /** 中文字体（Word 的 eastAsia），如「思源宋体」。 */
  eastAsia?: string;
  /** 西文字体（Word 的 ascii/hAnsi），如「Liberation Serif」。 */
  latin?: string;
  /** 字号，half-points（12pt = 24）。 */
  sizeHalfPt?: number;
  bold?: boolean;
  italic?: boolean;
}

export type TypesetProfileAlign = 'left' | 'center' | 'right' | 'justify';

export interface TypesetProfileParagraphFormat {
  font?: TypesetProfileFontFormat;
  /** 行距规则：0 单倍 / 1 1.5 倍 / 2 两倍（与 WordAddinTypesetSettings.bodyLineRule 同义）。 */
  lineRule?: 0 | 1 | 2;
  /** 固定/最小行距（twips）：Word 里 w:spacing w:lineRule="exact|atLeast" 时给这里。 */
  lineTw?: number;
  /** 段前距（磅）。 */
  spaceBeforePt?: number;
  /** 段后距（磅）。 */
  spaceAfterPt?: number;
  /** 首行缩进字符数（0-10）。 */
  indentChars?: number;
  align?: TypesetProfileAlign;
  /** 大纲级别（1 起；标题 1 = 1）。 */
  outlineLevel?: number;
}

export interface TypesetProfileHeading extends TypesetProfileParagraphFormat {
  /** 标题级别（1 起）。 */
  level: number;
  /** 规格来源里的样式名（如「标题 1」「一级标题」），便于追溯。 */
  styleName?: string;
}

export interface TypesetProfilePageSetup {
  widthTw?: number;
  heightTw?: number;
  topMarginTw?: number;
  bottomMarginTw?: number;
  leftMarginTw?: number;
  rightMarginTw?: number;
  gutterTw?: number;
  /** 页眉距边界（twips）。 */
  headerTw?: number;
  /** 页脚距边界（twips）。 */
  footerTw?: number;
}

/** 规格字段的证据：哪个文件的哪里给出了这个值（agent 生成时可只写 source）。 */
export interface TypesetProfileEvidence {
  /** 规格字段路径，如 `styles.body`、`styles.headings.1`、`page`、`cover`。 */
  key: string;
  /** 来源（文件名 + 位置，如 `学校规范.docx 首页`、`styles.xml 样式「正文」`）。 */
  source: string;
  /** 依据原文/识别到的片段（可选）。 */
  quote?: string;
  /** 置信度 0-1（规则解析给分；agent 生成时可省略）。 */
  confidence?: number;
}

/** 规格来源文件。 */
export interface TypesetProfileSource {
  fileName: string;
  kind: 'template' | 'sample' | 'instructions';
  sha256?: string;
  size?: number;
  addedAt: string;
}

export interface TypesetProfile {
  schemaVersion: 1;
  page: TypesetProfilePageSetup;
  styles: {
    body?: TypesetProfileParagraphFormat;
    /** 按级别升序。 */
    headings: TypesetProfileHeading[];
    caption?: TypesetProfileParagraphFormat;
    bibliography?: TypesetProfileParagraphFormat;
  };
  /** 分节信息（页眉页脚/页码），复用模板 manifest 的结构。 */
  sections: TypesetTemplateSection[];
  cover: { detected: boolean; fields: TypesetTemplateCoverField[] };
  /** 是否检测到自动编号/多级列表（P0 只标记，不解析具体编号格式）。 */
  numbering?: { detected: boolean; headingNumbered?: boolean };
  warnings: string[];
  evidence: TypesetProfileEvidence[];
  sources: TypesetProfileSource[];
}

/** 保存后的规格（存在 Core 数据目录的 typeset-profiles.json）。 */
export interface TypesetProfileRecord {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  profile: TypesetProfile;
}

/** 规格列表项（不返回完整 styles/sections，省流）。 */
export interface TypesetProfileSummary {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  headingLevels: number[];
  sourceFileNames: string[];
  warningCount: number;
  hasPageSetup: boolean;
  hasHeaders: boolean;
  hasPageNumbers: boolean;
  bodySizeHalfPt?: number;
}

/**
 * 从文件抽规格的结果：`profile` 是完整规格；`settings` 是能直接交给「排版设置」面板/预设的
 * 标量参数（现有 Word 端已能应用的子集）。
 */
export interface TypesetProfileExtraction {
  profile: TypesetProfile;
  settings: Partial<WordAddinTypesetSettings>;
}

/** 规格详情：保存记录 + 摊平后的排版设置参数。 */
export type TypesetProfileDetail = TypesetProfileRecord & {
  settings: Partial<WordAddinTypesetSettings>;
};

/** 保存规格的返回。 */
export interface TypesetProfileSaveResult {
  saved: TypesetProfileRecord;
  settings: Partial<WordAddinTypesetSettings>;
}

/** 「按规格排版」：规格物化成模板库条目后的返回（Word 端用现有排版库通道套用）。 */
export interface TypesetProfileMaterializeResult {
  /** 模板库里的条目 id（可直接走 typeset-library 请求应用）。 */
  templateId: string;
  /** 生成模板的名称（固定为「规格：<规格名>」）。 */
  templateName: string;
  /** 本次套用不支持/未解析的部分（编号格式、封面、奇偶页页眉等）。 */
  warnings: string[];
}

/* ------------------------------ 对话附件（内置 agent） ------------------------------ */

/** 对话附件类型：排版模板/范文 → 模板库+规格库；.csl → 引用样式库；文本/PDF → 存盘给 agent 读；图片 → 多模态。 */
export type ChatAttachmentKind = 'template' | 'citation-style' | 'text' | 'pdf' | 'image';

/** 随 prompt 一起发送的图片（base64，不带 data: 前缀）。 */
export interface ChatImageInput {
  data: string;
  mimeType: string;
}

/** 附件索引条目（按会话归属；会话删除时一并清理）。 */
export interface ChatAttachmentEntry {
  id: string;
  fileName: string;
  kind: ChatAttachmentKind;
  size: number;
  storedAt: string;
  sessionId?: string;
  summary: string;
  /**
   * 图片附件：只读检测到的容器元数据 AI 来源快照；null = 已检测且未发现标识；
   * 旧版本索引缺该字段（undefined）时，读取端会补做一次只读检测。
   */
  aiSource?: NoteAssetAiSource | null;
}

/** 内置助手后台长任务（jobs）：main 的 worker 认领执行，进度写回 Core。 */
export interface AgentTaskInfo {
  id: string;
  sessionId: string;
  surface: string;
  kind: 'task' | 'goal';
  status: 'queued' | 'running' | 'cancelling' | 'cancelled' | 'interrupted' | 'done' | 'failed';
  prompt: string;
  rounds: number;
  maxRounds: number;
  progress: Record<string, unknown>;
  log: string[];
  error: string;
  created: string;
  updated: string;
  startedAt: string | null;
  finishedAt: string | null;
}

/**
 * 对话附件处理结果。内置 agent 会拿到 summary 与附件路径，后续用 `files` 工具读全文，
 * 或用 `word_addin` / `typeset` 工具按 id 操作。
 */
export interface ChatAttachmentIngestResult {
  attachmentId: string;
  fileName: string;
  kind: ChatAttachmentKind;
  /** 附件在本机的绝对路径（agent 可用工具按路径读）。 */
  path: string;
  /** 可读文本在附件目录内的相对路径（文本附件=文件名；PDF=抽取出的 extracted.txt）。 */
  textPath?: string;
  size: number;
  /** 排版模板/范文：导入后的模板库 id。 */
  templateId?: string;
  /** 排版模板/范文：抽取并保存的排版规格 id。 */
  profileId?: string;
  /** .csl：导入后的引用样式 id（只读，可复制为自定义）。 */
  styleId?: string;
  /** 图片附件：MIME 类型（.png/.jpg/.jpeg/.webp）。 */
  mimeType?: string;
  /** 图片附件：容器元数据检测到 AI 生成/合成标识时返回；只读快照，不改写原图。 */
  aiSource?: NoteAssetAiSource;
  /** 给模型看的一行结果（含 id/路径/要点）。 */
  summary: string;
  warnings: string[];
}

/** 规格来源类型：学校模板 / 已排版范文 / 格式说明文字。 */
export type TypesetProfileSourceKind = 'template' | 'sample' | 'instructions';

/** 抽规格的输入：单个 path，或 sources 多来源（模板/范文优先，说明文档补空缺）。 */
export interface TypesetProfileExtractInput {
  path?: string;
  kind?: TypesetProfileSourceKind;
  sources?: Array<{ path: string; kind?: TypesetProfileSourceKind }>;
}

export interface TypesetProfileImportInput extends TypesetProfileExtractInput {
  name?: string;
}

/* ------------------------------ 按规格排版差异对比 ------------------------------ */

/** 差异对比的一行：当前文档值 → 规格值。 */
export interface TypesetDiffRow {
  label: string;
  current: string;
  target: string;
  changed: boolean;
}

const DIFF_EMPTY = '—';

function diffCm(twips: number | undefined): string {
  if (typeof twips !== 'number' || !Number.isFinite(twips)) return DIFF_EMPTY;
  return `${(twips / 567).toFixed(2)}cm`;
}

function diffPt(halfPt: number | undefined): string {
  if (typeof halfPt !== 'number' || !Number.isFinite(halfPt)) return DIFF_EMPTY;
  return `${halfPt / 2}pt`;
}

function diffLineRule(rule: number | undefined): string {
  if (rule === 0) return '单倍';
  if (rule === 1) return '1.5 倍';
  if (rule === 2) return '两倍';
  return DIFF_EMPTY;
}

/**
 * 把「文档当前排版快照」与「规格」摊成对比行（只列规格里真的有的项）。
 * 文字/数字都换成用户能核对的说法（cm / pt / 倍），套用前确认用。
 * App 面板与 Core 的待执行队列共用这一份逻辑，避免两边显示不一致。
 */
export function typesetProfileDiffRows(
  current: WordAddinDocumentFormatSnapshot | undefined,
  profile: TypesetProfile
): TypesetDiffRow[] {
  const rows: TypesetDiffRow[] = [];
  const push = (label: string, currentValue: string, targetValue: string): void => {
    if (targetValue === DIFF_EMPTY) return;
    rows.push({
      label,
      current: currentValue,
      target: targetValue,
      changed: !(currentValue === targetValue || (currentValue === DIFF_EMPTY && targetValue === DIFF_EMPTY))
    });
  };
  const page = profile.page ?? {};
  push('上边距', diffCm(current?.page?.topMarginTw), diffCm(page.topMarginTw));
  push('下边距', diffCm(current?.page?.bottomMarginTw), diffCm(page.bottomMarginTw));
  push('左边距', diffCm(current?.page?.leftMarginTw), diffCm(page.leftMarginTw));
  push('右边距', diffCm(current?.page?.rightMarginTw), diffCm(page.rightMarginTw));
  push('页眉距边界', diffCm(current?.page?.headerTw), diffCm(page.headerTw));
  push('页脚距边界', diffCm(current?.page?.footerTw), diffCm(page.footerTw));

  const body = profile.styles?.body;
  push('正文中文字体', current?.body?.eastAsia ?? DIFF_EMPTY, body?.font?.eastAsia ?? DIFF_EMPTY);
  push('正文西文字体', current?.body?.latin ?? DIFF_EMPTY, body?.font?.latin ?? DIFF_EMPTY);
  push('正文字号', diffPt(current?.body?.sizeHalfPt), diffPt(body?.font?.sizeHalfPt));
  push('正文行距', diffLineRule(current?.body?.lineRule), diffLineRule(body?.lineRule));
  push(
    '正文首行缩进',
    current?.body?.indentChars !== undefined ? `${current.body.indentChars} 字符` : DIFF_EMPTY,
    body?.indentChars !== undefined ? `${body.indentChars} 字符` : DIFF_EMPTY
  );

  const currentHeadings = new Map<number, { sizeHalfPt?: number; eastAsia?: string }>();
  for (const heading of current?.headings ?? []) {
    if (!currentHeadings.has(heading.level)) currentHeadings.set(heading.level, heading);
  }
  for (const heading of profile.styles?.headings ?? []) {
    const before = currentHeadings.get(heading.level);
    push(`标题 ${heading.level} 字号`, diffPt(before?.sizeHalfPt), diffPt(heading.font?.sizeHalfPt));
    push(`标题 ${heading.level} 中文字体`, before?.eastAsia ?? DIFF_EMPTY, heading.font?.eastAsia ?? DIFF_EMPTY);
  }
  const headerTarget = profile.sections?.[0]?.header?.odd ?? DIFF_EMPTY;
  if (headerTarget !== DIFF_EMPTY) {
    const currentHeader = (current?.headerOdd ?? '').trim() || DIFF_EMPTY;
    push('页眉文字', currentHeader, headerTarget.trim());
  }
  return rows;
}

/**
 * 把规格摊平成 Word 加载项「排版设置」的标量参数（只返回规格里真的有的字段）。
 * P0 的 Word 端还没有「按规格应用」；先让 agent/预设能复用这份映射。
 */
export function typesetProfileToSettings(profile: TypesetProfile): Partial<WordAddinTypesetSettings> {
  const settings: Partial<WordAddinTypesetSettings> = {};
  const page = profile.page ?? {};
  if (typeof page.topMarginTw === 'number') settings.topMarginTw = page.topMarginTw;
  if (typeof page.bottomMarginTw === 'number') settings.bottomMarginTw = page.bottomMarginTw;
  if (typeof page.leftMarginTw === 'number') settings.leftMarginTw = page.leftMarginTw;
  if (typeof page.rightMarginTw === 'number') settings.rightMarginTw = page.rightMarginTw;
  const body = profile.styles?.body;
  if (typeof body?.font?.sizeHalfPt === 'number') settings.bodySizeHalfPts = body.font.sizeHalfPt;
  if (typeof body?.lineRule === 'number') settings.bodyLineRule = body.lineRule;
  if (typeof body?.indentChars === 'number') settings.bodyIndentChars = body.indentChars;
  for (const heading of profile.styles?.headings ?? []) {
    const size = heading.font?.sizeHalfPt;
    if (typeof size !== 'number') continue;
    if (heading.level === 1) settings.heading1HalfPts = size;
    else if (heading.level === 2) settings.heading2HalfPts = size;
    else if (heading.level === 3) settings.heading3HalfPts = size;
  }
  const bibliography = profile.styles?.bibliography;
  if (typeof bibliography?.font?.sizeHalfPt === 'number') {
    settings.bibliographyHalfPts = bibliography.font.sizeHalfPt;
  }
  return settings;
}

/** Word 文档当前排版快照（加载项带上来，供「按规格排版」做差异对比）。 */
export interface WordAddinDocumentFormatSnapshot {
  page?: {
    topMarginTw?: number;
    bottomMarginTw?: number;
    leftMarginTw?: number;
    rightMarginTw?: number;
    headerTw?: number;
    footerTw?: number;
  };
  body?: {
    sizeHalfPt?: number;
    /** 0 单倍 / 1 1.5 倍 / 2 两倍。 */
    lineRule?: number;
    indentChars?: number;
    eastAsia?: string;
    latin?: string;
  };
  headings?: Array<{ level: number; sizeHalfPt?: number; eastAsia?: string }>;
  /** 第 1 节默认页眉文字（用于对比规格里的页眉）。 */
  headerOdd?: string;
}

/* ------------------------------ Word 待执行队列（P2） ------------------------------ */

/** 队列里的动作类型：目前只有「按规格排版」。 */
export type WordAddinQueuedActionKind = 'typeset-profile';

export interface WordAddinQueuedAction {
  id: string;
  kind: WordAddinQueuedActionKind;
  /** 规格 id（typeset-profile）。 */
  profileId: string;
  /** 展示用标题，如「按规格排版：XX大学硕士」。 */
  title: string;
  createdAt: string;
  requestedBy?: string;
}

/** 队列检查结果：加载项轮询到一件待办时，带齐套用所需的一切（物化好的模板路径 + 字段勾选 + 差异摘要）。 */
export interface WordAddinQueuedActionCheck {
  hasAction: false | true;
  actionId?: string;
  kind?: WordAddinQueuedActionKind;
  title?: string;
  /** 一行摘要（差异条数/关键项），用于确认对话框。 */
  summary?: string;
  /** 物化后的模板文件绝对路径（Word 端走现有排版库套用通道）。 */
  filePath?: string;
  mode?: 'copy-sections';
  coverMode?: 'none';
  /** 要应用的字段（与模板库 accepted 结构一致）。 */
  apply?: Record<string, boolean>;
  /** 差异明细：项目 / 当前 / 套用后。 */
  diff?: Array<{ label: string; current: string; target: string; changed: boolean }>;
  warnings?: string[];
}
export interface WordAddinAuditCitation {
  documentId: string;
  /** 文档里渲染出的引文文字（列表展示用）。 */
  label: string;
  /** 位置描述，如「正文第 3 段」「脚注 2」。 */
  location: string;
  /** 文献已不在库中（删除/移入回收站）。 */
  missing?: boolean;
}

/** Word 文档当前的分节信息（加载项带到排版库窗口，用于分节映射）。 */
export interface WordAddinDocumentSection {
  /** 1 起的节号。 */
  index: number;
  /** 该节起始页（Word 的 wdActiveEndPageNumber）。 */
  startPage?: number;
  /** 该节第一段的文字预览（截断）。 */
  previewText?: string;
  /** 该节第一段的样式名（如「一级标题」）。 */
  firstStyle?: string;
}

/**
 * Word 加载项逐条引文的本次引用定位（CSL locator）。
 * 目前应用窗口只填写页码，label 固定为 'page'；协议保留 label 以便后续扩展。
 */
export interface WordAddinAcceptedLocator {
  label: string;
  value: string;
}

/** complete 写回的逐条选择结果：一条选中文献 + 可选的本次引用定位。 */
export interface WordAddinAcceptedItem {
  documentId: string;
  locator?: WordAddinAcceptedLocator;
  /** 可选：作为书中析出文献引用时的覆盖题录（新应用可带）。 */
  part?: CitationPart;
  /** 含析出覆盖时，documentId 可能是持久化引用键；此处保留文献库基础 id。 */
  sourceDocumentId?: string;
}

export interface WordAddinPickRequest {
  id: string;
  kind: WordAddinRequestKind;
  status: WordAddinRequestStatus;
  createdAt: string;
  /**
   * 兼容字段：pending 请求**不会**按它过期（窗口开多久都行）；请求结束后用它
   * 做内存清理的截止时间。判断请求是否还能用请看 `status`。
   */
  expiresAt: string;
  /** 发起时文档已在用的样式（窗口里可以改）。 */
  styleId: string;
  /**
   * 文档是注释体（引文在脚注里）。窗口据此只开放同一族的样式：
   * 注释体文档只能选注释体样式，正文内联文档只能选内联样式（跨族迁移暂未支持）。
   */
  noteStyle?: boolean;
  /** 文档里是否已有 Studianda 引文：没有时允许选任意一族（用于新建文档）。 */
  hasCitations?: boolean;
  /** 文档当前设置：插入后是否更新文末参考文献表（默认 true）。 */
  autoBibliography?: boolean;
  /** 注释体文档当前/本次要用的注释位置（默认 footnote）。 */
  noteTarget?: WordAddinNoteTarget;
  /** status === 'accepted' 时有效：用户选的注释位置（脚注/尾注）。 */
  acceptedNoteTarget?: WordAddinNoteTarget;
  /** status === 'accepted' 时有效：插入后是否更新文末参考文献表（默认 true）。 */
  acceptedAutoBibliography?: boolean;
  /** 文档当前/选定的正文引文格式。 */
  citationFormat?: WordAddinCitationFormat;
  /** status === 'accepted' 时有效：用户选的引文格式。 */
  acceptedCitationFormat?: WordAddinCitationFormat;
  /**
   * 文档当前语言（`''` = 用样式默认）；`document-settings` 由加载项带上来。
   * 目前只有这两种语言有 CSL 术语集。
   */
  locale?: string;
  /**
   * `document-settings`：文档正文按首次引用顺序排列的文献 id（去重），窗口据此预览全文效果。
   * `citation` 的 `accepted` 结果：用户选中的文献（按选择顺序）。
   */
  documentIds?: string[];
  /**
   * `citation` 的 accepted 结果：逐条选中文献的本次引用定位（Word 端据此把 locator
   * 传给 render-clusters）。旧应用只写 documentIds 时此字段缺省，老 Word 端仍按
   * documentIds 插入；新 Word 端优先读 acceptedItems，缺失时回退到 documentIds。
   * documentId 必须属于 documentIds；locator.value 为去空白后不超过 80 字符的页码等。
   */
  acceptedItems?: WordAddinAcceptedItem[];
  /** `document-settings`：引用处的数量（含重复引用同一文献），仅用于展示。 */
  citationCount?: number;
  /** `document-audit`：文档里的每条引文（按文档顺序）。 */
  citations?: WordAddinAuditCitation[];
  /** `document-audit` 的 accepted 结果：用户要在文档里定位的引文下标（0 起）。 */
  acceptedSelectedIndex?: number;
  /** 文档当前/本次是否启用期刊缩写（缺省 false）。 */
  useJournalAbbreviations?: boolean;
  /** status === 'accepted' 时有效：是否启用期刊缩写。 */
  acceptedUseJournalAbbreviations?: boolean;
  /** status === 'accepted' 时有效：用户最终选的样式。 */
  acceptedStyleId?: string;
  /** status === 'accepted' 时有效：用户最终选的语言（`''` = 样式默认）。 */
  acceptedLocale?: string;
  /** `author-note`：创建时回显的插入方式/标记/内容（窗口里可改）。 */
  authorNoteMode?: WordAddinAuthorNoteMode;
  authorNoteMark?: string;
  authorNoteText?: string;
  /** 是否每一段单独成条脚注并各自带标记（星号/剑号自动递增）。 */
  authorNoteEveryLine?: boolean;
  /** `author-note` 的 accepted 结果：用户确认后的插入方式/标记/内容。 */
  acceptedAuthorNoteMode?: WordAddinAuthorNoteMode;
  acceptedAuthorNoteMark?: string;
  acceptedAuthorNoteText?: string;
  acceptedAuthorNoteEveryLine?: boolean;
  /** `typeset-settings`：创建时加载项带上的文档当前排版参数（窗口里可改）。 */
  typeset?: WordAddinTypesetSettings;
  /** `typeset-settings` 的 accepted 结果：用户确认后的排版参数。 */
  acceptedTypeset?: WordAddinTypesetSettings;
  /** `typeset-library`：创建时加载项带上的文档节数（窗口提示节数不匹配）。 */
  sectionCount?: number;
  /** `typeset-library`：创建时加载项带上的文档分节信息（分节映射界面用）。 */
  sections?: WordAddinDocumentSection[];
  /** `typeset-library`：文档当前排版快照（「按规格排版」差异对比用）。 */
  currentFormat?: WordAddinDocumentFormatSnapshot;
  /** `typeset-library` 的 accepted 结果：用户选的模板、模式与字段勾选。 */
  acceptedTypesetLibrary?: WordAddinTypesetLibraryResult;
}

/** 稿件渲染：正文引用与文末条目都回指 documentId，UI 可逐条高亮/跳转。 */
export interface WritingRenderCitation {
  documentId: string;
  /** 带标记的 HTML（GB/T 为 `<sup>[1]</sup>`）。 */
  citationHtml: string;
  citationText: string;
}

export interface WritingRenderBibliographyEntry {
  documentId: string;
  html: string;
  text: string;
  /** 析出文献条目的 CSL 渲染 id / 覆盖题录（整本文献不返回）。 */
  citationKey?: string;
  citationPart?: CitationPart;
}

export interface WritingRenderResult {
  styleId: string;
  /** 按正文首次引用顺序。 */
  citations: WritingRenderCitation[];
  /** 按样式规则排序（顺序编码制 = 引用顺序；著者-年样式按作者排序）。 */
  bibliography: WritingRenderBibliographyEntry[];
  /** 正文引用了但库里找不到的文献 id（预览提示，不阻断）。 */
  missingDocumentIds: string[];
  /**
   * 参考文献表标题（按样式语言：中文「参考文献」、英文 note 样式「Bibliography」、
   * 其他英文样式「References」）。Word 加载项「参考文献表插入到光标」用它写标题；
   * 写作视图预览暂不使用。
   */
  bibliographyTitle?: string;
}

export interface UpdateTodoInput {
  title?: string;
  done?: boolean;
  dueOn?: string;
  documentId?: string;
  sortOrder?: number;
}

export interface TodoListResult {
  todos: TodoRecord[];
}

export * from './writing/manuscript.js';
export * from './writing/locator.js';
export * from './writing/assistant.js';
export * from './writing/argument-advice-guard.js';
export * from './metadata/creators.js';
export * from './metadata/citation-readiness.js';
