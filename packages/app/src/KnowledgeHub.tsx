import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import type {
  ArgumentClusterSummary,
  ArgumentRecordStatus,
  ArgumentRecordSummary,
  ArgumentRouteSummary,
  DocumentSummary,
  StructureLibraryOverview,
  StructureReportStatus,
  StructureReportSummary
} from '@studianda/shared';
import { isExtractableDocument } from '@studianda/shared';
import { ArgumentAiBadge } from './argument-ai.js';

/**
 * 知识库跨域视图：总览（两域仪表盘）与总库（以文献为唯一主键的总清单）。
 *
 * 口径（方案 2）：
 * - 顶层「知识库」下，文献结构与论证是并列的两个知识域；
 * - 总览只做跨域计数、覆盖与入口，领域内细节（评分分布、路线验证等）留在各自域；
 * - 总库 = 文献结构记录与论证记录的并集，以文献为唯一主键；每篇文献显示两域状态，
 *   不把写作模型、类型簇、路线等归纳产物混进总库的数据模型。
 */

export type KnowledgeStructureView = 'workbench' | 'reports' | 'pending' | 'models' | 'curation';
export type KnowledgeArgumentView = 'instances' | 'clusters' | 'routes';

export interface RepositoryStructureCell {
  slug: string;
  status: StructureReportStatus;
  articleScore: number | null;
  origin: 'agent' | 'user';
  generatedOn: string;
}

export interface RepositoryArgumentCell {
  status: ArgumentRecordStatus;
  stepCount: number;
  candidateCount: number;
  reviewedCount: number;
  rejectedCount: number;
  updated: string;
}

export interface RepositoryRow {
  key: string;
  documentId: string;
  title: string;
  authors: string;
  year: string;
  /** 是否对应文献库里的一篇文献；false = 库外导入/未关联记录。 */
  inLibrary: boolean;
  /** 两域共用同一准入规则：只拆论文，著作与超过 50 页的文献不适用。 */
  structureEligible: boolean;
  argumentEligible: boolean;
  structure: RepositoryStructureCell | null;
  argument: RepositoryArgumentCell | null;
  /** 最近活动时间戳（毫秒）；用于「最近」排序。 */
  activity: number;
  /** 非文献库行的来源说明。 */
  note: string;
}

export interface KnowledgeCoverage {
  both: number;
  structureOnly: number;
  argumentOnly: number;
  neither: number;
}

const STATUS_LABEL: Record<StructureReportStatus, string> = {
  ok: '生效',
  needs_review: '待审',
  stale: '失效'
};

export const ARGUMENT_STATUS_LABEL: Record<ArgumentRecordStatus, string> = {
  candidate: '待审阅',
  reviewed: '已审阅',
  not_applicable: '不适用'
};

function statusClass(status: string): string {
  if (status === 'needs_review') return ' is-pending';
  if (status === 'stale') return ' is-stale';
  return ' is-ok';
}

function argumentStatusClass(status: ArgumentRecordStatus): string {
  if (status === 'candidate') return ' is-pending';
  if (status === 'reviewed') return ' is-ok';
  return '';
}

