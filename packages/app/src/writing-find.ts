/**
 * 写作视图的「查找 / 替换」纯函数。
 *
 * 语义稿件里文字分散在多种块和行内节点中，这里把正文、引文块、列表（含嵌套）、
 * 表格单元格、图表题注、公式 latex 和注释文本统一展开成「可搜索片段」，再在片段
 * 文本上做大小写敏感 / 不敏感的查找。替换只改写 text / link / inlineMath 节点里
 * 的文字，保留 InlineNode 的 marks；引文簇等自动生成文本是只读的，不参与改写。
 *
 * 本模块不依赖 React 或 DOM，方便单独测试。
 *
 * 已知限制：大小写不敏感匹配用 toLowerCase 归一化，不做重音/全半角等价；个别
 * 大小写映射会改变长度的字符（如 İ）可能让偏移与原文差一位。跨节点的替换文字
 * 继承命中起始节点的 marks，其余节点只删除被命中覆盖的字符。
 */
import type {
  CitationCluster,
  InlineNode,
  ListBlock,
  ManuscriptBlock,
  ManuscriptFile
} from '@studianda/shared';

/** 没有渲染结果时，引文簇在纯文本里的占位显示（与 WritingView 的 inlinePlainText 一致）。 */
export const DEFAULT_CITATION_TEXT = '[引文]';

export type FindSegmentKind =
  | 'heading'
  | 'paragraph'
  | 'quoteParagraph'
  | 'listItem'
  | 'tableCaption'
  | 'tableCell'
  | 'figureCaption'
  | 'equationCaption'
  | 'equationLatex';

/** 命中在所属块内的位置。列表用 itemId / itemIds，表格用 row / col，注释用 noteId。 */
export interface FindPath {
  /** 引用块内子段落 / 子列表的块 id。 */
  childId?: string;
  /** 列表项 id（嵌套时是最内层那一项）。 */
  itemId?: string;
  /** 从外到内的列表项 id 链，嵌套列表命中时可逐层定位。 */
  itemIds?: string[];
  /** 从外到内的列表块 id 链，与 itemIds 对齐。 */
  listIds?: string[];
  /** 表格行索引（0 起）。 */
  row?: number;
  /** 表格列索引（0 起）。 */
  col?: number;
  /** 表格单元格 id。 */
  cellId?: string;
  /** 命中在注释里时，所属注释 id。 */
  noteId?: string;
  /** 题注命中所属的块类型。 */
  caption?: 'table' | 'figure' | 'equation';
  /** 稿纸可编辑容器的 data-writing-block 值（只读块没有），用于把命中滚动/选中到具体位置。 */
  domKey?: string;
}

/** 一处命中。start / end 是在该片段可搜索文本里的字符偏移（end 不含）。 */
export interface FindHit {
  /** 所属正文块 id；注释文本命中时是注释内块的 id。 */
  blockId: string;
  kind: FindSegmentKind;
  path: FindPath;
  start: number;
  end: number;
  /** 命中的原文（保留原始大小写）。 */
  text: string;
  /** 能否被 replaceInManuscript 改写。 */
  replaceable: boolean;
  /** 不可改写的原因：readonly=自动生成文本（引文等）；atomic=命中跨越只读节点。 */
  blocked?: 'readonly' | 'atomic';
}

/** 一个可搜索片段（块内的一段文本）。 */
export interface FindSegment {
  blockId: string;
  kind: FindSegmentKind;
  path: FindPath;
  text: string;
}

export interface FindOptions {
  /** 区分大小写，默认 false。 */
  caseSensitive?: boolean;
  /** 引文簇的显示文本，通常来自 ManuscriptRenderResult.clusters；不传时用「[引文]」。 */
  citationText?: (cluster: CitationCluster) => string | undefined;
}

export interface ReplaceOptions extends FindOptions {
  /** one=只替换 hitIndex 指定的一处；all=替换全部（默认）。 */
  scope?: 'one' | 'all';
  /** scope=one 时替换第几个命中（按当前查询的命中顺序，默认 0）。 */
  hitIndex?: number;
}

export interface ReplaceResult {
  manuscript: ManuscriptFile;
  /** 替换前按当前查询找到的全部命中。 */
  hits: FindHit[];
  replaced: number;
  /** 命中落在只读文本（如引文显示文本）而跳过的数量。 */
  skippedReadonly: number;
  /** 命中跨越只读行内节点（注释引用、交叉引用、无 latex 的行内公式）而跳过的数量。 */
  skippedAtomic: number;
  /** 已替换命中中跨多个可写节点（例如加粗文字与普通文字交界）的数量。 */
  spannedNodes: number;
}

