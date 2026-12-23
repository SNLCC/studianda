import { describe, expect, it } from 'vitest';
import { buildStructureIndex, validateStructureIndex } from '../src/structure-index.js';

/**
 * 统一结构索引：把版面章节与生成的目录合并，并修正目录页码偏移。
 *
 * 真实问题：目录页上的页码是印刷页码（如 141），PDF 物理页是 168；直接拿目录页码裁阅读范围
 * 会错位。这里用目录标题匹配版面章节标题得到偏移，再用偏移把目录条目对齐到物理页。
 */

function section(input: {
  index: number;
  title: string;
  level?: number;
  pageStart: number;
  pageEnd: number;
  origin?: 'outline' | 'heading';
  kind?: 'front' | 'body' | 'abstract' | 'references' | 'appendix';
}) {
  return {
    index: input.index,
    id: `s${input.index}`,
    title: input.title,
    level: input.level ?? 1,
    kind: input.kind ?? ('body' as const),
    origin: input.origin ?? ('heading' as const),
    pageStart: input.pageStart,
    pageEnd: input.pageEnd,
    blockStart: 0,
    blockEnd: 0,
    parent: null,
    parentId: null,
    titleBlockId: '',
    lineStart: 0,
    lineEnd: 0,
    charStart: 0,
    charEnd: 0
  };
}

describe('buildStructureIndex', () => {
  it('用目录标题对齐版面章节，算出页码偏移，并对齐未匹配的目录条目', () => {
    const index = buildStructureIndex({
      documentId: 'doc',
      totalPages: 400,
      blocks: {
        sections: [
          section({ index: 0, title: '三、示例章节甲', pageStart: 168, pageEnd: 180 }),
          section({ index: 1, title: '四、示例章节乙', pageStart: 181, pageEnd: 196, origin: 'outline' })
        ]
      },
      navigation: [
        { page: 141, label: '三、示例章节甲' },
        { page: 154, label: '四、示例章节乙' },
        { page: 200, label: '五、附录' }
      ]
    });
    // 两条匹配样本的偏移都是 27（168-141、181-154）。
    expect(index.offset).toBe(27);
    const three = index.entries.find((entry) => entry.title.startsWith('三、'));
    expect(three).toMatchObject({ pageStart: 168, pageEnd: 180, source: 'heading' });
    expect(three?.confidence).toBeGreaterThan(0.9);
    // 未匹配的目录条目按偏移 +27 落到第 227 页，来源是目录、置信度较低。
    const appendix = index.entries.find((entry) => entry.title === '五、附录');
    expect(appendix).toMatchObject({ pageStart: 227, source: 'toc' });
    expect(appendix?.confidence).toBeLessThan(0.6);
  });

  it('没有目录时只返回版面章节，offset 为 null', () => {
    const index = buildStructureIndex({
      documentId: 'doc',
      totalPages: 20,
      blocks: { sections: [section({ index: 0, title: '第一章 导论', pageStart: 1, pageEnd: 20, origin: 'outline' })] },
      navigation: []
    });
    expect(index.offset).toBeNull();
    expect(index.entries).toHaveLength(1);
    expect(index.entries[0]).toMatchObject({ source: 'outline', pageStart: 1, pageEnd: 20 });
  });

  it('版面章节识别不出来时，用 offsetHint 把目录条目对齐到物理页', () => {
    const index = buildStructureIndex({
      documentId: 'doc',
      totalPages: 400,
      blocks: { sections: [] },
      navigation: [{ page: 141, label: '三、示例章节甲' }],
      offsetHint: 27
    });
    expect(index.offset).toBe(27);
    expect(index.entries[0]).toMatchObject({ pageStart: 168, source: 'toc' });
    expect(index.entries[0]?.confidence).toBeGreaterThanOrEqual(0.5);
  });

  it('目录条目已在版面章节里重复时不重复添加', () => {
    const index = buildStructureIndex({
      documentId: 'doc',
      totalPages: 30,
      blocks: { sections: [section({ index: 0, title: '三、示例章节甲', pageStart: 10, pageEnd: 12 })] },
      navigation: [{ page: 8, label: '三、示例章节甲-续' }]
    });
    expect(index.entries.filter((entry) => entry.source === 'toc')).toHaveLength(0);
  });
});
describe('validateStructureIndex', () => {
  it('标题在起始页找到才 verified；找不到标 needs_review 并给异常', () => {
    const index = buildStructureIndex({
      documentId: 'doc',
      totalPages: 100,
      blocks: {
        sections: [
          section({ index: 0, title: '三、示例章节甲', pageStart: 10, pageEnd: 12 }),
          section({ index: 1, title: '四、示例章节乙', pageStart: 20, pageEnd: 22 })
        ]
      },
      navigation: []
    });
    const pages: Record<number, string> = {
      10: '三、示例章节甲\n正文',
      12: '正文',
      20: '这一页没有标题',
      22: '正文'
    };
    const validated = validateStructureIndex(index, (page) => pages[page] ?? '', 100);
    expect(validated.entries[0]).toMatchObject({ status: 'verified' });
    expect(validated.entries[1]).toMatchObject({ status: 'needs_review' });
    expect(validated.stats.verified).toBe(1);
    expect(validated.stats.needsReview).toBe(1);
    expect(validated.anomalies?.some((item) => item.code === 'missing_title')).toBe(true);
  });

  it('跨度远超其它节时给出 span_outlier 异常', () => {
    const entries = [
      section({ index: 0, title: '第一节', pageStart: 1, pageEnd: 2 }),
      section({ index: 1, title: '第二节', pageStart: 3, pageEnd: 4 }),
      section({ index: 2, title: '第三节', pageStart: 5, pageEnd: 6 }),
      section({ index: 3, title: '超长节', pageStart: 7, pageEnd: 99 })
    ];
    const index = buildStructureIndex({
      documentId: 'doc',
      totalPages: 100,
      blocks: { sections: entries },
      navigation: []
    });
    const pages: Record<number, string> = {
      1: '第一节', 2: '', 3: '第二节', 4: '', 5: '第三节', 6: '', 7: '超长节'
    };
    const validated = validateStructureIndex(index, (page) => pages[page] ?? '', 100);
    expect(validated.anomalies?.some((item) => item.code === 'span_outlier')).toBe(true);
  });
});