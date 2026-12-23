import { describe, expect, it } from 'vitest';
import { runningHeadByPage } from '../src/structure.js';
import { buildStructureIndex, validateStructureIndex } from '../src/structure-index.js';
import type { PdfLayout, LayoutLine } from '../src/pdf-layout.js';

function line(text: string, y: number): LayoutLine {
  return { text, bbox: [0.1, y, 0.9, y + 0.03], size: 10, gap: 0 };
}

function layout(pages: Array<Array<LayoutLine>>): PdfLayout {
  return {
    author: '',
    outline: [],
    pages: pages.map((lines, index) => ({
      page: index + 1,
      width: 400,
      height: 600,
      lines
    }))
  };
}

describe('running head 页归属', () => {
  it('页边重复的章节名进入页映射；页码行被排除', () => {
    const heads = runningHeadByPage(
      layout([
        [line('第三章 方法', 0.02), line('12', 0.96), line('正文', 0.2)],
        [line('第三章 方法', 0.02), line('13', 0.96), line('正文', 0.2)],
        [line('第四章 结果', 0.02), line('14', 0.96), line('正文', 0.2)],
        [line('第四章 结果', 0.02), line('15', 0.96), line('正文', 0.2)]
      ]),
      []
    );
    expect(heads.get(1)).toBe('第三章 方法');
    expect(heads.get(2)).toBe('第三章 方法');
    expect(heads.get(3)).toBe('第四章 结果');
    expect(heads.get(4)).toBe('第四章 结果');
  });

  it('页眉覆盖率高时，即使起始页标题没找到也视为 verified', () => {
    const index = buildStructureIndex({
      documentId: 'doc',
      totalPages: 10,
      blocks: {
        sections: [
          {
            index: 0,
            id: 's0',
            title: '第三章 方法',
            level: 1,
            kind: 'body',
            origin: 'heading',
            pageStart: 1,
            pageEnd: 2,
            blockStart: 0,
            blockEnd: 0,
            parent: null,
            parentId: null,
            titleBlockId: '',
            lineStart: 0,
            lineEnd: 0,
            charStart: 0,
            charEnd: 0
          }
        ]
      },
      navigation: [],
      runningHeads: new Map([
        [1, '第三章 方法'],
        [2, '第三章 方法']
      ])
    });
    expect(index.entries[0]?.runningHeadCoverage).toBe(1);
    const validated = validateStructureIndex(index, () => '', 10);
    expect(validated.entries[0]?.status).toBe('verified');
  });
});
