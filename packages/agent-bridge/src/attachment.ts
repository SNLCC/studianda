import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * 宿主附件落地：把 base64 附件写到临时目录，导入/解析后立刻删除。
 *
 * 内置 agent 的「附件」由宿主持有字节，Core 只认本机路径，所以 MCP 工具层负责这一次中转；
 * 有本机路径的宿主（例如能直接读文件的 DSH）可以完全不用 base64，走 path 即可。
 */

export const MAX_ATTACHMENT_BYTES = 80 * 1024 * 1024;

export interface TempAttachment {
  file: string;
  cleanup: () => void;
}

/** 把 base64 附件写到临时目录；返回文件路径与清理函数（用完必须清理）。 */
export function writeAttachment(
  fileName: unknown,
  base64: unknown,
  fallbackExt: string
): TempAttachment {
  if (typeof base64 !== 'string' || !base64.trim()) throw new Error('base64 不能为空');
  if (typeof fileName !== 'string' || !fileName.trim()) throw new Error('fileName 不能为空');
  const raw = base64.replace(/^data:[^;]+;base64,/, '').trim();
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length === 0) throw new Error('附件内容为空或不是合法 base64');
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('附件超过 80MB，请精简后再导入');
  const safeName = fileName.replace(/[\\/:*?"<>|]+/g, '_').trim().slice(-80) || `attachment${fallbackExt}`;
  const withExt = safeName.toLowerCase().endsWith(fallbackExt) ? safeName : `${safeName}${fallbackExt}`;
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-word-addin-'));
  const file = path.join(dir, withExt);
  writeFileSync(file, bytes);
  return {
    file,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // 临时文件清理失败不影响导入结果。
      }
    }
  };
}
