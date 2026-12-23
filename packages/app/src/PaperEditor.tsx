import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from 'react';
import type {
  InlineMark,
  InlineNode,
  ManuscriptBibliographySettings,
  ManuscriptBlock,
  ManuscriptFile,
  ManuscriptRenderResult
} from '@studianda/shared';
import { resolveAssetUrl } from '@studianda/ui';

type BibliographyEntry = ManuscriptRenderResult['bibliography'][number];

/** 中文小序号（一、二…十），分组标题编号用。 */
function chineseGroupNumber(value: number): string {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  if (value <= 10) return digits[value] ?? String(value);
  if (value < 20) return `十${digits[value - 10] ?? String(value - 10)}`;
  return String(value);
}

/**
 * 参考文献分组（v0.1.53）：与 Core 导出的分组规则保持一致。
 * 自定义 groups 优先；其次 groupBy language / type；都不匹配的条目落到「其他」。
 *
 * v0.1.57 拖拽语义：显式指定（documentIds）优先于类型匹配——用户在稿纸里把条目
 * 拖进某个分组后，即使别的分组按类型也能命中，也不能把条目拉回去。
 * 声明的自定义分组即使暂时没有条目也保留（稿纸里显示拖拽占位提示）。
 */
function groupBibliography(
  entries: BibliographyEntry[],
  settings: ManuscriptBibliographySettings | undefined
): Array<{ id?: string; title: string | null; entries: BibliographyEntry[] }> {
  if (!settings || entries.length === 0) return [{ title: null, entries }];
  const custom = (settings.groups ?? []).filter((group) => group.title.trim().length > 0);
  if (custom.length > 0) {
    const buckets = custom.map((group) => ({
      id: group.id,
      title: group.title,
      kinds: new Set((group.kinds ?? []).map((kind) => kind.toLowerCase())),
      documentIds: new Set(group.documentIds ?? []),
      entries: [] as BibliographyEntry[]
    }));
    const rest: BibliographyEntry[] = [];
    for (const entry of entries) {
      const explicit = buckets.findIndex(
        (candidate) =>
          candidate.documentIds.size > 0 &&
          entry.documentIds.some((id) => candidate.documentIds.has(id))
      );
      if (explicit >= 0) {
        buckets[explicit]!.entries.push(entry);
        continue;
      }
      const bucket = buckets.find((candidate) => {
        // kinds / documentIds 空或未给 = 不限（shared 类型约定），两者都空即「其余」这类兜底组。
        if (candidate.kinds.size === 0 && candidate.documentIds.size === 0) return true;
        return (
          candidate.kinds.size > 0 &&
          typeof entry.kind === 'string' &&
          candidate.kinds.has(entry.kind.toLowerCase())
        );
      });
      if (bucket) bucket.entries.push(entry);
      else rest.push(entry);
    }
    const groups: Array<{ id?: string; title: string | null; entries: BibliographyEntry[] }> =
      buckets.map((bucket) => ({ id: bucket.id, title: bucket.title, entries: bucket.entries }));
    if (rest.length > 0) groups.push({ title: '其他', entries: rest });
    return groups;
  }
  if (settings.groupBy === 'language') {
    const zh = entries.filter((entry) => entry.language === 'zh');
    const foreign = entries.filter((entry) => entry.language !== 'zh');
    return [
      ...(zh.length > 0 ? [{ title: '中文文献', entries: zh }] : []),
      ...(foreign.length > 0 ? [{ title: '外文文献', entries: foreign }] : [])
    ];
  }
  if (settings.groupBy === 'type') {
    const books = entries.filter((entry) => entry.kind === 'book');
    const articles = entries.filter((entry) => entry.kind === 'article-journal');
    const others = entries.filter(
      (entry) => entry.kind !== 'book' && entry.kind !== 'article-journal'
    );
    return [
      ...(books.length > 0 ? [{ title: '著作', entries: books }] : []),
      ...(articles.length > 0 ? [{ title: '期刊论文', entries: articles }] : []),
      ...(others.length > 0 ? [{ title: '其他', entries: others }] : [])
    ];
  }
  return [{ title: null, entries }];
}

/**
 * 把条目（按它的 documentIds）从所有自定义分组移出，或指派到指定分组。
 * 稿纸参考文献列表里的拖拽落点走这里；没有自定义分组时返回 null（无可调整）。
 */
function assignBibliographyEntry(
  manuscript: ManuscriptFile,
  documentIds: readonly string[],
  target: { groupIndex: number } | { rest: true }
): ManuscriptFile | null {
  const groups = manuscript.settings.bibliography?.groups;
  if (!groups || groups.length === 0) return null;
  const ids = new Set(documentIds);
  const nextGroups = groups.map((group, index) => {
    const kept = (group.documentIds ?? []).filter((id) => !ids.has(id));
    if (!('rest' in target) && index === target.groupIndex) {
      for (const id of ids) if (!kept.includes(id)) kept.push(id);
    }
    return { ...group, documentIds: kept };
  });
  return {
    ...manuscript,
    settings: {
      ...manuscript.settings,
      bibliography: { ...(manuscript.settings.bibliography ?? {}), groups: nextGroups }
    }
  };
}

/** 重命名自定义分组（空标题忽略）。稿纸里双击分组标题走这里；找不到分组时返回 null。 */
function renameBibliographyGroup(
  manuscript: ManuscriptFile,
  groupId: string,
  title: string
): ManuscriptFile | null {
  const trimmed = title.trim();
  if (!trimmed) return null;
  const groups = manuscript.settings.bibliography?.groups;
  if (!groups?.some((group) => group.id === groupId)) return null;
  return {
    ...manuscript,
    settings: {
      ...manuscript.settings,
      bibliography: {
        ...(manuscript.settings.bibliography ?? {}),
        groups: groups.map((group) => (group.id === groupId ? { ...group, title: trimmed } : group))
      }
    }
  };
}

/** 删除自定义分组：组内显式指定的条目回落到类型匹配或「其他」，不会丢条目。 */
function deleteBibliographyGroup(manuscript: ManuscriptFile, groupId: string): ManuscriptFile | null {
  const groups = manuscript.settings.bibliography?.groups;
  if (!groups?.some((group) => group.id === groupId)) return null;
  return {
    ...manuscript,
    settings: {
      ...manuscript.settings,
      bibliography: {
        ...(manuscript.settings.bibliography ?? {}),
        groups: groups.filter((group) => group.id !== groupId)
      }
    }
  };
}

/** 上移 / 下移自定义分组（自动「其他」始终在最后，不可移动）。 */
function moveBibliographyGroup(
  manuscript: ManuscriptFile,
  groupId: string,
  delta: number
): ManuscriptFile | null {
  const groups = manuscript.settings.bibliography?.groups;
  if (!groups) return null;
  const index = groups.findIndex((group) => group.id === groupId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= groups.length) return null;
  const next = [...groups];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return {
    ...manuscript,
    settings: {
      ...manuscript.settings,
      bibliography: { ...(manuscript.settings.bibliography ?? {}), groups: next }
    }
  };
}

/**
 * 稿纸编辑器：所见即所得地编辑语义稿件中的标题 / 段落 / 列表 / 表格单元格。
 *
 * - 用户看不到 Markdown 或 JSON；输入的 DOM 由本组件解析回语义行内节点。
 * - 引文簇是 contenteditable=false 的占位件，点击由外层打开引文编辑器。
 * - 渲染后的引文文本只是显示缓存，不写回稿件。
 */

interface PaperEditorProps {
  manuscript: ManuscriptFile;
  render: ManuscriptRenderResult | null;
  noteMarkers: ReadonlyMap<string, string>;
  onChange(next: ManuscriptFile): void;
  activeBlockId: string | null;
  onActiveBlockChange(blockId: string | null): void;
  onEditCitation(clusterId: string): void;
  selectedBlockId: string | null;
  onSelectBlock(blockId: string | null): void;
  /** 输入 @ 时触发：打开引文选择浮窗（@ 会被移除）。 */
  onCitationTrigger?(blockId: string): void;
  /** 外部请求把光标放回某个块末尾（插入引文、关闭浮窗后回到正文）。 */
  focusTarget?: { blockId: string; token: number } | null;
  /**
   * 当前表格单元格选区（受控，供 WritingView 的表格工具条判断能否合并 / 拆分）。
   * 不传（undefined）时由 PaperEditor 自己在内部维护，方便单独使用。
   */
  tableSelection?: TableCellSelection | null;
  onTableSelectionChange?(selection: TableCellSelection | null): void;
}

/** 表格单元格在 rows / row.cells 里的下标位置。 */
export interface TableCellPosition {
  rowIndex: number;
  cellIndex: number;
}

/**
 * 稿纸里的表格单元格选区：anchor 是按下鼠标时的起点，focus 是当前焦点。
 * 两者围成的矩形（补齐跨行 / 跨列后）就是合并的范围。
 */
export interface TableCellSelection {
  tableId: string;
  anchor: TableCellPosition;
  focus: TableCellPosition;
}

