import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type SaveDialogOptions,
  type WebContents
} from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import type { Dirent } from 'node:fs';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { startAgentTaskWorker } from './agent-task-worker.js';
import path from 'node:path';
import {
  API_PREFIX,
  RUNTIME_FILE_NAME,
  TOKEN_HEADER,
  SecretFileStore,
  type ModelCapability,
  type ModelCatalogRecord,
  type ModelProfileRecord,
  type ModelProviderRecord,
  type ModelTaskId,
  type RuntimeInfo,
  type SecretsFileCipher,
  type SecretsFileStatus,
  type SecretsFileStorage
} from '@studianda/shared';
import { checkLatestPiVersion, detectPiInstall, installLatestPi, nativeWebToolsFor, PiRpcClient, piRuntimeArgs, uninstallPi, writePiRuntimeConfig } from '@studianda/agent-pi';
import { UpdateManager } from './updater';
import {
  readWordAddinConsent,
  removeOwnWordAddinTemplate,
  syncWordAddinTemplate,
  WORD_ADDIN_MARKER_FILE,
  wordAddinConsentPath,
  wordAddinTargetPath,
  wordAddinWatchDelay,
  writeWordAddinConsent
} from './word-addin';

const APP_NAME = 'Studianda';
const DISPLAY_NAME = '勘读Studianda';
const LEGACY_APP_NAME = 'KanRead';
/** 与 electron-builder.yml 的 appId 一致：Windows 任务栏按它归组，并在运行期使用窗口图标。 */
const APP_USER_MODEL_ID = 'com.studianda.app';
app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID);
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'studianda-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      bypassCSP: true
    }
  }
]);

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const target = focusedWindow() ?? appWindows.values().next().value ?? null;
    if (!target) {
      createWindow({ primary: true });
      return;
    }
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
  });
}

type SecreiSiaius = SecretsFileStatus;

let core: ChildProcess | null = null;
let dataDir: string | null = null;
/** 主窗口（第一个创建的窗口；关闭后为 null）。更新/对话框等默认归属它。 */
let mainWindow: BrowserWindow | null = null;
/** Word 引用选择器独立小窗（同一时刻最多一个）。 */
let wordPickerWindow: BrowserWindow | null = null;
/**
 * 主进程轮询 Core：Word 一点按钮就开窗，不依赖主窗口渲染层（后台会节流）。
 * 仅在用户明确启用 Word 集成后运行；空闲时自适应拉长间隔（500/800/1200/2000ms）。
 */
let wordAddinWatchTimer: NodeJS.Timeout | null = null;
let wordAddinWatchBusy = false;
let wordAddinWatchActive = false;
/** 每次 start/stop 递增；旧代回调结束时不把已停止的 watcher 又排上定时器。 */
let wordAddinWatchGeneration = 0;
let wordAddinWatchIdlePolls = 0;
/** 当前打开的所有应用窗口（含独立文献窗口）；最后一行窗口关闭时应用退出。 */
const appWindows = new Set<BrowserWindow>();
/** 最近获得焦点的窗口：对话框归属、更新状态推送优先用它。 */
let lastFocusedWindow: BrowserWindow | null = null;
/** 独立文献窗口 → documentId；只有这些窗口写进 window-state.json，主窗口不持久化。 */
const popoutWindows = new Map<BrowserWindow, string>();
/** 独立译文窗口 → 文献 id + 原阅读窗口；拖回时只允许回到原窗口。 */
const translationWindows = new Map<
  BrowserWindow,
  { documentId: string; origin: BrowserWindow | null }
>();
/** window-state.json 写盘防抖计时器（move/resize 很密集，攒 400ms 再写）。 */
let windowStateSaveTimer: NodeJS.Timeout | null = null;
/** 应用正在退出：before-quit 已整体保存过一次，之后窗口 closed 不能再覆盖状态文件。 */
let quittingApp = false;
/** 正在按 window-state.json 恢复独立窗口：恢复过程中的窗口事件不再排队写盘。 */
let restoringPopoutWindows = false;
/** 当前正在被拖动的页签（跨窗口合并用）：记录来源窗口与文献 id。 */
let activeTabDrag: { source: BrowserWindow | null; documentId: string } | null = null;
/** 当前正在拖动的译文栏/译文窗口：只允许拖回同一篇文献的阅读窗口。 */
let activeTranslationDrag: {
  source: BrowserWindow | null;
  documentId: string;
  kind: 'panel' | 'window';
  accepted: boolean;
} | null = null;
/** 独立译文窗口原生拖动：窗口跟随鼠标，松手时判断是否回到原阅读窗口。 */
let activeTranslationWindowDrag: {
  win: BrowserWindow;
  documentId: string;
  origin: BrowserWindow | null;
  /** 拖动开始时的窗口尺寸：移动时显式复用，避免窗口被 setPosition 放大。 */
  width: number;
  height: number;
  lastX: number;
  lastY: number;
  offsetX: number;
  offsetY: number;
  state: { view?: 'paragraph' | 'layout'; targetLanguage?: string };
  previewSide: 'left' | 'right' | null;
} | null = null;

function stopTranslationWindowDrag(): void {
  if (!activeTranslationWindowDrag) return;
  const origin = activeTranslationWindowDrag.origin;
  const win = activeTranslationWindowDrag.win;
  if (origin && !origin.isDestroyed()) {
    origin.webContents.send('studianda:translation-merge-preview', null);
  }
  if (!win.isDestroyed()) win.setOpacity(1);
  activeTranslationWindowDrag = null;
}
/**
 * 窗口关闭前的独立窗口快照。
 *
 * 任务管理器「结束任务」/关机等场景可能先让所有窗口走 close 再退出；如果每次 close
 * 都立刻把列表写空，下次启动就恢复不出来。这里保留关闭前快照，退出时优先写它；
 * 如果应用继续运行（用户只是关了一扇独立窗口），1.5 秒后再用当前列表覆盖。
 */
let popoutSnapshotBeforeClose: StoredPopoutWindow[] | null = null;
let windowStateCloseTimer: NodeJS.Timeout | null = null;

/* ---- 整扇窗口合并：拖动窗口让两扇窗口的页签栏靠近 ---- */
interface TabBarRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** 只在两扇窗口页签栏非常接近时才触发，避免影响正常拖动布局。 */
const WINDOW_MERGE_MARGIN = 12;
const WINDOW_MERGE_MIN_OVERLAP = 56;
/** 静止在这个距离内 550ms 才合并（窗口拖动没有可靠的 mouseup 事件）。 */
const WINDOW_MERGE_DWELL_MS = 550;
const tabBarRects = new Map<BrowserWindow, TabBarRect>();
/** 阅读窗口顶部左/右合并区（相对内容区，坐标由渲染层上报）。 */
const translationMergeZones = new Map<
  BrowserWindow,
  {
    left: { x: number; y: number; width: number; height: number };
    right: { x: number; y: number; width: number; height: number };
  }
>();
let windowMergeCandidate: { source: BrowserWindow; target: BrowserWindow } | null = null;
let windowMergeEvalTimer: NodeJS.Timeout | null = null;
let windowMergeDwellTimer: NodeJS.Timeout | null = null;
let pendingWindowMerge: { source: BrowserWindow; target: BrowserWindow } | null = null;
let windowMergePollTimer: NodeJS.Timeout | null = null;
/** 最近被移动的窗口：松开鼠标时用它做最终命中判断。 */
let windowMergeLastSource: BrowserWindow | null = null;
/** 全局鼠标按键状态（Windows）：窗口拖动没有可靠的 mouseup，用 PowerShell 监听按键。 */
let mergeMouseWatcher: ChildProcess | null = null;
let mergeMouseDown = false;
let mergeMouseWatcherFailed = false;
const windowMergeHinted = new Set<BrowserWindow>();

function setWindowMergeHint(win: BrowserWindow | null, role: 'source' | 'target' | null): void {
  if (!win || win.isDestroyed()) return;
  if (role) windowMergeHinted.add(win);
  else windowMergeHinted.delete(win);
  win.webContents.send('studianda:window-merge-hint', role);
}

function clearWindowMergeHints(): void {
  for (const win of [...windowMergeHinted]) setWindowMergeHint(win, null);
  windowMergeHinted.clear();
}

/** 鼠标按住期间轮询：Windows 的 move 事件可能只在结束时给一次，靠轮询才能边拖边提示。 */
function startWindowMergePolling(): void {
  if (windowMergePollTimer) return;
  windowMergePollTimer = setInterval(() => {
    if (!mergeMouseDown || pendingWindowMerge) {
      stopWindowMergePolling();
      return;
    }
    const source = BrowserWindow.getFocusedWindow() ?? windowMergeLastSource;
    if (!source || source.isDestroyed()) return;
    windowMergeLastSource = source;
    evaluateWindowMergeCandidate(source);
  }, 120);
}

function stopWindowMergePolling(): void {
  if (!windowMergePollTimer) return;
  clearInterval(windowMergePollTimer);
  windowMergePollTimer = null;
}

function clearWindowMergeTimers(): void {
  stopWindowMergePolling();
  if (windowMergeEvalTimer) {
    clearTimeout(windowMergeEvalTimer);
    windowMergeEvalTimer = null;
  }
  if (windowMergeDwellTimer) {
    clearTimeout(windowMergeDwellTimer);
    windowMergeDwellTimer = null;
  }
}

/** 页签栏在屏幕上的矩形：窗口内容原点 + 渲染层上报的页签栏位置。 */
function tabBarScreenRect(win: BrowserWindow): ScreenRect | null {
  const rect = tabBarRects.get(win);
  if (!rect || rect.width <= 0 || rect.height <= 0 || win.isDestroyed()) return null;
  const bounds = win.getContentBounds();
  return {
    x: Math.round(bounds.x + rect.x),
    y: Math.round(bounds.y + rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  };
}

/** 鼠标落点是否在阅读窗口顶部左/右合并区；只认这两块，中间和下方不合并。 */
function translationMergeSideAt(
  win: BrowserWindow,
  point: { x: number; y: number }
): 'left' | 'right' | null {
  const zones = translationMergeZones.get(win);
  if (!zones || win.isDestroyed()) return null;
  const bounds = win.getContentBounds();
  const hit = (zone: { x: number; y: number; width: number; height: number }): boolean =>
    pointInRect(point, {
      x: bounds.x + zone.x,
      y: bounds.y + zone.y,
      width: zone.width,
      height: zone.height
    });
  if (hit(zones.left)) return 'left';
  if (hit(zones.right)) return 'right';
  return null;
}

function rectsNear(left: ScreenRect, right: ScreenRect): boolean {
  const overlapX =
    Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x);
  if (overlapX < WINDOW_MERGE_MIN_OVERLAP) return false;
  return (
    left.x < right.x + right.width + WINDOW_MERGE_MARGIN &&
    left.x + left.width > right.x - WINDOW_MERGE_MARGIN &&
    left.y < right.y + right.height + WINDOW_MERGE_MARGIN &&
    left.y + left.height > right.y - WINDOW_MERGE_MARGIN
  );
}

/** 找出鼠标/窗口移动后与来源窗口页签栏贴近的目标窗口；非常接近才返回。 */
function findWindowMergeTarget(source: BrowserWindow): BrowserWindow | null {
  if (source.isDestroyed() || !source.isVisible() || source.isMinimized() || source.isMaximized()) {
    return null;
  }
  const sourceRect = tabBarScreenRect(source);
  if (!sourceRect) return null;
  let best: BrowserWindow | null = null;
  let bestOverlap = 0;
  for (const win of appWindows) {
    if (win === source || win.isDestroyed() || !win.isVisible() || win.isMinimized()) continue;
    const targetRect = tabBarScreenRect(win);
    if (!targetRect || !rectsNear(sourceRect, targetRect)) continue;
    const overlap = Math.min(sourceRect.x + sourceRect.width, targetRect.x + targetRect.width) -
      Math.max(sourceRect.x, targetRect.x);
    if (overlap > bestOverlap) {
      best = win;
      bestOverlap = overlap;
    }
  }
  return best;
}

function evaluateWindowMergeCandidate(
  source: BrowserWindow,
  allowReleased = false
): void {
  if (pendingWindowMerge || restoringPopoutWindows || source.isDestroyed()) return;
  if (!mergeMouseDown && !allowReleased && !mergeMouseWatcherFailed) {
    if (windowMergeCandidate) {
      setWindowMergeHint(windowMergeCandidate.source, null);
      setWindowMergeHint(windowMergeCandidate.target, null);
      windowMergeCandidate = null;
    }
    return;
  }
  const target = findWindowMergeTarget(source);
  if (windowMergeCandidate?.source === source && windowMergeCandidate.target === target) return;
  if (windowMergeCandidate) {
    setWindowMergeHint(windowMergeCandidate.source, null);
    setWindowMergeHint(windowMergeCandidate.target, null);
  }
  windowMergeCandidate = target ? { source, target } : null;
  if (target) {
    setWindowMergeHint(source, 'source');
    setWindowMergeHint(target, 'target');
  }
}

/** 窗口移动事件很密集：节流判断靠近；真正合并在「松开鼠标」时触发。 */
function scheduleWindowMerge(source: BrowserWindow): void {
  if (pendingWindowMerge || restoringPopoutWindows) return;
  windowMergeLastSource = source;
  if (windowMergeEvalTimer) clearTimeout(windowMergeEvalTimer);
  windowMergeEvalTimer = setTimeout(() => {
    windowMergeEvalTimer = null;
    evaluateWindowMergeCandidate(source);
  }, 90);
  // 极端环境（PowerShell 不可用）才退回「停住 0.9 秒合并」，避免完全不可用。
  if (!mergeMouseWatcherFailed) return;
  if (windowMergeDwellTimer) clearTimeout(windowMergeDwellTimer);
  windowMergeDwellTimer = setTimeout(() => {
    windowMergeDwellTimer = null;
    triggerWindowMerge();
  }, 900);
}

/**
 * 松开鼠标：窗口拖动没有可靠的 mouseup 事件，只能监听全局左键状态。
 * 松开时做最后一次命中判断；命中则立即合并。
 */
function onMergeMouseUp(): void {
  stopWindowMergePolling();
  const source = windowMergeLastSource;
  windowMergeLastSource = null;
  if (!source || source.isDestroyed() || pendingWindowMerge) {
    return;
  }
  evaluateWindowMergeCandidate(source, true);
  if (windowMergeCandidate) triggerWindowMerge();
  else {
    // 松开时已经不在页签旁：清掉提示。
    clearWindowMergeHints();
    windowMergeCandidate = null;
  }
}

/** 启动 Windows 全局左键监听（PowerShell 轮询，仅用于窗口拖动合并的松手判定）。 */
function startMergeMouseWatcher(): void {
  if (process.platform !== 'win32' || mergeMouseWatcher || mergeMouseWatcherFailed) return;
  const script = [
    "Add-Type -TypeDefinition @'",
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class StudiandaMergeMouse {',
    '  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);',
    '}',
    "'@",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$last = $false',
    'while ($true) {',
    '  $down = (([StudiandaMergeMouse]::GetAsyncKeyState(0x01)) -band 0x8000) -ne 0',
    '  if ($down -ne $last) {',
    '    if ($down) { Write-Output "DOWN" } else { Write-Output "UP" }',
    '    $last = $down',
    '  }',
    '  Start-Sleep -Milliseconds 50',
    '}'
  ].join('\n');
  try {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const watcher = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    let buffer = '';
    watcher.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line === 'DOWN') {
          mergeMouseDown = true;
          startWindowMergePolling();
          logRenderer('[window-merge] mouse down');
        } else if (line === 'UP') {
          logRenderer('[window-merge] mouse up');
          mergeMouseDown = false;
          onMergeMouseUp();
          stopMergeMouseWatcher();
        }
      }
    });
    watcher.on('error', (error) => {
      mergeMouseWatcherFailed = true;
      mergeMouseWatcher = null;
      logRenderer(`[window-merge] mouse watcher error: ${error.message}`);
    });
    watcher.on('exit', (code) => {
      mergeMouseWatcher = null;
      mergeMouseDown = false;
      if (code !== 0) logRenderer(`[window-merge] mouse watcher exit code=${code ?? 'null'}`);
    });
    mergeMouseWatcher = watcher;
  } catch {
    mergeMouseWatcherFailed = true;
  }
}

function stopMergeMouseWatcher(): void {
  if (!mergeMouseWatcher) return;
  try {
    mergeMouseWatcher.kill();
  } catch {
    // 进程可能已经退出
  }
  mergeMouseWatcher = null;
  mergeMouseDown = false;
}

function triggerWindowMerge(): void {
  const candidate = windowMergeCandidate;
  if (!candidate || pendingWindowMerge) return;
  if (candidate.source.isDestroyed() || candidate.target.isDestroyed()) {
    windowMergeCandidate = null;
    clearWindowMergeHints();
    return;
  }
  pendingWindowMerge = { source: candidate.source, target: candidate.target };
  windowMergeCandidate = null;
  clearWindowMergeTimers();
  clearWindowMergeHints();
  candidate.source.webContents.send('studianda:window-merge-request');
}

function resetWindowMerge(): void {
  clearWindowMergeTimers();
  clearWindowMergeHints();
  windowMergeCandidate = null;
  pendingWindowMerge = null;
}

/** 通知所有窗口（可排除来源窗口）「页签正在被拖动/拖动结束」，目标窗口据此允许 drop。 */
function broadcastTabDragActive(active: boolean, except?: BrowserWindow | null): void {
  for (const win of appWindows) {
    if (win === except || win.isDestroyed()) continue;
    win.webContents.send('studianda:document-tab-drag-active', active);
  }
}

/** 清理拖动会话；只允许来源窗口结束自己的拖动。 */
function clearActiveTabDrag(source?: BrowserWindow | null): void {
  if (!activeTabDrag) return;
  if (source && activeTabDrag.source !== source) return;
  activeTabDrag = null;
  broadcastTabDragActive(false);
}
let shuttingDown = false;
// Core 启动/崩溃恢复：最多重试 3 次（1s/2s/4s 退避），失败后弹窗让用户选择重试或退出。
let coreStarting = false;
let coreRestartAttempts = 0;
let coreRestartTimer: NodeJS.Timeout | null = null;
let coreFailureDialogOpen = false;
// 非本进程 spawn、但经 health 确认可用的 Core（应用重启/未来多宿主时复用）。
let attachedCorePid: number | null = null;
// 应用内更新：检查/下载/安装，见 main/updater.ts。窗口创建后启动。
let updateManager: UpdateManager | null = null;

function resolveCoreEntry(): string {
  return (
    process.env.STUDIANDA_CORE_ENTRY ??
    (app.isPackaged
      ? path.join(app.getAppPath(), 'out', 'core', 'dist', 'index.js')
      : path.join(app.getAppPath(), 'out', 'core', 'dist', 'index.js'))
  );
}

function resolveDevCoreEntry(): string {
  // 开发阶段 core 由 `pnpm build:core` 构建到 packages/core/dist。
  return path.join(app.getAppPath(), '..', '..', 'packages', 'core', 'dist', 'index.js');
}

const STORAGE_POINTER = 'storage.json';
const PENDING_DATA_MOVE = 'data-move.json';

function storagePointerPath(): string {
  return path.join(app.getPath('userData'), STORAGE_POINTER);
}

function isInside(parent: string, child: string): boolean {
  const resolvedParent = path.resolve(parent);
  const resolvedChild = path.resolve(child);
  const relative = path.relative(resolvedParent, resolvedChild);
  if (relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)) return true;
  // Windows 路径大小写和尾部分隔符归一化
  const normalizedParent = resolvedParent.replace(/[\\/]+$/, '').toLowerCase();
  const normalizedChild = resolvedChild.replace(/[\\/]+$/, '').toLowerCase();
  return (
    normalizedChild === normalizedParent ||
    normalizedChild.startsWith(`${normalizedParent}${path.sep}`)
  );
}

function installRoots(): string[] {
  const roots = [path.dirname(process.execPath), process.resourcesPath, app.getAppPath()];
  if (app.isPackaged) roots.push(path.dirname(app.getAppPath()));
  return [...new Set(roots.map((root) => path.resolve(root)))];
}

