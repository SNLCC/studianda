import type {
  ChatImageInput,
  ModelCapability,
  ModelCatalogRecord,
  ModelProviderRecord,
  ModelTaskId,
  RuntimeInfo,
  UpdateState
} from '@studianda/shared';

/**
 * 宿主契约。
 *
 * 这是 Electron 桌面壳、DSH 插件、Web 宿主共同实现的唯一接口。业务与阅读界面
 * （`@studianda/app` / `@studianda/ui`）只依赖这里，不直接接触 Electron、DSH
 * 或节点能力。新增宿主时，新增一个实现包依赖本包即可。
 */

/** 无边框窗口控制：只有桌面壳实现；宿主没有原生窗口时可不实现。 */
export interface WindowControlsAdapter {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  isMaximized(): Promise<boolean>;
  /** 订阅最大化状态；返回取消订阅函数。 */
  onMaximized(callback: (maximized: boolean) => void): () => void;
}

/**
 * 应用内更新能力（可选壳能力）。
 *
 * 只有桌面壳实现；宿主（如 DSH 插件）没有更新概念时不实现，
 * 设置页的「关于与更新」分区会降级显示“当前环境不支持应用内更新”。
 * 状态更新走 `onStatus` 推送，`getState` 用于界面挂载时补一次当前状态。
 */
export interface UpdateAdapter {
  getState(): Promise<UpdateState | null>;
  /** 自动检查更新偏好（默认关；仅影响启动后的自动检查，手动检查仍可用）。 */
  getAutoCheck?(): Promise<boolean | null>;
  setAutoCheck?(enabled: boolean): Promise<boolean | null>;
  /** manual=true 表示用户主动点「检查更新」，失败时界面要给出提示。 */
  check(manual: boolean): Promise<UpdateState | null>;
  /** 用户确认后开始下载（不自动下载）。 */
  download(): Promise<UpdateState | null>;
  /** 安装已下载的更新：主进程会先备份资料、停止 Core，再静默安装。 */
  install(): Promise<{ ok: boolean; message?: string }>;
  onStatus(callback: (state: UpdateState) => void): () => void;
}

/** 首次启动资料位置检查结果。 */
export interface DataSetupState {
  configured: boolean;
  current: string;
}

/** 宿主类型。只用于诊断和少数必须分支的地方，不鼓励在业务组件里判断。 */
export type HostKind = 'electron' | 'web' | 'dsh' | 'unknown';

/**
 * 宿主能力矩阵。
 *
 * UI 的默认路径是“可选能力不存在就降级”，这个矩阵只是把当前宿主能做什么
 * 集中声明出来，避免各组件各自猜 `window.studianda` 或协议是否存在。
 */
export interface HostCapabilities {
  kind: HostKind;
  /** path：返回本机路径；file：返回浏览器 File（需上传）；none：不支持选择。 */
  filePicker: 'path' | 'file' | 'none';
  /** 笔记图片等资产地址的承载方式。 */
  assetUrls: 'custom-protocol' | 'http' | 'none';
  windowControls: boolean;
  updates: boolean;
  dataSetup: boolean;
  openNoteAsset: boolean;
  saveBlob: boolean;
  /** 是否支持把文献页签弹出为独立窗口（对照阅读）。 */
  multiWindow: boolean;
  /** 是否支持独立翻译窗口（版式覆盖/逐段对照）；缺失按不支持处理。 */
  translationWindow?: boolean;
}

/** 只读的 Agent 接入信息：供 2b 片段生成，不写入任何文件。 */
export interface AgentGrantInfo {
  id: string;
  agentName: string;
  status: 'pending' | 'granted';
  caps: string[];
  projectId: string | null;
  documentIds: string[];
  locator?: { kind: string; title?: string; startPage?: number; endPage?: number; confidence?: string };
  created: string;
  expiresAt: string | null;
}