interface FocusRequest {
  blockId: string;
  at: 'start' | 'end';
  token: number;
}

interface ChipInfo {
  text: string;
  missing: boolean;
}

type TextBlock = Extract<ManuscriptBlock, { type: 'paragraph' | 'heading' }>;
type ListBlock = Extract<ManuscriptBlock, { type: 'list' }>;
type QuoteBlock = Extract<ManuscriptBlock, { type: 'quote' }>;
type TableBlock = Extract<ManuscriptBlock, { type: 'table' }>;
type TableRowBlock = TableBlock['rows'][number];
type TableCellBlock = TableRowBlock['cells'][number];
type FigureBlock = Extract<ManuscriptBlock, { type: 'figure' }>;

/* ------------------------------ 表格列宽 / 合并拆分（纯函数） ------------------------------ */

/**
 * 把稿件里保存的 columnWidths 归一化成「总和 100」的百分比数组。
 *
 * - 值为正数即可：写 20/80 的百分数或 0.2/0.8 的比例，最终都按相对权重折算成百分数；
 * - 缺省 / 全非法 → 等分（旧稿行为）；
 * - 只写了一部分列 → 显式列按百分数理解（总和 ≤ 1 时视为比例），缺的列等分剩下的宽度；
 *   显式值加起来已经 ≥ 100 时说明写的是相对权重，缺的列按有效列平均值补齐后整体归一化。
 * - 多余的值忽略。
 */
export function normalizeTableColumnWidths(widths: readonly number[] | undefined, columnCount: number): number[] {
  const count = Math.max(0, Math.floor(columnCount));
  if (count === 0) return [];
  const source: readonly number[] = Array.isArray(widths) ? widths : [];
  const valid: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const value = source[index];
    valid.push(typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
  }
  const filled = valid.filter((value) => value > 0).length;
  if (filled === 0) return Array.from({ length: count }, () => 100 / count);
  if (filled === count) {
    // 全列都有值：只按相对权重折算（[20, 80] 与 [0.2, 0.8] 等价）。
    const total = valid.reduce((sum, value) => sum + value, 0);
    return valid.map((value) => (value / total) * 100);
  }
  let providedTotal = valid.reduce((sum, value) => sum + value, 0);
  // 只写了一部分列：把显式值当百分数；若总和 ≤ 1 视为比例（如 [0.2] → 20%）。
  if (providedTotal <= 1) {
    for (let index = 0; index < count; index += 1) {
      if (valid[index]! > 0) valid[index] = valid[index]! * 100;
    }
    providedTotal = valid.reduce((sum, value) => sum + value, 0);
  }
  const missing = count - filled;
  if (providedTotal < 100) {
    const remaining = (100 - providedTotal) / missing;
    return valid.map((value) => (value > 0 ? value : remaining));
  }
  // 显式值已经 ≥ 100：按有效列平均值补齐缺失列，再整体归一化。
  const average = providedTotal / filled;
  const weights = valid.map((value) => (value > 0 ? value : average));
  const total = weights.reduce((sum, value) => sum + value, 0);
  return weights.map((value) => (value / total) * 100);
}

/** 保存到稿件前保留两位小数，并把舍入误差补到最后一列，保证总和仍为 100。 */
function roundColumnWidths(widths: readonly number[]): number[] {
  if (widths.length === 0) return [];
  const rounded = widths.map((value) => Math.round(value * 100) / 100);
  const beforeLast = rounded.slice(0, -1).reduce((sum, value) => sum + value, 0);
  rounded[rounded.length - 1] = Math.round((100 - beforeLast) * 100) / 100;
  return rounded;
}

/** 单元格在表格网格里的实际位置（已把 colspan / rowspan 展开，rowEnd / colEnd 为开区间）。 */
export interface TableGridCell {
  rowIndex: number;
  cellIndex: number;
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
}

export interface TableGrid {
  columnCount: number;
  cells: TableGridCell[];
}

/**
 * 按 DOCX 导出层相同的「Word 网格模型」展开表格：
 * - colspan 占多个网格列；
 * - rowspan 在后续行里不重复写单元格，网格位置由前面的跨行单元格占用；
 * - 后面行少写 / 多写的单元格按实际位置尽量对齐。
 */
export function buildTableGrid(table: TableBlock): TableGrid {
  const cells: TableGridCell[] = [];
  // pending：前面行的 rowspan 在本行还占用的网格列 → 剩余行数（不含本行）。
  const pending = new Map<number, number>();
  let columnCount = 0;
  for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
    const row = table.rows[rowIndex]!;
    let column = 0;
    const skipPending = (): void => {
      while (pending.has(column)) {
        const remaining = pending.get(column)!;
        if (remaining <= 1) pending.delete(column);
        else pending.set(column, remaining - 1);
        column += 1;
      }
    };
    for (let cellIndex = 0; cellIndex < row.cells.length; cellIndex += 1) {
      skipPending();
      const cell = row.cells[cellIndex]!;
      const colSpan = Math.max(1, Math.floor(cell.colspan ?? 1));
      const rowSpan = Math.max(1, Math.min(table.rows.length - rowIndex, Math.floor(cell.rowspan ?? 1)));
      cells.push({
        rowIndex,
        cellIndex,
        rowStart: rowIndex,
        rowEnd: rowIndex + rowSpan,
        colStart: column,
        colEnd: column + colSpan
      });
      if (rowSpan > 1) {
        for (let offset = 0; offset < colSpan; offset += 1) pending.set(column + offset, rowSpan - 1);
      }
      column += colSpan;
      columnCount = Math.max(columnCount, column);
    }
    // 行尾仍被上方 rowspan 占用的列也要计入总列数。
    skipPending();
    columnCount = Math.max(columnCount, column);
  }
  return { columnCount: Math.max(columnCount, 1), cells };
}

/** 表格的网格列数（合并单元格按它横跨的列数计）。 */
export function tableColumnCount(table: TableBlock): number {
  return buildTableGrid(table).columnCount;
}

export interface TableSelectionRect {
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
  /** 与矩形相交（补齐后完全落在其中）的单元格。 */
  cells: TableGridCell[];
}

/**
 * 把 anchor → focus 的选区换算成网格矩形；遇到只选中了合并单元格的一部分时，
 * 自动扩展为完整覆盖所有相交的合并单元格（与 Word 的合并行为一致）。
 */
export function tableSelectionRect(table: TableBlock, selection: TableCellSelection): TableSelectionRect | null {
  const grid = buildTableGrid(table);
  const findCell = (position: TableCellPosition): TableGridCell | undefined =>
    grid.cells.find((cell) => cell.rowIndex === position.rowIndex && cell.cellIndex === position.cellIndex);
  const anchor = findCell(selection.anchor);
  const focus = findCell(selection.focus);
  if (!anchor || !focus) return null;
  const rect = {
    rowStart: Math.min(anchor.rowStart, focus.rowStart),
    rowEnd: Math.max(anchor.rowEnd, focus.rowEnd),
    colStart: Math.min(anchor.colStart, focus.colStart),
    colEnd: Math.max(anchor.colEnd, focus.colEnd)
  };
  const intersects = (cell: TableGridCell): boolean =>
    cell.rowStart < rect.rowEnd && cell.rowEnd > rect.rowStart && cell.colStart < rect.colEnd && cell.colEnd > rect.colStart;
  // 合并单元格被矩形切到一部分时，把矩形扩到它的完整范围，直到稳定。
  let changed = true;
  while (changed) {
    changed = false;
    for (const cell of grid.cells) {
      if (!intersects(cell)) continue;
      if (cell.rowStart < rect.rowStart) { rect.rowStart = cell.rowStart; changed = true; }
      if (cell.rowEnd > rect.rowEnd) { rect.rowEnd = cell.rowEnd; changed = true; }
      if (cell.colStart < rect.colStart) { rect.colStart = cell.colStart; changed = true; }
      if (cell.colEnd > rect.colEnd) { rect.colEnd = cell.colEnd; changed = true; }
    }
  }
  return { ...rect, cells: grid.cells.filter(intersects) };
}

/** 按单元格 id 找它在 rows / cells 里的下标（合并 / 拆分后定位保留的单元格用）。 */
export function locateTableCell(table: TableBlock, cellId: string): TableCellPosition | null {
  for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
    const cellIndex = table.rows[rowIndex]!.cells.findIndex((cell) => cell.id === cellId);
    if (cellIndex >= 0) return { rowIndex, cellIndex };
  }
  return null;
}

interface TablePlacement {
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
  cell: TableCellBlock;
}

/**
 * 用「按网格坐标摆放的单元格」重建 rows：
 * - 从上方 rowspan 延续下来的列不写单元格（与 Word / DOCX 的约定一致）；
 * - 原表格本来就不规则留下的空位补一个空单元格，避免网格错位；
 * - 保留原行 id 与行数（合并不会删行）。
 */
