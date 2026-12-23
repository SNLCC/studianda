import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type {
  ArgumentClusterRecord,
  ArgumentClusterLogEntry,
  ArgumentClusterSummary,
  ArgumentClusterUpdateInput,
  ArgumentTaskStatus
} from '@studianda/shared';
import { ArgumentAiBadge, ArgumentAiNotice, blockGeneratedCopy, blockGeneratedCopyShortcut } from './argument-ai.js';

/**
 * 论证建模 P2 类型层（探索性）：知识库 → 论证 → 类型。
 * 只做环节类型簇：候选簇归纳（只读已审阅环节）、人工通过/编辑/合并/拆分/废弃；
 * 不做路线（P3）与 agent 取用；所有产物只存本机。
 */

export interface ArgumentClustersProps {
  api: ApiClient;
  onOpenDocument?: (documentId: string, page?: number) => void;
}

const STATUS_LABEL: Record<string, string> = {
  candidate: '候选',
  reviewed: '受控',
  merged: '已合并',
  deprecated: '已废弃'
};
const CLUSTER_LOG_ACTION_LABEL: Record<string, string> = {
  create: '创建候选簇',
  update: '字段更新',
  approve: '通过为受控簇',
  'update-reopen': '编辑后回到候选',
  'merge-source': '并入其他簇（留作历史）',
  'merge-target': '接收合并成员（回候选）',
  'split-source': '拆分源簇（回候选）',
  'split-new': '拆分产出新候选簇',
  deprecate: '废弃'
};

