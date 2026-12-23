import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import type { BackupRecord, DiagnosticsPackageRecord, ModelUsageReport } from '@studianda/shared';
import type { Store } from './store.js';
import { listBackups } from './backup.js';
import { modelUsageReport } from './model-usage.js';
import {
  appendErrorLog,
  ERROR_LOG_RETENTION,
  errorLogPath,
  readRecentErrorsLatest,
  redactSensitive,
  type ErrorLogEntry
} from './error-log.js';

/** 诊断包里 diagnostics.json 内嵌的最近错误条数（完整列表在 recent-errors.json）。 */
const REPORT_ERROR_ENTRIES = 20;

/** 上次会话异常结束时写入的错误日志上下文标记。 */
const PREVIOUS_SESSION_CONTEXT = 'previous_session_unfinished';

export interface DiagnosticsReport {
  generatedAt: string;
  app: {
    name: string;
    version: string;
    platform: string;
    node: string;
  };
  /** 运行环境：OS/架构/CPU/内存/运行时版本（排障时确认用户到底装在哪）。 */
  environment: {
    platform: string;
    arch: string;
    release: string;
    cpus: number;
    totalMemoryBytes: number;
    versions: Record<string, string>;
  };
  /** 代码版本（开发/源码运行时为 git describe；打包运行通常为空）。 */
  git: string;
  /**
   * 关键依赖版本：
   * 只读，读不到的包如实列进 `missing`，不阻断诊断包生成。
   */
  dependencies: {
    node: string;
    electron: string;
    packages: Record<string, string>;
    missing: string[];
  };
  counts: Record<string, number>;
  integrity: string;
  missingFiles: number;
  recentErrors: ErrorLogEntry[];
  failedTasks: Array<{
    category: string;
    count: number;
    lastContext: string;
    lastMessage: string;
    lastTimestamp: string;
  }>;
  /** 会话/崩溃恢复信息：上次是否正常退出、崩溃遗留的 running 任务统计、日志保留策略。 */
  session: {
    previousSessionUnfinished: boolean;
    /** 上次异常退出时任务记录里仍是 running 的条数（诊断视角按 error 统计，不改写任务状态）。 */
    recoveredRunningTasks: number;
    retention: {
      maxEntries: number;
      maxBytes: number;
      maxAgeDays: number;
    };
  };
  usage: {
    databaseBytes: number;
    papersBytes: number;
    backupsBytes: number;
    backups: number;
  };
  /** 模型调用 usage 记账（进程内内存快照，不落盘、不上传）。 */
  modelUsage: ModelUsageReport;
}

/** 诊断包最多保留 5 个；更旧的按创建时间删除。 */
const MAX_DIAGNOSTICS_PACKAGES = 5;
/** 只带日志尾部，避免把陈年日志整份塞进包里。 */
const LOG_TAIL_BYTES = 256 * 1024;
const PACKAGE_PREFIX = 'studianda-diagnostics-';

function diagnosticsDir(store: Store): string {
  return path.join(store.dataDir, 'diagnostics');
}

function readLogTail(dataDir: string): string {
  const file = errorLogPath(dataDir);
  if (!existsSync(file)) return '';
  try {
    const buffer = readFileSync(file);
    const tail = buffer.subarray(Math.max(0, buffer.byteLength - LOG_TAIL_BYTES));
    return redactSensitive(tail.toString('utf8'));
  } catch {
    return '';
  }
}

function prunePackages(store: Store): void {
  const packages = listDiagnosticsPackages(store);
  for (const stale of packages.slice(MAX_DIAGNOSTICS_PACKAGES)) {
    try {
      unlinkSync(stale.path);
    } catch {
      // 删不掉旧包不影响本次导出。
    }
  }
}

/** 已导出的诊断包列表（按创建时间从新到旧）。 */
export function listDiagnosticsPackages(store: Store): DiagnosticsPackageRecord[] {
  const dir = diagnosticsDir(store);
  if (!existsSync(dir)) return [];
  const rows: DiagnosticsPackageRecord[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(PACKAGE_PREFIX) || !name.endsWith('.zip')) continue;
    const file = path.join(dir, name);
    try {
      const stats = statSync(file);
      rows.push({
        name,
        path: file,
        bytes: stats.size,
        createdAt: new Date(stats.mtimeMs).toISOString()
      });
    } catch {
      // 文件刚好被清理：跳过。
    }
  }
  return rows.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

