import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { getAppPortalRoot, onHostKeyDown } from '@studianda/ui';
import type { ApiClient } from '@studianda/api-client';
import type {
  AnnotationRecord,
  ArgumentClusterSummary,
  ArgumentRecordSummary,
  ArgumentRouteSummary,
  DocumentSummary,
  ManuscriptSummary,
  NoteRecord,
  StructureModelSummary,
  StructureReportSummary
} from '@studianda/shared';
import {
  AGENT_REFERENCE_KIND_LABELS,
  compactReferenceText,
  referenceFromAnnotation,
  referenceFromArgumentCluster,
  referenceFromArgumentRecord,
  referenceFromArgumentRoute,
  referenceFromIdea,
  referenceFromNote,
  referenceFromStandaloneNote,
  referenceFromStructureModel,
  referenceFromStructureReport,
  referenceFromWriting,
  referenceHoverText,
  type AgentReference
} from './agent-references.js';

export type AgentReferenceVariant = 'reader' | 'research' | 'writing';
export type AgentReferenceDialogKind =
  | 'annotations_notes'
  | 'structure'
  | 'argument'
  | 'ideas'
  | 'writings';
export type AgentReferenceTab =
  | 'annotations'
  | 'notes'
  | 'standalone'
  | 'reports'
  | 'models'
  | 'records'
  | 'clusters'
  | 'routes';

const TAB_LABELS: Record<AgentReferenceTab, string> = {
  annotations: '批注',
  notes: '笔记',
  standalone: '独立笔记',
  reports: '拆解',
  models: '模型',
  records: '论证记录',
  clusters: '类型簇',
  routes: '论证路线'
};

const DIALOG_TITLES: Record<AgentReferenceDialogKind, string> = {
  annotations_notes: '引用批注和笔记',
  structure: '引用结构模型',
  argument: '引用论证模型',
  ideas: '引用灵感',
  writings: '引用稿件'
};

export interface AgentReferenceCategory {
  kind: AgentReferenceDialogKind;
  title: string;
  hint: string;
}

export function agentReferenceCategories(variant: AgentReferenceVariant): AgentReferenceCategory[] {
  if (variant === 'reader') return [];
  return [
    { kind: 'structure', title: '结构模型', hint: '拆解、写作/战术模型' },
    { kind: 'argument', title: '论证模型', hint: '论证记录、类型簇、论证路线' },
    { kind: 'ideas', title: '灵感', hint: '灵感收件箱' },
    { kind: 'annotations_notes', title: '批注和笔记', hint: '各文献批注、笔记与独立笔记' },
    ...(variant === 'research'
      ? [{ kind: 'writings' as const, title: '稿件', hint: '写作台稿件' }]
      : [])
  ];
}

function newestFirst<T extends { created?: string; updated?: string }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) =>
    String(right.created ?? right.updated ?? '').localeCompare(String(left.created ?? left.updated ?? ''))
  );
}

function ReferenceOptionBody({
  title,
  subtitle,
  preview,
  checked,
  busy
}: {
  title: string;
  subtitle?: string;
  preview?: string;
  checked: boolean;
  busy?: boolean;
}): JSX.Element {
  return (
    <>
      <span className="kr-agent-ref-option__mark" aria-hidden="true">{checked ? '✓' : ''}</span>
      <span className="kr-agent-ref-option__text">
        <strong>{title}</strong>
        {subtitle ? <span className="kr-agent-ref-option__sub">{subtitle}</span> : null}
        {preview ? <span className="kr-agent-ref-option__preview">{preview}</span> : null}
      </span>
      {busy ? <span className="kr-agent-ref-option__busy">载入中…</span> : null}
    </>
  );
}

