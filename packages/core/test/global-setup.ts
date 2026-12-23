import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * 测试用 PDF 不入库：每次测试开始前用已提交的生成脚本在临时测试目录内重建。
 * 两个脚本只写合成占位文本；使用 PDF 标准字体名（Helvetica 等）但不嵌入字体文件，也不联网下载字体。
 */
export default function setup(): void {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  for (const name of ['generate-sample-pdf.mjs', 'generate-two-column-paper.mjs']) {
    execFileSync(process.execPath, [path.join(dir, 'fixtures', name)], { stdio: 'ignore' });
  }
}
