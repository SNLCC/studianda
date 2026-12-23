import {
  appendFileSync,
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync
} from 'node:fs';
import path from 'node:path';

// 日志文件名 application.log；轮转保留 1 个旧文件（application.log.1）。
const LOG_NAME = 'application.log';
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * 诊断包错误日志的保留策略（单一事实来源：error-log 写入、diagnostics 导出与 README 共用）。
 *
 * 截断语义是「最新现场优先」：先按时间过滤，再取最近 `maxEntries` 条，
 * 最后从最新往回累加字节直到 `maxBytes`，超限时整体丢弃更早的部分——
 * 保证最新一条一定在包里，而不是按文件顺序截到一半。
 */
export const ERROR_LOG_RETENTION = {
  /** 最多保留多少条。 */
  maxEntries: 500,
  /** 最多保留多少字节（UTF-8，含换行）。 */
  maxBytes: 2 * 1024 * 1024,
  /** 只保留最近多少天。 */
  maxAgeDays: 7
} as const;

const MAX_AGE_MS = ERROR_LOG_RETENTION.maxAgeDays * 24 * 60 * 60 * 1000;

/**
 * 白名单上下文字段：这些是唯一允许写进日志/诊断包的上下文字段。
 * 诊断包会被用户导出并可能公开分享，所以**不接受**自由文本、正文、密钥、路径等任意键。
 */
const CONTEXT_FIELDS = [
  'feature',
  'provider',
  'model',
  'task',
  'taskId',
  'operation',
  'operationId',
  'method',
  'route',
  'status',
  'code',
  'errorCode',
  'documentId',
  'page',
  'mode',
  'stage',
  'job',
  'action',
  'kind',
  'source',
  'target',
  'scope',
  'tool',
  'phase',
  'format',
  'language',
  'engine',
  'version',
  'platform',
  'fileType'
] as const;

export type SafeContextField = (typeof CONTEXT_FIELDS)[number];
export type SafeContext = Partial<Record<SafeContextField, string>>;

/** 白名单值：字母/数字与少量分隔符，最长 160；拒绝空白、引号、路径反斜杠与控制字符。 */
const CONTEXT_VALUE_PATTERN = /^[a-zA-Z0-9_.:@/-]{1,160}$/;
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9_.:-]{1,64}$/;
const ERROR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const ERROR_CODE_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
/** 白名单栈帧：只保留本仓库相对源码路径（绝不含用户目录等绝对路径）。 */
const REPO_FRAME_PATTERN =
  /(?:packages|apps)\/[a-z0-9-]+\/(?:src|test)\/[A-Za-z0-9_./-]+\.(?:ts|tsx|mts|cts|js|mjs|cjs)/;
const MAX_STACK_FRAMES = 8;
const MAX_STACK_FRAME_CHARS = 200;
/** 兼容旧日志行时 message 的显示上限（旧版本曾写自由文本，读取时仍要夹紧）。 */
const MAX_LEGACY_MESSAGE_CHARS = 2000;
const MAX_CONTEXT_CHARS = 480;

/** 错误字段白名单：只允许 code/name/status 与仓库内栈帧，绝不序列化 message/cause/body。 */
export interface ErrorLogErrorFields {
  name: string;
  code?: string;
  status?: number;
  stack: string[];
}

export interface ErrorLogEntry {
  timestamp: string;
  context: string;
  /**
   * 兼容字段：旧版本日志行写过自由文本 message；新日志**从不**写 message
   * （只留 error 的 name/code/status 与白名单栈帧）。读取旧行时做脱敏/截断；
   * 新行没有该字段（也不会以空串形式出现在诊断包 JSON 里）。
   */
  message?: string;
  requestId?: string;
  error?: ErrorLogErrorFields;
}

export interface ReadRecentErrorsOptions {
  /** 最多返回多少条（默认 ERROR_LOG_RETENTION.maxEntries）。 */
  limit?: number;
  /** 从最新往回累加的最大字节数（默认 ERROR_LOG_RETENTION.maxBytes）。 */
  maxBytes?: number;
  /** 只保留最近多少毫秒内的条目（默认 7 天）。 */
  maxAgeMs?: number;
  /** 测试注入的“当前时间”。 */
  now?: number;
}

