/**
 * 工作区文件工具（内置助手专用）。
 *
 * 只有勘读自己托管的 PI 才通过 `--workspace` 打开这组工具：root 固定为勘读的 agent 工作区，
 * 不指向资料目录、数据库或 userData 的其他部分。读操作要 read cap，写操作要 write cap；
 * 路径越界（`..`、绝对路径、符号链接）一律拒绝，写入只落文本文件。
 */
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import type { CoreHttpClient } from './client.js';

const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CHARS = 60_000;
const MAX_LIST_ENTRIES = 500;
const MAX_SEARCH_FILES = 2000;
const MAX_SEARCH_MATCHES = 50;
const MAX_SEARCH_FILE_BYTES = 512 * 1024;
const MAX_WRITE_CHARS = 400_000;
const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', 'dist', 'out']);

export interface FilesToolDeps {
  workspace?: string;
  /** 聊天附件目录（只读）：用户上传的 .docx/.csl/.bib/.txt/.pdf 都在这里。 */
  attachmentsDir?: string;
  /** 当前会话 id：附件只对本会话可见；没有它时读不到附件。 */
  sessionId?: string;
  agentName: string;
  client: Pick<CoreHttpClient, 'request'>;
}

/** files 工具的显式 action 枚举；覆盖/可见性门禁直接读取它，不另存一份清单。 */
export const FILES_ACTIONS = ['list', 'read', 'search', 'write', 'ocr'] as const;

interface ToolResult {
  isError: boolean;
  content: Array<{ type: 'text'; text: string }>;
}

export const FILES_TOOL = {
  name: 'files',
  description:
    '读写本会话的工作区文件，并可读用户上传的聊天附件（内置助手专用）。' +
    'root=workspace（默认）时 list 列目录、read 读文本、search 找内容、write 写草稿；root=attachments 时只读，用来读本会话的附件：文本直接读、PDF 会按页解析（可用 page/pageEnd，单次最多 20 页）；扫描版 PDF/图片用 ocr 动作按页在本机识别成文字（离线，单次最多 8 页；缺语言包会直接报错）。' +
    '路径相对所选根；不能访问资料目录、数据库或根以外的文件。写操作需要用户已批准 write 范围。',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...FILES_ACTIONS] },
      root: { type: 'string', enum: ['workspace', 'attachments'], description: '默认 workspace；attachments 只读。' },
      path: { type: 'string', description: '相对所选根的路径；默认根目录。' },
      query: { type: 'string', description: 'search 用的检索词（区分大小写为 false）。' },
      content: { type: 'string', description: 'write 写入的文本内容。' },
      page: { type: 'number', description: '读 PDF 时的起始页（从 1 开始）。' },
      pageEnd: { type: 'number', description: '读 PDF 时的结束页；默认与 page 相同。' },
      maxResults: { type: 'number', description: 'search 返回条数上限（默认 20，最多 50）。' },
    },
    required: ['action'],
    additionalProperties: true,
  },
} as const;

function ok(data: unknown): ToolResult {
  return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function fail(message: string): ToolResult {
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: message }, null, 2) }] };
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function workspaceRoot(deps: FilesToolDeps): string {
  return realDir(deps.workspace, '工作区未启用：只有内置助手能使用 files 工具');
}

function realDir(value: string | undefined, message: string): string {
  if (!value) throw new Error(message);
  try {
    return realpathSync(value);
  } catch {
    throw new Error(message);
  }
}

function resolveTarget(root: string, raw: unknown): string {
  const input = typeof raw === 'string' ? raw.trim() : '';
  const target = path.resolve(root, input || '.');
  if (!isInside(root, target)) throw new Error('路径超出工作区：' + (input || '.'));
  return target;
}

