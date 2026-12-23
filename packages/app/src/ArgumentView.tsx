import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import { isExtractableDocument } from '@studianda/shared';
import type {
  ArgumentRecord,
  ArgumentStep,
  ArgumentStepStatus,
  ArgumentTaskStatus,
  DocumentSummary
} from '@studianda/shared';
import { ArgumentClusters } from './ArgumentClusters.js';
import { ArgumentRoutes } from './ArgumentRoutes.js';
import { ArgumentLenses } from './ArgumentLenses.js';
import { ArgumentLensEditor } from './ArgumentLensEditor.js';
import { ArgumentAiBadge, ArgumentAiNotice, blockGeneratedCopy, blockGeneratedCopyShortcut } from './argument-ai.js';

/**
 * 论证建模（探索性）：知识库 → 论证（与文献结构并列的知识域）。
 *
 * 口径（2026-12-17 维护者决定跳过 P0 剩余部分、进入 P1 探索性实现）：
 * - 只做实例层：拆论证（模型初标 → candidate）、逐条审阅（通过/驳回/退回）、摘要与分面编辑；
 * - 暂不做类型簇、路线归纳、留出评估、agent 取用与写作助手接入；
 * - 记录只存本机；页面内所有语义编辑使已审步骤回到 candidate，须再次通过；
 * - 这是内部探索性实现：不宣称达到试点可靠性门槛。
 */

export interface ArgumentViewProps {
  api: ApiClient;
  documents: DocumentSummary[];
  /** 跳原文：知识库已有的 onOpenDocument(documentId, page) 回调。 */
  onOpenDocument?: (documentId: string, page?: number) => void;
  /** 进入论证域时的默认子视图（总览/总库的深链）；缺省为实例。 */
  initialSubTab?: 'instances' | 'clusters' | 'routes';
  /** 从总库定位到某篇文献：已有记录则选中，无记录且可拆则打开选择器。 */
  focusDocumentId?: string | null;
}