/**
 * 日志/诊断脱敏：日志会被诊断包原样导出，必须确保 URL 查询串、请求头、密钥不以明文出现。
 *
 * 说明：新日志已经走白名单序列化（safeContext/safeErrorFields），本函数是**纵深防御**，
 * 也用于读取历史日志行时再脱敏一次。
 *
 * 覆盖：
 * - query/body 里的 token/api_key/key/secret/password；
 * - `x-studianda-token:` / `Authorization: Bearer …` 文本；
 * - OpenAI 风格 `sk-…` 密钥；
 * - JSON 形式的 `"token": "…"`。
 */
export function redactSensitive(text: string): string {
  return (
    text
      // ?token=... / &api_key=... 等查询串形式
      .replace(
        /([?&](?:token|api_key|key|secret|password)=)[^&\s"'<>]+/gi,
        '$1[redacted]'
      )
      // 任意位置的键值形式：webdav_password=、zotero.api_key:、service_key=、x-api-key: …
      // 复合前缀允许字母/数字/下划线/点/短横线，且必须紧跟分隔符，避免把普通单词误判。
      .replace(
        /((?:[A-Za-z0-9_-]+[._-])?(?:password|passwd|secret|token|api[-_]?key|service[-_]?key|key)\s*[:=]\s*)[^\s,;"'<>]+/gi,
        '$1[redacted]'
      )
      // JSON 键值："webdav_password":"…"
      .replace(
        /("(?:[A-Za-z0-9_-]+[._-])?(?:password|passwd|secret|token|api[-_]?key|service[-_]?key|key)"\s*:\s*")[^"]+(")/gi,
        '$1[redacted]$2'
      )
      .replace(/(x-studianda-token\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]')
      .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;]+/gi, '$1[redacted]')
      .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted-key]')
      .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer [redacted]')
  );
}

function redact(text: string): string {
  return redactSensitive(text);
}

/** 绝对路径形态：Windows 盘符 / UNC / file: / 常见 POSIX 用户目录。 */
function looksLikeAbsolutePath(value: string): boolean {
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  if (value.startsWith('\\\\')) return true;
  if (/^file:/i.test(value)) return true;
  return /^\/(?:Users|home|root|tmp|var|etc|opt|mnt|media|srv|usr|Volumes|private|data)\//i.test(
    value
  );
}

/**
 * 归一化一个白名单值：只接受字符串/有限数字，长度 ≤160，匹配白名单字符集，
 * 拒绝绝对路径；route 只接受以 `/` 开头、去掉查询串/锚点的接口路径。
 */
function normalizeContextValue(raw: unknown, route: boolean): string | null {
  let value: string;
  if (typeof raw === 'string') value = raw.trim();
  else if (typeof raw === 'number' && Number.isFinite(raw)) value = String(raw);
  else return null;
  if (route) value = value.split(/[?#]/)[0] ?? '';
  if (!value || value.length > 160) return null;
  if (!CONTEXT_VALUE_PATTERN.test(value)) return null;
  if (looksLikeAbsolutePath(value)) return null;
  if (route && !value.startsWith('/')) return null;
  return value;
}

function normalizeRequestId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim();
  if (!value || !REQUEST_ID_PATTERN.test(value)) return undefined;
  return value;
}

function normalizeErrorCode(raw: unknown): string | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= 999_999) {
    return String(raw);
  }
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim();
  return ERROR_CODE_PATTERN.test(value) ? value : undefined;
}

function normalizeHttpStatus(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return undefined;
  return raw >= 100 && raw <= 599 ? raw : undefined;
}

function normalizeStackFrames(raw: string): string[] {
  const frames: string[] = [];
  for (const line of raw.split('\n')) {
    if (!line.includes(' at ')) continue;
    const match = REPO_FRAME_PATTERN.exec(line);
    if (!match) continue;
    const pathPart = match[0];
    const after = line.slice((match.index ?? 0) + pathPart.length);
    const location = /^:(\d+)(?::(\d+))?/.exec(after);
    const frame = location ? `${pathPart}:${location[1]}:${location[2] ?? '0'}` : pathPart;
    if (frame.length > MAX_STACK_FRAME_CHARS) continue;
    if (!frames.includes(frame)) frames.push(frame);
    if (frames.length >= MAX_STACK_FRAMES) break;
  }
  return frames;
}

/** 从已序列化的栈帧数组再校验一次（读取历史日志时用）。 */
function sanitizeStackArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const frames: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.length > MAX_STACK_FRAME_CHARS) continue;
    const match = REPO_FRAME_PATTERN.exec(item);
    if (!match || match.index !== 0) continue;
    const frame = match[0];
    if (!frames.includes(frame)) frames.push(frame);
    if (frames.length >= MAX_STACK_FRAMES) break;
  }
  return frames;
}

