import { describe, expect, it } from 'vitest';
import type { ManuscriptFile } from '@studianda/shared';
import {
  DEFAULT_CITATION_TEXT,
  collectSearchableSegments,
  findInManuscript,
  replaceInManuscript
} from '../src/writing-find.js';

const clusterId = 'cluster-1';

function manuscript(overrides: Partial<ManuscriptFile> = {}): ManuscriptFile {
  return {
    schemaVersion: 1,
    id: 'writing-find',
    revision: 1,
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
    meta: {
      title: '查找替换测试稿',
      language: 'zh-CN',
      authors: [],
      affiliations: [],
      abstracts: [],
      keywords: []
    },
    settings: {
      citation: { styleId: 'gbt7714-2025-numeric', locale: 'auto', useJournalAbbreviations: false },
      typeset: { templateId: null }
    },
    body: [
      { id: 'h-1', type: 'heading', level: 1, content: [{ type: 'text', text: '第一章 引言' }] },
      {
        id: 'p-1',
        type: 'paragraph',
        content: [
          { type: 'text', text: '这是正文。' },
          { type: 'citationCluster', id: clusterId, items: [{ documentId: 'doc-1' }] },
          { type: 'text', text: '正文结束。' }
        ]
      },
      {
        id: 'quote-1',
        type: 'quote',
        blocks: [
          { id: 'qp-1', type: 'paragraph', content: [{ type: 'text', text: '引用段落' }] },
          {
            id: 'quote-list-1',
            type: 'list',
            ordered: false,
            items: [{ id: 'qli-1', content: [{ type: 'text', text: '引用列表项' }] }]
          }
        ]
      },
      {
        id: 'list-1',
        type: 'list',
        ordered: true,
        items: [
          {
            id: 'li-1',
            content: [{ type: 'text', text: '列表第一项' }],
            children: [
              {
                id: 'child-list-1',
                type: 'list',
                ordered: false,
                items: [{ id: 'li-1-1', content: [{ type: 'text', text: '嵌套子项文字' }] }]
              }
            ]
          },
          { id: 'li-2', content: [{ type: 'text', text: '列表第二项' }] }
        ]
      },
      {
        id: 'table-1',
        type: 'table',
        headerRows: 1,
        caption: { id: 'table-cap', content: [{ type: 'text', text: '表一 数据概览' }] },
        rows: [
          {
            id: 'row-1',
            cells: [
              { id: 'c11', content: [{ type: 'text', text: '单元格甲' }] },
              { id: 'c12', content: [{ type: 'text', text: '单元格乙' }] }
            ]
          }
        ]
      },
      {
        id: 'figure-1',
        type: 'figure',
        assetId: 'asset-1',
        caption: { id: 'fig-cap', content: [{ type: 'text', text: '图一 结构示意' }] }
      },
      {
        id: 'equation-1',
        type: 'equation',
        latex: 'E=mc^2',
        caption: { id: 'eq-cap', content: [{ type: 'text', text: '公式一 质能方程' }] }
      },
      { id: 'bib-1', type: 'bibliography' }
    ],
    notes: {
      'note-1': {
        id: 'note-1',
        kind: 'note',
        blocks: [{ id: 'note-p', type: 'paragraph', content: [{ type: 'text', text: '注释内容在此。' }] }]
      }
    },
    assets: [],
    aiStatement: null,
    ...overrides
  };
}

function paragraphManuscript(content: ManuscriptFile['body'][number][]): ManuscriptFile {
  return manuscript({ body: content });
}