interface WritablePiece {
  nodeIndex: number;
  /** 片段文本里的起始偏移。 */
  start: number;
  /** 当前文本；替换完成时会同步更新。 */
  text: string;
  /** 原始长度，用于判断节点是否因替换被清空。 */
  originalLength: number;
  writable: boolean;
  setText?: (value: string) => void;
}

interface MutableSegment extends FindSegment {
  pieces: WritablePiece[];
  /** null 表示整段是纯字符串（公式 latex）。 */
  nodes: InlineNode[] | null;
  setWholeText?: (value: string) => void;
}

interface InternalHit extends FindHit {
  segmentIndex: number;
}

interface NormalizedFindOptions {
  caseSensitive: boolean;
  citationText?: (cluster: CitationCluster) => string | undefined;
}

/** 与 WritingView 的 cloneManuscript 一致：纯数据深拷贝，避免替换改动传入的稿件。 */
function cloneManuscript(manuscript: ManuscriptFile): ManuscriptFile {
  return JSON.parse(JSON.stringify(manuscript)) as ManuscriptFile;
}

function normalizeOptions(options: FindOptions | undefined): NormalizedFindOptions {
  return {
    caseSensitive: options?.caseSensitive ?? false,
    ...(options?.citationText ? { citationText: options.citationText } : {})
  };
}

/** 引文显示文本：优先用调用方给的渲染结果，拿不到时退回占位符。 */
function citationDisplayText(cluster: CitationCluster, options: NormalizedFindOptions): string {
  const rendered = options.citationText?.(cluster);
  return rendered || DEFAULT_CITATION_TEXT;
}

/**
 * 把一段 InlineNode[] 展开成可搜索文本，并记录每个行内节点对应的区间。
 *
 * - text / link：可写，替换时保留节点本身（link 保留 href）。
 * - inlineMath：有 latex 时按 latex 搜索且可写，没有 latex 时长度为 0 且不可写。
 * - citationCluster：按显示文本搜索，但不可写（引文文字由引用引擎生成）。
 * - noteRef / crossRef：长度为 0 且不可写，作为跨节点替换的屏障。
 */
function buildInlinePieces(
  nodes: readonly InlineNode[],
  options: NormalizedFindOptions
): { text: string; pieces: WritablePiece[] } {
  let text = '';
  const pieces: WritablePiece[] = [];
  nodes.forEach((node, nodeIndex) => {
    const start = text.length;
    let display = '';
    let writable = false;
    let setText: ((value: string) => void) | undefined;
    switch (node.type) {
      case 'text':
        display = node.text;
        writable = true;
        setText = (value) => {
          node.text = value;
        };
        break;
      case 'link':
        display = node.text;
        writable = true;
        setText = (value) => {
          node.text = value;
        };
        break;
      case 'inlineMath':
        if (typeof node.latex === 'string') {
          display = node.latex;
          writable = true;
          setText = (value) => {
            node.latex = value;
          };
        }
        break;
      case 'citationCluster':
        display = citationDisplayText(node, options);
        writable = false;
        break;
      default:
        display = '';
        writable = false;
        break;
    }
    text += display;
    pieces.push({ nodeIndex, start, text: display, originalLength: display.length, writable, ...(setText ? { setText } : {}) });
  });
  return { text, pieces };
}

/** 列表项在稿纸 DOM 里的 data-writing-block 值，与 PaperEditor.renderList 的路径拼接保持一致。 */
function listItemDomKey(prefix: string, listIds: readonly string[], itemIds: readonly string[]): string {
  let key = prefix;
  for (let index = 0; index < itemIds.length; index += 1) {
    key += `:${listIds[index] ?? ''}:${itemIds[index] ?? ''}`;
  }
  return key;
}

interface WalkContext {
  /** 命中归属的顶层块 id。 */
  blockId: string;
  /** 列表 DOM 路径前缀：顶层是 list，引用块内是 quote:<quoteId>。 */
  listPrefix: string;
  /** 从外到内的列表块 id 链（含当前列表）。 */
  listIds: string[];
  /** 从外到内的列表项 id 链（不含当前项）。 */
  itemIds: string[];
  /** 注释文本：没有可编辑 DOM，domKey 不输出。 */
  noteId?: string;
  /** 只有正文区块有可编辑 DOM。 */
  editable: boolean;
}