function resolveExisting(root: string, raw: unknown): string {
  const target = resolveTarget(root, raw);
  let real: string;
  try {
    real = realpathSync(target);
  } catch {
    throw new Error('文件不存在：' + (typeof raw === 'string' && raw.trim() ? raw.trim() : '.'));
  }
  if (!isInside(root, real)) throw new Error('路径超出工作区（符号链接）：' + String(raw ?? ''));
  return real;
}

async function scopeCaps(deps: FilesToolDeps): Promise<string[]> {
  const response = await deps.client.request('GET', '/agent/scope?agent=' + encodeURIComponent(deps.agentName));
  if (response.status !== 200) return [];
  const data = response.data as { scope?: { status?: unknown; caps?: unknown } } | null;
  // GET /agent/scope 也会返回待审批请求；待审批不等于授权，不能据此读写工作区。
  if (data?.scope?.status !== 'granted') return [];
  const caps = data.scope.caps;
  return Array.isArray(caps) ? caps.filter((item): item is string => typeof item === 'string') : [];
}

async function requireCap(deps: FilesToolDeps, cap: 'read' | 'write'): Promise<void> {
  const caps = await scopeCaps(deps);
  if (caps.includes(cap)) return;
  if (caps.length === 0) throw new Error('尚未授权：先调用 scope.request 申请工作区所在文献的 ' + cap + ' 范围');
  throw new Error('当前范围没有 ' + cap + ' 权限：先调用 scope.request 申请 ' + cap);
}

interface AttachmentIndexEntry {
  id: string;
  fileName: string;
  kind: string;
  size?: number;
  sessionId?: string;
}

function attachmentIndex(deps: FilesToolDeps): AttachmentIndexEntry[] {
  if (!deps.attachmentsDir) return [];
  try {
    const raw: unknown = JSON.parse(readFileSync(path.join(deps.attachmentsDir, 'index.json'), 'utf8'));
    return Array.isArray(raw) ? (raw as AttachmentIndexEntry[]).filter((entry) => entry && typeof entry.id === 'string') : [];
  } catch {
    return [];
  }
}

/** 只看当前会话的附件：不同会话的工作区互相不可见。 */
function sessionAttachments(deps: FilesToolDeps): AttachmentIndexEntry[] {
  if (!deps.sessionId) throw new Error('当前会话未知：附件不可读');
  return attachmentIndex(deps).filter((entry) => entry.sessionId === deps.sessionId);
}