function rebuildTableRows(table: TableBlock, placements: readonly TablePlacement[], newId: () => string): TableBlock {
  const startsByRow = new Map<number, TablePlacement[]>();
  let columnCount = 1;
  for (const placement of placements) {
    const list = startsByRow.get(placement.rowStart);
    if (list) list.push(placement);
    else startsByRow.set(placement.rowStart, [placement]);
    columnCount = Math.max(columnCount, placement.colEnd);
  }
  const occupiedFromAbove = (rowIndex: number, column: number): boolean =>
    placements.some(
      (placement) =>
        placement.rowStart < rowIndex &&
        placement.rowEnd > rowIndex &&
        placement.colStart <= column &&
        column < placement.colEnd
    );
  const rows: TableRowBlock[] = table.rows.map((row, rowIndex) => {
    const starts = (startsByRow.get(rowIndex) ?? []).slice().sort((a, b) => a.colStart - b.colStart);
    const cells: TableCellBlock[] = [];
    let column = 0;
    let next = 0;
    while (column < columnCount) {
      const placement = starts[next];
      if (placement && placement.colStart === column) {
        cells.push(placement.cell);
        column = placement.colEnd;
        next += 1;
        continue;
      }
      if (placement && placement.colStart < column) {
        next += 1;
        continue;
      }
      if (occupiedFromAbove(rowIndex, column)) {
        column += 1;
        continue;
      }
      cells.push({ id: newId(), content: [] });
      column += 1;
    }
    return { id: row.id, cells };
  });
  return { ...table, rows };
}

/**
 * 合并选区：保留左上角单元格（id 不变），把其它单元格的内容按行优先顺序用换行拼进来，
 * 丢弃被合并的单元格，并写入 colspan / rowspan。不足两个网格单元格时返回 null。
 */
export function mergeTableSelection(
  table: TableBlock,
  selection: TableCellSelection,
  newId: () => string
): TableBlock | null {
  const rect = tableSelectionRect(table, selection);
  if (!rect) return null;
  if (rect.rowEnd - rect.rowStart <= 1 && rect.colEnd - rect.colStart <= 1) return null;
  if (rect.cells.length < 2) return null;
  const ordered = rect.cells.slice().sort((a, b) => a.rowStart - b.rowStart || a.colStart - b.colStart);
  const first = ordered[0];
  if (!first) return null;
  const keep = table.rows[first.rowIndex]?.cells[first.cellIndex];
  if (!keep) return null;
  const content: InlineNode[] = [];
  for (const entry of ordered) {
    const cell = table.rows[entry.rowIndex]?.cells[entry.cellIndex];
    if (!cell || cell.content.length === 0) continue;
    if (content.length > 0) content.push({ type: 'text', text: '\n' });
    content.push(...cell.content);
  }
  const colSpan = rect.colEnd - rect.colStart;
  const rowSpan = rect.rowEnd - rect.rowStart;
  const mergedCell: TableCellBlock = {
    id: keep.id,
    content,
    ...(colSpan > 1 ? { colspan: colSpan } : {}),
    ...(rowSpan > 1 ? { rowspan: rowSpan } : {})
  };
  const inside = (cell: TableGridCell): boolean =>
    cell.rowStart < rect.rowEnd && cell.rowEnd > rect.rowStart && cell.colStart < rect.colEnd && cell.colEnd > rect.colStart;
  const placements: TablePlacement[] = buildTableGrid(table)
    .cells.filter((cell) => !inside(cell))
    .map((cell) => ({
      rowStart: cell.rowStart,
      rowEnd: cell.rowEnd,
      colStart: cell.colStart,
      colEnd: cell.colEnd,
      cell: table.rows[cell.rowIndex]!.cells[cell.cellIndex]!
    }));
  placements.push({
    rowStart: rect.rowStart,
    rowEnd: rect.rowEnd,
    colStart: rect.colStart,
    colEnd: rect.colEnd,
    cell: mergedCell
  });
  return rebuildTableRows(table, placements, newId);
}

/**
 * 拆分一个合并单元格：恢复成它覆盖的每个网格单元格（colspan × rowspan 个）。
 * 原内容留在左上角，其余拆分出来的单元格为空；列宽数组不需要变化（网格列数没变）。
 * 不是合并单元格时返回 null。
 */
export function splitTableCellAt(
  table: TableBlock,
  rowIndex: number,
  cellIndex: number,
  newId: () => string
): TableBlock | null {
  // 注意只展开一次网格：target 必须和 filter 里的单元格是同一批对象，才能按引用把它排除掉。
  const grid = buildTableGrid(table);
  const target = grid.cells.find((cell) => cell.rowIndex === rowIndex && cell.cellIndex === cellIndex);
  if (!target) return null;
  if (target.colEnd - target.colStart <= 1 && target.rowEnd - target.rowStart <= 1) return null;
  const targetCell = table.rows[rowIndex]?.cells[cellIndex];
  if (!targetCell) return null;
  const placements: TablePlacement[] = grid.cells
    .filter((cell) => cell !== target)
    .map((cell) => ({
      rowStart: cell.rowStart,
      rowEnd: cell.rowEnd,
      colStart: cell.colStart,
      colEnd: cell.colEnd,
      cell: table.rows[cell.rowIndex]!.cells[cell.cellIndex]!
    }));
  const content = targetCell.content;
  for (let row = target.rowStart; row < target.rowEnd; row += 1) {
    for (let column = target.colStart; column < target.colEnd; column += 1) {
      const isTopLeft = row === target.rowStart && column === target.colStart;
      placements.push({
        rowStart: row,
        rowEnd: row + 1,
        colStart: column,
        colEnd: column + 1,
        cell: isTopLeft ? { id: targetCell.id, content } : { id: newId(), content: [] }
      });
    }
  }
  return rebuildTableRows(table, placements, newId);
}

const MARK_ORDER: InlineMark[] = ['strong', 'em', 'sup', 'sub', 'underline', 'strike'];

function makeId(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function orderedMarks(marks: Iterable<InlineMark>): InlineMark[] {
  const set = new Set(marks);
  return MARK_ORDER.filter((mark) => set.has(mark));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapMarks(html: string, marks: InlineMark[]): string {
  let out = html;
  for (const mark of orderedMarks(marks)) {
    switch (mark) {
      case 'strong':
        out = `<strong>${out}</strong>`;
        break;
      case 'em':
        out = `<em>${out}</em>`;
        break;
      case 'underline':
        out = `<u>${out}</u>`;
        break;
      case 'strike':
        out = `<s>${out}</s>`;
        break;
      case 'sup':
        out = `<sup>${out}</sup>`;
        break;
      case 'sub':
        out = `<sub>${out}</sub>`;
        break;
    }
  }
  return out;
}

function inlineHtml(
  nodes: readonly InlineNode[],
  chips: ReadonlyMap<string, ChipInfo>,
  noteMarkers: ReadonlyMap<string, string>
): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return wrapMarks(escapeHtml(node.text).replace(/\n/g, '<br>'), node.marks ?? []);
        case 'citationCluster': {
          const chip = chips.get(node.id);
          const text = chip?.text || '[引文]';
          return `<span class="kr-paper__citation${chip?.missing ? ' is-missing' : ''}" data-writing-citation="${escapeHtml(node.id)}" contenteditable="false" title="点击编辑引文">${escapeHtml(text)}</span>`;
        }
        case 'link':
          return `<a class="kr-paper__link" href="${escapeHtml(node.href)}" data-writing-link="1">${escapeHtml(node.text)}</a>`;
        case 'noteRef':
          return `<sup class="kr-paper__note-ref" data-writing-preserve="noteRef" data-note-id="${escapeHtml(node.noteId)}" contenteditable="false" title="注释">${escapeHtml(noteMarkers.get(node.noteId) ?? '注')}</sup>`;
        case 'crossRef':
          return `<span class="kr-paper__annotation" data-writing-preserve="crossRef" data-target-id="${escapeHtml(node.targetBlockId)}" data-kind="${escapeHtml(node.kind)}" data-label="${escapeHtml(node.label ?? '')}" contenteditable="false" title="交叉引用">[${escapeHtml(node.label || node.kind)}]</span>`;
        case 'inlineMath':
          return `<span class="kr-paper__annotation" data-writing-preserve="inlineMath" data-math-id="${escapeHtml(node.id)}" data-latex="${escapeHtml(node.latex ?? '')}" contenteditable="false" title="行内公式">${escapeHtml(node.latex ?? '公式')}</span>`;
        default:
          return '';
      }
    })
    .join('');
}

function pushText(
  out: InlineNode[],
  text: string,
  marks: InlineMark[]
): void {
  if (!text) return;
  const normalized = orderedMarks(marks);
  const last = out[out.length - 1];
  if (last && last.type === 'text') {
    const lastMarks = last.marks ?? [];
    if (lastMarks.length === normalized.length && lastMarks.every((mark, index) => mark === normalized[index])) {
      last.text += text;
      return;
    }
  }
  out.push({
    type: 'text',
    text,
    ...(normalized.length > 0 ? { marks: normalized } : {})
  });
}

