import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  type ChatAttachmentEntry,
  type ChatAttachmentIngestResult,
  type ChatAttachmentKind,
  type NoteAssetAiSource
} from '@studianda/shared';
import type { Store } from '../store.js';
import { readImageProvenance } from '../image-provenance.js';
import { badRequest } from './http.js';
import { importCitationStyleFile } from './citation-style-store.js';
import { importTypesetTemplate } from './typeset-template-store.js';
import { extractTypesetProfile } from './typeset-profile.js';
import { saveTypesetProfile } from './typeset-profile-store.js';

/**
 * 内置 agent 的对话附件入口：
 * 用户上传的文件**只落盘**，不做内容预处理；是否读、怎么读由模型用 `files` 工具决定。
 *
 * - .docx/.dotx/.dotm/.doc/.dot → 额外导入排版模板库 + 排版规格（模型仍可用 word_addin/typeset 操作）；
 * - .csl → 额外导入引用样式库；
 * - .txt/.md/.bib/.pdf → 只落盘；.pdf 由 `/agent/pdf` 在模型调用时按页解析；
 * - .png/.jpg/.jpeg/.webp → 只落盘并按原字节显示，作为图片随消息发送；入库后只读检测
 *   容器元数据里的 AI 生成/合成标识并登记来源快照，不改写原图字节。
 *
 * 附件按会话归属（`sessionId` 在上传时或发送前绑定），会话删除时一并清理。
 */

const STORE_DIR = 'chat-attachments';
const INDEX_FILE = 'index.json';
const MAX_BYTES = 80 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_INDEX = 400;
const MAX_TEXT_PREVIEW = 1200;
const TEMPLATE_EXTENSIONS = new Set(['.docx', '.dotx', '.dotm', '.doc', '.dot']);
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.bib']);
const PDF_EXTENSIONS = new Set(['.pdf']);
const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

export function chatAttachmentsRoot(dataDir: string): string {
  return join(dataDir, STORE_DIR);
}

export function readChatAttachmentIndex(dataDir: string): ChatAttachmentEntry[] {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(chatAttachmentsRoot(dataDir), INDEX_FILE), 'utf8'));
    return Array.isArray(raw) ? (raw as ChatAttachmentEntry[]).filter((entry) => entry && typeof entry.id === 'string') : [];
  } catch {
    return [];
  }
}

function writeIndex(dataDir: string, entries: ChatAttachmentEntry[]): void {
  mkdirSync(chatAttachmentsRoot(dataDir), { recursive: true });
  writeFileSync(
    join(chatAttachmentsRoot(dataDir), INDEX_FILE),
    `${JSON.stringify(entries.slice(-MAX_INDEX), null, 2)}\n`,
    'utf8'
  );
}

/** 附件目录里的唯一文件（文件名经过清洗，不含路径分隔符）。 */
export function readChatAttachmentFile(dataDir: string, attachmentId: string): { fileName: string; filePath: string; bytes: Buffer } | null {
  if (!/^[0-9a-f-]{16,64}$/i.test(attachmentId)) return null;
  const dir = join(chatAttachmentsRoot(dataDir), attachmentId);
  if (!existsSync(dir)) return null;
  const fileName = readdirSync(dir).find((name) => !name.startsWith('~$'));
  if (!fileName) return null;
  const filePath = join(dir, fileName);
  return { fileName, filePath, bytes: readFileSync(filePath) };
}

function decodeAttachment(base64: unknown): Buffer {
  if (typeof base64 !== 'string' || !base64.trim()) throw new Error('附件内容不能为空');
  const raw = base64.replace(/^data:[^;]+;base64,/, '').trim();
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length === 0) throw new Error('附件内容为空或不是合法 base64');
  if (bytes.length > MAX_BYTES) throw new Error('附件超过 80MB，请精简后再上传');
  return bytes;
}

function sanitizeName(fileName: unknown, ext: string): string {
  const raw = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : `attachment${ext}`;
  const base = basename(raw).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120) || `attachment${ext}`;
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

function kindOf(ext: string): ChatAttachmentKind | undefined {
  if (TEMPLATE_EXTENSIONS.has(ext)) return 'template';
  if (ext === '.csl') return 'citation-style';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  if (PDF_EXTENSIONS.has(ext)) return 'pdf';
  if (ext in IMAGE_MIME) return 'image';
  return undefined;
}

function readTextPreview(bytes: Buffer): string {
  return bytes.toString('utf8').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_PREVIEW);
}

/** 图片附件只读来源检测：不改写原图；普通图片返回 null（已检测且未发现标识）。 */
function detectAttachmentAiSource(dataDir: string, attachmentId: string): NoteAssetAiSource | null {
  const file = readChatAttachmentFile(dataDir, attachmentId);
  if (!file) return null;
  const provenance = readImageProvenance(file.bytes);
  return provenance.aiGenerated
    ? { sources: provenance.sources, producer: provenance.producer }
    : null;
}