function collectMutableSegments(
  manuscript: ManuscriptFile,
  options: NormalizedFindOptions
): MutableSegment[] {
  const segments: MutableSegment[] = [];

  const addInline = (
    blockId: string,
    kind: FindSegmentKind,
    path: FindPath,
    nodes: InlineNode[]
  ): void => {
    const { text, pieces } = buildInlinePieces(nodes, options);
    const payload: MutableSegment = { blockId, kind, path, text, pieces, nodes };
    segments.push(payload);
  };

  const addLatex = (blockId: string, latex: string, path: FindPath, apply: (value: string) => void): void => {
    segments.push({
      blockId,
      kind: 'equationLatex',
      path,
      text: latex,
      pieces: [{ nodeIndex: -1, start: 0, text: latex, originalLength: latex.length, writable: true }],
      nodes: null,
      setWholeText: apply
    });
  };

  const walkList = (list: ListBlock, context: WalkContext): void => {
    for (const item of list.items) {
      const itemIds = [...context.itemIds, item.id];
      const domKey = context.editable
        ? listItemDomKey(context.listPrefix, context.listIds, itemIds)
        : undefined;
      addInline(
        context.blockId,
        'listItem',
        {
          itemId: item.id,
          itemIds,
          listIds: [...context.listIds],
          ...(context.noteId ? { noteId: context.noteId } : {}),
          ...(domKey ? { domKey } : {})
        },
        item.content
      );
      for (const child of item.children ?? []) {
        walkList(child, {
          ...context,
          listIds: [...context.listIds, child.id],
          itemIds
        });
      }
    }
  };

  const walkBlocks = (blocks: readonly ManuscriptBlock[], noteId: string | undefined): void => {
    const noteTag = noteId ? { noteId } : {};
    for (const block of blocks) {
      switch (block.type) {
        case 'heading':
          addInline(
            block.id,
            'heading',
            { ...noteTag, ...(noteId ? {} : { domKey: block.id }) },
            block.content
          );
          break;
        case 'paragraph':
          addInline(
            block.id,
            'paragraph',
            { ...noteTag, ...(noteId ? {} : { domKey: block.id }) },
            block.content
          );
          break;
        case 'list':
          walkList(block, {
            blockId: block.id,
            listPrefix: 'list',
            listIds: [block.id],
            itemIds: [],
            ...noteTag,
            editable: !noteId
          });
          break;
        case 'quote':
          for (const child of block.blocks) {
            if (child.type === 'paragraph') {
              addInline(
                block.id,
                'quoteParagraph',
                {
                  childId: child.id,
                  ...noteTag,
                  ...(noteId ? {} : { domKey: child.id })
                },
                child.content
              );
            } else {
              walkList(child, {
                blockId: block.id,
                listPrefix: `quote:${block.id}`,
                listIds: [child.id],
                itemIds: [],
                ...noteTag,
                editable: !noteId
              });
            }
          }
          break;
        case 'table':
          if (block.caption) {
            addInline(block.id, 'tableCaption', { caption: 'table', ...noteTag }, block.caption.content);
          }
          block.rows.forEach((row, rowIndex) => {
            row.cells.forEach((cell, colIndex) => {
              addInline(
                block.id,
                'tableCell',
                {
                  row: rowIndex,
                  col: colIndex,
                  cellId: cell.id,
                  ...noteTag,
                  ...(noteId ? {} : { domKey: cell.id })
                },
                cell.content
              );
            });
          });
          break;
        case 'figure':
          if (block.caption) {
            addInline(
              block.id,
              'figureCaption',
              { caption: 'figure', ...noteTag },
              block.caption.content
            );
          }
          break;
        case 'equation':
          if (typeof block.latex === 'string' && block.latex.length > 0) {
            addLatex(block.id, block.latex, { ...noteTag }, (value) => {
              block.latex = value;
            });
          }
          if (block.caption) {
            addInline(
              block.id,
              'equationCaption',
              { caption: 'equation', ...noteTag },
              block.caption.content
            );
          }
          break;
        default:
          break;
      }
    }
  };

  // 注释文本：同一套块遍历，但标注 noteId，且不映射可编辑 DOM。
  walkBlocks(manuscript.body, undefined);
  for (const [noteId, note] of Object.entries(manuscript.notes)) {
    walkBlocks(note.blocks, noteId);
  }
  return segments;
}

