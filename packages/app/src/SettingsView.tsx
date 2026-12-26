import { appDialogs } from './dialogs.js';
import type { ApiClient } from '@studianda/api-client';
import type {
  BackupJobRecord,
  DiagnosticsReport,
  ParsingConfigRecord,
  NoteAssetGcReport,
  NoteAssetReindexJob
} from '@studianda/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type RefObject } from 'react';
import { ExperimentalMark, onHostKeyDown } from '@studianda/ui';
import { HintMark } from './Hint.js';
import { copyPlainText } from './clipboard.js';
import { SettingsFeedbackProvider, useSettingsFeedback } from './SettingsFeedback.js';
import { ProviderSettingsPanel } from './ProviderSettingsPanel.js';
import { PiSettingsPanel } from './PiSettingsPanel.js';
import { McpAccessCard } from './AgentAccessPanels.js';
import { requestOpenAgentMcpConfig } from './agent-access/events.js';
import { CiteprocAttribution } from './ShellChrome.js';
import { WebSearchSettingsPanel } from './WebSearchSettingsPanel.js';
import { WordAddinSettingsPanel } from './WordAddinSettingsPanel.js';
import type { RuntimeAdapter } from './runtime.js';
import {
  persistHostSecretChanges,
  syncPersistedHostSecrets,
  withSecretPersistenceNotice,
  type HostSecretChange
} from './host-secrets.js';
import { ShortcutSettingsPanel } from './ShortcutSettingsPanel.js';
import { UpdatePanel } from './UpdatePanel.js';
import { USAGE_NOTICE_DOC_URL, openExternalLink } from './external-links.js';
import {
  USAGE_NOTICE_EFFECTIVE_DATE,
  USAGE_NOTICE_VERSION,
  UsageNoticeDialog,
  hasAcknowledgedCurrentUsageNotice,
  hasReadCurrentUsageNotice
} from './usage-notice.js';

/** 任务约定的默认语言：英文与简体中文。 */
const DEFAULT_OCR_LANGS = ['eng', 'chi_sim'];

/** 资源索引重建阶段的中文标签。 */
export function reindexPhaseLabel(phase: NoteAssetReindexJob['phase']): string {
  switch (phase) {
    case 'scanning':
      return '扫描文件';
    case 'notes':
      return '扫描笔记引用';
    case 'annotations':
      return '扫描批注引用';
    case 'finalizing':
      return '写入索引';
    default:
      return '准备中';
  }
}

/** 资源索引重建进度百分比（0–100，total<=0 时 0 或完成 100）。 */
export function reindexPercent(job: Pick<NoteAssetReindexJob, 'status' | 'done' | 'total'>): number {
  if (job.status === 'done') return 100;
  if (!Number.isFinite(job.total) || job.total <= 0) return 0;
  const percent = Math.round((job.done / job.total) * 100);
  return Math.min(100, Math.max(0, percent));
}

/**
 * 诊断错误条目：新日志是白名单字段（requestId + error.name/code/status/栈帧），
 * shared 的 DiagnosticsReport 目前只声明了 timestamp/context/message，这里按扩展读取。
 */
type DiagnosticsErrorEntry = DiagnosticsReport['recentErrors'][number] & {
  requestId?: string;
  error?: { name?: string; code?: string; status?: number; stack?: string[] };
};

/** 诊断报告的会话/崩溃恢复字段（core 已返回，shared 契约暂未声明，按扩展读取）。 */
type DiagnosticsReportView = DiagnosticsReport & {
  session?: { previousSessionUnfinished?: boolean; recoveredRunningTasks?: number };
};

/** 排障复制文本：时间 + 上下文 + requestId + 错误白名单字段 + 前几帧栈。 */
function diagnosticsErrorText(entry: DiagnosticsErrorEntry): string {
  const parts: string[] = [entry.timestamp, entry.context];
  if (entry.requestId) parts.push(`requestId=${entry.requestId}`);
  const error = entry.error;
  if (error?.name) {
    const detail = [
      error.name,
      error.code ? `code=${error.code}` : '',
      error.status ? `status=${error.status}` : ''
    ]
      .filter(Boolean)
      .join(' ');
    parts.push(`error=${detail}`);
  }
  if (entry.message) parts.push(entry.message);
  const stack = error?.stack?.slice(0, 3).join(' <- ');
  if (stack) parts.push(`stack=${stack}`);
  return parts.filter(Boolean).join(' ');
}

/** 按请求 ID / 关键字过滤诊断错误（大小写不敏感，空白过滤视为不过滤）。 */
function matchesDiagnosticsErrorFilter(
  entry: DiagnosticsErrorEntry,
  filter: string
): boolean {
  const keyword = filter.trim().toLowerCase();
  if (!keyword) return true;
  const haystack = [
    entry.timestamp,
    entry.context,
    entry.message,
    entry.requestId ?? '',
    entry.error?.name ?? '',
    entry.error?.code ?? '',
    entry.error?.status === undefined ? '' : String(entry.error.status),
    ...(entry.error?.stack ?? [])
  ]
    .join('\n')
    .toLowerCase();
  return haystack.includes(keyword);
}

/** 字节数显示（清理图片资源时使用）。 */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function SectionHeading({
  title,
  hint,
  note,
  experimental = false
}: {
  title: string;
  hint?: string;
  note?: string;
  /** 确有实验性质的分区标题旁显示「实验」朱印。 */
  experimental?: boolean;
}): JSX.Element {
  return (
    <div className="kr-settings__section-head">
      <h2>{title}</h2>
      {experimental ? <ExperimentalMark /> : null}
      {note ? <span className="kr-settings__section-note">{note}</span> : null}
      {hint ? <HintMark text={hint} /> : null}
    </div>
  );
}

const SETTINGS_NAV: Array<{
  group: string;
  items: Array<{ label: string; target: string; experimental?: boolean }>;
}> = [
  {
    group: '阅读与显示',
    items: [{ label: '阅读显示', target: '阅读显示' }]
  },
  { group: '文献来源', items: [{ label: '从 Zotero 导入', target: 'Zotero（第三方服务）连接' }] },
  {
    group: 'PDF 与文字识别',
    items: [{ label: '识别方式与服务', target: 'PDF 与文字识别' }]
  },
  {
    group: 'AI 模型',
    items: [
      { label: '模型服务', target: '模型服务' },
      { label: '联网搜索', target: '联网搜索' },
      { label: 'AI 助手', target: 'AI 助手' }
    ]
  },
  {
    group: '写作与排版',
    items: [{ label: 'Word 集成', target: 'Word 集成', experimental: true }]
  },
  {
    group: '数据与更新',
    items: [
      { label: '数据与维护', target: '数据与维护' },
      { label: '关于与更新', target: '关于与更新' }
    ]
  }
];

/** 一个导航页可以包含多个旧分区，避免「备份/资料位置/诊断/迁移/声明」各自只剩一个按钮。 */
const SECTION_GROUPS: Record<string, string[]> = {
  数据与维护: [
    '使用引导',
    '资料位置',
    '数据备份',
    '诊断与维护',
    '从旧版迁移数据',
    '第三方许可与声明'
  ],
  关于与更新: ['关于与更新', '使用须知与隐私说明']
};
/** 分区标题 → 左侧导航项（用于按需挂载分区；分组导航一次挂载其全部子分区）。 */
const SECTION_TO_NAV_TARGET: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const group of SETTINGS_NAV) {
    for (const item of group.items) {
      for (const heading of SECTION_GROUPS[item.target] ?? [item.target]) map[heading] = item.target;
    }
  }
  return map;
})();

/**
 * 显示指定分区、隐藏其余分区。直接操作 DOM，避免为了切换分区重渲染整页。
 * 供设置页初始化（父组件 layout effect，确保 contentRef 已挂上）和导航点击共用。
 */
function applySettingsSectionVisibility(
  content: HTMLElement | null,
  target: string,
  scrollToTop: boolean
): void {
  if (!content) return;
  const targets = SECTION_GROUPS[target] ?? [target];
  for (const section of content.querySelectorAll<HTMLElement>(
    ':scope > .kr-settings__section'
  )) {
    const heading = section.querySelector('h2')?.textContent?.trim() ?? '';
    const show = targets.some((value) => heading === value || heading.includes(value));
    section.style.display = show ? '' : 'none';
  }
  if (scrollToTop) content.scrollTo({ top: 0 });
}

/**
 * 设置页左侧分区导航。
 *
 * 设置页整棵 DOM 有 15 个分区、上千节点。如果点击导航让父组件重渲染，会把整页
 * 重新渲染一遍；用户反馈“打开设置后点分区要等一下”。这里把选中状态收在导航组件内部，
 * 分区显示/隐藏直接用 DOM 操作，父组件（以及所有查询结果）不再因换分区而重渲染。
 */