/**
 * 统计上次会话遗留的「running」任务：`reading_tasks` 的 payload 里可能带任务状态
 * （翻译/阅读任务的进度行）。诊断视角把 running 改判为 error 计数，但**只读**——
 * 任务状态由各任务模块自己负责收尾，诊断包不能顺手改库。
 */
function countStaleRunningTasks(store: Store): number {
  let count = 0;
  try {
    for (const task of store.listReadingTasks()) {
      try {
        const payload = JSON.parse(task.payload) as { status?: unknown } | null;
        if (payload && typeof payload === 'object' && payload.status === 'running') {
          count += 1;
        }
      } catch {
        // payload 不是 JSON：不是可识别的任务状态，跳过。
      }
    }
  } catch {
    return 0;
  }
  return count;
}

export interface PreviousSessionRecovery {
  /** 上次会话是否未正常结束（崩溃/强杀）。 */
  previousSessionUnfinished: boolean;
  /** 上次遗留的 running 任务数（按 error 计入诊断统计）。 */
  recoveredRunningTasks: number;
  /** 本次调用是否新写入了 previous_session_unfinished 标记（已有则不重复写）。 */
  markerAdded: boolean;
}

/**
 * 崩溃恢复：Store 启动时若检测到上次关闭标记为 0（崩溃/强杀），
 * `integrityOnStartup()` 非 null。此时补一条 `previous_session_unfinished` 日志标记
 * （最近 7 天内已有则不重复写），并把遗留的 running 任务按 error 计数。
 *
 * 只读诊断语义：不改写任务表；重复调用幂等。
 */
export function recoverPreviousSession(store: Store): PreviousSessionRecovery {
  if (store.integrityOnStartup() === null) {
    return { previousSessionUnfinished: false, recoveredRunningTasks: 0, markerAdded: false };
  }
  const recoveredRunningTasks = countStaleRunningTasks(store);
  const alreadyMarked = readRecentErrorsLatest(store.dataDir, {
    limit: ERROR_LOG_RETENTION.maxEntries
  }).some((entry) => entry.context.includes(PREVIOUS_SESSION_CONTEXT));
  if (!alreadyMarked) {
    appendErrorLog(store.dataDir, PREVIOUS_SESSION_CONTEXT, new Error('previous session unfinished'));
  }
  return {
    previousSessionUnfinished: true,
    recoveredRunningTasks,
    markerAdded: !alreadyMarked
  };
}

/**
 * 生成诊断包（zip）写入 `dataDir/diagnostics/`：
 * - diagnostics.json：脱敏诊断报告（完整性/计数/用量/失败任务分类/会话状态等）；
 * - recent-errors.json：最新优先的脱敏错误日志（最近 7 天 / 最多 500 条 / 2 MiB）；
 * - logs/application.log：当前日志尾部（最多 256KB）；
 * - README.txt：内容与保留策略说明。
 *
 * **不含 PDF、文献正文或密钥**；最多保留最近 5 个包。文件名带 UTC 时间。
 * 先写 `.tmp` 再改名，避免生成过程中崩溃留下半个 zip 被列进诊断包列表。
 */