describe('collectSearchableSegments（按块取出可搜索文本）', () => {
  it('覆盖标题、段落、引文、引用块、嵌套列表、表格、图题、公式 latex 与注释', () => {
    const segments = collectSearchableSegments(manuscript());
    const texts = segments.map((segment) => segment.text);

    expect(texts).toContain('第一章 引言');
    expect(segments.find((segment) => segment.blockId === 'p-1' && segment.kind === 'paragraph')?.text).toBe(
      `这是正文。${DEFAULT_CITATION_TEXT}正文结束。`
    );
    expect(texts).toContain('引用段落');
    expect(texts).toContain('引用列表项');
    expect(texts).toContain('列表第一项');
    expect(texts).toContain('嵌套子项文字');
    expect(texts).toContain('表一 数据概览');
    expect(texts).toContain('单元格甲');
    expect(texts).toContain('图一 结构示意');
    expect(texts).toContain('E=mc^2');
    expect(texts).toContain('公式一 质能方程');
    expect(texts).toContain('注释内容在此。');

    const tableCell = segments.find((segment) => segment.kind === 'tableCell' && segment.path.cellId === 'c12');
    expect(tableCell?.path).toMatchObject({ row: 0, col: 1, cellId: 'c12', domKey: 'c12' });
    expect(tableCell?.text).toBe('单元格乙');

    const noteParagraph = segments.find((segment) => segment.path.noteId === 'note-1');
    expect(noteParagraph?.text).toBe('注释内容在此。');
    expect(noteParagraph?.path.domKey).toBeUndefined();
  });

  it('嵌套列表给出行内路径 itemIds / listIds 与稿纸 DOM 路径', () => {
    const segments = collectSearchableSegments(manuscript());
    const nested = segments.find((segment) => segment.path.itemId === 'li-1-1');
    expect(nested?.path.itemIds).toEqual(['li-1', 'li-1-1']);
    expect(nested?.path.listIds).toEqual(['list-1', 'child-list-1']);
    expect(nested?.path.domKey).toBe('list:list-1:li-1:child-list-1:li-1-1');

    const quoteItem = segments.find((segment) => segment.path.itemId === 'qli-1');
    expect(quoteItem?.blockId).toBe('quote-1');
    expect(quoteItem?.path.domKey).toBe('quote:quote-1:quote-list-1:qli-1');
  });
});

describe('findInManuscript（大小写与偏移）', () => {
  it('默认不区分大小写，命中保留原文大小写与偏移', () => {
    const doc = paragraphManuscript([
      { id: 'p-case', type: 'paragraph', content: [{ type: 'text', text: 'Alpha alpha ALPHA' }] }
    ]);
    const hits = findInManuscript(doc, 'alpha');
    expect(hits).toHaveLength(3);
    expect(hits.map((hit) => hit.text)).toEqual(['Alpha', 'alpha', 'ALPHA']);
    expect(hits.map((hit) => hit.start)).toEqual([0, 6, 12]);
    expect(hits.every((hit) => hit.replaceable)).toBe(true);
  });

  it('勾选区分大小写后只命中大小写完全一致的文本', () => {
    const doc = paragraphManuscript([
      { id: 'p-case', type: 'paragraph', content: [{ type: 'text', text: 'Alpha alpha ALPHA' }] }
    ]);
    const hits = findInManuscript(doc, 'Alpha', { caseSensitive: true });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ start: 0, end: 5, text: 'Alpha', blockId: 'p-case' });
    expect(findInManuscript(doc, 'alpha', { caseSensitive: true })).toHaveLength(1);
  });

  it('返回块内路径：表格行列、列表项、注释 id 与引文只读标记', () => {
    const doc = manuscript();
    const cellHit = findInManuscript(doc, '单元格甲')[0];
    expect(cellHit).toMatchObject({
      blockId: 'table-1',
      kind: 'tableCell',
      path: { row: 0, col: 0, cellId: 'c11', domKey: 'c11' }
    });

    const listHit = findInManuscript(doc, '嵌套子项')[0];
    expect(listHit?.kind).toBe('listItem');
    expect(listHit?.path.itemId).toBe('li-1-1');

    const noteHit = findInManuscript(doc, '注释内容')[0];
    expect(noteHit?.path.noteId).toBe('note-1');

    const citationHit = findInManuscript(doc, DEFAULT_CITATION_TEXT)[0];
    expect(citationHit).toMatchObject({ replaceable: false, blocked: 'readonly' });
  });

  it('可用渲染结果作为引文显示文本参与查找', () => {
    const doc = manuscript();
    const hits = findInManuscript(doc, '[3]', { citationText: () => '[3]' });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.blockId).toBe('p-1');
    expect(hits[0]?.replaceable).toBe(false);
  });

  it('空查询和查不到的内容返回空命中列表', () => {
    const doc = manuscript();
    expect(findInManuscript(doc, '')).toEqual([]);
    expect(findInManuscript(doc, '不存在的词')).toEqual([]);
  });
});

