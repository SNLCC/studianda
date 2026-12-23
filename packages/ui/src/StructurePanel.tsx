import { useMemo, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import type {
  ContentBlock,
  ContentBlockKind,
  DocumentBlocks,
  StructurePinRecord
} from '@studianda/shared';
import { getAppPortalRoot } from './portal-root.js';

/**
 * 结构 / 内容块浏览器（阅读器弹层）。
 *
 * 数据来自 `GET /documents/:id/blocks`：章节树 + 按阅读顺序切好的内容块。
 * 用途是"看清这篇文献由哪些章节/段落/图表/公式/脚注/参考文献组成"，
 * 点任意条目跳到对应页；不修改原文、不写回任何数据。
 */

const KIND_LABELS: Record<ContentBlockKind, string> = {
  heading: '标题',
  paragraph: '正文',
  list: '列表',
  caption: '题注',
  table: '表格',
  formula: '公式',
  footnote: '脚注',
  reference: '参考文献'
};

const SECTION_KIND_LABELS: Record<string, string> = {
  front: '前置',
  body: '正文',
  abstract: '摘要',
  references: '参考文献',
  appendix: '附录'
};

const KIND_FILTERS: Array<{ value: ContentBlockKind | 'all'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'heading', label: '标题' },
  { value: 'paragraph', label: '正文' },
  { value: 'list', label: '列表' },
  { value: 'caption', label: '题注' },
  { value: 'table', label: '表格' },
  { value: 'formula', label: '公式' },
  { value: 'footnote', label: '脚注' },
  { value: 'reference', label: '参考文献' }
];

export interface StructurePanelProps {
  data?: DocumentBlocks | null;
  loading?: boolean;
  error?: string | null;
  currentPage: number;
  onOpenPage(page: number): void;
  /** 点内容块：带上块在页内的 bbox（0–1），让阅读器直接高亮该段，而不是只翻页。 */
  onOpenBlock?(
    page: number,
    bbox: [number, number, number, number],
    quote?: string
  ): void;
  /** 切到「页面与目录」面板；目录与结构互相跳转用。 */
  onOpenOutline?(): void;
  /** 点检索命中：跳页并按命中行定位高亮。 */
  onOpenHit?(
    page: number,
    quote: string,
    bbox?: [number, number, number, number]
  ): void;
  /** 当前文献的结构修正（settings overlay）。 */
  pins?: StructurePinRecord[];
  onPinSection?(action: 'end' | 'merge', sectionStart: number, endPage?: number): void;
  onClearPins?(): void;
  onClose(): void;
  /** 嵌入阅读器侧栏（导航与结构）时：不要遮罩/标题/关闭按钮，只渲染内容。 */
  embedded?: boolean;
  /** 嵌入时的初始视图。 */
  initialTab?: 'sections' | 'blocks';
  /** 嵌入时的 portal 容器；缺省仍挂到应用根节点。 */
  portalTarget?: HTMLElement | null;
}