/** 远端识别请求（MinerU / 视觉模型）；本机识别不会产生请求。 */
export interface AgentOcrRequestInfo {
  id: string;
  agentName: string;
  documentId: string;
  documentName: string;
  pageStart: number;
  pageEnd: number;
  pageCount: number;
  mode: 'mineru_online' | 'mineru_agent' | 'provider_vision';
  engineLabel: string;
  /** 页面图像会被发送到的服务，例如 mineru.net。 */
  destination: string;
  created: string;
  expiresAt: string;
  /** pending 需要用户确认；running 正在后台识别；done/failed 是刚结束的结果（保留 2 分钟）。 */
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled' | 'running' | 'done' | 'failed';
  startedAt?: string;
  finishedAt?: string;
  engine?: string;
  done?: number;
  skipped?: number;
  failed?: number;
  errors?: Array<{ page: number; message: string }>;
}


export interface AgentOperationInfo {
  id: string;
  agentName: string;
  tool: string;
  action: string;
  status: string;
  created: string;
  appliedAt?: string | null;
  undoneAt?: string | null;
  /** 写入时的原始请求：organize 变更集含 `type` / `targets`，笔记/批注为字段快照。 */
  request?: Record<string, unknown>;
  /** 变更前快照（organize 为 ChangeItem[]）。 */
  before?: unknown;
  /** 变更后快照。 */
  after?: unknown;
  dryRun?: boolean;
}

export interface AgentIntegrationInfo {
  executablePath: string;
  bridgePath: string;
  bridgeAvailable: boolean;
  bridgeHashVerified: boolean;
  dataDir: string;
}

/** MCP 连接器包（写入资料目录，不修改对方应用配置；例如 DeepSeek Harness 的本地 MCP 插件目录）。 */
export interface AgentConnectorBundle {
  kind: 'dsh';
  directoryName: string;
  files: Record<string, string>;
}

export interface AgentConnectorResult {
  ok: boolean;
  path?: string;
  message: string;
}

/** 内置 PI 安装的下载进度；宿主按事件推送，界面只用来画进度条。 */
export interface PiInstallProgress {
  phase: 'metadata' | 'download';
  source: 'official' | 'mirror';
  attempt: number;
  transferred: number;
  total: number;
  percent: number;
}

/**
 * 本机 Word 宏模板集成状态。
 * 只有用户明确启用（enabled）后，桌面端才在启动时同步模板到 Word 的 STARTUP 目录。
 */
export interface WordAddinIntegrationStatus {
  /** 仅 Windows 上的 Microsoft Word 支持此宏模板。 */
  supported: boolean;
  /** 用户已明确同意启用 Word 集成。 */
  enabled: boolean;
  /** STARTUP 中存在同名模板（可能是旧版自动安装的，未必属于本版本同意范围）。 */
  installed: boolean;
  /** 已安装模板与随包模板一致。 */
  current: boolean;
}

/** Word 集成启用/停用操作的结果；status 为操作后的最新状态（可能因 Word 占用而仍已安装）。 */
export interface WordAddinActionResult extends WordAddinIntegrationStatus {
  ok: boolean;
  message?: string;
}