/** 判断一处命中是否可以被改写；同时给出只读 / 跨节点两种跳过原因。 */
function evaluateRange(
  segment: MutableSegment,
  start: number,
  end: number
): { replaceable: boolean; blocked?: 'readonly' | 'atomic' } {
  if (segment.nodes === null) return { replaceable: true };
  for (const piece of segment.pieces) {
    const pieceEnd = piece.start + piece.text.length;
    if (piece.text.length === 0) {
      // 零宽只读节点（注释引用 / 交叉引用）落在命中中间时，替换会把它删掉，明确跳过。
      if (!piece.writable && piece.start > start && piece.start < end) {
        return { replaceable: false, blocked: 'atomic' };
      }
      continue;
    }
    const overlaps = piece.start < end && pieceEnd > start;
    if (!overlaps) continue;
    if (!piece.writable) return { replaceable: false, blocked: 'readonly' };
  }
  return { replaceable: true };
}

function pathForHit(segment: MutableSegment): FindPath {
  return {
    ...segment.path,
    ...(segment.path.itemIds ? { itemIds: [...segment.path.itemIds] } : {}),
    ...(segment.path.listIds ? { listIds: [...segment.path.listIds] } : {})
  };
}

function findHitsInSegments(
  segments: readonly MutableSegment[],
  query: string,
  caseSensitive: boolean
): InternalHit[] {
  const hits: InternalHit[] = [];
  if (query.length === 0) return hits;
  const needle = caseSensitive ? query : query.toLowerCase();
  if (needle.length === 0) return hits;
  segments.forEach((segment, segmentIndex) => {
    const haystack = caseSensitive ? segment.text : segment.text.toLowerCase();
    let from = 0;
    while (from <= haystack.length - needle.length) {
      const index = haystack.indexOf(needle, from);
      if (index < 0) break;
      const end = Math.min(segment.text.length, index + needle.length);
      if (end <= index) break;
      const evaluation = evaluateRange(segment, index, end);
      hits.push({
        segmentIndex,
        blockId: segment.blockId,
        kind: segment.kind,
        path: pathForHit(segment),
        start: index,
        end,
        text: segment.text.slice(index, end),
        replaceable: evaluation.replaceable,
        ...(evaluation.blocked ? { blocked: evaluation.blocked } : {})
      });
      from = index + Math.max(1, needle.length);
    }
  });
  return hits;
}

function toPublicHit(hit: InternalHit): FindHit {
  return {
    blockId: hit.blockId,
    kind: hit.kind,
    path: hit.path,
    start: hit.start,
    end: hit.end,
    text: hit.text,
    replaceable: hit.replaceable,
    ...(hit.blocked ? { blocked: hit.blocked } : {})
  };
}

/**
 * 按块取出可搜索文本。顺序与稿纸一致：标题 / 段落 / 引用 / 列表（深度优先）/ 表格 /
 * 图题 / 公式 latex / 注释。
 */
export function collectSearchableSegments(
  manuscript: ManuscriptFile,
  options: FindOptions = {}
): FindSegment[] {
  return collectMutableSegments(manuscript, normalizeOptions(options)).map((segment) => ({
    blockId: segment.blockId,
    kind: segment.kind,
    path: pathForHit(segment),
    text: segment.text
  }));
}

/** 在稿件里查找 query 的全部命中（包含不可替换的只读命中）。 */
export function findInManuscript(
  manuscript: ManuscriptFile,
  query: string,
  options: FindOptions = {}
): FindHit[] {
  const normalized = normalizeOptions(options);
  const segments = collectMutableSegments(manuscript, normalized);
  return findHitsInSegments(segments, query, normalized.caseSensitive).map(toPublicHit);
}

interface SegmentEdits {
  replaced: number;
  spanned: number;
}

/**
 * 对单个片段应用命中。替换文字写入每个命中覆盖的第一个可写节点，跨节点命中的其余
 * 节点只删除被覆盖的字符，因此各节点原有的 marks 不会丢。
 */
