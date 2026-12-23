import { describe, expect, it } from 'vitest';
import {
  chapterOutline,
  chapterOutlineFromNavigation,
  navigationSectionPages
} from '../src/chapters.js';
import type { StructureNode } from '../src/structure.js';

function node(
  title: string,
  page: number,
  level: number,
  endPage: number,
  parent: number | null = null
): StructureNode {
  return { title, page, level, origin: '测试', endPage, parent };
}

const TREE: StructureNode[] = [
  node('第一章 社会资本', 1, 1, 20),
  node('第二章 公民参与', 21, 1, 60),
  node('第三章 结论', 61, 1, 100)
];

describe('chapterOutline', () => {
  it('按最浅一层目录切章；第一章从第 1 页起', () => {
    const chapters = chapterOutline(TREE, 100);
    expect(chapters.map((chapter) => [chapter.page, chapter.endPage])).toEqual([
      [1, 20],
      [21, 60],
      [61, 100]
    ]);
    expect(chapters.map((chapter) => chapter.index)).toEqual([1, 2, 3]);
    expect(chapters[0]?.title).toBe('第一章 社会资本');
  });

  it('目录第一项不在第 1 页时，把封面/前言并入第一章', () => {
    const chapters = chapterOutline(
      [node('导论', 5, 1, 29), node('正文', 30, 1, 80)],
      80
    );
    expect(chapters[0]).toMatchObject({ page: 1, endPage: 29 });
    expect(chapters[1]).toMatchObject({ page: 30, endPage: 80 });
  });

  it('忽略更深层级，只把顶层当章', () => {
    const chapters = chapterOutline(
      [
        node('第一章', 1, 1, 50),
        node('1.1 小节', 10, 2, 20),
        node('第二章', 51, 1, 100)
      ],
      100
    );
    expect(chapters).toHaveLength(2);
    expect(chapters[1]).toMatchObject({ page: 51, endPage: 100 });
  });

  it('目录不足两章或页数不足时返回空（不做章节计划）', () => {
    expect(chapterOutline([], 100)).toEqual([]);
    expect(chapterOutline([node('唯一', 1, 1, 100)], 100)).toEqual([]);
    expect(chapterOutline(TREE, 1)).toEqual([]);
  });
});

describe('启用的本地目录参与章规划（并集/回退）', () => {
  const NAV = [
    { page: 10, label: '甲章', kind: 'section' },
    { page: 50, label: '乙章', kind: 'section' }
  ];

  it('本地目录 → 章区间：第一条之前的页并入第一章', () => {
    const chapters = chapterOutlineFromNavigation(NAV, 100);
    expect(chapters.map((chapter) => [chapter.page, chapter.endPage, chapter.title])).toEqual([
      [1, 49, '甲章'],
      [50, 100, '乙章']
    ]);
  });

  it('局部页按本地目录章节扩展（并集用）', () => {
    expect(navigationSectionPages(NAV, [12], 100)).toEqual(
      Array.from({ length: 49 }, (_, index) => index + 1)
    );
    expect(navigationSectionPages(NAV, [60], 100)).toEqual(
      Array.from({ length: 51 }, (_, index) => index + 50)
    );
    expect(navigationSectionPages([], [12], 100)).toEqual([]);
  });

});
