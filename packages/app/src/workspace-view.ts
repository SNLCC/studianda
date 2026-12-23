/**
 * 主内容区视图状态（workspace view）。
 *
 * 历史上 Workspace 用 7 个互相独立的 show* 布尔表示「当前在哪个工作区」，
 * 每次 open*View 都要逐项把其它布尔清零——漏一个就会两层页面叠着、侧栏多项同时高亮。
 * 现在收敛成单一联合类型，互斥关系只在这里派生，StudiandaApp 里的 open* 函数
 * 只需 setWorkspaceView(...) + 清理 selected/folder/notice。
 *
 * 约定：
 * - 默认视图是工作台（dashboard），原「文献工作台」改名为「文献库」（library）；
 * - library 是唯一的「文献库类」视图：所有 show* 都为 false，列表/筛选/导入动作归它；
 * - 其余视图各自独占一个 show* 布尔，保证任意时刻至多一个为 true（library 为全 false）。
 */
export type WorkspaceView =
  | 'dashboard'
  | 'library'
  | 'trash'
  | 'zotero'
  | 'notes'
  | 'ideas'
  | 'graph'
  | 'projects'
  | 'submissions'
  | 'agent'
  | 'writing'
  | 'structure';

/** 供侧栏导航/渲染分支使用的视图标志；沿用旧变量名以缩小 StudiandaApp 的 diff。 */
export interface WorkspaceViewFlags {
  showDashboard: boolean;
  showTrash: boolean;
  showZotero: boolean;
  showStandaloneNotes: boolean;
  showIdeas: boolean;
  showReferenceGraph: boolean;
  showProjects: boolean;
  showSubmissions: boolean;
  showAgent: boolean;
  showWriting: boolean;
  showStructure: boolean;
}

const NO_FLAGS: WorkspaceViewFlags = {
  showDashboard: false,
  showTrash: false,
  showZotero: false,
  showStandaloneNotes: false,
  showIdeas: false,
  showReferenceGraph: false,
  showProjects: false,
  showSubmissions: false,
  showAgent: false,
  showWriting: false,
  showStructure: false
};

const VIEW_FLAGS: Record<WorkspaceView, WorkspaceViewFlags> = {
  // 工作台是默认首页，不属于文献库类视图：库内 tabs/筛选/导入动作都要让位。
  dashboard: { ...NO_FLAGS, showDashboard: true },
  // 文献库（原「文献工作台」）：全部标志为 false，走默认的列表+检索+筛选渲染。
  library: NO_FLAGS,
  trash: { ...NO_FLAGS, showTrash: true },
  zotero: { ...NO_FLAGS, showZotero: true },
  notes: { ...NO_FLAGS, showStandaloneNotes: true },
  ideas: { ...NO_FLAGS, showIdeas: true },
  graph: { ...NO_FLAGS, showReferenceGraph: true },
  projects: { ...NO_FLAGS, showProjects: true },
  submissions: { ...NO_FLAGS, showSubmissions: true },
  agent: { ...NO_FLAGS, showAgent: true },
  writing: { ...NO_FLAGS, showWriting: true },
  structure: { ...NO_FLAGS, showStructure: true }
};

/** 全部视图（顺序即侧栏/测试遍历顺序）。 */
export const WORKSPACE_VIEWS: readonly WorkspaceView[] = [
  'dashboard',
  'library',
  'trash',
  'zotero',
  'notes',
  'ideas',
  'graph',
  'projects',
  'submissions',
  'agent',
  'writing',
  'structure'
];

/**
 * 「写作台」聚合的视图：稿件写作 / 知识库 / 独立笔记。
 *
 * 侧栏只保留一个「写作台」入口，内部用页签在 views 之间切换；
 * 「灵感」是独立的随手记与收件箱分诊流，不在此列。
 */
export const WRITING_STUDIO_VIEWS: readonly WorkspaceView[] = ['writing', 'structure', 'notes'];

/** 当前视图是否属于「写作台」的子页签。 */
export function isWritingStudioView(view: WorkspaceView): boolean {
  return WRITING_STUDIO_VIEWS.includes(view);
}

/**
 * 写作台是否采用「顶栏锁定」的紧凑布局：
 * - 打开了某篇稿件（进入稿纸编辑）；
 * - 或切到知识库 / 独立笔记页签。
 * 留在写作台首页（稿件列表）时用与其它页面一致的常规布局。
 */
export function isWritingStudioDocked(view: WorkspaceView, manuscriptOpen: boolean): boolean {
  return view === 'structure' || view === 'notes' || (view === 'writing' && manuscriptOpen);
}

/** 视图 → 互斥布尔组。每次返回新对象，调用方改它不会污染内部表。 */
export function deriveWorkspaceFlags(view: WorkspaceView): WorkspaceViewFlags {
  return { ...(VIEW_FLAGS[view] ?? NO_FLAGS) };
}

/** 是否是文献库类视图（列表/检索/导入/文件夹都只属于它）。 */
export function isLibraryView(view: WorkspaceView): boolean {
  return view === 'library';
}

/** 运行时校验收到的字符串能否当作 workspace view（例如从设置/URL 恢复时）。 */
export function isWorkspaceView(value: unknown): value is WorkspaceView {
  return typeof value === 'string' && (WORKSPACE_VIEWS as readonly string[]).includes(value);
}

/**
 * 阅读页「主页」页签应落回的工作区视图。
 *
 * - 有「进入阅读前」的视图（本次会话从某个工作区打开文献）：回到那个页面，
 *   这样才能回到文献库/项目/独立笔记/关系图等原位置，而不是总回工作台；
 * - 没有记录但存在打开过的文献页签（例如启动时恢复了阅读会话）：主页落到文献库；
 * - 从未打开过文献：主页才是默认的工作台。
 */
export function resolveReaderHomeView(
  preReaderView: WorkspaceView | null | undefined,
  hasOpenedReaderTabs: boolean
): WorkspaceView {
  if (preReaderView) return preReaderView;
  return hasOpenedReaderTabs ? 'library' : 'dashboard';
}
