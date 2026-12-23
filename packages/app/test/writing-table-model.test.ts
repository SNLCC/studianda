import { describe, expect, it } from 'vitest';
import type { ManuscriptBlock } from '@studianda/shared';
import {
  buildTableGrid,
  locateTableCell,
  mergeTableSelection,
  normalizeTableColumnWidths,
  splitTableCellAt,
  tableColumnCount,
  tableSelectionRect
} from '../src/PaperEditor.js';

/**
 * 表格列宽 / 合并拆分纯函数测试：不渲染 React，直接验证数据模型变换。
 * 这些函数与 DOCX 导出层共用同一套「Word 网格模型」约定（rowspan 的后续行不重复写单元格）。
 */

type TableBlock = Extract<ManuscriptBlock, { type: 'table' }>;

let counter = 0;
function newId(): string {
  counter += 1;
  return `new-${counter}`;
}

function cell(id: string, text = '', extra: { colspan?: number; rowspan?: number } = {}) {
  return {
    id,
    content: text ? [{ type: 'text' as const, text }] : [],
    ...extra
  };
}

function table(rows: Array<Array<ReturnType<typeof cell>>>): TableBlock {
  return {
    id: 'table-1',
    type: 'table',
    headerRows: 1,
    rows: rows.map((cells, index) => ({ id: `r${index}`, cells }))
  };
}

describe('normalizeTableColumnWidths', () => {
  it('缺省 / 全非法时等分，旧稿行为不变', () => {
    expect(normalizeTableColumnWidths(undefined, 3)).toEqual([100 / 3, 100 / 3, 100 / 3]);
    expect(normalizeTableColumnWidths([0, -5, Number.NaN], 2)).toEqual([50, 50]);
    expect(normalizeTableColumnWidths([], 0)).toEqual([]);
  });

  it('百分数（20/80）与比例（0.2/0.8）都按相对权重折算成总和 100', () => {
    expect(normalizeTableColumnWidths([20, 80], 2)).toEqual([20, 80]);
    expect(normalizeTableColumnWidths([0.2, 0.8], 2)).toEqual([20, 80]);
    expect(normalizeTableColumnWidths([1, 3], 2)).toEqual([25, 75]);
  });

  it('只写了一部分列时，缺的列等分剩余宽度（[10] 三列 → [10,45,45]）；多余的值忽略', () => {
    const widths = normalizeTableColumnWidths([10], 3);
    expect(widths.map((value) => Math.round(value))).toEqual([10, 45, 45]);
    expect(widths.reduce((sum, value) => sum + value, 0)).toBeCloseTo(100, 6);
    // 多余列数截断
    expect(normalizeTableColumnWidths([10, 30, 60], 2)).toEqual([25, 75]);
  });
});

describe('buildTableGrid / tableSelectionRect', () => {
  it('colspan 占多个网格列，rowspan 的后续行不重复写单元格也能对齐', () => {
    // 第 1 行：A 跨 2 列；第 2 行：B、C
    const colspanTable = table([[cell('A', '', { colspan: 2 })], [cell('B'), cell('C')]]);
    expect(tableColumnCount(colspanTable)).toBe(2);
    const grid = buildTableGrid(colspanTable);
    expect(grid.cells).toEqual([
      { rowIndex: 0, cellIndex: 0, rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 2 },
      { rowIndex: 1, cellIndex: 0, rowStart: 1, rowEnd: 2, colStart: 0, colEnd: 1 },
      { rowIndex: 1, cellIndex: 1, rowStart: 1, rowEnd: 2, colStart: 1, colEnd: 2 }
    ]);

    // 第 1 行：A 跨 2 行 + B；第 2 行只写 C（A 下面的网格列被占用，C 落到第 2 列）
    const rowspanTable = table([[cell('A', '', { rowspan: 2 }), cell('B')], [cell('C')]]);
    const rowGrid = buildTableGrid(rowspanTable);
    expect(rowGrid.columnCount).toBe(2);
    expect(rowGrid.cells.find((entry) => entry.rowIndex === 1)?.colStart).toBe(1);
  });

  it('选区矩形按网格列计算，anchor 与 focus 可以反向；只切到合并单元格一部分时自动补齐整个单元格', () => {
    // 纵向：A 跨 2 行（占第 1 列）；B 在 (0,1)，C 在 (1,1)。从 B 到 C 的矩形只覆盖第 2 列，不包含 A。
    const rowspanTable = table([[cell('A', '', { rowspan: 2 }), cell('B')], [cell('C')]]);
    const rect = tableSelectionRect(rowspanTable, {
      tableId: 'table-1',
      anchor: { rowIndex: 1, cellIndex: 0 }, // C（网格第 2 行第 2 列）
      focus: { rowIndex: 0, cellIndex: 1 } // B（第 1 行第 2 列）
    });
    expect(rect).toMatchObject({ rowStart: 0, rowEnd: 2, colStart: 1, colEnd: 2 });
    expect(rect?.cells.map((entry) => rowspanTable.rows[entry.rowIndex]!.cells[entry.cellIndex]!.id).sort()).toEqual([
      'B',
      'C'
    ]);

    // 横向：第 1 行 A 跨 3 列 + F；第 2 行 C、D、E、F2。选 F 与 D 时，矩形切到 A 的一部分（第 2–3 列），
    // 于是自动扩展到 A 的完整范围（第 1 列起，并把同行的 C 纳入），得到 2×4 的完整矩形。
    const colspanTable = table([
      [cell('A', '', { colspan: 3 }), cell('F', 'f')],
      [cell('C'), cell('D'), cell('E'), cell('F2', 'f2')]
    ]);
    const expanded = tableSelectionRect(colspanTable, {
      tableId: 'table-1',
      anchor: { rowIndex: 0, cellIndex: 1 },
      focus: { rowIndex: 1, cellIndex: 1 }
    });
    expect(expanded).toMatchObject({ rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 4 });
    expect(expanded?.cells.map((entry) => colspanTable.rows[entry.rowIndex]!.cells[entry.cellIndex]!.id).sort()).toEqual([
      'A',
      'C',
      'D',
      'E',
      'F',
      'F2'
    ]);
  });

  it('只点了一个未合并单元格时矩形只有一个网格格', () => {
    const plain = table([[cell('A', 'a'), cell('B', 'b')], [cell('C', 'c'), cell('D', 'd')]]);
    const rect = tableSelectionRect(plain, {
      tableId: 'table-1',
      anchor: { rowIndex: 0, cellIndex: 0 },
      focus: { rowIndex: 0, cellIndex: 0 }
    });
    expect(rect).toMatchObject({ rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 });
    expect(rect?.cells).toHaveLength(1);
    // 越界的位置返回 null
    expect(
      tableSelectionRect(plain, {
        tableId: 'table-1',
        anchor: { rowIndex: 9, cellIndex: 0 },
        focus: { rowIndex: 0, cellIndex: 0 }
      })
    ).toBeNull();
  });
});