function parseInlineDom(
  root: Node,
  nodesById: ReadonlyMap<string, InlineNode>
): InlineNode[] {
  const out: InlineNode[] = [];
  const walk = (node: Node, marks: InlineMark[]): void => {
    if (node.nodeType === 3) {
      const text = (node.nodeValue ?? '').replace(/\u00a0/g, ' ');
      pushText(out, text, marks);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as HTMLElement;
    const tag = element.tagName.toLowerCase();
    if (element.dataset.writingCitation) {
      const original = nodesById.get(element.dataset.writingCitation);
      if (original && original.type === 'citationCluster') out.push(original);
      return;
    }
    const preserve = element.dataset.writingPreserve;
    if (preserve === 'noteRef') {
      out.push({ type: 'noteRef', noteId: element.dataset.noteId ?? '' });
      return;
    }
    if (preserve === 'crossRef') {
      out.push({
        type: 'crossRef',
        targetBlockId: element.dataset.targetId ?? '',
        kind: (element.dataset.kind as 'section' | 'figure' | 'table' | 'equation') ?? 'section',
        ...(element.dataset.label ? { label: element.dataset.label } : {})
      });
      return;
    }
    if (preserve === 'inlineMath') {
      out.push({
        type: 'inlineMath',
        id: element.dataset.mathId ?? makeId(),
        ...(element.dataset.latex ? { latex: element.dataset.latex } : {})
      });
      return;
    }
    if (tag === 'br') {
      pushText(out, '\n', marks);
      return;
    }
    if (tag === 'a') {
      out.push({
        type: 'link',
        href: element.getAttribute('href') ?? '',
        text: element.textContent ?? ''
      });
      return;
    }
    let nextMarks = marks;
    if (tag === 'strong' || tag === 'b') nextMarks = [...marks, 'strong'];
    else if (tag === 'em' || tag === 'i') nextMarks = [...marks, 'em'];
    else if (tag === 'u') nextMarks = [...marks, 'underline'];
    else if (tag === 's' || tag === 'strike' || tag === 'del') nextMarks = [...marks, 'strike'];
    else if (tag === 'sup') nextMarks = [...marks, 'sup'];
    else if (tag === 'sub') nextMarks = [...marks, 'sub'];
    for (const child of Array.from(element.childNodes)) walk(child, nextMarks);
    if (tag === 'div' || tag === 'p') pushText(out, '\n', marks);
  };
  for (const child of Array.from(root.childNodes)) walk(child, []);
  // 去掉浏览器编辑常留下的末尾占位换行；只处理尾部，不动正文里的真实换行。
  while (out.length > 0) {
    const last = out[out.length - 1];
    if (last?.type !== 'text') break;
    last.text = last.text.replace(/\n$/, '');
    if (last.text.length > 0) break;
    out.pop();
  }
  return out;
}

function placeCaret(root: HTMLElement, at: 'start' | 'end'): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(at === 'start');
  selection.removeAllRanges();
  selection.addRange(range);
}

interface EditableInlineProps {
  nodes: InlineNode[];
  chips: ReadonlyMap<string, ChipInfo>;
  noteMarkers: ReadonlyMap<string, string>;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  onFocusBlock?(): void;
  onChange(nodes: InlineNode[]): void;
  /** 有它时 Enter 会拆分（标题 / 段落在外层新建块；列表项在外层新建条目）。 */
  onSplit?(left: InlineNode[], right: InlineNode[]): void;
  onEmptyBackspace?(): void;
  onEditCitation(clusterId: string): void;
  onCitationTrigger?(): void;
  focusRequest?: FocusRequest | null;
  focusBlockId?: string;
  dataBlockId?: string;
}

function EditableInline({
  nodes,
  chips,
  noteMarkers,
  className,
  placeholder,
  ariaLabel,
  onFocusBlock,
  onChange,
  onSplit,
  onEmptyBackspace,
  onEditCitation,
  onCitationTrigger,
  focusRequest,
  focusBlockId,
  dataBlockId
}: EditableInlineProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const lastDesiredRef = useRef('');
  const nodesById = useMemo(() => {
    const map = new Map<string, InlineNode>();
    for (const node of nodes) {
      if (node.type === 'citationCluster' || node.type === 'inlineMath') map.set(node.id, node);
    }
    return map;
  }, [nodes]);
  const desired = useMemo(() => inlineHtml(nodes, chips, noteMarkers), [nodes, chips, noteMarkers]);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    if (desired !== lastDesiredRef.current) {
      root.innerHTML = desired;
      lastDesiredRef.current = desired;
    }
  }, [desired]);

  useEffect(() => {
    if (!focusRequest || focusRequest.blockId !== focusBlockId) return;
    const root = ref.current;
    if (!root) return;
    root.focus();
    placeCaret(root, focusRequest.at);
  }, [focusRequest, focusBlockId]);

  const readDom = (): InlineNode[] => {
    const root = ref.current;
    if (!root) return nodes;
    return parseInlineDom(root, nodesById);
  };

  const handleInput = (): void => {
    const root = ref.current;
    if (!root) return;
    const next = parseInlineDom(root, nodesById);
    // 快捷引文：在块末输入 @ 立即打开引文浮窗，@ 本身不留在正文里。
    const lastNode = next[next.length - 1];
    if (onCitationTrigger && lastNode && lastNode.type === 'text' && lastNode.text.endsWith('@')) {
      const trimmed = lastNode.text.slice(0, -1);
      const cleaned = trimmed
        ? [...next.slice(0, -1), { ...lastNode, text: trimmed }]
        : next.slice(0, -1);
      const cleanedHtml = inlineHtml(cleaned, chips, noteMarkers);
      root.innerHTML = cleanedHtml;
      lastDesiredRef.current = cleanedHtml;
      onChange(cleaned);
      onCitationTrigger();
      return;
    }
    onChange(next);
    lastDesiredRef.current = inlineHtml(next, chips, noteMarkers);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.nativeEvent.isComposing) return;
      if (!onSplit) return;
      const root = ref.current;
      const selection = window.getSelection();
      if (!root || !selection || selection.rangeCount === 0) {
        onSplit(nodes, []);
        return;
      }
      const range = selection.getRangeAt(0);
      if (!root.contains(range.startContainer)) {
        onSplit(nodes, []);
        return;
      }
      if (!range.collapsed) {
        range.deleteContents();
        range.collapse(true);
      }
      const after = range.cloneRange();
      after.setEnd(root, root.childNodes.length);
      const fragment = after.extractContents();
      const left = parseInlineDom(root, nodesById);
      const holder = document.createElement('div');
      holder.appendChild(fragment);
      const right = parseInlineDom(holder, nodesById);
      onSplit(left, right);
      return;
    }
    if (event.key === 'Backspace' && onEmptyBackspace && !event.nativeEvent.isComposing) {
      const root = ref.current;
      const selection = window.getSelection();
      if (!root || !selection || selection.rangeCount === 0 || !selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      if (!root.contains(range.startContainer)) return;
      const current = readDom();
      if (current.length === 0) {
        event.preventDefault();
        onEmptyBackspace();
      }
    }
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    const inserted = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
    if (!inserted) {
      // 极少数环境没有 execCommand：退回到整段追加，保证不丢粘贴内容。
      onChange([...nodes, { type: 'text', text }]);
      lastDesiredRef.current = inlineHtml([...nodes, { type: 'text', text }], chips, noteMarkers);
    }
  };

  const handleClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const link = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-writing-link]');
    if (link && ref.current?.contains(link)) {
      // 稿纸里先不把点击变成整窗导航；文献链接的外部打开后续接宿主能力。
      event.preventDefault();
      return;
    }
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-writing-citation]');
    if (target && ref.current?.contains(target)) {
      event.preventDefault();
      const clusterId = target.dataset.writingCitation;
      if (clusterId) onEditCitation(clusterId);
    }
  };

  const classNames = ['kr-paper__editable', nodes.length === 0 ? 'is-empty' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <div
      ref={ref}
      className={classNames}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={ariaLabel}
      data-placeholder={placeholder ?? ''}
      data-writing-block={dataBlockId ?? ''}
      spellCheck={false}
      onInput={handleInput}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onClick={handleClick}
      onFocus={() => onFocusBlock?.()}
      onMouseDown={() => onFocusBlock?.()}
    />
  );
}