describe('replaceInManuscript（保留 marks 与跨节点替换）', () => {
  it('在单个 text 节点内替换，保留原有 marks，不修改引用块以外的内容', () => {
    const doc = paragraphManuscript([
      {
        id: 'p-marks',
        type: 'paragraph',
        content: [
          { type: 'text', text: '加粗标题', marks: ['strong'] },
          { type: 'text', text: '普通内容' }
        ]
      }
    ]);
    const result = replaceInManuscript(doc, '标题', '题目');
    expect(result.replaced).toBe(1);
    expect(result.skippedReadonly).toBe(0);
    const paragraph = result.manuscript.body[0];
    expect(paragraph?.type).toBe('paragraph');
    if (paragraph?.type !== 'paragraph') return;
    expect(paragraph.content).toEqual([
      { type: 'text', text: '加粗题目', marks: ['strong'] },
      { type: 'text', text: '普通内容' }
    ]);
    // 原稿不被修改。
    const original = doc.body[0];
    expect(original?.type === 'paragraph' ? original.content[0] : null).toMatchObject({ text: '加粗标题' });
  });

  it('跨 text 节点命中：替换文字继承起始节点 marks，其余节点 marks 保留', () => {
    const doc = paragraphManuscript([
      {
        id: 'p-cross',
        type: 'paragraph',
        content: [
          { type: 'text', text: '加粗开头', marks: ['strong'] },
          { type: 'text', text: '普通结尾' }
        ]
      }
    ]);
    const result = replaceInManuscript(doc, '头普', 'X');
    expect(result.replaced).toBe(1);
    expect(result.spannedNodes).toBe(1);
    const paragraph = result.manuscript.body[0];
    if (paragraph?.type !== 'paragraph') throw new Error('段落结构被破坏');
    expect(paragraph.content).toEqual([
      { type: 'text', text: '加粗开X', marks: ['strong'] },
      { type: 'text', text: '通结尾' }
    ]);
  });

  it('同一节点里的多处命中全部替换', () => {
    const doc = paragraphManuscript([{ id: 'p-many', type: 'paragraph', content: [{ type: 'text', text: 'aaa' }] }]);
    const result = replaceInManuscript(doc, 'a', 'bb');
    expect(result.replaced).toBe(3);
    expect(result.manuscript.body[0]).toMatchObject({ content: [{ type: 'text', text: 'bbbbbb' }] });
  });

  it('scope=one 只替换指定的一处，命中偏移正确', () => {
    const doc = paragraphManuscript([{ id: 'p-one', type: 'paragraph', content: [{ type: 'text', text: 'foo foo' }] }]);
    const second = replaceInManuscript(doc, 'foo', 'bar', { scope: 'one', hitIndex: 1 });
    expect(second.replaced).toBe(1);
    expect(second.manuscript.body[0]).toMatchObject({ content: [{ type: 'text', text: 'foo bar' }] });

    const first = replaceInManuscript(doc, 'foo', 'bar', { scope: 'one', hitIndex: 0 });
    expect(first.manuscript.body[0]).toMatchObject({ content: [{ type: 'text', text: 'bar foo' }] });
  });

  it('只读的引文显示文本不会被替换，并计入 skippedReadonly', () => {
    const doc = manuscript();
    const result = replaceInManuscript(doc, DEFAULT_CITATION_TEXT, 'X');
    expect(result.replaced).toBe(0);
    expect(result.skippedReadonly).toBe(1);
    expect(JSON.stringify(result.manuscript.body)).toContain('"type":"citationCluster"');
    expect(JSON.stringify(result.manuscript.body)).toContain(`"id":"${clusterId}"`);
  });

  it('跨越只读行内节点时明确跳过，并计入 skippedAtomic', () => {
    const doc = paragraphManuscript([
      {
        id: 'p-atomic',
        type: 'paragraph',
        content: [
          { type: 'text', text: 'ab' },
          { type: 'noteRef', noteId: 'note-1' },
          { type: 'text', text: 'cd' }
        ]
      }
    ]);
    const hits = findInManuscript(doc, 'bc');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ replaceable: false, blocked: 'atomic' });
    const result = replaceInManuscript(doc, 'bc', 'X');
    expect(result.replaced).toBe(0);
    expect(result.skippedAtomic).toBe(1);
    expect(JSON.stringify(result.manuscript.body)).toContain('"text":"ab"');
    expect(JSON.stringify(result.manuscript.body)).toContain('"text":"cd"');
  });

  it('列表（含嵌套）、表格单元格、图题与公式 latex 都能被替换', () => {
    const doc = manuscript();
    const list = replaceInManuscript(doc, '列表第一项', '列表首项', { scope: 'one', hitIndex: 0 });
    expect(list.replaced).toBe(1);
    expect(JSON.stringify(list.manuscript.body)).toContain('列表首项');

    const nested = replaceInManuscript(doc, '嵌套子项', '下级子项');
    expect(nested.replaced).toBe(1);
    expect(JSON.stringify(nested.manuscript.body)).toContain('下级子项文字');
    expect(JSON.stringify(nested.manuscript.body)).toContain('"type":"list"');

    const cell = replaceInManuscript(doc, '单元格乙', '格乙');
    expect(cell.replaced).toBe(1);
    expect(JSON.stringify(cell.manuscript.body)).toContain('格乙');

    const caption = replaceInManuscript(doc, '图一', '图 1');
    expect(caption.replaced).toBe(1);
    expect(JSON.stringify(caption.manuscript.body)).toContain('图 1 结构示意');

    const latex = replaceInManuscript(doc, 'mc', 'M');
    expect(latex.replaced).toBe(1);
    const equation = latex.manuscript.body.find((block) => block.id === 'equation-1');
    expect(equation?.type === 'equation' ? equation.latex : null).toBe('E=M^2');
  });

  it('注释文本可以替换，正文 noteRef 保持不变', () => {
    const doc = manuscript();
    doc.body.splice(1, 0, {
      id: 'p-note',
      type: 'paragraph',
      content: [{ type: 'text', text: '见注释' }, { type: 'noteRef', noteId: 'note-1' }]
    });
    const result = replaceInManuscript(doc, '注释内容', '注释正文');
    expect(result.replaced).toBe(1);
    expect(JSON.stringify(result.manuscript.notes)).toContain('注释正文在此。');
    expect(JSON.stringify(result.manuscript.body)).toContain('"type":"noteRef"');
  });

  it('把整段命中替换为空字符串时删除空的 text / link 节点', () => {
    const doc = paragraphManuscript([
      {
        id: 'p-empty',
        type: 'paragraph',
        content: [{ type: 'text', text: '删除我' }, { type: 'text', text: '保留' }]
      }
    ]);
    const result = replaceInManuscript(doc, '删除我', '');
    expect(result.replaced).toBe(1);
    expect(result.manuscript.body[0]).toMatchObject({ content: [{ type: 'text', text: '保留' }] });
  });
});
