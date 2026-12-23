import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { DocumentSection } from '@studianda/shared';
import { detectTocPages, tocPageSearchLimit } from '../src/toc-pages.js';
import { Store } from '../src/store.js';

/**
 * 目录页识别与"目录页不产生正文章节"的回归。
 *
 * 背景：目录页上的行也会被识别成标题块。若拿它们当章节边界，一本 306 页的书会在目录页上
 * 凭空长出十几节，`decompose` 于是把目录条目当正文单元去读——既浪费又让真节的层级错位。
 *
 * 目录页的正例用纯 PdfLayout 夹具（不依赖任何含第三方字体的 PDF）；
 * 无目录页的反例继续用测试运行时生成的 sample-paper.pdf。
 */

const PAPER = path.resolve(import.meta.dirname, 'fixtures/sample-paper.pdf');

/** 第 2 页是印刷目录、第 3 页是正文的纯版面夹具。 */
function layoutWithToc() {
  const line = (text: string, y: number) => ({
    text,
    bbox: [0.1, y, 0.9, y + 0.025] as [number, number, number, number]
  });
  return {
    author: '',
    outline: [],
    pages: [
      { page: 1, width: 595, height: 842, lines: [line('样张标题：合成占位内容', 0.1)] },
      {
        page: 2,
        width: 595,
        height: 842,
        lines: [
          line('目　录', 0.1),
          line('第一节　示例章节：背景 3', 0.2),
          line('第二节　示例章节：问题 3', 0.24),
          line('第三节　示例章节：方法 4', 0.28)
        ]
      },
      { page: 3, width: 595, height: 842, lines: [line('第一节　示例章节：背景', 0.1)] }
    ]
  };
}

const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-toc-suppress-'));
const store = new Store(dataDir);

afterAll(() => {
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function bodySections(sections: readonly DocumentSection[]): DocumentSection[] {
  return sections.filter((section) => section.kind === 'body');
}

describe('detectTocPages', () => {
  it('把前部带"标题+页码"的页认成目录页，正文页不误判', () => {
    expect(detectTocPages(layoutWithToc() as never, [], 3)).toEqual([2]);
  });

  it('没有目录页的论文不产生任何标记', async () => {
    const doc = await store.importDocument(PAPER, 'paper', true);
    const layout = await (
      store as unknown as { readLayout: (id: string) => Promise<{ pages: unknown[] }> }
    ).readLayout(doc.id);
    const masks = (
      store as unknown as { listPageMasks: (id: string) => never[] }
    ).listPageMasks(doc.id);
    expect(detectTocPages(layout as never, masks, layout.pages.length)).toEqual([]);
  });

  it('只在文献前部搜索，避免正文表格页被误判', () => {
    expect(tocPageSearchLimit(6)).toBe(3);
    expect(tocPageSearchLimit(300)).toBe(45);
    expect(tocPageSearchLimit(2)).toBe(3);
  });
});

describe('目录页不产生正文章节', () => {
  it('论文样本的节数不受影响', async () => {
    const doc = await store.importDocument(PAPER, 'paper-suppress', true);
    const blocks = await store.getDocumentBlocks(doc.id);
    expect(bodySections(blocks.sections)).toHaveLength(4);
  });
});