function errText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function splitTags(value: string): string[] {
  return value
    .split(/[、,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function ArgumentClusters({ api, onOpenDocument }: ArgumentClustersProps): JSX.Element {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'candidate' | 'reviewed'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [inductTask, setInductTask] = useState<ArgumentTaskStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: '', definition: '', inclusion: '', exclusion: '', scope: '', criticalQuestions: '' });
  const [mergeTarget, setMergeTarget] = useState('');
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitForm, setSplitForm] = useState({ name: '', definition: '', picked: [] as string[] });
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState({ name: '', definition: '', scope: '', criticalQuestions: '', picked: [] as string[] });
  const [showLog, setShowLog] = useState(false);

  const clustersQuery = useQuery({ queryKey: ['argument-clusters'], queryFn: () => api.listArgumentClusters() });
  const recordsQuery = useQuery({ queryKey: ['argument-records'], queryFn: () => api.listArgumentRecords() });
  const clusters = clustersQuery.data ?? [];
  const reviewedSteps = (recordsQuery.data ?? []).reduce((sum, item) => sum + item.reviewedCount, 0);

  const detailQuery = useQuery({
    queryKey: ['argument-cluster', selectedId],
    queryFn: () => api.getArgumentCluster(selectedId as string),
    enabled: Boolean(selectedId)
  });
  const cluster = detailQuery.data ?? null;

  const reviewedRecordSummaries = (recordsQuery.data ?? []).filter((item) => item.reviewedCount > 0);
  const reviewedDetailQueries = useQueries({
    queries: creating
      ? reviewedRecordSummaries.map((item) => ({
          queryKey: ['argument-record', item.documentId],
          queryFn: () => api.getArgumentRecord(item.documentId)
        }))
      : []
  });
  const reviewedStepOptions = reviewedDetailQueries.flatMap((query) => {
    if (!query.data) return [];
    return query.data.steps
      .filter((step) => step.status === 'reviewed')
      .map((step) => ({
        key: `${query.data!.documentId}::${step.id}`,
        title: query.data!.title || query.data!.documentId,
        stepId: step.id,
        summary: step.summary
      }));
  });
  const logQuery = useQuery({
    queryKey: ['argument-cluster-log', selectedId],
    queryFn: () => api.getArgumentClusterLog(selectedId as string),
    enabled: showLog && Boolean(selectedId)
  });
  const logEntries: ArgumentClusterLogEntry[] = logQuery.data ?? [];

  useEffect(() => {
    if (!selectedId && clusters.length > 0) setSelectedId(clusters[0]!.id);
  }, [clusters, selectedId]);

  useEffect(() => {
    if (!inductTask || inductTask.status !== 'running') return undefined;
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const next = await api.getArgumentTask(inductTask.taskId);
        if (stopped) return;
        if (next.status === 'done') {
          window.clearInterval(timer);
          setInductTask(null);
          await qc.invalidateQueries({ queryKey: ['argument-clusters'] });
          const created = next.createdClusterIds?.length ?? 0;
          if (next.createdClusterIds && next.createdClusterIds.length > 0) setSelectedId(next.createdClusterIds[0]!);
          setNotice(
            created > 0
              ? `已生成 ${created} 个候选类型簇（状态：候选）；逐项审阅通过后才成为受控簇。`
              : '本次未发现满足门槛（≥2 篇文献）的候选类型簇；未创建候选簇。'
          );
        } else if (next.status === 'failed') {
          window.clearInterval(timer);
          setInductTask(null);
          setError(next.error ?? '候选簇归纳失败');
        } else {
          setInductTask(next);
        }
      } catch (pollError) {
        if (stopped) return;
        window.clearInterval(timer);
        setInductTask(null);
        setError(errText(pollError, '查询候选簇归纳任务失败'));
      }
    }, 700);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [api, inductTask, qc]);

  // 页面重新挂载时恢复仍在运行的候选簇归纳任务（任务已持久化）。
  useEffect(() => {
    let cancelled = false;
    const listTasks = (
      api as unknown as {
        listArgumentTasks?: (options: { kind: string; status: string }) => Promise<ArgumentTaskStatus[]>;
      }
    ).listArgumentTasks;
    if (!listTasks) return undefined;
    void listTasks
      .call(api, { kind: 'cluster-induct', status: 'running' })
      .then((tasks) => {
        if (!cancelled && tasks.length > 0) setInductTask((prev) => prev ?? tasks[0]!);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api]);

  const updateMutation = useMutation({
    mutationFn: (input: { id: string; patch: ArgumentClusterUpdateInput }) => api.updateArgumentCluster(input.id, input.patch),
    onSuccess: (saved) => {
      qc.setQueryData(['argument-cluster', saved.id], saved);
      void qc.invalidateQueries({ queryKey: ['argument-clusters'] });
      void qc.invalidateQueries({ queryKey: ['argument-cluster-log', saved.id] });
      void qc.invalidateQueries({ queryKey: ['argument-routes'] });
      void qc.invalidateQueries({ queryKey: ['argument-route'] });
      void qc.invalidateQueries({ queryKey: ['argument-route-evaluations'] });
      setEditing(false);
      setNotice('类型簇已保存。');
      setError('');
    },
    onError: (mutationError) => setError(errText(mutationError, '保存类型簇失败'))
  });

  const mergeMutation = useMutation({
    mutationFn: (input: { sourceId: string; targetId: string }) => api.mergeArgumentClusters(input.sourceId, input.targetId),
    onSuccess: (saved) => {
      qc.setQueryData(['argument-cluster', saved.id], saved);
      void qc.invalidateQueries({ queryKey: ['argument-clusters'] });
      void qc.invalidateQueries({ queryKey: ['argument-cluster-log'] });
      void qc.invalidateQueries({ queryKey: ['argument-routes'] });
      void qc.invalidateQueries({ queryKey: ['argument-route'] });
      void qc.invalidateQueries({ queryKey: ['argument-route-evaluations'] });
      setSelectedId(saved.id);
      setMergeTarget('');
      setNotice('已合并：源簇保留为历史，目标簇回到候选；引用源簇的路线已迁移到目标簇并降为候选，均需重新审阅通过。');
      setError('');
    },
    onError: (mutationError) => setError(errText(mutationError, '合并类型簇失败'))
  });

  const splitMutation = useMutation({
    mutationFn: (input: { id: string; name: string; definition: string; picked: string[] }) =>
      api.splitArgumentCluster(input.id, {
        name: input.name,
        definition: input.definition,
        members: input.picked.map((key) => {
          const [documentId, stepId] = key.split('::');
          return { documentId: documentId ?? '', stepId: stepId ?? '' };
        })
      }),
    onSuccess: (saved) => {
      qc.setQueryData(['argument-cluster', saved.id], saved);
      void qc.invalidateQueries({ queryKey: ['argument-clusters'] });
      void qc.invalidateQueries({ queryKey: ['argument-cluster-log'] });
      void qc.invalidateQueries({ queryKey: ['argument-routes'] });
      void qc.invalidateQueries({ queryKey: ['argument-route'] });
      void qc.invalidateQueries({ queryKey: ['argument-route-evaluations'] });
      setSelectedId(saved.id);
      setSplitOpen(false);
      setSplitForm({ name: '', definition: '', picked: [] });
      setNotice('已拆出新候选簇；源簇与新簇都需重新审阅通过。');
      setError('');
    },
    onError: (mutationError) => setError(errText(mutationError, '拆分类型簇失败'))
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createArgumentCluster({
        name: createForm.name,
        definition: createForm.definition,
        scope: createForm.scope,
        profile: {
          criticalQuestions: createForm.criticalQuestions
            .split(/\n+/)
            .map((item) => item.trim())
            .filter(Boolean)
        },
        members: createForm.picked.map((key) => {
          const [documentId, stepId] = key.split('::');
          return { documentId: documentId ?? '', stepId: stepId ?? '' };
        })
      }),
    onSuccess: (saved) => {
      qc.setQueryData(['argument-cluster', saved.id], saved);
      void qc.invalidateQueries({ queryKey: ['argument-clusters'] });
      setSelectedId(saved.id);
      setCreating(false);
      setCreateForm({ name: '', definition: '', scope: '', criticalQuestions: '', picked: [] });
      setEditing(false);
      setShowLog(false);
      setNotice('已手动新建候选簇；请补全定义/审阅成员后通过为受控簇。');
      setError('');
    },
    onError: (mutationError) => setError(errText(mutationError, '新建类型簇失败'))
  });

  const startInduct = async (): Promise<void> => {
    setError('');
    setNotice('');
    try {
      const { taskId } = await api.startArgumentClusterInduct();
      setInductTask({ taskId, documentId: '', status: 'running', stage: 'load', done: 0, total: 1, kind: 'cluster-induct' });
    } catch (startError) {
      setError(errText(startError, '发起候选簇归纳失败'));
    }
  };

  const filtered = clusters.filter((item) => {
    if (filter === 'all') return true;
    return item.status === filter;
  });

  const beginEdit = (): void => {
    if (!cluster) return;
    setForm({
      name: cluster.name,
      definition: cluster.definition,
    inclusion: cluster.inclusion,
    exclusion: cluster.exclusion,
    scope: cluster.scope,
    criticalQuestions: (cluster.profile?.criticalQuestions ?? []).join('\n')
    });
    setEditing(true);
  };

  const saveEdit = (): void => {
    if (!cluster) return;
    updateMutation.mutate({
      id: cluster.id,
      patch: {
        name: form.name,
        definition: form.definition,
      inclusion: form.inclusion,
      exclusion: form.exclusion,
      scope: form.scope,
      profile: {
        ...(cluster.profile ?? {}),
        criticalQuestions: form.criticalQuestions
          .split(/\n+/)
          .map((item) => item.trim())
          .filter(Boolean)
      }
      }
    });
  };

  const memberKey = (documentId: string, stepId: string): string => `${documentId}::${stepId}`;
  const mergeTargets = useMemo<ArgumentClusterSummary[]>(
    () => clusters.filter((item) => item.id !== cluster?.id && item.status !== 'merged' && item.status !== 'deprecated'),
    [clusters, cluster?.id]
  );

  return (
    <div
      className="kr-argument__clusters"
      data-ai-generated="true"
      onCopy={blockGeneratedCopy}
      onCut={blockGeneratedCopy}
      onKeyDown={blockGeneratedCopyShortcut}
    >
      <header className="kr-argument__head">
        <div>
          <div className="kr-argument__title-row">
            <h3>环节类型簇</h3>
            <ArgumentAiBadge title="类型簇由 AI 模型归纳或人工编辑生成" />
          </div>
          <p>
            P2 探索性：由已审阅环节归纳候选项，或手动新建候选簇；经人审成为受控簇。待审阅、来源失效的环节不会进入归纳；成员步骤/原文变化会使受控簇立即标为「已失效」，并传播阻止路线发布与 agent 取用。
          </p>
        </div>
        <div className="kr-argument__head-actions">
          <span className="kr-argument__stat">已审阅环节 {reviewedSteps} 条 · 类型簇 {clusters.length}</span>
          <button
            type="button"
            className="kr-structure__btn"
            onClick={() => {
              setCreating((prev) => !prev);
              setEditing(false);
              setError('');
            }}
          >
            {creating ? '收起新建' : '新建候选簇'}
          </button>
          <button
            type="button"
            className="kr-structure__btn is-primary"
            disabled={Boolean(inductTask) || reviewedSteps < 2}
            title={reviewedSteps < 2 ? '至少需要 2 条来自不同文献的已审阅环节' : '只读取已审阅环节归纳候选簇'}
            onClick={() => void startInduct()}
          >
            {inductTask ? '候选簇归纳中…' : '归纳候选簇'}
          </button>
        </div>
      </header>
      <ArgumentAiNotice text="类型簇由 AI 模型从已审阅环节归纳或人工编辑生成（含人工审阅），" />
      {inductTask ? (
        <div className="kr-argument__task" role="status" aria-live="polite">
          <span className="kr-structure__spinner" aria-hidden="true" />
          <span>
            正在从已审阅环节归纳候选类型簇…（
            {inductTask.stage === 'infer' ? '模型归纳' : inductTask.stage === 'commit' ? '写入候选簇' : '校验实例引用'}
            ）
          </span>
        </div>
      ) : null}
      {notice ? (
        <div className="kr-argument__notice" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="关闭类型簇提示" onClick={() => setNotice('')}>
            ×
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="kr-argument__error" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="关闭类型簇错误" onClick={() => setError('')}>
            ×
          </button>
        </div>
      ) : null}

      {creating ? (
        <div className="kr-argument__editor" aria-label="新建候选类型簇">
          <h4 className="kr-argument__h3">手动新建候选簇</h4>
          <p className="kr-argument__hint">
            可先从已审阅环节勾选成员（也可以先建空候选簇再补全）；新建仅为候选，通过为受控簇仍需名称、定义、≥3 条实例且来自 ≥3 篇不同文献。
          </p>
          <div className="kr-argument__grid2">
            <label className="kr-argument__field">
              <span>簇名（功能名，不用主题词）</span>
              <input
                value={createForm.name}
                onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })}
                aria-label="新建簇名"
              />
            </label>
            <label className="kr-argument__field">
              <span>适用范围（可空）</span>
              <input
                value={createForm.scope}
                onChange={(event) => setCreateForm({ ...createForm, scope: event.target.value })}
                aria-label="新建簇适用范围"
              />
            </label>
          </div>
          <label className="kr-argument__field">
            <span>定义</span>
            <textarea
              value={createForm.definition}
              rows={2}
              onChange={(event) => setCreateForm({ ...createForm, definition: event.target.value })}
              aria-label="新建簇定义"
            />
          </label>
          <label className="kr-argument__field">
            <span>语用批评性问题（每行一条，可空）</span>
            <textarea
              value={createForm.criticalQuestions}
              rows={2}
              onChange={(event) => setCreateForm({ ...createForm, criticalQuestions: event.target.value })}
              aria-label="新建簇批评性问题"
            />
          </label>
          <div className="kr-argument__field">
            <span>从已审阅环节选择成员（可选；仅显示当前已审阅步骤）</span>
            {recordsQuery.isLoading || reviewedDetailQueries.some((query) => query.isLoading) ? (
              <p className="kr-argument__hint">加载已审阅环节…</p>
            ) : reviewedStepOptions.length === 0 ? (
              <p className="kr-argument__hint">还没有已审阅环节；可先建空候选簇，或先去实例页审阅。</p>
            ) : (
              <div className="kr-argument__members">
                {reviewedStepOptions.map((item) => (
                  <label key={item.key} className="kr-argument__member-pick">
                    <input
                      type="checkbox"
                      checked={createForm.picked.includes(item.key)}
                      onChange={(event) =>
                        setCreateForm({
                          ...createForm,
                          picked: event.target.checked
                            ? [...createForm.picked, item.key]
                            : createForm.picked.filter((key) => key !== item.key)
                        })
                      }
                    />
                    <span>
                      {item.title} · {item.stepId}：{item.summary}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="kr-argument__editor-actions">
            <button
              type="button"
              className="kr-structure__btn is-primary"
              disabled={createMutation.isPending || !createForm.name.trim()}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? '新建中…' : '创建候选簇'}
            </button>
            <button type="button" className="kr-structure__btn" onClick={() => setCreating(false)}>
              取消
            </button>
          </div>
        </div>
      ) : null}

      <div className="kr-argument__layout">
        <aside className="kr-argument__side">
          <div className="kr-argument__filters" role="group" aria-label="按状态筛选类型簇">
            {(
              [
                ['all', '全部'],
                ['candidate', '候选'],
                ['reviewed', '受控']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`kr-argument__filter${filter === key ? ' is-active' : ''}`}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          {clustersQuery.isLoading ? <p className="kr-argument__hint">加载中…</p> : null}
          {clustersQuery.isError ? (
            <p className="kr-argument__hint" role="alert">
              {errText(clustersQuery.error, '加载类型簇失败')}
            </p>
          ) : null}
          {!clustersQuery.isLoading && clusters.length === 0 ? (
            <div className="kr-argument__empty">
              <p>还没有类型簇。</p>
              <p>
                {reviewedSteps < 2
                  ? '先在实例页审阅至少 2 条环节，再点「归纳候选簇」。'
                  : '点「归纳候选簇」让模型从已审阅环节提出候选。'}
              </p>
            </div>
          ) : null}
          {clusters.length > 0 && filtered.length === 0 ? <p className="kr-argument__hint">当前筛选下没有类型簇。</p> : null}
          <ul className="kr-argument__records" aria-label="类型簇列表">
            {filtered.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`kr-argument__record-row${selectedId === item.id ? ' is-active' : ''}`}
                  aria-current={selectedId === item.id ? 'true' : undefined}
                  onClick={() => {
                    setSelectedId(item.id);
                    setEditing(false);
                    setSplitOpen(false);
                    setMergeTarget('');
                    setShowLog(false);
                  }}
                >
                  <span className="kr-argument__record-title">{item.name}</span>
                  <span className="kr-argument__record-meta">
                    <ArgumentAiBadge title="该类型簇由 AI 模型归纳或人工编辑生成" />
                    <span className={`kr-argument__badge is-${item.status}`}>{STATUS_LABEL[item.status] ?? item.status}</span>
                    {item.stale ? (
                      <span className="kr-argument__badge is-candidate" title={item.staleReason}>
                        已失效
                      </span>
                    ) : null}
                    <span>
                      {item.distinctPapers} 篇 · {item.memberCount} 实例 · v{item.version}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="kr-argument__main" aria-label="类型簇详情">
          {!selectedId ? (
            <div className="kr-argument__empty">
              <p>选择左侧类型簇查看详情；没有簇时可先归纳候选簇。</p>
            </div>
          ) : null}
          {selectedId && detailQuery.isLoading ? <p className="kr-argument__hint">加载类型簇…</p> : null}
          {selectedId && detailQuery.isError ? (
            <p className="kr-argument__hint" role="alert">
              {errText(detailQuery.error, '加载类型簇失败')}
            </p>
          ) : null}
          {cluster ? (
            <>
              <div className="kr-argument__record-head">
                <div>
                  <h3>{cluster.name}</h3>
                  <p className="kr-argument__hint">
                    <ArgumentAiBadge title="该类型簇由 AI 模型归纳或人工编辑生成" />{' '}
                    <span className={`kr-argument__badge is-${cluster.status}`}>{STATUS_LABEL[cluster.status] ?? cluster.status}</span>{' '}
                    {cluster.stale ? (
                      <>
                        <span className="kr-argument__badge is-candidate">已失效</span>{' '}
                      </>
                    ) : null}
                    v{cluster.version} · {new Set(cluster.members.map((m) => m.documentId)).size} 篇 · {cluster.members.length} 实例
                    {cluster.aliases.length > 0 ? ` · 别名：${cluster.aliases.join(' / ')}` : ''}
                  </p>
                </div>
                <div className="kr-argument__record-actions">
                  <button
                    type="button"
                    className="kr-structure__btn"
                    aria-expanded={showLog}
                    onClick={() => {
                      setShowLog((prev) => !prev);
                      if (!showLog) void qc.invalidateQueries({ queryKey: ['argument-cluster-log', cluster.id] });
                    }}
                  >
                    {showLog ? '收起日志' : '演化日志'}
                  </button>
                  {cluster.status === 'candidate' ? (
                    <button
                      type="button"
                      className="kr-structure__btn is-primary"
                      disabled={updateMutation.isPending}
                      onClick={() => updateMutation.mutate({ id: cluster.id, patch: { status: 'reviewed' } })}
                    >
                      通过为受控簇
                    </button>
                  ) : null}
                  {cluster.status !== 'merged' && cluster.status !== 'deprecated' ? (
                    <>
                      <button type="button" className="kr-structure__btn" disabled={updateMutation.isPending} onClick={beginEdit}>
                        编辑
                      </button>
                      {cluster.status === 'reviewed' ? (
                        <button
                          type="button"
                          className="kr-structure__btn is-quiet"
                          disabled={updateMutation.isPending}
                          onClick={() => updateMutation.mutate({ id: cluster.id, patch: { status: 'deprecated' } })}
                        >
                          废弃
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>

              {cluster.stale ? (
                <div className="kr-argument__error" role="alert">
                  <span>
                    依赖已失效：{cluster.staleReason}。该簇仍按上次审阅保留受控/候选标记，但不可用于路线取用或重新通过；请重新审阅对应实例或编辑回到候选。
                  </span>
                </div>
              ) : null}

              {showLog ? (
                <div className="kr-argument__history" aria-label="类型簇演化日志">
                  <h4 className="kr-argument__h3">演化日志</h4>
                  {logQuery.isLoading ? <p className="kr-argument__hint">加载日志…</p> : null}
                  {logQuery.isError ? (
                    <p className="kr-argument__hint" role="alert">
                      {errText(logQuery.error, '加载类型簇日志失败')}
                    </p>
                  ) : null}
                  {!logQuery.isLoading && logEntries.length === 0 ? <p className="kr-argument__hint">还没有日志。</p> : null}
                  <ul className="kr-argument__route-list">
                    {logEntries.map((entry, index) => (
                      <li key={`${entry.created}-${index}`}>
                        <b>{CLUSTER_LOG_ACTION_LABEL[entry.action] ?? entry.action}</b> ·{' '}
                        {new Date(entry.created).toLocaleString('zh-CN')} · {entry.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {editing ? (
                <div className="kr-argument__editor" aria-label="编辑类型簇">
                  <label className="kr-argument__field">
                    <span>簇名（功能名，不用主题词）</span>
                    <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} aria-label="簇名" />
                  </label>
                  <label className="kr-argument__field">
                    <span>定义</span>
                    <textarea value={form.definition} rows={2} onChange={(event) => setForm({ ...form, definition: event.target.value })} aria-label="簇定义" />
                  </label>
                  <div className="kr-argument__grid2">
                    <label className="kr-argument__field">
                      <span>纳入标准</span>
                      <input value={form.inclusion} onChange={(event) => setForm({ ...form, inclusion: event.target.value })} aria-label="纳入标准" />
                    </label>
                    <label className="kr-argument__field">
                      <span>排除标准</span>
                      <input value={form.exclusion} onChange={(event) => setForm({ ...form, exclusion: event.target.value })} aria-label="排除标准" />
                    </label>
                  </div>
                  <label className="kr-argument__field">
                    <span>适用范围（可空）</span>
                    <input value={form.scope} onChange={(event) => setForm({ ...form, scope: event.target.value })} aria-label="适用范围" />
                  </label>
                  <label className="kr-argument__field">
                    <span>语用批评性问题（每行一条，可空；追问视角，不自动判谬误）</span>
                    <textarea
                      rows={3}
                      value={form.criticalQuestions}
                      onChange={(event) => setForm({ ...form, criticalQuestions: event.target.value })}
                      aria-label="语用批评性问题"
                    />
                  </label>
                  {cluster.status === 'reviewed' ? (
                    <p className="kr-argument__hint">该簇当前为受控状态：保存语义修改会生成新版本并回到候选，需重新通过。</p>
                  ) : null}
                  <div className="kr-argument__editor-actions">
                    <button type="button" className="kr-structure__btn is-primary" disabled={updateMutation.isPending || !form.name.trim()} onClick={saveEdit}>
                      保存修改
                    </button>
                    <button type="button" className="kr-structure__btn" onClick={() => setEditing(false)}>
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="kr-argument__summary">{cluster.definition || '（尚无定义：请编辑补全后再通过）'}</p>
                  <div className="kr-argument__facets">
                    {([['纳入', cluster.inclusion], ['排除', cluster.exclusion], ['范围', cluster.scope]] as Array<[string, string]>)
                      .filter(([, value]) => Boolean(value))
                      .map(([label, value]) => (
                        <span key={label} className="kr-argument__facet">
                          <b>{label}</b>
                          {value}
                        </span>
                      ))}
                    {(['dialecticalFunction', 'inferenceForm', 'materialKind', 'targetKind'] as const).map((key) => {
                      const values = cluster.profile?.[key];
                      return values && values.length > 0 ? (
                        <span key={key} className="kr-argument__facet">
                          <b>{key}</b>
                          {values.join(' / ')}
                        </span>
                      ) : null;
                    })}
                  </div>
                  {cluster.profile?.criticalQuestions && cluster.profile.criticalQuestions.length > 0 ? (
                    <div className="kr-argument__crit-questions" aria-label="簇的语用批评性问题">
                      <b>语用批评性问题（追问，不自动判谬误）</b>
                      <ul className="kr-argument__lens-list">
                        {cluster.profile.criticalQuestions.map((question, index) => (
                          <li key={index}>{question}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {cluster.status !== 'merged' && cluster.status !== 'deprecated' ? (
                    <div className="kr-argument__step-actions">
                      <select
                        className="kr-structure__select"
                        aria-label="合并目标类型簇"
                        value={mergeTarget}
                        onChange={(event) => setMergeTarget(event.target.value)}
                        disabled={mergeTargets.length === 0}
                      >
                        <option value="">{mergeTargets.length === 0 ? '没有可合并的其他簇' : '选择合并目标…'}</option>
                        {mergeTargets.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}（{STATUS_LABEL[item.status]}，{item.distinctPapers} 篇）
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="kr-structure__btn"
                        disabled={!mergeTarget || mergeMutation.isPending}
                        onClick={() => mergeMutation.mutate({ sourceId: cluster.id, targetId: mergeTarget })}
                      >
                        合并到此簇
                      </button>
                      <button
                        type="button"
                        className="kr-structure__btn is-quiet"
                        disabled={cluster.members.length < 2}
                        onClick={() => {
                          setSplitOpen((prev) => !prev);
                          setSplitForm({ name: '', definition: '', picked: [] });
                        }}
                      >
                        {splitOpen ? '收起拆分' : '拆分…'}
                      </button>
                    </div>
                  ) : null}
                  {splitOpen ? (
                    <div className="kr-argument__editor" aria-label="拆分类型簇">
                      <p className="kr-argument__hint">勾选要移入新候选簇的成员；源簇与新簇都回到候选待重审。</p>
                      <div className="kr-argument__grid2">
                        <label className="kr-argument__field">
                          <span>新簇名</span>
                          <input value={splitForm.name} onChange={(event) => setSplitForm({ ...splitForm, name: event.target.value })} aria-label="新簇名" />
                        </label>
                        <label className="kr-argument__field">
                          <span>新簇定义</span>
                          <input value={splitForm.definition} onChange={(event) => setSplitForm({ ...splitForm, definition: event.target.value })} aria-label="新簇定义" />
                        </label>
                      </div>
                      <div className="kr-argument__members">
                        {cluster.members.map((member) => {
                          const key = memberKey(member.documentId, member.stepId);
                          const checked = splitForm.picked.includes(key);
                          return (
                            <label key={key} className="kr-argument__member-pick">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(event) =>
                                  setSplitForm({
                                    ...splitForm,
                                    picked: event.target.checked
                                      ? [...splitForm.picked, key]
                                      : splitForm.picked.filter((item) => item !== key)
                                  })
                                }
                              />
                              <span>
                                {member.paperTitle ?? member.documentId} · {member.stepId}：{member.stepSummary ?? '（无摘要）'}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      <div className="kr-argument__editor-actions">
                        <button
                          type="button"
                          className="kr-structure__btn is-primary"
                          disabled={splitMutation.isPending || !splitForm.name.trim() || splitForm.picked.length === 0}
                          onClick={() => splitMutation.mutate({ id: cluster.id, name: splitForm.name, definition: splitForm.definition, picked: splitForm.picked })}
                        >
                          拆分为新候选簇
                        </button>
                        <button type="button" className="kr-structure__btn" onClick={() => setSplitOpen(false)}>
                          取消
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <h4 className="kr-argument__h3">成员实例（{cluster.members.length}）</h4>
                  {cluster.members.length === 0 ? (
                    <p className="kr-argument__hint">
                      还没有成员实例；通过为受控簇至少需要 3 条实例且来自 3 篇不同文献（候选簇可由 ≥2 篇的归纳提出）。
                    </p>
                  ) : (
                    <ul className="kr-argument__members">
                      {cluster.members.map((member) => (
                        <li key={memberKey(member.documentId, member.stepId)} className="kr-argument__member">
                          <div className="kr-argument__member-head">
                            <span>
                              {member.paperTitle ?? member.documentId} · {member.stepId}
                            </span>
                            {onOpenDocument && member.anchorPage !== undefined ? (
                              <button
                                type="button"
                                className="kr-structure__link kr-argument__linkish"
                                onClick={() => onOpenDocument(member.documentId, member.anchorPage)}
                              >
                                在原文中查看
                              </button>
                            ) : null}
                          </div>
                          <p className="kr-argument__hint">{member.stepSummary ?? '（对应步骤已不存在）'}</p>
                          {member.anchorQuote ? <blockquote className="kr-argument__member-quote">{member.anchorQuote}</blockquote> : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