export function PaperEditor({
  manuscript,
  render,
  noteMarkers,
  onChange,
  activeBlockId,
  onActiveBlockChange,
  onEditCitation,
  selectedBlockId,
  onSelectBlock,
  onCitationTrigger,
  focusTarget,
  tableSelection,
  onTableSelectionChange
}: PaperEditorProps) {
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  /** 未受控时的内部单元格选区（WritingView 使用受控模式，便于工具条启用合并 / 拆分）。 */
  const [internalTableSelection, setInternalTableSelection] = useState<TableCellSelection | null>(null);
  /** 拖拽列宽时的实时预览；pointerup 才提交到稿件。 */
  const [columnPreview, setColumnPreview] = useState<{ tableId: string; widths: number[] } | null>(null);
  const tableDragRef = useRef<{ tableId: string; anchor: TableCellPosition } | null>(null);
  /** 参考文献拖拽时高亮的分组标题元素：直接操作 class，不走 state（分块渲染里不能挂 hook）。 */
  const bibDragElementRef = useRef<Element | null>(null);
  /** 正在双击改名的分组标题（id + 当前输入值）：分组直接在稿纸里编辑。 */
  const [bibTitleEditing, setBibTitleEditing] = useState<{ id: string; value: string } | null>(null);
  const columnDragCleanupRef = useRef<(() => void) | null>(null);
  const activeTableSelection = tableSelection !== undefined ? tableSelection : internalTableSelection;
  const changeTableSelection = (next: TableCellSelection | null): void => {
    if (onTableSelectionChange) onTableSelectionChange(next);
    else setInternalTableSelection(next);
  };

  // 松开鼠标结束「拖动框选单元格」；窗口外松开也能收到。
  useEffect(() => {
    const release = (): void => {
      tableDragRef.current = null;
    };
    window.addEventListener('mouseup', release);
    return () => window.removeEventListener('mouseup', release);
  }, []);

  // 卸载时如果还在拖列宽，清掉挂在 window 上的监听。
  useEffect(() => () => columnDragCleanupRef.current?.(), []);

  /** 按下列边界手柄：记录起始列宽与 x；移动时按表格容器像素宽度换算百分比，只改相邻两列。 */
  const beginColumnResize = (
    event: ReactPointerEvent<HTMLButtonElement>,
    tableIndex: number,
    table: TableBlock,
    boundaryIndex: number,
    startWidths: number[],
    columnCount: number
  ): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    columnDragCleanupRef.current?.();
    const host = event.currentTarget.closest('.kr-paper__table-wrap') as HTMLElement | null;
    const pixelWidth = host?.getBoundingClientRect().width ?? 0;
    const startX = event.clientX;
    const fallback = 100 / Math.max(1, columnCount);
    const leftStart = startWidths[boundaryIndex] ?? fallback;
    const rightStart = startWidths[boundaryIndex + 1] ?? fallback;
    const pair = leftStart + rightStart;
    // 最小列宽 5%：左右两列都不能被拖到小于它；两列合计保持不变（其余列不动）。
    const minWidth = 5;
    const initial = startWidths.slice();
    let latest = initial;
    let moved = false;
    const handleMove = (moveEvent: PointerEvent): void => {
      if (pixelWidth <= 0) return;
      const deltaPct = ((moveEvent.clientX - startX) / pixelWidth) * 100;
      const nextLeft = Math.min(Math.max(leftStart + deltaPct, minWidth), Math.max(minWidth, pair - minWidth));
      const nextRight = pair - nextLeft;
      const next = initial.slice();
      next[boundaryIndex] = nextLeft;
      next[boundaryIndex + 1] = nextRight;
      latest = next;
      moved = true;
      setColumnPreview({ tableId: table.id, widths: next });
    };
    function cleanup(): void {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
      if (columnDragCleanupRef.current === cleanup) columnDragCleanupRef.current = null;
    }
    function finish(commit: boolean): void {
      cleanup();
      setColumnPreview((current) => (current?.tableId === table.id ? null : current));
      if (!commit || !moved) return;
      updateBlock(tableIndex, { ...table, columnWidths: roundColumnWidths(latest) });
    }
    function handleUp(): void {
      finish(true);
    }
    function handleCancel(): void {
      finish(false);
    }
    columnDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
  };

  /** 点单元格 / Shift+点击 / 拖过多个单元格：更新选区（anchor 固定在按下时那一格）。 */
  const selectTableCell = (table: TableBlock, rowIndex: number, cellIndex: number, extend: boolean): void => {
    const position: TableCellPosition = { rowIndex, cellIndex };
    const current = activeTableSelection;
    const anchor = extend && current && current.tableId === table.id ? current.anchor : position;
    changeTableSelection({ tableId: table.id, anchor, focus: position });
  };

  /**
   * 拖图片右下角改显示宽度（v0.1.52）。
   *
   * 拖动期间只改 DOM 的 width 做实时预览（不 setState），松手才写回 `widthPct`，
   * 避免每个 pointermove 都克隆整篇稿件。宽度按正文可用宽度换算成百分比。
   */
  const beginFigureResize = (
    event: ReactPointerEvent<HTMLButtonElement>,
    index: number,
    figure: FigureBlock
  ): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const host = event.currentTarget.closest('.kr-paper__figure') as HTMLElement | null;
    const container = host?.parentElement;
    const containerWidth = container?.getBoundingClientRect().width ?? 0;
    if (!host || containerWidth <= 0) return;
    const startX = event.clientX;
    const startWidth = Math.min(100, Math.max(10, figure.widthPct ?? 100));
    let latest = startWidth;
    let moved = false;
    const move = (moveEvent: PointerEvent): void => {
      latest = Math.min(100, Math.max(10, startWidth + ((moveEvent.clientX - startX) / containerWidth) * 100));
      moved = true;
      host.style.width = `${latest}%`;
    };
    const cleanup = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
    const up = (): void => {
      cleanup();
      if (moved) updateBlock(index, { ...figure, widthPct: Math.round(latest) });
    };
    const cancel = (): void => {
      cleanup();
      host.style.width = `${startWidth}%`;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

  const chips = useMemo(() => {
    const map = new Map<string, ChipInfo>();
    for (const cluster of render?.clusters ?? []) {
      map.set(cluster.id, { text: cluster.text || '[?]', missing: cluster.missingDocumentIds.length > 0 || !cluster.text });
    }
    return map;
  }, [render]);

  const commitBody = (body: ManuscriptBlock[]): void => {
    onChange({ ...manuscript, body });
  };

  const updateBlock = (index: number, block: ManuscriptBlock): void => {
    const body = manuscript.body.slice();
    body[index] = block;
    commitBody(body);
  };

  const requestFocus = (blockId: string, at: 'start' | 'end'): void => {
    setFocusRequest({ blockId, at, token: Date.now() + Math.random() });
  };

  // 外部聚焦：只认 token 变化，避免每次重渲染都把光标拽走。
  const focusToken = focusTarget?.token ?? 0;
  useEffect(() => {
    if (!focusTarget?.blockId) return;
    requestFocus(focusTarget.blockId, 'end');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusToken]);

  /** 可获得光标的块（列表以首项计，聚焦 id 为 list:<listId>:<itemId>）。 */
  const focusTargetOf = (block: ManuscriptBlock): string | null => {
    switch (block.type) {
      case 'heading':
      case 'paragraph':
        return block.id;
      case 'list':
        return block.items.length > 0 ? `list:${block.id}:${block.items[block.items.length - 1]!.id}` : null;
      case 'quote':
        return block.blocks[0]?.id ?? null;
      default:
        return null;
    }
  };

  /** 正文不变量：删空后仍保留一个可编辑的空段落，否则写作区没有落点。 */
  const ensureEditableBody = (body: ManuscriptBlock[]): ManuscriptBlock[] => {
    const hasEditable = body.some(
      (block) =>
        block.type === 'paragraph' ||
        block.type === 'heading' ||
        block.type === 'list' ||
        block.type === 'quote' ||
        block.type === 'table' ||
        block.type === 'figure' ||
        block.type === 'equation'
    );
    if (hasEditable) return body;
    const bibliographyIndex = body.findIndex((block) => block.type === 'bibliography');
    const emptyParagraph: ManuscriptBlock = { id: makeId(), type: 'paragraph', content: [] };
    if (bibliographyIndex < 0) return [...body, emptyParagraph];
    return [...body.slice(0, bibliographyIndex), emptyParagraph, ...body.slice(bibliographyIndex)];
  };

  /** 删除整块（列表 / 表格手柄 + Backspace/Delete）：删后把光标放回上一个可编辑位置。 */
  const deleteBlockWithFocus = (blockId: string): void => {
    const index = manuscript.body.findIndex((block) => block.id === blockId);
    if (index < 0) return;
    let focusTarget: string | null = null;
    for (let before = index - 1; before >= 0 && focusTarget === null; before -= 1) {
      focusTarget = focusTargetOf(manuscript.body[before]!);
    }
    if (focusTarget === null) {
      for (let after = index + 1; after < manuscript.body.length && focusTarget === null; after += 1) {
        focusTarget = focusTargetOf(manuscript.body[after]!);
      }
    }
    commitBody(ensureEditableBody(manuscript.body.filter((block) => block.id !== blockId)));
    onSelectBlock(null);
    onActiveBlockChange(focusTarget ?? null);
    if (focusTarget) requestFocus(focusTarget, 'end');
  };

  const splitBlock = (
    index: number,
    block: TextBlock,
    left: InlineNode[],
    right: InlineNode[]
  ): void => {
    const newId = makeId();
    const nextBody = manuscript.body.slice();
    nextBody[index] = { ...block, content: left };
    nextBody.splice(index + 1, 0, { id: newId, type: 'paragraph', content: right });
    commitBody(nextBody);
    requestFocus(newId, 'start');
  };

  const removeEmptyBlock = (
    index: number,
    block: TextBlock
  ): void => {
    // 只有这一个可编辑块时不删：正文必须保留落点（Word 行为）。
    const editableCount = manuscript.body.filter(
      (candidate) =>
        candidate.type === 'paragraph' ||
        candidate.type === 'heading' ||
        candidate.type === 'list' ||
        candidate.type === 'quote' ||
        candidate.type === 'table' ||
        candidate.type === 'figure' ||
        candidate.type === 'equation'
    ).length;
    if (editableCount <= 1) return;
    const editableBefore = manuscript.body
      .slice(0, index)
      .map((candidate, candidateIndex) => ({ candidate, candidateIndex }))
      .filter(
        ({ candidate }) =>
          candidate.type === 'paragraph' ||
          candidate.type === 'heading' ||
          candidate.type === 'list' ||
          candidate.type === 'table' ||
          candidate.type === 'quote'
      )
      .pop();
    const nextBody = manuscript.body.filter((_candidate, candidateIndex) => candidateIndex !== index);
    commitBody(ensureEditableBody(nextBody));
    if (editableBefore) {
      const target = manuscript.body[editableBefore.candidateIndex]!;
      const focusTarget = focusTargetOf(target);
      if (focusTarget) requestFocus(focusTarget, 'end');
    }
    void block;
  };

  const renderInline = (
    nodes: InlineNode[],
    options: {
      key: string;
      className?: string;
      placeholder?: string;
      ariaLabel?: string;
      blockId: string;
      onChange(nodes: InlineNode[]): void;
      onSplit?(left: InlineNode[], right: InlineNode[]): void;
      onEmptyBackspace?(): void;
      onCitationTrigger?(): void;
    }
  ) => (
    <EditableInline
      key={options.key}
      nodes={nodes}
      chips={chips}
      noteMarkers={noteMarkers}
      className={options.className}
      placeholder={options.placeholder}
      ariaLabel={options.ariaLabel}
      dataBlockId={options.blockId}
      focusBlockId={options.blockId}
      focusRequest={focusRequest}
      onFocusBlock={() => {
        onSelectBlock(null);
        onActiveBlockChange(options.blockId);
      }}
      onChange={options.onChange}
      onSplit={options.onSplit}
      onEmptyBackspace={options.onEmptyBackspace}
      onEditCitation={onEditCitation}
      onCitationTrigger={options.onCitationTrigger}
    />
  );

  const renderList = (
    list: ListBlock,
    path: string,
    onListChange: (next: ListBlock) => void,
    onCollapseList?: () => void
  ) => {
    const items = list.items.map((item, itemIndex) => {
      const updateItemContent = (content: InlineNode[], splitRight?: InlineNode[]): void => {
        const nextItems = list.items.map((candidate) => ({ ...candidate }));
        nextItems[itemIndex] = { ...nextItems[itemIndex]!, content };
        if (splitRight) {
          const newItemId = makeId();
          nextItems.splice(itemIndex + 1, 0, { id: newItemId, content: splitRight });
          onListChange({ ...list, items: nextItems });
          requestFocus(`${path}:${newItemId}`, 'start');
        } else {
          onListChange({ ...list, items: nextItems });
        }
      };
      const removeEmptyItem = (): void => {
        const nextItems = list.items.filter((_candidate, candidateIndex) => candidateIndex !== itemIndex);
        if (nextItems.length === 0) onCollapseList?.();
        else onListChange({ ...list, items: nextItems });
      };
      return (
        <li key={item.id}>
          {renderInline(item.content, {
            key: `${path}:${item.id}`,
            blockId: `${path}:${item.id}`,
            className: 'kr-paper__list-item',
            onChange: (content) => updateItemContent(content),
            onSplit: (left, right) => updateItemContent(left, right),
            onEmptyBackspace: removeEmptyItem,
            placeholder: '列表项'
          })}
          {item.children && item.children.length > 0 ? (
            <div className="kr-paper__nested-list">
              {item.children.map((child, childIndex) => (
                renderList(child, `${path}:${item.id}:${child.id}`, (nextChild) => {
                  const nextItems = list.items.map((candidate) => ({ ...candidate }));
                  const children = (nextItems[itemIndex]?.children ?? []).slice();
                  children[childIndex] = nextChild;
                  nextItems[itemIndex] = { ...nextItems[itemIndex]!, children };
                  onListChange({ ...list, items: nextItems });
                })
              ))}
            </div>
          ) : null}
        </li>
      );
    });
    const ListTag = list.ordered ? 'ol' : 'ul';
    const listStyle = list.listStyle ?? (list.ordered ? 'decimal' : 'bullet');
    return (
      <ListTag key={list.id} className={`kr-paper__list is-style-${listStyle}`} data-list-id={list.id}>
        {items}
      </ListTag>
    );
  };

  return (
    <div className="kr-paper" aria-label="稿纸">
      {manuscript.body.map((block, index) => {
        switch (block.type) {
          case 'heading':
            return (
              <div key={block.id} className={`kr-paper__block kr-paper__heading is-h${block.level}`} data-block-id={block.id}>
                <button
                  type="button"
                  className="kr-paper__gutter"
                  title={`标题 ${block.level}；点击切换级别`}
                  aria-label={`标题 ${block.level}`}
                  onClick={() => {
                    const levels = [1, 2, 3, 4, 5, 6];
                    const next = levels[(levels.indexOf(block.level) + 1) % levels.length] as 1 | 2 | 3 | 4 | 5 | 6;
                    updateBlock(index, { ...block, level: next });
                  }}
                >
                  H{block.level}
                </button>
                {renderInline(block.content, {
                  key: block.id,
                  blockId: block.id,
                  className: 'kr-paper__heading-text',
                  placeholder: `标题 ${block.level}`,
                  ariaLabel: `标题 ${block.level}`,
                  onChange: (content) => updateBlock(index, { ...block, content }),
                  onSplit: (left, right) => splitBlock(index, block, left, right),
                  onCitationTrigger: () => onCitationTrigger?.(block.id)
                })}
              </div>
            );
          case 'paragraph':
            return (
              <div key={block.id} className="kr-paper__block kr-paper__paragraph" data-block-id={block.id}>
                {renderInline(block.content, {
                  key: block.id,
                  blockId: block.id,
                  placeholder: '正文… 按 Enter 新建段落；工具栏可切换标题级别或插入引文',
                  onChange: (content) => updateBlock(index, { ...block, content }),
                  onSplit: (left, right) => splitBlock(index, block, left, right),
                  onEmptyBackspace: () => removeEmptyBlock(index, block),
                  onCitationTrigger: () => onCitationTrigger?.(block.id)
                })}
              </div>
            );
          case 'list':
            return (
              <div
                key={block.id}
                className={`kr-paper__block kr-paper__list-block${selectedBlockId === block.id ? ' is-selected' : ''}`}
                data-block-id={block.id}
              >
                <button
                  type="button"
                  className="kr-paper__block-handle"
                  aria-label="选择列表"
                  title="选中列表；按 Backspace 或 Delete 删除整个列表"
                  onClick={() => onSelectBlock(block.id)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Backspace' && event.key !== 'Delete') return;
                    event.preventDefault();
                    deleteBlockWithFocus(block.id);
                  }}
                >
                  ⠿
                </button>
                {renderList(
                  block,
                  `list:${block.id}`,
                  (next) => updateBlock(index, next),
                  () => {
                    updateBlock(index, { id: block.id, type: 'paragraph', content: [] });
                    requestFocus(block.id, 'start');
                  }
                )}
              </div>
            );
          case 'quote': {
            const quote = block as QuoteBlock;
            return (
              <blockquote key={quote.id} className="kr-paper__block kr-paper__quote" data-block-id={quote.id}>
                {quote.blocks.map((child, childIndex) => {
                  if (child.type === 'list') {
                    return renderList(child, `quote:${quote.id}:${child.id}`, (nextChild) => {
                      const children = quote.blocks.slice();
                      children[childIndex] = nextChild;
                      updateBlock(index, { ...quote, blocks: children });
                    });
                  }
                  return (
                    <div key={child.id} className="kr-paper__quote-paragraph">
                      {renderInline(child.content, {
                        key: child.id,
                        blockId: child.id,
                        placeholder: '引用内容',
                        onChange: (content) => {
                          const children = quote.blocks.slice();
                          children[childIndex] = { ...child, content };
                          updateBlock(index, { ...quote, blocks: children });
                        }
                      })}
                    </div>
                  );
                })}
              </blockquote>
            );
          }
          case 'table': {
            const table = block as TableBlock;
            const grid = buildTableGrid(table);
            const columnCount = Math.max(1, grid.columnCount);
            const preview = columnPreview?.tableId === table.id ? columnPreview.widths : null;
            const widths = preview ?? normalizeTableColumnWidths(table.columnWidths, columnCount);
            const hasExplicitWidths = Array.isArray(table.columnWidths) &&
              table.columnWidths.some((value) => typeof value === 'number' && Number.isFinite(value) && value > 0);
            const selectionRect =
              activeTableSelection?.tableId === table.id ? tableSelectionRect(table, activeTableSelection) : null;
            const cellWidthPct = (cell: TableGridCell): number => {
              let total = 0;
              for (let column = cell.colStart; column < Math.min(cell.colEnd, widths.length); column += 1) {
                total += widths[column] ?? 0;
              }
              return total;
            };
            const isCellSelected = (cell: TableGridCell): boolean =>
              Boolean(
                selectionRect &&
                  cell.rowStart < selectionRect.rowEnd &&
                  cell.rowEnd > selectionRect.rowStart &&
                  cell.colStart < selectionRect.colEnd &&
                  cell.colEnd > selectionRect.colStart
              );
            return (
              <div
                key={table.id}
                className={`kr-paper__block kr-paper__table-block${selectedBlockId === table.id ? ' is-selected' : ''}`}
                data-block-id={table.id}
              >
                <button
                  type="button"
                  className="kr-paper__block-handle"
                  aria-label="选择表格"
                  title="选中表格；按 Backspace 或 Delete 删除整张表格"
                  onClick={() => onSelectBlock(table.id)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Backspace' && event.key !== 'Delete') return;
                    event.preventDefault();
                    deleteBlockWithFocus(table.id);
                  }}
                >
                  ⠿
                </button>
                <div className="kr-paper__table-wrap">
                  {/*
                    表格上方的列边界手柄：pointerdown 记录起始列宽与 x，pointermove 实时预览，
                    pointerup 才把 columnWidths 提交到稿件（见 beginColumnResize）。
                  */}
                  {columnCount > 1 ? (
                    <div className="kr-paper__col-handles" data-testid={`table-col-handles-${table.id}`}>
                      {Array.from({ length: columnCount - 1 }, (_boundary, boundaryIndex) => {
                        const left = widths
                          .slice(0, boundaryIndex + 1)
                          .reduce((sum, value) => sum + value, 0);
                        return (
                          <button
                            key={boundaryIndex}
                            type="button"
                            className="kr-paper__col-resize"
                            data-col-boundary={boundaryIndex}
                            aria-label={`调整第 ${boundaryIndex + 1} 列宽`}
                            title={`拖动调整第 ${boundaryIndex + 1} / ${boundaryIndex + 2} 列宽`}
                            style={{ left: `${left.toFixed(3)}%` }}
                            onPointerDown={(event) =>
                              beginColumnResize(event, index, table, boundaryIndex, widths, columnCount)
                            }
                            onMouseDown={(event) => event.stopPropagation()}
                          />
                        );
                      })}
                    </div>
                  ) : null}
                  <table
                    className={`kr-paper__table is-${table.tableStyle ?? 'grid'}${hasExplicitWidths ? ' has-column-widths' : ''}`}
                  >
                    <colgroup>
                      {widths.map((width, columnIndex) => (
                        <col key={columnIndex} style={{ width: `${width.toFixed(3)}%` }} />
                      ))}
                    </colgroup>
                    <tbody>
                      {table.rows.map((row, rowIndex) => (
                        <tr key={row.id}>
                          {row.cells.map((cell, cellIndex) => {
                            const CellTag = rowIndex < table.headerRows ? 'th' : 'td';
                            const gridCell = grid.cells.find(
                              (candidate) => candidate.rowIndex === rowIndex && candidate.cellIndex === cellIndex
                            );
                            const selected = gridCell ? isCellSelected(gridCell) : false;
                            return (
                              <CellTag
                                key={cell.id}
                                colSpan={cell.colspan !== undefined && cell.colspan > 1 ? cell.colspan : undefined}
                                rowSpan={cell.rowspan !== undefined && cell.rowspan > 1 ? cell.rowspan : undefined}
                                style={gridCell ? { width: `${cellWidthPct(gridCell).toFixed(3)}%` } : undefined}
                                className={selected ? 'is-cell-selected' : undefined}
                                data-table-cell={`${rowIndex}:${cellIndex}`}
                                data-table-id={table.id}
                                onMouseDown={(event) => {
                                  if (event.button !== 0) return;
                                  const extend = event.shiftKey;
                                  selectTableCell(table, rowIndex, cellIndex, extend);
                                  tableDragRef.current = extend
                                    ? null
                                    : { tableId: table.id, anchor: { rowIndex, cellIndex } };
                                  onSelectBlock(null);
                                  onActiveBlockChange(cell.id);
                                }}
                                onMouseEnter={() => {
                                  const drag = tableDragRef.current;
                                  if (!drag || drag.tableId !== table.id) return;
                                  changeTableSelection({
                                    tableId: table.id,
                                    anchor: drag.anchor,
                                    focus: { rowIndex, cellIndex }
                                  });
                                }}
                              >
                                {renderInline(cell.content, {
                                  key: cell.id,
                                  blockId: cell.id,
                                  placeholder: rowIndex < table.headerRows ? '表头' : '',
                                  onChange: (content) => {
                                    const rows = table.rows.map((candidate) => ({ ...candidate, cells: candidate.cells.slice() }));
                                    rows[rowIndex] = {
                                      ...rows[rowIndex]!,
                                      cells: rows[rowIndex]!.cells.map((candidate, candidateIndex) =>
                                        candidateIndex === cellIndex ? { ...candidate, content } : candidate
                                      )
                                    };
                                    updateBlock(index, { ...table, rows });
                                  }
                                })}
                              </CellTag>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          }
          case 'bibliography': {
            const title = render?.bibliographyTitle || block.title || '参考文献';
            const bibSettings = manuscript.settings.bibliography;
            const groups = groupBibliography(render?.bibliography ?? [], bibSettings);
            const heading = bibSettings?.heading ?? {};
            const numbering = heading.numbering ?? 'none';
            const customMode = (bibSettings?.groups?.length ?? 0) > 0;
            /** 自定义分组数量：groups 数组里下标 >= 它的是自动「其他」组（拖到这里 = 移出所有分组）。 */
            const customCount = bibSettings?.groups?.length ?? 0;
            const clearBibDrag = (): void => {
              bibDragElementRef.current?.classList.remove('is-drag-over');
              bibDragElementRef.current = null;
            };
            /** 拖拽落点：分组标题（含「其他」）。松手把拖拽条目指派到该组 / 移出所有分组。 */
            const bibDropProps = (
              key: string,
              target: { groupIndex: number } | { rest: true }
            ) => ({
              onDragOver: (event: ReactDragEvent<HTMLLIElement>) => {
                // 只接受本应用拖出的条目；别的拖拽（比如往改名输入框里拖文字）走浏览器默认。
                if (!customMode || !event.dataTransfer.types.includes('application/x-studianda-bib-entry')) {
                  return;
                }
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                bibDragElementRef.current?.classList.remove('is-drag-over');
                bibDragElementRef.current = event.currentTarget;
                event.currentTarget.classList.add('is-drag-over');
              },
              onDragLeave: () => clearBibDrag(),
              onDrop: (event: ReactDragEvent<HTMLLIElement>) => {
                if (!customMode || !event.dataTransfer.types.includes('application/x-studianda-bib-entry')) {
                  return;
                }
                event.preventDefault();
                clearBibDrag();
                const raw = event.dataTransfer.getData('application/x-studianda-bib-entry');
                let ids: string[] = [];
                try {
                  const parsed: unknown = JSON.parse(raw);
                  if (Array.isArray(parsed)) {
                    ids = parsed.filter((id): id is string => typeof id === 'string');
                  }
                } catch {
                  return;
                }
                if (ids.length === 0) return;
                const next = assignBibliographyEntry(manuscript, ids, target);
                if (next) onChange(next);
              }
            });
            const commitBibTitleRename = (): void => {
              const editing = bibTitleEditing;
              setBibTitleEditing(null);
              if (!editing) return;
              const next = renameBibliographyGroup(manuscript, editing.id, editing.value);
              if (next) onChange(next);
            };
            return (
              <section key={block.id} className="kr-paper__block kr-paper__bibliography" data-block-id={block.id}>
                <h3>{title}</h3>
                {render && render.bibliography.length > 0 ? (
                  <ol>
                    {groups.map((group, groupIndex) => (
                      <Fragment key={group.title ?? `all-${groupIndex}`}>
                        {group.title ? (
                          <li
                            className="kr-paper__bibliography-group"
                            style={{
                              fontWeight: heading.bold ? 700 : 500,
                              fontSize: heading.sizePt ? `${heading.sizePt}pt` : undefined,
                              textAlign: heading.align ?? 'left'
                            }}
                            {...(customMode && groupIndex >= customCount
                              ? bibDropProps('rest', { rest: true })
                              : customMode
                                ? bibDropProps(`group-${groupIndex}`, { groupIndex })
                                : {})}
                          >
                            <span className="kr-paper__bib-title-row">
                              {/* 其余「其他」组没有 id：条件必须同时要求 group.id 存在，
                                  否则 bibTitleEditing 为 null 时 undefined === undefined 会
                                   误渲染改名输入框（读 value 直接抛空指针）。 */}
                              {customMode && group.id && bibTitleEditing?.id === group.id ? (
                                <input
                                  className="kr-paper__bib-title-input"
                                  aria-label="分组标题"
                                  value={bibTitleEditing.value}
                                  autoFocus
                                  onChange={(event) =>
                                    setBibTitleEditing({ id: group.id!, value: event.target.value })
                                  }
                                  onBlur={commitBibTitleRename}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') commitBibTitleRename();
                                    else if (event.key === 'Escape') setBibTitleEditing(null);
                                  }}
                                />
                              ) : (
                                <span
                                  className="kr-paper__bib-title-text"
                                  title={customMode && group.id ? '双击编辑分组标题' : undefined}
                                  onDoubleClick={() => {
                                    if (customMode && group.id) {
                                      setBibTitleEditing({ id: group.id, value: group.title ?? '' });
                                    }
                                  }}
                                >
                                  {numbering === 'chinese'
                                    ? `${chineseGroupNumber(groupIndex + 1)}、`
                                    : numbering === 'arabic'
                                      ? `${groupIndex + 1}. `
                                      : ''}
                                  {group.title}
                                </span>
                              )}
                              {customMode && group.id ? (
                                <span className="kr-paper__bib-title-actions">
                                  <button
                                    type="button"
                                    className="kr-paper__bib-title-btn"
                                    aria-label={`上移分组 ${group.title}`}
                                    title="上移"
                                    disabled={groupIndex === 0}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      const next = moveBibliographyGroup(manuscript, group.id!, -1);
                                      if (next) onChange(next);
                                    }}
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    className="kr-paper__bib-title-btn"
                                    aria-label={`下移分组 ${group.title}`}
                                    title="下移"
                                    disabled={groupIndex >= customCount - 1}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      const next = moveBibliographyGroup(manuscript, group.id!, 1);
                                      if (next) onChange(next);
                                    }}
                                  >
                                    ↓
                                  </button>
                                  <button
                                    type="button"
                                    className="kr-paper__bib-title-btn"
                                    aria-label={`删除分组 ${group.title}`}
                                    title="删除分组（组内条目回落到类型匹配或「其他」）"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      setBibTitleEditing(null);
                                      const next = deleteBibliographyGroup(manuscript, group.id!);
                                      if (next) onChange(next);
                                    }}
                                  >
                                    ×
                                  </button>
                                </span>
                              ) : null}
                            </span>
                          </li>
                        ) : null}
                        {group.entries.map((entry, entryIndex) => {
                          const draggable = entry.documentIds.length > 0;
                          return (
                            <li
                              key={`${entry.documentIds.join(',')}:${entryIndex}`}
                              className={draggable ? 'is-draggable' : undefined}
                              draggable={draggable}
                              title={draggable ? '拖到分组标题上可调整归类；拖到「其他」移出所有分组' : undefined}
                              onDragStart={(event) => {
                                if (!draggable) return;
                                event.dataTransfer.setData(
                                  'application/x-studianda-bib-entry',
                                  JSON.stringify(entry.documentIds)
                                );
                                event.dataTransfer.setData('text/plain', entry.documentIds.join(','));
                                event.dataTransfer.effectAllowed = 'move';
                              }}
                            >
                              {entry.text}
                            </li>
                          );
                        })}
                        {group.title && customMode && group.entries.length === 0 ? (
                          <li className="kr-paper__bibliography-group-empty">
                            暂无条目：把其他条目拖到「{group.title}」上
                          </li>
                        ) : null}
                      </Fragment>
                    ))}
                  </ol>
                ) : (
                  <p className="kr-paper__bibliography-empty">在正文中插入引文后，参考文献表会在这里自动生成。</p>
                )}
                {customMode && render && render.bibliography.length > 0 ? (
                  <p className="kr-paper__bibliography-hint">
                    提示：拖动条目到分组标题可调整归类，拖到「其他」移出所有自定义分组。
                  </p>
                ) : null}
              </section>
            );
          }
          case 'figure': {
            const figure = block as FigureBlock;
            const asset = manuscript.assets.find((candidate) => candidate.id === figure.assetId);
            // v0.1.52：资源可能是 data URL（旧稿）或 studianda-asset://note-assets/<file>。
            // 后者由宿主解析：图片直接读取原图（不再有缩略图），导出仍取原图。
            const src = asset?.fileName ? resolveAssetUrl(asset.fileName) : '';
            const crop = figure.crop ?? {};
            const clampCrop = (value: number | undefined): number =>
              Math.min(0.45, Math.max(0, Number(value) || 0));
            const cropLeft = clampCrop(crop.left);
            const cropTop = clampCrop(crop.top);
            const cropRight = clampCrop(crop.right);
            const cropBottom = clampCrop(crop.bottom);
            const hasCrop = cropLeft + cropTop + cropRight + cropBottom > 0.001;
            const assetRatio =
              asset?.width && asset?.height ? asset.width / asset.height : null;
            const croppedRatio =
              assetRatio && 1 - cropTop - cropBottom > 0
                ? (assetRatio * (1 - cropLeft - cropRight)) / (1 - cropTop - cropBottom)
                : null;
            const widthPct = Math.min(100, Math.max(10, figure.widthPct ?? 100));
            const align = figure.align ?? 'center';
            const wrap = figure.wrap ?? 'block';
            const selected = selectedBlockId === figure.id;
            return (
              <figure
                key={figure.id}
                className={`kr-paper__block kr-paper__figure${selected ? ' is-selected' : ''}${
                  wrap !== 'block' ? ` is-wrap-${wrap}` : ''
                }`}
                data-block-id={figure.id}
                style={{
                  width: `${widthPct}%`,
                  marginLeft: align === 'left' ? 0 : 'auto',
                  marginRight: align === 'right' ? 0 : 'auto',
                  float: wrap === 'square' ? (align === 'right' ? 'right' : 'left') : undefined,
                  clear: wrap === 'topAndBottom' ? 'both' : undefined
                }}
              >
                <button
                  type="button"
                  className="kr-paper__block-handle"
                  aria-label="选择图片"
                  title="选中图片；按 Backspace 或 Delete 删除整张图片"
                  onClick={() => onSelectBlock(figure.id)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Backspace' && event.key !== 'Delete') return;
                    event.preventDefault();
                    deleteBlockWithFocus(figure.id);
                  }}
                >
                  ⠿
                </button>
                {src ? (
                  hasCrop && croppedRatio ? (
                    <span
                      className="kr-paper__figure-frame"
                      style={{ aspectRatio: `${croppedRatio}` }}
                    >
                      <img
                        className="kr-paper__figure-image is-cropped"
                        src={src}
                        alt={figure.alt ?? ''}
                        draggable={false}
                        style={{
                          width: `${100 / Math.max(0.1, 1 - cropLeft - cropRight)}%`,
                          left: `${(-cropLeft / Math.max(0.1, 1 - cropLeft - cropRight)) * 100}%`,
                          top: `${(-cropTop / Math.max(0.1, 1 - cropTop - cropBottom)) * 100}%`
                        }}
                      />
                    </span>
                  ) : (
                    <img className="kr-paper__figure-image" src={src} alt={figure.alt ?? ''} draggable={false} />
                  )
                ) : (
                  <p className="kr-paper__figure-missing">图片资源缺失（{figure.assetId}）</p>
                )}
                {selected && src ? (
                  <button
                    type="button"
                    className="kr-paper__figure-resize"
                    aria-label="调整图片宽度"
                    title="左右拖动调整图片显示宽度（10%–100%）"
                    onPointerDown={(event) => beginFigureResize(event, index, figure)}
                  />
                ) : null}
                {figure.caption ? (
                  <figcaption className="kr-paper__figure-caption">
                    <span className="kr-paper__figure-label">{figure.caption.label ?? '图'}</span>
                    {renderInline(figure.caption.content, {
                      key: `${figure.id}:caption`,
                      blockId: `${figure.id}:caption`,
                      className: 'kr-paper__figure-caption-text',
                      placeholder: '图题',
                      ariaLabel: '图题',
                      onChange: (content) => {
                        if (!figure.caption) return;
                        updateBlock(index, { ...figure, caption: { ...figure.caption, content } });
                      }
                    })}
                  </figcaption>
                ) : figure.alt ? (
                  <figcaption className="kr-paper__figure-alt">{figure.alt}</figcaption>
                ) : null}
              </figure>
            );
          }
          case 'equation': {
            return (
              <div key={block.id} className="kr-paper__block kr-paper__unsupported" data-block-id={block.id}>
                <p>公式块：{block.latex || '（未编辑）'}</p>
                <p className="kr-paper__unsupported-note">公式编辑器将在后续版本补齐，当前保留结构。</p>
              </div>
            );
          }
          case 'pageBreak':
            return (
              <div key={block.id} className="kr-paper__block kr-paper__pagebreak" data-block-id={block.id}>
                <span>分页</span>
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