export function createDiagnosticsPackage(
  store: Store,
  app: { name: string; version: string }
): { path: string; name: string; bytes: number } {
  const dir = diagnosticsDir(store);
  mkdirSync(dir, { recursive: true });
  const report = generateDiagnostics(store, app);
  const entries: Record<string, Uint8Array> = {
    'diagnostics.json': strToU8(JSON.stringify(report, null, 2)),
    'recent-errors.json': strToU8(
      JSON.stringify(readRecentErrorsLatest(store.dataDir), null, 2)
    ),
    'README.txt': strToU8(diagnosticsReadme())
  };
  const logTail = readLogTail(store.dataDir);
  if (logTail) entries['logs/application.log'] = strToU8(logTail);
  const zipped = zipSync(entries, { level: 6 });
  const name = `${PACKAGE_PREFIX}${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
  const target = path.join(dir, name);
  const temp = `${target}.tmp`;
  writeFileSync(temp, zipped);
  try {
    renameSync(temp, target);
  } catch {
    // 极少数文件系统不支持覆盖/改名：退回直接写目标并清理临时文件。
    writeFileSync(target, zipped);
    try {
      unlinkSync(temp);
    } catch {
      // 临时文件清不掉不影响本次导出。
    }
  }
  prunePackages(store);
  return { path: target, name, bytes: zipped.byteLength };
}

/** 诊断包 README：内容清单与保留策略（用户导出后会看到）。 */
function diagnosticsReadme(): string {
  return [
    '勘读诊断包',
    '',
    '包含：',
    '- diagnostics.json：脱敏诊断报告（版本/环境/依赖/完整性/计数/用量/失败任务/会话状态）；',
    '- recent-errors.json：最新优先的脱敏错误日志；',
    '- logs/application.log：当前日志尾部（最多 256 KiB）；',
    '- README.txt：本说明。',
    '',
    '不包含：PDF 原文、文献正文、笔记/批注内容、密钥或独立个人文件。',
    '',
    '错误日志保留策略（最新现场优先）：',
    `- 只保留最近 ${ERROR_LOG_RETENTION.maxAgeDays} 天；`,
    `- 最多 ${ERROR_LOG_RETENTION.maxEntries} 条；`,
    `- 从最新一条往回累加，最多 ${Math.round(ERROR_LOG_RETENTION.maxBytes / 1024 / 1024)} MiB，超限时丢弃更早的条目（最新一条一定保留）；`,
    `- diagnostics.json 内的 recentErrors 只保留最近 ${REPORT_ERROR_ENTRIES} 条（同一规则）。`,
    '',
    '日志字段是白名单：context（method/route/operation/feature 等受限字段）、requestId、',
    'error.name / error.code / error.status 与本仓库源码栈帧（最多 8 帧）。',
    '错误 message、cause、body 与绝对路径不会写入日志。',
    '',
    '若上次会话未正常结束（崩溃或强杀），日志会出现 previous_session_unfinished 标记，',
    '并在 diagnostics.json 的 session 字段如实记录。'
  ].join('\n');
}

function directoryBytes(folder: string): number {
  if (!existsSync(folder)) return 0;
  let total = 0;
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(target);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        total += statSync(target).size;
      } catch {
        // 读不到的文件不猜测大小。
      }
    }
  };
  walk(folder);
  return total;
}

function classifyFailure(context: string): string {
  const value = context.toLowerCase();
  if (value.includes(PREVIOUS_SESSION_CONTEXT)) return '上次会话未正常结束';
  if (value.includes('/parsing') || value.includes('/ocr')) return '识别/OCR';
  if (value.includes('/zotero')) return 'Zotero';
  if (value.includes('/backup')) return '备份/恢复';
  return '其他';
}

function failedTasks(errors: ErrorLogEntry[]): Array<{
  category: string;
  count: number;
  lastContext: string;
  lastMessage: string;
  lastTimestamp: string;
}> {
  const grouped = new Map<string, { count: number; last: ErrorLogEntry }>();
  for (const entry of errors) {
    const category = classifyFailure(entry.context);
    const existing = grouped.get(category);
    if (existing) {
      existing.count += 1;
      existing.last = entry;
    } else {
      grouped.set(category, { count: 1, last: entry });
    }
  }
  return [...grouped.entries()]
    .map(([category, value]) => ({
      category,
      count: value.count,
      lastContext: value.last.context,
      lastMessage: value.last.message ?? '',
      lastTimestamp: value.last.timestamp
    }))
    .sort((left, right) => right.count - left.count);
}

/** 尽量拿到源码版本；打包运行/没有 git 时返回空串（不报错、不猜版本）。 */
function gitDescription(): string {
  try {
    return execFileSync('git', ['describe', '--tags', '--always', '--dirty'], {
      cwd: process.cwd(),
      timeout: 2000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .trim()
      .slice(0, 120);
  } catch {
    return '';
  }
}

/** 诊断包里带的关键依赖。 */
const DEPENDENCY_PACKAGES = [
  'pdfjs-dist',
  'pdf-lib',
  '@napi-rs/canvas',
  'tesseract.js',
  'fflate',
  'fastify',
  '@fastify/multipart'
] as const;

const requireFromCore = createRequire(import.meta.url);

/**
 * 读取一个已安装依赖的版本；只读、失败返回空串。
 * 先解析包入口再向上找 package.json（兼容 exports 不暴露 package.json 的包），
 * 找不到时再试直接 require `<pkg>/package.json`。
 */
function dependencyVersion(name: string): string {
  try {
    let dir = path.dirname(requireFromCore.resolve(name));
    for (let depth = 0; depth < 6; depth += 1) {
      const manifest = path.join(dir, 'package.json');
      if (existsSync(manifest)) {
        try {
          const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as {
            name?: unknown;
            version?: unknown;
          };
          if (
            parsed.name === name &&
            typeof parsed.version === 'string' &&
            parsed.version.trim()
          ) {
            return parsed.version.trim();
          }
        } catch {
          // 损坏的 package.json 不阻断，继续向上找。
        }
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // 入口解析失败时退回直接读 package.json。
  }
  try {
    const direct = requireFromCore(`${name}/package.json`) as { version?: unknown };
    return typeof direct.version === 'string' ? direct.version.trim() : '';
  } catch {
    return '';
  }
}

/** 运行时 + 关键依赖版本；读不到的包列进 missing，不抛错。 */
function dependencyVersions(): DiagnosticsReport['dependencies'] {
  const packages: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of DEPENDENCY_PACKAGES) {
    const version = dependencyVersion(name);
    if (version) packages[name] = version;
    else missing.push(name);
  }
  return {
    node: process.versions.node,
    electron: (process.versions as Record<string, string | undefined>).electron ?? '',
    packages,
    missing
  };
}

export function generateDiagnostics(
  store: Store,
  app: { name: string; version: string }
): DiagnosticsReport {
  // 崩溃恢复必须在读取错误日志前跑：先把 previous_session_unfinished 现场补进日志，
  // 本次导出才看得到；重复调用幂等（已有标记不重复写）。
  const recovery = recoverPreviousSession(store);
  const databasePath = path.join(store.dataDir, 'reader.sqlite3');
  let databaseBytes = 0;
  try {
    databaseBytes = statSync(databasePath).size;
  } catch {
    databaseBytes = 0;
  }
  const papers = path.join(store.dataDir, 'papers');
  const backups: BackupRecord[] = listBackups(store.dataDir);
  const recentErrors = readRecentErrorsLatest(store.dataDir, { limit: REPORT_ERROR_ENTRIES });
  const generatedAt = new Date().toISOString();
  // 崩溃恢复的 running 任务按 error 计入失败任务统计（合并同分类，不重复造分类）。
  const taskFailures = failedTasks(recentErrors);
  if (recovery.recoveredRunningTasks > 0) {
    const category = '上次会话未正常结束';
    const existing = taskFailures.find((item) => item.category === category);
    if (existing) {
      existing.count += recovery.recoveredRunningTasks;
    } else {
      taskFailures.push({
        category,
        count: recovery.recoveredRunningTasks,
        lastContext: PREVIOUS_SESSION_CONTEXT,
        lastMessage: '',
        lastTimestamp: generatedAt
      });
    }
  }
  return {
    generatedAt,
    app: {
      name: app.name,
      version: app.version,
      platform: process.platform,
      node: process.version
    },
    environment: {
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
      cpus: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      versions: Object.fromEntries(
        ['node', 'v8', 'openssl', 'uv', 'zlib']
          .map((name) => [name, process.versions[name as keyof typeof process.versions]])
          .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      )
    },
    git: gitDescription(),
    dependencies: dependencyVersions(),
    counts: store.diagnosticCounts(),
    integrity: store.quickCheck(),
    missingFiles: store.missingDocumentFiles(),
    recentErrors,
    failedTasks: taskFailures,
    session: {
      previousSessionUnfinished: recovery.previousSessionUnfinished,
      recoveredRunningTasks: recovery.recoveredRunningTasks,
      retention: {
        maxEntries: ERROR_LOG_RETENTION.maxEntries,
        maxBytes: ERROR_LOG_RETENTION.maxBytes,
        maxAgeDays: ERROR_LOG_RETENTION.maxAgeDays
      }
    },
    usage: {
      databaseBytes,
      papersBytes: directoryBytes(papers),
      backupsBytes: directoryBytes(path.join(store.dataDir, 'backups')),
      backups: backups.length
    },
    modelUsage: modelUsageReport()
  };
}