function dateValue(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dateText(value: string | undefined): string {
  if (!value) return '';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value.slice(0, 10);
  return new Date(parsed).toISOString().slice(0, 10);
}

function cellOfReport(report: StructureReportSummary): RepositoryStructureCell {
  return {
    slug: report.slug,
    status: report.status,
    articleScore: report.articleScore,
    origin: report.origin,
    generatedOn: report.generatedOn
  };
}

function cellOfArgument(record: ArgumentRecordSummary): RepositoryArgumentCell {
  return {
    status: record.status,
    stepCount: record.stepCount,
    candidateCount: record.candidateCount,
    reviewedCount: record.reviewedCount,
    rejectedCount: record.rejectedCount,
    updated: record.updated
  };
}

/**
 * 组装总库行：文献库每篇文献一行（无论是否处理过）+ 没有对应文献的库外记录各一行。
 * 文献 → 结构记录的对应关系复用 StructureView 已算好的 documentReportMap（含同名导入记录的保守匹配）。
 */
export function buildRepositoryRows(input: {
  documents: DocumentSummary[];
  reports: StructureReportSummary[];
  documentReportMap: Map<string, StructureReportSummary>;
  records: ArgumentRecordSummary[];
}): RepositoryRow[] {
  const { documents, reports, documentReportMap, records } = input;
  const recordByDocument = new Map(records.map((record) => [record.documentId, record]));
  const linkedReportSlugs = new Set<string>();
  const linkedRecordIds = new Set<string>();
  const rows: RepositoryRow[] = [];

  for (const document of documents) {
    const report = documentReportMap.get(document.id) ?? null;
    const record = recordByDocument.get(document.id) ?? null;
    if (report) linkedReportSlugs.add(report.slug);
    if (record) linkedRecordIds.add(document.id);
    const eligible = isExtractableDocument(document);
    rows.push({
      key: `doc:${document.id}`,
      documentId: document.id,
      title: report?.title || record?.title || document.name,
      authors: report?.authors || document.author || '',
      year: report?.year || document.year || '',
      inLibrary: true,
      structureEligible: eligible,
      argumentEligible: eligible,
      structure: report ? cellOfReport(report) : null,
      argument: record ? cellOfArgument(record) : null,
      activity: Math.max(dateValue(report?.generatedOn), dateValue(record?.updated)),
      note: ''
    });
  }

  for (const report of reports) {
    if (linkedReportSlugs.has(report.slug)) continue;
    rows.push({
      key: `report:${report.slug}`,
      documentId: report.documentId,
      title: report.title,
      authors: report.authors,
      year: report.year,
      inLibrary: false,
      structureEligible: false,
      argumentEligible: false,
      structure: cellOfReport(report),
      argument: null,
      activity: dateValue(report.generatedOn),
      note: report.documentId ? '原文已不在文献库' : '库外导入记录，未关联原文'
    });
  }

  for (const record of records) {
    if (linkedRecordIds.has(record.documentId)) continue;
    rows.push({
      key: `argument:${record.documentId}`,
      documentId: record.documentId,
      title: record.title,
      authors: '',
      year: '',
      inLibrary: false,
      structureEligible: false,
      argumentEligible: false,
      structure: null,
      argument: cellOfArgument(record),
      activity: dateValue(record.updated),
      note: '原文已不在文献库'
    });
  }

  return rows;
}

/** 覆盖交叉只统计文献库中的文献；库外记录不混入分母。 */
export function summarizeCoverage(rows: RepositoryRow[]): KnowledgeCoverage {
  const coverage: KnowledgeCoverage = { both: 0, structureOnly: 0, argumentOnly: 0, neither: 0 };
  for (const row of rows) {
    if (!row.inLibrary) continue;
    if (row.structure && row.argument) coverage.both += 1;
    else if (row.structure) coverage.structureOnly += 1;
    else if (row.argument) coverage.argumentOnly += 1;
    else coverage.neither += 1;
  }
  return coverage;
}

export interface KnowledgeOverviewProps {
  documentsCount: number;
  reports: StructureReportSummary[];
  overview?: StructureLibraryOverview;
  modelSeriesCount: number;
  modelVersionCount: number;
  pendingStructureCount: number;
  pendingFailureCount: number;
  argumentRecords: ArgumentRecordSummary[];
  argumentClusters: ArgumentClusterSummary[];
  argumentRoutes: ArgumentRouteSummary[];
  argumentError?: boolean;
  coverage: KnowledgeCoverage;
  onOpenReport: (slug: string) => void;
  onGoStructure: (view: KnowledgeStructureView) => void;
  onGoArgument: (view: KnowledgeArgumentView, documentId?: string) => void;
}

/** 知识库 · 总览：跨两域的覆盖、待审、产出与入口。 */
export function KnowledgeOverview(props: KnowledgeOverviewProps): JSX.Element {
  const {
    documentsCount,
    reports,
    overview,
    modelSeriesCount,
    modelVersionCount,
    pendingStructureCount,
    pendingFailureCount,
    argumentRecords,
    argumentClusters,
    argumentRoutes,
    argumentError,
    coverage
  } = props;

  const reportCounts = useMemo(() => {
    if (overview) return overview.byStatus;
    return {
      ok: reports.filter((report) => report.status === 'ok').length,
      needs_review: reports.filter((report) => report.status === 'needs_review').length,
      stale: reports.filter((report) => report.status === 'stale').length
    };
  }, [overview, reports]);

  const argumentCounts = useMemo(() => {
    const counts: Record<ArgumentRecordStatus, number> = { candidate: 0, reviewed: 0, not_applicable: 0 };
    for (const record of argumentRecords) counts[record.status] += 1;
    return counts;
  }, [argumentRecords]);

  const clusterCounts = useMemo(() => {
    let controlled = 0;
    let candidate = 0;
    let stale = 0;
    for (const cluster of argumentClusters) {
      if (cluster.status === 'reviewed' && !cluster.stale) controlled += 1;
      if (cluster.status === 'candidate') candidate += 1;
      if (cluster.stale) stale += 1;
    }
    return { controlled, candidate, stale, total: argumentClusters.length };
  }, [argumentClusters]);

  const routeCounts = useMemo(() => {
    let published = 0;
    let recommended = 0;
    let candidate = 0;
    let stale = 0;
    for (const route of argumentRoutes) {
      if (route.status === 'reviewed') published += 1;
      if (route.status === 'reviewed' && route.quality === 'recommended') recommended += 1;
      if (route.status === 'candidate') candidate += 1;
      if (route.stale) stale += 1;
    }
    return { published, recommended, candidate, stale, total: argumentRoutes.length };
  }, [argumentRoutes]);

  const recentReports = useMemo(
    () =>
      [...reports]
        .sort((a, b) => (b.generatedOn || '').localeCompare(a.generatedOn || '') || a.title.localeCompare(b.title, 'zh'))
        .slice(0, 5),
    [reports]
  );

  const recentRecords = useMemo(
    () =>
      [...argumentRecords]
        .sort((a, b) => dateValue(b.updated) - dateValue(a.updated) || a.title.localeCompare(b.title, 'zh'))
        .slice(0, 5),
    [argumentRecords]
  );

  const reportTotal = overview?.reports ?? reports.length;
  const structureCovered = coverage.both + coverage.structureOnly;
  const argumentCovered = coverage.both + coverage.argumentOnly;

  return (
    <div className="kr-structure__body is-single kr-structure__overview kr-knowledge__overview">
      <section className="kr-structure__hero kr-knowledge__hero">
        <div className="kr-structure__hero-copy">
          <h2>同一批文献，两副镜子</h2>
          <p>
            文献结构看「这篇论文在什么位置完成什么写作任务」，论证看「推理由哪些环节组成、能沿哪条路线成立」。
            两者共享同一批文献与原文锚点，各自拆解、审阅与归纳；未通过审阅的候选不会进入检索与归纳。
            两域都只拆论文，自动排除著作与超过 50 页的文献。
          </p>
        </div>
        <div className="kr-knowledge__hero-actions">
          <button type="button" className="kr-structure__btn is-primary" onClick={() => props.onGoStructure('workbench')}>
            开始文献结构拆解
          </button>
          <button type="button" className="kr-structure__btn" onClick={() => props.onGoArgument('instances')}>
            查看论证实例
          </button>
        </div>
      </section>

      <div className="kr-structure__stats kr-knowledge__stats">
        <div className="kr-structure__stat">
          <span>文献</span>
          <strong>{documentsCount}</strong>
          <small>
            文献结构已有记录 {structureCovered} 篇 · 论证已有记录 {argumentCovered} 篇
          </small>
        </div>
        <div className="kr-structure__stat">
          <span>文献结构</span>
          <strong>{reportTotal}</strong>
          <small>
            生效 {reportCounts.ok} · 待审 {reportCounts.needs_review} · 失效 {reportCounts.stale} · 写作模型{' '}
            {modelSeriesCount} 组（{modelVersionCount} 个版本）
          </small>
        </div>
        <div className="kr-structure__stat">
          <span>论证实例</span>
          <strong>{argumentRecords.length}</strong>
          <small>
            待审阅 {argumentCounts.candidate} · 已审阅 {argumentCounts.reviewed} · 不适用{' '}
            {argumentCounts.not_applicable} · 路线 {routeCounts.total} 条
          </small>
        </div>
        <div className="kr-structure__stat">
          <span>待审与待办</span>
          <strong>{pendingStructureCount + argumentCounts.candidate}</strong>
          <small>
            文献结构 {pendingStructureCount}（含失败待办 {pendingFailureCount}）· 论证实例待审阅{' '}
            {argumentCounts.candidate}；论证另有类型候选 {clusterCounts.candidate}、路线候选 {routeCounts.candidate}
          </small>
        </div>
      </div>

      <section className="kr-structure__panel is-plain kr-knowledge__coverage" aria-label="两域覆盖交叉">
        <div className="kr-structure__panel-head">
          <h2>两域覆盖交叉</h2>
          <span className="kr-structure__row-meta">文献库 {documentsCount} 篇为分母；库外导入记录不计入</span>
        </div>
        <ul className="kr-knowledge__coverage-list">
          <li>
            <strong>{coverage.both}</strong>
            <span>两域都有记录</span>
          </li>
          <li>
            <strong>{coverage.structureOnly}</strong>
            <span>仅文献结构</span>
          </li>
          <li>
            <strong>{coverage.argumentOnly}</strong>
            <span>仅论证</span>
          </li>
          <li>
            <strong>{coverage.neither}</strong>
            <span>两域都未处理</span>
          </li>
        </ul>
      </section>

      <div className="kr-knowledge__columns">
        <section className="kr-structure__panel is-boxed kr-knowledge__domain" aria-label="文献结构概要">
          <div className="kr-structure__panel-head">
            <h2>文献结构</h2>
            <span className="kr-structure__row-meta">
              {reportTotal} 篇记录 · 模型 {modelSeriesCount} 组
            </span>
          </div>
          <p className="kr-structure__field-note">
            逐篇拆解论文的写作结构，记录每个位置完成什么任务并给出原文锚点；再按类型与标签归纳写作模型。
          </p>
          <p className="kr-knowledge__facts">
            生效 {reportCounts.ok} 篇 · 待审 {reportCounts.needs_review} 篇 · 失效 {reportCounts.stale} 篇 · 待审与失败待办{' '}
            {pendingStructureCount} 条
          </p>
          <h3 className="kr-argument__h3">最近拆解</h3>
          {recentReports.length === 0 ? (
            <p className="kr-structure__empty">还没有文献结构记录。到「拆解台」选一篇论文开始拆解。</p>
          ) : (
            <ul className="kr-structure__mini-list kr-knowledge__recent" aria-label="最近拆解的文献">
              {recentReports.map((report) => (
                <li key={report.slug}>
                  <button type="button" className="kr-structure__row" onClick={() => props.onOpenReport(report.slug)}>
                    <span className="kr-structure__row-title">{report.title}</span>
                    <span className="kr-structure__badge">
                      评分 {report.articleScore === null ? '未评' : report.articleScore}
                    </span>
                    {report.origin === 'agent' ? <span className="kr-structure__badge is-ai">AI</span> : null}
                    <span className={`kr-structure__badge${statusClass(report.status)}`}>
                      {STATUS_LABEL[report.status] ?? report.status}
                    </span>
                    <span className="kr-structure__row-meta">{dateText(report.generatedOn)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="kr-knowledge__panel-actions">
            <button type="button" className="kr-structure__link" onClick={() => props.onGoStructure('workbench')}>
              去拆解台
            </button>
            <button type="button" className="kr-structure__link" onClick={() => props.onGoStructure('reports')}>
              全部拆解记录
            </button>
            <button type="button" className="kr-structure__link" onClick={() => props.onGoStructure('pending')}>
              待审与失败待办
            </button>
            <button type="button" className="kr-structure__link" onClick={() => props.onGoStructure('models')}>
              写作模型
            </button>
          </div>
        </section>

        <section className="kr-structure__panel is-boxed kr-knowledge__domain" aria-label="论证概要">
          <div className="kr-structure__panel-head">
            <h2>论证</h2>
            <ArgumentAiBadge title="论证实例、类型簇与路线由 AI 模型生成" />
            <span className="kr-structure__row-meta">
              实例 {argumentRecords.length} 篇 · 类型簇 {clusterCounts.total} 个 · 路线 {routeCounts.total} 条
            </span>
          </div>
          <p className="kr-structure__field-note">
            把论文拆成锚定原文的论证环节并逐条审阅；从已审阅环节归纳类型簇，再从受控类型簇归纳论证路线。实例、类型簇与路线均为 AI 生成/归纳，仅供在应用内阅读，不提供导出或复制。
          </p>
          {argumentError ? (
            <p className="kr-structure__empty" role="alert">
              论证数据读取失败；进入「论证」页面可重试。
            </p>
          ) : null}
          <p className="kr-knowledge__facts">
            实例：待审阅 {argumentCounts.candidate} · 已审阅 {argumentCounts.reviewed} · 不适用 {argumentCounts.not_applicable}
            <br />
            类型簇：受控 {clusterCounts.controlled} · 候选 {clusterCounts.candidate}
            {clusterCounts.stale > 0 ? ` · 失效 ${clusterCounts.stale}` : ''}
            <br />
            路线：已发布 {routeCounts.published}（其中标记可推荐 {routeCounts.recommended}）· 候选 {routeCounts.candidate}
            {routeCounts.stale > 0 ? ` · 失效 ${routeCounts.stale}` : ''}
          </p>
          <h3 className="kr-argument__h3">最近更新的论证记录</h3>
          {recentRecords.length === 0 ? (
            <p className="kr-structure__empty">还没有论证记录。进入「论证」→「实例」选一篇论文开始拆解。</p>
          ) : (
            <ul className="kr-structure__mini-list kr-knowledge__recent" aria-label="最近更新的论证记录">
              {recentRecords.map((record) => (
                <li key={record.documentId}>
                  <button
                    type="button"
                    className="kr-structure__row"
                    onClick={() => props.onGoArgument('instances', record.documentId)}
                  >
                    <span className="kr-structure__row-title">{record.title}</span>
                    <ArgumentAiBadge title="该记录由 AI 模型拆解生成" />
                    <span className={`kr-structure__badge${argumentStatusClass(record.status)}`}>
                      {ARGUMENT_STATUS_LABEL[record.status] ?? record.status}
                    </span>
                    <span className="kr-structure__row-meta">
                      {record.reviewedCount + record.rejectedCount}/{record.stepCount} 已处理 · {dateText(record.updated)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="kr-knowledge__panel-actions">
            <button type="button" className="kr-structure__link" onClick={() => props.onGoArgument('instances')}>
              论证实例
            </button>
            <button type="button" className="kr-structure__link" onClick={() => props.onGoArgument('clusters')}>
              类型簇
            </button>
            <button type="button" className="kr-structure__link" onClick={() => props.onGoArgument('routes')}>
              论证路线
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

type RepositoryFilter = 'all' | 'both' | 'structure' | 'argument' | 'none';

export interface KnowledgeRepositoryProps {
  rows: RepositoryRow[];
  onOpenReport: (slug: string) => void;
  onGoStructureExtract: (documentId: string) => void;
  onOpenArgument: (documentId: string) => void;
}

/** 知识库 · 总库：文献总清单，每篇显示文献结构与论证两个状态位与对应入口。 */
export function KnowledgeRepository(props: KnowledgeRepositoryProps): JSX.Element {
  const { rows } = props;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<RepositoryFilter>('all');
  const [sort, setSort] = useState<'recent' | 'title'>('recent');

  const filteredRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matched = rows.filter((row) => {
      if (filter === 'both' && !(row.structure && row.argument)) return false;
      if (filter === 'structure' && !(row.structure && !row.argument)) return false;
      if (filter === 'argument' && !(!row.structure && row.argument)) return false;
      if (filter === 'none' && (row.structure || row.argument)) return false;
      if (!needle) return true;
      return `${row.title} ${row.authors} ${row.year} ${row.note}`.toLowerCase().includes(needle);
    });
    return matched.sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title, 'zh');
      return b.activity - a.activity || a.title.localeCompare(b.title, 'zh');
    });
  }, [filter, query, rows, sort]);

  const inLibraryCount = rows.filter((row) => row.inLibrary).length;
  const otherCount = rows.length - inLibraryCount;

  return (
    <div className="kr-structure__body is-single kr-knowledge__repository">
      <div className="kr-structure__toolbar kr-knowledge__toolbar">
        <input
          className="kr-structure__input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="筛选标题 / 作者 / 年份"
          aria-label="搜索总库"
        />
        <select
          className="kr-structure__select is-compact"
          value={filter}
          onChange={(event) => setFilter(event.target.value as RepositoryFilter)}
          aria-label="按两域覆盖筛选"
        >
          <option value="all">全部文献与记录</option>
          <option value="both">两域都有记录</option>
          <option value="structure">仅文献结构</option>
          <option value="argument">仅论证</option>
          <option value="none">两域都未处理</option>
        </select>
        <select
          className="kr-structure__select is-compact"
          value={sort}
          onChange={(event) => setSort(event.target.value as 'recent' | 'title')}
          aria-label="总库排序"
        >
          <option value="recent">最近活动</option>
          <option value="title">标题</option>
        </select>
        <span className="kr-structure__row-meta kr-knowledge__count">
          文献 {inLibraryCount} 篇{otherCount > 0 ? ` · 库外记录 ${otherCount} 条` : ''}
          {filteredRows.length !== rows.length ? ` · 当前显示 ${filteredRows.length} 条` : ''}
        </span>
      </div>
      <p className="kr-structure__field-note">
        总库以文献为唯一主键，只列两域的处理状态与入口；写作模型、类型簇、路线等归纳产物留在各自的域里。
        两域都只拆论文：自动排除著作与超过 50 页的文献（显示为「不适用」），已有对应记录的论文可直接查看。
      </p>
      <ul className="kr-structure__list kr-knowledge__repo-list" aria-label="文献总库">
        {filteredRows.length === 0 ? (
          <li className="kr-structure__empty">
            {rows.length === 0 ? '文献库还没有文献，也没有拆解记录。' : '没有符合筛选条件的文献。'}
          </li>
        ) : null}
        {filteredRows.map((row) => {
          const structureBadge = row.structure
            ? { text: STATUS_LABEL[row.structure.status] ?? row.structure.status, cls: statusClass(row.structure.status) }
            : { text: row.structureEligible ? '未拆' : '不适用', cls: '' };
          const argumentBadge = row.argument
            ? { text: ARGUMENT_STATUS_LABEL[row.argument.status] ?? row.argument.status, cls: argumentStatusClass(row.argument.status) }
            : { text: row.argumentEligible ? '未拆' : '不适用', cls: '' };
          const canExtractStructure = row.inLibrary && row.structureEligible && !row.structure;
          const canExtractArgument = row.inLibrary && row.argumentEligible && !row.argument;
          return (
            <li key={row.key} className="kr-knowledge__repo-row">
              <div className="kr-knowledge__repo-main">
                <span className="kr-knowledge__repo-title">{row.title}</span>
                <span className="kr-knowledge__repo-meta">
                  {[row.authors, row.year, row.note].filter(Boolean).join(' · ') || '—'}
                </span>
              </div>
              <div className="kr-knowledge__repo-domain">
                <span className="kr-knowledge__repo-domain-label">文献结构</span>
                <span className={`kr-structure__badge${structureBadge.cls}`}>{structureBadge.text}</span>
                {row.structure ? (
                  <span className="kr-knowledge__repo-meta">
                    {row.structure.articleScore !== null ? `评分 ${row.structure.articleScore} · ` : ''}
                    {dateText(row.structure.generatedOn)}
                  </span>
                ) : null}
              </div>
              <div className="kr-knowledge__repo-domain">
                <span className="kr-knowledge__repo-domain-label">论证</span>
                <span className={`kr-structure__badge${argumentBadge.cls}`}>{argumentBadge.text}</span>
                {row.argument ? (
                  <span className="kr-knowledge__repo-meta">
                    {row.argument.reviewedCount}/{row.argument.stepCount} 环节通过
                    {row.argument.candidateCount > 0 ? ` · ${row.argument.candidateCount} 待审` : ''}
                  </span>
                ) : null}
              </div>
              <div className="kr-knowledge__repo-actions">
                {row.structure ? (
                  <button
                    type="button"
                    className="kr-structure__link"
                    onClick={() => props.onOpenReport(row.structure!.slug)}
                  >
                    查看文献结构
                  </button>
                ) : canExtractStructure ? (
                  <button
                    type="button"
                    className="kr-structure__link"
                    onClick={() => props.onGoStructureExtract(row.documentId)}
                  >
                    去拆文献结构
                  </button>
                ) : null}
                {row.argument ? (
                  <button
                    type="button"
                    className="kr-structure__link"
                    onClick={() => props.onOpenArgument(row.documentId)}
                  >
                    查看论证
                  </button>
                ) : canExtractArgument ? (
                  <button
                    type="button"
                    className="kr-structure__link"
                    onClick={() => props.onOpenArgument(row.documentId)}
                  >
                    去拆论证
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
