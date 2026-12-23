import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '@studianda/shared';
import {
  MAX_IMAGE_SIDE,
  NOTE_IMPORT_SAFE_MAX_BYTES,
  NOTE_IMPORT_SAFE_MAX_PIXELS,
  type Store
} from '../store.js';
import { badRequest, notFound } from './http.js';

export interface NoteAssetRouteOptions {
  store: Store;
}

/** note-assets 只存图片；读取路由按扩展名给出类型，未知类型按二进制下载。 */
const NOTE_ASSET_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp'
};

/**
 * 超过「笔记图片上限」后按原图保存的固定安全上限说明（与 store 的常量保持一致）。
 * 用户可见文案，避免把上限写成散落在各处的魔法数字。
 */
const NOTE_IMAGE_SAFE_LIMIT_TEXT =
  `原图 ≤ ${Math.round(NOTE_IMPORT_SAFE_MAX_BYTES / (1024 * 1024))}MB、` +
  `总像素 ≤ ${NOTE_IMPORT_SAFE_MAX_PIXELS}、单边 ≤ ${MAX_IMAGE_SIDE} 像素`;

/** 「笔记图片上限」类错误（大小/像素超设置上限）：可以改用固定安全上限按原图重试。 */
function isNoteImageLimitError(message: string): boolean {
  return /不能超过|尺寸过大/.test(message);
}

/** 笔记/批注图片资源（note-assets）路由：上传、GC、统计、重建索引、读取。从 server.ts 抽出。 */
export function registerNoteAssetRoutes(app: FastifyInstance, options: NoteAssetRouteOptions): void {
  // 笔记/批注里粘贴的本地图片：base64 data URL → 数据目录 note-assets/ 下的资源文件。
  // 笔记/批注的图片入口同语义：只保留原图字节，不生成压缩预览或缩略图文件；
  // PDF 页导航图与会话附件 blob 缩略图属于另外两种语义，不在此路由。
  // 超过「笔记图片上限」（设置控制的 1..20MB / 像素上限）不再拒绝，而是按固定安全上限
  // （50MB / 5000 万像素 / 单边 20000）保留原图；仍超安全上限才返回中文 400。不生成预览文件。
  // bodyLimit 按安全上限 50MB 经 base64（约 66.7MB）后的体积留到 72MB。
  app.post(
    `${API_PREFIX}/note-assets`,
    { bodyLimit: 72 * 1024 * 1024 },
    async (request, reply) => {
      const body = (request.body ?? {}) as { dataUrl?: unknown; filename?: unknown };
      if (typeof body.dataUrl !== 'string' || !body.dataUrl.trim()) {
        return badRequest(reply, '需要 dataUrl 图片数据');
      }
      if (body.filename != null && typeof body.filename !== 'string') {
        return badRequest(reply, 'filename 必须是字符串');
      }
      const input = {
        dataUrl: body.dataUrl,
        filename: typeof body.filename === 'string' ? body.filename : undefined
      };
      try {
        // 普通入口：按笔记图片上限保存原图；界面显示与导出均直接使用原图。
        return await options.store.saveNoteAsset(input);
      } catch (error) {
        const message = error instanceof Error ? error.message : '保存图片失败';
        // 超过笔记图片上限：不拒绝，改用固定安全上限按原图保存（重试一次）。
        if (!isNoteImageLimitError(message)) return badRequest(reply, message);
        try {
          return await options.store.saveNoteAsset(input, {
            maxBytes: NOTE_IMPORT_SAFE_MAX_BYTES,
            maxPixels: NOTE_IMPORT_SAFE_MAX_PIXELS
          });
        } catch (retryError) {
          const retryMessage =
            retryError instanceof Error ? retryError.message : '保存图片失败';
          return badRequest(
            reply,
            isNoteImageLimitError(retryMessage)
              ? `${retryMessage}（图片超过笔记图片上限，按原图保留也超过安全上限：${NOTE_IMAGE_SAFE_LIMIT_TEXT}）`
              : retryMessage
          );
        }
      }
    }
  );

  // 图片资源 GC：默认只清理「无引用且早于 24h」的文件；dryRun 只统计。
  app.post(`${API_PREFIX}/note-assets/gc`, async (request, reply) => {
    const body = request.body as
      | { dryRun?: unknown; includeDeleted?: unknown }
      | null
      | undefined;
    if (body != null && (typeof body !== 'object' || Array.isArray(body))) {
      return badRequest(reply, '请求体必须是对象');
    }
    if (body?.dryRun != null && typeof body.dryRun !== 'boolean') {
      return badRequest(reply, 'dryRun 必须是布尔值');
    }
    if (body?.includeDeleted != null && typeof body.includeDeleted !== 'boolean') {
      return badRequest(reply, 'includeDeleted 必须是布尔值');
    }
    return options.store.gcNoteAssets({
      dryRun: body?.dryRun === true,
      includeDeleted:
        typeof body?.includeDeleted === 'boolean' ? body.includeDeleted : undefined
    });
  });

  // 本地图片资源使用统计（文件数/占用/被引用/孤儿/上次清理时间）。
  app.get(`${API_PREFIX}/note-assets/usage`, async () =>
    options.store.getNoteAssetUsage()
  );

  // 手动重建资源索引：修复外部直接改库造成的 refs 漂移，返回并更新 indexed 统计。
  app.post(`${API_PREFIX}/note-assets/reindex`, async () => options.store.reindexNoteAssets());

  // 后台分块重建资源索引（带进度，单并发）。
  app.post(`${API_PREFIX}/note-assets/reindex/start`, async () =>
    options.store.startNoteAssetReindex()
  );
  app.get(`${API_PREFIX}/note-assets/reindex/status`, async () =>
    options.store.getNoteAssetReindexStatus()
  );

  // 已检测出 AI 生成/合成标识的图片资源（只读列表；旧行在这里按需读元数据补检测）。
  // 必须注册在 :file 之前，避免把 "provenance" 当成文件名。
  app.get(`${API_PREFIX}/note-assets/provenance`, async () => ({
    assets: options.store.listNoteAssetAiSources()
  }));

  /**
   * 读取笔记/批注图片的字节：始终返回原图字节（不再生成或返回压缩预览/缩略图），
   * 附件（pdf 等）同样返回原文件。
   *
   * Electron 仍走 studianda-asset:// 自定义协议；DSH/Web 宿主可以把同一份
   * `studianda-asset://note-assets/<file>` 映射到这里，从而不改写 Markdown 存储格式。
   * 只允许 note-assets 目录下的纯文件名，拒绝分隔符与 ..，避免任意文件读取。
   */
  app.get(`${API_PREFIX}/note-assets/:file`, async (request, reply) => {
    const { file } = request.params as { file?: string };
    if (
      !file ||
      file.includes('\0') ||
      file.includes('..') ||
      file !== path.basename(file) ||
      file.includes('/') ||
      file.includes('\\')
    ) {
      return notFound(reply, '图片不存在');
    }
    const target = path.join(options.store.dataDir, 'note-assets', file);
    const ext = path.extname(file).toLowerCase();
    const contentType = NOTE_ASSET_CONTENT_TYPES[ext] ?? 'application/octet-stream';
    let data: Buffer;
    try {
      data = readFileSync(target);
    } catch {
      return notFound(reply, '图片不存在');
    }
    return reply
      .header('content-type', contentType)
      .header('cache-control', 'private, max-age=86400')
      .send(data);
  });
}