/**
 * 把调用方给的上下文（字符串或对象）序列化成白名单字段。
 *
 * - `GET /api/v1/x?token=…`：只保留 method + 去查询串的 route；
 * - `ocr:page:local:p3` 这类既有调用方自定义上下文：保留为 operation；
 * - 对象：只挑 CONTEXT_FIELDS 中的字段，非法值直接丢弃（不猜测、不兜底成自由文本）。
 */
export function safeContext(input: unknown): SafeContext {
  if (input === null || input === undefined) return {};
  if (typeof input === 'string') return contextFromString(input);
  if (typeof input !== 'object') return {};
  const record = input as Record<string, unknown>;
  const safe: SafeContext = {};
  for (const field of CONTEXT_FIELDS) {
    const value = normalizeContextValue(record[field], field === 'route');
    if (value !== null) safe[field] = value;
  }
  return safe;
}

function contextFromString(raw: string): SafeContext {
  const text = raw.trim();
  if (!text) return {};
  // HTTP 请求上下文：只保留方法 + 路径，查询串（可能含 token）整体丢弃。
  const http = /^([A-Z]{3,7})\s+(\S+)/.exec(text);
  if (http) {
    const safe: SafeContext = {};
    const method = normalizeContextValue(http[1], false);
    const route = normalizeContextValue(http[2], true);
    if (method) safe.method = method;
    if (route) safe.route = route;
    return safe;
  }
  const operation = normalizeContextValue(text, false);
  return operation ? { operation } : {};
}

/** 白名单上下文 → 单行字符串（仍走一次 redactSensitive 作纵深防御）。 */
export function serializeSafeContext(context: SafeContext): string {
  const raw = Object.entries(context)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
  return redact(raw).slice(0, MAX_CONTEXT_CHARS);
}

/**
 * 错误字段白名单序列化：name / code / status（HTTP 状态码）+ 本仓库相对栈帧（≤8）。
 * **绝不**读取 message/cause/body 等自由文本。
 */
export function safeErrorFields(error: unknown): ErrorLogErrorFields {
  const record =
    error !== null && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : {};
  const rawName =
    error instanceof Error
      ? error.name
      : typeof record.name === 'string'
        ? record.name
        : 'UnknownError';
  const name = ERROR_NAME_PATTERN.test(rawName) ? rawName : 'Error';
  const fields: ErrorLogErrorFields = { name, stack: [] };
  const code = normalizeErrorCode(record.code);
  if (code) fields.code = code;
  const status = normalizeHttpStatus(record.status) ?? normalizeHttpStatus(record.statusCode);
  if (status !== undefined) fields.status = status;
  const stackSource =
    error instanceof Error && typeof error.stack === 'string'
      ? error.stack
      : typeof record.stack === 'string'
        ? record.stack
        : '';
  fields.stack = stackSource ? normalizeStackFrames(stackSource) : sanitizeStackArray(record.stack);
  return fields;
}

/**
 * 追加一条错误日志；写前检查大小，超过 5MB 轮转为 `application.log.1`，
 * 只保留 1 个旧文件。轮转任何一步失败都退回直接追加：
 * 日志本身出问题不能影响请求的错误返回，也不能把已有日志弄丢。
 *
 * 写入内容只有：时间戳、白名单上下文、requestId、错误白名单字段。
 * 不写 error.message / cause / body，避免正文与凭据借错误文本进入诊断包。
 */
export function appendErrorLog(
  dataDir: string,
  context: string | SafeContext | unknown,
  error: unknown,
  requestId?: string
): void {
  const target = path.join(dataDir, LOG_NAME);
  try {
    if (existsSync(target) && statSync(target).size > MAX_BYTES) {
      const backup = `${target}.1`;
      try {
        if (existsSync(backup)) unlinkSync(backup);
        renameSync(target, backup);
      } catch {
        // 轮转失败（并发/占用）就继续写当前文件，绝不丢原日志。
      }
    }
  } catch {
    // stat 失败（文件刚好被删）不阻塞追加。
  }
  try {
    const safeRequestId = normalizeRequestId(requestId);
    const line = JSON.stringify({
      timestamp: new Date().toISOString(),
      context: serializeSafeContext(safeContext(context)),
      ...(safeRequestId ? { requestId: safeRequestId } : {}),
      error: safeErrorFields(error)
    });
    appendFileSync(target, `${line}\n`, 'utf8');
  } catch {
    // 日志写失败不能影响请求本身的错误返回。
  }
}