function applyToSegment(segment: MutableSegment, hits: readonly InternalHit[], replacement: string): SegmentEdits {
  if (segment.nodes === null) {
    if (!segment.setWholeText || hits.length === 0) return { replaced: 0, spanned: 0 };
    let value = segment.text;
    // 倒序替换，前面的命中偏移量不受影响。
    for (const hit of [...hits].sort((left, right) => right.start - left.start)) {
      value = value.slice(0, hit.start) + replacement + value.slice(hit.end);
    }
    segment.setWholeText(value);
    return { replaced: hits.length, spanned: 0 };
  }

  const editsByPiece = new Map<number, Array<{ start: number; end: number; insert: string }>>();
  let spanned = 0;
  let applied = 0;
  for (const hit of hits) {
    const overlapped: number[] = [];
    segment.pieces.forEach((piece, pieceIndex) => {
      if (piece.text.length === 0) return;
      if (piece.start < hit.end && piece.start + piece.text.length > hit.start) overlapped.push(pieceIndex);
    });
    if (overlapped.length === 0) continue;
    applied += 1;
    if (overlapped.length > 1) spanned += 1;
    overlapped.forEach((pieceIndex, order) => {
      const piece = segment.pieces[pieceIndex];
      if (!piece) return;
      const list = editsByPiece.get(pieceIndex) ?? [];
      list.push({
        start: Math.max(hit.start, piece.start) - piece.start,
        end: Math.min(hit.end, piece.start + piece.text.length) - piece.start,
        insert: order === 0 ? replacement : ''
      });
      editsByPiece.set(pieceIndex, list);
    });
  }

  for (const [pieceIndex, edits] of editsByPiece) {
    const piece = segment.pieces[pieceIndex];
    if (!piece?.setText) continue;
    edits.sort((left, right) => left.start - right.start);
    let cursor = 0;
    let nextText = '';
    for (const edit of edits) {
      if (edit.start < cursor) continue;
      nextText += piece.text.slice(cursor, edit.start) + edit.insert;
      cursor = edit.end;
    }
    nextText += piece.text.slice(cursor);
    piece.setText(nextText);
    piece.text = nextText;
  }

  // 被替换清空的 text / link 节点不再保留，避免留下空壳节点；inlineMath 保留结构。
  const removable: number[] = [];
  for (const piece of segment.pieces) {
    if (piece.text.length > 0 || piece.originalLength === 0) continue;
    const node = segment.nodes[piece.nodeIndex];
    if (node && (node.type === 'text' || node.type === 'link')) removable.push(piece.nodeIndex);
  }
  removable.sort((left, right) => right - left);
  for (const nodeIndex of removable) segment.nodes.splice(nodeIndex, 1);
  return { replaced: applied, spanned };
}

/**
 * 在稿件里替换 query。
 *
 * - scope='all'（默认）：替换全部可替换命中，只读命中按原因计入 skippedReadonly /
 *   skippedAtomic。
 * - scope='one'：只处理 hitIndex 指定的一处；如果那一处只读，则不做任何修改并在统计
 *   里跳过它（不会顺手替换下一处）。
 * - 跨多个文本节点的命中会执行替换：替换文字继承命中起始节点的 marks，其余节点保留
 *   各自原有的 marks，只删除被命中覆盖的字符。
 */
export function replaceInManuscript(
  manuscript: ManuscriptFile,
  query: string,
  replacement: string,
  options: ReplaceOptions = {}
): ReplaceResult {
  const normalized = normalizeOptions(options);
  const scope = options.scope ?? 'all';
  const hitIndex = options.hitIndex ?? 0;
  const next = cloneManuscript(manuscript);

  const originalSegments = collectMutableSegments(manuscript, normalized);
  const allHits = findHitsInSegments(originalSegments, query, normalized.caseSensitive);
  const targets = scope === 'one' ? allHits.slice(hitIndex, hitIndex + 1) : allHits;
  const skippedReadonly = targets.filter((hit) => hit.blocked === 'readonly').length;
  const skippedAtomic = targets.filter((hit) => hit.blocked === 'atomic').length;

  const clonedSegments = collectMutableSegments(next, normalized);
  const bySegment = new Map<number, InternalHit[]>();
  for (const hit of targets) {
    if (!hit.replaceable) continue;
    const list = bySegment.get(hit.segmentIndex) ?? [];
    list.push(hit);
    bySegment.set(hit.segmentIndex, list);
  }

  let replaced = 0;
  let spannedNodes = 0;
  for (const [segmentIndex, segmentHits] of bySegment) {
    const segment = clonedSegments[segmentIndex];
    if (!segment) continue;
    const result = applyToSegment(segment, segmentHits, replacement);
    replaced += result.replaced;
    spannedNodes += result.spanned;
  }

  return {
    manuscript: next,
    hits: allHits.map(toPublicHit),
    replaced,
    skippedReadonly,
    skippedAtomic,
    spannedNodes
  };
}