/** 壳适配器：Electron 或 DSH 插件各自实现；UI 不直接依赖壳 API。 */
export interface RuntimeAdapter {
  getRuntime(): Promise<RuntimeInfo | null>;
  /** 宿主能力矩阵；未提供时按“只具备基础能力”保守处理。 */
  capabilities?: Partial<HostCapabilities>;
  /** 让用户选择本地 PDF；返回 null 表示取消。仅 path 型宿主使用。 */
  pickPdf(): Promise<string | null>;
  /** 文件型宿主（DSH/Web）选择 PDF；返回 File，避免把本机路径交给浏览器。 */
  pickPdfFile?(): Promise<File | null>;
  pickDirectory(): Promise<string | null>;
  /** 选择本地 Word 文档（.doc/.docx/.docm）；返回本机绝对路径，取消返回 null。仅 Electron 宿主实现。 */
  pickWordFile?(): Promise<string | null>;
  /** 选择新建 .docx 的保存位置（已带 .docx 后缀的默认文件名）；取消返回 null。 */
  pickWordSavePath?(defaultFileName: string): Promise<string | null>;
  /** 用系统默认程序打开用户链接的本地 Word 文档。 */
  openLocalFile?(filePath: string): Promise<{ ok: boolean; message?: string }>;
  /** 用系统默认程序打开笔记附件（studianda-asset URL）。 */
  openNoteAsset?(url: string): Promise<{ ok: boolean; message: string }>;
  /** 在系统文件管理器中定位并选中一个本机文件（用于「在文件夹中显示」）。 */
  revealFile?(path: string): Promise<{ ok: boolean; message?: string }>;
  /** 把 studianda-asset: 地址解析成当前宿主可加载的 URL；默认原样返回。 */
  resolveAssetUrl?(url: string): string;
  /** Word 加载项请求选择文献时，把主窗口提到最前（active=true）并临时置顶，结束后恢复（false）。 */
  setWordPickerAttention?(active: boolean): Promise<void>;
  /** 打开/关闭独立的 Word 引用选择器小窗（只有 Electron 宿主实现）。 */
  openWordPicker?(): Promise<void>;
  closeWordPicker?(): Promise<void>;
  /** Word 宏模板（本机 STARTUP 加载项）的安装状态；仅 Electron 宿主可管理。 */
  getWordAddinStatus?(): Promise<WordAddinIntegrationStatus>;
  /** 用户在设置页明确同意后，才安装并启用 Word 宏模板。 */
  installWordAddin?(): Promise<WordAddinActionResult>;
  /** 停用并移除本应用安装到 STARTUP 的 Word 宏模板（不删除第三方同名模板）。 */
  uninstallWordAddin?(): Promise<WordAddinActionResult>;
  /** 密钥状态；宿主不支持保存密钥时可不实现。 */
  getSecretStatus?(): Promise<{ encryptionAvailable: boolean; configured: string[] }>;
  setSecret?(
    name: string,
    value: string
  ): Promise<{ encryptionAvailable: boolean; configured: string[] }>;
  clearSecret?(
    name: string
  ): Promise<{ encryptionAvailable: boolean; configured: string[] }>;
  getDataLocation?(): Promise<string>;
  /** 只读 MCP 接入信息（本地 bridge 路径与校验状态）；未实现时 MCP 配置入口会受限。 */
  getAgentIntegrationInfo?(): Promise<AgentIntegrationInfo | null>;
  /** 从服务商 /models 读取模型列表。 */
  fetchProviderModels?(input: { base_url: string; api_key?: string; api_type?: 'openai' | 'anthropic' | 'openai-responses'; auth_type?: 'api_key' | 'plan'; provider_id?: string; headers?: Record<string, string> }): Promise<{ ok: boolean; models?: Array<{ id: string; name: string; capabilities?: ModelCapability[]; thinking_levels?: string[] }>; message?: string }>;
  /** 读取模型目录：服务商、展平后的模型列表、四个用途的当前绑定。 */
  getModelCatalog?(): Promise<{ ok: boolean; catalog?: ModelCatalogRecord; message?: string }>;
  /** 保存服务商列表（整体覆盖；密钥不在这里，走 setSecret）。 */
  saveModelProviders?(providers: ModelProviderRecord[]): Promise<{ ok: boolean; catalog?: ModelCatalogRecord; message?: string }>;
  /** 设置某个用途（对话/翻译/视觉/语音）绑定的模型；profileId 为空表示清空。 */
  setModelTask?(task: ModelTaskId, profileId: string | null): Promise<{ ok: boolean; catalog?: ModelCatalogRecord; message?: string }>;
  /** 路径 1：官方 PI 安装状态。 */
  getPiStatus?(): Promise<{ ok: boolean; info?: { version: string; integrity: string; executablePath: string }; message?: string }>;
  /** 路径 1：只检查官方 npm 上的最新稳定版版本号（不下载、不安装）；未实现时界面退回直接安装。 */
  checkPiUpdate?(): Promise<{ ok: boolean; currentVersion?: string; latestVersion?: string; updateAvailable: boolean; message?: string }>;
  /** 路径 1：从官方 npm 安装最新稳定版 PI（用户显式触发）；官方源网络不可用时回退镜像。 */
  installPi?(): Promise<{ ok: boolean; info?: { version: string; integrity: string; executablePath: string; source?: 'official' | 'mirror'; pinned?: boolean }; message?: string }>;
  /** 路径 1：卸载内置 PI（程序 + PI 会话/工作区；资料、设置与密钥不受影响）。 */
  uninstallPi?(): Promise<{ ok: boolean; message?: string }>;
  /** 路径 1：安装进度（下载阶段带字节数），未实现时界面只显示文字状态。 */
  onPiInstallProgress?(listener: (progress: PiInstallProgress) => void): () => void;
  /** 路径 1：启动 app-owned PI（使用勘读 BYOK + Studianda MCP）。 */
  connectPi?(sessionId?: string, modelProfileId?: string, thinking?: string, scope?: 'reader' | 'workspace'): Promise<{ ok: boolean; message: string; version?: string; model?: string; sessionId?: string; nativeWeb?: boolean }>;
  /**
   * 读取当前 PI 会话的持久历史消息（含 toolResult）。
   * 仅用于重建「工具返回过的来源」缓存，修复旧消息/跨轮引用锚点无法解析；不用于展示整段历史。
   */
  getPiMessages?(): Promise<{ ok: boolean; messages?: unknown[]; message?: string }>;
  /** 用第一轮问答生成简短会话标题；失败时由调用方回退。 */
  generateSessionTitle?(question: string, answer?: string): Promise<{ ok: boolean; title?: string; message?: string }>;
  /** Phase 5：按问题与 scope 元信息自动判定回答模式；模型不可用时由调用方回退规则。 */
  classifyAnswerMode?(
    question: string,
    signals: Record<string, boolean>
  ): Promise<{ ok: boolean; mode?: 'only-source' | 'source-first' | 'open'; reason?: string; contextScope?: 'page' | 'document' | 'cross'; message?: string; search?: { need: 'yes' | 'no' | 'optional'; reason: string; queries: string[]; freshness: 'any' | 'week' | 'month' | 'year' } }>;
  /** Phase 5.2：对规则判不了的 claim–quote 做抽样 judge；无模型时返回 ok=false，调用方跳过。 */
  verifyClaimSupport?(
    items: Array<{ claim: string; quote: string }>
  ): Promise<{ ok: boolean; results?: Array<{ status: 'supported' | 'unsupported' | 'unknown'; reason: string }>; message?: string }>;
  /** 设置里配置模型时读取官方思考档位；只查询一次并随模型保存。 */
  probeModelThinkingLevels?(input: {
    provider_id: string;
    base_url: string;
    api_type: 'openai' | 'anthropic' | 'openai-responses';
    auth_type: 'api_key' | 'plan';
    headers?: Record<string, string>;
    model_id: string;
    api_key?: string;
    supports_reasoning?: boolean;
    thinking_levels?: string[];
  }): Promise<{ ok: boolean; levels?: string[]; message?: string }>;
  onPiUpdate?(listener: (update: unknown) => void): () => void;
  respondPiUi?(id: string, response: Record<string, unknown>): Promise<{ ok: boolean; message?: string }>;
  promptPi?(message: string, images?: ChatImageInput[], options?: { nativeWeb?: boolean }): Promise<{ ok: boolean; text?: string; message?: string }>;
  cancelPi?(): Promise<{ ok: boolean; message?: string }>;
  disconnectPi?(): Promise<{ ok: boolean; message?: string }>;
  /** 内置助手：列出当前会话工作区的文件（研究助手侧栏）。 */
  listWorkspaceFiles?(sessionId: string, scope?: 'reader' | 'workspace'): Promise<{ ok: boolean; message?: string; files: Array<{ path: string; size: number; mtime: number }> }>;
  /** 内置助手：删除当前会话工作区里的一个文件。 */
  deleteWorkspaceFile?(sessionId: string, filePath: string, scope?: 'reader' | 'workspace'): Promise<{ ok: boolean; message?: string }>;
  /** 内置助手：删除会话（工作区、PI 会话记录、会话附件一起清理）。 */
  deletePiSession?(sessionId: string, scope?: 'reader' | 'workspace'): Promise<{
    ok: boolean;
    message?: string;
    /** 会话里导入过、但删除会话后仍留在模板库/样式库的条数。 */
    leftovers?: { templates: number; styles: number };
  }>;
  /** 清理改造前遗留的助手数据（旧工作区文件 + 未绑定会话的旧附件）。 */
  cleanupLegacyAgentData?(dryRun: boolean): Promise<{
    ok: boolean;
    message?: string;
    dryRun?: boolean;
    workspace?: { files: number; bytes: number; samples: string[] };
    attachments?: { dryRun: boolean; unbound: number; orphans: number; bytes: number; samples: string[] } | null;
  }>;
  /** 在资料目录生成 MCP 连接器包（例如 DSH 本地插件目录）；不修改对方应用配置。 */
  writeAgentConnectorBundle?(bundle: AgentConnectorBundle): Promise<AgentConnectorResult>;
  /** 运行期 Agent 授权列表；未实现时工作台只显示静态说明。 */
  listAgentGrants?(): Promise<AgentGrantInfo[]>;
  approveAgentGrant?(id: string, caps?: string[]): Promise<{ ok: boolean; message: string }>;
  revokeAgentGrant?(id: string): Promise<{ ok: boolean; message: string }>;
  /** 远端识别确认：列出等待用户批准的识别请求（本机识别不产生请求）。 */
  listAgentOcrRequests?(): Promise<AgentOcrRequestInfo[]>;
  approveAgentOcrRequest?(id: string): Promise<{ ok: boolean; message: string }>;
  denyAgentOcrRequest?(id: string): Promise<{ ok: boolean; message: string }>;
  listAgentOperations?(): Promise<AgentOperationInfo[]>;
  undoAgentOperation?(id: string): Promise<{ ok: boolean; message: string }>;
  /** 批准并应用待审的变更集。 */
  applyAgentOperation?(id: string): Promise<{ ok: boolean; message: string }>;
  deleteAgentOperation?(id: string): Promise<{ ok: boolean; message: string }>;
  clearAgentOperations?(): Promise<{ ok: boolean; message: string }>;
  openLegalNotice?(): Promise<{ ok: boolean }>;
  /** 打开安装包内完整版《使用须知与隐私说明》；未实现时调用方回退到仓库文档链接。 */
  openUsageNotice?(): Promise<{ ok: boolean; message?: string }>;
  /** 在本机文件管理器打开数据目录；失败时 message 里带路径供用户手动打开。 */
  openDataLocation?(): Promise<{ ok: boolean; message: string }>;
  changeDataLocation?(): Promise<{ ok: boolean; message: string }>;

