import { describe, expect, it } from 'vitest';
import { buildFolderTree } from '../src/FolderTree.js';

describe('文件夹树：路径组装与层级', () => {
  it('把扁平路径组装为嵌套层级，并保留每个文件夹的条目数', () => {
    const tree = buildFolderTree([
      { path: '材料', itemCount: 5 },
      { path: '材料/访谈', itemCount: 3 },
      { path: '材料/访谈/录音', itemCount: 1 },
      { path: '投稿', itemCount: 2 }
    ]);
    expect(tree.map((node) => node.path)).toEqual(['材料', '投稿']);
    expect(tree[0]?.children.map((node) => node.path)).toEqual(['材料/访谈']);
    expect(tree[0]?.children[0]?.children[0]?.path).toBe('材料/访谈/录音');
    expect(tree[0]?.children[0]?.itemCount).toBe(3);
  });

  it('只有叶子路径时自动补齐父级节点', () => {
    const tree = buildFolderTree([{ path: 'a/b/c', itemCount: 2 }]);
    expect(tree[0]?.path).toBe('a');
    expect(tree[0]?.children[0]?.path).toBe('a/b');
    expect(tree[0]?.children[0]?.children[0]?.path).toBe('a/b/c');
  });
});