function writableDirectory(candidate: string): string | null {
  try {
    mkdirSync(candidate, { recursive: true });
    const probe = path.join(candidate, `.studianda-write-${process.pid}`);
    writeFileSync(probe, 'ok');
    unlinkSync(probe);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function validateDataDir(candidate: string): string | null {
  const resolved = path.resolve(candidate);
  for (const root of installRoots()) {
    if (isInside(root, resolved)) {
      return `资料目录不能放在安装目录内：${root}。更新或卸载安装目录时可能导致资料丢失，请选择其他文件夹。`;
    }
    if (isInside(resolved, root)) {
      return `资料目录不能包含安装目录：${root}。请选择与安装目录相互独立的文件夹，避免更新或卸载时相互影响。`;
    }
  }
  return writableDirectory(resolved);
}

/**
 * 用户新选资料目录时的额外限制：不能落在应用数据目录（userData 及其旧版本目录）里。
 * 卸载器选择“删除本机设置”时会整个清掉 userData，资料放在里面会被一起删除。
 * 已有指针不做这项检查：旧版本把资料放在 userData 下的用户升级后仍要能打开原资料。
 */
function validateNewDataDir(candidate: string): string | null {
  const resolved = path.resolve(candidate);
  for (const root of [app.getPath('userData'), ...legacyUserDataDirs()]) {
    if (isInside(root, resolved)) {
      return `资料目录不能放在应用数据目录内：${root}。清理设置或卸载应用时可能连同资料一起删除，请选择其他文件夹。`;
    }
    // 反过来也不行：资料目录包含应用数据目录时，备份会把整个 userData（含内置助手运行时、
    // 更新日志、其他软件的目录）一起打包，体积与隐私都不合理。
    if (isInside(resolved, root)) {
      return `资料目录不能包含应用数据目录：${root}。备份会把应用数据一起打包进 zip，请选择与它相互独立的文件夹。`;
    }
  }
  return null;
}

function defaultDataDir(): string {
  const current = app.getPath('userData');
  const candidates = [path.join(current, 'core-data'), path.join(current, 'data')];
  for (const legacy of legacyUserDataDirs()) {
    candidates.push(path.join(legacy, 'core-data'), path.join(legacy, 'data'));
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return path.join(current, 'data');
}

/**
 * 旧版本用过的 userData 目录（保持原样以便迁移）：产品名、package name 与早期目录名。
 */
function legacyUserDataDirs(): string[] {
  const appData = app.getPath('appData');
  return [
    path.join(appData, LEGACY_APP_NAME),
    path.join(appData, '@kanread', 'desktop'),
    path.join(appData, '@kanread'),
    path.join(appData, 'kanread'),
    path.join(appData, '勘读')
  ].filter((dir, index, all) => all.indexOf(dir) === index);
}

/** 从旧版 userData 迁移定位文件/密钥；失败时后续读取会回退到旧目录。 */
function migrateLegacyUserData(): void {
  try {
    const current = path.resolve(app.getPath('userData'));
    mkdirSync(current, { recursive: true });
    for (const legacy of legacyUserDataDirs()) {
      const resolved = path.resolve(legacy);
      if (resolved === current || !existsSync(resolved)) continue;
      for (const name of ['storage.json', 'data-location.txt', 'secrets.json']) {
        const source = path.join(resolved, name);
        const target = path.join(current, name);
        if (existsSync(source) && !existsSync(target)) copyFileSync(source, target);
      }
    }
  } catch {
    // 迁移失败不阻断启动；readStoredDataDir / secretsFile 仍有旧目录回退。
  }
}

function readStoredDataDirFrom(dir: string): string | null {
  try {
    const parsed = JSON.parse(readFileSync(path.join(dir, STORAGE_POINTER), 'utf8')) as {
      dataDir?: unknown;
    };
    if (typeof parsed.dataDir === 'string' && parsed.dataDir.trim()) {
      return path.resolve(parsed.dataDir);
    }
  } catch {
    // 继续尝试安装时写入的纯文本路径
  }
  try {
    const file = path.join(dir, 'data-location.txt');
    const raw = readFileSync(file);
    let plain = '';
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
      plain = raw.subarray(2).toString('utf16le');
    } else if (raw.length >= 2 && raw[1] === 0 && raw[3] === 0) {
      plain = raw.toString('utf16le');
    } else {
      plain = raw.toString('utf8');
    }
    plain = plain.replace(/^\uFEFF/, '').trim();
    if (plain) return path.resolve(plain);
  } catch {
    return null;
  }
  return null;
}

function readStoredDataDir(): string | null {
  const current = readStoredDataDirFrom(app.getPath('userData'));
  if (current) return current;
  for (const legacy of legacyUserDataDirs()) {
    const found = readStoredDataDirFrom(legacy);
    if (found) return found;
  }
  return null;
}

function saveStoredDataDir(candidate: string): void {
  writeFileSync(
    storagePointerPath(),
    JSON.stringify({ version: 1, dataDir: path.resolve(candidate) }, null, 2),
    'utf8'
  );
}

async function applyPendingDataMove(): Promise<void> {
  const pendingPath = path.join(app.getPath('userData'), PENDING_DATA_MOVE);
  if (!existsSync(pendingPath)) return;
  let pending: { from?: unknown; to?: unknown } | null = null;
  try {
    pending = JSON.parse(readFileSync(pendingPath, 'utf8')) as {
      from?: unknown;
      to?: unknown;
    };
  } catch {
    unlinkSync(pendingPath);
    return;
  }
  const from = typeof pending?.from === 'string' ? path.resolve(pending.from) : '';
  const to = typeof pending?.to === 'string' ? path.resolve(pending.to) : '';
  if (!from || !to || from === to || !existsSync(from)) {
    unlinkSync(pendingPath);
    return;
  }
  try {
    mkdirSync(to, { recursive: true });
    await cp(from, to, { recursive: true, force: false, errorOnExist: false });
    saveStoredDataDir(to);
    dataDir = to;
    unlinkSync(pendingPath);
  } catch (error) {
    unlinkSync(pendingPath);
    dialog.showErrorBox(
      '资料位置切换失败',
      error instanceof Error ? error.message : String(error)
    );
  }
}

function initialDataDir(): string | null {
  const envDir = process.env.STUDIANDA_DATA_DIR?.trim();
  if (envDir) {
    const error = validateDataDir(envDir);
    if (error) throw new Error(error);
    return path.resolve(envDir);
  }
  const stored = readStoredDataDir();
  if (stored) {
    const error = validateDataDir(stored);
    if (!error) return stored;
  }
  if (!app.isPackaged) {
    const fallback = defaultDataDir();
    const error = validateDataDir(fallback);
    if (error) throw new Error(error);
    return fallback;
  }
  return null;
}

async function resolveDaiaDir(): Promise<string | null> {
  const envDir = process.env.STUDIANDA_DATA_DIR?.trim();
  if (envDir) {
    const error = validateDataDir(envDir);
    if (error) throw new Error(error);
    return path.resolve(envDir);
  }

  const stored = readStoredDataDir();
  if (stored) {
    const error = validateDataDir(stored);
    if (!error) return stored;
  }

  const fallback = stored ?? defaultDataDir();
  if (!app.isPackaged || existsSync(path.join(fallback, 'reader.sqliie3'))) {
    const error = validateDataDir(fallback);
    if (error) throw new Error(error);
    saveStoredDataDir(fallback);
    return fallback;
  }

  while (true) {
    const choice = await dialog.showMessageBox({
      type: 'question',
      title: '选择资料存储位置',
      message: '尚未设置资料存储位置，请选择文件夹。',
      detail:
        '文献、批注、笔记和索引会保存在这个文件夹。\n\n资料不能放在安装目录内；更新或卸载程序时只处理安装目录，不会删除外部资料。',
      buttons: ['选择文件夹', '退出'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    if (choice.response === 1) return null;
    const picked = await dialog.showOpenDialog({
      title: '选择资料存储位置',
      defaultPath: path.join(app.getPath('documents'), '勘读'),
      properties: ['openDirectory', 'createDirectory']
    });
    if (picked.canceled || picked.filePaths.length === 0) continue;
    const candidate = picked.filePaths[0]!;
    const error = validateDataDir(candidate);
    if (error) {
      await dialog.showMessageBox({
        type: 'error',
        title: '资料位置不可用',
        message: '无法使用这个资料文件夹。',
        detail: error,
        buttons: ['重新选择']
      });
      continue;
    }
    saveStoredDataDir(candidate);
    return path.resolve(candidate);
  }
}

function prepareDataDir(): void {
  if (!dataDir) return;
  mkdirSync(dataDir, { recursive: true });
  // 清掉上次运行留下的握手文件，避免窗口在 Core 真正就绪前读到旧端口/令牌。
  try {
    unlinkSync(path.join(dataDir, RUNTIME_FILE_NAME));
  } catch {
    // 文件不存在时忽略
  }
}

/**
 * 复用已经在运行的 Core（读 runtime.json + pid 存活 + health 确认 application==='studianda'）。
 *
 * 场景：应用刚重启/崩溃重启时 Core 可能仍在运行；attach 可以避免重复 spawn、重复解析与数据目录锁冲突。
 * 说明：当前桌面端是单一客户端，退出时仍会停止 attach 到的 Core；将来多宿主共享需要一个所有权/引用计数协议。
 */
async function tryAttachExistingCore(): Promise<boolean> {
  if (!dataDir) return false;
  const runtime = readRuntime();
  if (!runtime || !isProcessAlive(runtime.pid)) return false;
  if (!(await confirmStudiandaCore(runtime))) return false;
  attachedCorePid = runtime.pid;
  console.log(
    `[studianda] attached to running core pid=${runtime.pid} port=${runtime.port} (dataDir=${dataDir})`
  );
  return true;
}


async function startCore(autoRestart = true): Promise<boolean> {
  if (!dataDir || coreStarting) return false;
  if (core) return true;
  coreStarting = true;
  try {
    // 已有健康 Core（例如应用刚重启、Core 进程仍在）：直接 attach，避免重复 spawn/解析。
    if (await tryAttachExistingCore()) {
      coreRestartAttempts = 0;
      // attach 到的 Core 可能是新进程（内存里还没有密钥），一律重新注入。
      await pushSecretsToCore();
      await syncChatBindingToCompute();
      return true;
    }
    // 先清理上次崩溃留下的 core（读 runtime.json 需在 prepareDataDir 删除它之前）。
    await terminateOrphanCore();
    prepareDataDir();

    const entry = app.isPackaged ? resolveCoreEntry() : resolveDevCoreEntry();
    if (!existsSync(entry)) {
      console.error(`[studianda] core entry not found: ${entry}`);
      if (autoRestart) scheduleCoreRestart('未找到本地服务入口');
      return false;
    }

    core = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        STUDIANDA_DATA_DIR: dataDir,
        STUDIANDA_VERSION: app.getVersion()
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    attachedCorePid = null;

    core.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) console.log(`[core] ${text}`);
    });
    core.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) console.error(`[core] ${text}`);
    });
    core.on('error', (error) => {
      console.error('[studianda] core spawn error:', error);
      core = null;
      coreStarting = false;
      if (!shuttingDown) scheduleCoreRestart(`本地服务启动错误：${error.message}`);
    });
    core.on('exit', (code, signal) => {
      console.log(`[studianda] core exited code=${code ?? 'null'} signal=${signal ?? 'null'}`);
      core = null;
      coreStarting = false;
      try {
        rmSync(path.join(app.getPath('temp'), 'Studianda-page-cache'), {
          recursive: true,
          force: true
        });
      } catch {
        // 页面缓存清理失败不影响应用退出
      }
      // 正常退出流程（shuttingDown）不重启；运行中崩溃则退避重试。
      if (!shuttingDown) {
        scheduleCoreRestart(`本地服务已退出（code=${code ?? 'null'} signal=${signal ?? 'null'}）`);
      }
    });

    // 等待握手文件 + health 校验；成功才认为启动完成，失败按退避重试。
    const ready = await waitForRuntime(10000);
    const runtime = ready ? readRuntime() : null;
    if (!runtime || !(await confirmStudiandaCore(runtime))) {
      // 进程可能在但没就绪：先结束它，避免重试时因 core 非空直接返回。
      const failedCore = core;
      core = null;
      try {
        failedCore?.kill('SIGTERM');
      } catch {
        // 忽略结束失败：后续重试会再检查
      }
      if (autoRestart) scheduleCoreRestart('本地服务启动超时');
      return false;
    }
    coreRestartAttempts = 0;
    // 新 spawn 的 Core 内存里没有密钥：启动成功后立即把 secrets.json 解密注入。
    await pushSecretsToCore();
    await syncChatBindingToCompute();
    return true;
  } finally {
    coreStarting = false;
  }
}

/** 退避重启：1s / 2s / 4s；用尽后交给用户决定（重试/退出）。 */
function scheduleCoreRestart(reason: string): void {
  if (shuttingDown || !dataDir) return;
  if (coreRestartTimer) return;
  if (coreRestartAttempts >= 3) {
    void showCoreFailureDialog(reason);
    return;
  }
  const delay = 1000 * 2 ** coreRestartAttempts;
  coreRestartAttempts += 1;
  console.warn(`[studianda] ${reason}；${delay}ms 后尝试重启（第 ${coreRestartAttempts}/3 次）`);
  coreRestartTimer = setTimeout(() => {
    coreRestartTimer = null;
    void startCore();
  }, delay);
}