async function readAttachment(deps: FilesToolDeps, args: Record<string, unknown>): Promise<unknown> {
  const raw = typeof args.path === 'string' ? args.path.trim().replace(/\\/g, '/').replace(/^\.?\//, '') : '';
  const [id, ...rest] = raw.split('/');
  const relative = rest.join('/');
  const entry = sessionAttachments(deps).find((item) => item.id === id);
  if (!entry) throw new Error('附件不存在或不属于当前会话：' + (raw || '.'));
  if (relative && relative !== entry.fileName) throw new Error('附件路径不匹配：' + raw);
  if (/\.pdf$/i.test(entry.fileName)) {
    const response = await deps.client.request('POST', '/agent/pdf', {
      agentName: deps.agentName,
      attachmentId: entry.id,
      page: typeof args.page === 'number' ? args.page : undefined,
      pageEnd: typeof args.pageEnd === 'number' ? args.pageEnd : undefined,
    });
    if (response.status !== 200) {
      const data = response.data as { message?: unknown } | null;
      throw new Error(typeof data?.message === 'string' ? data.message : 'PDF 解析失败');
    }
    return response.data;
  }
  const root = realDir(deps.attachmentsDir, '附件目录未启用：只有内置助手能读聊天附件');
  const target = path.join(root, entry.id, entry.fileName);
  return readText(root, resolveExisting(root, path.relative(root, target)));
}

/** 扫描版附件：交给 Core 用本机 OCR 按页识别（离线；缺语言包会报错）。 */
async function ocrAttachment(deps: FilesToolDeps, args: Record<string, unknown>): Promise<unknown> {
  const raw = typeof args.path === 'string' ? args.path.trim().replace(/\\/g, '/').replace(/^\.?\//, '') : '';
  const [id] = raw.split('/');
  const entry = sessionAttachments(deps).find((item) => item.id === id);
  if (!entry) throw new Error('附件不存在或不属于当前会话：' + (raw || '.'));
  const response = await deps.client.request('POST', '/agent/ocr-attachment', {
    agentName: deps.agentName,
    attachmentId: entry.id,
    page: typeof args.page === 'number' ? args.page : undefined,
    pageEnd: typeof args.pageEnd === 'number' ? args.pageEnd : undefined
  });
  if (response.status !== 200) {
    const data = response.data as { message?: unknown } | null;
    throw new Error(typeof data?.message === 'string' ? data.message : '本机 OCR 失败');
  }
  return response.data;
}

function searchAttachments(deps: FilesToolDeps, query: string, limit: number): unknown {
  if (!query) throw new Error('search 需要 query');
  const root = deps.attachmentsDir;
  if (!root) return { query, matches: [] };
  const matches: Array<{ path: string; line: number; text: string }> = [];
  for (const entry of sessionAttachments(deps)) {
    if (matches.length >= limit) break;
    const dir = path.join(root, entry.id);
    try {
      const found = searchWorkspace(dir, dir, query, limit - matches.length) as { matches: Array<{ path: string; line: number; text: string }> };
      for (const match of found.matches) {
        if (matches.length >= limit) break;
        matches.push({ path: `${entry.id}/${match.path}`, line: match.line, text: match.text });
      }
    } catch {
      // 单个附件读不了不影响其它附件。
    }
  }
  return { query, matches };
}

function listDirectory(root: string, target: string): unknown {
  const entries = readdirSync(target, { withFileTypes: true })
    .slice(0, MAX_LIST_ENTRIES)
    .map((entry) => {
      const full = path.join(target, entry.name);
      let size = 0;
      if (entry.isFile()) {
        try { size = statSync(full).size; } catch { size = 0; }
      }
      return {
        name: entry.name,
        type: entry.isDirectory() ? 'dir' : entry.isFile() ? 'file' : 'other',
        size,
        path: path.relative(root, full).split(path.sep).join('/'),
      };
    });
  return { path: path.relative(root, target).split(path.sep).join('/') || '.', entries };
}

function readText(root: string, target: string): unknown {
  const stat = statSync(target);
  if (!stat.isFile()) throw new Error('不是文件：' + path.relative(root, target));
  if (stat.size > MAX_READ_BYTES) throw new Error('文件超过 2MB，请改用 search 查找片段');
  const buffer = readFileSync(target);
  if (buffer.includes(0)) throw new Error('这是二进制文件，不能按文本读取');
  const text = buffer.toString('utf8');
  return {
    path: path.relative(root, target).split(path.sep).join('/'),
    truncated: text.length > MAX_TEXT_CHARS,
    text: text.slice(0, MAX_TEXT_CHARS),
  };
}

function searchWorkspace(root: string, start: string, query: string, limit: number): unknown {
  if (!query) throw new Error('search 需要 query');
  const needle = query.toLowerCase();
  const matches: Array<{ path: string; line: number; text: string }> = [];
  let scanned = 0;
  const stack = [start];
  while (stack.length > 0 && scanned < MAX_SEARCH_FILES && matches.length < limit) {
    const current = stack.pop() as string;
    let entries: Dirent[];
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (matches.length >= limit) break;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(full);
        continue;
      }
      if (!entry.isFile() || SKIP_DIRS.has(entry.name)) continue;
      scanned += 1;
      if (scanned > MAX_SEARCH_FILES) break;
      let buffer: Buffer;
      try {
        if (statSync(full).size > MAX_SEARCH_FILE_BYTES) continue;
        buffer = readFileSync(full);
      } catch { continue; }
      if (buffer.includes(0)) continue;
      const lines = buffer.toString('utf8').split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index]!.toLowerCase().includes(needle)) {
          matches.push({
            path: path.relative(root, full).split(path.sep).join('/'),
            line: index + 1,
            text: lines[index]!.slice(0, 300),
          });
          if (matches.length >= limit) break;
        }
      }
    }
  }
  return { query, matches, scanned };
}

