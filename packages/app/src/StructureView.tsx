import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import { MarkdownContent, onHostKeyDown } from '@studianda/ui';
import { isExtractableDocument } from '@studianda/shared';
import { ArgumentView } from './ArgumentView.js';
import {
  KnowledgeOverview,
  KnowledgeRepository,
  buildRepositoryRows,
  summarizeCoverage
} from './KnowledgeHub.js';
import type { KnowledgeArgumentView, KnowledgeStructureView } from './KnowledgeHub.js';
import type {
  DocumentSummary,
  StructureModelSummary,
  StructureReportStatus,
  StructureReportSummary,
  StructureScoreRow,
  StructureTaskStatus
} from '@studianda/shared';

export interface StructureViewProps {
  api: ApiClient;
  documents: DocumentSummary[];
  /** 打开阅读器到某页（结构库 → 原文回跳）；宿主不提供时不显示入口。 */
  onOpenDocument?: (documentId: string, page?: number) => void;
  /** 学习计时：只在拆解条目（库详情）或写作模型（模型详情）真正显示时上报。 */
  onActiveTargetChange?: (
    target: { kind: 'structure-report' | 'structure-model'; targetId: string } | null
  ) => void;
}

/** 知识库顶层页签：两个跨域视图 + 两个并列知识域。 */
type Tab = 'overview' | 'repository' | 'structure' | 'argument';
/** 文献结构域内子视图（沿用原结构库的五个页签）。 */
type StructureSubview = KnowledgeStructureView;

type ModelSeries = {
  key: string;
  typeName: string;
  kind: 'type' | 'tactic';
  versions: StructureModelSummary[];
  latest: StructureModelSummary;
};

type ModelGroup = {
  key: string;
  name: string;
  kind: 'type' | 'tactic';
  count: number;
  declared: number;
  latest?: StructureModelSummary;
  currentFingerprint: string;
  currentSlugs: string[];
  addedSlugs: string[];
  removedSlugs: string[];
  /** new = 还没生成；stale = 样本集合变了；changed = 样本没变但评分/标签变了；current = 一致；unknown = 旧模型缺元数据。 */
  status: 'new' | 'stale' | 'changed' | 'current' | 'unknown';
};

type TypeSuggestion = {
  target?: string;
  keep?: boolean;
  confidence?: string;
  reason?: string;
  error?: string;
};

type PairSuggestion = {
  a?: string;
  b?: string;
  same?: boolean | string;
  confidence?: string;
  reason?: string;
  error?: string;
};

/**
 * 跨组件卸载保留的进行中任务。StructureView 在切到文献库/写作等页面时会卸载，
 * 仅靠组件 state 会丢失 taskId；服务端队列仍在跑，回到结构库时要能接着轮询。
 */
let activeStructureTask: {
  taskId: string;
  label: string;
  status: StructureTaskStatus;
} | null = null;

const STATUS_LABEL: Record<string, string> = {
  ok: '生效',
  needs_review: '待审',
  stale: '失效'
};

const STAGE_LABEL: Record<string, string> = {
  load: '读取原文',
  infer: '调用模型',
  reduce: '汇总全篇',
  validate: '校验落格',
  commit: '写入结构记录',
  collect: '收集样本',
  done: '完成',
  failed: '失败'
};

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'overview', label: '总览' },
  { key: 'repository', label: '总库' },
  { key: 'structure', label: '文献结构' },
  { key: 'argument', label: '论证' }
];

const STRUCTURE_SUBVIEWS: Array<{ key: StructureSubview; label: string }> = [
  { key: 'workbench', label: '拆解台' },
  { key: 'reports', label: '拆解记录' },
  { key: 'pending', label: '待审' },
  { key: 'models', label: '模型' },
  { key: 'curation', label: '类型与标签' }
];

function statusClass(status: string): string {
  if (status === 'needs_review') return ' is-pending';
  if (status === 'stale') return ' is-stale';
  return ' is-ok';
}

function scoreText(report: StructureReportSummary): string {
  return report.articleScore === null ? '未评分' : String(report.articleScore);
}

/** 文献标题归一：去掉扩展名、书名号、引号、空白与常见标点（与 core 同口径）。 */
function normalizeDocTitle(value: string): string {
  return value
    .replace(/\.[A-Za-z0-9]{1,6}$/u, '')
    .replace(/[《》〈〉「」『』“”‘’"'`\s\-—_·.。，,;；:：()（）\[\]【】]/gu, '')
    .toLowerCase();
}

function normalizeMeta(value: string): string {
  return value.replace(/[\s\p{P}]+/gu, '').toLowerCase();
}

const PLACEHOLDER_LABELS = new Set([
  '无',
  '無',
  '（无）',
  '（無）',
  '(无)',
  '(無)',
  '〔无〕',
  '无标签',
  '未标注',
  '未分类',
  'none',
  'null',
  'undefined',
  'n/a',
  '-',
  '—'
]);

/** 旧库/导入记录里的「（无）」不是标签，不能成为可归纳分组。 */
function isMeaningfulLabel(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (PLACEHOLDER_LABELS.has(trimmed.toLowerCase())) return false;
  return !/^[\s\p{P}]+$/u.test(trimmed);
}

type MappingChain = { path: string[]; terminal: string };

/** 把 A→B、B→C 的映射还原成可读链路；已收敛成单跳时这里只会剩下 A→B。 */
function buildMappingChains(map: Array<{ original: string; current: string }>): MappingChain[] {
  const edges = new Map(map.map((row) => [row.original, row.current]));
  const seen = new Set<string>();
  const chains: MappingChain[] = [];
  for (const original of edges.keys()) {
    const path = [original];
    const visited = new Set([original]);
    let cursor = edges.get(original);
    while (cursor && !visited.has(cursor)) {
      path.push(cursor);
      visited.add(cursor);
      cursor = edges.get(cursor);
    }
    if (path.length <= 1) continue;
    const key = path.join('\u0000');
    if (seen.has(key)) continue;
    seen.add(key);
    chains.push({ path, terminal: path[path.length - 1]! });
  }
  return chains.sort((a, b) => b.path.length - a.path.length || a.path[0]!.localeCompare(b.path[0]!));
}

/** 标题能对上还不够：作者/年份都非空时必须一致，避免同名文献被误判。 */
function metadataCompatible(
  report: StructureReportSummary,
  document: DocumentSummary
): boolean {
  const reportAuthor = normalizeMeta(report.authors ?? '');
  const documentAuthor = normalizeMeta(document.author ?? '');
  if (reportAuthor && documentAuthor && reportAuthor !== documentAuthor) return false;
  const reportYear = (report.year ?? '').trim();
  const documentYear = (document.year ?? '').trim();
  if (reportYear && documentYear && reportYear !== documentYear) return false;
  return true;
}

/** 与 core 的 sampleFingerprint 同算法；只看 slug / 篇级评分 / 标签。 */
function sampleFingerprint(samples: StructureReportSummary[]): string {
  const text = samples
    .map((sample) => `${sample.slug}:${sample.articleScore ?? '-'}:${sample.tags.join('/')}`)
    .join('|');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) | 0;
  }
  return `fp${(hash >>> 0).toString(16)}`;
}

/** 与 core 的 selectTypeSamples / selectTagSamples 同口径：最多 8 篇，按篇级评分降序。 */
function selectGroupSamples(
  reports: StructureReportSummary[],
  group: Pick<ModelGroup, 'kind' | 'name'>,
  map: Array<{ original: string; current: string }>
): StructureReportSummary[] {
  const matched = reports.filter((report) => {
    if (report.status !== 'ok') return false;
    return group.kind === 'type'
      ? currentTypeOf(report, map) === group.name
      : report.tags.includes(group.name);
  });
  const pool =
    group.kind === 'type' && matched.filter((report) => report.articleScore !== null).length >= 2
      ? matched.filter((report) => report.articleScore !== null)
      : matched;
  return [...pool]
    .sort((a, b) => (b.articleScore ?? 0) - (a.articleScore ?? 0))
    .slice(0, 8);
}

function kindLabel(kind: 'type' | 'tactic'): string {
  return kind === 'tactic' ? '战术模型' : '写作模型';
}

function groupStatusLabel(group: ModelGroup): string {
  if (group.status === 'stale') return '样本有变化';
  if (group.status === 'changed') return '评分/标签有变化';
  if (group.status === 'current') return '已是最新';
  if (group.status === 'unknown') return '无法判断样本';
  return group.latest ? '可重新归纳' : '未生成';
}

function groupStatusClass(group: ModelGroup): string {
  if (group.status === 'stale' || group.status === 'changed') return ' is-pending';
  if (group.status === 'current') return ' is-ok';
  if (group.status === 'unknown') return ' is-stale';
  return '';
}

function stageLabel(stage: string): string {
  return STAGE_LABEL[stage] ?? stage;
}

/** 去掉文件头部的 front matter，详情里只给人读正文。 */
function stripFrontMatter(content: string): string {
  const text = content.replace(/^\uFEFF/, '');
  const match = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

/** 按未转义的 | 切表格行（与 core 的解析口径一致）。 */
function splitTableRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    if (char === '\\' && line.charAt(index + 1) === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current);
  if (cells.length > 0 && cells[0]?.trim() === '') cells.shift();
  if (cells.length > 0 && cells[cells.length - 1]?.trim() === '') cells.pop();
  return cells.map((cell) => cell.trim());
}

/** 从篇目正文的三层评分表里取分数与理由，给详情页展示评分依据。 */
function parseScoreRows(content: string): StructureScoreRow[] {
  const lines = content.split(/\r?\n/);
  const rows: StructureScoreRow[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\|\s*层级\s*\|\s*位置\s*\|/.test(lines[index] ?? '')) continue;
    index += 2;
    while (index < lines.length && (lines[index] ?? '').trim().startsWith('|')) {
      const cells = splitTableRow(lines[index] as string);
      index += 1;
      if (cells.length < 4) continue;
      const score = Number(cells[2]);
      if (!Number.isFinite(score) || score <= 0) continue;
      rows.push({ level: cells[0] ?? '', target: cells[1] ?? '', score, rationale: cells[3] ?? '' });
    }
  }
  return rows;
}

/** 篇目宣告的原始类型按合并关系解析成“当前类型”。 */
function currentTypeOf(
  report: Pick<StructureReportSummary, 'newType'>,
  map: Array<{ original: string; current: string }>
): string {
  const original = (report.newType ?? '').trim();
  if (!original) return '';
  return map.find((row) => row.original === original)?.current ?? original;
}

function groupModelSeries(models: StructureModelSummary[]): ModelSeries[] {
  const groups = new Map<string, ModelSeries>();
  for (const model of models) {
    const key = `${model.kind}:${model.typeName}`;
    const entry = groups.get(key);
    if (entry) {
      entry.versions.push(model);
      continue;
    }
    groups.set(key, { key, typeName: model.typeName, kind: model.kind, versions: [model], latest: model });
  }
  const series = [...groups.values()].map((entry) => {
    entry.versions.sort((a, b) => b.version - a.version);
    entry.latest = entry.versions[0] as StructureModelSummary;
    return entry;
  });
  return series.sort(
    (a, b) =>
      (b.latest.generatedOn || '').localeCompare(a.latest.generatedOn || '') ||
      a.typeName.localeCompare(b.typeName)
  );
}

function typeStatusLabel(status: string): string {
  if (status.startsWith('merged:')) return `已并入 ${status.slice('merged:'.length)}`;
  if (status === 'active') return '生效';
  if (status === 'candidate') return '候选';
  if (status === 'rejected') return '已驳回';
  return status;
}

/**
 * 知识库页面（方案 2：两个跨域视图 + 两个并列知识域）。
 *
 * 信息架构：
 * - 总览：文献结构与论证的覆盖、产出、待审与入口（KnowledgeOverview）；
 * - 总库：以文献为唯一主键的总清单，每篇显示两域状态（KnowledgeRepository）；
 * - 文献结构（域内子视图）：
 *   - 拆解台：拆解入口、检索、概况、评分分布与两篇对比；
 *   - 拆解记录：篇目列表 + 详情（评分依据、原文回跳、删除 / 重新拆解）；
 *   - 待审：agent 拆出的候选与失败待办；
 *   - 模型：可归纳分组 + 已生成模型的版本管理；
 *   - 类型与标签：类型裁决、标签合并、合并关系收敛；
 * - 论证：与文献结构并列的领域，实例 / 类型 / 路线由 ArgumentView 承载。
 */