/** 当前日志文件路径（供诊断包等需要只读引用的地方）。 */
export function errorLogPath(dataDir: string): string {
  return path.join(dataDir, LOG_NAME);
}

/** 解析一行日志；不合法/没有可解析时间戳的行直接跳过。 */
function parseErrorLogLine(line: string): ErrorLogEntry | null {
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    const timestamp = typeof parsed['timestamp'] === 'string' ? parsed['timestamp'] : '';
    if (!timestamp || Number.isNaN(Date.parse(timestamp))) return null;
    const entry: ErrorLogEntry = {
      timestamp,
      // 历史行可能是任意文本；读取时再脱敏并夹紧。
      context: redact(String(parsed['context'] ?? '')).slice(0, MAX_CONTEXT_CHARS)
    };
    // 只在旧日志行确实有 message 时保留（脱敏/截断）；新行没有这个字段。
    const rawMessage = parsed['message'];
    if (typeof rawMessage === 'string' && rawMessage.trim()) {
      entry.message = redact(rawMessage).slice(0, MAX_LEGACY_MESSAGE_CHARS);
    }
    const requestId = normalizeRequestId(parsed['requestId']);
    if (requestId) entry.requestId = requestId;
    const rawError = parsed['error'];
    if (rawError !== null && typeof rawError === 'object') {
      const errorRecord = rawError as Record<string, unknown>;
      entry.error = safeErrorFields({
        name: errorRecord['name'],
        code: errorRecord['code'],
        status: errorRecord['status'],
        stack: errorRecord['stack']
      });
    }
    return entry;
  } catch {
    return null;
  }
}

function readLogLines(file: string): string[] {
  if (!existsSync(file)) return [];
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function readRecentErrors(dataDir: string, limit = 20): ErrorLogEntry[] {
  const target = path.join(dataDir, LOG_NAME);
  const lines = readLogLines(target);
  return lines
    .slice(-Math.max(1, Math.min(limit, 100)))
    .map(parseErrorLogLine)
    .filter((entry): entry is ErrorLogEntry => entry !== null)
    .reverse();
}

/**
 * 诊断包用的错误日志读取：当前日志 + 轮转文件，按时间过滤 → 最近 N 条 →
 * 从最新往回累加字节（超限整段丢弃更早），返回**最新在前的顺序**。
 *
 * 与旧 `readRecentErrors` 的区别：
 * - 会读 `application.log.1`，轮转后旧条目不会突然消失；
 * - 严格保证「最新一条一定在结果里」（单条超上限时也只保留它，不丢现场）。
 */
export function readRecentErrorsLatest(
  dataDir: string,
  options: ReadRecentErrorsOptions = {}
): ErrorLogEntry[] {
  const limit = Math.max(1, Math.min(options.limit ?? ERROR_LOG_RETENTION.maxEntries, 5000));
  const maxBytes = Math.max(256, options.maxBytes ?? ERROR_LOG_RETENTION.maxBytes);
  const maxAgeMs = Math.max(0, options.maxAgeMs ?? MAX_AGE_MS);
  const now = options.now ?? Date.now();
  const rotated = readLogLines(`${errorLogPath(dataDir)}.1`);
  const current = readLogLines(errorLogPath(dataDir));
  const parsed: Array<{ entry: ErrorLogEntry; order: number }> = [];
  let order = 0;
  for (const line of [...rotated, ...current]) {
    const entry = parseErrorLogLine(line);
    if (!entry) continue;
    const age = now - Date.parse(entry.timestamp);
    if (!Number.isFinite(age) || age > maxAgeMs) continue;
    parsed.push({ entry, order: order++ });
  }
  // 升序排列（稳定：时间相同的保持文件内先后），再从最新一侧累加字节。
  parsed.sort((left, right) => {
    const byTime = Date.parse(left.entry.timestamp) - Date.parse(right.entry.timestamp);
    return byTime !== 0 ? byTime : left.order - right.order;
  });
  const limited = parsed.slice(-limit);
  const selected: ErrorLogEntry[] = [];
  let bytes = 0;
  for (let index = limited.length - 1; index >= 0; index -= 1) {
    const entry = limited[index]!.entry;
    const entryBytes = Buffer.byteLength(JSON.stringify(entry), 'utf8') + 1;
    if (selected.length > 0 && bytes + entryBytes > maxBytes) break;
    selected.push(entry);
    bytes += entryBytes;
    // 单条自身就超限：仍保留最新这条现场，然后停下。
    if (bytes >= maxBytes) break;
  }
  return selected;
}