function writeText(root: string, target: string, content: string): unknown {
  if (/[\\/]$/.test(target)) throw new Error('write 需要一个文件路径，不是目录');
  const parent = path.dirname(target);
  mkdirSync(parent, { recursive: true });
  const realParent = realpathSync(parent);
  if (!isInside(root, realParent)) throw new Error('路径超出工作区：' + path.relative(root, target));
  writeFileSync(target, content, 'utf8');
  return {
    path: path.relative(root, target).split(path.sep).join('/'),
    bytes: Buffer.byteLength(content, 'utf8'),
  };
}

/** 处理 files 工具调用；未知 action 与越界都返回错误结果而非抛到宿主。 */
export async function callFilesTool(args: Record<string, unknown>, deps: FilesToolDeps): Promise<ToolResult> {
  try {
    const kind = args.root === 'attachments' ? 'attachments' : 'workspace';
    const action = typeof args.action === 'string' ? args.action : '';

    // 附件根：只读，且只限当前会话自己上传的附件。
    if (kind === 'attachments') {
      if (action === 'list') {
        await requireCap(deps, 'read');
        return ok({ path: '.', entries: sessionAttachments(deps).map((entry) => ({
          name: entry.fileName,
          type: 'file',
          kind: entry.kind,
          size: entry.size ?? 0,
          path: `${entry.id}/${entry.fileName}`,
        })) });
      }
      if (action === 'read') {
        await requireCap(deps, 'read');
        return ok(await readAttachment(deps, args));
      }
      if (action === 'search') {
        await requireCap(deps, 'read');
        const requested = typeof args.maxResults === 'number' ? Math.floor(args.maxResults) : 20;
        const limit = Math.max(1, Math.min(MAX_SEARCH_MATCHES, Number.isFinite(requested) ? requested : 20));
        return ok(searchAttachments(deps, typeof args.query === 'string' ? args.query : '', limit));
      }
      if (action === 'ocr') {
        await requireCap(deps, 'read');
        return ok(await ocrAttachment(deps, args));
      }
      if (action === 'write') return fail('附件目录只读；write 只能用 root=workspace');
      return fail('action must be list / read / search / ocr');
    }

    const root = workspaceRoot(deps);
    if (action === 'list') {
      await requireCap(deps, 'read');
      return ok(listDirectory(root, resolveExisting(root, args.path)));
    }
    if (action === 'read') {
      await requireCap(deps, 'read');
      if (/\.pdf$/i.test(typeof args.path === 'string' ? args.path : '')) {
        throw new Error('工作区里的 PDF 不能直接按文本读；请用 root=attachments 的会话附件，或先转成文本再写入');
      }
      return ok(readText(root, resolveExisting(root, args.path)));
    }
    if (action === 'search') {
      await requireCap(deps, 'read');
      const requested = typeof args.maxResults === 'number' ? Math.floor(args.maxResults) : 20;
      const limit = Math.max(1, Math.min(MAX_SEARCH_MATCHES, Number.isFinite(requested) ? requested : 20));
      return ok(searchWorkspace(root, resolveExisting(root, args.path), typeof args.query === 'string' ? args.query : '', limit));
    }
    if (action === 'write') {
      await requireCap(deps, 'write');
      const content = typeof args.content === 'string' ? args.content : '';
      if (!content) throw new Error('write 需要 content');
      if (content.length > MAX_WRITE_CHARS) throw new Error('写入内容过长（上限约 400k 字符）');
      return ok(writeText(root, resolveTarget(root, args.path), content));
    }
    return fail('action must be list / read / search / write');
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}