/** 启动失败的用户可见提示：可重试（重新拉起 Core）或退出应用。 */
async function showCoreFailureDialog(detail: string): Promise<void> {
  if (shuttingDown || coreFailureDialogOpen) return;
  coreFailureDialogOpen = true;
  try {
    const choice = await dialog.showMessageBox({
      type: 'error',
      title: '本地服务未运行',
      message: '本地服务（Core）启动失败',
      detail: `${detail}\n\n重试会重新启动本地服务；如果反复失败，请检查资料目录权限、磁盘空间，或查看日志。`,
      buttons: ['重试', '退出应用'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    if (choice.response === 0) {
      coreRestartAttempts = 0;
      void startCore();
    } else {
      app.quit();
    }
  } finally {
    coreFailureDialogOpen = false;
  }
}


function verifyBridgeHash(file: string): boolean {
  try {
    const expected = readFileSync(file + '.sha256', 'utf8').trim().split(/\s+/)[0]?.toLowerCase();
    if (!expected) return false;
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
    return actual === expected;
  } catch {
    return false;
  }
}

function readRuntime(): RuntimeInfo | null {
  if (!dataDir) return null;
  const runtimePath = path.join(dataDir, RUNTIME_FILE_NAME);
  try {
    const parsed = JSON.parse(readFileSync(runtimePath, 'utf8')) as RuntimeInfo;
    if (!parsed.port || !parsed.token) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 进程是否还存在（只探测，不发信号内容）。 */
function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 确认 runtime.json 里记录的 pid 确实是本应用的 core：
 * 用同一份 runtime.json 的端口 + token 请求只读 health，返回 application==='studianda' 才算。
 * 跨平台无法安全读取命令行/父进程，因此用"带本机随机 token 的握手"作为身份确认；
 * 确认不了就绝不 kill（宁可留下一个空闲 core，也不误杀用户的其他进程）。
 */
async function agentCoreRequest(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  route: string,
  body?: unknown
): Promise<{ status: number; data: unknown }> {
  const runtime = readRuntime();
  if (!runtime) throw new Error('Core 未运行');
  const response = await fetch(`http://127.0.0.1:${runtime.port}${API_PREFIX}${route}`, {
    method,
    headers: {
      [TOKEN_HEADER]: runtime.token,
      ...(body === undefined ? {} : { 'content-type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 500) }; }
  return { status: response.status, data };
}

async function confirmStudiandaCore(runtime: RuntimeInfo): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${runtime.port}${API_PREFIX}/health`, {
      headers: { [TOKEN_HEADER]: runtime.token },
      signal: AbortSignal.timeout(1500)
    });
    if (!response.ok) return false;
    const payload = (await response.json()) as { application?: unknown };
    return payload.application === 'studianda';
  } catch {
    return false;
  }
}

/**
 * 终止上次异常退出留下的 core 子进程（孤儿）。
 *
 * 只在三件事都成立时处理：runtime.json 存在且带 pid → pid 仍存活 → 用该文件的端口/token
 * 握手确认是本应用 core。任一条件不满足都不动；启动后 runtime.json 会被重建。
 */
async function terminateOrphanCore(): Promise<void> {
  const runtime = readRuntime();
  if (!runtime || !isProcessAlive(runtime.pid)) return;
  const confirmed = await confirmStudiandaCore(runtime);
  if (!confirmed) {
    console.warn(
      `[studianda] runtime.json 记录的进程 ${runtime.pid} 仍在，但无法确认是本应用 core，未终止`
    );
    return;
  }
  try {
    process.kill(runtime.pid, 'SIGTERM');
    console.log(`[studianda] 已终止上次遗留的 core 进程 ${runtime.pid}`);
  } catch (error) {
    console.warn(`[studianda] 终止遗留 core 失败：${String(error)}`);
  }
}

function secretsFile(): string {
  const current = path.join(app.getPath('userData'), 'secrets.json');
  if (!existsSync(current)) {
    for (const legacy of legacyUserDataDirs()) {
      const candidate = path.join(legacy, 'secrets.json');
      if (existsSync(candidate)) return candidate;
    }
  }
  return current;
}

/**
 * 系统安全存储适配：只负责明文 ↔ base64 密文。
 * 白名单、文件格式、加密不可用时的拒绝与文案统一由 shared 的 `SecretFileStore` 管理，
 * 与 Core 的 SecretStore 共用同一份 `isAllowedSecretName`。
 */
const secretFileCipher: SecretsFileCipher = {
  isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  encryptToBase64: (plainText) => safeStorage.encryptString(plainText).toString('base64'),
  decryptFromBase64: (encoded) => safeStorage.decryptString(Buffer.from(encoded, 'base64'))
};

/** 文件适配：只写 `userData/secrets.json`（0600），读时兼容旧产品名目录里的同一文件。 */
const secretFileStorage: SecretsFileStorage = {
  read: () => {
    try {
      return readFileSync(secretsFile(), 'utf8');
    } catch {
      return null;
    }
  },
  write: (text) => {
    const file = secretsFile();
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text, { mode: 0o600 });
  }
};

function secretFileStore(): SecretFileStore {
  return new SecretFileStore(secretFileStorage, secretFileCipher);
}

function secretStatus(): SecreiSiaius {
  return secretFileStore().status();
}

/**
 * 把单个密钥推给 Core（内存态）。启动/重启后由 `pushSecretsToCore` 全量推；
 * 删除时推空值，让 Core 内存里的旧密钥同步消失，而不是等下次重启才清掉。
 */
async function pushSecretToCore(name: string, value: string): Promise<void> {
  const runtime = readRuntime();
  if (!runtime) return;
  try {
    await fetch(`http://127.0.0.1:${runtime.port}${API_PREFIX}/secrets`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [TOKEN_HEADER]: runtime.token
      },
      body: JSON.stringify({ name, value })
    });
  } catch (error) {
    console.error('[studianda] failed to push secret to core:', error);
  }
}

/**
 * 启动（含 Core 崩溃自动重启）成功后，把 `secrets.json` 里全部密钥解密并推给 Core。
 *
 * 这是唯一的“落盘 → Core 内存”注入点：模型密钥与语音/搜索/Zotero/在线解析密钥
 * 走同一条链路，Core 重启后不会再有密钥只剩内存的问题。
 */
async function pushSecretsToCore(): Promise<void> {
  const secrets = secretFileStore().decrypted();
  for (const [name, value] of Object.entries(secrets)) {
    await pushSecretToCore(name, value);
  }
}

/**
 * 把「模型服务 → 用途分配 → 对话」同步进旧 compute 配置。
 *
 * DSH/PI 连接仍读 `/compute/config` 与 agent.compute.api_key；这里在启动、切换模型后
 * 同步一次，避免问答页显示新模型但实际连接还停在旧模型。
 */
async function syncChatBindingToCompute(): Promise<void> {
  try {
    const catalog = await agentCoreRequest('GET', '/model/catalog');
    const data = catalog.data as ModelCatalogRecord | null;
    const profileId = data?.bindings?.chat;
    const profile = data?.profiles?.find((item) => item.id === profileId);
    if (!profile) return;
    let providerKey = '';
    try {
      providerKey = secretFileStore().decrypted()['agent.provider.' + profile.provider_id + '.api_key'] ?? '';
    } catch {
      providerKey = '';
    }
    saveSecret('agent.compute.api_key', providerKey);
    await agentCoreRequest('PUT', '/compute/config', {
      base_url: profile.base_url,
      model: profile.model
    });
  } catch (error) {
    console.error('[studianda] failed to sync chat model to compute config:', error);
  }
}

/**
 * 运行期窗口 / 任务栏图标使用「开卷」版；未启动时的 exe / 快捷方式 / 安装包使用「叠书」版
 * （electron-builder.yml 的 win.icon 与 nsis 图标）。
 *
 * Windows 任务栏对 ICO（多尺寸 16–256）显示更稳，所以 win32 优先取 icon-open.ico，
 * PNG 只作为其它平台/缺文件时的兜底。打包后这两个文件都在 resources/ 根目录
 * （electron-builder exiraResources）；开发时从 apps/desktop/build/ 读取。
 */
function windowIconPath(): string | undefined {
  const packaged = [
    path.join(process.resourcesPath, 'icon-open.ico'),
    path.join(process.resourcesPath, 'icon-open.png')
  ];
  const development = [
    path.join(app.getAppPath(), 'build', 'icon-open.ico'),
    path.join(app.getAppPath(), 'build', 'icon-open.png')
  ];
  const candidates = process.platform === 'win32' ? [...packaged, ...development] : [
    packaged[1]!,
    development[1]!
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

/** 把渲染进程错误写到 userData/renderer.log，白屏时可直接查看。 */
function logRenderer(message: string): void {
  try {
    const target = path.join(app.getPath('userData'), 'renderer.log');
    mkdirSync(path.dirname(target), { recursive: true });
    appendFileSync(target, `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    // 日志写失败不影响界面。
  }
}

/** 开发模式的 renderer 地址（electron-vite 注入）；生产为空。 */
function rendererDevUrl(): string | null {
  return process.env.ELECTRON_RENDERER_URL?.trim() || null;
}

/**
 * 是否是本应用自己的页面。
 *
 * 只允许 `file://<appPath>/out/renderer/**`（生产）或 dev server 同源地址（开发）；
 * 其它 URL 一律视为外部内容——不附加 preload 信任、不接管导航。
 */
function isAppPageUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const dev = rendererDevUrl();
    if (dev) return url.origin === new URL(dev).origin;
    if (url.protocol !== 'file:') return false;
    const target = path.resolve(fileURLToPath(url));
    const rendererRoot = path.resolve(app.getAppPath(), 'out', 'renderer');
    return target === path.join(rendererRoot, 'index.html') || target.startsWith(`${rendererRoot}${path.sep}`);
  } catch {
    return false;
  }
}

/** 允许交给系统浏览器/邮件客户端的链接（不允许 file://、javascript: 等）。 */
function isExternalLink(rawUrl: string): boolean {
  try {
    return ['http:', 'https:', 'mailto:'].includes(new URL(rawUrl).protocol);
  } catch {
    return false;
  }
}

/** 外部链接统一交给系统处理：应用内不创建新窗口、不导航离开应用页。 */
function openExternalUrl(rawUrl: string): { ok: boolean; message?: string } {
  if (!isExternalLink(rawUrl)) {
    return { ok: false, message: '只允许打开 http/https/mailto 链接' };
  }
  try {
    void shell.openExternal(rawUrl).catch((error) => {
      console.error('[studianda] failed to open external url:', error);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * 窗口导航守卫：渲染进程只能停留在应用页面；外链交给系统浏览器，新窗口一律拒绝。
 * 这样即使页面里出现恶意/误写的链接，也不会让 preload 桥暴露给非应用内容。
 */
function installWebContentsGuards(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalLink(url)) openExternalUrl(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isAppPageUrl(url)) return;
    event.preventDefault();
    if (isExternalLink(url)) openExternalUrl(url);
  });
}

/** 会话级权限：只放行剪贴板，其余（摄像头/麦克风/通知/地理位置等）默认拒绝。 */
const ALLOWED_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write']);
function installSessionGuards(): void {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) =>
    ALLOWED_PERMISSIONS.has(permission)
  );
}

/** IPC 调用是否来自应用自己的页面（token/密钥等敏感通道必须校验）。 */
function isTrustedIpcSender(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  try {
    return isAppPageUrl(event.senderFrame?.url ?? '');
  } catch {
    return false;
  }
}


/** 独立文献窗口的默认尺寸；比主窗口小一些，方便并排对照。 */
const POPOUT_WINDOW_WIDTH = 1180;
const POPOUT_WINDOW_HEIGHT = 860;
const POPOUT_WINDOW_MIN_WIDTH = 900;
const POPOUT_WINDOW_MIN_HEIGHT = 620;

/** 重启后恢复独立文献窗口：状态文件放在 userData 下（不写进资料目录）。 */
const WINDOW_STATE_FILE = 'window-state.json';
const WINDOW_STATE_VERSION = 1;
/** 最多恢复的独立窗口数：状态文件损坏/被改大时也不至于一次弹出太多窗口。 */
const MAX_RESTORED_POPOUT_WINDOWS = 8;
/** move/resize 攒 400ms 再写盘，避免拖动过程中频繁 I/O。 */
const WINDOW_STATE_SAVE_DELAY_MS = 400;

interface ScreenPoint {
  x: number;
  y: number;
}

interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 写进 window-state.json 的窗口矩形。 */
type StoredWindowBounds = ScreenRect;

interface StoredPopoutWindow {
  documentId: string;
  bounds: StoredWindowBounds;
  /** 保存时是否最大化；恢复后按记录再最大化一次。 */
  maximized: boolean;
}

function windowStatePath(): string {
  return path.join(app.getPath('userData'), WINDOW_STATE_FILE);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function pointInRect(point: ScreenPoint, rect: ScreenRect): boolean {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  );
}

/**
 * 独立文献窗口跟随鼠标出现的位置：松手点靠近新窗口左上角，
 * 再夹回鼠标所在显示器的工作区，避免窗口跑到屏幕外。
 *
 * 拖出页签建窗（open-document-window）和跨窗口拖放（drop-document-tab）共用，
 * 保证两处「新窗口出现在鼠标附近」的行为一致。
 */
function popoutWindowBoundsNearPoint(point: ScreenPoint): StoredWindowBounds {
  const area = screen.getDisplayNearestPoint(point).workArea;
  const width = Math.min(POPOUT_WINDOW_WIDTH, Math.max(POPOUT_WINDOW_MIN_WIDTH, area.width - 80));
  const height = Math.min(
    POPOUT_WINDOW_HEIGHT,
    Math.max(POPOUT_WINDOW_MIN_HEIGHT, area.height - 80)
  );
  // 松手点靠近新窗口左上角；再夹回显示器工作区，避免窗口跑到屏幕外。
  const x = Math.min(Math.max(area.x + 8, point.x - 120), area.x + area.width - width - 8);
  const y = Math.min(Math.max(area.y + 8, point.y - 24), area.y + area.height - height - 8);
  return { x, y, width, height };
}

/**
 * 拖放落点：优先用渲染层给的 DragEvent.screenX/screenY（更接近真正松手的瞬间），
 * 只有缺失/格式非法时才退回主进程读到的真实鼠标位置。
 */
function draggedScreenPoint(rawPoint: unknown): ScreenPoint {
  if (rawPoint && typeof rawPoint === 'object') {
    const record = rawPoint as Record<string, unknown>;
    if (isFiniteNumber(record.x) && isFiniteNumber(record.y)) {
      return { x: Math.round(record.x), y: Math.round(record.y) };
    }
  }
  return screen.getCursorScreenPoint();
}

/** 鼠标下（排除来源窗口）的可见应用窗口；用于「拖到另一扇窗口上松手」时合并页签。 */
function appWindowAtPoint(point: ScreenPoint, exclude: BrowserWindow | null): BrowserWindow | null {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win === exclude || win.isDestroyed() || !win.isVisible() || win.isMinimized()) continue;
    if (pointInRect(point, win.getBounds())) return win;
  }
  return null;
}

/** 收集当前独立文献窗口的位置；主窗口不在 popoutWindows 里，因此不会被持久化。 */
function collectStoredPopoutWindows(): StoredPopoutWindow[] {
  const states: StoredPopoutWindow[] = [];
  for (const [win, documentId] of popoutWindows) {
    if (win.isDestroyed()) continue;
    const maximized = win.isMaximized();
    // 最大化/最小化时 getBounds 不是用户摆放的矩形：恢复要用还原后的尺寸/位置。
    const bounds = maximized || win.isMinimized() ? win.getNormalBounds() : win.getBounds();
    if (
      !isFiniteNumber(bounds.x) ||
      !isFiniteNumber(bounds.y) ||
      !isFiniteNumber(bounds.width) ||
      !isFiniteNumber(bounds.height)
    ) {
      continue;
    }
    states.push({
      documentId,
      bounds: {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height)
      },
      maximized
    });
  }
  return states;
}

/**
 * 立即把独立窗口列表写到 userData/window-state.json。
 *
 * 退出前必须同步调用一次：窗口 close 之后列表就空了，不能指望 closed 事件再保存。
 * 写盘失败（磁盘满、目录只读）只影响下次恢复窗口，不阻断使用，因此静默忽略。
 */
function saveWindowStateNow(preferCloseSnapshot = false): void {
  if (windowStateSaveTimer) {
    clearTimeout(windowStateSaveTimer);
    windowStateSaveTimer = null;
  }
  if (windowStateCloseTimer) {
    clearTimeout(windowStateCloseTimer);
    windowStateCloseTimer = null;
  }
  const snapshot = preferCloseSnapshot ? popoutSnapshotBeforeClose : null;
  const popouts = snapshot ?? collectStoredPopoutWindows();
  try {
    const file = windowStatePath();
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ version: WINDOW_STATE_VERSION, popouts }, null, 2),
      'utf8'
    );
    if (snapshot) {
      logRenderer(`[window-state] saved pre-close snapshot popouts=${popouts.length}`);
    }
  } catch {
    // 状态文件只用于恢复窗口位置，写失败不阻断使用。
  }
  // 普通写盘代表当前状态已经可信，关闭前快照不再需要。
  if (!snapshot) popoutSnapshotBeforeClose = null;
}

/** move/resize/maximize/关闭窗口后防抖写盘；退出过程中不再排队。 */
function scheduleWindowStateSave(): void {
  if (quittingApp || restoringPopoutWindows) return;
  if (windowStateSaveTimer) clearTimeout(windowStateSaveTimer);
  windowStateSaveTimer = setTimeout(() => {
    windowStateSaveTimer = null;
    if (!quittingApp) saveWindowStateNow();
  }, WINDOW_STATE_SAVE_DELAY_MS);
}

/** 独立窗口登记 documentId；closed 时移除并更新状态文件。 */
function rememberPopoutWindow(win: BrowserWindow, documentId: string): void {
  popoutWindows.set(win, documentId);
  // 新建窗口立刻落盘：别等 400ms 防抖，否则「开窗后马上从任务管理器结束进程」就恢复不出来。
  // 恢复流程中不能立刻写，否则会把只恢复了一半的窗口列表覆盖回文件。
  if (restoringPopoutWindows || quittingApp) return;
  saveWindowStateNow();
  logRenderer(
    `[window-state] saved popouts=${popoutWindows.size} doc=${documentId}`
  );
}

/** 独立窗口关闭后延迟写盘：给「任务管理器/关机先 close 再退出」留出保存快照的机会。 */
function scheduleWindowStateSaveAfterClose(): void {
  if (quittingApp || restoringPopoutWindows) return;
  if (windowStateCloseTimer) clearTimeout(windowStateCloseTimer);
  windowStateCloseTimer = setTimeout(() => {
    windowStateCloseTimer = null;
    if (quittingApp) return;
    // 应用还在跑，说明用户是真的关掉了这扇窗口：清掉快照，写入当前列表。
    popoutSnapshotBeforeClose = null;
    saveWindowStateNow();
  }, 1500);
}

function forgetPopoutWindow(win: BrowserWindow): void {
  if (!popoutWindows.delete(win)) return;
  scheduleWindowStateSaveAfterClose();
}

function parseStoredBounds(raw: unknown): StoredWindowBounds | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const { x, y, width, height } = record;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

/**
 * 读取上次退出时保存的独立窗口。
 *
 * 严格校验 version/字段/数量：状态文件可能被旧版本、手工编辑或写坏，
 * 坏记录直接跳过，绝不因为恢复窗口让应用起不来。
 */
function readStoredPopoutWindows(): StoredPopoutWindow[] {
  try {
    const file = windowStatePath();
    if (!existsSync(file)) return [];
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      version?: unknown;
      popouts?: unknown;
    } | null;
    if (!parsed || parsed.version !== WINDOW_STATE_VERSION || !Array.isArray(parsed.popouts)) {
      return [];
    }
    const states: StoredPopoutWindow[] = [];
    const seen = new Set<string>();
    for (const entry of parsed.popouts) {
      if (states.length >= MAX_RESTORED_POPOUT_WINDOWS) break;
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const documentId = typeof record.documentId === 'string' ? record.documentId.trim() : '';
      if (!documentId || documentId.length > 200 || seen.has(documentId)) continue;
      const bounds = parseStoredBounds(record.bounds);
      if (!bounds) continue;
      seen.add(documentId);
      states.push({ documentId, bounds, maximized: record.maximized === true });
    }
    return states;
  } catch {
    // 文件不存在/损坏/无权限：当作没有需要恢复的窗口。
    return [];
  }
}

/**
 * 把保存的窗口矩形夹回当前可见显示器的工作区。
 *
 * 上次退出后显示器可能被拔掉、分辨率变过：直接按旧坐标恢复会把窗口放到屏幕外。
 * 先按窗口中心找最近的显示器，再夹回该显示器 workArea。
 */
function clampStoredBoundsToVisibleArea(bounds: StoredWindowBounds): StoredWindowBounds {
  const center: ScreenPoint = {
    x: Math.round(bounds.x + bounds.width / 2),
    y: Math.round(bounds.y + bounds.height / 2)
  };
  const display =
    screen.getAllDisplays().find((candidate) => pointInRect(center, candidate.workArea)) ??
    screen.getDisplayNearestPoint(center);
  const area = display.workArea;
  const width = Math.min(
    Math.max(bounds.width, Math.min(POPOUT_WINDOW_MIN_WIDTH, area.width)),
    area.width
  );
  const height = Math.min(
    Math.max(bounds.height, Math.min(POPOUT_WINDOW_MIN_HEIGHT, area.height)),
    area.height
  );
  const x = Math.min(Math.max(area.x, bounds.x), area.x + area.width - width);
  const y = Math.min(Math.max(area.y, bounds.y), area.y + area.height - height);
  return { x, y, width, height };
}

/**
 * 启动时按记录顺序恢复独立文献窗口。
 *
 * 主进程不校验文献是否还存在：已删除的文献由渲染层显示「文献不存在」页；
 * 单扇窗口恢复失败也不影响其它窗口和主窗口。
 */
function restorePopoutWindows(): void {
  const stored = readStoredPopoutWindows();
  if (stored.length === 0) return;
  restoringPopoutWindows = true;
  try {
    logRenderer(`[window-state] restoring popouts=${stored.length}`);
    for (const state of stored) {
      try {
        const win = createWindow({
          documentId: state.documentId,
          bounds: clampStoredBoundsToVisibleArea(state.bounds)
        });
        if (state.maximized) win.maximize();
        logRenderer(`[window-state] restored doc=${state.documentId}`);
      } catch (error) {
        logRenderer(
          `[window-state] 恢复独立窗口失败 doc=${state.documentId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
  } finally {
    restoringPopoutWindows = false;
  }
}

export interface AppWindowOptions {
  /** 独立文献窗口要打开的文献 id；为空时是普通主窗口。 */
  documentId?: string;
  /** 翻译窗口要定位的起始页；有值时窗口按翻译窗口渲染（不做文献页签恢复）。 */
  translationPage?: number;
  /** 打开翻译窗口的阅读窗口；独立译文窗口只能拖回这里合并。 */
  translationOriginWindow?: BrowserWindow | null;
  /** 独立译文窗口继承的视图与目标语言。 */
  translationView?: 'paragraph' | 'layout';
  translationLanguage?: string;
  /** 窗口初始位置/尺寸（独立窗口跟随拖出位置）。 */
  bounds?: { x?: number; y?: number; width?: number; height?: number };
  /** 是否主窗口（关闭主窗口不会退出应用，最后一个窗口关闭才退出）。 */
  primary?: boolean;
  /** Word 引用选择器小窗：带系统标题栏、只渲染选择器。 */
  wordPicker?: boolean;
}

/**
 * 创建应用窗口。
 *
 * 默认是主窗口；带 documentId 时是「文献独立窗口」：渲染层从 URL 参数知道自己是
 * 单文献窗口，页签不写入共享的 localStorage / 资料库设置，避免两扇窗口互相覆盖。
 */
function createWindow(options: AppWindowOptions = {}): BrowserWindow {
  const primary = options.primary === true || mainWindow === null;
  const workArea = screen.getPrimaryDisplay().workArea;
  const requested = options.bounds ?? {};
  const windowWidth = primary
    ? Math.min(1440, workArea.width)
    : Math.min(requested.width ?? POPOUT_WINDOW_WIDTH, workArea.width);
  const windowHeight = primary
    ? Math.min(900, workArea.height)
    : Math.min(requested.height ?? POPOUT_WINDOW_HEIGHT, workArea.height);
  const windowX = Number.isFinite(requested.x) ? Math.round(requested.x!) : undefined;
  const windowY = Number.isFinite(requested.y) ? Math.round(requested.y!) : undefined;

  const win = new BrowserWindow({
    width: windowWidth,
    height: windowHeight,
    minWidth: primary ? Math.min(1040, windowWidth) : Math.min(POPOUT_WINDOW_MIN_WIDTH, windowWidth),
    minHeight: primary
      ? Math.min(680, windowHeight)
      : Math.min(POPOUT_WINDOW_MIN_HEIGHT, windowHeight),
    ...(windowX != null && windowY != null ? { x: windowX, y: windowY } : {}),
    backgroundColor: '#f4eedf',
    title: options.wordPicker ? '勘读 · 插入引用' : DISPLAY_NAME,
    frame: false,
    icon: windowIconPath(),
    webPreferences: {
      preload: path.join(app.getAppPath(), 'out', 'preload', 'index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 主窗口保持后台计时（整本 OCR/检索轮询）；独立/选择器窗口在后台时允许节流，降低系统负载。
      backgroundThrottling: !primary
    }
  });

  appWindows.add(win);
  if (options.wordPicker) win.removeMenu();
  // 多窗口时才需要全局鼠标监听（窗口拖动合并的松手判定）；单窗口不常驻额外进程。
  if (appWindows.size >= 2) startMergeMouseWatcher();
  if (primary || mainWindow === null) mainWindow = win;
  win.on('focus', () => {
    lastFocusedWindow = win;
  });
  // 整扇窗口合并：窗口被拖动时检查两扇窗口的页签栏是否靠近。
  win.on('move', () => scheduleWindowMerge(win));

  if (options.documentId && options.translationPage !== undefined) {
    translationWindows.set(win, {
      documentId: options.documentId,
      origin: options.translationOriginWindow ?? null
    });
  }

  if (options.documentId && options.translationPage === undefined) {
    // 独立文献窗口：登记 documentId，并在位置/尺寸/最大化变化后防抖写盘，重启后恢复。
    // 翻译窗口不恢复：它依赖当前阅读页，重启后独立恢复意义不大，也避免污染文献窗口列表。
    rememberPopoutWindow(win, options.documentId);
    win.on('close', () => {
      if (quittingApp || restoringPopoutWindows) return;
      // close 发生在窗口销毁前：先把「关闭前仍然存在的独立窗口」整体记下来。
      if (!popoutSnapshotBeforeClose) {
        popoutSnapshotBeforeClose = collectStoredPopoutWindows();
      }
    });
    const queueStateSave = (): void => scheduleWindowStateSave();
    win.on('move', queueStateSave);
    win.on('resize', queueStateSave);
    win.on('maximize', queueStateSave);
    win.on('unmaximize', queueStateSave);
  }

  win.on('maximize', () => win.webContents.send('studianda:window-maximized', true));
  win.on('unmaximize', () => win.webContents.send('studianda:window-maximized', false));
  installWebContentsGuards(win);

  // 渲染进程出错/崩溃时不要静默白屏：记录日志，并自动尝试恢复一次窗口。
  let recoveryAttempts = 0;
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    // Electron 44 的这个事件仍是旧签名：level 0 verbose / 1 info / 2 warning / 3 error。
    if (level === 3) logRenderer(`[console] ${message} (${sourceId}:${line})`);
  });
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    logRenderer(`[did-fail-load] ${code} ${description} ${url}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    logRenderer(`[render-process-gone] ${details.reason} exitCode=${details.exitCode}`);
    if (details.reason !== 'clean-exit' && recoveryAttempts < 2) {
      recoveryAttempts += 1;
      setTimeout(() => {
        if (!win.isDestroyed()) win.reload();
      }, 500);
    }
  });
  win.webContents.on('did-finish-load', () => {
    recoveryAttempts = 0;
  });

  if (primary && workArea.width >= 1200) {
    win.maximize();
  }

  const query: Record<string, string> = {};
  if (options.wordPicker) {
    query.window = 'word-picker';
  }
  if (options.documentId) {
    query.doc = options.documentId;
    if (options.translationPage !== undefined) {
      query.window = 'translation';
      query.page = String(Math.max(1, Math.trunc(options.translationPage)));
      if (options.translationView) query.view = options.translationView;
      if (options.translationLanguage) query.lang = options.translationLanguage;
    } else {
      query.window = 'popout';
    }
  }
  const devUrl = rendererDevUrl();
  if (devUrl) {
    const url = new URL(devUrl);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    void win.loadURL(url.toString());
  } else {
    void win.loadFile(path.join(app.getAppPath(), 'out', 'renderer', 'index.html'), { query });
  }

  win.on('closed', () => {
    appWindows.delete(win);
    tabBarRects.delete(win);
    translationMergeZones.delete(win);
    translationWindows.delete(win);
    if (appWindows.size <= 1) stopMergeMouseWatcher();
    if (mainWindow === win) {
      mainWindow = null;
      // 选择器小窗关闭后是隐藏复用；主窗口没了就必须销毁它，否则 window-all-closed 永远不触发。
      if (wordPickerWindow && !wordPickerWindow.isDestroyed()) {
        wordPickerWindow.destroy();
        wordPickerWindow = null;
      }
    }
    if (lastFocusedWindow === win) lastFocusedWindow = null;
    if (activeTabDrag?.source === win) clearActiveTabDrag(win);
    if (activeTranslationDrag?.source === win) activeTranslationDrag = null;
    if (activeTranslationWindowDrag?.win === win) stopTranslationWindowDrag();
    if (windowMergeCandidate?.source === win || windowMergeCandidate?.target === win) {
      windowMergeCandidate = null;
      clearWindowMergeTimers();
      clearWindowMergeHints();
    }
    if (pendingWindowMerge?.source === win || pendingWindowMerge?.target === win) {
      pendingWindowMerge = null;
    }
    // 用户正常关掉独立窗口：延迟 1.5 秒再写盘；退出流程里 before-quit 会用关闭前快照。
    forgetPopoutWindow(win);
  });
  return win;
}

/** 当前应该承载对话框/更新提示的窗口：优先发起调用的窗口，其次最近焦点窗口。 */
function focusedWindow(event?: IpcMainInvokeEvent | IpcMainEvent): BrowserWindow | null {
  if (event) {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (senderWindow && !senderWindow.isDestroyed()) return senderWindow;
  }
  if (lastFocusedWindow && !lastFocusedWindow.isDestroyed()) return lastFocusedWindow;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  const first = BrowserWindow.getAllWindows()[0];
  return first && !first.isDestroyed() ? first : null;
}


/**
 * Windows 上 SIGTERM 是强制终止，Core 的退出钩子不一定能执行。
 * 主进程在 Core 退出后按 pid 清理它写的 runtime.json，避免 bridge 读到陈旧握手。
 */
function removeCoreRuntimeFile(expectedPid?: number): void {
  if (!dataDir) return;
  const file = path.join(dataDir, RUNTIME_FILE_NAME);
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { pid?: number };
    if (expectedPid == null || parsed.pid === expectedPid) rmSync(file, { force: true });
  } catch {
    // 文件不存在/损坏：忽略。
  }
}

function stopCore(): void {
  shuttingDown = true;
  if (coreRestartTimer) {
    clearTimeout(coreRestartTimer);
    coreRestartTimer = null;
  }
  if (core) {
    const child = core;
    const pid = child.pid;
    // before-quit 不等待 Core 的 exit 事件：Electron 可能先退出，异步回调来不及跑。
    // 因此这里同步按 pid 删除握手文件，再发终止信号。
    removeCoreRuntimeFile(pid);
    child.once('exit', () => removeCoreRuntimeFile(pid));
    try {
      child.kill('SIGTERM');
    } catch {
      // 忽略退出阶段的错误
    }
    core = null;
  }
  // attach 到外部启动的 Core：当前桌面端退出时仍停止它（单客户端语义）；
  // 将来多宿主共享时需要改成引用计数/所有权协议，不能在这里直接杀。
  if (attachedCorePid != null) {
    const pid = attachedCorePid;
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // 进程已退出时忽略
    }
    removeCoreRuntimeFile(pid);
    attachedCorePid = null;
  }
}