  /* ---- 以下为可选壳能力：未实现时调用方必须降级，不能假定存在 ---- */

  /** 无边框窗口按钮；未实现时由宿主提供自己的窗口装饰。 */
  windowControls?: WindowControlsAdapter;
  /** 首次启动资料位置检查；未实现时视为已配置（宿主自己管理数据目录）。 */
  getDataSetup?(): Promise<DataSetupState>;
  /** 选择并初始化资料位置（桌面壳首次启动页）。 */
  setupDataLocation?(): Promise<{ ok: boolean; message: string }>;
  /** 打开外部链接（仅 http/https/mailto）；未实现时调用方可用浏览器打开。 */
  openExternal?(url: string): Promise<{ ok: boolean; message?: string }>;
  /** 清空用户数据时顺带删除 userData 下的渲染/更新日志；宿主未实现时跳过。 */
  clearUserDataLogs?(): Promise<{ ok: boolean; removed: string[] }>;  /** 保存字节到用户选择的文件（导出）；未实现时调用方可用浏览器下载。 */
  saveBlob?(data: Uint8Array, filename: string): Promise<{ ok: boolean; message?: string }>;
  /** 应用内更新；未实现时设置页不显示更新操作（只显示当前版本）。 */
  update?: UpdateAdapter;
  /**
   * 把一项文献从当前窗口的页签里「弹出」为独立窗口（对照阅读用）。
   *
   * 只有多窗口宿主（桌面壳）实现；未实现时页签右键/拖出菜单不显示该动作，
   * 调用方必须降级为单窗口内切换。窗口位置由宿主决定（通常跟随鼠标）。
   */
  openDocumentWindow?(documentId: string): Promise<{ ok: boolean; message?: string }>;
  /**
   * 打开独立翻译窗口（不在阅读页上覆盖译文）。
   *
   * 未实现时调用方回退为应用内全屏翻译对话框；桌面壳实现为独立 BrowserWindow。
   */
  openTranslationWindow?(
    documentId: string,
    page?: number,
    options?: { view?: 'paragraph' | 'layout'; targetLanguage?: string }
  ): Promise<{ ok: boolean; message?: string }>;
  /**
   * 翻译窗口 → 阅读窗口的定位消息（悬停/点击译文段时高亮原文位置）。
   *
   * 只允许传页码与归一化 bbox；宿主按自己的多窗口机制中继，未实现时界面仍可在
   * 翻译窗口内高亮，只是不能让阅读窗口联动。
   */
  sendTranslationReveal?(payload: TranslationRevealPayload): void;
  /** 订阅定位消息；返回取消订阅函数。 */
  onTranslationReveal?(callback: (payload: TranslationRevealPayload) => void): () => void;
  /**
   * 阅读窗口翻页时同步给独立译文窗口；未实现时独立窗口只显示打开时那一页。
   * 译文栏本身由阅读页直接控制页码，不经过这条消息。
   */
  sendTranslationPage?(documentId: string, page: number): void;
  /** 订阅阅读页翻页；返回取消订阅函数。 */
  onTranslationPage?(callback: (documentId: string, page: number) => void): () => void;
  /** 开始拖动译文栏/独立译文窗口（跨窗口合并）。 */
  startTranslationDrag?(documentId: string, kind: 'panel' | 'window'): void;
  /** 阅读窗口请求接受译文拖放；只有同一篇文献的原阅读窗口会返回 true。 */
  acceptTranslationDrop?(documentId: string): Promise<boolean>;
  /**
   * 结束译文拖动：merged=目标阅读窗口已接住；popout=落在应用窗口之外；
   * none=落在来源窗口/其它文献窗口，保持原状。
   */
  finishTranslationDrag?(
    documentId: string,
    point?: { x: number; y: number; insideSourcePanel?: boolean }
  ): Promise<{ action: 'merged' | 'popout' | 'none'; message?: string }>;
  /** 独立译文窗口：按住横杠时移动窗口本身；拖回原阅读窗口松手则合并。 */
  beginTranslationWindowDrag?(
    documentId: string,
    state?: { view?: 'paragraph' | 'layout'; targetLanguage?: string }
  ): Promise<boolean>;
  moveTranslationWindow?(): void;
  endTranslationWindowDrag?(documentId: string): Promise<{ action: 'merged' | 'none' }>;
  /** 独立译文窗口拖回原阅读窗口后，原窗口展开译文栏。 */
  onTranslationMerge?(
    callback: (
      documentId: string,
      state?: {
        view?: 'paragraph' | 'layout';
        targetLanguage?: string;
        side?: 'left' | 'right';
      }
    ) => void
  ): () => void;
  /** 阅读窗口上报顶部左/右合并区（相对窗口内容区）。 */
  reportTranslationMergeZones?(
    zones: {
      left: { x: number; y: number; width: number; height: number };
      right: { x: number; y: number; width: number; height: number };
    } | null
  ): void;
  /** 独立译文窗口拖到合并区时，目标阅读窗口显示左/右预览。 */
  onTranslationMergePreview?(callback: (side: 'left' | 'right' | null) => void): () => void;
  /**
   * 把当前窗口的文献页签拖放到别的窗口。
   *
   * mode='content'：无论在哪儿松手，都在鼠标位置新建一扇独立文献窗口；
   * mode='outside'：鼠标下是另一扇应用窗口时把文献合并给它，否则同样新建。
   * 返回 action 说明最终发生了什么（merged/popout），none 表示宿主拒绝/失败。
   * 只有多窗口桌面壳实现；未实现时调用方不启用跨窗口拖动，必须降级。
   */
  dropDocumentTab?(
    documentId: string,
    mode: 'content' | 'outside',
    /** 松手时的屏幕坐标（DIP，来自 DragEvent.screenX/screenY）；缺省时宿主退回真实鼠标位置。 */
    point?: { x: number; y: number }
  ): Promise<{ action: 'merged' | 'popout' | 'none'; message?: string }>;
  /**
   * 订阅别的窗口拖来的文献页签（宿主把它合并进当前窗口的页签列表）；
   * 返回取消订阅函数。只有多窗口桌面壳实现，未实现时不接收跨窗口页签。
   */
  onDocumentTabReceived?(callback: (documentId: string) => void): () => void;
  /**
   * 页签开始被拖动：多窗口宿主据此通知其它窗口「有页签正在拖过来」，
   * 让目标窗口显示可放置提示并允许 drop（否则系统显示禁止光标）。
   */
  startDocumentTabDrag?(documentId: string): void;
  /** 页签拖动结束（放置/取消）：清理目标窗口的提示状态。 */
  finishDocumentTabDrag?(): void;
  /**
   * 目标窗口在自己的内容上 drop 了拖来的页签：由宿主把当前拖动中的文献并入本窗口。
   * 返回 merged 表示已并入；none 表示没有可用的拖动会话。
   */
  acceptDroppedTab?(): Promise<{ action: 'merged' | 'none'; message?: string }>;
  /** 订阅「有页签正在从别的窗口拖过来」的状态；返回取消订阅函数。 */
  onDocumentTabDragActive?(callback: (active: boolean) => void): () => void;
  /** 订阅「本窗口的页签已被别的窗口接管」：来源窗口据此移除页签。 */
  onDocumentTabRemoved?(callback: (documentId: string) => void): () => void;