describe('mergeTableSelection', () => {
  it('2×2 全选合并：保留左上角 id，内容按行优先换行拼接，写 colspan/rowspan 并删除被合并的单元格', () => {
    const source = table([[cell('A', 'a'), cell('B', 'b')], [cell('C', 'c'), cell('D', 'd')]]);
    const merged = mergeTableSelection(
      source,
      { tableId: 'table-1', anchor: { rowIndex: 0, cellIndex: 0 }, focus: { rowIndex: 1, cellIndex: 1 } },
      newId
    );
    expect(merged).not.toBeNull();
    expect(merged!.columnWidths).toBeUndefined();
    expect(merged!.rows).toHaveLength(2);
    expect(merged!.rows[0]!.cells).toHaveLength(1);
    const kept = merged!.rows[0]!.cells[0]!;
    expect(kept.id).toBe('A');
    expect(kept.colspan).toBe(2);
    expect(kept.rowspan).toBe(2);
    expect(kept.content.map((node) => (node.type === 'text' ? node.text : '')).join('')).toBe('a\nb\nc\nd');
    // 被 rowspan / colspan 覆盖的第 2 行不再写单元格
    expect(merged!.rows[1]!.cells).toEqual([]);
    expect(JSON.stringify(merged)).not.toContain('"D"');
  });

  it('只合并一行里的相邻两列：写入 colspan，不动其它行', () => {
    const source = table([[cell('A', 'a'), cell('B', 'b')], [cell('C', 'c'), cell('D', 'd')]]);
    const merged = mergeTableSelection(
      source,
      { tableId: 'table-1', anchor: { rowIndex: 0, cellIndex: 0 }, focus: { rowIndex: 0, cellIndex: 1 } },
      newId
    );
    expect(merged).not.toBeNull();
    expect(merged!.rows[0]!.cells).toHaveLength(1);
    expect(merged!.rows[0]!.cells[0]).toMatchObject({ id: 'A', colspan: 2 });
    expect(merged!.rows[0]!.cells[0]!.rowspan).toBeUndefined();
    expect(merged!.rows[1]!.cells.map((entry) => entry.id)).toEqual(['C', 'D']);
    // 原表不被就地修改
    expect(source.rows[0]!.cells).toHaveLength(2);
  });

  it('至少两个网格格才允许合并；跨越已有合并单元格时会自动补齐', () => {
    const plain = table([[cell('A', 'a'), cell('B', 'b')], [cell('C', 'c'), cell('D', 'd')]]);
    expect(
      mergeTableSelection(
        plain,
        { tableId: 'table-1', anchor: { rowIndex: 0, cellIndex: 0 }, focus: { rowIndex: 0, cellIndex: 0 } },
        newId
      )
    ).toBeNull();
    // 第 1 行已经合并成 A（跨 2 列），第 2 行未合并；只点 A 与 C 两格 → 矩形补成 2×2
    const partiallyMerged = table([[cell('A', 'a', { colspan: 2 })], [cell('C', 'c'), cell('D', 'd')]]);
    const merged = mergeTableSelection(
      partiallyMerged,
      { tableId: 'table-1', anchor: { rowIndex: 0, cellIndex: 0 }, focus: { rowIndex: 1, cellIndex: 0 } },
      newId
    );
    expect(merged).not.toBeNull();
    expect(merged!.rows[0]!.cells).toHaveLength(1);
    expect(merged!.rows[0]!.cells[0]).toMatchObject({ id: 'A', colspan: 2, rowspan: 2 });
    expect(merged!.rows[1]!.cells).toEqual([]);
  });

  it('合并跨行单元格（已有 rowspan）时其余行仍能正确对齐并补齐空单元格', () => {
    // A 跨 2 行；B 在 (0,1)；C 在 (1,1)；合并 B 与 C（同一网格列、相邻两行）
    const source = table([[cell('A', 'a', { rowspan: 2 }), cell('B', 'b')], [cell('C', 'c')]]);
    const merged = mergeTableSelection(
      source,
      { tableId: 'table-1', anchor: { rowIndex: 0, cellIndex: 1 }, focus: { rowIndex: 1, cellIndex: 0 } },
      newId
    );
    expect(merged).not.toBeNull();
    // A(0,0) 保持；B 合并 C 后在 (0,1) 跨 2 行
    expect(merged!.rows[0]!.cells.map((entry) => entry.id)).toEqual(['A', 'B']);
    expect(merged!.rows[0]!.cells[1]).toMatchObject({ id: 'B', rowspan: 2 });
    expect(merged!.rows[0]!.cells[1]!.colspan).toBeUndefined();
    expect(merged!.rows[1]!.cells).toEqual([]);
    expect(buildTableGrid(merged!).columnCount).toBe(2);
  });
});