/**
 * 更新安装前停止 Core 并等待其退出。
 *
 * Core 是用 `process.execPath` 启动的，进程映像和主程序是同一个 Studianda.exe；
 * 只要还有一个实例在跑，NSIS 覆盖安装就会因文件占用失败。所以这里不能像普通退出那样
 * 发完 SIGTERM 就走，必须等到进程真的退出（超时后强杀兜底）。
 */
async function stopCoreForUpdate(timeoutMs = 6000): Promise<void> {
  if (coreRestartTimer) {
    clearTimeout(coreRestartTimer);
    coreRestartTimer = null;
  }
  shuttingDown = true;
  const child = core;
  const childPid = child?.pid;
  core = null;
  const attached = attachedCorePid;
  attachedCorePid = null;

  if (child && child.exitCode == null && child.signalCode == null) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // 进程可能刚好自己退出
        }
        resolve();
      }, timeoutMs);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
  removeCoreRuntimeFile(childPid);

  if (attached != null) {
    try {
      process.kill(attached, 'SIGTERM');
    } catch {
      // 已退出
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && isProcessAlive(attached)) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (isProcessAlive(attached)) {
      try {
        process.kill(attached, 'SIGKILL');
      } catch {
        // 已被系统回收
      }
    }
    removeCoreRuntimeFile(attached);
  }
}