/** 阅读伙伴输入 @ 后、输入框上方的快捷面板：最新批注/笔记 + 更多。 */
export function AgentReferenceQuickMenu({
  api,
  documentId,
  documentName,
  selected,
  onToggle,
  onOpenMore,
  onClose
}: {
  api: ApiClient;
  documentId: string;
  documentName?: string;
  selected: readonly AgentReference[];
  onToggle(reference: AgentReference): void;
  onOpenMore(): void;
  onClose(): void;
}): JSX.Element {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void Promise.all([
      api.listAnnotations(documentId),
      api.listNotes(documentId)
    ])
      .then(([annotationRows, noteRows]) => {
        if (cancelled) return;
        setAnnotations(newestFirst(annotationRows));
        setNotes(newestFirst(noteRows));
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : '读取批注和笔记失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [api, documentId, reloadToken]);

  const selectedKeys = useMemo(() => new Set(selected.map((item) => item.key)), [selected]);
  const latestAnnotations = annotations.slice(0, 5).map((item) => referenceFromAnnotation(item, documentName));
  const latestNotes = notes.slice(0, 5).map((item) => referenceFromNote(item, documentName));
  const quickRows: Array<{ heading: string; items: AgentReference[]; empty: string }> = [
    { heading: '最新批注', items: latestAnnotations, empty: '本文献还没有批注。' },
    { heading: '最新笔记', items: latestNotes, empty: '本文献还没有笔记。' }
  ];

  return (
    <div
      className="kr-agent-ref-panel kr-agent-ref-panel--quick"
      role="dialog"
      aria-label="引用本文批注与笔记"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="kr-agent-ref-panel__head">
        <div>
          <strong>引用本文批注与笔记</strong>
          <span>优先显示最新条目，可多选</span>
        </div>
        <button type="button" className="kr-agent-ref-close" aria-label="关闭引用选择" title="关闭" onClick={onClose}>
          ×
        </button>
      </div>
      {loading ? <p className="kr-agent-ref-panel__status">正在读取批注和笔记…</p> : null}
      {error ? (
        <div className="kr-agent-ref-panel__error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setReloadToken((value) => value + 1)}>重试</button>
        </div>
      ) : null}
      {!loading && !error ? (
        <>
          <div className="kr-agent-ref-quick-body">
            {quickRows.map((row) => (
              <section key={row.heading} className="kr-agent-ref-quick-section">
                <h4>{row.heading}</h4>
                {row.items.length === 0 ? (
                  <p className="kr-agent-ref-empty">{row.empty}</p>
                ) : (
                  <div className="kr-agent-ref-options">
                    {row.items.map((reference) => {
                      const checked = selectedKeys.has(reference.key);
                      return (
                        <button
                          key={reference.key}
                          type="button"
                          className={'kr-agent-ref-option' + (checked ? ' is-selected' : '')}
                          title={referenceHoverText(reference)}
                          aria-pressed={checked}
                          onClick={() => onToggle(reference)}
                        >
                          <ReferenceOptionBody
                            title={reference.title}
                            subtitle={reference.subtitle}
                            checked={checked}
                          />
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            ))}
          </div>
          <div className="kr-agent-ref-panel__foot">
            <span className="kr-agent-ref-selected-count">已选 {selected.length} 项</span>
            <button type="button" className="kr-agent-ref-more" onClick={onOpenMore}>
              更多（全部批注、笔记与独立笔记）
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

interface Candidate {
  key: string;
  title: string;
  subtitle?: string;
  preview?: string;
  reference?: AgentReference;
  resolve?: () => Promise<AgentReference>;
}

function tabsForKind(kind: AgentReferenceDialogKind): AgentReferenceTab[] {
  switch (kind) {
    case 'annotations_notes':
      return ['annotations', 'notes', 'standalone'];
    case 'structure':
      return ['reports', 'models'];
    case 'argument':
      return ['records', 'clusters', 'routes'];
    default:
      return [];
  }
}

function defaultTabFor(kind: AgentReferenceDialogKind, initialTab?: AgentReferenceTab): AgentReferenceTab | null {
  const tabs = tabsForKind(kind);
  if (tabs.length === 0) return null;
  if (initialTab && tabs.includes(initialTab)) return initialTab;
  return tabs[0]!;
}

function recordSort<T extends { created?: string; updated?: string; updatedAt?: string; generatedOn?: string }>(items: T[]): T[] {
  return [...items].sort((left, right) => {
    const l = String(left.updated ?? left.updatedAt ?? left.generatedOn ?? left.created ?? '');
    const r = String(right.updated ?? right.updatedAt ?? right.generatedOn ?? right.created ?? '');
    return r.localeCompare(l);
  });
}

async function buildCandidates(
  api: ApiClient,
  kind: AgentReferenceDialogKind,
  tab: AgentReferenceTab | null,
  docId: string,
  docName: string
): Promise<Candidate[]> {
  if (kind === 'structure' && tab === 'reports') {
    const rows: StructureReportSummary[] = await api.listStructureReports();
    return recordSort(rows).map((row) => ({
      key: `structure_report:${row.slug}`,
      title: row.title?.trim() || '未命名拆解',
      subtitle: ['结构拆解', [row.authors, row.year].filter(Boolean).join(' · ')].filter(Boolean).join(' · '),
      preview: compactReferenceText(row.tags?.join('、') || row.venue || '', 90),
      resolve: async () => referenceFromStructureReport(await api.getStructureReport(row.slug))
    }));
  }
  if (kind === 'structure' && tab === 'models') {
    const rows: StructureModelSummary[] = await api.listStructureModels();
    return recordSort(rows).map((row) => ({
      key: `structure_model:${row.id}`,
      title: row.typeName?.trim() || '未命名结构模型',
      subtitle: `结构模型 · ${row.kind === 'tactic' ? '战术模型' : '写作模型'} · v${row.version} · ${row.sampleSize} 篇样本`,
      preview: (row.sampleSlugs ?? []).slice(0, 3).join('、'),
      resolve: async () => referenceFromStructureModel(row, (await api.getStructureModel(row.id)).content)
    }));
  }
  if (kind === 'argument' && tab === 'records') {
    const rows: ArgumentRecordSummary[] = await api.listArgumentRecords();
    return recordSort(rows).map((row) => ({
      key: `argument_record:${row.documentId}`,
      title: row.title?.trim() || '未命名论证记录',
      subtitle: `论证记录 · ${row.status} · ${row.stepCount} 个环节 · ${row.reviewedCount} 条已审`,
      preview: compactReferenceText(row.paperSummary || '', 100),
      resolve: async () => referenceFromArgumentRecord(await api.getArgumentRecord(row.documentId))
    }));
  }
  if (kind === 'argument' && tab === 'clusters') {
    const rows: ArgumentClusterSummary[] = await api.listArgumentClusters();
    return recordSort(rows).map((row) => ({
      key: `argument_cluster:${row.id}`,
      title: row.name?.trim() || '未命名类型簇',
      subtitle: `类型簇 · ${row.status} · v${row.version} · ${row.memberCount} 个成员`,
      preview: compactReferenceText(row.definition, 100),
      resolve: async () => referenceFromArgumentCluster(await api.getArgumentCluster(row.id))
    }));
  }
  if (kind === 'argument' && tab === 'routes') {
    const rows: ArgumentRouteSummary[] = await api.listArgumentRoutes();
    return recordSort(rows).map((row) => ({
      key: `argument_route:${row.id}`,
      title: row.name?.trim() || '未命名论证路线',
      subtitle: `论证路线 · ${row.status}${row.quality === 'recommended' ? ' · 可推荐' : ''} · ${row.nodeCount} 个节点`,
      preview: compactReferenceText(row.definition, 100),
      resolve: async () => referenceFromArgumentRoute(await api.getArgumentRoute(row.id))
    }));
  }
  if (kind === 'ideas') {
    const result = await api.listIdeas('', 500);
    return newestFirst(result.items ?? []).map((note) => {
      const reference = referenceFromIdea(note);
      return {
        key: reference.key,
        title: reference.title,
        subtitle: reference.subtitle,
        preview: compactReferenceText(note.content || note.quote, 110),
        reference
      };
    });
  }
  if (kind === 'writings') {
    const rows: ManuscriptSummary[] = await api.listWritings();
    return recordSort(rows).map((row) => ({
      key: `writing:${row.id}`,
      title: row.title?.trim() || '未命名稿件',
      subtitle: `稿件 · 更新 ${(row.updated ?? '').slice(0, 10)}`.trim(),
      resolve: async () => referenceFromWriting((await api.getWriting(row.id)).manuscript)
    }));
  }
  if (kind === 'annotations_notes' && tab === 'standalone') {
    const rows = await api.listStandaloneNotes(false);
    return newestFirst(rows.filter((note) => note.kind !== 'idea')).map((note) => {
      const reference = referenceFromStandaloneNote(note);
      return {
        key: reference.key,
        title: reference.title,
        subtitle: reference.subtitle,
        preview: compactReferenceText(note.quote || note.content, 110),
        reference
      };
    });
  }
  if (kind === 'annotations_notes' && tab === 'annotations') {
    if (!docId) return [];
    const rows = await api.listAnnotations(docId);
    return newestFirst(rows).map((row) => {
      const reference = referenceFromAnnotation(row, docName);
      return {
        key: reference.key,
        title: reference.title,
        subtitle: reference.subtitle,
        preview: compactReferenceText(row.content || row.quote, 110),
        reference
      };
    });
  }
  if (kind === 'annotations_notes' && tab === 'notes') {
    if (!docId) return [];
    const rows = await api.listNotes(docId);
    return newestFirst(rows).map((row) => {
      const reference = referenceFromNote(row, docName);
      return {
        key: reference.key,
        title: reference.title,
        subtitle: reference.subtitle,
        preview: compactReferenceText(row.content || row.quote, 110),
        reference
      };
    });
  }
  return [];
}

/** 全量/分类选择弹窗：搜索、文献切换、分页签、多选。 */
export function AgentReferenceDialog({
  api,
  kind,
  initialTab,
  currentDocumentId,
  documentNames,
  selected,
  onSelect,
  onRemove,
  onClose
}: {
  api: ApiClient;
  kind: AgentReferenceDialogKind;
  initialTab?: AgentReferenceTab;
  currentDocumentId?: string;
  documentNames?: Record<string, string>;
  selected: readonly AgentReference[];
  onSelect(reference: AgentReference): void;
  onRemove(key: string): void;
  onClose(): void;
}): JSX.Element {
  const tabs = tabsForKind(kind);
  const [tab, setTab] = useState<AgentReferenceTab | null>(() => defaultTabFor(kind, initialTab));
  const [docs, setDocs] = useState<Array<{ id: string; name: string }>>(() =>
    Object.entries(documentNames ?? {}).map(([id, name]) => ({ id, name }))
  );
  const [docId, setDocId] = useState(currentDocumentId || '');
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const resolvedCacheRef = useRef(new Map<string, AgentReference>());

  useEffect(() => {
    let cancelled = false;
    if (typeof api.listDocuments === 'function') {
      void api.listDocuments()
        .then((rows: DocumentSummary[]) => {
          if (cancelled || !Array.isArray(rows) || rows.length === 0) return;
          setDocs(rows.map((row) => ({ id: row.id, name: row.name })));
        })
        .catch(() => undefined);
    }
    return () => { cancelled = true; };
  }, [api]);

  useEffect(() => {
    if (docId || docs.length === 0) return;
    setDocId(docs[0]!.id);
  }, [docId, docs]);

  const docName = docs.find((item) => item.id === docId)?.name ?? documentNames?.[docId] ?? '';

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setCandidates([]);
    void buildCandidates(api, kind, tab, docId, docName)
      .then((rows) => {
        if (!cancelled) setCandidates(rows);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : '读取可引用条目失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [api, kind, tab, docId, docName, reloadToken]);

  useEffect(() => {
    return onHostKeyDown((event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    });
  }, [onClose]);

  const selectedKeys = useMemo(() => new Set(selected.map((item) => item.key)), [selected]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return candidates;
    return candidates.filter((candidate) =>
      `${candidate.title}\n${candidate.subtitle ?? ''}\n${candidate.preview ?? ''}`.toLowerCase().includes(needle)
    );
  }, [candidates, query]);

  const toggle = async (candidate: Candidate): Promise<void> => {
    if (selectedKeys.has(candidate.key)) {
      onRemove(candidate.key);
      return;
    }
    if (candidate.reference) {
      resolvedCacheRef.current.set(candidate.key, candidate.reference);
      onSelect(candidate.reference);
      return;
    }
    if (!candidate.resolve || busyKey) return;
    setBusyKey(candidate.key);
    setError('');
    try {
      const cached = resolvedCacheRef.current.get(candidate.key) ?? await candidate.resolve();
      resolvedCacheRef.current.set(candidate.key, cached);
      onSelect(cached);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : '读取条目内容失败');
    } finally {
      setBusyKey('');
    }
  };

  const dialog = (
    <div
      className="kr-agent-ref-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="kr-agent-ref-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={DIALOG_TITLES[kind]}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="kr-agent-ref-dialog__head">
          <div>
            <h3>{DIALOG_TITLES[kind]}</h3>
            <p>选择本次提问要引用的材料，可多选。</p>
          </div>
          <button type="button" className="kr-agent-ref-close" aria-label="关闭引用弹窗" title="关闭" onClick={onClose}>
            ×
          </button>
        </header>
        {tabs.length > 0 ? (
          <div className="kr-agent-ref-dialog__tabs" role="tablist" aria-label={DIALOG_TITLES[kind]}>
            {tabs.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={tab === item}
                className={tab === item ? 'is-active' : undefined}
                onClick={() => {
                  setTab(item);
                  setQuery('');
                }}
              >
                {TAB_LABELS[item]}
              </button>
            ))}
          </div>
        ) : null}
        <div className="kr-agent-ref-dialog__filters">
          {kind === 'annotations_notes' && (tab === 'annotations' || tab === 'notes') ? (
            <label className="kr-agent-ref-doc-select">
              <span>文献</span>
              <select
                aria-label="选择要引用的文献"
                value={docId}
                onChange={(event) => {
                  setDocId(event.target.value);
                  setQuery('');
                }}
              >
                {docs.length === 0 && docId ? (
                  <option value={docId}>{documentNames?.[docId] ?? docId}</option>
                ) : null}
                {docs.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          <input
            type="search"
            className="kr-agent-ref-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="筛选条目…"
            aria-label="搜索引用条目"
            autoFocus
          />
        </div>
        {error ? (
          <div className="kr-agent-ref-dialog__error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setReloadToken((value) => value + 1)}>重试</button>
          </div>
        ) : null}
        <div className="kr-agent-ref-dialog__list" aria-busy={loading}>
          {loading ? <p className="kr-agent-ref-panel__status">正在读取可引用条目…</p> : null}
          {!loading && filtered.length === 0 ? (
            <p className="kr-agent-ref-empty">
              {query.trim() ? '没有匹配的条目。' : '这里还没有可引用的条目。'}
            </p>
          ) : null}
          {!loading ? (
            <ul>
              {filtered.map((candidate) => {
                const checked = selectedKeys.has(candidate.key);
                return (
                  <li key={candidate.key}>
                    <button
                      type="button"
                      className={'kr-agent-ref-option' + (checked ? ' is-selected' : '')}
                      title={`${candidate.title}${candidate.subtitle ? '\n' + candidate.subtitle : ''}${candidate.preview ? '\n' + candidate.preview : ''}`}
                      aria-pressed={checked}
                      disabled={busyKey === candidate.key}
                      onClick={() => void toggle(candidate)}
                    >
                      <ReferenceOptionBody
                        title={candidate.title}
                        subtitle={candidate.subtitle}
                        preview={candidate.preview}
                        checked={checked}
                        busy={busyKey === candidate.key}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <footer className="kr-agent-ref-dialog__foot">
          <span>已选 {selected.length} 项</span>
          <div>
            {selected.length > 0 ? (
              <button type="button" className="kr-ghost" onClick={() => {
                for (const item of [...selected]) onRemove(item.key);
              }}>
                清空已选
              </button>
            ) : null}
            <button type="button" className="kr-primary" onClick={onClose}>完成</button>
          </div>
        </footer>
      </section>
    </div>
  );
  return createPortal(dialog, getAppPortalRoot());
}

/** 兼容/诊断用：获取引用类型的人类可读名。 */
export function agentReferenceKindLabel(kind: AgentReference['kind']): string {
  return AGENT_REFERENCE_KIND_LABELS[kind];
}