export function StructureView({
  api,
  documents,
  onOpenDocument,
  onActiveTargetChange
}: StructureViewProps) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('overview');
  const [structureTab, setStructureTab] = useState<StructureSubview>('workbench');
  const [argumentFocusDocumentId, setArgumentFocusDocumentId] = useState<string | null>(null);
  const [argumentInitialView, setArgumentInitialView] = useState<KnowledgeArgumentView>('instances');
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [documentId, setDocumentId] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [task, setTask] = useState<StructureTaskStatus | null>(null);
  const [taskLabel, setTaskLabel] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [libraryQuery, setLibraryQuery] = useState('');
  const [libraryStatus, setLibraryStatus] = useState<'all' | StructureReportStatus>('all');
  const [librarySort, setLibrarySort] = useState<'recent' | 'score' | 'title'>('recent');
  const [typeQuery, setTypeQuery] = useState('');
  const [modelFilterQuery, setModelFilterQuery] = useState('');
  const [modelKind, setModelKind] = useState<'all' | 'type' | 'tactic'>('all');
  const [modelsSection, setModelsSection] = useState<'generated' | 'available'>('generated');
  const [groupLimit, setGroupLimit] = useState(24);
  const [curationSection, setCurationSection] = useState<'pending' | 'types' | 'mapping'>('pending');
  const [previewModelId, setPreviewModelId] = useState<string | null>(null);
  const [scoreEditOpen, setScoreEditOpen] = useState(false);
  const [scoreDraft, setScoreDraft] = useState('7');
  const [scoreNoteDraft, setScoreNoteDraft] = useState('');
  const [candidateTargets, setCandidateTargets] = useState<Record<string, string>>({});
  const [pairTargets, setPairTargets] = useState<Record<string, string>>({});
  const [suggestionKey, setSuggestionKey] = useState<string | null>(null);
  const [typeSuggestions, setTypeSuggestions] = useState<Record<string, TypeSuggestion>>({});
  const [pairSuggestions, setPairSuggestions] = useState<Record<string, PairSuggestion>>({});
  const [compareA, setCompareA] = useState('');
  const [compareB, setCompareB] = useState('');
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const resumeTaskRef = useRef(false);

  useEffect(() => () => {
    if (pollTimer.current) clearTimeout(pollTimer.current);
  }, []);

  // 反馈条自动消失；任务进度条是另一个元素，不受影响。
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const overviewQuery = useQuery({
    queryKey: ['structure-overview'],
    queryFn: () => api.structureOverview()
  });
  const reportsQuery = useQuery({
    queryKey: ['structure-reports'],
    queryFn: () => api.listStructureReports()
  });
  const pendingQuery = useQuery({
    queryKey: ['structure-pending'],
    queryFn: () => api.listStructurePending()
  });
  const modelsQuery = useQuery({
    queryKey: ['structure-models'],
    queryFn: () => api.listStructureModels()
  });
  const reportQuery = useQuery({
    queryKey: ['structure-report', selectedSlug],
    queryFn: () => api.getStructureReport(selectedSlug!),
    enabled: Boolean(selectedSlug)
  });
  const compareAQuery = useQuery({
    queryKey: ['structure-report', compareA],
    queryFn: () => api.getStructureReport(compareA),
    enabled: Boolean(compareA)
  });
  const compareBQuery = useQuery({
    queryKey: ['structure-report', compareB],
    queryFn: () => api.getStructureReport(compareB),
    enabled: Boolean(compareB)
  });
  const diffQuery = useQuery({
    queryKey: ['structure-diff', compareA, compareB],
    queryFn: () => api.getStructureDiff(compareA, compareB),
    enabled: Boolean(compareA && compareB)
  });
  const searchQuery = useQuery({
    queryKey: ['structure-search', submittedQuery],
    queryFn: () => api.searchStructure(submittedQuery, { limit: 30 }),
    enabled: submittedQuery.trim().length > 0
  });
  const curationQuery = useQuery({
    queryKey: ['structure-curation'],
    queryFn: () => api.getStructureCuration()
  });
  const modelQuery = useQuery({
    queryKey: ['structure-model', previewModelId],
    queryFn: () => api.getStructureModel(previewModelId!),
    enabled: Boolean(previewModelId)
  });
  // 论证域的只读摘要：与论证页面共用查询键，切过去时命中同一缓存；用于总览与总库的跨域聚合。
  const argumentRecordsQuery = useQuery({
    queryKey: ['argument-records'],
    queryFn: () => api.listArgumentRecords()
  });
  const argumentClustersQuery = useQuery({
    queryKey: ['argument-clusters'],
    queryFn: () => api.listArgumentClusters()
  });
  const argumentRoutesQuery = useQuery({
    queryKey: ['argument-routes'],
    queryFn: () => api.listArgumentRoutes()
  });
  const activeLearningTarget =
    tab === 'structure' &&
    structureTab === 'reports' &&
    selectedSlug &&
    reportQuery.isSuccess &&
    reportQuery.data?.slug === selectedSlug
      ? { kind: 'structure-report' as const, targetId: selectedSlug }
      : tab === 'structure' &&
          structureTab === 'models' &&
          modelsSection === 'generated' &&
          previewModelId &&
          modelQuery.isSuccess &&
          modelQuery.data?.id === previewModelId
        ? { kind: 'structure-model' as const, targetId: previewModelId }
        : null;
  const activeLearningKey = activeLearningTarget
    ? `${activeLearningTarget.kind}:${activeLearningTarget.targetId}`
    : '';
  const activeLearningRef = useRef(onActiveTargetChange);
  activeLearningRef.current = onActiveTargetChange;
  useEffect(() => {
    const target =
      activeLearningKey === ''
        ? null
        : {
            kind: activeLearningKey.startsWith('structure-report:')
              ? ('structure-report' as const)
              : ('structure-model' as const),
            targetId: activeLearningKey.slice(activeLearningKey.indexOf(':') + 1)
          };
    activeLearningRef.current?.(target);
    return () => activeLearningRef.current?.(null);
  }, [activeLearningKey]);

  const reports = reportsQuery.data ?? [];
  const pendingReports = useMemo(() => reports.filter((report) => report.status === 'needs_review'), [reports]);
  const pendingCount = pendingReports.length + (pendingQuery.data?.length ?? 0);
  const pendingPairCount = (curationQuery.data?.pairs ?? []).filter((pair) => pair.decision === '').length;
  const mappingChains = useMemo(
    () => buildMappingChains(curationQuery.data?.map ?? []),
    [curationQuery.data]
  );
  const multiHopChains = mappingChains.filter((chain) => chain.path.length > 2);
  const typeCandidates = useMemo(
    () => (curationQuery.data?.typeCandidates ?? []).filter((candidate) => isMeaningfulLabel(candidate.name)),
    [curationQuery.data]
  );
  const allTypes = useMemo(
    () => (curationQuery.data?.types ?? []).filter((type) => isMeaningfulLabel(type.name)),
    [curationQuery.data]
  );
  const pendingCurationCount = typeCandidates.length + pendingPairCount;
  const reportByDocument = useMemo(() => {
    const map = new Map<string, StructureReportSummary>();
    for (const report of reports) if (report.documentId) map.set(report.documentId, report);
    return map;
  }, [reports]);
  /** 库外导入的旧记录没有 documentId：只有标题唯一、作者/年份不冲突时才自动对回 PDF。 */
  const documentsByTitle = useMemo(() => {
    const map = new Map<string, DocumentSummary[]>();
    for (const document of documents) {
      const title = normalizeDocTitle(document.name);
      if (!title) continue;
      map.set(title, [...(map.get(title) ?? []), document]);
    }
    return map;
  }, [documents]);
  const importedReportsByTitle = useMemo(() => {
    const map = new Map<string, StructureReportSummary[]>();
    for (const report of reports) {
      if (report.documentId) continue;
      const title = normalizeDocTitle(report.title);
      if (!title) continue;
      map.set(title, [...(map.get(title) ?? []), report]);
    }
    return map;
  }, [reports]);
  const documentReportMap = useMemo(() => {
    const map = new Map<string, StructureReportSummary>();
    for (const document of documents) {
      const byId = reportByDocument.get(document.id);
      if (byId) {
        map.set(document.id, byId);
        continue;
      }
      const title = normalizeDocTitle(document.name);
      const sameTitleDocs = documentsByTitle.get(title) ?? [];
      const imported = importedReportsByTitle.get(title) ?? [];
      // 同名文献或同名导入记录不止一条时不自动关联：标题不能证明是同一篇。
      if (sameTitleDocs.length === 1 && imported.length === 1 && metadataCompatible(imported[0]!, document)) {
        map.set(document.id, imported[0]!);
      }
    }
    return map;
  }, [documents, documentsByTitle, importedReportsByTitle, reportByDocument]);
  const argumentRecords = useMemo(() => argumentRecordsQuery.data ?? [], [argumentRecordsQuery.data]);
  const repositoryRows = useMemo(
    () =>
      buildRepositoryRows({
        documents,
        reports,
        documentReportMap,
        records: argumentRecords
      }),
    [documents, reports, documentReportMap, argumentRecords]
  );
  const knowledgeCoverage = useMemo(() => summarizeCoverage(repositoryRows), [repositoryRows]);
  const ambiguousTitleCount = useMemo(
    () =>
      documents.filter((document) => {
        if (documentReportMap.has(document.id)) return false;
        const title = normalizeDocTitle(document.name);
        return (documentsByTitle.get(title)?.length ?? 0) > 1 || (importedReportsByTitle.get(title)?.length ?? 0) > 1;
      }).length,
    [documentReportMap, documents, documentsByTitle, importedReportsByTitle]
  );
  /** 只拆论文：著作（docCategory=book）与超过 50 页的文献不进入拆解候选（与论证拆解共用准入规则）。 */
  const extractCandidates = useMemo(
    () => documents.filter((document) => isExtractableDocument(document)),
    [documents]
  );
  const excludedFromExtraction = documents.length - extractCandidates.length;
  const selectedDocument = extractCandidates.find((document) => document.id === documentId);
  const pickerDocuments = useMemo(() => {
    const needle = pickerQuery.trim().toLowerCase();
    if (!needle) return extractCandidates;
    return extractCandidates.filter((document) =>
      `${document.name} ${document.author ?? ''} ${document.year ?? ''}`.toLowerCase().includes(needle)
    );
  }, [extractCandidates, pickerQuery]);
  const series = useMemo(() => groupModelSeries(modelsQuery.data ?? []), [modelsQuery.data]);
  const activeTypes = useMemo(
    () => allTypes.filter((type) => type.status === 'active'),
    [allTypes]
  );
  const activeTags = useMemo(
    () => (curationQuery.data?.tags ?? []).filter((tag) => tag.status === 'active' && isMeaningfulLabel(tag.label)),
    [curationQuery.data]
  );
  const filteredTypes = useMemo(() => {
    const needle = typeQuery.trim().toLowerCase();
    if (!needle) return allTypes;
    return allTypes.filter((type) =>
      `${type.name} ${type.definition} ${type.mergedFrom.join(' ')}`.toLowerCase().includes(needle)
    );
  }, [allTypes, typeQuery]);
  const modelGroups = useMemo<ModelGroup[]>(() => {
    const map = curationQuery.data?.map ?? [];
    const buildGroup = (base: { key: string; name: string; kind: 'type' | 'tactic'; count: number; declared: number }): ModelGroup => {
      const currentSamples = selectGroupSamples(reports, base, map);
      const currentSlugs = currentSamples.map((sample) => sample.slug);
      const latest = series.find((item) => item.kind === base.kind && item.typeName === base.name)?.latest;
      const latestSlugs = latest?.sampleSlugs ?? [];
      const hasSampleMeta = latestSlugs.length > 0;
      const sameSamples =
        hasSampleMeta &&
        latestSlugs.length === currentSlugs.length &&
        latestSlugs.every((slug) => currentSlugs.includes(slug));
      const currentFingerprint = sampleFingerprint(currentSamples);
      const fingerprintKnown = Boolean(latest?.fingerprint);
      const status: ModelGroup['status'] = !latest
        ? 'new'
        : !hasSampleMeta
          ? 'unknown'
          : !sameSamples
            ? 'stale'
            : !fingerprintKnown
              ? 'unknown'
              : latest.fingerprint === currentFingerprint
                ? 'current'
                : 'changed';
      return {
        ...base,
        latest,
        currentFingerprint,
        currentSlugs,
        addedSlugs: currentSlugs.filter((slug) => !latestSlugs.includes(slug)),
        removedSlugs: latestSlugs.filter((slug) => !currentSlugs.includes(slug)),
        status
      };
    };
    const typeGroups = activeTypes.map((type) => {
      const matched = reports.filter(
        (report) => report.status === 'ok' && currentTypeOf(report, map) === type.name
      );
      return buildGroup({
        key: `type:${type.name}`,
        name: type.name,
        kind: 'type' as const,
        count: matched.length,
        declared: reports.filter((report) => report.status === 'ok' && report.newType === type.name).length
      });
    });
    const tagGroups = activeTags.map((tag) => {
      return buildGroup({
        key: `tactic:${tag.label}`,
        name: tag.label,
        kind: 'tactic' as const,
        count: reports.filter((report) => report.status === 'ok' && report.tags.includes(tag.label)).length,
        declared: 0
      });
    });
    const priority = { stale: 0, changed: 1, new: 2, unknown: 3, current: 4 } as const;
    return [...typeGroups, ...tagGroups].sort(
      (a, b) => priority[a.status] - priority[b.status] || b.count - a.count || a.name.localeCompare(b.name)
    );
  }, [activeTags, activeTypes, curationQuery.data, reports, series]);
  const readyGroups = modelGroups.filter((group) => group.count >= 2);
  const limitedGroups = modelGroups.filter((group) => group.count < 2);
  const sampleTitleBySlug = useMemo(
    () => new Map(reports.map((report) => [report.slug, report.title])),
    [reports]
  );
  const filteredReadyGroups = readyGroups.filter((group) => {
    if (modelKind !== 'all' && group.kind !== modelKind) return false;
    const needle = modelFilterQuery.trim().toLowerCase();
    return !needle || group.name.toLowerCase().includes(needle);
  });
  const visibleGroups = filteredReadyGroups.slice(0, groupLimit);
  const staleGroupCount = readyGroups.filter((group) => group.status === 'stale').length;

  const filteredReports = useMemo(() => {
    const needle = libraryQuery.trim().toLowerCase();
    const matched = reports.filter((report) => {
      if (libraryStatus !== 'all' && report.status !== libraryStatus) return false;
      if (!needle) return true;
      return `${report.title} ${report.authors} ${report.tags.join(' ')}`.toLowerCase().includes(needle);
    });
    return matched.sort((a, b) => {
      if (librarySort === 'score') return (b.articleScore ?? 0) - (a.articleScore ?? 0);
      if (librarySort === 'title') return a.title.localeCompare(b.title);
      return (b.generatedOn || '').localeCompare(a.generatedOn || '') || a.title.localeCompare(b.title);
    });
  }, [libraryQuery, librarySort, libraryStatus, reports]);

  const filteredSeries = useMemo(() => {
    const needle = modelFilterQuery.trim().toLowerCase();
    return series.filter((item) => {
      if (modelKind !== 'all' && item.kind !== modelKind) return false;
      if (needle && !item.typeName.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [modelFilterQuery, modelKind, series]);

  useEffect(() => {
    if (previewModelId && filteredSeries.some((item) => item.versions.some((version) => version.id === previewModelId))) {
      return;
    }
    setPreviewModelId(filteredSeries[0]?.latest.id ?? null);
  }, [filteredSeries, previewModelId]);

  useEffect(() => {
    if (documentId && documentReportMap.has(documentId)) setDocumentId('');
  }, [documentId, documentReportMap]);

  useEffect(() => {
    if (documentId && !extractCandidates.some((document) => document.id === documentId)) {
      setDocumentId('');
    }
  }, [documentId, extractCandidates]);

  useEffect(() => {
    if (!pickerOpen) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      if (!pickerRef.current?.contains(event.target as Node)) setPickerOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setPickerOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    const removeKeyDown = onHostKeyDown(onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      removeKeyDown();
    };
  }, [pickerOpen]);

  useEffect(() => {
    setGroupLimit(24);
  }, [modelFilterQuery, modelKind]);

  useEffect(() => {
    setScoreEditOpen(false);
  }, [selectedSlug]);

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['structure-overview'] });
    void queryClient.invalidateQueries({ queryKey: ['structure-reports'] });
    void queryClient.invalidateQueries({ queryKey: ['structure-pending'] });
    void queryClient.invalidateQueries({ queryKey: ['structure-models'] });
    void queryClient.invalidateQueries({ queryKey: ['structure-curation'] });
    void queryClient.invalidateQueries({ queryKey: ['structure-model'] });
    void queryClient.invalidateQueries({ queryKey: ['structure-report'] });
  };

  const trackTask = (taskId: string, label: string, status: StructureTaskStatus): void => {
    setTask(status);
    setTaskLabel(label);
    activeStructureTask = { taskId, label, status };
  };

  const poll = (
    taskId: string,
    onDone?: (next: StructureTaskStatus) => void,
    onFailed?: (next: StructureTaskStatus) => void
  ): void => {
    pollTimer.current = setTimeout(async () => {
      try {
        const next = await api.getStructureTask(taskId);
        setTask(next);
        if (activeStructureTask?.taskId === taskId) {
          activeStructureTask = { ...activeStructureTask, status: next };
        }
        if (next.status === 'running') {
          poll(taskId, onDone, onFailed);
          return;
        }
        const label = activeStructureTask?.label ?? taskLabel ?? '任务';
        refresh();
        if (next.status === 'failed') {
          activeStructureTask = null;
          setNotice(`${label}失败：${next.error ?? '未知原因'}`);
          onFailed?.(next);
          return;
        }
        activeStructureTask = null;
        if (onDone) onDone(next);
        else setNotice(`${label}已完成${next.slug ? `：${next.slug}` : ''}`);
      } catch (error) {
        activeStructureTask = null;
        setSuggestionKey(null);
        setTask((previous) =>
          previous
            ? { ...previous, status: 'failed', error: (error as Error).message }
            : previous
        );
        setNotice(`查询进度失败：${(error as Error).message}`);
      }
    }, 1500);
  };

  // 结构库被切走时会卸载，但服务端任务还在跑；回到结构库时恢复 taskId 并继续轮询。
  useEffect(() => {
    if (resumeTaskRef.current) return;
    resumeTaskRef.current = true;
    const saved = activeStructureTask;
    if (!saved) return;
    setTask(saved.status);
    setTaskLabel(saved.label);
    if (saved.status.status === 'running') {
      setNotice(`${saved.label}仍在进行…`);
      poll(saved.taskId, (next) => {
        setNotice(`${saved.label}已完成${next.slug ? `：${next.slug}` : ''}`);
      });
      return;
    }
    activeStructureTask = null;
    setNotice(
      saved.status.status === 'failed'
        ? `${saved.label}失败：${saved.status.error ?? '未知原因'}`
        : `${saved.label}已完成${saved.status.slug ? `：${saved.status.slug}` : ''}`
    );
    refresh();
    // 只在首次挂载恢复一次；poll/refresh 是稳定闭包，不需要进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const extractMutation = useMutation({
    mutationFn: (input: { documentId: string; replaceSlug?: string }) =>
      api.startStructureExtract(input.documentId, input.replaceSlug ? { replaceSlug: input.replaceSlug } : undefined),
    onSuccess: (started, input) => {
      trackTask(started.taskId, input.replaceSlug ? '重新拆解' : '拆解', {
        taskId: started.taskId,
        status: 'running',
        stage: 'load',
        done: 0,
        total: 1
      });
      setNotice(input.replaceSlug ? '已开始重新拆解：旧记录会在新结果通过校验后替换…' : '已开始拆解：正在读取原文并调用模型…');
      poll(started.taskId, (next) => {
        if (next.status === 'failed') return;
        setDocumentId('');
        setSelectedSlug(next.slug ?? null);
        setTab('structure');
        setStructureTab('reports');
        setNotice(
          input.replaceSlug
            ? `已重新拆解并替换：${next.slug ?? ''}（页面发起，直接生效）`
            : `已拆解：${next.slug ?? ''}（页面发起，直接生效）`
        );
      });
    },
    onError: (error: Error) => setNotice(`发起失败：${error.message}`)
  });

  const reviewMutation = useMutation({
    mutationFn: (input: { slug: string; action: 'accept' | 'reject' }) =>
      api.reviewStructureReport(input.slug, input.action),
    onSuccess: (_result, input) => {
      setNotice(input.action === 'accept' ? '已通过，记录进入检索与建模样本' : '已驳回，文件与索引已删除');
      if (input.action === 'reject') setSelectedSlug(null);
      refresh();
    },
    onError: (error: Error) => setNotice(`操作失败：${error.message}`)
  });

  const deleteReportMutation = useMutation({
    mutationFn: (slug: string) => api.deleteStructureReport(slug),
    onSuccess: (_result, slug) => {
      if (selectedSlug === slug) setSelectedSlug(null);
      setNotice('已删除结构记录；这篇文献可以重新拆解');
      refresh();
    },
    onError: (error: Error) => setNotice(`删除失败：${error.message}`)
  });

  const scoreMutation = useMutation({
    mutationFn: (input: { slug: string; score: number; note: string }) =>
      api.setStructureReportScore(input.slug, input.score, input.note),
    onSuccess: (result) => {
      setScoreEditOpen(false);
      setNotice(`已校准篇级评分：${result.articleScore} 分`);
      refresh();
    },
    onError: (error: Error) => setNotice(`校准失败：${error.message}`)
  });

  const deleteModelMutation = useMutation({
    mutationFn: (id: string) => api.deleteStructureModel(id),
    onSuccess: (_result, id) => {
      if (previewModelId === id) setPreviewModelId(null);
      setNotice('已删除该模型版本');
      refresh();
    },
    onError: (error: Error) => setNotice(`删除模型失败：${error.message}`)
  });

  const deleteSeriesMutation = useMutation({
    mutationFn: async (input: { typeName: string; kind: 'type' | 'tactic'; ids: string[] }) => {
      for (const id of input.ids) await api.deleteStructureModel(id);
      return input;
    },
    onSuccess: (input) => {
      setPreviewModelId(null);
      setNotice(`已删除「${input.typeName}」的 ${input.ids.length} 个${kindLabel(input.kind)}版本`);
      refresh();
    },
    onError: (error: Error) => setNotice(`删除模型失败：${error.message}`)
  });

  const reindexMutation = useMutation({
    mutationFn: () => api.reindexStructure(),
    onSuccess: (result) => {
      setNotice(`已重建：篇目 ${result.reports} 条`);
      refresh();
    },
    onError: (error: Error) => setNotice(`重建失败：${error.message}`)
  });

  const suggestPairsMutation = useMutation({
    mutationFn: () => api.suggestStructurePairs(2),
    onSuccess: (result) => {
      setNotice(`共现扫描：${result.scanned} 篇，新增 ${result.written} 对疑似重复`);
      refresh();
    },
    onError: (error: Error) => setNotice(`扫描失败：${error.message}`)
  });

  const mergeTagMutation = useMutation({
    mutationFn: (input: { mergedLabel: string; target: string }) => api.mergeStructureTag(input),
    onSuccess: (result) => {
      setNotice(result.idempotent ? '该标签已经合并到这里，无需重复操作' : `已合并：${result.merged} → ${result.now}`);
      refresh();
    },
    onError: (error: Error) => setNotice(`合并失败：${error.message}`)
  });

  const decidePairMutation = useMutation({
    mutationFn: (pairKey: string) => api.decideStructurePair({ pairKey }),
    onSuccess: () => {
      setNotice('已记为「不是一回事」');
      refresh();
    },
    onError: (error: Error) => setNotice(`裁决失败：${error.message}`)
  });

  const ruleTypeMutation = useMutation({
    mutationFn: (input: { action: 'create' | 'merge' | 'reject'; name: string; target?: string }) =>
      api.ruleStructureType(input),
    onSuccess: (result) => {
      setNotice(
        result.action === 'merge'
          ? `已并入：${result.name} → ${result.now ?? ''}`
          : result.action === 'create'
            ? `已新立类型：${result.name}`
            : `已驳回：${result.name}`
      );
      refresh();
    },
    onError: (error: Error) => setNotice(`类型裁决失败：${error.message}`)
  });

  const normalizeMutation = useMutation({
    mutationFn: () => api.normalizeStructureMap(),
    onSuccess: (result) => {
      setNotice(
        result.cycle.length > 0
          ? `检测到环（${result.cycle.join('、')}），已拒绝改写——请人工断开一条边`
          : `已收敛：改写 ${result.changed} 行（共 ${result.rows} 行，行数不变）`
      );
      refresh();
    },
    onError: (error: Error) => setNotice(`收敛失败：${error.message}`)
  });

  const generateModelMutation = useMutation({
    mutationFn: (input: { kind: 'type' | 'tactic'; target: string }) => api.generateStructureModel(input),
    onSuccess: (started, input) => {
      trackTask(started.taskId, '归纳模型', {
        taskId: started.taskId,
        status: 'running',
        stage: 'collect',
        done: 0,
        total: 1
      });
      setNotice(`开始归纳：${input.target}`);
      poll(started.taskId, (next) => {
        if (next.status === 'failed') return;
        const result = next.result as { id?: string; version?: number; unchanged?: boolean } | undefined;
        if (result?.unchanged) {
          setNotice('样本没有变化，未新增版本');
          return;
        }
        setPreviewModelId(result?.id ?? null);
        setNotice(`已生成：${input.target} v${result?.version ?? '?'}`);
      });
    },
    onError: (error: Error) => setNotice(`发起失败：${error.message}`)
  });

  const suggestMutation = useMutation({
    mutationFn: (input: { kind: 'type-target'; target: string } | { kind: 'tag-pair'; pairKey: string }) =>
      api.proposeStructure(input),
    onSuccess: (started, input) => {
      const key = input.kind === 'type-target' ? `type:${input.target}` : `pair:${input.pairKey}`;
      setSuggestionKey(key);
      trackTask(started.taskId, '模型建议', {
        taskId: started.taskId,
        status: 'running',
        stage: 'collect',
        done: 0,
        total: 1
      });
      setNotice(
        input.kind === 'type-target'
          ? `正在为「${input.target}」请求建议…`
          : '正在为这条标签对请求建议…'
      );
      poll(
        started.taskId,
        (next) => {
          setSuggestionKey(null);
          if (next.status === 'failed') return;
          if (input.kind === 'type-target') {
            const result = (next.result ?? {}) as TypeSuggestion;
            setTypeSuggestions((previous) => ({ ...previous, [input.target]: result }));
          } else {
            const result = next.result as { suggestions?: PairSuggestion[] } | undefined;
            const suggestion =
              result?.suggestions?.[0] ?? { same: 'unknown', reason: '模型没有返回明确建议' };
            setPairSuggestions((previous) => ({ ...previous, [input.pairKey]: suggestion }));
          }
          setNotice('模型建议已返回（只作参考，不会自动改库）');
        },
        (next) => {
          setSuggestionKey(null);
          const error = next.error ?? '模型调用失败';
          if (input.kind === 'type-target') {
            setTypeSuggestions((previous) => ({ ...previous, [input.target]: { error } }));
          } else {
            setPairSuggestions((previous) => ({ ...previous, [input.pairKey]: { error } }));
          }
        }
      );
    },
    onError: (error: Error, input) => {
      setSuggestionKey(null);
      if (input.kind === 'type-target') {
        setTypeSuggestions((previous) => ({
          ...previous,
          [input.target]: { error: error.message }
        }));
      } else {
        setPairSuggestions((previous) => ({
          ...previous,
          [input.pairKey]: { error: error.message }
        }));
      }
      setNotice(`请求建议失败：${error.message}`);
    }
  });

  const openModel = (id: string): void => {
    setPreviewModelId(id);
  };

  const retryPendingMutation = useMutation({
    mutationFn: (id: string) => api.retryStructurePending(id),
    onSuccess: (started) => {
      setNotice('已重新入队');
      if (started?.taskId) {
        trackTask(started.taskId, '重试待办', {
          taskId: started.taskId,
          status: 'running',
          stage: 'collect',
          done: 0,
          total: 1
        });
        poll(started.taskId, (next) => setNotice(next.status === 'failed' ? `重试仍失败：${next.error ?? '未知原因'}` : '重试完成'));
      }
      refresh();
    },
    onError: (error: Error) => setNotice(`重试失败：${error.message}`)
  });

  const dismissPendingMutation = useMutation({
    mutationFn: (id: string) => api.dismissStructurePending(id),
    onSuccess: () => {
      setNotice('已丢弃该待办');
      refresh();
    },
    onError: (error: Error) => setNotice(`丢弃失败：${error.message}`)
  });

  const selectedDocReport = documentId ? documentReportMap.get(documentId) : undefined;
  const extractable =
    Boolean(documentId) &&
    !selectedDocReport &&
    !extractMutation.isPending &&
    task?.status !== 'running';
  const allDocumentsExtracted =
    extractCandidates.length > 0 && extractCandidates.every((doc) => documentReportMap.has(doc.id));

  const detailScores = reportQuery.data ? parseScoreRows(reportQuery.data.content) : [];
  const articleScoreRow = detailScores.find((row) => row.level === 'article');
  const selectedReportDocument = reportQuery.data
    ? documents.find((doc) => documentReportMap.get(doc.id)?.slug === reportQuery.data!.slug)
    : undefined;

  const scoredReports = reports.filter((report) => report.articleScore !== null);
  const searchHits = useMemo(
    () => (searchQuery.data?.hits ?? []).filter((hit) => hit.kind !== 'anchor'),
    [searchQuery.data]
  );
  const averageScore =
    scoredReports.length > 0
      ? (scoredReports.reduce((sum, report) => sum + (report.articleScore ?? 0), 0) / scoredReports.length).toFixed(1)
      : '—';
  const recentReports = [...reports]
    .sort((a, b) => (b.generatedOn || '').localeCompare(a.generatedOn || ''))
    .slice(0, 6);

  const previewSeries = filteredSeries.find((item) =>
    item.versions.some((version) => version.id === previewModelId)
  );
  const previewVersion = previewSeries?.versions.find((version) => version.id === previewModelId);

  const openReport = (slug: string): void => {
    setSelectedSlug(slug);
    setTab('structure');
    setStructureTab('reports');
  };

  /** 切到文献结构域；保留上一次停留的子视图，或显式指定一个。 */
  const openStructure = (view?: StructureSubview): void => {
    if (view) setStructureTab(view);
    setTab('structure');
  };

  /** 切到论证域；可指定子视图与要定位的文献（总览/总库的深链）。 */
  const openArgument = (view: KnowledgeArgumentView = 'instances', documentId?: string): void => {
    setArgumentInitialView(view);
    setArgumentFocusDocumentId(documentId ?? null);
    setTab('argument');
  };

  /** 直接点顶层页签：清掉总览/总库带来的深链定位，落在该域的默认入口。 */
  const selectTopTab = (next: Tab): void => {
    if (next === 'argument') {
      setArgumentInitialView('instances');
      setArgumentFocusDocumentId(null);
    }
    setTab(next);
  };

  /** 总库「去拆文献结构」：切到拆解台并预选该文献，由用户确认后再发起（不自动消耗模型调用）。 */
  const goStructureExtract = (targetDocumentId: string): void => {
    setDocumentId(targetDocumentId);
    setPickerOpen(false);
    setPickerQuery('');
    setNotice('');
    setStructureTab('workbench');
    setTab('structure');
  };

  const clearSearch = (): void => {
    setQuery('');
    setSubmittedQuery('');
  };

  const confirmDeleteReport = (report: StructureReportSummary): void => {
    if (!window.confirm(`删除「${report.title}」的结构记录？文件与索引会一起删除，且不可恢复。`)) return;
    deleteReportMutation.mutate(report.slug);
  };

  const confirmReextract = (): void => {
    const report = reportQuery.data;
    if (!report) return;
    const targetDocumentId = report?.documentId || selectedReportDocument?.id || '';
    if (!targetDocumentId) {
      setNotice('这条记录没有关联文献，且标题对不上文献库里的 PDF，无法从原文重新拆解');
      return;
    }
    if (!window.confirm(`用新结果替换「${report.title}」？拆解失败时旧记录会保留。`)) return;
    setNotice('');
    extractMutation.mutate({ documentId: targetDocumentId, replaceSlug: report.slug });
  };

  const suggestionBusy = suggestMutation.isPending || task?.status === 'running';
  const typeSuggestionSummary = (suggestion: TypeSuggestion): string => {
    if (suggestion.target) return `并入「${suggestion.target}」`;
    if (suggestion.keep === true) return '新立为独立类型';
    if (suggestion.keep === false) return '建议驳回';
    return '模型不确定';
  };
  const adoptTypeSuggestion = (name: string, suggestion: TypeSuggestion): void => {
    if (suggestion.target) {
      ruleTypeMutation.mutate({ action: 'merge', name, target: suggestion.target });
    } else if (suggestion.keep === true) {
      ruleTypeMutation.mutate({ action: 'create', name });
    } else if (suggestion.keep === false) {
      ruleTypeMutation.mutate({ action: 'reject', name });
    }
  };

  return (
    <div className="kr-structure">
      <header className="kr-structure__head">
        <div>
          <h1>知识库</h1>
          <p>同一批文献，两副镜子：文献结构看写作任务，论证看推理路线；各自拆解、审阅、归纳，共享原文锚点。</p>
        </div>
        <div className="kr-structure__head-actions">
          {task?.status === 'running' ? (
            <span className="kr-structure__task-chip" role="status">
              <span className="kr-structure__spinner" aria-hidden="true" />
              {taskLabel ? `${taskLabel} · ` : ''}
              {stageLabel(task.stage)}（{task.done}/{task.total}）
            </span>
          ) : null}
          <button
            type="button"
            className="kr-structure__btn is-quiet"
            disabled={reindexMutation.isPending}
            onClick={() => reindexMutation.mutate()}
            title="从文件重建索引与镜像，不改动任何篇目或模型"
          >
            {reindexMutation.isPending ? '重建中…' : '重建索引'}
          </button>
        </div>
      </header>

      {notice ? (
        <div className="kr-structure__toast" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="kr-structure__notice-close"
            aria-label="关闭提示"
            onClick={() => setNotice('')}
          >
            ×
          </button>
        </div>
      ) : null}

      <nav className="kr-structure__tabs" role="tablist">
        {TABS.map((item) => {
          const count =
            item.key === 'repository'
              ? repositoryRows.length
              : item.key === 'structure'
                ? reports.length
                : item.key === 'argument'
                  ? argumentRecords.length
                  : null;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              className={`kr-structure__tab${tab === item.key ? ' is-active' : ''}`}
              onClick={() => selectTopTab(item.key)}
            >
              {item.label}
              {count !== null ? <span className="kr-structure__tab-count">{count}</span> : null}
            </button>
          );
        })}
      </nav>

      {tab === 'overview' ? (
        <KnowledgeOverview
          documentsCount={documents.length}
          reports={reports}
          overview={overviewQuery.data}
          modelSeriesCount={series.length}
          modelVersionCount={(modelsQuery.data ?? []).length}
          pendingStructureCount={pendingCount}
          pendingFailureCount={(pendingQuery.data ?? []).length}
          argumentRecords={argumentRecords}
          argumentClusters={argumentClustersQuery.data ?? []}
          argumentRoutes={argumentRoutesQuery.data ?? []}
          argumentError={argumentRecordsQuery.isError || argumentClustersQuery.isError || argumentRoutesQuery.isError}
          coverage={knowledgeCoverage}
          onOpenReport={openReport}
          onGoStructure={(view) => openStructure(view)}
          onGoArgument={(view, documentId) => openArgument(view, documentId)}
        />
      ) : null}

      {tab === 'repository' ? (
        <KnowledgeRepository
          rows={repositoryRows}
          onOpenReport={openReport}
          onGoStructureExtract={goStructureExtract}
          onOpenArgument={(documentId) => openArgument('instances', documentId)}
        />
      ) : null}

      {tab === 'structure' ? (
        <nav className="kr-structure__subnav kr-knowledge__subnav" role="tablist" aria-label="文献结构视图">
          {STRUCTURE_SUBVIEWS.map((item) => {
            const count =
              item.key === 'reports'
                ? reports.length
                : item.key === 'pending'
                  ? pendingCount
                  : item.key === 'models'
                    ? series.length
                    : null;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={structureTab === item.key}
                className={`kr-structure__subtab${structureTab === item.key ? ' is-active' : ''}`}
                onClick={() => setStructureTab(item.key)}
              >
                {item.label}
                {count !== null ? <span className="kr-structure__tab-count">{count}</span> : null}
              </button>
            );
          })}
        </nav>
      ) : null}

      {tab === 'structure' && structureTab === 'workbench' ? (
        <div className="kr-structure__body is-single kr-structure__overview">
          <section className="kr-structure__hero">
            <div className="kr-structure__hero-copy">
              <h2>先拆一篇，再让规律长出来</h2>
              <p>
                拆解会读一遍原文，记录每个位置在写作上做了什么，并给出原文锚点。已有结构记录的文献不能重复拆，
                需要重拆请到「拆解记录」里打开那篇点「重新拆解」。
              </p>
            </div>
            <div className="kr-structure__extract">
              <div className="kr-structure__field kr-structure__picker-field">
                <span>选择论文</span>
                <div className={`kr-structure__picker${pickerOpen ? ' is-open' : ''}`} ref={pickerRef}>
                  <button
                    type="button"
                    className="kr-structure__picker-trigger"
                    aria-haspopup="listbox"
                    aria-expanded={pickerOpen}
                    aria-label="选择要拆解的论文"
                    disabled={extractCandidates.length === 0}
                    title={selectedDocument?.name}
                    onClick={() => {
                      setPickerOpen((open) => !open);
                      setPickerQuery('');
                    }}
                  >
                    <span className={`kr-structure__picker-value${selectedDocument ? '' : ' is-placeholder'}`}>
                      {extractCandidates.length === 0
                        ? documents.length === 0
                          ? '文献库为空'
                          : '没有可拆的论文'
                        : selectedDocument?.name ?? '选择一篇论文…'}
                    </span>
                    <span className="kr-structure__picker-caret" aria-hidden="true">
                      ▾
                    </span>
                  </button>
                  {pickerOpen ? (
                    <div className="kr-structure__picker-pop">
                      <input
                        className="kr-structure__input"
                        autoFocus
                        value={pickerQuery}
                        onChange={(event) => setPickerQuery(event.target.value)}
                        placeholder="搜索标题 / 作者 / 年份"
                        aria-label="搜索文献"
                      />
                      {pickerDocuments.length === 0 ? (
                        <p className="kr-structure__empty">没有匹配的论文。</p>
                      ) : (
                        <ul className="kr-structure__picker-list" role="listbox" aria-label="文献列表">
                          {pickerDocuments.map((document) => {
                            const existing = documentReportMap.get(document.id);
                            const suffix = existing
                              ? existing.status === 'needs_review'
                                ? existing.documentId
                                  ? '已拆解 · 待审'
                                  : '已拆解 · 待审 · 导入'
                                : existing.documentId
                                  ? '已拆解'
                                  : '已拆解 · 导入'
                              : '可拆解';
                            return (
                              <li key={document.id}>
                                <button
                                  type="button"
                                  role="option"
                                  aria-selected={document.id === documentId}
                                  aria-disabled={Boolean(existing)}
                                  disabled={Boolean(existing)}
                                  className={`kr-structure__picker-option${existing ? ' is-disabled' : ''}`}
                                  onClick={() => {
                                    setDocumentId(document.id);
                                    setPickerOpen(false);
                                    setPickerQuery('');
                                  }}
                                >
                                  <span className="kr-structure__picker-name" title={document.name}>
                                    {document.name}
                                  </span>
                                  <span className="kr-structure__picker-meta">
                                    {[document.author, document.year].filter(Boolean).join(' · ')}
                                  </span>
                                  <span className={`kr-structure__badge${existing ? ' is-stale' : ' is-ok'}`}>
                                    {suffix}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      <p className="kr-structure__field-note">
                        只列论文；自动排除著作与超过 50 页的文献；已有记录的论文会置灰。
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                className="kr-structure__btn is-primary"
                disabled={!extractable}
                onClick={() => {
                  setNotice('');
                  extractMutation.mutate({ documentId });
                }}
              >
                {task?.status === 'running' ? '拆解中…' : '开始拆解'}
              </button>
              <small className="kr-structure__field-note">
                {documents.length === 0
                  ? '文献库还没有文献，先导入 PDF。'
                  : extractCandidates.length === 0
                    ? `已排除 ${excludedFromExtraction} 篇著作或超过 50 页的文献，没有可拆的论文。`
                    : allDocumentsExtracted
                      ? '可拆的论文都已有结构记录；要重拆请到「拆解记录」里操作。'
                      : ambiguousTitleCount > 0
                        ? `已排除 ${excludedFromExtraction} 篇著作/长文献；另有 ${ambiguousTitleCount} 篇同名记录未自动关联。`
                        : `已有记录的论文会置灰${excludedFromExtraction > 0 ? `；已排除 ${excludedFromExtraction} 篇著作或超过 50 页的文献` : ''}。`}
              </small>
            </div>
          </section>

          <section className="kr-structure__search-block">
            <form
              className="kr-structure__search"
              onSubmit={(event) => {
                event.preventDefault();
                setSubmittedQuery(query.trim());
              }}
            >
              <input
                className="kr-structure__input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="按写作意图检索，例如「讨论 局限 边界」"
                aria-label="检索文献结构"
              />
              <button type="submit" className="kr-structure__btn is-primary" disabled={!query.trim()}>
                检索
              </button>
            </form>
            {submittedQuery ? (
              <div className="kr-structure__search-results">
                <div className="kr-structure__panel-head">
                  <span className="kr-structure__row-meta">
                    检索「{submittedQuery}」
                    {searchQuery.isSuccess ? ` · ${searchHits.length} 条` : ''}
                  </span>
                  <button type="button" className="kr-structure__link" onClick={clearSearch}>
                    收起结果
                  </button>
                </div>
                {searchQuery.isLoading ? <p className="kr-structure__empty">检索中…</p> : null}
                {searchQuery.isSuccess && searchHits.length === 0 ? (
                  <p className="kr-structure__empty">
                    文献结构里没有与「{submittedQuery}」相关的记录——不要用常识补写成「库里的规律」。
                  </p>
                ) : null}
                {searchHits.length > 0 ? (
                  <ul className="kr-structure__list">
                    {searchHits.map((hit) => (
                      <li key={hit.kind + ':' + hit.id} className="kr-structure__pending">
                        <button
                          type="button"
                          className="kr-structure__row"
                          onClick={() => {
                            if (hit.kind === 'report') {
                              openReport(hit.id);
                              return;
                            }
                            if (hit.kind === 'model') {
                              setPreviewModelId(hit.id);
                              setTab('structure');
                              setStructureTab('models');
                              return;
                            }
                            setTab('structure');
                            setStructureTab('curation');
                          }}
                        >
                          <span className="kr-structure__row-title">{hit.title}</span>
                          <span className="kr-structure__badge">
                            {hit.kind === 'report' ? '篇目' : '模型'}
                          </span>
                          <span className="kr-structure__badge">命中 {hit.score}</span>
                        </button>
                        {hit.hits.map((line) => (
                          <p key={line.line} className="kr-structure__hit">
                            L{line.line} {line.text}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </section>

          <div className="kr-structure__stats">
            <div className="kr-structure__stat">
              <span>篇目</span>
              <strong>{reports.length}</strong>
              <small>
                生效 {overviewQuery.data?.byStatus.ok ?? 0} · 待审 {overviewQuery.data?.byStatus.needs_review ?? 0} · 失效{' '}
                {overviewQuery.data?.byStatus.stale ?? 0}
              </small>
            </div>
            <div className="kr-structure__stat">
              <span>写作模型</span>
              <strong>{series.length}</strong>
              <small>共 {(modelsQuery.data ?? []).length} 个版本</small>
            </div>
            <div className="kr-structure__stat">
              <span>类型 / 标签</span>
              <strong>
                {overviewQuery.data?.types ?? 0} / {overviewQuery.data?.tags ?? 0}
              </strong>
              <small>类型由裁决产生，标签从篇目累积</small>
            </div>
            <div className="kr-structure__stat">
              <span>待审 / 待办</span>
              <strong>{pendingCount}</strong>
              <small>通过后才进检索与建模</small>
            </div>
          </div>

          <div className="kr-structure__overview-grid">
            <section className="kr-structure__panel is-plain">
              <div className="kr-structure__panel-head">
                <h2>篇级评分分布</h2>
                <span className="kr-structure__row-meta">平均 {averageScore}</span>
              </div>
              {scoredReports.length === 0 ? (
                <p className="kr-structure__empty">还没有评分的篇目。拆解成功后，模型会给出 1–10 的篇级评分。</p>
              ) : (
                <ul className="kr-structure__bars">
                  {Array.from({ length: 10 }, (_, index) => 10 - index).map((score) => {
                    const count = scoredReports.filter((report) => report.articleScore === score).length;
                    return (
                      <li key={score} className="kr-structure__bar-row">
                        <span className="kr-structure__bar-label">{score}</span>
                        <span
                          className="kr-structure__bar"
                          style={{ width: `${(count / scoredReports.length) * 100}%` }}
                        />
                        <span className="kr-structure__bar-count">{count || ''}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="kr-structure__field-note">
                篇级评分 1–10 表示「这篇作为可复用写作范本的价值」，不是论文质量评价；评分理由在篇目详情的「三层评分」里。
                它只影响建模取样排序，不改变记录本身；上端 10 分最高。
              </p>
            </section>

            <section className="kr-structure__panel is-plain">
              <div className="kr-structure__panel-head">
                <h2>最近拆解</h2>
                <button type="button" className="kr-structure__link" onClick={() => setStructureTab('reports')}>
                  打开拆解记录
                </button>
              </div>
              {recentReports.length === 0 ? (
                <p className="kr-structure__empty">还没有结构记录。从「拆解台」选一篇文献开始拆解。</p>
              ) : (
                <ul className="kr-structure__mini-list">
                  {recentReports.map((report) => (
                    <li key={report.slug}>
                      <button type="button" className="kr-structure__row" onClick={() => openReport(report.slug)}>
                        <span className="kr-structure__row-title">{report.title}</span>
                        <span className="kr-structure__badge">评分 {scoreText(report)}</span>
                        {report.origin === 'agent' ? <span className="kr-structure__badge is-ai">AI</span> : null}
                        <span className={`kr-structure__badge${statusClass(report.status)}`}>
                          {STATUS_LABEL[report.status] ?? report.status}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <details className="kr-structure__panel is-plain">
            <summary>两篇并排对比（进阶）</summary>
            <p className="kr-structure__field-note">
              按「位置」对齐两篇的落格动作，看哪些位置一致、哪些只有一篇有。评分差只作参考。
            </p>
            <div className="kr-structure__search">
              <select
                className="kr-structure__select"
                value={compareA}
                onChange={(event) => setCompareA(event.target.value)}
                aria-label="对比第一篇"
              >
                <option value="">选择第一篇</option>
                {reports.map((report) => (
                  <option key={report.slug} value={report.slug}>
                    {report.title}
                  </option>
                ))}
              </select>
              <select
                className="kr-structure__select"
                value={compareB}
                onChange={(event) => setCompareB(event.target.value)}
                aria-label="对比第二篇"
              >
                <option value="">选择第二篇</option>
                {reports.map((report) => (
                  <option key={report.slug} value={report.slug}>
                    {report.title}
                  </option>
                ))}
              </select>
            </div>
            {compareA && compareB ? (
              diffQuery.isLoading ? (
                <p className="kr-structure__empty">正在比对结构…</p>
              ) : diffQuery.isError ? (
                <p className="kr-structure__empty">比对失败：{(diffQuery.error as Error).message}</p>
              ) : diffQuery.data ? (
                <>
                  <p className="kr-structure__hint">
                    共同位置 {diffQuery.data.shared} · 仅 A {diffQuery.data.onlyA} · 仅 B {diffQuery.data.onlyB} · 篇级评分差{' '}
                    {diffQuery.data.scoreDelta === null ? '—' : diffQuery.data.scoreDelta}
                  </p>
                  <table className="kr-structure__diff">
                    <thead>
                      <tr>
                        <th>位置</th>
                        <th>A 动作</th>
                        <th>B 动作</th>
                        <th>对照</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diffQuery.data.rows.map((row) => (
                        <tr key={row.label}>
                          <td>{row.label}</td>
                          <td>{row.a?.action ?? '—'}</td>
                          <td>{row.b?.action ?? '—'}</td>
                          <td>{row.a && row.b ? (row.actionSame ? '一致' : '不同') : '仅一篇'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ) : null
            ) : null}
            <div className="kr-structure__compare">
              <div className="kr-structure__compare-pane">
                <div className="kr-structure__detail-head">
                  <strong>{compareAQuery.data?.title ?? '（未选）'}</strong>
                </div>
                <div
                  className="kr-structure__markdown"
                  onCopy={(event) => event.preventDefault()}
                  onCut={(event) => event.preventDefault()}
                >
                  {compareAQuery.data ? (
                    <MarkdownContent source={stripFrontMatter(compareAQuery.data.content)} />
                  ) : null}
                </div>
              </div>
              <div className="kr-structure__compare-pane">
                <div className="kr-structure__detail-head">
                  <strong>{compareBQuery.data?.title ?? '（未选）'}</strong>
                </div>
                <div
                  className="kr-structure__markdown"
                  onCopy={(event) => event.preventDefault()}
                  onCut={(event) => event.preventDefault()}
                >
                  {compareBQuery.data ? (
                    <MarkdownContent source={stripFrontMatter(compareBQuery.data.content)} />
                  ) : null}
                </div>
              </div>
            </div>
          </details>
        </div>
      ) : null}

      {tab === 'structure' && structureTab === 'reports' ? (
        <div className="kr-structure__body">
          <div className="kr-structure__list-pane">
            <div className="kr-structure__toolbar">
              <input
                className="kr-structure__input"
                value={libraryQuery}
                onChange={(event) => setLibraryQuery(event.target.value)}
                placeholder="筛选标题 / 作者 / 标签"
                aria-label="筛选篇目"
              />
              <select
                className="kr-structure__select is-compact"
                value={libraryStatus}
                onChange={(event) => setLibraryStatus(event.target.value as 'all' | StructureReportStatus)}
                aria-label="按状态筛选"
              >
                <option value="all">全部状态</option>
                <option value="ok">生效</option>
                <option value="needs_review">待审</option>
                <option value="stale">失效</option>
              </select>
              <select
                className="kr-structure__select is-compact"
                value={librarySort}
                onChange={(event) => setLibrarySort(event.target.value as 'recent' | 'score' | 'title')}
                aria-label="篇目排序"
              >
                <option value="recent">最近拆解</option>
                <option value="score">评分高到低</option>
                <option value="title">标题</option>
              </select>
            </div>
            <ul className="kr-structure__list">
              {filteredReports.length === 0 ? (
                <li className="kr-structure__empty">
                  {reports.length === 0
                    ? '还没有结构记录。到「拆解台」选一篇文献开始拆解。'
                    : '没有符合筛选条件的篇目。'}
                </li>
              ) : null}
              {filteredReports.map((report) => (
                <li key={report.slug}>
                  <button
                    type="button"
                    className={`kr-structure__row is-list-item${selectedSlug === report.slug ? ' is-active' : ''}`}
                    onClick={() => setSelectedSlug(report.slug)}
                  >
                    <span className="kr-structure__row-title">{report.title}</span>
                    <span className="kr-structure__badge">评分 {scoreText(report)}</span>
                    {report.origin === 'agent' ? <span className="kr-structure__badge is-ai">AI</span> : null}
                    <span className={`kr-structure__badge${statusClass(report.status)}`}>
                      {STATUS_LABEL[report.status] ?? report.status}
                    </span>
                    <span className="kr-structure__row-meta">
                      {report.authors || '佚名'}
                      {report.year ? ` · ${report.year}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <article className="kr-structure__detail">
            {!selectedSlug ? (
              <div className="kr-structure__detail-empty">
                <p className="kr-structure__empty">左侧选一篇看完整记录。</p>
                <p className="kr-structure__field-note">
                  每篇记录包含理解段、落格五栏、三层评分与原文锚点；评分依据和删除 / 重新拆解都在详情里。
                </p>
              </div>
            ) : reportQuery.isLoading ? (
              <p className="kr-structure__empty">读取中…</p>
            ) : reportQuery.isError ? (
              <p className="kr-structure__empty">读取失败：{(reportQuery.error as Error).message}</p>
            ) : reportQuery.data ? (
              <>
                <div className="kr-structure__detail-head is-wrap">
                  <strong>{reportQuery.data.title}</strong>
                  {reportQuery.data.origin === 'agent' ? (
                    <span className="kr-structure__badge is-ai" title="该记录由模型拆解生成">
                      AI
                    </span>
                  ) : null}
                  <span className={`kr-structure__badge${statusClass(reportQuery.data.status)}`}>
                    {STATUS_LABEL[reportQuery.data.status]}
                  </span>
                  {reportQuery.data.status === 'needs_review' ? (
                    <span className="kr-structure__detail-actions">
                      <button
                        type="button"
                        className="kr-structure__btn is-primary"
                        onClick={() => reviewMutation.mutate({ slug: reportQuery.data!.slug, action: 'accept' })}
                      >
                        通过
                      </button>
                      <button
                        type="button"
                        className="kr-structure__btn"
                        onClick={() => reviewMutation.mutate({ slug: reportQuery.data!.slug, action: 'reject' })}
                      >
                        驳回
                      </button>
                    </span>
                  ) : (
                    <span className="kr-structure__detail-actions">
                      <button
                        type="button"
                        className="kr-structure__btn"
                        disabled={!selectedReportDocument || extractMutation.isPending || task?.status === 'running'}
                        title={
                          selectedReportDocument
                            ? '用原文重新拆解，成功后替换这条记录'
                            : '这条记录没有关联文献（库外导入），无法重新拆解'
                        }
                        onClick={confirmReextract}
                      >
                        重新拆解
                      </button>
                      <button
                        type="button"
                        className="kr-structure__btn is-danger"
                        disabled={deleteReportMutation.isPending}
                        onClick={() => confirmDeleteReport(reportQuery.data!)}
                      >
                        删除
                      </button>
                    </span>
                  )}
                </div>
                {onOpenDocument && selectedReportDocument && (reportQuery.data.anchors ?? []).length > 0 ? (
                  <div className="kr-structure__anchors">
                    <span className="kr-structure__row-meta">原文锚点：</span>
                    {(reportQuery.data.anchors ?? []).map((anchor) => (
                      <button
                        key={anchor.slot}
                        type="button"
                        className="kr-structure__btn"
                        disabled={typeof anchor.page !== 'number'}
                        title={
                          typeof anchor.page === 'number'
                            ? `打开原文第 ${anchor.page} 页（块 ${anchor.blockId}）`
                            : '这条记录没有页码锚点（旧版本生成）'
                        }
                        onClick={() => onOpenDocument(selectedReportDocument.id, anchor.page)}
                      >
                        p{anchor.page ?? '?'} · b{anchor.blockId}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="kr-structure__score-card">
                  <div className="kr-structure__score-main">
                    <span>篇级评分</span>
                    <strong>{reportQuery.data.articleScore ?? '—'}</strong>
                    <small>{reportQuery.data.articleScore === null ? '未评分' : '/ 10'}</small>
                    {reportQuery.data.articleScoreSource === 'user' ? (
                      <span className="kr-structure__badge is-ai">人工校准</span>
                    ) : null}
                    <button
                      type="button"
                      className="kr-structure__link"
                      onClick={() => {
                        setScoreDraft(String(reportQuery.data.articleScore ?? 7));
                        setScoreNoteDraft(reportQuery.data.articleScoreNote ?? '');
                        setScoreEditOpen(true);
                      }}
                    >
                      校准评分
                    </button>
                  </div>
                  <div className="kr-structure__score-copy">
                    <p>
                      {articleScoreRow?.rationale ||
                        (reportQuery.data.lowDecomposability
                          ? '低可拆解度：这篇篇幅或结构不足以评分。'
                          : '这条记录没有评分理由（旧版本生成）。')}
                    </p>
                    <details>
                      <summary>评分依据与三层明细</summary>
                      <p className="kr-structure__field-note">
                        三层评分互相独立：篇级看整篇作为范本的价值，节级看某一节，段级看某一段。1–10 分，
                        理由要求落在可观察的文本后果上；评分只影响建模取样排序。
                      </p>
                      {detailScores.length > 0 ? (
                        <table className="kr-structure__score-table">
                          <thead>
                            <tr>
                              <th>层级</th>
                              <th>位置</th>
                              <th>分数</th>
                              <th>理由</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailScores.map((row, index) => (
                              <tr key={`${row.level}-${row.target}-${index}`}>
                                <td>
                                  {row.level === 'article' ? '篇级' : row.level === 'node' ? '节级' : row.level === 'fragment' ? '段级' : row.level}
                                </td>
                                <td>{row.target || '—'}</td>
                                <td>{row.score}</td>
                                <td>{row.rationale}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <p className="kr-structure__empty">这篇记录里没有可解析的评分表。</p>
                      )}
                    </details>
                  </div>
                  {scoreEditOpen ? (
                    <form
                      className="kr-structure__score-edit"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const score = Number(scoreDraft);
                        if (!Number.isInteger(score) || score < 1 || score > 10) {
                          setNotice('篇级评分必须是 1–10 的整数');
                          return;
                        }
                        scoreMutation.mutate({
                          slug: reportQuery.data!.slug,
                          score,
                          note: scoreNoteDraft.trim()
                        });
                      }}
                    >
                      <input
                        className="kr-structure__input is-narrow"
                        type="number"
                        min={1}
                        max={10}
                        step={1}
                        value={scoreDraft}
                        onChange={(event) => setScoreDraft(event.target.value)}
                        aria-label="校准篇级评分"
                      />
                      <input
                        className="kr-structure__input is-wide"
                        value={scoreNoteDraft}
                        onChange={(event) => setScoreNoteDraft(event.target.value)}
                        placeholder="校准理由（可选，会写进评分依据）"
                        aria-label="校准理由"
                      />
                      <button
                        type="submit"
                        className="kr-structure__btn is-primary"
                        disabled={scoreMutation.isPending}
                      >
                        保存校准
                      </button>
                      <button
                        type="button"
                        className="kr-structure__btn"
                        onClick={() => setScoreEditOpen(false)}
                      >
                        取消
                      </button>
                    </form>
                  ) : null}
                </div>
                <div
                  className="kr-structure__markdown"
                  onCopy={(event) => event.preventDefault()}
                  onCut={(event) => event.preventDefault()}
                >
                  <MarkdownContent source={stripFrontMatter(reportQuery.data.content)} />
                </div>
              </>
            ) : null}
          </article>
        </div>
      ) : null}

      {tab === 'structure' && structureTab === 'pending' ? (
        <div className="kr-structure__body is-single">
          <section className="kr-structure__panel is-plain">
            <div className="kr-structure__panel-head">
              <h2>待审篇目</h2>
              <span className="kr-structure__row-meta">{pendingReports.length} 条</span>
            </div>
            <p className="kr-structure__field-note">
              agent 拆出的记录先到这里。通过后才进检索与建模样本；驳回会删除记录文件。
            </p>
            {pendingReports.length === 0 ? <p className="kr-structure__empty">没有待审篇目。</p> : null}
            <ul className="kr-structure__list">
              {pendingReports.map((report) => (
                <li key={report.slug} className="kr-structure__pending">
                  <span className="kr-structure__row-title">{report.title}</span>
                  <span className="kr-structure__row-meta">
                    {report.agentName ? `来自 ${report.agentName}` : '来源未知'} · {report.generatedOn || '日期未知'}
                  </span>
                  <button type="button" className="kr-structure__link" onClick={() => openReport(report.slug)}>
                    查看
                  </button>
                  <span className="kr-structure__detail-actions">
                    <button
                      type="button"
                      className="kr-structure__btn is-primary"
                      onClick={() => reviewMutation.mutate({ slug: report.slug, action: 'accept' })}
                    >
                      通过
                    </button>
                    <button
                      type="button"
                      className="kr-structure__btn"
                      onClick={() => reviewMutation.mutate({ slug: report.slug, action: 'reject' })}
                    >
                      驳回
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="kr-structure__panel is-plain">
            <div className="kr-structure__panel-head">
              <h2>失败待办</h2>
              <span className="kr-structure__row-meta">{(pendingQuery.data ?? []).length} 条</span>
            </div>
            <p className="kr-structure__field-note">
              拆解、建模或提议失败时会在这里留一条。重试会重新排队；原文还在文献库里，不会丢。
            </p>
            {(pendingQuery.data ?? []).length === 0 ? (
              <p className="kr-structure__empty">没有失败记录。</p>
            ) : (
              <ul className="kr-structure__list">
                {(pendingQuery.data ?? []).map((item) => (
                  <li key={item.id} className="kr-structure__pending">
                    <span className="kr-structure__row-title">{item.source}</span>
                    <span className="kr-structure__row-meta">
                      {item.stage} · 第 {item.attempts} 次 · {item.updated}
                    </span>
                    <span className="kr-structure__row-meta">{item.error}</span>
                    <span className="kr-structure__detail-actions">
                      <button
                        type="button"
                        className="kr-structure__btn is-primary"
                        disabled={retryPendingMutation.isPending}
                        onClick={() => retryPendingMutation.mutate(item.id)}
                      >
                        重试
                      </button>
                      <button
                        type="button"
                        className="kr-structure__btn"
                        disabled={dismissPendingMutation.isPending}
                        onClick={() => dismissPendingMutation.mutate(item.id)}
                      >
                        丢弃
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}

      {tab === 'structure' && structureTab === 'models' ? (
        <div className="kr-structure__body is-single kr-structure__models">
          <section className="kr-structure__intro">
            <h2>模型是「归纳」，不是「生成文章」</h2>
            <p>
              文献结构把同一类型（或同一标签）的多篇拆解放在一起，归纳出这类论文在不同位置要完成什么任务。
              一个分组至少要有 2 篇生效样本才能归纳。模型生成后样本没变时，不会重复生成新版本；
              只有样本篇目或评分/标签变化后，页面才会提示「样本有变化」。
            </p>
          </section>

          <nav className="kr-structure__subnav" role="tablist" aria-label="模型视图">
            <button
              type="button"
              role="tab"
              aria-selected={modelsSection === 'generated'}
              className={`kr-structure__subtab${modelsSection === 'generated' ? ' is-active' : ''}`}
              onClick={() => setModelsSection('generated')}
            >
              已生成模型<span className="kr-structure__tab-count">{series.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={modelsSection === 'available'}
              className={`kr-structure__subtab${modelsSection === 'available' ? ' is-active' : ''}`}
              onClick={() => setModelsSection('available')}
            >
              可归纳分组<span className="kr-structure__tab-count">{readyGroups.length}</span>
              {staleGroupCount > 0 ? (
                <span className="kr-structure__badge is-pending">{staleGroupCount} 组样本有变化</span>
              ) : null}
            </button>
          </nav>

          <div className="kr-structure__toolbar">
            <input
              className="kr-structure__input"
              value={modelFilterQuery}
              onChange={(event) => setModelFilterQuery(event.target.value)}
              placeholder="按类型名 / 标签名筛选"
              aria-label="筛选模型"
            />
            <select
              className="kr-structure__select is-compact"
              value={modelKind}
              onChange={(event) => setModelKind(event.target.value as 'all' | 'type' | 'tactic')}
              aria-label="按模型类别筛选"
            >
              <option value="all">全部类别</option>
              <option value="type">写作模型（按类型）</option>
              <option value="tactic">战术模型（按标签）</option>
            </select>
          </div>

          {modelsSection === 'generated' ? (
            <section className="kr-structure__panel is-boxed">
              <div className="kr-structure__panel-head">
                <h2>已生成的模型</h2>
                <span className="kr-structure__row-meta">
                  {series.length} 组 / {(modelsQuery.data ?? []).length} 个版本
                </span>
              </div>
              <p className="kr-structure__field-note">
                版本只增不改：样本没变时重新归纳不会新增版本；只有样本或评分/标签变化后才提示。
                模型内容为 AI 归纳，仅供在应用内阅读，不提供导出或复制。
              </p>
              {filteredSeries.length === 0 ? (
                <p className="kr-structure__empty">
                  没有符合筛选条件的模型。
                  {series.length === 0 ? (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="kr-structure__link"
                        onClick={() => setModelsSection('available')}
                      >
                        去「可归纳分组」生成一个模型
                      </button>
                    </>
                  ) : null}
                </p>
              ) : (
                <div className="kr-structure__models-split">
                  <ul className="kr-structure__list kr-structure__series-list">
                    {filteredSeries.map((item) => {
                      const selected = item.versions.some((version) => version.id === previewModelId);
                      const group = modelGroups.find(
                        (candidate) => candidate.kind === item.kind && candidate.name === item.typeName
                      );
                      return (
                        <li key={item.key}>
                          <button
                            type="button"
                            className={`kr-structure__row is-list-item${selected ? ' is-active' : ''}`}
                            onClick={() => openModel(item.latest.id)}
                          >
                            <span className="kr-structure__row-title">
                              {item.kind === 'type' ? '类型' : '标签'}：{item.typeName}
                            </span>
                            <span className="kr-structure__badge is-ai">AI</span>
                            <span className="kr-structure__badge">{kindLabel(item.kind)}</span>
                            {group ? (
                              <span className={`kr-structure__badge${groupStatusClass(group)}`}>
                                {groupStatusLabel(group)}
                              </span>
                            ) : null}
                            <span className="kr-structure__badge">v{item.latest.version}</span>
                            <span className="kr-structure__row-meta">样本 {item.latest.sampleSize}</span>
                          </button>
                          {selected ? (
                            <div className="kr-structure__versions">
                              {item.versions.map((version) => (
                                <div key={version.id} className="kr-structure__version">
                                  <button
                                    type="button"
                                    className={`kr-structure__link${version.id === previewModelId ? ' is-active' : ''}`}
                                    onClick={() => openModel(version.id)}
                                  >
                                    v{version.version}
                                  </button>
                                  <span className="kr-structure__row-meta">
                                    样本 {version.sampleSize} · {version.generatedOn}
                                  </span>
                                  <button
                                    type="button"
                                    className="kr-structure__link is-danger"
                                    disabled={deleteModelMutation.isPending}
                                    onClick={() => {
                                      if (!window.confirm(`删除「${item.typeName}」v${version.version}？文件与索引会一起删除。`)) return;
                                      deleteModelMutation.mutate(version.id);
                                    }}
                                  >
                                    删除
                                  </button>
                                </div>
                              ))}
                              <button
                                type="button"
                                className="kr-structure__link is-danger"
                                disabled={deleteSeriesMutation.isPending}
                                onClick={() => {
                                  if (
                                    !window.confirm(
                                      `删除「${item.typeName}」的全部 ${item.versions.length} 个版本？此操作不可恢复。`
                                    )
                                  ) {
                                    return;
                                  }
                                  deleteSeriesMutation.mutate({
                                    typeName: item.typeName,
                                    kind: item.kind,
                                    ids: item.versions.map((version) => version.id)
                                  });
                                }}
                              >
                                删除整组
                              </button>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  <article className="kr-structure__detail kr-structure__model-preview">
                    {!previewModelId ? (
                      <p className="kr-structure__empty">左侧选一个模型查看正文。</p>
                    ) : modelQuery.isLoading ? (
                      <p className="kr-structure__empty">读取中…</p>
                    ) : modelQuery.isError ? (
                      <p className="kr-structure__empty">读取失败：{(modelQuery.error as Error).message}</p>
                    ) : modelQuery.data ? (
                      <>
                        <div className="kr-structure__detail-head is-wrap">
                          <strong>
                            {previewSeries?.typeName ?? previewModelId} · {kindLabel(previewSeries?.kind ?? 'type')}
                            {previewVersion ? ` v${previewVersion.version}` : ''}
                          </strong>
                          <span className="kr-structure__badge is-ai">AI</span>
                          {previewVersion ? (
                            <span className="kr-structure__row-meta">
                              样本 {previewVersion.sampleSize} · {previewVersion.generatedOn}
                            </span>
                          ) : null}
                          <span className="kr-structure__detail-actions">
                            {previewSeries ? (
                              <button
                                type="button"
                                className="kr-structure__btn is-danger"
                                disabled={deleteModelMutation.isPending}
                                onClick={() => {
                                  const version = previewSeries.versions.find((item) => item.id === previewModelId);
                                  if (!version) return;
                                  if (!window.confirm(`删除 v${version.version}？文件与索引会一起删除。`)) return;
                                  deleteModelMutation.mutate(version.id);
                                }}
                              >
                                删除此版本
                              </button>
                            ) : null}
                          </span>
                        </div>
                        <p className="kr-structure__field-note">
                          本模型由 AI 根据篇目内容归纳生成；内容仅供在应用内阅读，不提供导出或复制。
                        </p>
                        <div
                          className="kr-structure__markdown"
                          onCopy={(event) => event.preventDefault()}
                          onCut={(event) => event.preventDefault()}
                        >
                          <MarkdownContent source={stripFrontMatter(modelQuery.data.content)} />
                        </div>
                      </>
                    ) : null}
                  </article>
                </div>
              )}
            </section>
          ) : (
            <section className="kr-structure__panel is-plain">
              <div className="kr-structure__panel-head">
                <h2>可归纳的分组</h2>
                <span className="kr-structure__row-meta">
                  {filteredReadyGroups.length} 组样本足够
                  {staleGroupCount > 0 ? ` · ${staleGroupCount} 组样本有变化` : ''}
                </span>
              </div>
              <p className="kr-structure__field-note">
                写作模型按「篇目宣告的类型」分组（已并入的别名也算）；战术模型按标签分组。
                「类型：立破建构」和「标签：立破建构」是两个不同分组：前者按篇目宣告的类型归纳，后者按标签匹配。
              </p>
              {filteredReadyGroups.length === 0 ? (
                <p className="kr-structure__empty">还没有样本足够的分组。先去「拆解记录」里拆几篇，或在「类型与标签」里完成类型裁决。</p>
              ) : (
                <>
                  <div className="kr-structure__group-grid">
                    {visibleGroups.map((group) => {
                      const isCurrent = group.status === 'current';
                      const buttonLabel = !group.latest
                        ? '归纳模型'
                        : group.status === 'stale'
                          ? '样本有变化，重新归纳'
                          : group.status === 'changed'
                            ? '评分/标签有变化，重新归纳'
                            : group.status === 'current'
                              ? '样本未变化'
                              : '重新归纳';
                      const addedTitles = group.addedSlugs
                        .slice(0, 2)
                        .map((slug) => sampleTitleBySlug.get(slug) ?? slug)
                        .join('、');
                      return (
                        <article key={group.key} className="kr-structure__group-card">
                          <div className="kr-structure__group-head">
                            <strong>{group.kind === 'type' ? '类型' : '标签'}：{group.name}</strong>
                            <span className="kr-structure__badge">{kindLabel(group.kind)}</span>
                            {group.latest ? <span className="kr-structure__badge is-ai">AI</span> : null}
                          </div>
                          <p className="kr-structure__row-meta kr-structure__group-meta">
                            <span className={`kr-structure__badge${groupStatusClass(group)}`}>
                              {groupStatusLabel(group)}
                            </span>
                            可作样本 {group.count} 篇
                            {group.kind === 'type' && group.declared !== group.count
                              ? `（直接宣告 ${group.declared} 篇，其余来自已并入别名）`
                              : ''}
                          </p>
                          {group.status === 'stale' ? (
                            <p className="kr-structure__field-note kr-structure__group-note">
                              {group.addedSlugs.length > 0
                                ? `新增 ${group.addedSlugs.length} 篇${addedTitles ? `：${addedTitles}${group.addedSlugs.length > 2 ? ' 等' : ''}` : ''}`
                                : ''}
                              {group.removedSlugs.length > 0
                                ? `${group.addedSlugs.length > 0 ? '；' : ''}移出 ${group.removedSlugs.length} 篇`
                                : ''}
                              {group.addedSlugs.length === 0 && group.removedSlugs.length === 0 ? '样本有变化' : ''}
                            </p>
                          ) : null}
                          {group.status === 'changed' ? (
                            <p className="kr-structure__field-note kr-structure__group-note">样本篇目没变，但篇级评分或标签有变化。</p>
                          ) : null}
                          <div className="kr-structure__group-actions">
                            <button
                              type="button"
                              className="kr-structure__btn is-primary"
                              disabled={
                                generateModelMutation.isPending ||
                                task?.status === 'running' ||
                                isCurrent
                              }
                              onClick={() => generateModelMutation.mutate({ kind: group.kind, target: group.name })}
                              title={
                                isCurrent
                                  ? '当前样本与该版本一致；有新篇目入库后再来'
                                  : group.status === 'stale'
                                    ? '样本篇目有新增或移出，重新归纳会生成新版本'
                                    : group.status === 'changed'
                                      ? '样本篇目没变，但评分或标签变了；重新归纳会生成新版本'
                                    : group.latest
                                      ? '旧模型缺少样本指纹；重新归纳会按当前样本生成新版本并建立基线'
                                      : '把该分组的生效篇目归纳成一个模型'
                              }
                            >
                              {buttonLabel}
                            </button>
                            {group.latest ? (
                              <span className="kr-structure__row-meta">当前 v{group.latest.version}</span>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  {filteredReadyGroups.length > visibleGroups.length ? (
                    <button
                      type="button"
                      className="kr-structure__btn kr-structure__more"
                      onClick={() => setGroupLimit((limit) => limit + 24)}
                    >
                      再显示 24 组（已显示 {visibleGroups.length} / {filteredReadyGroups.length}）
                    </button>
                  ) : null}
                </>
              )}
              {limitedGroups.length > 0 ? (
                <details className="kr-structure__panel is-nested">
                  <summary>样本不足的分组（{limitedGroups.length}）</summary>
                  <p className="kr-structure__field-note">
                    这些分组只有 0–1 篇生效样本，归纳不出规律，所以按钮不可用。补拆相关篇目后再回来。
                  </p>
                  <ul className="kr-structure__list">
                    {limitedGroups.map((group) => (
                      <li key={group.key} className="kr-structure__pending">
                        <span className="kr-structure__row-title">
                          {group.kind === 'type' ? '类型' : '标签'}：{group.name}
                        </span>
                        <span className="kr-structure__badge">{kindLabel(group.kind)}</span>
                        <span className="kr-structure__row-meta">{group.count} 篇可作样本（至少 2 篇）</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>
          )}
        </div>
      ) : null}

      {tab === 'structure' && structureTab === 'curation' ? (
        <div className="kr-structure__body is-single kr-structure__curation">
          <section className="kr-structure__intro">
            <h2>类型与标签：决定模型按什么分组</h2>
            <p>
              裁决只影响「模型」页按什么分组，不改篇目正文。先用「待裁决」处理候选，类型库与合并关系按需查看。
            </p>
          </section>

          <nav className="kr-structure__subnav" role="tablist" aria-label="类型与标签视图">
            <button
              type="button"
              role="tab"
              aria-selected={curationSection === 'pending'}
              className={`kr-structure__subtab${curationSection === 'pending' ? ' is-active' : ''}`}
              onClick={() => setCurationSection('pending')}
            >
              待裁决<span className="kr-structure__tab-count">{pendingCurationCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={curationSection === 'types'}
              className={`kr-structure__subtab${curationSection === 'types' ? ' is-active' : ''}`}
              onClick={() => setCurationSection('types')}
            >
              类型库<span className="kr-structure__tab-count">{allTypes.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={curationSection === 'mapping'}
              className={`kr-structure__subtab${curationSection === 'mapping' ? ' is-active' : ''}`}
              onClick={() => setCurationSection('mapping')}
            >
              合并关系<span className="kr-structure__tab-count">{(curationQuery.data?.map ?? []).length}</span>
            </button>
          </nav>

          {curationSection === 'pending' ? (
            <>
          <section className="kr-structure__panel is-plain">
            <div className="kr-structure__panel-head">
              <h2>待裁决的类型</h2>
              <span className="kr-structure__row-meta">
                {typeCandidates.length} 个候选
              </span>
            </div>
            <p className="kr-structure__field-note">
              篇目说自己不属于任何现有类型时，会在这里留一个候选。新立 = 收进类型库；并入 = 并到已有类型；驳回 = 不再考虑。
            </p>
            {typeCandidates.length === 0 ? (
              <p className="kr-structure__empty">没有待裁决的类型候选。</p>
            ) : null}
            <ul className="kr-structure__list">
              {typeCandidates.map((candidate) => (
                <li key={candidate.name} className="kr-structure__pending">
                  <span className="kr-structure__row-title">{candidate.name}</span>
                  <span className="kr-structure__row-meta">{candidate.reports.length} 篇宣告</span>
                  <span className="kr-structure__detail-actions">
                    <button
                      type="button"
                      className="kr-structure__btn is-suggestion"
                      disabled={suggestionBusy}
                      onClick={() =>
                        suggestMutation.mutate({ kind: 'type-target', target: candidate.name })
                      }
                    >
                      {suggestionKey === `type:${candidate.name}` ? '模型思考中…' : '模型建议'}
                    </button>
                    <button
                      type="button"
                      className="kr-structure__btn is-primary"
                      onClick={() => ruleTypeMutation.mutate({ action: 'create', name: candidate.name })}
                    >
                      新立
                    </button>
                    <select
                      className="kr-structure__select is-compact"
                      value={candidateTargets[candidate.name] ?? ''}
                      onChange={(event) =>
                        setCandidateTargets({ ...candidateTargets, [candidate.name]: event.target.value })
                      }
                      aria-label={`并入目标：${candidate.name}`}
                    >
                      <option value="">并入到…</option>
                      {activeTypes
                        .filter((type) => type.name !== candidate.name)
                        .map((type) => (
                          <option key={type.name} value={type.name}>
                            {type.name}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="kr-structure__btn"
                      disabled={!candidateTargets[candidate.name]}
                      onClick={() =>
                        ruleTypeMutation.mutate({
                          action: 'merge',
                          name: candidate.name,
                          target: candidateTargets[candidate.name] ?? ''
                        })
                      }
                    >
                      并入
                    </button>
                    <button
                      type="button"
                      className="kr-structure__btn"
                      onClick={() => ruleTypeMutation.mutate({ action: 'reject', name: candidate.name })}
                    >
                      驳回
                    </button>
                  </span>
                  {typeSuggestions[candidate.name] ? (
                    <div className="kr-structure__suggestion">
                      {typeSuggestions[candidate.name]!.error ? (
                        <span className="kr-structure__row-meta">
                          建议失败：{typeSuggestions[candidate.name]!.error}
                        </span>
                      ) : (
                        <>
                          <span className="kr-structure__badge is-ai">AI 建议</span>
                          <span className="kr-structure__suggestion-text">
                            建议{typeSuggestionSummary(typeSuggestions[candidate.name]!)}
                          </span>
                          <span className="kr-structure__row-meta">
                            置信度 {typeSuggestions[candidate.name]!.confidence ?? '—'}
                          </span>
                          <span className="kr-structure__row-meta">
                            {typeSuggestions[candidate.name]!.reason ?? ''}
                          </span>
                          {typeSuggestions[candidate.name]!.target ||
                          typeSuggestions[candidate.name]!.keep === true ||
                          typeSuggestions[candidate.name]!.keep === false ? (
                            <button
                              type="button"
                              className="kr-structure__btn is-small"
                              onClick={() =>
                                adoptTypeSuggestion(candidate.name, typeSuggestions[candidate.name]!)
                              }
                            >
                              采纳建议
                            </button>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>

          <section className="kr-structure__panel is-plain">
            <div className="kr-structure__panel-head">
              <h2>标签疑似对</h2>
              <span className="kr-structure__row-meta">
                {(curationQuery.data?.pairs ?? []).filter((pair) => pair.decision === '').length} 对待裁决
              </span>
              <button
                type="button"
                className="kr-structure__link"
                disabled={suggestPairsMutation.isPending}
                onClick={() => suggestPairsMutation.mutate()}
                title="扫描同一批论文里总是同时出现的标签，只入队，不改库"
              >
                扫描新的疑似对
              </button>
            </div>
            <p className="kr-structure__field-note">
              两个标签在同一批论文里反复同时出现，可能只是同一个概念的不同写法。先判断「是不是一回事」；
              如果确实是一回事，把其中一个并入更常用的那个。
            </p>
            {(curationQuery.data?.pairs ?? []).filter((pair) => pair.decision === '').length === 0 ? (
              <p className="kr-structure__empty">队列里没有待裁决的疑似对。</p>
            ) : null}
            <ul className="kr-structure__list">
              {(curationQuery.data?.pairs ?? [])
                .filter((pair) => pair.decision === '')
                .map((pair) => (
                  <li key={pair.pairKey} className="kr-structure__pending">
                    <span className="kr-structure__row-title">{pair.pairKey}</span>
                    <span className="kr-structure__row-meta">{pair.evidence}</span>
                    <span className="kr-structure__detail-actions">
                      <button
                        type="button"
                        className="kr-structure__btn is-suggestion"
                        disabled={suggestionBusy}
                        onClick={() =>
                          suggestMutation.mutate({ kind: 'tag-pair', pairKey: pair.pairKey })
                        }
                      >
                        {suggestionKey === `pair:${pair.pairKey}` ? '模型思考中…' : '模型建议'}
                      </button>
                      <button
                        type="button"
                        className="kr-structure__btn"
                        onClick={() => decidePairMutation.mutate(pair.pairKey)}
                      >
                        不是一回事
                      </button>
                      <select
                        className="kr-structure__select is-compact"
                        value={pairTargets[pair.pairKey] ?? ''}
                        onChange={(event) => setPairTargets({ ...pairTargets, [pair.pairKey]: event.target.value })}
                        aria-label={`合并目标：${pair.pairKey}`}
                      >
                        <option value="">合并到…</option>
                        {activeTags
                          .filter((tag) => tag.label !== pair.a && tag.label !== pair.b)
                          .map((tag) => (
                            <option key={tag.label} value={tag.label}>
                              {tag.label}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        className="kr-structure__btn is-primary"
                        disabled={!pairTargets[pair.pairKey]}
                        onClick={() =>
                          mergeTagMutation.mutate({
                            mergedLabel: pair.a,
                            target: pairTargets[pair.pairKey] ?? ''
                          })
                        }
                      >
                        合并 a
                      </button>
                      <button
                        type="button"
                        className="kr-structure__btn"
                        disabled={!pairTargets[pair.pairKey]}
                        onClick={() =>
                          mergeTagMutation.mutate({
                            mergedLabel: pair.b,
                            target: pairTargets[pair.pairKey] ?? ''
                          })
                        }
                      >
                        合并 b
                      </button>
                    </span>
                    {pairSuggestions[pair.pairKey] ? (
                      <div className="kr-structure__suggestion">
                        {pairSuggestions[pair.pairKey]!.error ? (
                          <span className="kr-structure__row-meta">
                            建议失败：{pairSuggestions[pair.pairKey]!.error}
                          </span>
                        ) : (
                          <>
                            <span className="kr-structure__badge is-ai">AI 建议</span>
                            <span className="kr-structure__suggestion-text">
                              {pairSuggestions[pair.pairKey]!.same === false
                                ? '不是一回事'
                                : pairSuggestions[pair.pairKey]!.same === true
                                  ? '可能是同一个概念'
                                  : '模型不确定'}
                            </span>
                            <span className="kr-structure__row-meta">
                              置信度 {pairSuggestions[pair.pairKey]!.confidence ?? '—'}
                            </span>
                            <span className="kr-structure__row-meta">
                              {pairSuggestions[pair.pairKey]!.reason ?? ''}
                            </span>
                            {pairSuggestions[pair.pairKey]!.same === false ? (
                              <button
                                type="button"
                                className="kr-structure__btn is-small"
                                onClick={() => decidePairMutation.mutate(pair.pairKey)}
                              >
                                采纳：不是一回事
                              </button>
                            ) : pairSuggestions[pair.pairKey]!.same === true ? (
                              <span className="kr-structure__row-meta">
                                请先选「合并到…」，再点「合并 a」或「合并 b」
                              </span>
                            ) : null}
                          </>
                        )}
                      </div>
                    ) : null}
                  </li>
                ))}
            </ul>
          </section>
            </>
          ) : null}

          {curationSection === 'types' ? (
            <>
          <section className="kr-structure__panel is-plain">
            <div className="kr-structure__panel-head">
              <h2>类型库</h2>
              <span className="kr-structure__row-meta">{allTypes.length} 个</span>
            </div>
            <p className="kr-structure__field-note">
              「篇数」只统计直接宣告该类型的生效篇目；已并入别名的篇目会在「模型」页的样本数里补上。
            </p>
            <input
              className="kr-structure__input kr-structure__type-filter"
              value={typeQuery}
              onChange={(event) => setTypeQuery(event.target.value)}
              placeholder="筛选类型名 / 定义 / 归并来源"
              aria-label="筛选类型"
            />
            {allTypes.length === 0 ? <p className="kr-structure__empty">还没有类型。</p> : null}
            {allTypes.length > 0 && filteredTypes.length === 0 ? (
              <p className="kr-structure__empty">没有匹配的类型。</p>
            ) : null}
            <ul className="kr-structure__type-list">
              {filteredTypes.map((type) => (
                <li key={type.name} className="kr-structure__type-row">
                  <div className="kr-structure__type-head">
                    <span className="kr-structure__type-name">{type.name}</span>
                    <span className="kr-structure__badge">{typeStatusLabel(type.status)}</span>
                    <span className="kr-structure__row-meta">{type.reportCount} 篇直接宣告</span>
                    {type.mergedFrom.length > 0 ? (
                      <span className="kr-structure__row-meta">归并自 {type.mergedFrom.join('、')}</span>
                    ) : null}
                  </div>
                  {type.definition ? (
                    <p className="kr-structure__type-desc">{type.definition}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>

          <details className="kr-structure__panel is-plain">
            <summary>已生效的标签（{activeTags.length}）</summary>
            <p className="kr-structure__field-note">
              标签只从篇目累积，不会因为删除篇目而消失；合并后的标签保留记录，但不再作为建模分组。
            </p>
            {activeTags.length === 0 ? (
              <p className="kr-structure__empty">还没有生效标签。</p>
            ) : (
              <ul className="kr-structure__chip-list">
                {activeTags.map((tag) => (
                  <li key={tag.label} className="kr-structure__chip">
                    {tag.label}
                  </li>
                ))}
              </ul>
            )}
          </details>
            </>
          ) : null}

          {curationSection === 'mapping' ? (
            <section className="kr-structure__panel is-plain">
            <div className="kr-structure__panel-head">
              <h2>合并关系 / 收敛</h2>
              <span className="kr-structure__row-meta">
                {(curationQuery.data?.map ?? []).length} 条 · {multiHopChains.length} 条多跳链
              </span>
            </div>
            <p className="kr-structure__field-note">
              每一行表示「A 已并入 B」。合并可能形成 A → B → C 的链；<strong>收敛</strong>就是把这些链压成 A → C 的一跳，
              不会删除篇目，也不会增删映射行，只影响建模时按哪个类型归组。成环时系统会拒绝改写，留给人工断开。
            </p>
            <button
              type="button"
              className="kr-structure__btn"
              disabled={normalizeMutation.isPending || (curationQuery.data?.map ?? []).length === 0}
              onClick={() => normalizeMutation.mutate()}
              title="把多跳合并压成单跳；只改指向，不删除任何篇目"
            >
              {normalizeMutation.isPending ? '收敛中…' : '把合并关系收敛为单跳'}
            </button>
            {(curationQuery.data?.map ?? []).length === 0 ? (
              <p className="kr-structure__empty">还没有合并关系。</p>
            ) : (
              <>
                {multiHopChains.length > 0 ? (
                  <>
                    <h3 className="kr-structure__h3">多跳链（A → B → C）</h3>
                    <ul className="kr-structure__chain-list">
                      {multiHopChains.map((chain) => (
                        <li key={chain.path.join('>')} className="kr-structure__chain">
                          <span className="kr-structure__chain-path">{chain.path.join(' → ')}</span>
                          <span className="kr-structure__row-meta">最终归入：{chain.terminal}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="kr-structure__empty">没有多跳链：当前映射都是单跳，或已经收敛过。</p>
                )}
                <details className="kr-structure__panel is-nested">
                  <summary>全部映射（{(curationQuery.data?.map ?? []).length} 条）</summary>
                  <ul className="kr-structure__list">
                    {(curationQuery.data?.map ?? []).map((row) => (
                      <li key={row.original} className="kr-structure__pending">
                        <span className="kr-structure__row-title">{row.original}</span>
                        <span className="kr-structure__row-meta">→ {row.current}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </>
            )}
            </section>
          ) : null}

        </div>
      ) : tab === 'argument' ? (
        <div className="kr-structure__body is-single kr-structure__argument">
          <ArgumentView
            api={api}
            documents={documents}
            onOpenDocument={onOpenDocument}
            initialSubTab={argumentInitialView}
            focusDocumentId={argumentFocusDocumentId}
          />
        </div>
      ) : null}
    </div>
  );
}

/** 仅测试用：清掉跨卸载保留的任务状态，避免用例之间互相影响。 */
export function __resetStructureTaskForTests(): void {
  activeStructureTask = null;
}