/** 更新前备份资料：走 Core 的同步备份接口（POST /backups，返回备份记录）。 */
async function backupBeforeUpdate(): Promise<{ ok: boolean; message?: string }> {
  const runtime = readRuntime();
  if (!runtime) return { ok: false, message: '本地服务未运行，无法创建备份' };
  try {
    const response = await fetch(`http://127.0.0.1:${runtime.port}${API_PREFIX}/backups`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [TOKEN_HEADER]: runtime.token
      },
      body: '{}',
      // 大资料库压缩可能较慢：给足 10 分钟，避免备份被误判失败。
      signal: AbortSignal.timeout(10 * 60 * 1000)
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return {
        ok: false,
        message: `备份接口返回 ${response.status}${detail ? `：${detail.slice(0, 120)}` : ''}`
      };
    }
    const record = (await response.json().catch(() => ({}))) as { name?: unknown };
    return { ok: true, message: typeof record.name === 'string' ? record.name : undefined };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/** 更新模块日志写到 userData/update.log：用户反馈更新失败时可直接取这个文件。 */
function logUpdate(message: string): void {
  try {
    const target = path.join(app.getPath('userData'), 'update.log');
    mkdirSync(path.dirname(target), { recursive: true });
    appendFileSync(target, `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    // 日志写失败不影响更新流程
  }
  console.log(message);
}

function ensureUpdateManager(): UpdateManager {
  if (!updateManager) {
    updateManager = new UpdateManager({
      log: logUpdate,
      getWindow: () => focusedWindow(),
      stopCoreForUpdate,
      backupBeforeUpdate
    });
  }
  return updateManager;
}

async function waitForRuntime(timeoutMs = 8000): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (readRuntime()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

/**
 * 保存/删除一个密钥：加密后写入 `userData/secrets.json`。
 *
 * 名字白名单、加密可用性校验与中文拒绝文案都在 shared 的 `SecretFileStore` 里，
 * 与 Core/测试共用同一份实现；加密不可用时抛错，绝不明文落盘。
 */
function saveSecret(name: string, value: string): SecreiSiaius {
  return secretFileStore().save(name, value);
}



let piRuntime: PiRpcClient | null = null;
let piSessionId = '';
let piConnectionScope: 'reader' | 'workspace' = 'reader';
let piHomeDir = '';
let piSender: WebContents | null = null;
let piUnsubscribe: (() => void) | null = null;

interface ChatModelSelection {
  profile: ModelProfileRecord;
  provider: ModelProviderRecord;
  apiKey: string;
}

/**
 * 读取会话指定的模型与服务商密钥；未指定时回退到「用途分配 → 对话」。
 *
 * 模型按会话独立：问答页传入该会话保存的 profile id，只有新会话没有覆盖时才用全局绑定。
 */
async function readChatModelSelection(profileId?: string): Promise<ChatModelSelection | null> {
  try {
    const catalog = await agentCoreRequest('GET', '/model/catalog');
    const data = catalog.data as ModelCatalogRecord | null;
    const wanted = profileId?.trim() ? profileId.trim() : data?.bindings?.chat;
    const profile = data?.profiles?.find((item) => item.id === wanted);
    if (!profile) return null;
    const provider = data?.providers?.find((item) => item.id === profile.provider_id);
    if (!provider) return null;
    let apiKey = '';
    try {
      apiKey = secretFileStore().decrypted()['agent.provider.' + provider.id + '.api_key'] ?? '';
    } catch {
      apiKey = '';
    }
    return { profile, provider, apiKey };
  } catch {
    return null;
  }
}

/** 高级模式：设置开启，所选服务商与当前对话模型一致（DeepSeek 三种协议 / MiMo 仅 OpenAI Chat Completions）。 */
async function resolveNativeWebTools(
  baseUrl: string,
  apiType: 'openai' | 'anthropic' | 'openai-responses'
): Promise<ReturnType<typeof nativeWebToolsFor>> {
  const candidate = nativeWebToolsFor(baseUrl, apiType);
  if (!candidate) return null;
  try {
    const response = await agentCoreRequest('GET', '/web-search/config');
    const config = response.data as { enabled?: unknown; native?: unknown; provider?: unknown } | null;
    // 高级模式必须跟随设置里所选的服务商：Tavily 永不启用，DeepSeek / MiMo 只在两者一致时启用。
    return config?.enabled === true && config?.native === true && config?.provider === candidate ? candidate : null;
  } catch {
    return null;
  }
}

function resolveAgentBridgePath(): string {
  const candidates = [
    path.join(process.resourcesPath, 'agent-bridge.mjs'),
    path.join(process.cwd(), 'packages', 'agent-bridge', 'dist', 'agent-bridge.mjs'),
    path.join(app.getAppPath(), 'packages', 'agent-bridge', 'dist', 'agent-bridge.mjs'),
    path.join(app.getAppPath(), '..', '..', 'packages', 'agent-bridge', 'dist', 'agent-bridge.mjs'),
    path.join(app.getAppPath(), '..', '..', 'packages', 'agent-bridge', 'dist', 'index.js')
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
}

/**
 * 应用退出时的同步清理：内置助手（PI）是子进程，Electron 退出不会自动带走它。
 *
 * Windows 用 taskkill /T 结束进程树；其它平台直接 SIGKILL。
 * 只在这里同步做一次，避免依赖异步 close 协程在退出前跑完。
 */
function killAgentProcessesSync(): void {
  const pids = [piRuntime?.pid].filter(
    (pid): pid is number => typeof pid === 'number' && Number.isInteger(pid)
  );
  for (const pid of pids) {
    try {
      if (process.platform === 'win32') {
        execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          timeout: 5000,
          windowsHide: true
        });
      } else {
        process.kill(pid, 'SIGKILL');
      }
    } catch {
      // 进程可能先自行退出；忽略。
    }
  }
  piUnsubscribe?.();
  piUnsubscribe = null;
  piSender = null;
  piRuntime?.terminate();
  piRuntime = null;
}

/** 读取 app 数据中的 appId 标记；兼容旧版两行 marker。 */
function readOwnerMarker(file: string): [string, string] {
  try {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    return [lines[0]?.trim() ?? '', lines[1]?.trim() ?? ''];
  } catch {
    return ['', ''];
  }
}

function readOwnerTokenFile(file: string): string {
  try { return readFileSync(file, 'utf8').trim(); } catch { return ''; }
}

function readRegistryOwnerToken(): string {
  if (process.platform !== 'win32') return '';
  try {
    const output = execFileSync('reg.exe', ['query', 'HKCU\\Software\\com.studianda.app', '/v', 'OwnerToken'], {
      timeout: 3000,
      encoding: 'utf8',
      windowsHide: true,
    });
    return output.match(/OwnerToken\s+REG_SZ\s+([^\r\n]+)/)?.[1]?.trim() ?? '';
  } catch {
    return '';
  }
}

function writeRegistryOwnerToken(token: string): void {
  if (process.platform !== 'win32') return;
  try {
    execFileSync('reg.exe', ['add', 'HKCU\\Software\\com.studianda.app', '/v', 'OwnerToken', '/t', 'REG_SZ', '/d', token, '/f'], {
      timeout: 3000,
      windowsHide: true,
    });
  } catch {
    // 写注册表失败时保留 marker；卸载器会因 token 不匹配而保守地不删除用户数据。
  }
}

function ensureUserDataOwnerMarker(): void {
  try {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    const appIdFile = path.join(dir, '.studianda-owner');
    const tokenFile = path.join(dir, '.studianda-owner-token');
    const [appId, legacyMarkerToken] = readOwnerMarker(appIdFile);
    if (appId && appId !== 'com.studianda.app') return;
    const fileToken = readOwnerTokenFile(tokenFile);
    const registryToken = readRegistryOwnerToken();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const existing = fileToken || registryToken || legacyMarkerToken;
    const token = isUuid.test(existing) ? existing : randomUUID();
    // appId 与 token 分文件，避免 NSIS 读多行 marker 时受换行影响。
    writeFileSync(appIdFile, 'com.studianda.app', 'utf8');
    writeFileSync(tokenFile, token, 'utf8');
    writeRegistryOwnerToken(token);
  } catch {
    // 标记失败不应阻止应用启动；卸载器会因缺少/不匹配标记而不删除用户数据。
  }
}

/**
 * 把打包内的 Word 加载项模板同步到 Word STARTUP。
 *
 * 安装器也会复制一次；这里再同步是为了兜住「安装/升级时 Word 正在运行、模板被占用」的情况：
 * 每次启动比对内容，不同就原子替换，失败则下次启动再试。
 */
function bundledWordAddinTemplatePath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'word-addin', 'Studianda.dotm')
    : // 开发期：apps/desktop/word-addin/Studianda.dotm（打包后走上一分支的 resources）。
      path.join(app.getAppPath(), 'word-addin', 'Studianda.dotm');
}

/**
 * 卸载前由安装器调用（`Studianda.exe --uninstall-word-addin`）：
 * 只有 STARTUP 模板与随包模板逐字节哈希一致（确认是我们装的那份）才删除；
 * 同名但不是我们的文件保持原样，避免误删用户/其他插件的模板。
 */
function uninstallWordAddinTemplate(): void {
  const appData = app.getPath('appData');
  const target = wordAddinTargetPath(appData);
  const logFile = path.join(app.getPath('temp'), 'studianda-uninstall-word-addin.log');
  const log = (message: string): void => {
    try {
      appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
    } catch {
      // 日志失败不影响清理。
    }
    console.error('[word-addin] uninstall:', message);
  };
  log(`start appData=${appData} target=${target}`);
  try {
    const source = bundledWordAddinTemplatePath();
    const outcome = removeOwnWordAddinTemplate({
      targetPath: target,
      sourcePath: existsSync(source) ? source : undefined,
      markerPath: path.join(appData, 'Studianda', WORD_ADDIN_MARKER_FILE),
      log
    });
    log(`template cleanup: ${outcome}`);
  } catch (error) {
    log(`crashed: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    // 桥接文件带本机 token，卸载时应删除；同意记录也一并清除，重装后须重新明确启用。
    rmSync(path.join(appData, 'Studianda', 'word-addin.json'), { force: true });
    rmSync(path.join(appData, 'Studianda', WORD_ADDIN_MARKER_FILE), { force: true });
    rmSync(wordAddinConsentPath(appData), { force: true });
    log('removed bridge/marker/consent');
  } catch {
    // 忽略：文件可能不存在。
  }
}

interface WordAddinIntegrationStatus {
  supported: boolean;
  /** 用户已明确同意启用（新版本才开始写入 STARTUP 并随启动同步更新）。 */
  enabled: boolean;
  /** Word STARTUP 中存在同名模板（可能是旧版自动安装的，未必属于本版本同意范围）。 */
  installed: boolean;
  /** 已安装模板与当前随包模板逐字节一致。 */
  current: boolean;
}

function wordAddinIntegrationStatus(): WordAddinIntegrationStatus {
  const supported = process.platform === 'win32';
  const appData = app.getPath('appData');
  const target = wordAddinTargetPath(appData);
  let installed = false;
  let current = false;
  try {
    installed = existsSync(target);
    if (installed) {
      const source = bundledWordAddinTemplatePath();
      if (existsSync(source)) {
        const sha256 = (file: string): string =>
          createHash('sha256').update(readFileSync(file)).digest('hex');
        current = sha256(target) === sha256(source);
      }
    }
  } catch {
    // 读取失败按“未安装/非最新”展示，具体操作错误由启用或停用操作返回。
  }
  return {
    supported,
    enabled: supported && readWordAddinConsent(appData),
    installed,
    current
  };
}

/** 仅用户明确同意后才同步模板；失败会在下次启动重试。 */
function syncBundledWordAddin(): void {
  try {
    const appData = app.getPath('appData');
    syncWordAddinTemplate({
      sourcePath: bundledWordAddinTemplatePath(),
      targetPath: wordAddinTargetPath(appData),
      markerPath: path.join(appData, 'Studianda', WORD_ADDIN_MARKER_FILE),
      log: (message) => console.error('[word-addin]', message)
    });
  } catch (error) {
    console.error('[word-addin] sync crashed:', error instanceof Error ? error.message : error);
  }
}

/** 打开（或聚焦）Word 选择器小窗；主进程轮询与渲染层 IPC 共用。 */
function openWordPickerWindow(pendingKind = 'citation'): { ok: boolean; message: string } {
  try {
    if (wordPickerWindow && !wordPickerWindow.isDestroyed()) {
      if (wordPickerWindow.isMinimized()) wordPickerWindow.restore();
      // 窗口只是隐藏（用户关过）时再显示；已经可见就不要再抢焦点。
      if (!wordPickerWindow.isVisible()) {
        // 窗口是复用的：不同面板高度/宽度不同，出窗前按请求类型调整。
        wordPickerWindow.setContentSize(
          wordPickerWindowWidth(pendingKind),
          wordPickerWindowHeight(pendingKind)
        );
        wordPickerWindow.show();
        wordPickerWindow.focus();
      }
      return { ok: true, message: '' };
    }
    const win = createWindow({
      wordPicker: true,
      primary: false,
      bounds: {
        width: wordPickerWindowWidth(pendingKind),
        height: wordPickerWindowHeight(pendingKind)
      }
    });
    wordPickerWindow = win;
    win.setAlwaysOnTop(true);
    // 关窗 = 隐藏并保留渲染进程：下次出窗不用再冷启动整包 JS（用户反馈弹窗慢）。
    win.on('close', (event) => {
      if (quittingApp || win.isDestroyed()) return;
      event.preventDefault();
      win.hide();
      // 用户直接把小窗关掉而没有选「关闭」按钮时，Word 宏还在等：主动取消请求。
      void cancelPendingWordAddinRequests();
    });
    win.on('closed', () => {
      if (wordPickerWindow === win) wordPickerWindow = null;
    });
    return { ok: true, message: '' };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/** Core 里是否有等待处理的 Word 请求，并返回第一条的 kind（决定选择器窗口尺寸）。 */
async function pendingWordAddinKind(): Promise<string | null> {
  const runtime = readRuntime();
  if (!runtime) return null;
  const response = await fetch(
    `http://127.0.0.1:${runtime.port}${API_PREFIX}/word-addin/requests?status=pending`,
    {
      headers: { [TOKEN_HEADER]: runtime.token },
      // Core 卡住时不要把一个探测请求拖过好几个 tick。
      signal: AbortSignal.timeout(2000)
    }
  );
  if (!response.ok) return null;
  const pending: unknown = await response.json();
  if (!Array.isArray(pending) || pending.length === 0) return null;
  const first = pending[0] as { kind?: unknown } | null;
  return typeof first?.kind === 'string' ? first.kind : 'citation';
}

/** 小窗被关掉（含点 X）时取消还 pending 的 Word 请求，避免 Word 宏一直等下去。 */
async function cancelPendingWordAddinRequests(): Promise<void> {
  const runtime = readRuntime();
  if (!runtime) return;
  const base = `http://127.0.0.1:${runtime.port}${API_PREFIX}/word-addin/requests`;
  try {
    const response = await fetch(`${base}?status=pending`, {
      headers: { [TOKEN_HEADER]: runtime.token },
      signal: AbortSignal.timeout(2000)
    });
    if (!response.ok) return;
    const pending = (await response.json()) as Array<{ id?: unknown }>;
    if (!Array.isArray(pending)) return;
    await Promise.all(
      pending.map(async (entry) => {
        if (typeof entry?.id !== 'string') return;
        await fetch(`${base}/${encodeURIComponent(entry.id)}/cancel`, {
          method: 'POST',
          headers: { [TOKEN_HEADER]: runtime.token },
          signal: AbortSignal.timeout(2000)
        }).catch(() => undefined);
      })
    );
  } catch {
    // Core 已退出：请求随进程消失，不用处理。
  }
}

/** 选择器窗口高度：设置面板比文献列表短，插件小窗不要留一大片空白。 */
function wordPickerWindowHeight(kind: string): number {
  if (kind === 'document-settings') return 690;
  if (kind === 'document-audit') return 780;
  if (kind === 'author-note') return 820;
  if (kind === 'typeset-settings') return 760;
  if (kind === 'typeset-library') return 900;
  if (kind === 'citation-styles') return 900;
  if (kind === 'journal-abbreviations') return 760;
  return 900;
}


/** 选择器窗口宽度：样式库 / 排版库是双栏布局，给宽一点；其他面板保持窄窗。 */
function wordPickerWindowWidth(kind: string): number {
  if (kind === 'typeset-library') return 1040;
  if (kind === 'citation-styles') return 1000;
  if (kind === 'journal-abbreviations') return 820;
  return 760;
}

/**
 * 主进程直接轮询 Word 请求，代替渲染层 watcher：
 * 渲染层在主窗口最小化/后台时定时器会被节流到 1s，导致「点了按钮要等一下才弹窗」。
 *
 * 只有用户启用 Word 集成后才启动（默认禁用时零轮询），并采用自适应间隔：
 * 有待处理请求时 500ms，连续空轮询逐步放慢到 800 → 1200 → 2000ms。
 */
function scheduleWordAddinPoll(generation: number, delayMs: number): void {
  if (!wordAddinWatchActive || generation !== wordAddinWatchGeneration) return;
  if (wordAddinWatchTimer) return;
  wordAddinWatchTimer = setTimeout(() => {
    wordAddinWatchTimer = null;
    void pollWordAddinRequests(generation);
  }, delayMs);
}

async function pollWordAddinRequests(generation: number): Promise<void> {
  if (!wordAddinWatchActive || generation !== wordAddinWatchGeneration) return;
  // 上一轮请求还没完成（Core 慢/卡）：让出本轮，稍后再试，避免并发叠加。
  if (wordAddinWatchBusy) {
    scheduleWordAddinPoll(generation, 500);
    return;
  }
  // 主窗口还没建好时不要先开选择器（createWindow 会把第一个窗口当主窗口）。
  if (!mainWindow) {
    wordAddinWatchIdlePolls += 1;
    scheduleWordAddinPoll(generation, wordAddinWatchDelay(false, wordAddinWatchIdlePolls));
    return;
  }
  wordAddinWatchBusy = true;
  let pending = false;
  try {
    const kind = await pendingWordAddinKind();
    if (kind) {
      pending = true;
      openWordPickerWindow(kind);
    }
  } catch {
    // Core 还没起来/正在退出：按空轮询退避，稍后再试。
  } finally {
    wordAddinWatchBusy = false;
  }
  if (!wordAddinWatchActive || generation !== wordAddinWatchGeneration) return;
  wordAddinWatchIdlePolls = pending ? 0 : wordAddinWatchIdlePolls + 1;
  scheduleWordAddinPoll(generation, wordAddinWatchDelay(pending, wordAddinWatchIdlePolls));
}

function startWordAddinRequestWatcher(): void {
  if (wordAddinWatchActive) return;
  wordAddinWatchActive = true;
  wordAddinWatchIdlePolls = 0;
  wordAddinWatchGeneration += 1;
  void pollWordAddinRequests(wordAddinWatchGeneration);
}

function stopWordAddinRequestWatcher(): void {
  wordAddinWatchActive = false;
  wordAddinWatchGeneration += 1;
  if (wordAddinWatchTimer) {
    clearTimeout(wordAddinWatchTimer);
    wordAddinWatchTimer = null;
  }
  wordAddinWatchIdlePolls = 0;
}

app.whenReady().then(async () => {
  // Called by the NSIS uninstaller before files are removed: hash-check and only delete
  // our own Word add-in template, then exit without showing any window.
  if (process.argv.includes('--uninstall-word-addin')) {
    uninstallWordAddinTemplate();
    app.quit();
    return;
  }
  migrateLegacyUserData();
  ensureUserDataOwnerMarker();
  // 不再静默安装或更新 Word 宏模板：只有用户在「设置 → Word 集成」明确启用后才同步并开始轮询。
  if (process.platform === 'win32' && readWordAddinConsent(app.getPath('appData'))) {
    syncBundledWordAddin();
    startWordAddinRequestWatcher();
  }
  protocol.handle('studianda-asset', async (request) => {
    const url = new URL(request.url);
    // 渲染进程静态资源（pdf.js 的 cmaps/wasm/standard_fonts/iccs 等）用无主机名的
    // `studianda-asset:///cmaps/...`；note-assets 用 `studianda-asset://note-assets/<文件>`。
    // 这里把 hostname + pathname 拼回相对路径统一处理。
    const relative = decodeURIComponent(`${url.hostname ?? ''}${url.pathname}`)
      .replace(/^\/+/, '')
      // 兼容旧版渲染进程/缓存里可能出现的 `studianda-asset://app/...` 写法：
      // 避免再解析成 out/renderer/app/... 导致 cmaps/wasm 404。
      .replace(/^app\//, '');
    if (relative.includes('..')) return new Response('Not found', { status: 404 });
    // 笔记/批注图片：存于当前数据目录的 note-assets/，只允许该子目录，避免任意文件读取。
    if (relative.startsWith('note-assets/')) {
      const base = dataDir ? path.join(dataDir, 'note-assets') : '';
      const name = relative.slice('note-assets/'.length);
      if (!base || !name || name.includes('/') || name.includes('\\')) {
        return new Response('Not found', { status: 404 });
      }
      const target = path.join(base, name);
      if (!target.startsWith(`${base}${path.sep}`)) {
        return new Response('Not found', { status: 404 });
      }
      const ext = path.extname(target).toLowerCase();
      const isImage =
        ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.gif' || ext === '.webp';
      const type = isImage
        ? ext === '.png'
          ? 'image/png'
          : ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.gif'
              ? 'image/gif'
              : 'image/webp'
        : 'application/octet-stream';
      try {
        // 始终返回原图字节：已移除缩略图功能，不再读取或回退到任何 .preview.jpg。
        const data = await readFile(target);
        return new Response(data, {
          headers: {
            'content-type': type,
            'access-control-allow-origin': '*',
            'cache-control': 'public, max-age=86400'
          }
        });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    }
    const target = path.join(app.getAppPath(), 'out', 'renderer', relative);
    try {
      const data = await readFile(target);
      const ext = path.extname(target).toLowerCase();
      const type =
        ext === '.bcmap'
          ? 'application/octet-stream'
          : ext === '.wasm'
            ? 'application/wasm'
            : ext === '.pfb' || ext === '.ttf'
              ? 'application/octet-stream'
              : ext === '.icc'
                ? 'application/octet-stream'
                : ext === '.js'
                  ? 'text/javascript'
                  : 'application/octet-stream';
      return new Response(data, {
        headers: {
          'content-type': type,
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=3600'
        }
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  // 无边框窗口按钮必须作用在「发起调用的窗口」上：多窗口时不能再固定操作主窗口。
  ipcMain.on('studianda:window-minimize', (event) => focusedWindow(event)?.minimize());
  ipcMain.on('studianda:window-toggle-maximize', (event) => {
    const win = focusedWindow(event);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on('studianda:window-close', (event) => focusedWindow(event)?.close());
  ipcMain.handle('studianda:window-is-maximized', (event) => {
    return focusedWindow(event)?.isMaximized() ?? false;
  });

  /**
   * 把文献页签弹出成独立窗口（对照阅读）。
   *
   * 位置跟随鼠标（拖出页签时就是松手的位置）：用户从页签拖到窗口外松手，
   * 新窗口出现在鼠标附近，符合浏览器「把标签页拖成新窗口」的习惯。
   */
  ipcMain.handle('studianda:open-document-window', (event, rawDocumentId: unknown) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    if (
      typeof rawDocumentId !== 'string' ||
      !rawDocumentId.trim() ||
      rawDocumentId.length > 200
    ) {
      return { ok: false, message: '文献 id 无效' };
    }
    const documentId = rawDocumentId.trim();
    try {
      createWindow({
        documentId,
        bounds: popoutWindowBoundsNearPoint(screen.getCursorScreenPoint())
      });
      return { ok: true, message: '' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  /**
   * 打开独立翻译窗口：不在阅读页上覆盖译文，而是在另一扇窗口里逐段/版式对照。
   * 只接受本应用页面调用；页码非法时退回第 1 页，不让参数错误阻断打开。
   */
  ipcMain.handle(
    'studianda:open-translation-window',
    (event, rawDocumentId: unknown, rawPage: unknown, rawOptions: unknown) => {
      if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
      if (
        typeof rawDocumentId !== 'string' ||
        !rawDocumentId.trim() ||
        rawDocumentId.length > 200
      ) {
        return { ok: false, message: '文献 id 无效' };
      }
      const page = Number.isFinite(Number(rawPage)) ? Math.max(1, Math.trunc(Number(rawPage))) : 1;
      const options =
        rawOptions && typeof rawOptions === 'object'
          ? (rawOptions as { view?: unknown; targetLanguage?: unknown })
          : {};
      const view = options.view === 'layout' ? 'layout' : undefined;
      const targetLanguage =
        typeof options.targetLanguage === 'string' && options.targetLanguage.trim()
          ? options.targetLanguage.trim().slice(0, 40)
          : undefined;
      try {
        createWindow({
          documentId: rawDocumentId.trim(),
          translationPage: page,
          translationOriginWindow: BrowserWindow.fromWebContents(event.sender),
          ...(view ? { translationView: view } : {}),
          ...(targetLanguage ? { translationLanguage: targetLanguage } : {}),
          bounds: popoutWindowBoundsNearPoint(screen.getCursorScreenPoint())
        });
        return { ok: true, message: '' };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    }
  );

  /** 关闭指定文献的独立译文窗口；拖回原阅读窗口合并时使用。 */
  function closeTranslationWindowsFor(documentId: string): void {
    for (const [win, info] of translationWindows) {
      if (info.documentId !== documentId || win.isDestroyed()) continue;
      win.close();
    }
  }

  ipcMain.on(
    'studianda:translation-drag-start',
    (event, rawDocumentId: unknown, rawKind: unknown) => {
      if (!isTrustedIpcSender(event)) return;
      if (typeof rawDocumentId !== 'string' || !rawDocumentId || rawDocumentId.length > 200) {
        return;
      }
      const kind: 'panel' | 'window' = rawKind === 'window' ? 'window' : 'panel';
      activeTranslationDrag = {
        source: BrowserWindow.fromWebContents(event.sender),
        documentId: rawDocumentId,
        kind,
        accepted: false
      };
    }
  );

  /**
   * 目标阅读窗口接受译文拖放。只标记会话，不在这里打开面板：
   * 目标窗口的 drop 处理器会同步展开译文栏，避免依赖额外一次 IPC 往返。
   */
  ipcMain.handle(
    'studianda:translation-drop-accept',
    (event, rawDocumentId: unknown): boolean => {
      if (!isTrustedIpcSender(event)) return false;
      const session = activeTranslationDrag;
      if (!session || session.documentId !== rawDocumentId) return false;
      const target = BrowserWindow.fromWebContents(event.sender);
      if (!target || target.isDestroyed()) return false;
      // 译文窗口自身不能作为合并目标；必须回到这篇文献最初打开的阅读窗口。
      if (translationWindows.has(target)) return false;
      // 译文栏自身没有“合并回自己”的动作：拖出面板就弹出独立窗口。
      if (session.kind === 'panel') return false;
      const sourceInfo = session.source ? translationWindows.get(session.source) : null;
      if (!sourceInfo?.origin || sourceInfo.origin.isDestroyed() || target !== sourceInfo.origin) {
        return false;
      }
      session.accepted = true;
      return true;
    }
  );

  /**
   * 来源窗口结束拖动。返回 merged / popout / none：
   * - merged：目标阅读窗口已展开译文栏；若是独立译文窗口，主进程关掉来源窗；
   * - popout：落在应用窗口之外，由来源渲染层打开独立窗口（带当前页/视图）；
   * - none：落在来源窗口或其他文献窗口上，保持原状，绝不把 A 的译文合进 B。
   */
  ipcMain.handle(
    'studianda:translation-drag-finish',
    (event, rawDocumentId: unknown, rawPoint: unknown) => {
      if (!isTrustedIpcSender(event)) return { action: 'none' as const };
      const session = activeTranslationDrag;
      activeTranslationDrag = null;
      if (!session || session.documentId !== rawDocumentId) return { action: 'none' as const };
      const source = BrowserWindow.fromWebContents(event.sender);
      if (!source || source.isDestroyed() || session.source !== source) {
        return { action: 'none' as const };
      }
      if (session.accepted) {
        if (session.kind === 'window') closeTranslationWindowsFor(session.documentId);
        return { action: 'merged' as const };
      }
      if (session.kind === 'window') return { action: 'none' as const };
      const point = draggedScreenPoint(rawPoint);
      const insideSourcePanel =
        Boolean(rawPoint && typeof rawPoint === 'object') &&
        (rawPoint as { insideSourcePanel?: unknown }).insideSourcePanel === true;
      // 在译文栏自身区域内松手：取消。
      if (insideSourcePanel) return { action: 'none' as const };
      const target = appWindowAtPoint(point, source);
      // 落在另一扇应用窗口（尤其是另一篇文献的阅读窗口）上：拒绝合并，也不自动弹窗。
      if (target) return { action: 'none' as const };
      // 拖出译文栏（即使还在本阅读窗口的正文区域）也按页签逻辑弹出独立窗口。
      return { action: 'popout' as const };
    }
  );

  /**
   * 独立译文窗口原生拖动：主进程定时把窗口移到鼠标位置，让窗口本身跟手。
   * 松手时若鼠标落在原阅读窗口内，通知原窗口展开译文栏并关闭来源窗。
   */
  ipcMain.handle(
    'studianda:translation-window-drag-start',
    (event, rawDocumentId: unknown, rawState: unknown): boolean => {
      if (!isTrustedIpcSender(event)) return false;
      if (typeof rawDocumentId !== 'string' || !rawDocumentId) return false;
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return false;
      const info = translationWindows.get(win);
      if (!info || info.documentId !== rawDocumentId) return false;
      stopTranslationWindowDrag();
      const state =
        rawState && typeof rawState === 'object'
          ? (rawState as { view?: unknown; targetLanguage?: unknown })
          : {};
      const bounds = win.getBounds();
      const cursor = screen.getCursorScreenPoint();
      win.setOpacity(0.72);
      activeTranslationWindowDrag = {
        win,
        documentId: rawDocumentId,
        origin: info.origin,
        // 拖动期间尺寸必须固定：Windows + 缩放显示下 win.setPosition 会让窗口每次调用都变大，
        // 所以这里记下原始尺寸，移动时用 setBounds 显式带上宽高。
        width: bounds.width,
        height: bounds.height,
        lastX: bounds.x,
        lastY: bounds.y,
        offsetX: cursor.x - bounds.x,
        offsetY: cursor.y - bounds.y,
        state: {
          ...(state.view === 'layout' ? { view: 'layout' as const } : {}),
          ...(typeof state.targetLanguage === 'string' && state.targetLanguage
            ? { targetLanguage: state.targetLanguage }
            : {})
        },
        previewSide: null
      };
      return true;
    }
  );

  // 只在指针移动时挪窗口：不用定时器，避免松手事件丢失后窗口一直移动。
  ipcMain.on('studianda:translation-window-drag-move', (event) => {
    if (!isTrustedIpcSender(event)) return;
    const drag = activeTranslationWindowDrag;
    const source = BrowserWindow.fromWebContents(event.sender);
    if (!drag || drag.win !== source || drag.win.isDestroyed()) return;
    const current = screen.getCursorScreenPoint();
    const nextX = current.x - drag.offsetX;
    const nextY = current.y - drag.offsetY;
    if (nextX !== drag.lastX || nextY !== drag.lastY) {
      drag.lastX = nextX;
      drag.lastY = nextY;
      // 显式带宽高：setPosition 在缩放显示下会逐次放大窗口（Electron/Windows 行为）。
      drag.win.setBounds({ x: nextX, y: nextY, width: drag.width, height: drag.height });
    }
    const origin = drag.origin;
    const side =
      origin && !origin.isDestroyed() ? translationMergeSideAt(origin, current) : null;
    if (side !== drag.previewSide) {
      drag.previewSide = side;
      if (origin && !origin.isDestroyed()) {
        origin.webContents.send('studianda:translation-merge-preview', side);
      }
    }
  });

  ipcMain.handle(
    'studianda:translation-window-drag-end',
    (event, rawDocumentId: unknown) => {
      if (!isTrustedIpcSender(event)) return { action: 'none' as const };
      const drag = activeTranslationWindowDrag;
      const source = BrowserWindow.fromWebContents(event.sender);
      if (!drag || drag.win !== source || drag.documentId !== rawDocumentId) {
        stopTranslationWindowDrag();
        return { action: 'none' as const };
      }
      const cursor = screen.getCursorScreenPoint();
      const side =
        drag.origin && !drag.origin.isDestroyed()
          ? translationMergeSideAt(drag.origin, cursor)
          : null;
      stopTranslationWindowDrag();
      if (drag.origin && !drag.origin.isDestroyed() && side) {
        drag.origin.webContents.send('studianda:translation-merge', drag.documentId, {
          ...drag.state,
          side
        });
        drag.win.close();
        return { action: 'merged' as const };
      }
      if (!drag.win.isDestroyed()) drag.win.focus();
      return { action: 'none' as const };
    }
  );

  /**
   * 翻译窗口 → 阅读窗口的定位中继。
   * 只转发结构化页码与归一化 bbox；不转发文字，避免把译文内容写进 IPC 日志。
   */
  ipcMain.on('studianda:translation-reveal', (event, rawPayload: unknown) => {
    if (!isTrustedIpcSender(event)) return;
    if (!rawPayload || typeof rawPayload !== 'object') return;
    const payload = rawPayload as {
      documentId?: unknown;
      page?: unknown;
      bbox?: unknown;
      segmentId?: unknown;
      anchorId?: unknown;
      mode?: unknown;
    };
    if (
      typeof payload.documentId !== 'string' ||
      !payload.documentId ||
      typeof payload.page !== 'number' ||
      !Number.isInteger(payload.page) ||
      !Array.isArray(payload.bbox) ||
      payload.bbox.length !== 4 ||
      !payload.bbox.every((value) => typeof value === 'number' && Number.isFinite(value))
    ) {
      return;
    }
    const source = BrowserWindow.fromWebContents(event.sender);
    const message = {
      documentId: payload.documentId,
      page: payload.page,
      bbox: payload.bbox as [number, number, number, number],
      ...(typeof payload.segmentId === 'string' ? { segmentId: payload.segmentId } : {}),
      ...(typeof payload.anchorId === 'string' ? { anchorId: payload.anchorId } : {}),
      mode: payload.mode === 'click' ? 'click' : 'hover'
    };
    for (const win of BrowserWindow.getAllWindows()) {
      if (win === source || win.isDestroyed()) continue;
      win.webContents.send('studianda:translation-reveal', message);
    }
  });

  /**
   * 阅读窗口翻页 → 独立译文窗口跟随。
   * 只转发文献 id 与页码；译文栏在阅读页内部，不依赖这条 IPC。
   */
  ipcMain.on(
    'studianda:translation-page',
    (event, rawDocumentId: unknown, rawPage: unknown) => {
      if (!isTrustedIpcSender(event)) return;
      if (typeof rawDocumentId !== 'string' || !rawDocumentId || rawDocumentId.length > 200) {
        return;
      }
      if (typeof rawPage !== 'number' || !Number.isInteger(rawPage) || rawPage < 1) return;
      const source = BrowserWindow.fromWebContents(event.sender);
      for (const win of BrowserWindow.getAllWindows()) {
        if (win === source || win.isDestroyed()) continue;
        win.webContents.send('studianda:translation-page', rawDocumentId, rawPage);
      }
    }
  );

  // 页签拖动会话：来源窗口通知主进程，主进程广播给其它窗口显示可放置提示。
  ipcMain.on('studianda:tab-drag-start', (event, rawDocumentId: unknown) => {
    if (!isTrustedIpcSender(event)) return;
    if (
      typeof rawDocumentId !== 'string' ||
      !rawDocumentId.trim() ||
      rawDocumentId.length > 200
    ) {
      return;
    }
    const source = BrowserWindow.fromWebContents(event.sender);
    activeTabDrag = { source, documentId: rawDocumentId.trim() };
    broadcastTabDragActive(true, source);
  });
  ipcMain.on('studianda:tab-drag-end', (event) => {
    if (!isTrustedIpcSender(event)) return;
    clearActiveTabDrag(BrowserWindow.fromWebContents(event.sender));
  });
  // 目标窗口在自己的内容上松开：不走 dragend 坐标，直接用拖动会话把文献并入本窗口。
  ipcMain.handle('studianda:accept-dropped-tab', (event) => {
    if (!isTrustedIpcSender(event)) return { action: 'none' };
    const target = BrowserWindow.fromWebContents(event.sender);
    const drag = activeTabDrag;
    if (!drag || !target || target === drag.source) return { action: 'none' };
    activeTabDrag = null;
    broadcastTabDragActive(false);
    target.webContents.send('studianda:document-tab-received', drag.documentId);
    // 来源窗口即使拖拽事件丢失也要把页签移除：保证「移动」而不是「复制」。
    drag.source?.webContents.send('studianda:document-tab-removed', drag.documentId);
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
    return { action: 'merged' };
  });

  /* ---- 整扇窗口合并：渲染层上报页签栏位置，主进程判断窗口是否拖到另一窗口页签旁 ---- */
  ipcMain.on('studianda:set-tabbar-rect', (event, rawRect: unknown) => {
    if (!isTrustedIpcSender(event)) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (!rawRect || typeof rawRect !== 'object') {
      tabBarRects.delete(win);
      return;
    }
    const record = rawRect as Record<string, unknown>;
    const { x, y, width, height } = record;
    if (
      !isFiniteNumber(x) ||
      !isFiniteNumber(y) ||
      !isFiniteNumber(width) ||
      !isFiniteNumber(height) ||
      width <= 0 ||
      height <= 0
    ) {
      tabBarRects.delete(win);
      return;
    }
    tabBarRects.set(win, { x, y, width, height });
  });

  // 阅读窗口上报顶部左/右合并区；独立译文窗口拖动时主进程据此显示预览并决定落点。
  ipcMain.on('studianda:translation-merge-zones', (event, rawZones: unknown) => {
    if (!isTrustedIpcSender(event)) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    const isZone = (value: unknown): value is { x: number; y: number; width: number; height: number } => {
      if (!value || typeof value !== 'object') return false;
      const record = value as Record<string, unknown>;
      return (
        isFiniteNumber(record.x) &&
        isFiniteNumber(record.y) &&
        isFiniteNumber(record.width) &&
        isFiniteNumber(record.height) &&
        record.width > 0 &&
        record.height > 0
      );
    };
    if (!rawZones || typeof rawZones !== 'object') {
      translationMergeZones.delete(win);
      return;
    }
    const record = rawZones as Record<string, unknown>;
    if (!isZone(record.left) || !isZone(record.right)) {
      translationMergeZones.delete(win);
      return;
    }
    translationMergeZones.set(win, { left: record.left, right: record.right });
  });

  // 源窗口提交页签会话：主进程转发给目标窗口；目标窗口应用后 ack，再关闭来源窗口。
  ipcMain.handle('studianda:complete-window-merge', (event, payload: unknown) => {
    if (!isTrustedIpcSender(event)) return { ok: false };
    const source = BrowserWindow.fromWebContents(event.sender);
    const pending = pendingWindowMerge;
    if (!pending || source !== pending.source) return { ok: false };
    if (pending.target.isDestroyed()) {
      pendingWindowMerge = null;
      return { ok: false };
    }
    pending.target.webContents.send(
      'studianda:window-merge-payload',
      payload,
      pending.source === mainWindow
    );
    return { ok: true };
  });

  ipcMain.on('studianda:window-merge-applied', (event) => {
    if (!isTrustedIpcSender(event)) return;
    const target = BrowserWindow.fromWebContents(event.sender);
    const pending = pendingWindowMerge;
    if (!pending || target !== pending.target) return;
    pendingWindowMerge = null;
    const source = pending.source;
    const sourceWasPrimary = source === mainWindow;
    // 合并后来源窗口的页签已经属于目标窗口：从持久化列表里移除，避免重启时又恢复一份。
    popoutWindows.delete(source);
    if (sourceWasPrimary) {
      // 主窗口整扇并入独立窗口：目标窗口升格为主窗口，从独立窗口恢复列表移除，
      // 它的页签由渲染层写入资料库设置，下次启动恢复成主窗口的页签。
      popoutWindows.delete(target);
      mainWindow = target;
    }
    if (!source.isDestroyed()) source.close();
    if (!target.isDestroyed()) {
      target.show();
      target.focus();
    }
    scheduleWindowStateSave();
  });

  /**
   * 拖动页签到其它窗口（桌面壳内部动作，不是系统级拖放）。
   *
   * 渲染层在 drag-end 时报告用户意图与自己知道的位置：
   * - mode='content'：页签被拖进「内容区」，恒在鼠标位置新建一扇独立文献窗口；
   * - mode='outside'：鼠标下是另一扇应用窗口时把文献合并给它（目标窗口自己打开该文献），
   *   否则同样新建独立窗口。
   * 落点优先用渲染层传入的 DragEvent.screenX/screenY（可选第三参数），
   * 缺失/非法时退回主进程的 screen.getCursorScreenPoint()；合并只是把 documentId
   * 推给目标窗口的渲染层。
   */
  ipcMain.handle(
    'studianda:drop-document-tab',
    (event, rawDocumentId: unknown, rawMode: unknown, rawPoint: unknown) => {
      if (!isTrustedIpcSender(event)) return { action: 'none', message: '不可信的调用来源' };
      if (
        typeof rawDocumentId !== 'string' ||
        !rawDocumentId.trim() ||
        rawDocumentId.length > 200
      ) {
        return { action: 'none', message: '文献 id 无效' };
      }
      const documentId = rawDocumentId.trim();
      // mode 只认 'content'；缺失/非法一律按 'outside'（落在窗口上合并，否则新建）。
      const mode: 'content' | 'outside' = rawMode === 'content' ? 'content' : 'outside';
      const point = draggedScreenPoint(rawPoint);
      const senderWindow = BrowserWindow.fromWebContents(event.sender);
      const sourceWindow = senderWindow && !senderWindow.isDestroyed() ? senderWindow : null;
      // 来源窗口的 dragend 到达：本次拖动会话结束。
      clearActiveTabDrag(sourceWindow);
      try {
        if (mode === 'outside') {
          const target = appWindowAtPoint(point, sourceWindow);
          if (target) {
            target.webContents.send('studianda:document-tab-received', documentId);
            if (target.isMinimized()) target.restore();
            target.show();
            target.focus();
            return { action: 'merged' };
          }
        }
        createWindow({ documentId, bounds: popoutWindowBoundsNearPoint(point) });
        return { action: 'popout' };
      } catch (error) {
        return {
          action: 'none',
          message: error instanceof Error ? error.message : String(error)
        };
      }
    }
  );

  ipcMain.handle('studianda:get-data-location', () => dataDir ?? '');

  // 在资料目录生成可安装连接器包；不写对方 agent 的配置。
  ipcMain.handle('studianda:write-agent-connector', (_event, raw: unknown) => {
    if (!dataDir) return { ok: false, message: '尚未设置资料位置。' };
    if (!raw || typeof raw !== 'object') return { ok: false, message: '连接器参数无效。' };
    const bundle = raw as { kind?: unknown; directoryName?: unknown; files?: unknown };
    if (bundle.kind !== 'dsh') return { ok: false, message: '暂不支持该连接器类型。' };
    if (typeof bundle.directoryName !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(bundle.directoryName)) {
      return { ok: false, message: '连接器目录名无效。' };
    }
    if (!bundle.files || typeof bundle.files !== 'object' || Array.isArray(bundle.files)) {
      return { ok: false, message: '连接器文件无效。' };
    }
    const root = path.join(dataDir, 'agent-connectors', 'dsh');
    const target = path.join(root, bundle.directoryName);
    const temp = target + '.tmp-' + process.pid;
    try {
      rmSync(temp, { recursive: true, force: true });
      mkdirSync(temp, { recursive: true });
      for (const [relative, content] of Object.entries(bundle.files as Record<string, unknown>)) {
        if (typeof content !== 'string') throw new Error('file content must be a string');
        const resolved = path.resolve(temp, relative);
        if (resolved !== temp && !resolved.startsWith(temp + path.sep)) throw new Error('file escapes bundle');
        mkdirSync(path.dirname(resolved), { recursive: true });
        writeFileSync(resolved, content, 'utf8');
      }
      rmSync(target, { recursive: true, force: true });
      renameSync(temp, target);
      return { ok: true, path: target, message: '已生成 DSH 插件包。' };
    } catch (error) {
      rmSync(temp, { recursive: true, force: true });
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:get-model-catalog', async () => {
    try {
      const result = await agentCoreRequest('GET', '/model/catalog');
      if (result.status !== 200) {
        return { ok: false, message: (result.data as { message?: string })?.message ?? '读取模型目录失败' };
      }
      return { ok: true, catalog: result.data };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:save-model-providers', async (_event, providers: unknown) => {
    if (!Array.isArray(providers)) return { ok: false, message: '服务商列表必须是数组' };
    try {
      const result = await agentCoreRequest('PUT', '/model/providers', { providers });
      if (result.status !== 200) {
        return { ok: false, message: (result.data as { message?: string })?.message ?? '保存服务商失败' };
      }
      return { ok: true, catalog: result.data };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:set-model-task', async (_event, task: unknown, profileId: unknown) => {
    if (typeof task !== 'string') return { ok: false, message: '缺少用途' };
    if (profileId !== null && typeof profileId !== 'string') {
      return { ok: false, message: '模型 id 必须是字符串或 null' };
    }
    try {
      const result = await agentCoreRequest('PUT', '/model/tasks', {
        task: task as ModelTaskId,
        profile_id: profileId
      });
      if (result.status !== 200) {
        return { ok: false, message: (result.data as { message?: string })?.message ?? '保存用途分配失败' };
      }
      if (task === 'chat') await syncChatBindingToCompute();
      return { ok: true, catalog: result.data };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:fetch-provider-models', async (_event, raw: unknown) => {
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const baseUrl = typeof input.base_url === 'string' ? input.base_url.trim().replace(/\/+$/, '') : '';
    const authType = input.auth_type === 'plan' ? 'plan' : 'api_key';
    const apiType = input.api_type === 'anthropic' ? 'anthropic' : 'openai';
    const providerId = typeof input.provider_id === 'string' ? input.provider_id : '';
    const headers = input.headers && typeof input.headers === 'object' ? Object.fromEntries(Object.entries(input.headers as Record<string, unknown>).filter(([, value]) => typeof value === 'string').map(([key, value]) => [key, String(value)])) : {};
    if (!/^https?:\/\//i.test(baseUrl)) return { ok: false, message: 'Base URL 必须是 http(s)' };
    let apiKey = typeof input.api_key === 'string' ? input.api_key.trim() : '';
    if (!apiKey && providerId) {
      try {
        apiKey = secretFileStore().decrypted()['agent.provider.' + providerId + '.api_key'] ?? '';
      } catch {
        apiKey = '';
      }
    }
    let host = '';
    try { host = new URL(baseUrl).hostname.toLowerCase(); } catch { /* 非法 URL 下面仍会尝试请求并报错 */ }
    const isMiMoHost = host === 'xiaomimimo.com' || host.endsWith('.xiaomimimo.com');
    const isDeepSeekHost = host === 'deepseek.com' || host.endsWith('.deepseek.com');
    // /models 是 OpenAI 风格的模型发现接口：MiMo 用 api-key，DeepSeek 用 Bearer；
    // 只有其它 Anthropic 兼容端点才用 x-api-key。
    const authHeaders: Record<string, string> = apiKey
      ? authType === 'plan' || isMiMoHost
        ? { 'api-key': apiKey }
        : isDeepSeekHost
          ? { authorization: 'Bearer ' + apiKey }
          : apiType === 'anthropic'
            ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
            : { authorization: 'Bearer ' + apiKey }
      : {};
    // 不同服务商的模型列表地址不完全一致：先用 Base URL + /models，再尝试 origin 下的
    // /v1/models 与 /models（Anthropic 兼容地址以 /anthropic 结尾时尤其需要）。
    let origin = '';
    try {
      origin = new URL(baseUrl).origin;
    } catch {
      origin = '';
    }
    const candidates = [
      baseUrl + '/models',
      ...(origin ? [origin + '/v1/models', origin + '/models'] : [])
    ].filter((url, index, list) => list.indexOf(url) === index);
    try {
      let lastStatus = 0;
      for (const modelsUrl of candidates) {
        const response = await fetch(modelsUrl, {
          headers: { accept: 'application/json', ...authHeaders, ...headers }
        });
        lastStatus = response.status;
        if (!response.ok) continue;
        const data = await response.json() as { data?: unknown; models?: unknown };
        const list = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
        // /models 记录没有统一 schema：DeepSeek 给出 name/input_modalities/effort，
        // MiMo 只有 id/object/owned_by。只把真正解析到的可选字段带出去，
        // 缺元数据时让界面回退到 inferCapabilities 推断。
        type FetchedProviderModel = {
          id: string;
          name: string;
          capabilities?: ModelCapability[];
          thinking_levels?: string[];
        };
        const validLevels = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
        const parseThinkingLevels = (levels: unknown): string[] | undefined => {
          if (!Array.isArray(levels)) return undefined;
          const mapped: string[] = [];
          for (const item of levels) {
            if (typeof item !== 'string') continue;
            const raw = item.trim().toLowerCase();
            const level = raw === 'none' ? 'off' : raw;
            if (validLevels.has(level) && !mapped.includes(level)) mapped.push(level);
          }
          if (!mapped.length) return undefined;
          return mapped.includes('off') ? ['off', ...mapped.filter((level) => level !== 'off')] : mapped;
        };
        const models = list.map((item): FetchedProviderModel | null => {
          if (typeof item === 'string') return { id: item, name: item };
          const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
          const id = typeof record.id === 'string' ? record.id : '';
          if (!id) return null;
          const name = typeof record.name === 'string' ? record.name : id;
          const modalities = Array.isArray(record.input_modalities) ? record.input_modalities : null;
          const effort = record.effort && typeof record.effort === 'object' ? record.effort as Record<string, unknown> : null;
          const supportedLevels = effort && Array.isArray(effort.supported_levels) ? effort.supported_levels : null;
          const hasEffort = Boolean(
            supportedLevels &&
            supportedLevels.length > 0 &&
            supportedLevels.every((level) => typeof level === 'string')
          );
          const hasVision = Boolean(
            modalities &&
            modalities.some((modality) => typeof modality === 'string' && modality.trim().toLowerCase() === 'image')
          );
          // 兼容只有 id/object/owned_by 的服务商（如 MiMo）：没有元数据就不带 capabilities，
          // 交给界面按模型名推断；有元数据时 capabilities 始终含 chat。
          const capabilities: ModelCapability[] = [];
          if (modalities || hasEffort) {
            capabilities.push('chat');
            if (hasVision) capabilities.push('vision');
            if (hasEffort) capabilities.push('reasoning');
          }
          const parsedLevels = hasEffort ? parseThinkingLevels(supportedLevels) : undefined;
          // 官方 /models 的 supported_levels 只列开启思考时的 effort，不含关闭思考的 none；
          // 但 DeepSeek 等端点支持 thinking.type=disabled / reasoning_effort=none，界面需要补上 off。
          const thinkingLevels = parsedLevels
            ? (parsedLevels.includes('off') ? parsedLevels : ['off', ...parsedLevels])
            : undefined;
          return {
            id,
            name,
            ...(capabilities.length ? { capabilities } : {}),
            ...(thinkingLevels ? { thinking_levels: thinkingLevels } : {})
          };
        }).filter((item): item is FetchedProviderModel => Boolean(item));
        return { ok: true, models };
      }
      return { ok: false, message: '读取模型失败：HTTP ' + lastStatus };
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) }; }
  });

  ipcMain.handle('studianda:get-pi-status', async () => {
    try {
      return { ok: true, info: detectPiInstall(path.join(app.getPath('userData'), 'agent-runtime')) };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  /** x.y.z 三段比较；无法解析时退回字符串比较（registry 已保证 latest 是稳定三段式）。 */
  const comparePiVersions = (left: string, right: string): number => {
    const parse = (value: string): number[] | null => {
      const match = /^(\d+)\.(\d+)\.(\d+)/.exec(value.trim());
      return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
    };
    const a = parse(left);
    const b = parse(right);
    if (!a || !b) return left === right ? 0 : left > right ? 1 : -1;
    for (let index = 0; index < 3; index += 1) {
      const leftPart = a[index] ?? 0;
      const rightPart = b[index] ?? 0;
      if (leftPart !== rightPart) return leftPart > rightPart ? 1 : -1;
    }
    return 0;
  };

  // 检查更新：只读官方 registry 的最新版本号，不下载；用户确认有新版后才走 install-pi。
  ipcMain.handle('studianda:check-pi-update', async () => {
    const root = path.join(app.getPath('userData'), 'agent-runtime');
    try {
      const installed = detectPiInstall(root);
      if (!installed) {
        return { ok: false, updateAvailable: false, message: 'PI 尚未安装；请先安装内置助手（PI）。' };
      }
      const latest = await checkLatestPiVersion({ fetchImpl: piInstallFetch() });
      const updateAvailable = comparePiVersions(latest.version, installed.version) > 0;
      return {
        ok: true,
        currentVersion: installed.version,
        latestVersion: latest.version,
        updateAvailable,
        ...(updateAvailable ? {} : { message: '已是最新版 ' + installed.version })
      };
    } catch (error) {
      return {
        ok: false,
        updateAvailable: false,
        message: '检查更新失败：' + (error instanceof Error ? error.message : String(error))
      };
    }
  });

  // PI 安装走独立的内存 session（不共用默认 session 的 cookie/缓存），
  // 但仍是 Chromium 网络栈：跟随系统代理/PAC，避免 undici 直连绕过用户代理。
  let piInstallSession: Electron.Session | null = null;
  const piInstallFetch = (): typeof fetch => {
    piInstallSession ??= session.fromPartition('studianda-pi-install', { cache: false });
    const isolated = piInstallSession;
    const fetchImpl = (url: string | URL | Request, init?: RequestInit): Promise<Response> =>
      isolated.fetch(url as unknown as string, init as never) as unknown as Promise<Response>;
    return fetchImpl as unknown as typeof fetch;
  };

  ipcMain.handle('studianda:install-pi', async (event) => {
    try {
      const info = await installLatestPi(path.join(app.getPath('userData'), 'agent-runtime'), {
        fetchImpl: piInstallFetch(),
        onProgress: (progress) => {
          if (!event.sender.isDestroyed()) event.sender.send('studianda:pi-install-progress', progress);
        }
      });
      return { ok: true, info };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  // 卸载内置 PI：先停掉常驻 PI 进程（Windows 上文件被占用会删不掉），再删程序目录与
  // PI 自己的会话/探测配置/工作区；dsh-home、设置与加密密钥都保留。
  ipcMain.handle('studianda:uninstall-pi', async () => {
    try {
      piUnsubscribe?.();
      piUnsubscribe = null;
      piSender = null;
      await piRuntime?.stop();
      piRuntime = null;
      piSessionId = '';
      piConnectionScope = 'reader';
      uninstallPi(path.join(app.getPath('userData'), 'agent-runtime'), { purgeData: true });
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  /** 每会话工作区：与 connect-pi 的推导保持一致。 */
  function piSessionWorkspace(scope: 'reader' | 'workspace', sessionId: string): string {
    const base = path.join(app.getPath('userData'), 'agent-runtime', 'agent-workspace');
    return scope === 'workspace'
      ? path.join(base, 'sessions', sessionId)
      : path.join(base, 'reader', 'sessions', sessionId);
  }

  /** 相对路径 → 工作区内绝对路径；越界或不存在返回 null。 */
  function resolveWorkspacePath(scope: 'reader' | 'workspace', sessionId: string, relative: string): string | null {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(sessionId)) return null;
    const root = piSessionWorkspace(scope, sessionId);
    if (!existsSync(root)) return null;
    const normalized = relative.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.split('/').some((part) => part === '..' || part === '')) return null;
    const target = path.resolve(root, normalized);
    if (!target.startsWith(`${path.resolve(root)}${path.sep}`)) return null;
    return existsSync(target) ? target : null;
  }

  ipcMain.handle('studianda:list-workspace-files', async (_event, rawSessionId: unknown, rawScope?: unknown) => {
    if (typeof rawSessionId !== 'string' || !rawSessionId.trim()) {
      return { ok: false, message: '会话 id 不完整。', files: [] };
    }
    try {
      const root = piSessionWorkspace(rawScope === 'workspace' ? 'workspace' : 'reader', rawSessionId.trim());
      if (!existsSync(root)) return { ok: true, files: [] };
      const files: Array<{ path: string; size: number; mtime: number }> = [];
      const walk = (dir: string, depth: number): void => {
        if (depth > 4 || files.length >= 300) return;
        let entries: Dirent[];
        try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
          if (files.length >= 300) break;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) { walk(full, depth + 1); continue; }
          if (!entry.isFile()) continue;
          try {
            const stat = statSync(full);
            files.push({ path: path.relative(root, full).split(path.sep).join('/'), size: stat.size, mtime: stat.mtimeMs });
          } catch { /* 文件正在被写时跳过 */ }
        }
      };
      walk(root, 0);
      files.sort((a, b) => b.mtime - a.mtime);
      return { ok: true, files };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error), files: [] };
    }
  });

  ipcMain.handle('studianda:delete-workspace-file', async (_event, rawSessionId: unknown, rawPath: unknown, rawScope?: unknown) => {
    if (typeof rawSessionId !== 'string' || typeof rawPath !== 'string') return { ok: false, message: '参数不完整。' };
    const target = resolveWorkspacePath(rawScope === 'workspace' ? 'workspace' : 'reader', rawSessionId.trim(), rawPath);
    if (!target) return { ok: false, message: '文件不在当前会话工作区内。' };
    try {
      rmSync(target, { force: true });
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  /** 删除内置助手的一个会话：工作区、PI 会话记录、会话附件一起清掉。 */
  ipcMain.handle('studianda:delete-pi-session', async (_event, rawSessionId: unknown, rawScope?: unknown) => {
    if (typeof rawSessionId !== 'string' || !rawSessionId.trim()) return { ok: false, message: '会话 id 不完整。' };
    const sessionId = rawSessionId.trim();
    const scope: 'reader' | 'workspace' = rawScope === 'workspace' ? 'workspace' : 'reader';
    try {
      if (piRuntime && piSessionId === sessionId) {
        await piRuntime.stop();
        piRuntime = null;
        piSessionId = '';
      }
      // 会话导入过的模板/样式仍保留在库里：先数一下，随结果返回给界面提示。
      let templateImports = 0;
      let styleImports = 0;
      try {
        const indexFile = path.join(piSessionWorkspace(scope, sessionId), 'imports', 'index.json');
        const parsed: unknown = JSON.parse(readFileSync(indexFile, 'utf8'));
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            const kind = (entry as { kind?: unknown }).kind;
            if (kind === 'template') templateImports += 1;
            if (kind === 'style') styleImports += 1;
          }
        }
      } catch { /* 没有导入记录 */ }
      // 工作区：整个会话目录删掉。
      rmSync(piSessionWorkspace(scope, sessionId), { recursive: true, force: true });
      // PI 在 pi-home/sessions/<cwd>/<时间戳>_<id>.jsonl 里存会话；按文件名包含 id 清理。
      const sessionsRoot = path.join(app.getPath('userData'), 'agent-runtime', 'pi-home', 'sessions');
      const removeMatching = (dir: string): void => {
        let entries: Dirent[];
        try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) { removeMatching(full); continue; }
          if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
          if (entry.name.includes(sessionId)) {
            try { unlinkSync(full); } catch { /* 文件被占用时留给下次启动清理 */ }
          }
        }
        try {
          if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
        } catch { /* ignore */ }
      };
      removeMatching(sessionsRoot);
      // 会话附件（Core 侧按 sessionId 归属）。
      try {
        await agentCoreRequest('DELETE', '/chat/attachments?session=' + encodeURIComponent(sessionId));
      } catch { /* Core 不在线时下次清理 */ }
      return { ok: true, leftovers: { templates: templateImports, styles: styleImports } };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });


  /** 改造前的工作区文件（sessions/ 之外、且超过 7 天）：新版不再使用，只做检查与清理。 */
  function legacyWorkspaceEntries(): Array<{ path: string; size: number }> {
    const base = path.join(app.getPath('userData'), 'agent-runtime', 'agent-workspace');
    const out: Array<{ path: string; size: number }> = [];
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const walk = (dir: string): void => {
      if (out.length >= 500) return;
      let entries: Dirent[];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          // 新布局在 sessions/ 下；其它目录都属于改造前的工作区。
          if (entry.name === 'sessions') continue;
          walk(full);
          continue;
        }
        if (!entry.isFile()) continue;
        try {
          const stat = statSync(full);
          if (stat.mtimeMs > cutoff) continue;
          out.push({ path: full, size: stat.size });
        } catch { /* ignore */ }
      }
    };
    walk(base);
    return out;
  }

  ipcMain.handle('studianda:cleanup-legacy-agent-data', async (_event, rawDryRun?: unknown) => {
    const dryRun = rawDryRun !== false;
    try {
      const workspaceBase = path.join(app.getPath('userData'), 'agent-runtime', 'agent-workspace');
      const legacyFiles = legacyWorkspaceEntries();
      const workspaceBytes = legacyFiles.reduce((sum, item) => sum + item.size, 0);
      let attachments: unknown = null;
      try {
        const response = await agentCoreRequest('POST', '/chat/attachments/cleanup', { dryRun });
        attachments = response.data;
      } catch { attachments = null; }
      if (!dryRun) {
        for (const file of legacyFiles) {
          try { rmSync(file.path, { force: true }); } catch { /* 占用时跳过 */ }
        }
        // 只清理因此变空的旧目录，绝不动 sessions/。
        const prune = (dir: string): void => {
          let entries: Dirent[];
          try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const entry of entries) {
            if (entry.isDirectory() && entry.name !== 'sessions') prune(path.join(dir, entry.name));
          }
          if (dir === workspaceBase) return;
          try {
            if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
          } catch { /* ignore */ }
        };
        prune(workspaceBase);
      }
      return {
        ok: true,
        dryRun,
        workspace: {
          files: legacyFiles.length,
          bytes: workspaceBytes,
          samples: legacyFiles.slice(0, 5).map((item) => path.relative(workspaceBase, item.path))
        },
        attachments
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });


  // 设置里添加模型时探测一次官方思考档位，结果随模型记录保存；会话不再重复查询。
  ipcMain.handle('studianda:generate-session-title', async (_event, rawQuestion: unknown, rawAnswer?: unknown) => {
    const question = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';
    if (!question) return { ok: false, message: '问题为空。' };
    try {
      const response = await agentCoreRequest('POST', '/agent/session-title', {
        question,
        answer: typeof rawAnswer === 'string' ? rawAnswer : ''
      });
      const data = response.data as { ok?: unknown; title?: unknown; message?: unknown } | null;
      return {
        ok: Boolean(data?.ok),
        title: typeof data?.title === 'string' ? data.title : undefined,
        message: typeof data?.message === 'string' ? data.message : undefined
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  // Phase 5.2：claim–quote 抽样 judge（只在规则判不了时由前端调用，最多 3–8 条）。
  ipcMain.handle('studianda:verify-claim-support', async (_event, rawItems: unknown) => {
    const items = Array.isArray(rawItems)
      ? rawItems
          .filter((item): item is { claim: string; quote: string } => Boolean(item) && typeof item === 'object'
            && typeof (item as { claim?: unknown }).claim === 'string'
            && typeof (item as { quote?: unknown }).quote === 'string')
          .map((item) => ({ claim: item.claim.trim(), quote: item.quote.trim() }))
          .filter((item) => item.claim && item.quote)
          .slice(0, 8)
      : [];
    if (items.length === 0) return { ok: false, message: '没有需要核验的引用。' };
    try {
      const response = await agentCoreRequest('POST', '/agent/claim-support', { items });
      const data = response.data as { ok?: unknown; results?: unknown; message?: unknown } | null;
      const results = Array.isArray(data?.results) ? data.results as Array<{ status: 'supported' | 'unsupported' | 'unknown'; reason: string }> : [];
      return { ok: Boolean(data?.ok), results, message: typeof data?.message === 'string' ? data.message : undefined };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  // Phase 5：回答模式自动判定（只发问题与 scope 元信息，不发送文献正文）。
  ipcMain.handle('studianda:classify-answer-mode', async (_event, rawQuestion: unknown, rawSignals?: unknown) => {
    const question = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';
    if (!question) return { ok: false, message: '问题为空。' };
    const signals = rawSignals && typeof rawSignals === 'object' && !Array.isArray(rawSignals)
      ? rawSignals as Record<string, unknown>
      : {};
    try {
      const response = await agentCoreRequest('POST', '/agent/answer-mode', { question, signals });
      const data = response.data as { ok?: unknown; mode?: unknown; reason?: unknown; contextScope?: unknown; message?: unknown; search?: unknown } | null;
      const mode = data?.mode === 'only-source' || data?.mode === 'source-first' || data?.mode === 'open' ? data.mode : undefined;
      const contextScope = data?.contextScope === 'page' || data?.contextScope === 'document' || data?.contextScope === 'cross' ? data.contextScope : undefined;
      const rawSearch = data?.search && typeof data.search === 'object' && !Array.isArray(data.search) ? data.search as Record<string, unknown> : null;
      const search = rawSearch && (rawSearch.need === 'yes' || rawSearch.need === 'no' || rawSearch.need === 'optional')
        ? {
            need: rawSearch.need as 'yes' | 'no' | 'optional',
            reason: typeof rawSearch.reason === 'string' ? rawSearch.reason : '',
            queries: Array.isArray(rawSearch.queries) ? rawSearch.queries.filter((item): item is string => typeof item === 'string') : [],
            freshness: rawSearch.freshness === 'week' || rawSearch.freshness === 'month' || rawSearch.freshness === 'year' ? rawSearch.freshness as 'week' | 'month' | 'year' : 'any' as const
          }
        : undefined;
      return {
        ok: Boolean(data?.ok) && Boolean(mode),
        mode,
        reason: typeof data?.reason === 'string' ? data.reason : undefined,
        ...(contextScope ? { contextScope } : {}),
        message: typeof data?.message === 'string' ? data.message : undefined,
        ...(search ? { search } : {})
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle('studianda:probe-model-thinking', async (_event, raw: unknown) => {
    try {
      if (!raw || typeof raw !== 'object') return { ok: false, message: '参数无效。' };
      const input = raw as Record<string, unknown>;
      const providerId = typeof input.provider_id === 'string' ? input.provider_id.trim() : '';
      const baseUrl = typeof input.base_url === 'string' ? input.base_url.trim().replace(/\/+$/, '') : '';
      const modelId = typeof input.model_id === 'string' ? input.model_id.trim() : '';
      if (!providerId || !baseUrl || !modelId) return { ok: false, message: '服务商或模型参数不完整。' };
      const piRoot = path.join(app.getPath('userData'), 'agent-runtime');
      const info = detectPiInstall(piRoot);
      if (!info) return { ok: false, message: 'PI 尚未安装，无法读取官方思考档位。' };
      let apiKey = typeof input.api_key === 'string' ? input.api_key.trim() : '';
      if (!apiKey) {
        try { apiKey = secretFileStore().decrypted()['agent.provider.' + providerId + '.api_key'] ?? ''; } catch { apiKey = ''; }
      }
      const agentDir = path.join(piRoot, 'pi-probe');
      const workspace = path.join(piRoot, 'agent-workspace');
      mkdirSync(workspace, { recursive: true });
      const probeReasoning = typeof input.supports_reasoning === 'boolean'
        ? input.supports_reasoning
        : /^deepseek-(flash|v4-pro)\b|^mimo-v2\.6/i.test(modelId);
      const probeLevels = Array.isArray(input.thinking_levels)
        ? input.thinking_levels.filter((level): level is string => typeof level === 'string')
        : undefined;
      const config = writePiRuntimeConfig({
        agentDir,
        piExecutablePath: info.executablePath,
        baseUrl,
        model: modelId,
        supportsReasoning: probeReasoning,
        ...(probeLevels ? { thinkingLevels: probeLevels } : {}),
        apiType:
          input.api_type === 'anthropic'
            ? 'anthropic'
            : input.api_type === 'openai-responses'
              ? 'openai-responses'
              : 'openai',
        authType: input.auth_type === 'plan' ? 'plan' : 'api_key',
        headers: input.headers && typeof input.headers === 'object' && !Array.isArray(input.headers)
          ? Object.fromEntries(Object.entries(input.headers as Record<string, unknown>).filter(([, value]) => typeof value === 'string')) as Record<string, string>
          : {},
        bridgeCommand: process.execPath,
        bridgeArgs: [resolveAgentBridgePath(), '--data-dir', dataDir ?? app.getPath('userData'), '--agent-name', 'pi-probe'],
        bridgeEnv: { ELECTRON_RUN_AS_NODE: '1' },
      });
      const runtime = new PiRpcClient({
        executablePath: info.executablePath,
        nodePath: process.execPath,
        cwd: workspace,
        env: { ELECTRON_RUN_AS_NODE: '1', STUDIANDA_PI_API_KEY: apiKey || 'probe' },
        args: piRuntimeArgs(config),
      });
      try {
        await runtime.start();
        const levels = await runtime.getAvailableThinkingLevels();
        return { ok: true, levels };
      } finally {
        await runtime.stop().catch(() => undefined);
      }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:connect-pi', async (event, rawSessionId?: unknown, rawModelProfileId?: unknown, rawThinking?: unknown, rawScope?: unknown) => {
    try {
      if (piRuntime) { await piRuntime.stop(); piRuntime = null; }
      piSessionId = '';
      const scope: 'reader' | 'workspace' = rawScope === 'workspace' ? 'workspace' : 'reader';
      piUnsubscribe?.();
      piUnsubscribe = null;
      const piRoot = path.join(app.getPath('userData'), 'agent-runtime');
      const info = detectPiInstall(piRoot);
      if (!info) return { ok: false, message: 'PI 尚未安装；请先调用 installPi。' };
      // 用途分配优先：PI 的 models.json 支持按服务商配置协议/请求头，Token Plan 的
      // tp-/ttp- 密钥可以用 api-key 头而不是 Bearer。
      const selection = await readChatModelSelection(
        typeof rawModelProfileId === 'string' ? rawModelProfileId : undefined
      );
      let baseUrl = '';
      let model = '';
      let apiKey = '';
      let apiType: 'openai' | 'anthropic' | 'openai-responses' = 'anthropic';
      let authType: 'api_key' | 'plan' = 'api_key';
      let providerHeaders: Record<string, string> = {};
      if (selection) {
        baseUrl = selection.provider.base_url;
        model = selection.profile.model;
        apiKey = selection.apiKey;
        apiType = selection.provider.api_type;
        authType = selection.provider.auth_type;
        providerHeaders = selection.provider.headers;
      } else {
        const configResult = await agentCoreRequest('GET', '/compute/config');
        const body = configResult.data as { base_url?: unknown; model?: unknown } | null;
        baseUrl = typeof body?.base_url === 'string' ? body.base_url : '';
        model = typeof body?.model === 'string' ? body.model : '';
        try { apiKey = secretFileStore().decrypted()['agent.compute.api_key'] ?? ''; } catch { /* empty */ }
        apiType = /\/anthropic\/?$/i.test(baseUrl) ? 'anthropic' : 'openai';
      }
      if (!baseUrl || !model) return { ok: false, message: '请先在「设置 → 模型服务 → 用途分配」为对话选择模型。' };
      // 模型声明了 vision 才在 models.json 里声明图片模态，否则 PI 会把附图换成占位符。
      const supportsVision = Boolean(selection?.profile.capabilities.includes('vision'));
      // 只有模型声明 reasoning 才在 models.json 写 reasoning:true；否则 PI 的思考档位只有 off。
      const supportsReasoning = selection
        ? selection.profile.capabilities.includes('reasoning')
        : /^deepseek-(flash|v4-pro)\b|^mimo-v2\.6/i.test(model);
      const thinkingLevels = selection?.profile.thinking_levels;
      // 每个会话一个工作区：新会话在这里先定 sessionId（PI 的 --session-id 既是恢复也是新建），
      // 工作区/文件工具/附件都挂在同一个 id 下，删除会话时一起清理。
      const sessionId = typeof rawSessionId === 'string' && rawSessionId.trim()
        ? rawSessionId.trim()
        : randomUUID();
      const workspace = scope === 'workspace'
        ? path.join(piRoot, 'agent-workspace', 'sessions', sessionId)
        : path.join(piRoot, 'agent-workspace', 'reader', 'sessions', sessionId);
      mkdirSync(workspace, { recursive: true });
      const bridgePath = resolveAgentBridgePath();
      if (!dataDir) return { ok: false, message: 'Core 数据目录未就绪。' };
      piHomeDir = path.join(piRoot, 'pi-home');
      const nativeWebTools = await resolveNativeWebTools(baseUrl, apiType);
      const config = writePiRuntimeConfig({
        agentDir: piHomeDir,
        piExecutablePath: info.executablePath,
        baseUrl,
        model,
        apiType,
        authType,
        headers: providerHeaders,
        bridgeCommand: process.execPath,
        bridgeArgs: [bridgePath, '--data-dir', dataDir, '--agent-name', scope === 'workspace' ? 'pi-workspace' : 'pi', '--internal', '--workspace', workspace, '--session-id', sessionId],
        bridgeEnv: { ELECTRON_RUN_AS_NODE: '1' },
        supportsVision,
        supportsReasoning,
        ...(thinkingLevels ? { thinkingLevels } : {}),
        nativeWebTools,
      });
      const runtime = new PiRpcClient({
        executablePath: info.executablePath,
        nodePath: process.execPath,
        cwd: workspace,
        env: { ELECTRON_RUN_AS_NODE: '1', STUDIANDA_PI_API_KEY: apiKey || 'studianda-local' },
        args: piRuntimeArgs(config, {
          sessionId,
          thinking: typeof rawThinking === 'string' && rawThinking.trim() ? rawThinking.trim() : undefined
        }),
      });
      piSender = event.sender;
      piUnsubscribe = runtime.onEvent((update) => {
        if (piSender && !piSender.isDestroyed()) piSender.send('studianda:pi-update', update);
      });
      await runtime.start();
      piRuntime = runtime;
      piConnectionScope = scope;
      const state = await runtime.getState().catch(() => null);
      piSessionId = typeof state?.sessionId === 'string' ? state.sessionId : '';
      // 思考档位已随设置里的模型保存；会话只负责应用，不再每次连接重复查询。
      const requestedThinking = typeof rawThinking === 'string' ? rawThinking.trim() : '';
      if (requestedThinking) {
        try { await runtime.setThinkingLevel(requestedThinking); } catch { /* 模型不支持时保持会话原档位 */ }
      }
      return {
        ok: true,
        message: 'PI 已启动',
        version: info.version,
        model,
        nativeWeb: Boolean(nativeWebTools),
        sessionId: typeof state?.sessionId === 'string' ? state.sessionId : ''
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:prompt-pi', async (_event, message: unknown, rawImages?: unknown, rawOptions?: unknown) => {
    if (typeof message !== 'string' || !message.trim()) return { ok: false, message: 'prompt 不能为空' };
    if (!piRuntime) return { ok: false, message: 'PI 未连接' };
    // 逐轮硬门禁：高级模式只在当前轮允许联网时声明服务端工具；关闭/仅文献时连工具声明都不发送。
    const nativeWebAllowed = Boolean(rawOptions && typeof rawOptions === 'object' && (rawOptions as { nativeWeb?: unknown }).nativeWeb === true);
    if (piHomeDir) {
      try { writeFileSync(path.join(piHomeDir, 'native-web-state.json'), JSON.stringify({ allowed: nativeWebAllowed }), 'utf8'); } catch { /* 状态写入失败时扩展按禁止处理 */ }
    }
    // 图片只接受 base64 与 image/* MIME；最多 4 张、单张 base64 上限 16MB，避免把 IPC 拖垮。
    const images = (Array.isArray(rawImages) ? rawImages : [])
      .map((item) => (item && typeof item === 'object' ? item as { data?: unknown; mimeType?: unknown } : null))
      .filter((item): item is { data: string; mimeType: string } =>
        Boolean(item && typeof item.data === 'string' && item.data.length > 0 && item.data.length <= 16 * 1024 * 1024
          && typeof item.mimeType === 'string' && /^image\//i.test(item.mimeType)))
      .slice(0, 4);
    try {
      const result = await piRuntime.prompt(message.trim(), undefined, images.length > 0 ? images : undefined);
      return { ok: true, text: result.text };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  // 仅用于恢复历史工具来源：把当前 PI 会话的持久消息回传渲染进程，由 UI 提取
  // role=toolResult 里的 anchorId 后写入会话级来源缓存（不展示整段 PI 历史）。
  ipcMain.handle('studianda:get-pi-messages', async () => {
    if (!piRuntime) return { ok: false, message: 'PI 未连接' };
    try {
      return { ok: true, messages: await piRuntime.getMessages() };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:respond-pi-ui', async (_event, id: unknown, response: unknown) => {
    if (typeof id !== 'string' || !piRuntime) return { ok: false, message: 'PI 未连接' };
    piRuntime.respondUi(id, response && typeof response === 'object' ? response as Record<string, unknown> : { cancelled: true });
    return { ok: true };
  });

  ipcMain.handle('studianda:cancel-pi', async () => {
    try { await piRuntime?.abort(); return { ok: true }; } catch (error) { return { ok: false, message: String(error) }; }
  });

  ipcMain.handle('studianda:disconnect-pi', async () => {
    try {
      piUnsubscribe?.();
      piUnsubscribe = null;
      piSender = null;
      await piRuntime?.stop();
      piRuntime = null;
      piSessionId = '';
      piConnectionScope = 'reader';
      return { ok: true };
    } catch (error) { return { ok: false, message: String(error) }; }
  });

  ipcMain.handle('studianda:get-agent-integration-info', () => {
    const bridgeCandidates = [
      path.join(process.resourcesPath, 'agent-bridge.mjs'),
      path.join(process.cwd(), 'packages', 'agent-bridge', 'dist', 'agent-bridge.mjs'),
      path.join(app.getAppPath(), 'packages', 'agent-bridge', 'dist', 'agent-bridge.mjs'),
      path.join(app.getAppPath(), '..', '..', 'packages', 'agent-bridge', 'dist', 'agent-bridge.mjs'),
      path.join(app.getAppPath(), '..', '..', 'packages', 'agent-bridge', 'dist', 'index.js')
    ];
    const bridgePath = bridgeCandidates.find((candidate) => existsSync(candidate)) ?? bridgeCandidates[0] ?? path.join(process.resourcesPath, 'agent-bridge.mjs');
    return {
      executablePath: process.execPath,
      bridgePath,
      bridgeAvailable: existsSync(bridgePath),
      bridgeHashVerified: existsSync(bridgePath) && verifyBridgeHash(bridgePath),
      dataDir: dataDir ?? ''
    };
  });

  // 打开数据目录：只调用本机文件管理器；失败时把路径回传，由界面提示手动打开。
  ipcMain.handle('studianda:open-data-dir', async () => {
    const target = dataDir ?? app.getPath('userData');
    const error = await shell.openPath(target);
    return error
      ? { ok: false, message: `未能自动打开文件管理器，请手动打开：${target}` }
      : { ok: true, message: '已在本机文件管理器打开数据目录。' };
  });
  ipcMain.handle('studianda:open-legal-notice', async (_event) => {
    if (!isTrustedIpcSender(_event)) return { ok: false };
    const candidates = app.isPackaged
      ? [path.join(process.resourcesPath, 'legal', 'NOTICE.html')]
      : [
          path.join(app.getAppPath(), 'legal', 'NOTICE.html'),
          path.join(app.getAppPath(), '..', '..', 'legal', 'NOTICE.html')
        ];
    const legalFile = candidates.find((candidate) => existsSync(candidate));
    if (!legalFile) {
      dialog.showErrorBox('第三方声明未找到', '安装包中缺少 legal/NOTICE.html。');
      return { ok: false };
    }
    const error = await shell.openPath(legalFile);
    if (error) dialog.showErrorBox('无法打开第三方声明', error);
    return { ok: !error };
  });
  // 完整版《使用须知与隐私说明》：优先打开安装包内 legal/USAGE-NOTICE.md；
  // .md 没有默认关联程序时退回浏览器打开本地文件（只读，不联网）。
  ipcMain.handle('studianda:open-usage-notice', async (event) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    const candidates = app.isPackaged
      ? [path.join(process.resourcesPath, 'legal', 'USAGE-NOTICE.md')]
      : [
          path.join(app.getAppPath(), '..', '..', 'docs', 'USAGE-NOTICE.md'),
          path.join(app.getAppPath(), 'docs', 'USAGE-NOTICE.md')
        ];
    const noticeFile = candidates.find((candidate) => existsSync(candidate));
    if (!noticeFile) {
      dialog.showErrorBox('使用须知完整版未找到', '安装包中缺少 legal/USAGE-NOTICE.md。');
      return { ok: false, message: '使用须知完整版未找到' };
    }
    const error = await shell.openPath(noticeFile);
    if (!error) return { ok: true };
    try {
      await shell.openExternal(pathToFileURL(noticeFile).href);
      return { ok: true };
    } catch (openError) {
      const message = openError instanceof Error ? openError.message : String(openError);
      dialog.showErrorBox('无法打开使用须知完整版', message || error);
      return { ok: false, message: message || error };
    }
  });
  // 清空用户数据后，best-effort 删除 userData 下的渲染/更新日志（不在资料目录，但可能含路径/错误上下文）。
  ipcMain.handle('studianda:clear-user-logs', (event) => {
    if (!isTrustedIpcSender(event)) return { ok: false, removed: [] as string[] };
    const removed: string[] = [];
    for (const name of ['renderer.log', 'update.log']) {
      try {
        unlinkSync(path.join(app.getPath('userData'), name));
        removed.push(name);
      } catch {
        // 不存在/被占用时跳过。
      }
    }
    return { ok: true, removed };
  });
  ipcMain.handle('studianda:get-data-setup', (event) => {
    if (!isTrustedIpcSender(event)) return { configured: false, current: '' };
    return {
      // 仅用于界面自动化验证首次启动页：STUDIANDA_FORCE_SETUP=1 时强制显示资料位置页。
      configured: process.env.STUDIANDA_FORCE_SETUP === '1' ? false : Boolean(dataDir),
      current: dataDir ?? ''
    };
  });
  ipcMain.handle('studianda:setup-data-location', async (_event) => {
    if (!isTrustedIpcSender(_event)) return { ok: false, message: '不可信的调用来源' };
    const picked = await dialog.showOpenDialog({
      title: '选择资料存储位置',
      defaultPath: path.join(app.getPath('documents'), '勘读'),
      properties: ['openDirectory', 'createDirectory']
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: '已取消选择。' };
    }
    const target = path.resolve(picked.filePaths[0]!);
    const error = validateDataDir(target);
    if (error) return { ok: false, message: error };
    const userDataError = validateNewDataDir(target);
    if (userDataError) return { ok: false, message: userDataError };
    saveStoredDataDir(target);
    dataDir = target;
    // 手动选择资料位置：启动失败直接回给界面，不在此时弹自动重试对话框。
    // startCore 成功后会自己把 secrets.json 里的密钥注入 Core（见 startCore 内）。
    const started = await startCore(false);
    if (!started) {
      return { ok: false, message: '本地服务启动失败，请检查资料目录权限/磁盘空间后重试。' };
    }
    return { ok: true, message: '资料位置已设置。' };
  });
  ipcMain.handle('studianda:change-data-location', async (_event) => {
    if (!isTrustedIpcSender(_event)) return { ok: false, message: '不可信的调用来源' };
    if (!dataDir) return { ok: false, message: '尚未设置资料位置。' };
    const picked = await dialog.showOpenDialog({
      title: '更改资料存储位置',
      defaultPath: dataDir,
      properties: ['openDirectory', 'createDirectory']
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: '已取消' };
    }
    const target = path.resolve(picked.filePaths[0]!);
    if (target === path.resolve(dataDir)) {
      return { ok: false, message: '新位置与当前资料位置相同。' };
    }
    const error = validateDataDir(target);
    if (error) return { ok: false, message: error };
    const userDataError = validateNewDataDir(target);
    if (userDataError) return { ok: false, message: userDataError };
    try {
      if (existsSync(target) && readdirSync(target).length > 0) {
        return { ok: false, message: '请选择空文件夹，避免与已有资料混在一起。' };
      }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '无法读取目标文件夹' };
    }
    writeFileSync(
      path.join(app.getPath('userData'), PENDING_DATA_MOVE),
      JSON.stringify({ version: 1, from: dataDir, to: target }, null, 2),
      'utf8'
    );
    setTimeout(() => {
      app.relaunch();
      app.quit();
    }, 350);
    return { ok: true, message: '正在复制资料并重启应用…' };
  });



  ipcMain.handle('studianda:list-agent-operations', async () => {
    try {
      const result = await agentCoreRequest('GET', '/agent/operations');
      return (result.data as { operations?: unknown[] } | null)?.operations ?? [];
    } catch {
      return [];
    }
  });

  ipcMain.handle('studianda:undo-agent-operation', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) return { ok: false, message: '无效的操作 id' };
    try {
      const result = await agentCoreRequest('POST', '/agent/operations/' + encodeURIComponent(id) + '/undo');
      return { ok: result.status === 200, message: result.status === 200 ? '已撤销' : '撤销失败' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:apply-agent-operation', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) return { ok: false, message: '无效的操作 id' };
    try {
      const result = await agentCoreRequest('POST', '/agent/operations/' + encodeURIComponent(id) + '/apply');
      return { ok: result.status === 200, message: result.status === 200 ? '已应用待审变更' : '应用失败' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:delete-agent-operation', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) return { ok: false, message: '无效的操作 id' };
    try {
      const result = await agentCoreRequest('DELETE', '/agent/operations/' + encodeURIComponent(id));
      return { ok: result.status === 200, message: result.status === 200 ? '已删除记录' : '删除失败' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:clear-agent-operations', async () => {
    try {
      const result = await agentCoreRequest('DELETE', '/agent/operations');
      const deleted = (result.data as { deleted?: number } | null)?.deleted ?? 0;
      return { ok: result.status === 200, message: result.status === 200 ? `已清空 ${deleted} 条记录` : '清空失败' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:list-agent-grants', async () => {
    try {
      const result = await agentCoreRequest('GET', '/agent/grants');
      return (result.data as { grants?: unknown[] } | null)?.grants ?? [];
    } catch {
      return [];
    }
  });

  ipcMain.handle('studianda:approve-agent-grant', async (_event, id: unknown, caps: unknown) => {
    if (typeof id !== 'string' || !id) return { ok: false, message: '无效的授权 id' };
    try {
      const requested = Array.isArray(caps) ? caps.filter((cap): cap is string => typeof cap === 'string') : undefined;
      const result = await agentCoreRequest('POST', '/agent/grants/' + encodeURIComponent(id) + '/approve', requested ? { caps: requested } : {});
      return { ok: result.status === 200, message: result.status === 200 ? '已批准' : '批准失败' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:revoke-agent-grant', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) return { ok: false, message: '无效的授权 id' };
    try {
      const result = await agentCoreRequest('POST', '/agent/grants/' + encodeURIComponent(id) + '/revoke');
      return { ok: result.status === 200, message: result.status === 200 ? '已撤销' : '撤销失败' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  // 远端识别确认（研究助手/阅读伙伴）：本机识别不产生请求，这里只转发 MinerU/视觉模型的确认。
  ipcMain.handle('studianda:list-agent-ocr-requests', async () => {
    try {
      const result = await agentCoreRequest('GET', '/agent/ocr-requests');
      return (result.data as { requests?: unknown[] } | null)?.requests ?? [];
    } catch {
      return [];
    }
  });

  ipcMain.handle('studianda:approve-agent-ocr-request', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) return { ok: false, message: '无效的识别请求 id' };
    try {
      const result = await agentCoreRequest('POST', '/agent/ocr-requests/' + encodeURIComponent(id) + '/approve');
      return { ok: result.status === 200, message: result.status === 200 ? '已允许识别' : '允许失败' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:deny-agent-ocr-request', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) return { ok: false, message: '无效的识别请求 id' };
    try {
      const result = await agentCoreRequest('POST', '/agent/ocr-requests/' + encodeURIComponent(id) + '/deny');
      return { ok: result.status === 200, message: result.status === 200 ? '已拒绝识别' : '拒绝失败' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('studianda:get-runtime', (event) =>
    isTrustedIpcSender(event) ? readRuntime() : null
  );
  // Word 加载项请求选择文献时：把主窗口提到最前并临时置顶（选择器结束再恢复）。
  // 打开/关闭独立的 Word 引用选择器小窗（不把主界面带到前台）。
  ipcMain.handle('studianda:open-word-picker', (event) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    return openWordPickerWindow();
  });
  ipcMain.handle('studianda:close-word-picker', () => {
    if (wordPickerWindow && !wordPickerWindow.isDestroyed()) wordPickerWindow.close();
    return { ok: true };
  });

  ipcMain.handle('studianda:word-picker-attention', (event, rawActive: unknown) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    if (!mainWindow) return { ok: false, message: '主窗口不存在' };
    try {
      if (rawActive === true) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        mainWindow.setAlwaysOnTop(true);
      } else {
        mainWindow.setAlwaysOnTop(false);
      }
      return { ok: true, message: '' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  // Word 集成：模板是否安装/更新只由用户在设置页明确操作；安装前须告知宏与启动目录影响。
  ipcMain.handle('studianda:word-addin-status', (event) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    return { ok: true, ...wordAddinIntegrationStatus() };
  });
  ipcMain.handle('studianda:word-addin-install', (event) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    if (process.platform !== 'win32') {
      return { ok: false, message: 'Word 宏模板仅支持 Windows 上的 Microsoft Word。', ...wordAddinIntegrationStatus() };
    }
    const appData = app.getPath('appData');
    const sourcePath = bundledWordAddinTemplatePath();
    if (!existsSync(sourcePath)) {
      return { ok: false, message: '安装包中缺少 Word 加载项模板（Studianda.dotm）。', ...wordAddinIntegrationStatus() };
    }
    try {
      const outcome = syncWordAddinTemplate({
        sourcePath,
        targetPath: wordAddinTargetPath(appData),
        markerPath: path.join(appData, 'Studianda', WORD_ADDIN_MARKER_FILE),
        log: (message) => console.error('[word-addin]', message)
      });
      if (outcome === 'installed' || outcome === 'up-to-date') {
        writeWordAddinConsent(appData, true);
        startWordAddinRequestWatcher();
        return {
          ok: true,
          message: outcome === 'installed'
            ? '已启用并安装 Word 加载项。请重启 Word；若 Word 已打开，关闭后重新启动即可看到「勘读」选项卡。'
            : '已启用 Word 加载项；模板已是最新版本。',
          ...wordAddinIntegrationStatus()
        };
      }
      const message =
        outcome === 'skipped-foreign'
          ? 'Word 启动目录中已有同名但不是勘读管理的模板；为避免覆盖，未作改动。请先备份或重命名后重试。'
          : outcome === 'skipped-unsupported-platform'
            ? 'Word 宏模板仅支持 Windows 上的 Microsoft Word。'
            : '写入 Word 启动目录失败，请关闭 Word 后重试。';
      return { ok: false, message, ...wordAddinIntegrationStatus() };
    } catch (error) {
      return {
        ok: false,
        message: '启用 Word 加载项失败：' + (error instanceof Error ? error.message : String(error)),
        ...wordAddinIntegrationStatus()
      };
    }
  });
  ipcMain.handle('studianda:word-addin-uninstall', (event) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    const appData = app.getPath('appData');
    try {
      // 先记录停用并停止轮询，避免下次启动又同步；卸载失败时界面会继续显示“仍检测到模板”，可关闭 Word 后重试。
      writeWordAddinConsent(appData, false);
      stopWordAddinRequestWatcher();
      const sourcePath = bundledWordAddinTemplatePath();
      const outcome = removeOwnWordAddinTemplate({
        targetPath: wordAddinTargetPath(appData),
        sourcePath: existsSync(sourcePath) ? sourcePath : undefined,
        markerPath: path.join(appData, 'Studianda', WORD_ADDIN_MARKER_FILE),
        log: (message) => console.error('[word-addin]', message)
      });
      if (outcome === 'removed' || outcome === 'not-found') {
        return {
          ok: true,
          message: outcome === 'removed'
            ? '已停用并移除勘读的 Word 加载项模板；重启 Word 后不再加载。'
            : '已停用 Word 加载项；启动目录中没有勘读安装的模板。',
          ...wordAddinIntegrationStatus()
        };
      }
      if (outcome === 'skipped-foreign') {
        return { ok: false, message: '启动目录中的同名模板不是勘读安装的，已保持原样；已记录停用。', ...wordAddinIntegrationStatus() };
      }
      return { ok: false, message: '移除模板失败，可能正被 Word 占用。请关闭 Word 后重试。', ...wordAddinIntegrationStatus() };
    } catch (error) {
      return {
        ok: false,
        message: '停用 Word 加载项失败：' + (error instanceof Error ? error.message : String(error)),
        ...wordAddinIntegrationStatus()
      };
    }
  });
  ipcMain.handle('studianda:pick-pdf', async (event) => {
    const options: OpenDialogOptions = {
      title: '导入 PDF',
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    };
    const win = focusedWindow(event);
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });
  // 打开笔记附件（导入的 PDF/音频等）：只允许 note-assets 目录内的纯文件名。
  ipcMain.handle('studianda:open-note-asset', async (_event, rawUrl: unknown) => {
    if (typeof rawUrl !== 'string' || !dataDir) return { ok: false, message: '附件路径无效' };
    try {
      const url = new URL(rawUrl);
      const name = decodeURIComponent(
        url.hostname === 'note-assets'
          ? url.pathname.replace(/^\/+/, '')
          : url.pathname.replace(/^\/+/, '').replace(/^note-assets\//, '')
      );
      if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
        return { ok: false, message: '附件路径无效' };
      }
      const target = path.join(dataDir, 'note-assets', name);
      if (!target.startsWith(path.join(dataDir, 'note-assets') + path.sep)) {
        return { ok: false, message: '附件路径无效' };
      }
      const error = await shell.openPath(target);
      return error ? { ok: false, message: error } : { ok: true, message: '' };
    } catch {
      return { ok: false, message: '附件路径无效' };
    }
  });
  ipcMain.handle('studianda:reveal-file', async (event, rawPath: unknown) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      return { ok: false, message: '文件路径无效' };
    }
    const target = path.resolve(rawPath);
    if (!existsSync(target)) {
      return { ok: false, message: '文件不存在（可能已被移动或删除）' };
    }
    shell.showItemInFolder(target);
    return { ok: true, message: '' };
  });
  ipcMain.handle('studianda:pick-word-file', async (event) => {
    const options: OpenDialogOptions = {
      title: '链接本地 Word 文档',
      properties: ['openFile'],
      filters: [{ name: 'Word 文档', extensions: ['docx', 'doc', 'docm'] }]
    };
    const win = focusedWindow(event);
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });
  ipcMain.handle('studianda:pick-word-save-path', async (event, rawName: unknown) => {
    if (!isTrustedIpcSender(event)) return null;
    const safeBase =
      (typeof rawName === 'string' ? rawName : '')
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
        .trim()
        .replace(/\.docx$/i, '')
        .slice(0, 120) || '未命名 Word 稿件';
    const options: SaveDialogOptions = {
      title: '新建 Word 稿件',
      defaultPath: `${safeBase}.docx`,
      filters: [{ name: 'Word 文档', extensions: ['docx'] }]
    };
    const win = focusedWindow(event);
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    return result.filePath.toLowerCase().endsWith('.docx') ? result.filePath : `${result.filePath}.docx`;
  });
  // 打开用户明确链接的本地 Word 文档：仅允许本机绝对路径 + Word 扩展名，交给系统默认程序（不读/不改文件）。
  ipcMain.handle('studianda:open-local-file', async (event, rawPath: unknown) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    if (typeof rawPath !== 'string' || !rawPath.trim()) return { ok: false, message: '文件路径无效' };
    const target = path.resolve(rawPath.trim());
    const ext = path.extname(target).toLowerCase();
    if (ext !== '.doc' && ext !== '.docx' && ext !== '.docm') {
      return { ok: false, message: '只能打开本地 Word 文档' };
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      return { ok: false, message: '文件不存在（可能已被移动或删除）' };
    }
    const error = await shell.openPath(target);
    return error ? { ok: false, message: error } : { ok: true, message: '' };
  });

  ipcMain.handle('studianda:pick-directory', async (event) => {
    const options: OpenDialogOptions = {
      title: '选择旧版 data 目录',
      properties: ['openDirectory']
    };
    const win = focusedWindow(event);
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });
  ipcMain.handle('studianda:secret-status', (event) =>
    isTrustedIpcSender(event) ? secretStatus() : { encryptionAvailable: false, configured: [] }
  );
  ipcMain.handle('studianda:secret-set', async (_event, name: unknown, value: unknown) => {
    if (!isTrustedIpcSender(_event)) throw new Error('不可信的调用来源');
    if (typeof name !== 'string' || typeof value !== 'string') {
      throw new Error('参数错误');
    }
    const status = saveSecret(name, value);
    // 全量重推：既注入刚保存的值，也顺手修复 Core 重启/异常后可能缺少的其它密钥。
    await pushSecretsToCore();
    return status;
  });
  ipcMain.handle('studianda:secret-clear', async (_event, name: unknown) => {
    if (!isTrustedIpcSender(_event)) throw new Error('不可信的调用来源');
    if (typeof name !== 'string') throw new Error('参数错误');
    const status = saveSecret(name, '');
    // 显式推空：Core 内存里的同名旧密钥也要立刻消失，不能等下次重启。
    await pushSecretToCore(name, '');
    return status;
  });

  // 外部链接：只放行 http/https/mailto，交给系统浏览器；应用内不导航。
  ipcMain.handle('studianda:open-external', (_event, rawUrl: unknown) => {
    if (!isTrustedIpcSender(_event)) return { ok: false, message: '不可信的调用来源' };
    if (typeof rawUrl !== 'string') return { ok: false, message: '链接无效' };
    return openExternalUrl(rawUrl);
  });
  // 导出保存：主进程弹保存对话框并写盘，renderer 不获得任意路径写权限。
  ipcMain.handle('studianda:save-blob', async (event, data: unknown, filename: unknown) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    if (!(data instanceof Uint8Array) || typeof filename !== 'string') {
      return { ok: false, message: '参数错误' };
    }
    const safeName =
      path.basename(filename).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'export';
    const win = focusedWindow(event);
    const result = win
      ? await dialog.showSaveDialog(win, {
          title: '保存导出文件',
          defaultPath: path.join(app.getPath('downloads'), safeName)
        })
      : await dialog.showSaveDialog({
          title: '保存导出文件',
          defaultPath: path.join(app.getPath('downloads'), safeName)
        });
    if (result.canceled || !result.filePath) return { ok: false, message: '已取消保存' };
    try {
      await writeFile(result.filePath, Buffer.from(data));
      return { ok: true, message: result.filePath };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '保存失败' };
    }
  });

  // 应用内更新：状态查询与三个动作（检查/下载/安装）。安装是不可逆动作，
  // 只接受应用自己页面的调用（与密钥等敏感通道同一套来源校验）。
  ipcMain.handle('studianda:update-state', (event) =>
    isTrustedIpcSender(event) ? ensureUpdateManager().getState() : null
  );
  // 自动检查更新偏好：只存 userData/update-pref.json；不涉及用户内容。
  ipcMain.handle('studianda:update-auto-check-get', (event) =>
    isTrustedIpcSender(event) ? ensureUpdateManager().getAutoCheck() : null
  );
  ipcMain.handle('studianda:update-auto-check-set', (event, enabled: unknown) => {
    if (!isTrustedIpcSender(event)) return null;
    const manager = ensureUpdateManager();
    manager.setAutoCheck(enabled === true);
    return manager.getAutoCheck();
  });
  ipcMain.handle('studianda:update-check', async (event, manual: unknown) => {
    if (!isTrustedIpcSender(event)) return null;
    return ensureUpdateManager().check(manual === true);
  });
  ipcMain.handle('studianda:update-download', async (event) => {
    if (!isTrustedIpcSender(event)) return null;
    return ensureUpdateManager().download();
  });
  ipcMain.handle('studianda:update-install', async (event) => {
    if (!isTrustedIpcSender(event)) return { ok: false, message: '不可信的调用来源' };
    return ensureUpdateManager().install();
  });

  dataDir = initialDataDir();
  if (dataDir) {
    await applyPendingDataMove();
    // 首次启动/正常启动：失败时 startCore 会自动退避重试，用尽后弹窗让用户选择。
    // 启动成功后 startCore 内部会把 secrets.json 里的全部密钥解密注入 Core。
    await startCore();
    // 后台长任务 worker：认领 Core 里排队的任务，用独立 PI 进程推进，不干扰前台会话。
    startAgentTaskWorker({
      coreRequest: (method, route, body) => agentCoreRequest(method, route, body),
      piRoot: path.join(app.getPath('userData'), 'agent-runtime'),
      dataDir,
      bridgePath: resolveAgentBridgePath(),
      runtimeConfig: async () => {
        const selection = await readChatModelSelection();
        if (!selection) return null;
        return {
          // PI 直连：OpenAI 风格走 samplingParams，Anthropic 走 PI 扩展钩子，不经本地中继。
          baseUrl: selection.provider.base_url,
          model: selection.profile.model,
          apiKey: selection.apiKey,
          apiType: selection.provider.api_type,
          authType: selection.provider.auth_type,
          headers: selection.provider.headers,
          supportsVision: selection.profile.capabilities.includes('vision')
        };
      },
      log: (message) => console.log('[tasks] ' + message)
    });
  }
  installSessionGuards();
  createWindow({ primary: true });
  // 主窗口之后恢复上次退出时的独立文献窗口（最多 8 扇；单扇失败不影响其它窗口）。
  restorePopoutWindows();
  // 窗口就绪后再启动更新检查：延迟 10s，静默失败，不拖慢首屏。
  ensureUpdateManager().start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow({ primary: true });
  });
});

  app.on('window-all-closed', () => {
  // 没有窗口就没有使用者：内置助手（PI）不应在后台继续驻留。
  killAgentProcessesSync();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  // 先同步保存独立窗口列表，再置退出标志：窗口 closed 事件在退出过程中不再覆盖状态文件。
  // 顺序不能反——异步保存/后保存都可能把「正在退出」的窗口列表写成空。
  stopWordAddinRequestWatcher();
  if (wordPickerWindow && !wordPickerWindow.isDestroyed()) {
    wordPickerWindow.destroy();
    wordPickerWindow = null;
  }
  stopMergeMouseWatcher();
  killAgentProcessesSync();
  // 退出时优先写关闭前快照：任务管理器/关机可能先把窗口一个个 close 掉。
  saveWindowStateNow(true);
  quittingApp = true;
  if (!shuttingDown) stopCore();
});