function aiSourceNotice(aiSource: NoteAssetAiSource): string {
  return `元数据含 AI 生成/合成标识（${aiSource.sources.join('、')}${
    aiSource.producer ? ` · ${aiSource.producer}` : ''
  }）`;
}

  /** 处理一个附件：只落盘 + 类型登记（模板/样式额外入库）；图片只读检测来源，不改字节。 */
export async function ingestChatAttachment(
  store: Pick<Store, 'dataDir'>,
  fileName: unknown,
  base64: unknown,
  sessionId?: unknown
): Promise<ChatAttachmentIngestResult> {
  const dataDir = store.dataDir;
  const bytes = decodeAttachment(base64);
  const originalName = typeof fileName === 'string' ? fileName.trim() : '';
  const ext = extname(originalName).toLowerCase();
  const kind = kindOf(ext);
  if (!kind) {
    throw new Error(
      `不支持的附件类型：${ext || '(无扩展名)'}；支持 .docx/.dotx/.dotm/.doc/.dot（排版模板/范文）、.csl（引用样式）、.bib（BibTeX 文献库）、.pdf（论文/说明文档）、.txt/.md（说明文字）、.png/.jpg/.jpeg/.webp（图片）`
    );
  }
  if (kind === 'image' && bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('图片附件超过 10MB，请压缩后再上传');
  }
  const sid = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim().slice(0, 120) : undefined;
  const id = randomUUID();
  const safeName = sanitizeName(originalName, ext);
  const dir = join(chatAttachmentsRoot(dataDir), id);
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, safeName);
  writeFileSync(filePath, bytes);

  const warnings: string[] = [];
  const result: ChatAttachmentIngestResult = {
    attachmentId: id,
    fileName: safeName,
    kind,
    path: filePath,
    size: bytes.length,
    summary: '',
    warnings
  };
  let indexedAiSource: NoteAssetAiSource | null | undefined;

  if (kind === 'template') {
    try {
      const manifest = importTypesetTemplate(dataDir, { path: filePath, name: safeName.replace(/\.[^.]+$/, '') });
      result.templateId = manifest.id;
      warnings.push(...manifest.warnings);
    } catch (error) {
      warnings.push(`导入排版模板库失败：${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      const profile = extractTypesetProfile([{ path: filePath, kind: 'template' }]);
      const saved = saveTypesetProfile(dataDir, {
        name: safeName.replace(/\.[^.]+$/, '') || '附件规格',
        profile
      });
      result.profileId = saved.id;
      warnings.push(...profile.warnings);
    } catch (error) {
      warnings.push(`抽取排版规格失败：${error instanceof Error ? error.message : String(error)}`);
    }
    const parts = [`已导入排版模板库${result.templateId ? `（templateId=${result.templateId}）` : ''}`];
    if (result.profileId) parts.push(`并保存为排版规格（profileId=${result.profileId}）`);
    result.summary = `${safeName}：${parts.join('，')}。`;
  } else if (kind === 'citation-style') {
    try {
      const style = importCitationStyleFile(dataDir, filePath);
      result.styleId = style.id;
      result.summary = `${safeName}：已导入引用样式库（styleId=${style.id}，只读，可复制为自定义）。`;
    } catch (error) {
      warnings.push(`导入引用样式失败：${error instanceof Error ? error.message : String(error)}`);
      result.summary = `${safeName}：引用样式导入失败。`;
    }
  } else if (kind === 'pdf') {
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('PDF 文件头不正确，无法按 PDF 处理');
    result.summary = `${safeName}：PDF 已保存。需要内容时用 files{root:'attachments', action:'read', path:'${id}/${safeName}'} 按页读取文本（可选 page/pageEnd）。`;
  } else if (kind === 'image') {
    result.mimeType = IMAGE_MIME[ext] ?? 'image/png';
    // 与 note-assets 同语义：只读解析容器元数据，原图字节原样保留；不检测像素/水印/OCR。
    const aiSource = detectAttachmentAiSource(dataDir, id);
    indexedAiSource = aiSource;
    if (aiSource) {
      result.aiSource = aiSource;
      result.summary =
        `${safeName}：图片附件，随本条消息作为图片发送给对话模型。` +
        `只读检测：${aiSourceNotice(aiSource)}；该标识仅供来源提示，不改写原图字节，` +
        `界面将标注「含 AI 图片」（未做像素、水印或 OCR 检测）。`;
      warnings.push(
        `图片元数据含 AI 生成/合成标识（${aiSource.sources.join('、')}${
          aiSource.producer ? ` · ${aiSource.producer}` : ''
        }）；应用只读检测，不改写原图；界面会标注「含 AI 图片」。`
      );
    } else {
      result.summary =
        `${safeName}：图片附件，随本条消息作为图片发送给对话模型。` +
        `已只读检查容器元数据，未发现 AI 标识（未做像素、水印或 OCR 检测）。`;
    }
  } else {
    result.textPath = safeName;
    result.summary = `${safeName}：已保存为文本附件，可读全文。内容预览：${readTextPreview(bytes) || '（空）'}`;
  }

  const uniqueWarnings = [...new Set(warnings.filter((warning) => warning.trim()))].slice(0, 20);
  result.warnings = uniqueWarnings;
  writeIndex(dataDir, [
    ...readChatAttachmentIndex(dataDir),
    {
      id,
      fileName: safeName,
      kind,
      size: bytes.length,
      storedAt: new Date().toISOString(),
      sessionId: sid,
      summary: result.summary,
      ...(kind === 'image' ? { aiSource: indexedAiSource ?? null } : {})
    }
  ]);
  return result;
}

/** 把一批附件归属到某个会话（上传时还不知道会话 id 的情况）。 */
export function bindChatAttachments(dataDir: string, attachmentIds: string[], sessionId: string): number {
  const wanted = new Set(attachmentIds.filter((id) => typeof id === 'string' && id.trim()));
  const sid = sessionId.trim().slice(0, 120);
  if (wanted.size === 0 || !sid) return 0;
  const entries = readChatAttachmentIndex(dataDir);
  let bound = 0;
  for (const entry of entries) {
    if (!wanted.has(entry.id)) continue;
    entry.sessionId = sid;
    bound += 1;
  }
  if (bound > 0) writeIndex(dataDir, entries);
  return bound;
}

/** 删除一个会话的所有附件；返回删除的条目数。 */
export function deleteSessionChatAttachments(dataDir: string, sessionId: string): number {
  const sid = sessionId.trim().slice(0, 120);
  if (!sid) return 0;
  const entries = readChatAttachmentIndex(dataDir);
  const keep = entries.filter((entry) => entry.sessionId !== sid);
  const removed = entries.filter((entry) => entry.sessionId === sid);
  for (const entry of removed) {
    try { rmSync(join(chatAttachmentsRoot(dataDir), entry.id), { recursive: true, force: true }); } catch { /* ignore */ }
  }
  if (removed.length > 0) writeIndex(dataDir, keep);
  return removed.length;
}

/** 删除单个附件；返回是否删除。 */
export function deleteChatAttachment(dataDir: string, attachmentId: string): boolean {
  if (!/^[0-9a-f-]{16,64}$/i.test(attachmentId)) return false;
  const entries = readChatAttachmentIndex(dataDir);
  const keep = entries.filter((entry) => entry.id !== attachmentId);
  if (keep.length === entries.length) return false;
  try { rmSync(join(chatAttachmentsRoot(dataDir), attachmentId), { recursive: true, force: true }); } catch { /* ignore */ }
  writeIndex(dataDir, keep);
  return true;
}

export interface ChatAttachmentCleanupResult {
  dryRun: boolean;
  /** 未绑定会话、且早于阈值天数的附件条数。 */
  unbound: number;
  /** 索引之外、且早于阈值天数的孤儿目录条数。 */
  orphans: number;
  bytes: number;
  samples: string[];
}

/**
 * 清理改造前遗留的附件：未绑定会话的旧条目、索引外的孤儿目录。
 * 默认只统计（dryRun），确认后才真正删除；时间门槛避免误删刚上传但还没发送的附件。
 */
export function cleanupLegacyChatAttachments(
  dataDir: string,
  options: { dryRun?: boolean; unboundOlderThanDays?: number } = {}
): ChatAttachmentCleanupResult {
  const dryRun = options.dryRun !== false;
  const days = Math.max(1, Math.floor(options.unboundOlderThanDays ?? 30));
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const root = chatAttachmentsRoot(dataDir);
  const entries = readChatAttachmentIndex(dataDir);
  const known = new Set(entries.map((entry) => entry.id));
  const keep: ChatAttachmentEntry[] = [];
  const samples: string[] = [];
  let unbound = 0;
  let orphans = 0;
  let bytes = 0;

  for (const entry of entries) {
    const stored = Date.parse(entry.storedAt);
    const legacyUnbound = !entry.sessionId && Number.isFinite(stored) && stored < cutoff;
    if (!legacyUnbound) {
      keep.push(entry);
      continue;
    }
    unbound += 1;
    bytes += entry.size ?? 0;
    if (samples.length < 5) samples.push(entry.fileName);
    if (!dryRun) rmSync(join(root, entry.id), { recursive: true, force: true });
  }

  let entriesOnDisk: string[] = [];
  try {
    entriesOnDisk = readdirSync(root, { withFileTypes: true })
      .filter((item) => item.isDirectory())
      .map((item) => item.name);
  } catch {
    entriesOnDisk = [];
  }
  for (const dir of entriesOnDisk) {
    if (known.has(dir)) continue;
    let mtime = 0;
    try { mtime = statSync(join(root, dir)).mtimeMs; } catch { mtime = 0; }
    if (mtime > cutoff) continue;
    orphans += 1;
    if (samples.length < 5) samples.push(dir);
    if (!dryRun) rmSync(join(root, dir), { recursive: true, force: true });
  }

  if (!dryRun) writeIndex(dataDir, keep);
  return { dryRun, unbound, orphans, bytes, samples };
}

export function registerChatAttachmentRoutes(app: FastifyInstance, context: { store: Store }): void {
  const dataDir = context.store.dataDir;

  app.post(
    `${API_PREFIX}/chat/attachments`,
    // 附件按 base64 传输：80MB 原文件约 107MB 请求体，单独放宽这一条路由的 bodyLimit。
    { bodyLimit: 110 * 1024 * 1024 },
    async (request, reply) => {
      const body = (request.body ?? {}) as { fileName?: unknown; base64?: unknown; sessionId?: unknown };
      try {
        return await ingestChatAttachment(context.store, body.fileName, body.base64, body.sessionId);
      } catch (error) {
        return badRequest(reply, error instanceof Error ? error.message : '附件处理失败');
      }
    }
  );

  app.post(`${API_PREFIX}/chat/attachments/bind`, async (request, reply) => {
    const body = (request.body ?? {}) as { attachmentIds?: unknown; sessionId?: unknown };
    const ids = Array.isArray(body.attachmentIds) ? body.attachmentIds.filter((id): id is string => typeof id === 'string') : [];
    if (typeof body.sessionId !== 'string' || !body.sessionId.trim()) return badRequest(reply, 'sessionId 必须是字符串');
    return { bound: bindChatAttachments(dataDir, ids, body.sessionId) };
  });

  app.get(`${API_PREFIX}/chat/attachments`, async (request) => {
    const query = request.query as { session?: unknown };
    const session = typeof query.session === 'string' && query.session.trim() ? query.session.trim() : '';
    const entries = readChatAttachmentIndex(dataDir);
    let changed = false;
    // 旧索引没有 aiSource 的图片：在读列表时补做一次只读检测并写回快照；不触碰原图。
    for (const entry of entries) {
      if (entry.kind !== 'image' || entry.aiSource !== undefined) continue;
      entry.aiSource = detectAttachmentAiSource(dataDir, entry.id);
      changed = true;
    }
    if (changed) writeIndex(dataDir, entries);
    return {
      attachments: session ? entries.filter((entry) => entry.sessionId === session) : entries
    };
  });

  app.get(`${API_PREFIX}/chat/attachments/:id/file`, async (request, reply) => {
    const params = request.params as { id?: unknown };
    if (typeof params.id !== 'string') return badRequest(reply, 'id 必须是字符串');
    const file = readChatAttachmentFile(dataDir, params.id);
    if (!file) return reply.code(404).send({ error: 'not_found', message: '附件不存在' });
    const ext = extname(file.fileName).toLowerCase();
    const type = IMAGE_MIME[ext] ?? (ext === '.pdf' ? 'application/pdf' : 'text/plain; charset=utf-8');
    return reply
      .header('content-type', type)
      .header('cache-control', 'private, max-age=300')
      .send(file.bytes);
  });

  app.delete(`${API_PREFIX}/chat/attachments`, async (request, reply) => {
    const query = request.query as { session?: unknown };
    if (typeof query.session !== 'string' || !query.session.trim()) return badRequest(reply, 'session 必须是字符串');
    return { deleted: deleteSessionChatAttachments(dataDir, query.session) };
  });

  app.delete(`${API_PREFIX}/chat/attachments/:id`, async (request, reply) => {
    const params = request.params as { id?: unknown };
    if (typeof params.id !== 'string') return badRequest(reply, 'id 必须是字符串');
    const deleted = deleteChatAttachment(dataDir, params.id);
    if (!deleted) return reply.code(404).send({ error: 'not_found', message: '附件不存在' });
    return { deleted: 1 };
  });

  app.post(`${API_PREFIX}/chat/attachments/cleanup`, async (request) => {
    const body = (request.body ?? {}) as { dryRun?: unknown; unboundOlderThanDays?: unknown };
    return cleanupLegacyChatAttachments(dataDir, {
      dryRun: body.dryRun !== false,
      unboundOlderThanDays: typeof body.unboundOlderThanDays === 'number' ? body.unboundOlderThanDays : undefined
    });
  });
}