const RECORD_STATUS_LABEL: Record<string, string> = {
  candidate: '待审阅',
  reviewed: '已审阅',
  not_applicable: '不适用'
};
const STEP_STATUS_LABEL: Record<string, string> = {
  candidate: '待审阅',
  reviewed: '已通过',
  rejected: '已驳回'
};
function splitList(value: string): string[] {
  const list = value
    .split(/[、,，;；\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  return list.length > 0 ? list : ['未识别'];
}

function stepStatus(step: ArgumentStep): ArgumentStepStatus {
  return step.status === 'reviewed' || step.status === 'rejected' ? step.status : 'candidate';
}

function recordStatusLabel(record: ArgumentRecord): string {
  return RECORD_STATUS_LABEL[record.status] ?? record.status;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

interface StepEditorProps {
  step: ArgumentStep;
  propositionStatement: (id: string) => string;
  saving: boolean;
  onSave: (patch: Pick<ArgumentStep, 'summary' | 'facets'>, approve: boolean) => void;
  onCancel: () => void;
  onReject: () => void;
  onOpenAnchor: (blockId: string) => void;
}

function StepEditor(props: StepEditorProps): JSX.Element {
  const { step } = props;
  const [summary, setSummary] = useState(step.summary);
  const [func, setFunc] = useState(step.facets.dialecticalFunction.join('、'));
  const [form, setForm] = useState(step.facets.inferenceForm.join('、'));
  const [material, setMaterial] = useState(step.facets.materialKind.join('、'));
  const [targetKind, setTargetKind] = useState(step.facets.targetKind.join('、'));
  const [notes, setNotes] = useState(step.facets.notes ?? '');
  const st = stepStatus(step);

  const save = (approve: boolean): void => {
    props.onSave(
      {
      summary: summary.trim(),
      facets: {
        dialecticalFunction: splitList(func),
        inferenceForm: splitList(form),
        materialKind: splitList(material),
        targetKind: splitList(targetKind),
        ...(notes.trim() ? { notes: notes.trim() } : {})
      }
      },
      approve
    );
  };

  return (
    <div className="kr-argument__editor" aria-label={`编辑 ${step.id}`}>
      <label className="kr-argument__field">
        <span>这一步做什么（标注者的话）</span>
        <textarea
          value={summary}
          rows={2}
          onChange={(event) => setSummary(event.target.value)}
          aria-label={`${step.id} 摘要`}
        />
      </label>
      <div className="kr-argument__grid2">
        <label className="kr-argument__field">
          <span>论辩功能（、分隔）</span>
          <input value={func} onChange={(event) => setFunc(event.target.value)} aria-label={`${step.id} 论辩功能`} />
        </label>
        <label className="kr-argument__field">
          <span>推理形式（、分隔）</span>
          <input value={form} onChange={(event) => setForm(event.target.value)} aria-label={`${step.id} 推理形式`} />
        </label>
        <label className="kr-argument__field">
          <span>材料类型（、分隔）</span>
          <input
            value={material}
            onChange={(event) => setMaterial(event.target.value)}
            aria-label={`${step.id} 材料类型`}
          />
        </label>
        <label className="kr-argument__field">
          <span>目标类型（、分隔）</span>
          <input
            value={targetKind}
            onChange={(event) => setTargetKind(event.target.value)}
            aria-label={`${step.id} 目标类型`}
          />
        </label>
      </div>
      <label className="kr-argument__field">
        <span>分面备注（可空）</span>
        <input value={notes} onChange={(event) => setNotes(event.target.value)} aria-label={`${step.id} 分面备注`} />
      </label>
      <p className="kr-argument__hint">保存语义编辑会把这一步重置为「待审阅」，需要重新通过。</p>
      <div className="kr-argument__editor-actions">
        <button
          type="button"
          className="kr-structure__btn is-primary"
          disabled={props.saving || !summary.trim()}
          onClick={() => save(false)}
        >
          保存修改
        </button>
        <button type="button" className="kr-structure__btn" disabled={props.saving} onClick={props.onCancel}>
          取消
        </button>
        <span className="kr-argument__spacer" />
        {st !== 'reviewed' ? (
          <button
            type="button"
            className="kr-structure__btn is-primary"
            disabled={props.saving}
            onClick={() => save(true)}
            title="先保存当前修改再通过"
          >
            保存并通过
          </button>
        ) : null}
        {st !== 'rejected' ? (
          <button type="button" className="kr-structure__btn" disabled={props.saving} onClick={props.onReject}>
            驳回
          </button>
        ) : null}
      </div>
      {step.anchors.map((anchor, index) => (
        <div key={`${anchor.blockId}-${index}`} className="kr-argument__quote">
          <blockquote>{anchor.quote}</blockquote>
          <div className="kr-argument__quote-meta">
            <span>
              原文 · p{anchor.page ?? '?'} · {anchor.blockId} · 已校验
            </span>
            {props.onOpenAnchor ? (
              <button
                type="button"
                className="kr-structure__link kr-argument__linkish"
                onClick={() => props.onOpenAnchor(anchor.blockId)}
              >
                在原文中查看
              </button>
            ) : null}
          </div>
        </div>
      ))}
      <div className="kr-argument__targets">
        {step.targets.length === 0 ? (
          <span className="kr-argument__hint">未指向任何命题（该步骤仍可保存，但审阅时请留意）。</span>
        ) : (
          step.targets.map((target) => (
            <span key={`${target.propositionId}-${target.stance}`} className="kr-argument__chip">
              指向 {target.propositionId} · {target.stance} · {target.basis === 'stated' ? '原文' : '推断'}：
              {props.propositionStatement(target.propositionId)}
            </span>
          ))
        )}
      </div>
    </div>
  );
}

export function ArgumentView({
  api,
  documents,
  onOpenDocument,
  initialSubTab = 'instances',
  focusDocumentId = null
}: ArgumentViewProps): JSX.Element {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'candidate' | 'reviewed'>('all');
  const [subTab, setSubTab] = useState<'instances' | 'clusters' | 'routes'>(initialSubTab);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [editingLensStepId, setEditingLensStepId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [extractTask, setExtractTask] = useState<{ documentId: string; status: ArgumentTaskStatus } | null>(null);

  const recordsQuery = useQuery({
    queryKey: ['argument-records'],
    queryFn: () => api.listArgumentRecords()
  });
  const records = recordsQuery.data ?? [];

  const detailQuery = useQuery({
    queryKey: ['argument-record', selectedId],
    queryFn: () => api.getArgumentRecord(selectedId as string),
    enabled: Boolean(selectedId)
  });
  const record = detailQuery.data ?? null;
  const coverage = record?.extractionCoverage ?? null;
  const coverageSplitBlocks = coverage?.splitBlocks ?? 0;
  const coverageSplitPieces = coverage?.splitPieces ?? 0;
  const coverageUnsplittableBlocks = coverage?.unsplittableBlocks ?? 0;
  const coverageBoundaryWhitespaceNormalized = coverage?.boundaryWhitespaceNormalized ?? 0;
  const coverageDeduped = coverage
    ? {
        steps: coverage.dedupedSteps ?? 0,
        propositions: coverage.dedupedPropositions ?? 0,
        materials: coverage.dedupedMaterials ?? 0,
        questions: coverage.dedupedQuestions ?? 0
      }
    : { steps: 0, propositions: 0, materials: 0, questions: 0 };
  const coverageHasAlert = Boolean(
    coverage &&
      (!coverage.fullCoverage ||
        coverageUnsplittableBlocks > 0 ||
        ((coverage.oversizedBlocks ?? 0) > 0 && coverageSplitBlocks === 0))
  );
  const historyQuery = useQuery({
    queryKey: ['argument-record-history', record?.documentId, record?.updated],
    queryFn: () => api.getArgumentRecordHistory(record!.documentId),
    enabled: showHistory && Boolean(record?.documentId)
  });
  const historyEntries = historyQuery.data ?? [];

  useEffect(() => {
    setEditingStepId(null);
    setEditingLensStepId(null);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId && records.length > 0) setSelectedId(records[0]!.documentId);
  }, [records, selectedId]);

  // 总库深链定位：有记录的文献直接选中；还没有记录且属于可拆论文的，打开选择器让用户确认后再发起。
  useEffect(() => {
    if (!focusDocumentId || !recordsQuery.isSuccess) return;
    if (records.some((item) => item.documentId === focusDocumentId)) {
      setSelectedId(focusDocumentId);
      setSubTab('instances');
      return;
    }
    const targetDocument = documents.find((doc) => doc.id === focusDocumentId);
    if (targetDocument && isExtractableDocument(targetDocument)) setPickerOpen(true);
  }, [focusDocumentId, recordsQuery.isSuccess, records, documents]);

  // 抽取任务轮询（P1 任务在服务端内存；间隔 700ms；切走页面组件卸载后任务仍在服务端，回来重开需重新发起）。
  useEffect(() => {
    if (!extractTask || extractTask.status.status !== 'running') return undefined;
    const { taskId, documentId } = extractTask.status;
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const status = await api.getArgumentTask(taskId);
        if (stopped) return;
        if (status.status === 'done') {
          window.clearInterval(timer);
          setExtractTask(null);
          await Promise.all([
            qc.invalidateQueries({ queryKey: ['argument-records'] }),
            qc.invalidateQueries({ queryKey: ['argument-record', documentId] })
          ]);
          invalidateArgumentDependents();
          setSelectedId(documentId);
          setNotice('模型初标已生成（状态：候选），请逐条审阅；未通过前不会进入任何后续归纳。');
        } else if (status.status === 'failed') {
          window.clearInterval(timer);
          setExtractTask(null);
          setError(status.error ?? '论证抽取失败');
        } else {
          setExtractTask((prev) => (prev ? { ...prev, status } : prev));
        }
      } catch (pollError) {
        if (stopped) return;
        window.clearInterval(timer);
        setExtractTask(null);
        setError(errorText(pollError, '查询论证抽取任务失败'));
      }
    }, 700);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [api, extractTask, qc]);

  // 跨页/重新挂载恢复：查询当前仍为 running 的抽取任务并继续轮询（服务端任务已持久化）。
  useEffect(() => {
    let cancelled = false;
    const listTasks = (
      api as unknown as {
        listArgumentTasks?: (options: { kind: string; status: string }) => Promise<ArgumentTaskStatus[]>;
      }
    ).listArgumentTasks;
    if (!listTasks) return undefined;
    void listTasks
      .call(api, { kind: 'extract', status: 'running' })
      .then((tasks) => {
        if (cancelled || tasks.length === 0) return;
        setExtractTask((prev) => prev ?? { documentId: tasks[0]!.documentId, status: tasks[0]! });
      })
      .catch(() => {
        // 恢复失败不阻断正常使用：没有轮询即视为没有可恢复任务。
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  /** 记录步骤/来源变化后，簇/路线/取用状态依赖它，必须让所有依赖查询重新计算 stale。 */
  const invalidateArgumentDependents = (): void => {
    for (const queryKey of [
      'argument-clusters',
      'argument-cluster',
      'argument-cluster-log',
      'argument-routes',
      'argument-route',
      'argument-route-evaluations'
    ] as const) {
      void qc.invalidateQueries({ queryKey: [queryKey] });
    }
  };

  const saveMutation = useMutation({
    mutationFn: (next: ArgumentRecord) => api.saveArgumentRecord(next),
    onSuccess: (saved) => {
      qc.setQueryData(['argument-record', saved.documentId], saved);
      void qc.invalidateQueries({ queryKey: ['argument-records'] });
      invalidateArgumentDependents();
      setNotice('已保存。');
      setError('');
    },
    onError: (saveError) => setError(errorText(saveError, '保存论证记录失败'))
  });

  const restoreRecordMutation = useMutation({
    mutationFn: (historyId: number) => api.restoreArgumentRecordVersion(record!.documentId, historyId),
    onSuccess: (restored) => {
      qc.setQueryData(['argument-record', restored.documentId], restored);
      void qc.invalidateQueries({ queryKey: ['argument-records'] });
      void qc.invalidateQueries({ queryKey: ['argument-record-history', restored.documentId] });
      invalidateArgumentDependents();
      setEditingStepId(null);
      setEditingLensStepId(null);
      setNotice('已恢复历史版本为当前候选记录（所有步骤需重新审阅；恢复前的记录已归档保留）。');
      setError('');
    },
    onError: (restoreError) => setError(errorText(restoreError, '恢复历史版本失败'))
  });

  const filtered = useMemo(
    () =>
      records.filter((item) => {
        if (filter === 'all') return true;
        if (filter === 'candidate') return item.status === 'candidate';
        return item.status === 'reviewed' || item.status === 'not_applicable';
      }),
    [records, filter]
  );

  const recordIds = useMemo(() => new Set(records.map((item) => item.documentId)), [records]);
  /**
   * 论证拆解准入与文献结构一致：只拆论文。
   * 自动排除著作（docCategory=book）与超过 50 页的文献，避免著作/超长文的巨额 token 消耗与失败；
   * 已有论证记录的论文仍列出但置灰禁用。
   */
  const extractCandidates = useMemo(
    () => documents.filter((doc) => isExtractableDocument(doc)),
    [documents]
  );
  const excludedFromExtraction = documents.length - extractCandidates.length;
  const pickerDocs = useMemo(
    () => [...extractCandidates].sort((a, b) => a.name.localeCompare(b.name, 'zh')),
    [extractCandidates]
  );
  const availableDocs = useMemo(
    () => pickerDocs.filter((doc) => !recordIds.has(doc.id)),
    [pickerDocs, recordIds]
  );
  const titleOf = (documentId: string): string => {
    if (record && record.documentId === documentId) return record.title || '（未命名文献）';
    return records.find((item) => item.documentId === documentId)?.title || documents.find((doc) => doc.id === documentId)?.name || documentId;
  };

  const propositionStatement = (propositionId: string): string => {
    const prop = record?.propositions.find((item) => item.id === propositionId);
    if (!prop) return propositionId;
    return prop.statement.length > 60 ? `${prop.statement.slice(0, 60)}…` : prop.statement;
  };

  const persist = (next: ArgumentRecord, message?: string): void => {
    saveMutation.mutate(next, {
      onSuccess: (saved) => {
        if (message) setNotice(message);
        qc.setQueryData(['argument-record', saved.documentId], saved);
        void qc.invalidateQueries({ queryKey: ['argument-records'] });
        invalidateArgumentDependents();
      }
    });
  };

  const updateStep = (stepId: string, update: Partial<ArgumentStep>): void => {
    if (!record) return;
    const steps = record.steps.map((step) => (step.id === stepId ? { ...step, ...update } : step));
    persist({ ...record, steps });
  };

  const setStepStatus = (stepId: string, status: ArgumentStepStatus): void => {
    updateStep(stepId, { status });
  };

  const approveStep = (stepId: string): void => {
    updateStep(stepId, { status: 'reviewed' });
    setEditingStepId(null);
  };

  const rejectStep = (stepId: string): void => {
    updateStep(stepId, { status: 'rejected' });
    setEditingStepId(null);
  };

  const saveEditedStep = (stepId: string, patch: Pick<ArgumentStep, 'summary' | 'facets'>, andApprove = false): void => {
    if (!record) return;
    const steps = record.steps.map((step) =>
      step.id === stepId
        ? { ...step, ...patch, status: (andApprove ? 'reviewed' : 'candidate') as ArgumentStepStatus }
        : step
    );
    persist(
      { ...record, steps },
      andApprove ? '已保存并通过。' : '修改已保存；该步骤已重置为待审阅，需重新通过。'
    );
    setEditingStepId(null);
  };

  /** P4：人工确认/撤销确认形式逻辑整理（只动 lensReview 元数据，不改语义内容与步骤审阅状态）。 */
  const setFormalLensConfirmed = (stepId: string, confirmed: boolean): void => {
    if (!record || record.stale || saveMutation.isPending) return;
    const steps = record.steps.map((step) =>
      step.id === stepId
        ? {
            ...step,
            lensReview: {
              ...(step.lensReview ?? {}),
              formal: {
                ...(step.lensReview?.formal ?? {}),
                confirmed,
                ...(confirmed ? { confirmedAt: new Date().toISOString() } : { confirmedAt: undefined })
              }
            }
          }
        : step
    );
    persist(
      { ...record, steps },
      confirmed
        ? '已保存：形式逻辑整理已人工确认（只确认已查看/整理，不代表自动证明为真）。'
        : '已保存：已撤销形式逻辑人工确认。'
    );
  };

  /** P4：保存人工编辑的镜片；语义编辑把步骤重置为待审阅并清除形式逻辑确认。 */
  const saveEditedLenses = (stepId: string, lenses: NonNullable<ArgumentStep['lenses']>): void => {
    if (!record || record.stale || saveMutation.isPending) return;
    const steps = record.steps.map((step) =>
      step.id === stepId
        ? {
            ...step,
            lenses,
            status: 'candidate' as ArgumentStepStatus,
            ...(step.lensReview?.formal ? { lensReview: { ...step.lensReview, formal: { confirmed: false } } } : {})
          }
        : step
    );
    persist(
      { ...record, steps },
      '镜片修改已保存；该步骤已重置为待审阅（需重新通过），原形式逻辑人工确认已清除。'
    );
    setEditingStepId(null);
    setEditingLensStepId(null);
  };

  const startExtract = async (documentId: string, force = false): Promise<void> => {
    setError('');
    setNotice('');
    try {
      const { taskId } = force
        ? await api.startArgumentExtract(documentId, { force: true })
        : await api.startArgumentExtract(documentId);
      setPickerOpen(false);
      setExtractTask({
        documentId,
        status: { taskId, documentId, status: 'running', stage: 'load', done: 0, total: 1 }
      });
    } catch (startError) {
      setError(errorText(startError, '发起论证抽取失败'));
    }
  };

  const currentStep = record && editingStepId ? record.steps.find((step) => step.id === editingStepId) ?? null : null;
  const busy = saveMutation.isPending;
  const locked = busy || Boolean(record?.stale);
  const recordDocument = record ? documents.find((doc) => doc.id === record.documentId) : undefined;
  /** 旧记录可能来自著作/超长文（规则收紧前抽取）：保留可读，但不再允许重新拆解。 */
  const recordExtractable = !record || Boolean(recordDocument && isExtractableDocument(recordDocument));
  const counts = records.reduce(
    (acc, item) => {
      acc.total += 1;
      if (item.status === 'candidate') acc.candidate += 1;
      if (item.status === 'reviewed') acc.reviewed += 1;
      acc.steps += item.stepCount;
      acc.pendingSteps += item.candidateCount;
      return acc;
    },
    { total: 0, candidate: 0, reviewed: 0, steps: 0, pendingSteps: 0 }
  );

  return (
    <div
      className="kr-argument"
      data-ai-generated="true"
      onCopy={blockGeneratedCopy}
      onCut={blockGeneratedCopy}
      onKeyDown={blockGeneratedCopyShortcut}
    >
      <nav className="kr-argument__subtabs" role="tablist" aria-label="论证视图">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'instances'}
          className={`kr-argument__subtab${subTab === 'instances' ? ' is-active' : ''}`}
          onClick={() => setSubTab('instances')}
        >
          实例
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'clusters'}
          className={`kr-argument__subtab${subTab === 'clusters' ? ' is-active' : ''}`}
          onClick={() => setSubTab('clusters')}
        >
          类型
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'routes'}
          className={`kr-argument__subtab${subTab === 'routes' ? ' is-active' : ''}`}
          onClick={() => setSubTab('routes')}
        >
          路线
        </button>
      </nav>
      {subTab === 'clusters' ? (
        <ArgumentClusters api={api} onOpenDocument={onOpenDocument} />
      ) : subTab === 'routes' ? (
        <ArgumentRoutes api={api} onOpenDocument={onOpenDocument} />
      ) : (
      <>
      <header className="kr-argument__head">
        <div>
          <div className="kr-argument__title-row">
            <h2>论证 · 实例</h2>
            <ArgumentAiBadge title="拆解实例与论证环节由 AI 模型抽取生成" />
          </div>
          <p>
            把论文拆成锚定原文的论证环节并逐条审阅；通过后再归纳环节类型与论证路线。只拆论文：自动排除著作与超过 50 页的文献。
          </p>
        </div>
        <div className="kr-argument__head-actions">
          <span className="kr-argument__stat">
            记录 {counts.total} · 待审 {counts.candidate} · 已审 {counts.reviewed} · 环节 {counts.steps}（待审 {counts.pendingSteps}）
          </span>
          <button type="button" className="kr-structure__btn is-primary" onClick={() => setPickerOpen(true)}>
            + 拆论证
          </button>
        </div>
      </header>
      <ArgumentAiNotice text="拆解实例与论证环节由 AI 模型抽取生成（含人工审阅/修改），" />

      {extractTask ? (
        <div className="kr-argument__task" role="status" aria-live="polite">
          <span className="kr-structure__spinner" aria-hidden="true" />
          <span>
            正在为《{titleOf(extractTask.documentId)}》抽取论证…（
            {extractTask.status.stage === 'load'
              ? '读取原文'
              : extractTask.status.stage === 'infer'
                ? '模型阅读'
                : extractTask.status.stage === 'validate'
                  ? '校验锚点'
                  : '写入候选'}
            ）· 已合并完成 {extractTask.status.done}/{extractTask.status.total} 段
            {extractTask.status.total > 1
              ? ' · 长文逐段调用模型：耗时/token 随段数近似线性增加，每段输出失败最多自动重试 1 次'
              : ' · 长文会按段调用模型：段数越多耗时/token 近似线性增加，每段输出失败最多自动重试 1 次'}
          </span>
        </div>
      ) : null}
      {notice ? (
        <div className="kr-argument__notice" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setNotice('')}>
            ×
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="kr-argument__error" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="关闭错误提示" onClick={() => setError('')}>
            ×
          </button>
        </div>
      ) : null}

      <div className="kr-argument__layout">
        <aside className="kr-argument__side">
          <div className="kr-argument__filters" role="group" aria-label="按状态筛选论证记录">
            {(
              [
                ['all', '全部'],
                ['candidate', '待审阅'],
                ['reviewed', '已审阅']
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
          {recordsQuery.isLoading ? <p className="kr-argument__hint">加载中…</p> : null}
          {recordsQuery.isError ? (
            <p className="kr-argument__hint" role="alert">
              {errorText(recordsQuery.error, '加载论证记录失败')}
            </p>
          ) : null}
          {!recordsQuery.isLoading && records.length === 0 ? (
            <div className="kr-argument__empty">
              <p>还没有论证记录。</p>
              <p>选择一篇有可用文字层的文献，让模型先出候选标注，再逐条审阅。</p>
              <button type="button" className="kr-structure__btn is-primary" onClick={() => setPickerOpen(true)}>
                拆第一篇论证
              </button>
            </div>
          ) : null}
          {records.length > 0 && filtered.length === 0 ? <p className="kr-argument__hint">当前筛选下没有记录。</p> : null}
          <ul className="kr-argument__records" aria-label="论证记录列表">
            {filtered.map((item) => (
              <li key={item.documentId}>
                <button
                  type="button"
                  className={`kr-argument__record-row${selectedId === item.documentId ? ' is-active' : ''}`}
                  aria-current={selectedId === item.documentId ? 'true' : undefined}
                  onClick={() => {
                    setSelectedId(item.documentId);
                    setEditingStepId(null);
                  }}
                >
                  <span className="kr-argument__record-title">{item.title}</span>
                  <span className="kr-argument__record-meta">
                    <ArgumentAiBadge title="该记录由 AI 模型拆解生成" />
                    <span className={`kr-argument__badge is-${item.status}`}>{RECORD_STATUS_LABEL[item.status] ?? item.status}</span>
                    <span>
                      {item.reviewedCount + item.rejectedCount}/{item.stepCount} 已处理
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="kr-argument__main" aria-label="论证记录详情">
          {!selectedId ? (
            <div className="kr-argument__empty">
              <p>从左侧选择一条论证记录，或先拆一篇论文。</p>
            </div>
          ) : null}
          {selectedId && detailQuery.isLoading ? <p className="kr-argument__hint">加载论证记录…</p> : null}
          {selectedId && detailQuery.isError ? (
            <p className="kr-argument__hint" role="alert">
              {errorText(detailQuery.error, '加载论证记录失败')}
            </p>
          ) : null}
          {record ? (
            <>
              <div className="kr-argument__record-head">
                <div>
                  <h3>{record.title}</h3>
                  <p className="kr-argument__hint">
                    <ArgumentAiBadge title="该记录由 AI 模型拆解生成" />{' '}
                    <span className={`kr-argument__badge is-${record.status}`}>{recordStatusLabel(record)}</span>{' '}
                    {record.steps.length} 个环节 · 模型 {record.model ?? '—'}
                    {record.promptVersion ? ` · ${record.promptVersion}` : ''}
                    {record.updated ? ` · 更新 ${new Date(record.updated).toLocaleString('zh-CN')}` : ''}
                  </p>
                </div>
                <div className="kr-argument__record-actions">
                  {onOpenDocument ? (
                    <button
                      type="button"
                      className="kr-structure__btn"
                      onClick={() => {
                        const firstPage = record.steps[0]?.anchors[0]?.page;
                        onOpenDocument(record.documentId, firstPage);
                      }}
                    >
                      打开原文
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="kr-structure__btn"
                    aria-expanded={showHistory}
                    onClick={() => {
                      setShowHistory((prev) => !prev);
                      if (!showHistory) void qc.invalidateQueries({ queryKey: ['argument-record-history', record.documentId] });
                    }}
                  >
                    {showHistory ? '收起历史版本' : '历史版本'}
                  </button>
                  <button
                    type="button"
                    className="kr-structure__btn"
                    disabled={Boolean(extractTask) || busy || !recordExtractable}
                    title={
                      recordExtractable
                        ? '重新抽取会先归档当前记录，再生成新的候选记录（旧记录保留在历史）'
                        : '著作与超过 50 页的文献不参与论证拆解；已有记录保留，不能重新拆解'
                    }
                    onClick={() => {
                      if (
                        window.confirm(
                          '重新拆解会调用模型生成新的候选记录；当前记录会归档保留（不删除历史）。新结果需重新逐条审阅。继续？'
                        )
                      ) {
                        void startExtract(record.documentId, true);
                      }
                    }}
                  >
                    重新拆解
                  </button>
                </div>
              </div>
              {record.stale ? (
                <div className="kr-argument__error" role="alert">
                  <span>
                    原文或识别结果已更新，本记录锚点已失效：{record.staleReason ?? '需重新校验'}。审阅操作已锁定；请点「重新拆解」生成新候选（旧记录会归档保留）。
                  </span>
                </div>
              ) : null}
              {!recordExtractable ? (
                <p className="kr-argument__hint">
                  {recordDocument
                    ? '这篇文献是著作或超过 50 页，不在论证拆解范围（只拆论文）；已有记录保留，可继续查看与审阅，但不能重新拆解。'
                    : '原文已不在文献库，无法重新拆解；已有记录保留可查看。'}
                </p>
              ) : null}
              {showHistory ? (
                <div className="kr-argument__history" aria-label="论证记录历史版本">
                  <h4 className="kr-argument__h3">历史版本（重新抽取/恢复前自动归档，只增）</h4>
                  {historyQuery.isLoading ? <p className="kr-argument__hint">加载历史版本…</p> : null}
                  {historyQuery.isError ? (
                    <p className="kr-argument__hint" role="alert">
                      {errorText(historyQuery.error, '加载历史版本失败')}
                    </p>
                  ) : null}
                  {!historyQuery.isLoading && historyEntries.length === 0 ? (
                    <p className="kr-argument__hint">还没有历史版本；重新拆解或恢复前的旧记录会出现在这里。</p>
                  ) : null}
                  <ul className="kr-argument__route-list">
                    {historyEntries.map((entry) => (
                      <li key={entry.id}>
                        <b>归档 #{entry.id}</b> · {new Date(entry.archived).toLocaleString('zh-CN')} ·{' '}
                        {RECORD_STATUS_LABEL[entry.status] ?? entry.status} · {entry.payload.steps?.length ?? 0} 个环节 ·{' '}
                        {entry.reason}
                        <div className="kr-argument__hint">
                          「{entry.payload.title || '（无题）'}」 · {String(entry.payload.paperSummary ?? '').slice(0, 70)}
                          {(entry.payload.paperSummary ?? '').length > 70 ? '…' : ''}
                        </div>
                        <button
                          type="button"
                          className="kr-structure__btn"
                          disabled={restoreRecordMutation.isPending}
                          onClick={() => {
                            if (
                              window.confirm(
                                '恢复该历史版本会替换当前记录为候选（所有步骤需重新审阅），当前记录会先归档保留。继续？'
                              )
                            ) {
                              restoreRecordMutation.mutate(entry.id);
                            }
                          }}
                        >
                          恢复为候选
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="kr-argument__hint">
                    恢复前会按当前原文校验历史版本（原文更新或锚点失效的旧版本会被拒绝）；恢复后全部步骤回到待审阅，历史不会删除。
                  </p>
                </div>
              ) : null}
              {coverage ? (
                <div
                  className={coverageHasAlert ? 'kr-argument__error' : 'kr-argument__notice'}
                  role={coverageHasAlert ? 'alert' : 'status'}
                  aria-label="原文输入覆盖摘要"
                >
                  <span>
                    原文输入覆盖：{coverage.fullCoverage ? '全文已送入' : '未完整覆盖'}（
                    {coverage.coveredBlocks}/{coverage.totalBlocks} 块，{coverage.coveredChars}/{coverage.totalChars} 字）· 分段{' '}
                    {coverage.completedChunks}/{coverage.chunkCount} 段 · 合并步骤{' '}
                    {coverage.chunks.reduce((sum, chunk) => sum + chunk.steps, 0)} 条
                    {coverageDeduped.steps + coverageDeduped.propositions + coverageDeduped.materials + coverageDeduped.questions > 0
                      ? `（跨段保守去重：步骤 ${coverageDeduped.steps}、命题 ${coverageDeduped.propositions}、材料 ${coverageDeduped.materials}、问题 ${coverageDeduped.questions}）`
                      : ''}
                    {coverage.chunks.length > 0
                      ? `（${coverage.chunks
                          .map(
                            (chunk) =>
                              chunk.split
                                ? `第 ${chunk.index} 段 第 ${chunk.pieceIndex ?? '?'}/${chunk.pieceCount ?? '?'} 片（块 ${chunk.splitBlockId ?? chunk.blockIds[0] ?? '?'}）/${chunk.steps} 步`
                                : `第 ${chunk.index} 段 ${chunk.blockCount} 块/${chunk.steps} 步${chunk.oversized ? '·单块超预算' : ''}`
                          )
                          .join('；')}）`
                      : ''}
                    {coverageSplitBlocks > 0
                      ? `。超预算单块二次切块：${coverageSplitBlocks} 个原块（${(coverage.splitBlockIds ?? []).slice(0, 8).join('、')}${(coverage.splitBlockIds?.length ?? 0) > 8 ? '…' : ''}）已确定性切成 ${coverageSplitPieces} 片，每片保留原 blockId/hash、原文未截断${coverageBoundaryWhitespaceNormalized > 0 ? `（切点边界空白规范化 ${coverageBoundaryWhitespaceNormalized} 字）` : ''}`
                      : ''}
                    {coverageUnsplittableBlocks > 0
                      ? `。单块超预算且无法再切分警告：${coverageUnsplittableBlocks} 个块（${(coverage.unsplittableBlockIds ?? []).slice(0, 8).join('、')}${(coverage.unsplittableBlockIds?.length ?? 0) > 8 ? '…' : ''}）只能整块单独送入、未截断，可能超出模型上下文预算`
                      : coverageSplitBlocks === 0 && coverage.oversizedBlocks > 0
                        ? `。单块超预算警告：${coverage.oversizedBlocks} 个块（${coverage.oversizedBlockIds.slice(0, 8).join('、')}${coverage.oversizedBlockIds.length > 8 ? '…' : ''}）只能整块单独送入、未截断，可能超出模型上下文预算`
                      : ''}
                    {coverage.uncoveredReasons.length > 0
                      ? `。未覆盖原因：${coverage.uncoveredReasons.join('；')}`
                      : ''}
                    。仅表示原文可用块是否全部送入分段输入，不代表模型标注完整或正确；仍请逐条核对原文。分段会逐段调用模型：耗时/token 近似随段数线性增加，每段输出失败最多自动重试 1 次。
                  </span>
                </div>
              ) : null}
              {record.generationWarnings && record.generationWarnings.length > 0 ? (
                <div className="kr-argument__notice" role="status">
                  <span>
                    抽取处理提示（共 {record.generationWarnings.length} 条；模型输出丢弃/修正、原文覆盖或单块超预算告警）：
                    {record.generationWarnings
                      .slice(0, 2)
                      .map((item) => item.message)
                      .join('；')}
                    {record.generationWarnings.length > 2 ? '…' : ''}
                    （仅提示；已保存的是校验后的候选，仍请核对原文与覆盖摘要）
                  </span>
                </div>
              ) : null}
              {record.paperSummary ? <p className="kr-argument__summary">{record.paperSummary}</p> : null}
              <p className="kr-argument__hint kr-argument__hint--boxed">
                P1 说明：此页仅保存实例层候选/审阅结果；锚点由服务端逐字校验。模型初标不等于事实，请核对原文后再点「通过」。
              </p>
              <ol className="kr-argument__steps">
                {record.steps.map((step) => {
                  const st = stepStatus(step);
                  const editing = editingStepId === step.id;
                  return (
                    <li
                      key={step.id}
                      className={`kr-argument__step is-${st}${editing ? ' is-editing' : ''}`}
                      aria-label={`环节 ${step.id}`}
                    >
                      <div className="kr-argument__step-head">
                        <span className="kr-argument__step-id">{step.id}</span>
                        <span className="kr-argument__step-summary">{step.summary}</span>
                        <span className={`kr-argument__badge is-${st}`}>{STEP_STATUS_LABEL[st]}</span>
                      </div>
                      <div className="kr-argument__facets" aria-label={`${step.id} 分面`}>
                        {(
                          [
                            ['论辩功能', step.facets.dialecticalFunction],
                            ['推理形式', step.facets.inferenceForm],
                            ['材料', step.facets.materialKind],
                            ['目标', step.facets.targetKind]
                          ] as Array<[string, string[]]>
                        ).map(([label, values]) => (
                          <span key={label} className="kr-argument__facet">
                            <b>{label}</b>
                            {values.join(' / ')}
                          </span>
                        ))}
                        {step.facets.notes ? <span className="kr-argument__facet-note">{step.facets.notes}</span> : null}
                      </div>
                      {step.targets.length > 0 ? (
                        <p className="kr-argument__targets">
                          {step.targets.map((target) => (
                            <span key={`${target.propositionId}-${target.stance}`} className="kr-argument__chip">
                              指向 {target.propositionId} · {target.stance} · {target.basis === 'stated' ? '原文' : '推断'}：
                              {propositionStatement(target.propositionId)}
                            </span>
                          ))}
                        </p>
                      ) : (
                        <p className="kr-argument__hint">未指向任何命题。</p>
                      )}
                      {step.anchors.map((anchor, index) => (
                        <div key={`${anchor.blockId}-${index}`} className="kr-argument__quote">
                          <blockquote>{anchor.quote}</blockquote>
                          <div className="kr-argument__quote-meta">
                            <span>
                              原文 · p{anchor.page ?? '?'} · {anchor.blockId} · 已校验
                            </span>
                            {onOpenDocument ? (
                              <button
                                type="button"
                                className="kr-structure__link kr-argument__linkish"
                                onClick={() => onOpenDocument(record.documentId, anchor.page)}
                              >
                                在原文中查看
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                      <ArgumentLenses
                        step={step}
                        locked={locked}
                        onToggleFormalConfirm={(confirmed) => setFormalLensConfirmed(step.id, confirmed)}
                        onOpenAnchor={onOpenDocument ? (page) => onOpenDocument(record.documentId, page) : undefined}
                      />
                      {editing ? (
                        <StepEditor
                          step={step}
                          propositionStatement={propositionStatement}
                          saving={locked}
                          onCancel={() => setEditingStepId(null)}
                          onOpenAnchor={(blockId) => {
                            const anchor = step.anchors.find((item) => item.blockId === blockId);
                            onOpenDocument?.(record.documentId, anchor?.page);
                          }}
                          onSave={(patch, approve) => saveEditedStep(step.id, patch, approve)}
                          onReject={() => rejectStep(step.id)}
                        />
                      ) : editingLensStepId === step.id ? (
                        <ArgumentLensEditor
                          step={step}
                          saving={locked}
                          onCancel={() => setEditingLensStepId(null)}
                          onSave={(lenses) => saveEditedLenses(step.id, lenses)}
                        />
                      ) : (
                        <div className="kr-argument__step-actions">
                          {st !== 'reviewed' ? (
                            <button
                              type="button"
                              className="kr-structure__btn is-primary"
                              disabled={locked}
                              onClick={() => approveStep(step.id)}
                            >
                              通过
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="kr-structure__btn"
                              disabled={locked}
                              onClick={() => setStepStatus(step.id, 'candidate')}
                            >
                              退回候选
                            </button>
                          )}
                          {st !== 'rejected' ? (
                            <button
                              type="button"
                              className="kr-structure__btn"
                              disabled={locked}
                              onClick={() => rejectStep(step.id)}
                            >
                              驳回
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="kr-structure__btn"
                              disabled={locked}
                              onClick={() => setStepStatus(step.id, 'candidate')}
                            >
                              恢复候选
                            </button>
                          )}
                          <button
                            type="button"
                            className="kr-structure__btn is-quiet"
                              disabled={locked}
                            onClick={() => {
                              setEditingStepId(step.id);
                              setEditingLensStepId(null);
                            }}
                          >
                            编辑摘要与分面
                          </button>
                          <button
                            type="button"
                            className="kr-structure__btn is-quiet"
                            disabled={locked}
                            onClick={() => {
                              setEditingLensStepId(step.id);
                              setEditingStepId(null);
                            }}
                          >
                            编辑镜片
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              {recordStatusLabel(record) === '待审阅' ? (
                <p className="kr-argument__hint">
                  所有环节都处理（通过或驳回）且至少有一条通过后，记录才会变为「已审阅」。
                </p>
              ) : null}
            </>
          ) : null}
        </section>
      </div>

      {pickerOpen ? (
        <div className="kr-argument__modal-backdrop" role="presentation">
          <div className="kr-argument__modal" role="dialog" aria-modal="true" aria-label="选择要拆论证的文献">
            <header className="kr-argument__modal-head">
              <h3>选择文献</h3>
              <button type="button" className="kr-argument__modal-close" aria-label="关闭选择文献" onClick={() => setPickerOpen(false)}>
                ×
              </button>
            </header>
            <p className="kr-argument__hint">
              只列出论文；自动排除著作与超过 50 页的文献；已有记录的论文会置灰。
              {excludedFromExtraction > 0 ? `（当前已排除 ${excludedFromExtraction} 篇）` : ''}
              抽取会读取原文并调用对话模型，结果先进入「待审阅」，通过审阅前不会进入类型簇或论证路线。
              若模型返回空正文/截断或安全拒答，会自动重试 1 次；仍失败可重新发起或更换「对话」用途绑定的模型。
            </p>
            <p className="kr-argument__hint" aria-label="长文抽取成本提示">
              长文会按原文块确定性分段（单块超预算时再二级切块）并逐段调用模型；段数越多，耗时与 token 成本近似线性增加，每段输出失败最多自动重试 1 次。抽取进度会显示已合并完成的分段数，结果页会列出原文覆盖与切块/去重元数据。
            </p>
            {documents.length === 0 ? <p className="kr-argument__hint">文献库中还没有文献。</p> : null}
            {documents.length > 0 && extractCandidates.length === 0 ? (
              <p className="kr-argument__hint">
                没有可拆的论文：自动排除著作与超过 50 页的文献（已排除 {excludedFromExtraction} 篇）。
              </p>
            ) : null}
            {extractCandidates.length > 0 && availableDocs.length === 0 ? (
              <p className="kr-argument__hint">所有可拆的论文都已有论证记录；可在记录详情里「重新拆解」。</p>
            ) : null}
            <ul className="kr-argument__doc-list">
              {pickerDocs.map((doc) => {
                const hasRecord = recordIds.has(doc.id);
                return (
                  <li key={doc.id}>
                    <button
                      type="button"
                      className={`kr-argument__doc-row${hasRecord ? ' is-disabled' : ''}`}
                      disabled={hasRecord}
                      aria-disabled={hasRecord}
                      onClick={() => void startExtract(doc.id)}
                    >
                      <span>{doc.name}</span>
                      <span className="kr-argument__hint">
                        {doc.pages} 页{hasRecord ? ' · 已有论证记录' : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : null}
      </>
      )}
    </div>
  );
}