/** 检索词高亮：大小写不敏感，按首次/后续出现切段。 */
function highlightText(text: string, query: string): Array<string | JSX.Element> {
  const keyword = query.trim();
  if (!keyword) return [text];
  const lower = text.toLowerCase();
  const needle = keyword.toLowerCase();
  const parts: Array<string | JSX.Element> = [];
  let cursor = 0;
  let at = lower.indexOf(needle);
  while (at >= 0) {
    if (at > cursor) parts.push(text.slice(cursor, at));
    parts.push(
      <mark className="kr-structure__mark" key={`${at}-${parts.length}`}>
        {text.slice(at, at + keyword.length)}
      </mark>
    );
    cursor = at + keyword.length;
    at = lower.indexOf(needle, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}
/** 取命中词附近的原文片段，确保定位到块内那一处而不是页面更早的同词。 */
function quoteAround(text: string, query: string, radius = 40): string {
  const keyword = query.trim();
  if (!keyword) return '';
  const at = text.toLowerCase().indexOf(keyword.toLowerCase());
  if (at < 0) return text.slice(0, 80).trim();
  const start = Math.max(0, at - radius);
  const end = Math.min(text.length, at + keyword.length + radius);
  return text.slice(start, end).trim();
}
export function StructurePanel({
  data,
  loading = false,
  error = null,
  currentPage,
  onOpenPage,
  onOpenBlock,
  onOpenOutline,
  onOpenHit,
  pins = [],
  onPinSection,
  onClearPins,
  onClose,
  embedded = false,
  initialTab = 'sections',
  portalTarget = null
}: StructurePanelProps): JSX.Element {
  const [tab, setTab] = useState<'sections' | 'blocks'>(initialTab);
  const [kind, setKind] = useState<ContentBlockKind | 'all'>('all');
  const [scope, setScope] = useState<'all' | 'heading' | 'paragraph'>('all');
  const [query, setQuery] = useState('');

  const blocks = useMemo(() => {
    if (!data) return [];
    const keyword = query.trim().toLowerCase();
    const matched = data.blocks.filter(
      (block) =>
        (kind === 'all' || block.kind === kind) &&
        (scope === 'all' || block.kind === scope) &&
        (keyword === '' || block.text.toLowerCase().includes(keyword))
    );
    if (!keyword) return matched;
    // 检索按相关度排序：命中次数 + 标题块加成，其次按页码；结果仍可跳转并高亮块区域。
    const score = (block: (typeof matched)[number]): number => {
      const text = block.text.toLowerCase();
      let count = 0;
      let at = text.indexOf(keyword);
      while (at >= 0) {
        count += 1;
        at = text.indexOf(keyword, at + keyword.length);
      }
      return count + (block.kind === 'heading' ? 2 : 0);
    };
    return [...matched].sort(
      (left, right) =>
        score(right) - score(left) ||
        left.page - right.page ||
        left.bbox[1] - right.bbox[1]
    );
  }, [data, kind, scope, query]);

  // 章节/目录统一成同一结构再渲染：结构索引可用就用它（目录已与版面章节对齐），否则退回版面章节。
  const sectionEntries = useMemo(() => {
    if (!data) return [];
    if (data.index && data.index.entries.length > 0) {
      return data.index.entries.map((entry) => ({
        id: entry.id,
        title: entry.title,
        level: entry.level,
        pageStart: entry.pageStart,
        pageEnd: entry.pageEnd,
        source: entry.source,
        confidence: entry.confidence,
        status: entry.status
      }));
    }
    return data.sections.map((section) => ({
      id: `s:${section.index}`,
      title: section.title || '（前置部分）',
      level: section.level,
      pageStart: section.pageStart,
      pageEnd: section.pageEnd,
      source: section.origin === 'outline' ? ('outline' as const) : ('heading' as const),
      confidence: 1,
      status: undefined
    }));
  }, [data]);
  const sectionTitleOf = (index: number): string => {
    if (index < 0) return '前置部分';
    const section = data?.sections.find((item) => item.index === index);
    return section?.title || '未识别章节';
  };

  // 检索结果按章节分组：同一节的命中放在一起，先看标题再展开正文，比一长串平铺结果好定位。
  const groupedBlocks = useMemo(() => {
    const groups: Array<{ section: number; title: string; blocks: ContentBlock[] }> = [];
    const bySection = new Map<number, { section: number; title: string; blocks: ContentBlock[] }>();
    for (const block of blocks.slice(0, 500)) {
      let group = bySection.get(block.section);
      if (!group) {
        group = { section: block.section, title: sectionTitleOf(block.section), blocks: [] };
        bySection.set(block.section, group);
        groups.push(group);
      }
      group.blocks.push(block);
    }
    return groups;
  }, [blocks, data]);

  const visibleSections = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return sectionEntries;
    return sectionEntries.filter((entry) => entry.title.toLowerCase().includes(keyword));
  }, [query, sectionEntries]);

  const currentSectionEntry = sectionEntries.find(
    (entry) => currentPage >= entry.pageStart && currentPage <= entry.pageEnd
  );
  const pinnedStarts = new Set(pins.map((pin) => pin.sectionStart));

  const currentSectionIndex =
    data?.sections.find(
      (section) => currentPage >= section.pageStart && currentPage <= section.pageEnd
    )?.index ?? -1;

  return createPortal(
    <div className="kr-root">
      <div
        className={`kr-structure-overlay${embedded ? ' is-embedded' : ''}`}
        role={embedded ? undefined : 'dialog'}
        aria-modal={embedded ? undefined : true}
        aria-label="结构与内容块"
        onClick={(event) => {
          if (!embedded && event.target === event.currentTarget) onClose();
        }}
      >
        <div className="kr-structure" onClick={(event) => event.stopPropagation()}>
          <header className="kr-structure__head">
            <div>
              <h2>结构与内容块</h2>
              <p>
                {data
                  ? `${sectionEntries.length} 个章节/目录条目 · ${data.stats.blocks} 个内容块 · ${data.stats.pages} 页` +
                    (data.index
                      ? ` · 已核实 ${data.index.stats.verified ?? 0}/${sectionEntries.length}` +
                        (data.index.anomalies && data.index.anomalies.length > 0
                          ? ` · ${data.index.anomalies.length} 处异常`
                          : '')
                      : '') +
                    (data.index && data.index.offset !== null
                      ? ` · 目录页码偏移 ${data.index.offset > 0 ? '+' : ''}${data.index.offset}`
                      : '')
                  : '正在读取版面结构…'}
              </p>
            </div>
            <div className="kr-structure__head-actions">
              {onOpenOutline ? (
                <button type="button" className="kr-secondary" onClick={onOpenOutline}>
                  在目录中查看
                </button>
              ) : null}
              <button type="button" className="kr-secondary" onClick={onClose}>
                关闭
              </button>
            </div>
          </header>

          <div className="kr-structure__tabs" role="tablist" aria-label="结构与内容块视图">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'sections'}
              className={tab === 'sections' ? 'is-active' : ''}
              onClick={() => setTab('sections')}
            >
              章节
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'blocks'}
              className={tab === 'blocks' ? 'is-active' : ''}
              onClick={() => setTab('blocks')}
            >
              内容块
            </button>
          </div>

          {error ? (
            <p className="kr-page-error" role="alert">
              {error}
            </p>
          ) : null}
          {loading && !data ? <p className="kr-structure__hint">正在读取版面结构…</p> : null}

          <div className="kr-structure__body">
            {tab === 'sections' ? (
              <>
                <div className="kr-structure__filters">
                  <input
                    type="search"
                    value={query}
                    placeholder="检索章节标题…"
                    aria-label="检索章节标题"
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                {onPinSection && currentSectionEntry ? (
                  <div className="kr-structure__pin">
                    <span>
                      当前节：{currentSectionEntry.title} · 第 {currentSectionEntry.pageStart}
                      {currentSectionEntry.pageEnd > currentSectionEntry.pageStart
                        ? `–${currentSectionEntry.pageEnd}`
                        : ''}{' '}
                      页
                    </span>
                    <span className="kr-structure__pin-actions">
                      <button
                        type="button"
                        onClick={() =>
                          onPinSection('end', currentSectionEntry.pageStart, currentPage)
                        }
                        disabled={currentPage <= currentSectionEntry.pageStart}
                        title="把这一节的结束页改到当前页"
                      >
                        本节到此为止
                      </button>
                      <button
                        type="button"
                        onClick={() => onPinSection('merge', currentSectionEntry.pageStart)}
                        disabled={currentSectionEntry.pageStart <= 1}
                        title="把这一节并到上一节"
                      >
                        合并到上一节
                      </button>
                      {pins.length > 0 && onClearPins ? (
                        <button type="button" onClick={onClearPins}>
                          恢复自动结构
                        </button>
                      ) : null}
                    </span>
                  </div>
                ) : null}

                {data?.index?.anomalies && data.index.anomalies.length > 0 ? (
                  <details className="kr-structure__anomalies">
                    <summary>结构诊断：{data.index.anomalies.length} 条</summary>
                    <ul>
                      {data.index.anomalies.slice(0, 20).map((anomaly, index) => (
                        <li key={`${anomaly.code}-${index}`}>{anomaly.message}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {visibleSections.length > 0 ? (
                  <ul className="kr-structure__sections">
                    {visibleSections.map((entry) => (
                      <li key={entry.id}>
                        <button
                          type="button"
                          className={
                            currentPage >= entry.pageStart && currentPage <= entry.pageEnd
                              ? 'is-current'
                              : ''
                          }
                          onClick={() => onOpenPage(entry.pageStart)}
                          title={`跳到第 ${entry.pageStart} 页`}
                        >
                          <span className="kr-structure__section-title">
                            {'　'.repeat(Math.max(0, Math.min(3, entry.level - 1)))}
                            {entry.title}
                          </span>
                          <span className="kr-structure__section-meta">
                            {entry.source === 'toc'
                              ? '目录'
                              : entry.source === 'outline'
                                ? 'PDF 书签'
                                : '版面识别'}
                            {pinnedStarts.has(entry.pageStart) ? '（已手动修正）' : ''}
                            {(entry.status === 'needs_review' ||
                            (entry.status === undefined && entry.confidence < 0.6))
                              ? '（待核对，不用于裁范围）'
                              : ''}{' '}
                            · 第 {entry.pageStart}
                            {entry.pageEnd > entry.pageStart ? `–${entry.pageEnd}` : ''} 页
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="kr-structure__hint">
                    {data ? '没有符合条件或没有识别到章节；可以切到「内容块」查看段落。' : '正在读取版面结构…'}
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="kr-structure__filters">
                  <div className="kr-structure__kinds" role="group" aria-label="内容块类型">
                    {KIND_FILTERS.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        className={kind === item.value ? 'is-active' : ''}
                        onClick={() => setKind(item.value)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <div className="kr-structure__scope" role="group" aria-label="检索范围">
                    {(['all', 'heading', 'paragraph'] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={scope === value ? 'is-active' : ''}
                        onClick={() => setScope(value)}
                      >
                        {value === 'all' ? '全部' : value === 'heading' ? '只看标题' : '只看正文'}
                      </button>
                    ))}
                  </div>
                  <input
                    type="search"
                    value={query}
                    placeholder="筛选块文字…"
                    aria-label="检索内容块文字"
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <span className="kr-structure__count">共 {blocks.length} 条</span>
                </div>
                {blocks.length === 0 ? (
                  <p className="kr-structure__hint">
                    {data ? '没有符合条件的内容块。' : '正在读取版面结构…'}
                  </p>
                ) : (
                  <div className="kr-structure__groups">
                    {groupedBlocks.map((group) => (
                      <section className="kr-structure__group" key={`${group.section}`}>
                        <h5 className="kr-structure__group-title">
                          {group.title} · {group.blocks.length} 条
                        </h5>
                        <ol className="kr-structure__blocks">
                          {group.blocks.map((block) => (
                            <li key={block.id}>
                              <button
                                type="button"
                                className={block.page === currentPage ? 'is-current' : ''}
                                onClick={() => {
                                  if (onOpenBlock)
                                    onOpenBlock(block.page, block.bbox, query.trim());
                                  else onOpenPage(block.page);
                                }}
                                title={`跳到第 ${block.page} 页并高亮这一段`}
                              >
                                <span className={`kr-structure__kind is-${block.kind}`}>
                                  {KIND_LABELS[block.kind] ?? block.kind}
                                </span>
                                <span className="kr-structure__block-text">
                                  {highlightText(
                                    query.trim()
                                      ? quoteAround(block.text || '（空块）', query, 70)
                                      : block.text || '（空块）',
                                    query
                                  )}
                                </span>
                                <span className="kr-structure__block-meta">第 {block.page} 页</span>
                              </button>
                            </li>
                          ))}
                        </ol>
                      </section>
                    ))}
                  </div>
                )}
                {blocks.length > 500 ? (
                  <p className="kr-structure__hint">
                    仅显示前 500 个内容块；用类型/文字筛选可继续缩小范围。
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    portalTarget ?? getAppPortalRoot()
  );
}