function SettingsSectionsNav({
  initialSection,
  contentRef,
  activeSectionRef,
  onSectionChange
}: {
  initialSection: string;
  contentRef: RefObject<HTMLDivElement | null>;
  activeSectionRef?: RefObject<string>;
  onSectionChange?(target: string): void;
}): JSX.Element {
  const [activeSection, setActiveSection] = useState(initialSection);

  const selectSection = (target: string): void => {
    setActiveSection(target);
    if (activeSectionRef) activeSectionRef.current = target;
    applySettingsSectionVisibility(contentRef.current, target, true);
    onSectionChange?.(target);
  };

  return (
    <nav className="kr-settings__nav" aria-label="设置分区">
      {SETTINGS_NAV.map((group) => (
        <div className="kr-settings__nav-section" key={group.group}>
          <span className="kr-settings__nav-group">{group.group}</span>
          {group.items.map((item) => (
            <button
              key={item.target}
              type="button"
              className={activeSection === item.target ? 'is-active' : undefined}
              aria-current={activeSection === item.target ? 'page' : undefined}
              onClick={() => selectSection(item.target)}
            >
              <span className="kr-settings__nav-main">
                {item.label}
                {item.experimental ? <ExperimentalMark size={17} /> : null}
              </span>
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}


export function SettingsView({
  api,
  adapter,
  onBack,
  onShowGuide,
  initialSection
}: {
  api: ApiClient;
  adapter: RuntimeAdapter;
  onBack(): void;
  onShowGuide?(): void;
  /** 打开时直达的分区（新手引导「去设置」用）；缺省按现有默认分区。 */
  initialSection?: string;
}): JSX.Element {
  return (
    <SettingsFeedbackProvider>
      <SettingsViewContent
        api={api}
        adapter={adapter}
        onBack={onBack}
        onShowGuide={onShowGuide}
        initialSection={initialSection}
      />
    </SettingsFeedbackProvider>
  );
}

function SettingsViewContent({
  api,
  adapter,
  onBack,
  onShowGuide,
  initialSection
}: {
  api: ApiClient;
  adapter: RuntimeAdapter;
  onBack(): void;
  onShowGuide?(): void;
  initialSection?: string;
}): JSX.Element {
  const queryClient = useQueryClient();
  // 使用须知弹窗：与欢迎引导页共用同一个精简版说明；关闭时记录已读版本（不强制阻断）。
  const [usageNoticeOpen, setUsageNoticeOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  // 只有“在遮罩上按下并在原地松开”才关闭；拖动窗口/面板缩放手柄后松开不应误关。
  const backdropStartRef = useRef<{ x: number; y: number } | null>(null);
  // 键盘可达性：打开聚焦关闭按钮；Esc 关闭；Tab 焦点限制在对话框内；关闭后恢复原焦点。
  useEffect(() => {
    const root = settingsRef.current;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    const focusables = (): HTMLElement[] => {
      if (!root) return [];
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((element) => element.offsetParent !== null);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        // 使用须知弹窗叠在设置之上时由它自己处理 Esc（先关弹窗，不误关设置）。
        if (root?.querySelector('[data-usage-notice]')) return;
        event.preventDefault();
        onBack();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const removeKeyDown = onHostKeyDown(onKeyDown);
    // 背景 inert：设置打开期间，Tab/点击/读屏都不应到达背后的侧栏与阅读区；
    // 设置遮罩是 .kr-app-shell 的直接子元素，其余兄弟节点统一 inert，关闭时恢复。
    const shell = root?.closest('.kr-app-shell');
    const inerted: HTMLElement[] = [];
    if (shell) {
      for (const child of Array.from(shell.children)) {
        if (!(child instanceof HTMLElement)) continue;
        if (child.contains(root)) continue;
        if (child.hasAttribute('inert')) continue;
        child.setAttribute('inert', '');
        inerted.push(child);
      }
    }
    return () => {
      removeKeyDown();
      for (const element of inerted) element.removeAttribute('inert');
      previouslyFocused?.focus?.();
    };
  }, [onBack]);
  const settingsContentRef = useRef<HTMLDivElement>(null);
  /** 当前设置分区与已访问分区：只挂载当前访问过的分区，避免打开时一次性渲染全部上千节点。 */
  const initialSettingsTarget = initialSection ?? 'PDF 与文字识别';
  const activeSettingsSectionRef = useRef(initialSettingsTarget);
  const [mountedSettingsTargets, setMountedSettingsTargets] = useState<Set<string>>(
    () => new Set([initialSettingsTarget])
  );
  const isSectionMounted = (heading: string): boolean =>
    mountedSettingsTargets.has(SECTION_TO_NAV_TARGET[heading] ?? heading);
  const handleSectionChange = (target: string): void => {
    setMountedSettingsTargets((current) => {
      if (current.has(target)) return current;
      const next = new Set(current);
      next.add(target);
      return next;
    });
  };
  // 初始化分区：父组件的 layout effect 在 contentRef 挂上之后运行，避免子组件
  // layout effect 早于父节点 ref 挂载导致所有分区同时显示。
  useLayoutEffect(() => {
    applySettingsSectionVisibility(
      settingsContentRef.current,
      activeSettingsSectionRef.current,
      false
    );
  }, [mountedSettingsTargets]);
  const [legacyPath, setLegacyPath] = useState('');
  const [autoOcr, setAutoOcr] = useState(false);
  // 页面识别方式：本机 Tesseract / MinerU 在线精准解析 / MinerU 轻量解析 / 模型视觉识别 / DeepSeek OCR。
  const [parsingMode, setParsingMode] = useState<
    'local' | 'mineru_online' | 'mineru_agent' | 'provider_vision' | 'deepseek_ocr'
  >('local');
  // 选区识别优先使用 DeepSeek OCR：独立开关（默认关闭），与整页识别方式无关。
  const [regionDeepseekOcr, setRegionDeepseekOcr] = useState(false);
  const [mineruOnlineModel, setMineruOnlineModel] = useState<'vlm' | 'pipeline'>('vlm');
  const [allowRemoteParsing, setAllowRemoteParsing] = useState(false);
  const [parsingKey, setParsingKey] = useState('');
  const [clearParsingKey, setClearParsingKey] = useState(false);
  const [parsingCheckMessage, setParsingCheckMessage] = useState('');
  // 本机 Tesseract 语言包：选中的语言（与 parsing.ocr_langs 同步）、下载状态与提示。
  const [ocrLangs, setOcrLangs] = useState<string[]>(DEFAULT_OCR_LANGS);
  const [ocrLanguageMessage, setOcrLanguageMessage] = useState('');
  const [ocrDownloading, setOcrDownloading] = useState(false);
  const [zoteroMode, setZoteroMode] = useState<'local' | 'cloud' | 'webdav'>('local');
  const [zoteroType, setZoteroType] = useState<'users' | 'groups'>('users');
  const [zoteroId, setZoteroId] = useState('0');
  const [zoteroKey, setZoteroKey] = useState('');
  const [webdavUrl, setWebdavUrl] = useState('');
  const [webdavUser, setWebdavUser] = useState('');
  const [webdavPassword, setWebdavPassword] = useState('');
  const [zoteroDocumentId, setZoteroDocumentId] = useState('');
  // 保存/操作反馈统一走 SettingsFeedbackProvider 的 toast：同一位置、同一时长、同一套成功/失败样式。
  const { notify } = useSettingsFeedback();
  const [migration, setMigration] = useState<string | null>(null);

  /* ---- 使用须知完整版：优先安装包内 legal/USAGE-NOTICE.md，回退仓库文档 ---- */
  const openNoticeDoc = async (): Promise<void> => {
    const result = await openExternalLink(adapter, USAGE_NOTICE_DOC_URL);
    if (!result.ok) {
      notify(result.message ?? '无法打开链接，请复制链接在浏览器中打开。', 'error');
    }
  };
  const openFullUsageNotice = async (): Promise<void> => {
    if (adapter.openUsageNotice) {
      try {
        const local = await adapter.openUsageNotice();
        if (local.ok) return;
      } catch {
        // 回退到仓库文档
      }
    }
    await openNoticeDoc();
  };
  const usageNoticeRead = hasReadCurrentUsageNotice();
  const usageNoticeAcknowledged = hasAcknowledgedCurrentUsageNotice();

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings()
  });


  const parsingQuery = useQuery({
    queryKey: ['parsing-config'],
    queryFn: () => api.getParsingConfig()
  });

  // 本机 OCR 语言包：目录/安装状态/当前选择（不联网）；仅本机识别方式需要。
  const ocrLanguagesQuery = useQuery({
    queryKey: ['ocr-language-status'],
    queryFn: () => api.getOcrLanguages()
  });

  const backupQuery = useQuery({
    queryKey: ['backups'],
    queryFn: () => api.listBackups()
  });

  const dataLocationQuery = useQuery({
    queryKey: ['data-location'],
    queryFn: async () => (adapter.getDataLocation ? adapter.getDataLocation() : null),
    enabled: Boolean(adapter.getDataLocation)
  });
  const canReadDataLocation = Boolean(adapter.getDataLocation);
  const canChangeDataLocation = Boolean(adapter.changeDataLocation);
  const canOpenDataLocation = Boolean(adapter.openDataLocation);

  const zoteroQuery = useQuery({
    queryKey: ['zotero-config'],
    queryFn: () => api.getZoteroConfig()
  });

  useEffect(() => {
    if (!zoteroQuery.data) return;
    setZoteroMode(zoteroQuery.data.mode);
    setZoteroType(zoteroQuery.data.library_type);
    setZoteroId(zoteroQuery.data.library_id);
    setWebdavUrl(zoteroQuery.data.webdav_url);
    setWebdavUser(zoteroQuery.data.webdav_user);
  }, [zoteroQuery.data]);

  const zoteroPayload = (overrides: Record<string, unknown> = {}) => ({
    mode: zoteroMode,
    library_type: zoteroType,
    library_id: zoteroId,
    webdav_url: webdavUrl,
    webdav_user: webdavUser,
    ...(webdavPassword.trim() ? { webdav_password: webdavPassword.trim() } : {}),
    ...(zoteroKey.trim() ? { api_key: zoteroKey.trim() } : {}),
    ...overrides
  });

  /**
   * 保存 Zotero 配置：密钥先经桌面 IPC 加密落盘（无该能力时仍随配置请求交给 Core
   * 内存态），再按 Core 返回的 has_* 校准文件，最后清空界面上的明文输入。
   */
  const saveZoteroConfig = async (overrides: Record<string, unknown> = {}) => {
    const changes: HostSecretChange[] = [];
    if (zoteroKey.trim()) changes.push({ name: 'zotero.api_key', value: zoteroKey.trim() });
    if (webdavPassword.trim()) {
      changes.push({ name: 'zotero.webdav_password', value: webdavPassword.trim() });
    }
    // 用户名不是密钥，但常是邮箱：同样走加密落盘，不进资料目录与备份；
    // 清空输入框时同步清掉已落盘的值（旧版本存 settings 的明文行由 Core 在保存时删除）。
    if (webdavUser.trim()) {
      changes.push({ name: 'zotero.webdav_user', value: webdavUser.trim() });
    } else {
      changes.push({ name: 'zotero.webdav_user', clear: true });
    }
    await persistHostSecretChanges(adapter, changes);
    const saved = await api.updateZoteroConfig(zoteroPayload(overrides));
    await syncPersistedHostSecrets(adapter, [
      { name: 'zotero.api_key', present: saved.has_key },
      { name: 'zotero.webdav_password', present: saved.has_password },
      { name: 'zotero.webdav_user', present: Boolean(saved.webdav_user) }
    ]);
    return saved;
  };

  const saveZotero = useMutation({
    mutationFn: () => saveZoteroConfig(),
    onSuccess: () => {
      setZoteroKey('');
      setWebdavPassword('');
      void queryClient.invalidateQueries({ queryKey: ['zotero-config'] });
      notify(withSecretPersistenceNotice(adapter, 'Zotero（第三方服务）设置已保存。'));
    },
    onError: (error: Error) => notify(`Zotero（第三方服务）设置保存失败：${error.message}`)
  });

  /**
   * 保存并检查连接：个人资料库会先用 API Key 查到的数字 userID 自动校正资料库 ID。
   * 之前用户在「数字资料库 ID」里填了 1，Zotero 云端会直接 403，看起来像 Key 权限问题。
   */
  const checkZotero = useMutation({
    mutationFn: async () => {
      // 与「保存」走同一条密钥落盘路径，避免“检查连接”顺手把密钥只留在内存。
      await saveZoteroConfig();
      let result = await api.testZotero();
      let corrected = '';
      if (!result.ok && zoteroMode !== 'local' && zoteroType === 'users') {
        try {
          const diagnosis = await api.diagnoseZotero();
          const suggested = (diagnosis.suggested_library_id ?? '').trim();
          if (suggested && /^\d+$/.test(suggested) && suggested !== zoteroId) {
            await saveZoteroConfig({ library_id: suggested });
            setZoteroId(suggested);
            result = await api.testZotero();
            corrected = suggested;
          }
        } catch {
          // 查不到账户信息时保留原始失败信息。
        }
      }
      return { result, corrected };
    },
    onSuccess: ({ result, corrected }) => {
      setZoteroKey('');
      setWebdavPassword('');
      void queryClient.invalidateQueries({ queryKey: ['zotero-config'] });
      notify(
        result.ok
          ? `Zotero（第三方服务）连接成功：${result.mode}，${result.latencyMs} ms${
              corrected ? `；已按 API Key 自动校正数字资料库 ID 为 ${corrected}` : ''
            }`
          : `Zotero（第三方服务）连接失败：${result.message}`
      );
    },
    onError: (error: Error) => notify(`Zotero（第三方服务）连接失败：${error.message}`)
  });

  const zoteroItemsQuery = useQuery({
    queryKey: ['zotero-items'],
    queryFn: () => api.listZoteroItems('', 0),
    enabled: false
  });

  const openZotero = useMutation({
    mutationFn: (key: string) => api.openZoteroItem(key),
    onSuccess: (document) => {
      setZoteroDocumentId(document.id);
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      notify(`已打开 Zotero 文献：${document.name}`);
    },
    onError: (error: Error) => notify(`打开 Zotero 文献失败：${error.message}`)
  });

  const zoteroAnnotations = useMutation({
    mutationFn: (preview: boolean) =>
      preview
        ? api.previewZoteroAnnotations(zoteroDocumentId)
        : api.importZoteroAnnotations(zoteroDocumentId),
    onSuccess: (report) => {
      void queryClient.invalidateQueries({ queryKey: ['annotations'] });
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      notify(`${report.message}${report.warnings.length ? `；${report.warnings[0]}` : ''}`);
    },
    onError: (error: Error) => notify(`Zotero 批注与笔记处理失败：${error.message}`)
  });

  const snapshotZotero = useMutation({
    mutationFn: () => api.snapshotZoteroDocument(zoteroDocumentId),
    onSuccess: (document) => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      notify(`已保存本机副本：${document.name}`);
    },
    onError: (error: Error) => notify(`保存本机副本失败：${error.message}`)
  });



  const changeDataLocation = useMutation({    mutationFn: async () => {      if (!adapter.changeDataLocation) throw new Error('当前运行环境不支持更改资料位置');
      return adapter.changeDataLocation();
    },
    onSuccess: (result) => {
      notify(result.message);
    },
    onError: (error: Error) => notify(`更改资料位置失败：${error.message}`)
  });

  const diagnosticsQuery = useQuery({
    queryKey: ['diagnostics'],
    queryFn: () => api.getDiagnostics(),
    enabled: false
  });

  const diagnosticsPackagesQuery = useQuery({
    queryKey: ['diagnostics-packages'],
    queryFn: () => api.listDiagnosticsPackages()
  });

  // 诊断错误过滤：按请求 ID（如 req-12）或关键字（路由/错误码）收窄最近错误列表。
  const [diagnosticsErrorFilter, setDiagnosticsErrorFilter] = useState('');

  const maintenanceStatusQuery = useQuery({
    queryKey: ['maintenance-status'],
    queryFn: () => api.getMaintenanceStatus()
  });

  // 图片资源占用统计：与笔记彻底删除共用 ['note-asset-usage']，删除后自动刷新。
  const noteAssetUsageQuery = useQuery({
    queryKey: ['note-asset-usage'],
    queryFn: () => api.getNoteAssetUsage()
  });

  // 手动重建资源索引：后台任务 + 轮询进度，避免阻塞 UI。
  const [reindexJob, setReindexJob] = useState<NoteAssetReindexJob | null>(null);
  const [reindexError, setReindexError] = useState('');
  const startReindex = useMutation({
    mutationFn: () => api.startNoteAssetReindex(),
    onSuccess: (job) => {
      setReindexError('');
      setReindexJob(job);
      // 任务极快完成时不会再进入轮询：这里补一次完成/失败处理。
      if (job.status === 'done') {
        void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
        void queryClient.invalidateQueries({ queryKey: ['settings'] });
        notify(
          `资源索引已重建：${job.indexedFiles} 个文件、${job.indexedRefs} 条引用。`
        );
      } else if (job.status === 'error') {
        const message = job.error || '重建资源索引失败';
        setReindexError(message);
        notify(message, 'error');
      }
    },
    onError: (error: Error) => {
      setReindexError(`启动重建资源索引失败：${error.message}`);
      notify(`启动重建资源索引失败：${error.message}`, 'error');
    }
  });

  // 重建中每 650ms 轮询状态；done/error 后停止并刷新统计。
  useEffect(() => {
    if (!reindexJob || reindexJob.status !== 'running') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (): Promise<void> => {
      try {
        const job = await api.getNoteAssetReindexStatus();
        if (cancelled) return;
        setReindexJob(job);
        if (job.status === 'running') {
          timer = setTimeout(poll, 650);
          return;
        }
        if (job.status === 'done') {
          setReindexError('');
          void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
          void queryClient.invalidateQueries({ queryKey: ['settings'] });
          notify(
            `资源索引已重建：${job.indexedFiles} 个文件、${job.indexedRefs} 条引用。`
          );
        } else if (job.status === 'error') {
          const message = job.error || '重建资源索引失败';
          setReindexError(message);
          notify(message, 'error');
        }
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : '未知错误';
        setReindexError(`读取重建进度失败：${message}`);
        notify(`读取重建进度失败：${message}`, 'error');
      }
    };
    timer = setTimeout(poll, 500);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reindexJob?.status]);

  const rebuildNoteAssetIndex = (): void => {
    if (
      !appDialogs.confirm(
        '重建图片资源索引？会重新扫描所有笔记/批注内容，用于修复外部直接改数据库等造成的引用统计不一致。'
      )
    ) {
      return;
    }
    setReindexError('');
    setReindexJob(null);
    startReindex.mutate();
  };

  // 本地图片资源清理：先 dryRun 预览，确认后再正式清理。
  const [gcReport, setGcReport] = useState<NoteAssetGcReport | null>(null);
  const [gcError, setGcError] = useState('');
  const [gcBusy, setGcBusy] = useState(false);
  // 默认保护「只被已删除笔记/批注引用」的图片，避免恢复笔记后图片丢失。
  const [gcIncludeDeleted, setGcIncludeDeleted] = useState(true);

  const cleanNoteAssets = async (): Promise<void> => {
    if (gcBusy) return;
    setGcError('');
    setGcReport(null);
    setGcBusy(true);
    try {
      const includeDeleted = gcIncludeDeleted;
      const preview = await api.gcNoteAssets(true, includeDeleted);
      const confirmed = appDialogs.confirm(
        `将清理笔记/批注里插入的本地图片资源。\n\n只删除 24 小时以上、且没有被任何笔记或批注引用的文件（24 小时内的新文件会跳过）。\n\n${
          includeDeleted
            ? '已删除笔记/批注中引用的图片也会被保留（恢复笔记后图片不会丢）。'
            : '⚠ 未勾选「保留已删除笔记/批注引用的图片」：只被已删除内容引用的图片也会被清理，恢复笔记后这些图片可能缺失。'
        }\n\n可删除：${preview.deletedFiles} 个文件，可释放空间：${formatBytes(
          preview.bytesFreed
        )}。\n扫描：${preview.scannedFiles} 个文件，其中 ${preview.referencedFiles} 个仍被引用、${
          preview.skippedRecent
        } 个新文件会跳过。\n\n确认现在清理？`
      );
      if (!confirmed) return;
      const report = await api.gcNoteAssets(false, includeDeleted);
      setGcReport(report);
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      notify(
        `已清理 ${report.deletedFiles} 个未引用图片，释放 ${formatBytes(report.bytesFreed)}。`
      );
    } catch (error) {
      setGcError(error instanceof Error ? error.message : '清理未引用图片失败');
    } finally {
      setGcBusy(false);
    }
  };

  const copyDataDir = async (): Promise<void> => {
    const target = maintenanceStatusQuery.data?.data_dir;
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target);
      notify('已复制数据目录路径。');
    } catch {
      notify(`复制失败，请手动复制：${target}`);
    }
  };

  const openDataDir = (): void => {
    const target = maintenanceStatusQuery.data?.data_dir ?? '';
    if (adapter.openDataLocation) {
      void adapter.openDataLocation().then((result) => {
        notify(result.ok ? result.message : `${result.message}（${target}）`);
      });
      return;
    }
    notify(`当前运行环境不支持自动打开文件管理器，请手动打开：${target}`);
  };

  const createDiagnosticsPackage = useMutation({
    mutationFn: () => api.createDiagnosticsPackage(),
    onSuccess: (result) => {
      notify(`已生成诊断包：${result.name}`);
      void queryClient.invalidateQueries({ queryKey: ['diagnostics-packages'] });
    },
    onError: (error: Error) => notify(`生成诊断包失败：${error.message}`)
  });

  /** 复制一条错误的排障信息；复制失败时把完整文本显示出来供手动选中。 */
  const copyDiagnosticsError = async (entry: DiagnosticsErrorEntry): Promise<void> => {
    const text = diagnosticsErrorText(entry);
    const ok = await copyPlainText(text);
    notify(ok ? '已复制排障信息。' : `复制失败，请手动复制：${text}`, ok ? 'success' : 'error');
  };

  // 把资料目录里历史导入的 sha256 文件名整理成「标题-作者-期刊」。
  const renameStoredPdfs = useMutation({
    mutationFn: () => api.renameStoredPdfs(),
    onSuccess: (result) => {
      const failed =
        result.failed.length > 0
          ? `；失败 ${result.failed.length} 个（${result.failed
              .slice(0, 3)
              .map((item) => item.name)
              .join('、')}${result.failed.length > 3 ? '…' : ''}）`
          : '';
      notify(
        `PDF 文件名整理完成：重命名 ${result.renamed} 个，跳过 ${result.skipped} 个${failed}。`
      );
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (error: Error) => notify(`整理 PDF 文件名失败：${error.message}`)
  });


  // 备份任务：文件收集阶段可取消；zip 压缩期间任务会停在 zip 阶段。
  const [backupJob, setBackupJob] = useState<BackupJobRecord | null>(null);
  const backupActive =
    backupJob != null && ['queued', 'running', 'cancelling'].includes(backupJob.state);
  const backupStageLabel = (stage: string): string =>
    ({
      queued: '排队中',
      databases: '快照数据库',
      files: '收集文件',
      zip: '压缩',
      cancelling: '正在取消',
      done: '完成',
      cancelled: '已取消'
    })[stage] ?? stage;
  useEffect(() => {
    if (!backupJob || !backupActive) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next = await api.getBackupJob(backupJob.id);
          if (cancelled) return;
          if (next.state === 'done' || next.state === 'failed' || next.state === 'cancelled') {
            setBackupJob(null);
            if (next.state === 'done') {
              void queryClient.invalidateQueries({ queryKey: ['backups'] });
              notify(`备份已生成：${next.backup?.name ?? ''}`);
            } else if (next.state === 'cancelled') {
              notify('备份已取消。');
            } else {
              notify(`备份失败：${next.error?.message ?? '未知错误'}`, 'error');
            }
          } else {
            setBackupJob(next);
          }
        } catch (error) {
          if (cancelled) return;
          setBackupJob(null);
          notify(
            `备份任务状态读取失败：${error instanceof Error ? error.message : String(error)}`,
            'error'
          );
        }
      })();
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [backupJob, backupActive, api, queryClient, notify]);

  const startBackup = async (): Promise<void> => {
    try {
      const { jobId } = await api.startBackupJob(false);
      setBackupJob({
        id: jobId,
        state: 'queued',
        progress: 0,
        stage: 'queued',
        startedAt: new Date().toISOString()
      });
    } catch (error) {
      notify(
        `备份启动失败：${error instanceof Error ? error.message : String(error)}`,
        'error'
      );
    }
  };

  const cancelBackup = async (): Promise<void> => {
    if (!backupJob) return;
    try {
      setBackupJob(await api.cancelBackupJob(backupJob.id));
    } catch (error) {
      notify(
        `取消备份失败：${error instanceof Error ? error.message : String(error)}`,
        'error'
      );
    }
  };

  const verifyBackup = useMutation({
    mutationFn: (name: string) => api.verifyBackup(name),
    onSuccess: (result) =>
      notify(
        `备份校验：${result.name}，${result.entries} 个条目，数据库 ${result.integrity}`
      ),
    onError: (error: Error) => notify(`备份校验失败：${error.message}`)
  });

  const restoreBackup = useMutation({
    mutationFn: (name: string) => api.restoreBackup(name),
    onSuccess: (result) =>
      notify(
        `已准备恢复 ${result.pending.backup}：请完全退出并重新启动应用后生效。`
      ),
    onError: (error: Error) => notify(`恢复准备失败：${error.message}`)
  });

  useEffect(() => {
    if (!parsingQuery.data) return;
    setAutoOcr(parsingQuery.data.auto_ocr);
    setParsingMode(parsingQuery.data.mode);
    setMineruOnlineModel(parsingQuery.data.mineru_online_model);
    setAllowRemoteParsing(parsingQuery.data.allow_remote);
    setRegionDeepseekOcr(Boolean(parsingQuery.data.region_deepseek_ocr));
  }, [parsingQuery.data]);

  const saveParsing = useMutation({
    mutationFn: async () => {
      // MinerU Token 与其它密钥同一条链路：先经宿主加密落盘，再交给 Core 配置路由；
      // 保存成功后按 Core 的 has_key 校准加密文件，避免重启注入旧 Token。
      const changes: HostSecretChange[] = [];
      if (parsingKey.trim()) {
        changes.push({ name: 'parsing.service_key', value: parsingKey.trim() });
      }
      if (clearParsingKey) changes.push({ name: 'parsing.service_key', clear: true });
      await persistHostSecretChanges(adapter, changes);
      const saved = await api.updateParsingConfig({
        mode: parsingMode,
        mineru_online_model: mineruOnlineModel,
        allow_remote: allowRemoteParsing,
        auto_ocr: autoOcr,
        region_deepseek_ocr: regionDeepseekOcr,
        ...(parsingKey.trim() ? { service_key: parsingKey.trim() } : {}),
        ...(clearParsingKey ? { clear_service_key: true } : {})
      });
      await syncPersistedHostSecrets(adapter, [
        { name: 'parsing.service_key', present: Boolean(saved.has_key) }
      ]);
      return saved;
    },
    onSuccess: () => {
      setParsingKey('');
      setClearParsingKey(false);
      setParsingCheckMessage('');
      void queryClient.invalidateQueries({ queryKey: ['parsing-config'] });
      notify(withSecretPersistenceNotice(adapter, '识别设置已保存。'));
    },
    onError: (error: Error) => notify(`识别设置保存失败：${error.message}`)
  });

  const checkParsing = useMutation({
    mutationFn: () => api.checkParsing(),
    onSuccess: (result) => {
      setParsingCheckMessage(`${result.ok ? '可用' : '不可用'}：${result.message}`);
    },
    onError: (error: Error) => setParsingCheckMessage(`自检失败：${error.message}`)
  });

  // 语言选择与 parsing.ocr_langs 同步；旧配置没有该字段时默认 eng+chi_sim。
  useEffect(() => {
    if (!parsingQuery.data) return;
    const saved = parsingQuery.data.ocr_langs;
    setOcrLangs(Array.isArray(saved) && saved.length > 0 ? saved : DEFAULT_OCR_LANGS);
  }, [parsingQuery.data]);

  const ocrPollRef = useRef<number | null>(null);
  const stopOcrPolling = (): void => {
    if (ocrPollRef.current !== null) {
      window.clearInterval(ocrPollRef.current);
      ocrPollRef.current = null;
    }
  };
  // 卸载时清掉轮询，避免设置页关闭后还继续请求。
  useEffect(() => stopOcrPolling, []);

  const finishOcrDownload = (): void => {
    stopOcrPolling();
    setOcrDownloading(false);
    void queryClient.invalidateQueries({ queryKey: ['ocr-language-status'] });
  };

  const beginOcrPolling = (): void => {
    stopOcrPolling();
    setOcrDownloading(true);
    ocrPollRef.current = window.setInterval(() => {
      void api
        .getOcrLanguages()
        .then((status) => {
          queryClient.setQueryData(['ocr-language-status'], status);
          const job = status.job;
          if (job?.running) {
            setOcrLanguageMessage(`正在下载语言包：${job.done}/${job.total}`);
            return;
          }
          finishOcrDownload();
          if (job?.error) {
            setOcrLanguageMessage(
              `下载未完成：${job.error}（已下载的语言包会保留，可重试）`
            );
          } else {
            setOcrLanguageMessage('语言包下载完成。');
          }
        })
        .catch((error: unknown) => {
          finishOcrDownload();
          setOcrLanguageMessage(
            `下载状态查询失败：${error instanceof Error ? error.message : '未知错误'}`
          );
        });
    }, 1500);
  };

  // 打开设置时如果后台仍在下（例如下载中关闭又打开），继续显示进度。
  useEffect(() => {
    const job = ocrLanguagesQuery.data?.job;
    if (job?.running) {
      beginOcrPolling();
    } else if (job?.error) {
      setOcrLanguageMessage(`上次下载未完成：${job.error}（已下载的语言包会保留）`);
    }
    // 只在“是否正在跑/识别方式”变化时触发，避免每次轮询都重启定时器。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ocrLanguagesQuery.data?.job?.running]);

  const saveOcrLanguages = useMutation({
    mutationFn: () => api.updateParsingConfig({ ocr_langs: ocrLangs }),
    onSuccess: (config) => {
      queryClient.setQueryData(['parsing-config'], config);
      void queryClient.invalidateQueries({ queryKey: ['parsing-config'] });
      notify('语言选择已保存；下次识别会使用这些语言。');
    },
    onError: (error: Error) => notify(`保存语言选择失败：${error.message}`, 'error')
  });

  const downloadOcrLanguages = useMutation({
    mutationFn: (codes: string[]) => api.downloadOcrLanguages(codes),
    onMutate: () => setOcrLanguageMessage(''),
    onSuccess: (status) => {
      queryClient.setQueryData(['ocr-language-status'], status);
      const job = status.job;
      if (job && !job.running) {
        finishOcrDownload();
        setOcrLanguageMessage(
          job.error ? `下载未完成：${job.error}（已下载的语言包会保留，可重试）` : '语言包下载完成。'
        );
        return;
      }
      beginOcrPolling();
    },
    onError: (error: Error) => {
      finishOcrDownload();
      setOcrLanguageMessage(
        `下载失败：${error.message}（已下载的语言包会保留，可重试）`
      );
    }
  });

  const ocrPacks = ocrLanguagesQuery.data?.packs ?? [];
  const ocrPackByCode = new Map(ocrPacks.map((pack) => [pack.code, pack]));
  const ocrMissingCodes = ocrPacks
    .filter((pack) => ocrLangs.includes(pack.code) && !pack.installed)
    .map((pack) => pack.code);
  const ocrSelectedAllInstalled =
    ocrLangs.length > 0 && ocrLangs.every((code) => ocrPackByCode.get(code)?.installed);



  const migrate = useMutation({
    mutationFn: () => api.migrateLegacy(legacyPath.trim()),
    onSuccess: (report) => {
      const r = report as {
        documents?: number;
        chunks?: number;
        annotations?: number;
        notes?: number;
        settings?: number;
        pageEdits?: number;
        navigation?: number;
        pageMasks?: number;
        structures?: number;
        noteAssets?: number;
        backupPath?: string;
        skippedDocuments?: number;
        noteAssetsMissing?: number;
        warnings?: string[];
      };
      setMigration(
        `迁移完成：文档 ${r.documents ?? 0}、片段 ${r.chunks ?? 0}、批注 ${r.annotations ?? 0}、` +
          `笔记 ${r.notes ?? 0}、设置 ${r.settings ?? 0}、页面编辑 ${r.pageEdits ?? 0}、导航 ${r.navigation ?? 0}、` +
          `页面遮罩 ${r.pageMasks ?? 0}、结构 ${r.structures ?? 0}、笔记图片/附件 ${r.noteAssets ?? 0}。` +
          (r.backupPath ? ` 迁移前备份：${r.backupPath}。` : '') +
          (r.skippedDocuments ? ` 跳过 ${r.skippedDocuments} 个找不到 PDF 的文档。` : '') +
          (r.noteAssetsMissing
            ? ` 有 ${r.noteAssetsMissing} 个笔记图片/附件在旧目录里找不到。`
            : '') +
          (r.warnings?.length ? ` 提示：${r.warnings.join('；')}` : '')
      );
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (error: Error) => setMigration(`迁移失败：${error.message}`)
  });

  // 诊断错误：按 requestId / 关键字过滤后再渲染；复制按钮带出 requestId 便于对照日志。
  const diagnosticsReportView = diagnosticsQuery.data as DiagnosticsReportView | undefined;
  const diagnosticsErrorEntries: DiagnosticsErrorEntry[] = (
    diagnosticsQuery.data?.recentErrors ?? []
  ) as DiagnosticsErrorEntry[];
  const filteredDiagnosticsErrors = diagnosticsErrorEntries.filter((entry) =>
    matchesDiagnosticsErrorFilter(entry, diagnosticsErrorFilter)
  );

  return (
    <div
      className="kr-settings-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        backdropStartRef.current =
          event.target === event.currentTarget
            ? { x: event.clientX, y: event.clientY }
            : null;
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const start = backdropStartRef.current;
        backdropStartRef.current = null;
        if (!start) return;
        const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
        if (moved <= 4) onBack();
      }}
    >
      <div
        className="kr-settings"
        ref={settingsRef}
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onClick={(event) => event.stopPropagation()}
      >
      <header className="kr-reader__bar">
        <span className="kr-reader__title">设置</span>
        <span className="kr-settings__bar-note">
          配置相应服务后，使用相关功能时会将相关内容发送至相应服务。
        </span>
        <button
          ref={closeButtonRef}
          type="button"
          className="kr-settings__close"
          aria-label="关闭设置"
          onClick={onBack}
        >
          ×
        </button>
      </header>

      <SettingsSectionsNav
        initialSection={initialSettingsTarget}
        contentRef={settingsContentRef}
        activeSectionRef={activeSettingsSectionRef}
        onSectionChange={handleSectionChange}
      />

      <div className="kr-settings__content" ref={settingsContentRef}>

      <section className="kr-settings__section">
        <SectionHeading title="PDF 与文字识别" />
        <p className="kr-muted">
          整页识别方式影响整本 OCR；选区识别影响框选批注 / 框选提问。两者使用独立的引擎，下面分别选择。
        </p>
        <details className="kr-settings__details">
          <summary>识别方式与数据去向说明</summary>
          <div className="kr-settings__details-body">
            <p>
              整页识别默认本机 Tesseract 离线识别；也可选择 MinerU 外部解析（在线精准解析 / 轻量解析，把单页 PDF 上传到 mineru.net）、使用「模型服务」里绑定的整页识别视觉模型，或使用 DeepSeek OCR（复用「模型服务」里的 DeepSeek API Key，把页面渲染图发送到已配置的 DeepSeek 服务）。
            </p>
            <p>
              选区识别（框选批注 / 框选提问）默认使用「模型服务 → 用途分配 → 选区识别」绑定的视觉模型，未绑定或选择 DeepSeek OCR 时按下面的设置；MinerU 不参与选区识别。两种识别都可能把页面图像或文字发送到对应服务，只有在你选择远端方式时才联网。
            </p>
          </div>
        </details>
        <div className="kr-settings__model-usage">
          <p>
            <strong>OCR 结果可能用于：</strong>
            读取无文本层扫描页的内容；把引用与批注定位到扫描页的具体文字行；
            生成目录时提供标题和章节判断所需的文字行框。
          </p>
        </div>
        <label>
          <span>识别方式</span>
          <select
            value={parsingMode}
            onChange={(event) =>
              setParsingMode(
                event.target.value as
                  | 'local'
                  | 'mineru_online'
                  | 'mineru_agent'
                  | 'provider_vision'
                  | 'deepseek_ocr'
              )
            }
          >
            <option value="local">本机 Tesseract（离线）</option>
            <option value="mineru_online">MinerU 在线精准解析</option>
            <option value="mineru_agent">MinerU 轻量解析</option>
            <option value="provider_vision">模型视觉识别（使用模型服务）</option>
            <option value="deepseek_ocr">DeepSeek OCR（复用模型服务的 DeepSeek Key）</option>
          </select>
        </label>
        {parsingMode === 'provider_vision' ? (
          <p className="kr-muted">
            选择该方式后，识别整页时会把页面图像发送到「模型服务 → 用途分配 → 图片识别」绑定的视觉模型；
            不需要 mineru.net 的 Token。结果只有整页文字（没有行框），版式视图会退回按内容块覆盖。
          </p>
        ) : null}
        {parsingMode === 'deepseek_ocr' ? (
          <p className="kr-muted">
            选择该方式后，识别整页时会把页面渲染图发送到你已配置的 DeepSeek 服务
            （api.deepseek.com 的 /v1/tools/ocr 接口），不需要 mineru.net 的 Token；
            API Key 复用「设置 → 模型服务」里的 DeepSeek 服务商，不需要另外填写。
            结果只有整页文字（没有行框），版式视图会退回按内容块覆盖。
          </p>
        ) : null}
        {parsingMode === 'mineru_online' || parsingMode === 'mineru_agent' ? (
          <>
            <p className="kr-muted">
              {parsingMode === 'mineru_online'
                ? 'MinerU 在线精准解析会把每页渲染成单页 PDF 上传到 mineru.net，需要 API Token。'
                : 'MinerU 轻量解析会把每页渲染成单页 PDF 上传到 mineru.net，无需 Token。'}
            </p>
            <label className="kr-settings__check">
              <input
                type="checkbox"
                checked={allowRemoteParsing}
                onChange={(event) => setAllowRemoteParsing(event.target.checked)}
              />
              允许向 mineru.net 发送页面图像
            </label>
            {parsingMode === 'mineru_online' ? (
              <>
                <label>
                  <span>在线模型</span>
                  <select
                    value={mineruOnlineModel}
                    onChange={(event) =>
                      setMineruOnlineModel(event.target.value as 'vlm' | 'pipeline')
                    }
                  >
                    <option value="vlm">VLM 视觉模型</option>
                    <option value="pipeline">Pipeline 流水线</option>
                  </select>
                </label>
                <label>
                  <span>MinerU API Token</span>
                  <input
                    type="password"
                    value={parsingKey}
                    onChange={(event) => setParsingKey(event.target.value)}
                    placeholder={parsingQuery.data?.has_key ? '已保存，留空保留' : '只存本机'}
                  />
                </label>
                {parsingQuery.data?.has_key ? (
                  <label className="kr-settings__check">
                    <input
                      type="checkbox"
                      checked={clearParsingKey}
                      onChange={(event) => setClearParsingKey(event.target.checked)}
                    />
                    清除已保存的 Token
                  </label>
                ) : null}
              </>
            ) : null}
          </>
        ) : null}
        <label>
          <span>选区识别</span>
          <select
            value={regionDeepseekOcr ? 'deepseek' : 'auto'}
            onChange={(event) => setRegionDeepseekOcr(event.target.value === 'deepseek')}
          >
            <option value="auto">
              自动：优先「用途分配 → 选区识别」的视觉模型，未绑定时本机 Tesseract
            </option>
            <option value="deepseek">DeepSeek OCR：复用 DeepSeek Key，不使用视觉模型</option>
          </select>
        </label>
        <label className="kr-settings__check">
          <input
            type="checkbox"
            checked={autoOcr}
            onChange={(event) => setAutoOcr(event.target.checked)}
          />
          空文本页自动 OCR（预留；当前版本不会自动触发）
        </label>
        <div className="kr-settings__actions">
          <button
            type="button"
            onClick={() => saveParsing.mutate()}
            disabled={saveParsing.isPending}
          >
            {saveParsing.isPending ? '保存中…' : '保存识别设置'}
          </button>
          <button
            type="button"
            className="kr-secondary"
            onClick={() => checkParsing.mutate()}
            disabled={checkParsing.isPending || saveParsing.isPending}
          >
            {checkParsing.isPending ? '检查中…' : '检查识别配置'}
          </button>
        </div>
        {parsingCheckMessage ? (
          <p className="kr-muted" role="status">
            {parsingCheckMessage}
          </p>
        ) : null}

        {parsingMode === 'local' ? (
          <>
          <div className="kr-settings__model-usage">
            <SectionHeading
              title="本机 OCR 语言包"
              hint="本机 Tesseract 需要语言数据才能识别。语言包来自开源项目 tessdata_fast（Apache-2.0），只有点「下载所选语言包」才会联网下载。下载会先请求 GitHub 官方 api.github.com 的元数据，再从 raw.githubusercontent.com 获取模型（不可达时回退 api.github.com）；GitHub 可见你的 IP、请求时间、User-Agent 与所选语言代码，但不上传文献、页面图像或笔记。模型保存在本机资料目录的 ocr-tessdata/，首次 OCR 后引擎还可能在同一目录下另写一份缓存，不随安装包分发；未安装的语言不能用于识别。"
            />
            <p className="kr-muted">
              语言包不随安装包分发；只有点「下载所选语言包」才会联网，主进程先访问 api.github.com 取元数据，再从 raw.githubusercontent.com 下载（不可达时回退 api.github.com），会向 GitHub 暴露 IP、请求时间与所选语言代码。模型保存在本机资料目录的 ocr-tessdata/，首次 OCR 后引擎还可能在此目录下另写一份缓存；不上传文献或笔记。
              来源 tesseract-ocr/tessdata_fast（Apache-2.0）。
            </p>
            {ocrLanguagesQuery.isLoading ? (
              <p className="kr-muted">正在读取语言包状态…</p>
            ) : ocrLanguagesQuery.isError ? (
              <p className="kr-page-error">
                读取语言包状态失败：{ocrLanguagesQuery.error.message}
              </p>
            ) : (
              <>
                <p className="kr-muted">
                  来源：
                  <a
                    href="https://github.com/tesseract-ocr/tessdata_fast"
                    target="_blank"
                    rel="noreferrer"
                  >
                    tesseract-ocr/tessdata_fast
                  </a>
                  （Apache-2.0）；下载与校验目录：
                  {ocrLanguagesQuery.data?.dataDir || '本机数据目录'}
                </p>
                {ocrPacks.length === 0 ? (
                  <p className="kr-muted">接口没有返回可用语言包目录。</p>
                ) : (
                  <div className="kr-settings__actions" style={{ display: 'grid', gap: 6 }}>
                    {ocrPacks.map((pack) => (
                      <label className="kr-settings__check" key={pack.code}>
                        <input
                          type="checkbox"
                          checked={ocrLangs.includes(pack.code)}
                          disabled={ocrDownloading}
                          onChange={(event) =>
                            setOcrLangs((current) =>
                              event.target.checked
                                ? [...new Set([...current, pack.code])]
                                : current.filter((code) => code !== pack.code)
                            )
                          }
                        />
                        <span>
                          {pack.label || pack.code}（{pack.code}）·{' '}
                          {pack.installed
                            ? `已安装${pack.bytes ? ` · ${(pack.bytes / 1024 / 1024).toFixed(1)} MB` : ''}`
                            : '未安装'}
                          {' '}· {pack.source || 'tessdata_fast'} · {pack.license || 'Apache-2.0'}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                <div className="kr-settings__actions">
                  <button
                    type="button"
                    onClick={() => saveOcrLanguages.mutate()}
                    disabled={
                      ocrLangs.length === 0 ||
                      saveOcrLanguages.isPending ||
                      ocrDownloading
                    }
                  >
                    {saveOcrLanguages.isPending ? '保存中…' : '保存语言选择'}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadOcrLanguages.mutate(ocrMissingCodes)}
                    disabled={
                      ocrLangs.length === 0 ||
                      ocrMissingCodes.length === 0 ||
                      ocrDownloading ||
                      downloadOcrLanguages.isPending
                    }
                  >
                    {ocrDownloading ? '下载中…' : '下载所选语言包'}
                  </button>
                </div>
                {ocrLangs.length === 0 ? (
                  <p className="kr-muted">请至少选择 1 种识别语言。</p>
                ) : null}
                {ocrSelectedAllInstalled && ocrPacks.length > 0 ? (
                  <p className="kr-muted">
                    所选语言包都已安装，无需重复下载；可直接保存语言选择。
                  </p>
                ) : null}
                {ocrDownloading && ocrLanguagesQuery.data?.job ? (
                  <p className="kr-muted" role="status">
                    正在下载语言包：{ocrLanguagesQuery.data.job.done}/
                    {ocrLanguagesQuery.data.job.total}
                  </p>
                ) : null}
                {ocrLanguageMessage ? (
                  <p className="kr-muted" role="status">
                    {ocrLanguageMessage}
                  </p>
                ) : null}
              </>
            )}
          </div>
          </>
        ) : null}
      </section>

      {isSectionMounted("模型服务") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="模型服务"
          hint="统一配置模型服务商与其模型，并按用途分配：对话（Agent 计算/问答）、翻译、图片识别、语音。密钥只保存在本机加密文件，不写进资料目录，界面不回显。"
        />
        <ProviderSettingsPanel adapter={adapter} />
      </section>
      ) : null}

      {isSectionMounted("联网搜索") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="联网搜索"
          hint="可选：给问答/研究助手接一个搜索服务（DeepSeek Search/Fetch 或 Tavily）。检索结果会带锚点，回答按句引用；未启用时完全不会联网。DeepSeek 直接复用「模型服务」中的 DeepSeek API Key，服务地址固定，无需另填。"
        />
        <WebSearchSettingsPanel api={api} adapter={adapter} />
      </section>
      ) : null}

      {isSectionMounted("AI 助手") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="AI 助手"
          hint="应用内助手为内置助手（PI）；其他 AI 应用（MCP）收在下方「其他方式」里，需要时再展开。"
        />
        <div className="kr-agent-settings">
          <PiSettingsPanel adapter={adapter} />
          <details className="kr-agent-compare">
            <summary>其他方式（其他 AI 应用，MCP）</summary>
            <p className="kr-muted">聊天在对方应用里进行，只通过 MCP 调用勘读工具；对方原生工具不受勘读控制，数据风险见下方说明。</p>
            <div className="kr-agent-settings">
              <McpAccessCard adapter={adapter} onOpenMcpConfig={() => requestOpenAgentMcpConfig()} />
            </div>
          </details>
        </div>
      </section>
      ) : null}

      {isSectionMounted("Word 集成") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="Word 集成"
          experimental
          hint="本机宏模板（VBA，实验性）默认不安装；只有你在本页明确启用后，才会写入 Word 的启动目录并在应用启动时同步更新。"
        />
        <WordAddinSettingsPanel adapter={adapter} />
      </section>
      ) : null}

      {isSectionMounted("使用引导") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="使用引导"
          hint="首次启动时展示的入门说明：导入、阅读与外部服务。"
        />
        <p className="kr-muted">可随时重新查看「欢迎使用勘读」引导页。</p>
        <div className="kr-settings__actions">
          <button type="button" onClick={onShowGuide} disabled={!onShowGuide}>
            重新查看使用引导
          </button>
        </div>
      </section>
      ) : null}

      {isSectionMounted("资料位置") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="资料位置"
          hint={
            canChangeDataLocation
              ? '文献、批注、笔记和索引都保存在这里。更改位置采用「复制」方式：资料复制到新文件夹并重启应用。'
              : '资料目录由当前宿主管理；本项目不在此处提供迁移操作。'
          }
        />
        {canReadDataLocation ? (
          <p className="kr-muted">
            当前：<code>{dataLocationQuery.data ?? '读取中…'}</code>
          </p>
        ) : (
          <p className="kr-muted">当前运行环境不提供资料位置信息，资料目录由宿主管理。</p>
        )}
        {canChangeDataLocation ? (
          <>
            <p className="kr-muted">修改资料保存位置。</p>
            <p className="kr-muted">原目录文件不会自动删除，确认新位置正常后可自行清理。</p>
            <div className="kr-settings__actions">
              <button
                type="button"
                onClick={() => {
                  if (
                    appDialogs.confirm(
                      '更改资料位置会复制当前全部资料到新文件夹，然后重启应用。原目录文件会保留，作为迁移期间的安全备份；确认新位置正常后可自行删除。确定继续？'
                    )
                  ) {
                    changeDataLocation.mutate();
                  }
                }}
                disabled={changeDataLocation.isPending}
              >
                {changeDataLocation.isPending ? '准备中…' : '更改资料位置'}
              </button>
            </div>
          </>
        ) : (
          <p className="kr-muted">
            当前运行环境不支持更改资料位置；如需迁移，请使用宿主提供的资料管理功能。
          </p>
        )}
      </section>
      ) : null}

      {isSectionMounted("数据备份") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="数据备份"
          hint="备份使用 SQLite 一致性快照，再打包数据库、PDF 与用户文件；不递归包含旧备份和诊断目录，默认不含日志。备份文件是不加密的压缩包，请存放在受保护的位置。"
        />
        <p className="kr-muted">创建、校验或恢复本机备份。</p>
        <div className="kr-settings__actions">
          {backupActive ? (
            <>
              <span className="kr-muted" role="status">
                备份中… {backupJob?.progress ?? 0}%（{backupStageLabel(backupJob?.stage ?? '')}
                {backupJob?.filesTotal
                  ? `，文件 ${backupJob.filesDone ?? 0}/${backupJob.filesTotal}`
                  : ''}
                ）
              </span>
              <button
                type="button"
                onClick={() => void cancelBackup()}
                disabled={backupJob?.state === 'cancelling'}
              >
                {backupJob?.state === 'cancelling' ? '正在取消…' : '取消备份'}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => void startBackup()}>
              立即备份
            </button>
          )}
        </div>
        {backupQuery.data && backupQuery.data.length > 0 ? (
          <ul className="kr-settings__backups">
            {backupQuery.data.slice(0, 10).map((item) => (
              <li key={item.name}>
                {item.name} · {(item.sizeBytes / 1024 / 1024).toFixed(1)} MB
                <button
                  type="button"
                  onClick={() => verifyBackup.mutate(item.name)}
                  disabled={verifyBackup.isPending}
                >
                  校验
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      appDialogs.confirm(
                        `将在下次启动时用 ${item.name} 覆盖当前数据；旧数据会保留在 .pre-restore-*。继续？`
                      )
                    ) {
                      restoreBackup.mutate(item.name);
                    }
                  }}
                  disabled={restoreBackup.isPending}
                >
                  恢复
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="kr-muted">还没有备份。</p>
        )}
      </section>
      ) : null}

      {isSectionMounted("Zotero（第三方服务）连接") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="Zotero（第三方服务）连接"
          hint="本机模式读取 Zotero（第三方服务）桌面端的本地 API；云端模式读取 api.zotero.org。云端/WebDAV 由对应服务提供，使用即需遵守其服务条款与隐私政策。"
        />
        <p className="kr-muted">配置 Zotero（第三方服务）连接方式与资料库。</p>
        <label>
          <span>连接方式</span>
          <select
            value={zoteroMode}
            onChange={(event) =>
              setZoteroMode(event.target.value as 'local' | 'cloud' | 'webdav')
            }
          >
            <option value="local">本机 Zotero（第三方服务）</option>
            <option value="cloud">Zotero（第三方服务）云端</option>
            <option value="webdav">Zotero（第三方服务）云端 + WebDAV 附件</option>
          </select>
        </label>
        {zoteroMode !== 'local' ? (
          <p className="kr-muted">云端模式会向 api.zotero.org 发送连接信息与读取请求；WebDAV 模式下附件请求会发送到所填地址。</p>
        ) : null}
        {zoteroMode === 'cloud' || zoteroMode === 'webdav' ? (
          <>
            <label>
              <span>资料库类型</span>
              <select
                value={zoteroType}
                onChange={(event) => setZoteroType(event.target.value as 'users' | 'groups')}
              >
                <option value="users">个人资料库</option>
                <option value="groups">群组资料库</option>
              </select>
            </label>
            <label>
              <span>数字资料库 ID</span>
              <input
                value={zoteroId}
                onChange={(event) => setZoteroId(event.target.value)}
                placeholder="例如 1234567"
              />
            </label>
            <p className="kr-muted">
              个人资料库要填 API Key 对应的数字 userID（在 zotero.org/settings/keys 页面查看，不是 1）；
              不确定时直接点「检查连接」，会按 API Key 自动校正。
            </p>
            <label>
              <span>Zotero（第三方服务）API Key</span>
              <input
                type="password"
                value={zoteroKey}
                onChange={(event) => setZoteroKey(event.target.value)}
                placeholder={zoteroQuery.data?.has_key ? '已保存，留空保留' : '只存本机'}
              />
            </label>
            <p className="kr-muted">
              Zotero（第三方服务）云端用 API Key 认证，不需要账号密码；Key 决定所属账号与可读资料库。
            </p>
          </>
        ) : null}
        {zoteroMode === 'webdav' ? (
          <>
            <label>
              <span>WebDAV 地址</span>
              <input
                value={webdavUrl}
                onChange={(event) => setWebdavUrl(event.target.value)}
                placeholder="https://dav.jianguoyun.com/dav/zotero"
              />
            </label>
            {zoteroQuery.data?.webdav_url_invalid ? (
              <p className="kr-muted">
                当前保存的 WebDAV 地址无效（不能包含账号密码、? 或 #），请重新填写后保存。
              </p>
            ) : null}
            <label>
              <span>WebDAV 账号</span>
              <input
                value={webdavUser}
                onChange={(event) => setWebdavUser(event.target.value)}
              />
            </label>
            <label>
              <span>WebDAV 应用密码</span>
              <input
                type="password"
                value={webdavPassword}
                onChange={(event) => setWebdavPassword(event.target.value)}
                placeholder={zoteroQuery.data?.has_password ? '已保存，留空保留' : '只存本机'}
              />
            </label>
          </>
        ) : null}
        <div className="kr-settings__actions">
          <button type="button" onClick={() => saveZotero.mutate()} disabled={saveZotero.isPending}>
            {saveZotero.isPending ? '保存中…' : '保存 Zotero（第三方服务）设置'}
          </button>
          <button
            type="button"
            className="kr-secondary"
            onClick={() => checkZotero.mutate()}
            disabled={saveZotero.isPending || checkZotero.isPending}
          >
            {saveZotero.isPending || checkZotero.isPending ? '测试中…' : '检查连接'}
          </button>
        </div>
        {zoteroDocumentId ? (
          <>
            <div className="kr-settings__actions">
              <button
                type="button"
                className="kr-secondary"
                onClick={() => zoteroAnnotations.mutate(true)}
                disabled={zoteroAnnotations.isPending}
              >
                预览 Zotero 批注与笔记
              </button>
              <button
                type="button"
                onClick={() => zoteroAnnotations.mutate(false)}
                disabled={zoteroAnnotations.isPending}
              >
                导入 Zotero 批注与笔记
              </button>
              <button
                type="button"
                className="kr-secondary"
                onClick={() => snapshotZotero.mutate()}
                disabled={snapshotZotero.isPending}
              >
                {snapshotZotero.isPending ? '保存中…' : '保存本机副本'}
              </button>
            </div>
            <p className="kr-muted">
              预览会分别列出将导入的批注条数与整篇文献笔记（Zotero 笔记）条数；重复导入同一条不会重复写入。
            </p>
          </>
        ) : null}
      </section>
      ) : null}


      <ShortcutSettingsPanel api={api} />

      {isSectionMounted("诊断与维护") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="诊断与维护"
          hint="检查数据库完整性、文件缺失、数据量；报告不包含密钥或文档正文。"
        />
        <p className="kr-muted">
          生成诊断报告；或导出诊断包（zip：脱敏诊断报告 + 最近错误日志，不含 PDF、正文或密钥）。
        </p>
        {maintenanceStatusQuery.data ? (
          <ul className="kr-settings__backups">
            <li>
              版本：{maintenanceStatusQuery.data.version}（{maintenanceStatusQuery.data.platform}）
            </li>
            <li>数据目录：{maintenanceStatusQuery.data.data_dir}</li>
            <li>
              数据库：{(maintenanceStatusQuery.data.database_bytes / 1024 / 1024).toFixed(1)} MB；
              日志：{(maintenanceStatusQuery.data.log_bytes / 1024).toFixed(0)} KB
            </li>
            <li>
              诊断包：{maintenanceStatusQuery.data.diagnostics_count} 个；备份：
              {maintenanceStatusQuery.data.backups_count} 个
              {maintenanceStatusQuery.data.last_backup
                ? `（最近：${maintenanceStatusQuery.data.last_backup}）`
                : ''}
            </li>
            <li>
              运行时长：{maintenanceStatusQuery.data.uptime_seconds ?? 0} 秒；core PID：
              {maintenanceStatusQuery.data.core_pid ?? '未提供'}
              （启动时会清理能确认身份的遗留 core；运行期间不做常驻守护）
            </li>
          </ul>
        ) : null}
        <div className="kr-settings__actions">
          <button
            type="button"
            onClick={() => void diagnosticsQuery.refetch()}
            disabled={diagnosticsQuery.isFetching}
          >
            {diagnosticsQuery.isFetching ? '检查中…' : '生成诊断报告'}
          </button>
          <button
            type="button"
            onClick={() => createDiagnosticsPackage.mutate()}
            disabled={createDiagnosticsPackage.isPending}
          >
            {createDiagnosticsPackage.isPending ? '导出中…' : '导出诊断包'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (
                appDialogs.confirm(
                  '按题录重命名资料目录中的 PDF 副本？只改文件名，不改内容与题录。'
                )
              ) {
                renameStoredPdfs.mutate();
              }
            }}
            disabled={renameStoredPdfs.isPending}
          >
            {renameStoredPdfs.isPending ? '整理中…' : '按题录重命名 PDF'}
          </button>
          <button type="button" onClick={() => void copyDataDir()}>
            复制数据目录
          </button>
          <button
            type="button"
            onClick={openDataDir}
            disabled={!canOpenDataLocation}
            title={
              canOpenDataLocation ? undefined : '当前运行环境不支持自动打开文件管理器'
            }
          >
            打开数据目录
          </button>
        </div>
        <details className="kr-settings__details">
          <summary>图片资源占用与清理</summary>
          <div className="kr-settings__details-body">
            {noteAssetUsageQuery.isLoading ? (
              <p className="kr-muted">正在统计图片资源…</p>
            ) : noteAssetUsageQuery.isError ? (
              <p className="kr-page-error" role="alert">
                读取图片资源统计失败：
                {noteAssetUsageQuery.error instanceof Error
                  ? noteAssetUsageQuery.error.message
                  : '未知错误'}
                <button
                  type="button"
                  className="kr-link-button"
                  onClick={() => void noteAssetUsageQuery.refetch()}
                >
                  重试
                </button>
              </p>
            ) : noteAssetUsageQuery.data ? (
              <>
                <ul className="kr-settings__backups" aria-label="图片资源占用">
                  <li>
                    文件数：{noteAssetUsageQuery.data.fileCount} 个；总占用：
                    {formatBytes(noteAssetUsageQuery.data.totalBytes)}
                  </li>
                  <li>
                    仍被引用（未删除内容）：
                    {noteAssetUsageQuery.data.activeReferencedFiles ?? 0} 个；仅被已删除内容引用：
                    {noteAssetUsageQuery.data.deletedReferencedFiles ?? 0} 个
                  </li>
                  <li>
                    孤儿：{noteAssetUsageQuery.data.orphanFiles} 个；上次清理：
                    {noteAssetUsageQuery.data.lastGcAt
                      ? new Date(noteAssetUsageQuery.data.lastGcAt).toLocaleString()
                      : '从未清理'}
                  </li>
                  <li>
                    资源索引：
                    {noteAssetUsageQuery.data.indexedAt
                      ? new Date(noteAssetUsageQuery.data.indexedAt).toLocaleString()
                      : '未记录'}
                    （文件 {noteAssetUsageQuery.data.indexedFiles ?? 0} 个、引用{' '}
                    {noteAssetUsageQuery.data.indexedRefs ?? 0} 条）
                  </li>
                </ul>
                <p className="kr-muted">
                  共享图片只要仍有任一未删除笔记/批注引用就不会被清理。「仅被已删除内容引用」默认保留；需文件超过
                  24 小时，并在清理时取消「保留已删除内容引用」才会删除。
                </p>
                <p className="kr-muted">
                  资源索引时间/文件数/引用条数是上次迁移或重建时的快照；当前实时数量以文件数、被引用、孤儿为准。
                </p>
              </>
            ) : null}
            <div className="kr-settings__actions">
              <button
                type="button"
                onClick={() => void noteAssetUsageQuery.refetch()}
                disabled={noteAssetUsageQuery.isFetching}
                title="重新统计本地笔记图片资源占用与孤儿数量"
              >
                {noteAssetUsageQuery.isFetching ? '刷新中…' : '刷新'}
              </button>
              <button
                type="button"
                onClick={rebuildNoteAssetIndex}
                disabled={startReindex.isPending || reindexJob?.status === 'running'}
                title="重新扫描所有笔记/批注内容，修复外部改库造成的引用统计不一致"
              >
                {startReindex.isPending || reindexJob?.status === 'running'
                  ? '重建中…'
                  : '重建资源索引'}
              </button>
            </div>
            <p className="kr-muted">
              重建资源索引：用于修复外部直接改数据库等造成的引用统计不一致；会重新扫描所有笔记/批注内容。
            </p>
            {reindexJob?.status === 'running' ? (
              <div className="kr-reindex-progress" role="status">
                <p>
                  正在重建资源索引：{reindexPhaseLabel(reindexJob.phase)}（{reindexJob.done}/
                  {reindexJob.total}，{reindexPercent(reindexJob)}%）
                </p>
                <progress
                  value={Math.min(reindexJob.done, Math.max(1, reindexJob.total))}
                  max={Math.max(1, reindexJob.total)}
                  aria-label="资源索引重建进度"
                />
              </div>
            ) : reindexJob?.status === 'done' ? (
              <p className="kr-settings__message" role="status">
                资源索引已重建：{reindexJob.indexedFiles} 个文件、{reindexJob.indexedRefs} 条引用
                {reindexJob.indexedAt
                  ? `（${new Date(reindexJob.indexedAt).toLocaleString()}）`
                  : ''}
                。
              </p>
            ) : reindexJob?.status === 'error' ? (
              <p className="kr-page-error" role="alert">
                重建资源索引失败：{reindexJob.error || reindexError || '未知错误'}
              </p>
            ) : reindexError ? (
              <p className="kr-page-error" role="alert">
                {reindexError}
              </p>
            ) : null}
            <p className="kr-muted">
              清理未引用图片：只删除 24 小时以上、且没有被任何笔记/批注引用的本地图片资源（24
              小时内的新文件会跳过）；先预览可删除数量与可释放空间，再确认执行。
            </p>
            <div className="kr-settings__checks">
              <label>
                <input
                  type="checkbox"
                  checked={gcIncludeDeleted}
                  disabled={gcBusy}
                  onChange={(event) => setGcIncludeDeleted(event.target.checked)}
                />
                保留已删除笔记/批注引用的图片（推荐）
              </label>
            </div>
            <p className="kr-muted">
              {gcIncludeDeleted
                ? '已删除笔记/批注中引用的图片也会保留，恢复笔记后图片不会丢失。'
                : '⚠ 取消勾选后，只被已删除笔记/批注引用的图片也会被清理；之后恢复这些笔记时图片可能缺失。'}
            </p>
            <div className="kr-settings__actions">
              <button
                type="button"
                onClick={() => void cleanNoteAssets()}
                disabled={gcBusy}
                title="扫描本地图片资源，删除 24 小时以上且未被引用的文件"
              >
                {gcBusy ? '清理中…' : '清理未引用图片'}
              </button>
            </div>
            {gcError ? (
              <p className="kr-page-error" role="alert">
                清理未引用图片失败：{gcError}
              </p>
            ) : null}
            {gcReport ? (
              <ul className="kr-settings__backups" aria-label="图片清理结果">
                <li>
                  扫描：{gcReport.scannedFiles} 个文件；仍被引用：
                  {gcReport.referencedFiles} 个
                </li>
                <li>
                  已删除：{gcReport.deletedFiles} 个；保留：{gcReport.keptFiles} 个；跳过新文件：
                  {gcReport.skippedRecent} 个
                </li>
                <li>释放空间：{formatBytes(gcReport.bytesFreed)}</li>
              </ul>
            ) : null}
          </div>
        </details>
        <details className="kr-settings__details">
          <summary>笔记图片</summary>
          <div className="kr-settings__details-body">
            <p className="kr-muted">
              笔记与批注里的图片按原图字节保存，不做有损压缩或改写原始元数据。对导入的图片，应用不生成压缩预览或缩略图文件；
              界面显示、点击打开与导出一律直接使用原图字节。
            </p>
            <p className="kr-muted">
              会话附件缩略图是原图字节的浏览器缩放显示，不产生新图片文件；入库后同样只读检查容器元数据，命中时在缩略图边角叠加「含 AI 图片」。
              PDF 页导航缩略图是本机临时渲染的页面导航图（不含批注层、不写入原文件、不外发、不随导出），不是导入图片的预览，也不用于判断页面是否含 AI 内容。
            </p>
            <p className="kr-muted">
              为避免误操作与解压炸弹，单图安全上限为：原文件 ≤ 50 MB、总像素 ≤ 5000 万、单边 ≤ 20000
              像素。超过安全上限的图片不会被接受。
            </p>
            <p className="kr-muted">
              图片容器元数据若带有 AI 生成/合成标识（C2PA、IPTC/XMP 的 digitalSourceType、
              AIGC 字段或生成式工具的 EXIF Software），上传时会提示，并在笔记/批注条目和图片显示层边角标注「含 AI 图片」。
              图片级角标仅叠加在界面渲染层（不写入原图或元数据；字号 max(11px, 6cqw)，按显示宽度计不低于最短边的 5%）。
              应用只做只读识别，不改动原图或其中的元数据，也不识别像素水印、隐写或 OCR 文字；未检测到不代表图片一定不是 AI 生成。
            </p>
          </div>
        </details>
        <details className="kr-settings__details">
          <summary>诊断报告与诊断包</summary>
          <div className="kr-settings__details-body">
            {(diagnosticsPackagesQuery.data ?? []).length > 0 ? (
              <ul className="kr-settings__backups">
                {(diagnosticsPackagesQuery.data ?? []).map((item) => (
                  <li key={item.name} title={item.path}>
                    {item.name} · {(item.bytes / 1024).toFixed(0)} KB
                    <span className="kr-muted"> · {item.path}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="kr-muted">还没有导出过诊断包（最多保留最近 5 个）。</p>
            )}
            {diagnosticsQuery.data ? (
              <ul className="kr-settings__backups">
                <li>数据库完整性：{diagnosticsQuery.data.integrity}</li>
                <li>缺失文件：{diagnosticsQuery.data.missingFiles}</li>
                <li>文档：{diagnosticsQuery.data.counts.documents ?? 0}</li>
                <li>备份：{diagnosticsQuery.data.usage.backups} 个</li>
                <li>
                  数据量：数据库{' '}
                  {(diagnosticsQuery.data.usage.databaseBytes / 1024 / 1024).toFixed(1)} MB，
                  PDF {(diagnosticsQuery.data.usage.papersBytes / 1024 / 1024).toFixed(1)} MB
                </li>
                <li>
                  最近错误：{diagnosticsErrorEntries.length} 条（最多保留最近 7 天 / 500 条 / 2
                  MiB，最新优先）
                </li>
                {diagnosticsReportView?.session?.previousSessionUnfinished ? (
                  <li>
                    上次会话未正常结束：已记录 previous_session_unfinished；上次遗留 running 任务{' '}
                    {diagnosticsReportView.session.recoveredRunningTasks ?? 0} 个（按 error 统计）。
                  </li>
                ) : null}
                {diagnosticsQuery.data.failedTasks.map((item) => (
                  <li key={item.category}>
                    失败任务 · {item.category}：{item.count} 次
                    {item.lastMessage
                      ? `（最近：${item.lastMessage}）`
                      : item.lastContext
                        ? `（最近：${item.lastContext}）`
                        : ''}
                  </li>
                ))}
                {diagnosticsErrorEntries.length > 0 ? (
                  <li>
                    <details>
                      <summary>查看最近 {diagnosticsErrorEntries.length} 条错误</summary>
                      <label>
                        <span>按请求 ID 或关键字过滤</span>
                        <input
                          type="text"
                          value={diagnosticsErrorFilter}
                          onChange={(event) => setDiagnosticsErrorFilter(event.target.value)}
                          placeholder="例如 req-12 或 /ocr"
                        />
                      </label>
                      <p className="kr-muted">
                        匹配 {filteredDiagnosticsErrors.length} / {diagnosticsErrorEntries.length} 条；
                        requestId 可在日志与诊断包 JSON 中检索，复制后便于对照失败请求。
                      </p>
                      {filteredDiagnosticsErrors.length > 0 ? (
                        <ul className="kr-settings__backups">
                          {filteredDiagnosticsErrors.map((item) => (
                            <li key={`${item.timestamp}-${item.context}-${item.requestId ?? ''}`}>
                              {item.timestamp} · {item.context}
                              {item.requestId ? (
                                <>
                                  {' '}
                                  · requestId：<code style={{ userSelect: 'all' }}>{item.requestId}</code>
                                </>
                              ) : null}
                              {item.error?.name ? (
                                <>
                                  {' '}
                                  · {item.error.name}
                                  {item.error.code ? `/${item.error.code}` : ''}
                                  {item.error.status ? `（HTTP ${item.error.status}）` : ''}
                                </>
                              ) : null}
                              {item.message ? <> · {item.message}</> : null}
                              <button
                                type="button"
                                className="kr-link-button"
                                onClick={() => void copyDiagnosticsError(item)}
                              >
                                复制
                              </button>
                              {item.error?.stack?.length ? (
                                <details>
                                  <summary>栈帧</summary>
                                  <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
                                    {item.error.stack.join('\n')}
                                  </pre>
                                </details>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="kr-muted">没有匹配的错误；清空过滤词可查看全部。</p>
                      )}
                    </details>
                  </li>
                ) : null}
              </ul>
            ) : null}
            {diagnosticsQuery.isError ? (
              <p className="kr-page-error">
                {diagnosticsQuery.error instanceof Error
                  ? diagnosticsQuery.error.message
                  : '诊断失败'}
              </p>
            ) : null}
          </div>
        </details>
      </section>
      ) : null}

      <LegacyAgentDataCleanup adapter={adapter} />

      {isSectionMounted("从旧版迁移数据") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="从旧版迁移数据"
          hint="选择含 reader.sqlite3 的旧版资料目录：旧 Python 版的 PDF 在 data 目录根部，新版本的在 papers/ 下。迁移会复制文档、片段、批注、笔记、页面编辑、以及笔记里粘贴的图片/附件（旧目录的 note-assets/）。"
        />
        <p className="kr-muted">从旧版 data 目录复制资料。</p>
        <p className="kr-muted">源目录不会被修改。</p>
        <label>
          <span>旧版 data 目录</span>
          <input
            type="text"
            value={legacyPath}
            onChange={(event) => setLegacyPath(event.target.value)}
            placeholder="例如 E:\...\Studianda\data"
          />
        </label>
        <div className="kr-settings__actions">
          <button
            type="button"
            className="kr-secondary"
            onClick={async () => {
              const picked = await adapter.pickDirectory();
              if (picked) setLegacyPath(picked);
            }}
          >
            选择目录
          </button>
          <button
            type="button"
            onClick={() => migrate.mutate()}
            disabled={migrate.isPending || !legacyPath.trim()}
          >
            {migrate.isPending ? '迁移中…' : '开始迁移'}
          </button>
        </div>
        {migration ? <p className="kr-settings__message">{migration}</p> : null}
      </section>
      ) : null}

      {isSectionMounted("使用须知与隐私说明") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="使用须知与隐私说明"
          hint="本地工具定位、数据存放与保留、第三方 Zotero/WebDAV 连接、风险提示、未成年人、责任边界与版本。"
        />
        <p className="kr-muted">
          应用内为精简版（版本 {USAGE_NOTICE_VERSION}，生效日期 {USAGE_NOTICE_EFFECTIVE_DATE}）。
          {usageNoticeRead
            ? '当前版本已阅读。'
            : '当前版本尚未标记已读；首次使用的引导页会要求阅读并勾选确认。'}
          {usageNoticeAcknowledged
            ? '已勾选确认「已查看使用须知与隐私说明」。'
            : '尚未勾选确认「已查看使用须知与隐私说明」。'}
        </p>
        <div className="kr-settings__actions">
          <button type="button" onClick={() => setUsageNoticeOpen(true)}>
            {usageNoticeRead ? '重新查看使用须知' : '查看使用须知'}
          </button>
          {adapter.openExternal ? (
            <button
              type="button"
              className="kr-secondary"
              title="优先打开安装包内的完整版；不可用时打开仓库文档"
              onClick={() => void openFullUsageNotice()}
            >
              打开完整版
            </button>
          ) : null}
        </div>
        <p className="kr-muted">
          使用本工具即表示你已阅读并理解本说明；本机 OCR 结果可能出错，请以文献原文为准。
        </p>
      </section>
      ) : null}



      {isSectionMounted("关于与更新") ? (
      <section className="kr-settings__section">
        <SectionHeading
          title="关于与更新"
          hint="应用内更新只替换程序目录；文献、笔记与批注都在资料目录里，更新不会改动它们。安装前会自动备份资料。"
        />
        <p className="kr-muted">
          “勘读”是本地运行的文献阅读工具，不内置模型与密钥、不运营云服务。文献、笔记、批注与译文只保存在本机；可选的翻译、问答与图片识别需要你在「模型服务」里自行配置服务商并分配模型，使用前请核对数据流向。导出与传播内容时，请自行遵守相关法律法规与科研诚信要求。
        </p>
        <UpdatePanel adapter={adapter} />
      </section>
      ) : null}

      {isSectionMounted("第三方许可与声明") ? (
      <section className="kr-settings__section">
        <SectionHeading title="第三方许可与声明" />
        <p className="kr-muted">查看许可证与第三方组件清单。</p>
        <p className="kr-muted">
          引用格式化使用 citeproc-js；以下为 CPAL 1.0 §14 要求的界面署名，应用每次启动时也会短暂显示启动署名页。
        </p>
        <CiteprocAttribution />
        <div className="kr-settings__actions">
          <button
            type="button"
            onClick={() => {
              if (adapter.openLegalNotice) {
                void adapter.openLegalNotice();
              }
            }}
            disabled={!adapter.openLegalNotice}
          >
            打开第三方许可声明
          </button>
        </div>
      </section>
      ) : null}
      {usageNoticeOpen ? (
        <UsageNoticeDialog adapter={adapter} onClose={() => setUsageNoticeOpen(false)} />
      ) : null}
      </div>
      </div>
    </div>
  );
}

/** 「数据与维护 → 清理旧助手数据」：只清改造前遗留的工作区文件与未绑定会话的旧附件。 */
function LegacyAgentDataCleanup({ adapter }: { adapter: RuntimeAdapter }): JSX.Element {
  type AttachmentCleanup = { unbound?: number; orphans?: number; bytes?: number; samples?: string[] } | null;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [report, setReport] = useState<null | {
    workspace: { files: number; bytes: number; samples: string[] };
    attachments: AttachmentCleanup;
  }>(null);
  const run = async (dryRun: boolean): Promise<void> => {
    if (!adapter.cleanupLegacyAgentData) {
      setMessage('当前版本不支持清理。');
      return;
    }
    if (!dryRun && !appDialogs.confirm('确认清理旧助手数据？会删除改造前的工作区文件与未绑定会话的旧附件，操作不可恢复。')) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await adapter.cleanupLegacyAgentData(dryRun);
      if (!result?.ok) {
        setMessage(result?.message ?? '清理失败');
        return;
      }
      setReport({
        workspace: result.workspace ?? { files: 0, bytes: 0, samples: [] },
        attachments: (result.attachments as AttachmentCleanup) ?? null
      });
      setMessage(dryRun ? '' : '已清理。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const formatBytes = (bytes: number): string =>
    bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + ' MB' : bytes >= 1024 ? Math.round(bytes / 1024) + ' KB' : bytes + ' B';
  const totalFiles = (report?.workspace.files ?? 0) + (report?.attachments?.unbound ?? 0) + (report?.attachments?.orphans ?? 0);
  return (
    <section className="kr-settings__section">
      <SectionHeading
        title="清理旧助手数据"
        hint="内置助手改成「每会话一个工作区」后，改造前的工作区文件与会话 id 缺失的旧附件不会再被使用。这里的清理只针对这些旧数据，不会动当前会话的文件、文献、笔记与设置。"
      />
      <p className="kr-muted">
        旧工作区文件、未绑定会话的旧附件（早于 30 天）与索引外的孤儿目录。先「检查」只统计，不会删除任何东西。
      </p>
      <div className="kr-settings__actions">
        <button type="button" onClick={() => void run(true)} disabled={busy}>
          {busy ? '检查中…' : '检查旧数据'}
        </button>
        <button type="button" onClick={() => void run(false)} disabled={busy || totalFiles === 0}>
          清理旧数据
        </button>
      </div>
      {report ? (
        <p className="kr-muted" role="status">
          旧工作区文件 {report.workspace.files} 个（{formatBytes(report.workspace.bytes)}）；未绑定会话的旧附件 {report.attachments?.unbound ?? 0} 个；
          孤儿目录 {report.attachments?.orphans ?? 0} 个（附件合计 {formatBytes(report.attachments?.bytes ?? 0)}）。
          {report.workspace.files + (report.attachments?.unbound ?? 0) + (report.attachments?.orphans ?? 0) === 0 ? '没有需要清理的数据。' : ''}
        </p>
      ) : null}
      {message ? <p className="kr-page-error">{message}</p> : null}
    </section>
  );
}