  /* ---- 整扇窗口的页签合并（拖动窗口靠近另一窗口页签栏） ---- */

  /** 上报当前窗口页签栏在窗口内容中的位置（CSS px），用于判断两扇窗口的页签栏是否靠近。 */
  reportTabBarRect?(
    rect: { x: number; y: number; width: number; height: number } | null
  ): void;
  /** 订阅窗口合并提示：source=本窗口可并入目标；target=目标窗口将接收；null=取消。 */
  onWindowMergeHint?(callback: (role: 'source' | 'target' | null) => void): () => void;
  /** 源窗口收到主进程合并请求：把当前页签会话交给宿主。 */
  onWindowMergeRequest?(callback: () => void): () => void;
  /** 源窗口提交页签会话；宿主转发给目标窗口。 */
  completeWindowMerge?(payload: WindowMergePayload): Promise<{ ok: boolean }>;
  /** 目标窗口收到另一扇窗口的页签会话；sourceWasPrimary 表示来源是本窗口的主窗口。 */
  onWindowMergePayload?(
    callback: (payload: WindowMergePayload, sourceWasPrimary: boolean) => void
  ): () => void;
  /** 目标窗口完成合并后确认；宿主随后关闭来源窗口。 */
  applyWindowMerge?(): void;
}

/** 翻译窗口请求阅读窗口定位的原文位置（归一化 0..1，左上原点）。 */
export interface TranslationRevealPayload {
  documentId: string;
  page: number;
  bbox: [number, number, number, number];
  segmentId?: string;
  anchorId?: string;
  /** hover 只高亮；click 还要滚动到该页/该块。 */
  mode?: 'hover' | 'click';
}

/** 整扇窗口合并时传输的页签（只传 id + 分组，题录由目标窗口自己查）。 */
export interface WindowMergeTab {
  documentId: string;
  groupId?: string | null;
}

export interface WindowMergeGroup {
  id: string;
  name: string;
  color: string;
}

/** 整扇窗口合并的会话快照。 */
export interface WindowMergePayload {
  version: 1;
  tabs: WindowMergeTab[];
  groups: WindowMergeGroup[];
  activeId: string | null;
}