describe('splitTableCellAt', () => {
  it('拆分 2×2 合并单元格：恢复 4 个网格单元格，原内容留在左上角，其余为空且生成新 id', () => {
    const merged = table([
      [{ id: 'A', content: [{ type: 'text', text: 'a\nb\nc\nd' }], colspan: 2, rowspan: 2 }],
      []
    ]);
    const split = splitTableCellAt(merged, 0, 0, newId);
    expect(split).not.toBeNull();
    expect(split!.rows).toHaveLength(2);
    expect(split!.rows[0]!.cells).toHaveLength(2);
    expect(split!.rows[1]!.cells).toHaveLength(2);
    expect(split!.rows[0]!.cells[0]).toMatchObject({ id: 'A', content: [{ type: 'text', text: 'a\nb\nc\nd' }] });
    expect(split!.rows[0]!.cells[0]!.colspan).toBeUndefined();
    expect(split!.rows[0]!.cells[0]!.rowspan).toBeUndefined();
    expect(split!.rows[0]!.cells[1]).toMatchObject({ content: [] });
    expect(split!.rows[1]!.cells.every((entry) => entry.id !== 'A' && entry.content.length === 0)).toBe(true);
    // 拆分产生的 3 个新单元格 id 互不相同
    const ids = [split!.rows[0]!.cells[1]!.id, split!.rows[1]!.cells[0]!.id, split!.rows[1]!.cells[1]!.id];
    expect(new Set(ids).size).toBe(3);
  });

  it('合并后再拆分可以回到矩形表格，且其它单元格 id 保持不变', () => {
    const source = table([[cell('A', 'a'), cell('B', 'b')], [cell('C', 'c'), cell('D', 'd')]]);
    const merged = mergeTableSelection(
      source,
      { tableId: 'table-1', anchor: { rowIndex: 0, cellIndex: 0 }, focus: { rowIndex: 0, cellIndex: 1 } },
      newId
    )!;
    const split = splitTableCellAt(merged, 0, 0, newId)!;
    expect(split.rows[0]!.cells[0]!.id).toBe('A');
    // 合并时是按单元格内容拼接：原来的 'a'、换行节点、'b' 三个 text 节点。
    expect(
      split.rows[0]!.cells[0]!.content.map((node) => (node.type === 'text' ? node.text : '')).join('')
    ).toBe('a\nb');
    expect(split.rows[0]!.cells[1]!.content).toEqual([]);
    expect(split.rows[1]!.cells.map((entry) => entry.id)).toEqual(['C', 'D']);
    expect(buildTableGrid(split).columnCount).toBe(2);
  });

  it('不是合并单元格时返回 null', () => {
    const plain = table([[cell('A', 'a'), cell('B', 'b')], [cell('C', 'c'), cell('D', 'd')]]);
    expect(splitTableCellAt(plain, 0, 0, newId)).toBeNull();
    expect(splitTableCellAt(plain, 5, 5, newId)).toBeNull();
  });

  it('locateTableCell 按 id 找到合并 / 拆分后的新下标', () => {
    const source = table([[cell('A', 'a'), cell('B', 'b'), cell('C', 'c')]]);
    const merged = mergeTableSelection(
      source,
      { tableId: 'table-1', anchor: { rowIndex: 0, cellIndex: 0 }, focus: { rowIndex: 0, cellIndex: 1 } },
      newId
    )!;
    expect(locateTableCell(merged, 'A')).toEqual({ rowIndex: 0, cellIndex: 0 });
    expect(locateTableCell(merged, 'C')).toEqual({ rowIndex: 0, cellIndex: 1 });
    expect(locateTableCell(merged, 'missing')).toBeNull();
  });
});
