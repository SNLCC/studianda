import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type {
  ArgumentRouteEvaluationInput,
  ArgumentRouteEvaluationKind,
  ArgumentRouteHistoryEntry,
  ArgumentRouteNode,
  ArgumentRouteSummary,
  ArgumentRouteUpdateInput,
  ArgumentRouteValidationExternalEvidence,
  ArgumentRouteValidationReport,
  ArgumentRouteValidationReportInput,
  ArgumentTaskStatus
} from '@studianda/shared';
import { ArgumentAiBadge, ArgumentAiNotice, blockGeneratedCopy, blockGeneratedCopyShortcut } from './argument-ai.js';

/**
 * 论证建模 P3 路线层（探索性）：知识库 → 论证 → 路线。
 * 候选路线由「归纳候选路线」从已受控类型簇提出；人工通过并发布后可为「可推荐/仅记录」。
 * 注意：P3 尚未接入 agent 与写作助手——即使标为可推荐，目前也只在本页展示。
 */

export interface ArgumentRoutesProps {
  api: ApiClient;
  onOpenDocument?: (documentId: string, page?: number) => void;
}

const ROUTE_STATUS_LABEL: Record<string, string> = { candidate: '候选', reviewed: '已发布', deprecated: '已废弃' };
const QUALITY_LABEL: Record<string, string> = { recordOnly: '仅记录', recommended: '可推荐' };
const ROUTE_ACTION_LABEL: Record<string, string> = {
  update: '编辑更新',
  'approve-publish': '通过并发布',
  deprecate: '废弃',
  'edit-reopen': '已发布编辑回候选',
  'mark-recommended': '设为可推荐',
  'mark-recordOnly': '设为仅记录',
  restore: '恢复历史版本',
  'migrate-cluster-merge': '簇合并后迁移引用（回候选）'
};
const EVAL_KIND_LABEL: Record<ArgumentRouteEvaluationKind, string> = {
  holdout: '留出验证',
  quality: '质量评估',
  adoption: '库主采纳'
};
const EVAL_DECISION_LABEL: Record<string, string> = { passed: '通过', failed: '未通过' };
const CLUSTER_STATUS_LABEL: Record<string, string> = {
  candidate: '候选',
  reviewed: '受控',
  merged: '已合并',
  deprecated: '已废弃'
};

function errText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function lines(value: string): string[] {
  return value
    .split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

const VALIDATION_REVIEW_LABEL: Record<string, string> = {
  pending: '待复核',
  accepted: '已采纳',
  rejected: '已退回'
};
const VALIDATION_DECISION_LABEL: Record<string, string> = { go: 'go（可进入采纳/推荐判定）', 'no-go': 'no-go（未通过/不可推荐）' };
const VALIDATION_CLOSURE_LABEL: Record<string, string> = { pass: '通过', fail: '未达标', not_measured: '未测/证据缺失' };
const VALIDATION_GATE_STATUS_LABEL: Record<string, string> = { pass: '通过', fail: '未达标', not_measured: '未测' };

/** 当前报告可支撑某类“通过评估”的门槛解释；返回 null 表示可登记，否则返回禁用原因。 */
function reportPassBlocker(report: ArgumentRouteValidationReport, kind: ArgumentRouteEvaluationKind): string | null {
  if (report.reviewStatus !== 'accepted') return '报告尚未经库主复核采纳，不能作为评估依据';
  if (kind === 'holdout') {
    const gate = report.gates.find((item) => item.id === 'G2.routeHoldout');
    return gate?.status === 'pass' ? null : '报告未包含通过的独立读者留出评估（G2/G5 仍缺独立证据）';
  }
  if (kind === 'quality') {
    const gate = report.gates.find((item) => item.id === 'G3.qualityValidity');
    return gate?.status === 'pass' ? null : '报告未包含通过的质量效度证据（G3 仍缺独立证据）';
  }
  const failedCheck = report.structuralChecks.find((check) => !check.pass);
  if (failedCheck) return `自动检查未通过：${failedCheck.label}`;
  const hardGate = report.gates.find((item) => item.id === 'hard.anchorIntegrity');
  if (hardGate?.status !== 'pass') return '报告的锚点硬门槛未通过';
  return null;
}

interface EvidenceFormState {
  annotators: string;
  stepF1: string;
  coreFacetAlpha: string;
  attachmentKappa: string;
  expertPrecision: string;
  expertRecall: string;
  papers: string;
  readers: string;
  assessedPapers: string;
  fullPapers: string;
  partialPapers: string;
  nonePapers: string;
  substantiveErrors: string;
  gradedItems: string;
  highLowSamples: string;
  distinguished: '' | 'true' | 'false';
  blindReviews: string;
  blindEvaluable: string;
  blindMet: string;
  notes: string;
}

const EMPTY_EVIDENCE_FORM: EvidenceFormState = {
  annotators: '',
  stepF1: '',
  coreFacetAlpha: '',
  attachmentKappa: '',
  expertPrecision: '',
  expertRecall: '',
  papers: '',
  readers: '',
  assessedPapers: '',
  fullPapers: '',
  partialPapers: '',
  nonePapers: '',
  substantiveErrors: '',
  gradedItems: '',
  highLowSamples: '',
  distinguished: '',
  blindReviews: '',
  blindEvaluable: '',
  blindMet: '',
  notes: ''
};

function evidenceNumber(label: string, raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) throw new Error(`独立证据「${label}」必须是非负数字。`);
  return value;
}

/** 把可选的独立人工证据表单转成契约对象；所有分区留空则不提交 evidence。 */
function buildEvidenceFromForm(form: EvidenceFormState): ArgumentRouteValidationExternalEvidence | undefined {
  const evidence: ArgumentRouteValidationExternalEvidence = {};
  let hasSection = false;
  const g1Values = [
    form.stepF1,
    form.coreFacetAlpha,
    form.attachmentKappa,
    form.expertPrecision,
    form.expertRecall
  ];
  if (form.annotators.trim() || g1Values.some((item) => item.trim())) {
    hasSection = true;
    evidence.humanAgreement = {
      independentAnnotators: evidenceNumber('G1 独立标注者人数', form.annotators) ?? 0,
      stepF1: evidenceNumber('G1 切分 F1', form.stepF1) ?? null,
      coreFacetAlpha: evidenceNumber('G1 核心分面 α', form.coreFacetAlpha) ?? null,
      attachmentKappa: evidenceNumber('G1 挂接 κ', form.attachmentKappa) ?? null,
      expertPrecision: evidenceNumber('G1 专家精确率', form.expertPrecision) ?? null,
      expertRecall: evidenceNumber('G1 专家召回率', form.expertRecall) ?? null
    };
  }
  const holdoutValues = [
    form.papers,
    form.readers,
    form.assessedPapers,
    form.fullPapers,
    form.partialPapers,
    form.nonePapers,
    form.substantiveErrors
  ];
  if (holdoutValues.some((item) => item.trim())) {
    hasSection = true;
    const assessed = evidenceNumber('G2 已评估篇数', form.assessedPapers);
    const full = evidenceNumber('G2 full 篇数', form.fullPapers);
    const partial = evidenceNumber('G2 partial 篇数', form.partialPapers);
    const none = evidenceNumber('G2 none 篇数', form.nonePapers);
    const errors = evidenceNumber('G2 实质性错误数', form.substantiveErrors);
    evidence.routeHoldout = {
      papers: evidenceNumber('G2 留出篇数', form.papers) ?? 0,
      independentReaders: evidenceNumber('G2 独立读者人数', form.readers) ?? 0,
      ...(assessed !== undefined ? { assessedPapers: assessed } : {}),
      ...(full !== undefined ? { fullPapers: full } : {}),
      ...(partial !== undefined ? { partialPapers: partial } : {}),
      ...(none !== undefined ? { nonePapers: none } : {}),
      ...(errors !== undefined ? { substantiveErrors: errors } : {})
    };
  }
  if (form.gradedItems.trim() || form.highLowSamples.trim() || form.distinguished) {
    hasSection = true;
    evidence.qualityValidity = {
      gradedItems: evidenceNumber('G3 分级样本数', form.gradedItems) ?? 0,
      highLowSamples: evidenceNumber('G3 高/低分样本数', form.highLowSamples) ?? null,
      distinguished: form.distinguished === '' ? null : form.distinguished === 'true'
    };
  }
  if (form.blindReviews.trim() || form.blindEvaluable.trim() || form.blindMet.trim()) {
    hasSection = true;
    evidence.agentBlind = {
      independentReviews: evidenceNumber('G5 独立盲评人数', form.blindReviews) ?? 0,
      evaluable: evidenceNumber('G5 可评估建议数', form.blindEvaluable) ?? 0,
      metThreshold: evidenceNumber('G5 达标建议数', form.blindMet) ?? 0
    };
  }
  if (form.notes.trim()) evidence.notes = form.notes.trim();
  return hasSection ? evidence : undefined;
}

interface RouteNodeDraft {
  id: string;
  label: string;
  role: string;
  clusterId: string;
}
interface RouteEdgeDraft {
  from: string;
  to: string;
  groupType: 'SEQ' | 'AND' | 'OR';
  label: string;
}

function nextNodeId(nodes: RouteNodeDraft[]): string {
  const used = new Set(nodes.map((node) => node.id));
  let index = nodes.length + 1;
  while (used.has(`n${index}`)) index += 1;
  return `n${index}`;
}

export function ArgumentRoutes({ api, onOpenDocument }: ArgumentRoutesProps): JSX.Element {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'candidate' | 'reviewed'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [inductTask, setInductTask] = useState<ArgumentTaskStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showEvaluations, setShowEvaluations] = useState(false);
  const [evalForm, setEvalForm] = useState<{
    kind: ArgumentRouteEvaluationKind;
    decision: 'passed' | 'failed';
    summary: string;
    holdoutPapers: string;
    evaluator: string;
  }>({ kind: 'holdout', decision: 'passed', summary: '', holdoutPapers: '1', evaluator: '' });
  const [selectedReportId, setSelectedReportId] = useState<number | null>(null);
  const [reportReviewNotes, setReportReviewNotes] = useState<Record<number, string>>({});
  const [reportEvalKind, setReportEvalKind] = useState<ArgumentRouteEvaluationKind>('adoption');
  const [evidenceForm, setEvidenceForm] = useState<EvidenceFormState>({ ...EMPTY_EVIDENCE_FORM });
  const [form, setForm] = useState({
    name: '',
    definition: '',
    questionType: '',
    targetType: '',
    scope: '',
    conditions: '',
    materials: '',
    criticalQuestions: '',
    failureModes: '',
    nodes: [] as RouteNodeDraft[],
    edges: [] as RouteEdgeDraft[]
  });

  const routesQuery = useQuery({ queryKey: ['argument-routes'], queryFn: () => api.listArgumentRoutes() });
  const clustersQuery = useQuery({ queryKey: ['argument-clusters'], queryFn: () => api.listArgumentClusters() });
  const routes = routesQuery.data ?? [];
  const clusterOptions = clustersQuery.data ?? [];
  const reviewedClusters = clusterOptions.filter((cluster) => cluster.status === 'reviewed' && !cluster.stale).length;

  const detailQuery = useQuery({
    queryKey: ['argument-route', selectedId],
    queryFn: () => api.getArgumentRoute(selectedId as string),
    enabled: Boolean(selectedId)
  });
  const route = detailQuery.data ?? null;

  const historyQuery = useQuery({
    queryKey: ['argument-route-history', route?.id, route?.version],
    queryFn: () => api.listArgumentRouteHistory(route!.id),
    enabled: showHistory && Boolean(route?.id)
  });
  const historyEntries = historyQuery.data ?? [];
  const evaluationsQuery = useQuery({
    queryKey: ['argument-route-evaluations', route?.id, route?.version],
    queryFn: () => api.getArgumentRouteEvaluations(route!.id),
    enabled: Boolean(route?.id)
  });
  const evaluationState = evaluationsQuery.data;
  const readiness = evaluationState?.readiness;
  const reportsQuery = useQuery({
    queryKey: ['argument-route-validation-reports', route?.id, route?.version],
    queryFn: () => api.listArgumentRouteValidationReports(route!.id),
    enabled: showEvaluations && Boolean(route?.id)
  });
  const reports = reportsQuery.data ?? [];
  const selectedReport = reports.find((item) => item.id === selectedReportId) ?? reports[0] ?? null;
  const currentContentKey = evaluationState?.readiness.contentKey;
  const selectedReportCurrent = Boolean(
    selectedReport && currentContentKey && selectedReport.contentKey === currentContentKey
  );
  const selectedReportPassBlocker = selectedReport ? reportPassBlocker(selectedReport, reportEvalKind) : '尚未生成验证报告';

  useEffect(() => {
    setSelectedReportId(null);
    setReportReviewNotes({});
  }, [route?.id, route?.version]);

  useEffect(() => {
    if (!selectedId && routes.length > 0) setSelectedId(routes[0]!.id);
  }, [routes, selectedId]);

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
          await qc.invalidateQueries({ queryKey: ['argument-routes'] });
          const ids = next.createdRouteIds ?? [];
          if (ids.length > 0) setSelectedId(ids[0]!);
          setNotice(
            ids.length > 0
              ? `已生成 ${ids.length} 条候选论证路线（仅记录/候选）；请审阅后通过并发布。`
              : '本次未发现可复现的候选路线；未创建路径。'
          );
        } else if (next.status === 'failed') {
          window.clearInterval(timer);
          setInductTask(null);
          setError(next.error ?? '候选路线归纳失败');
        } else {
          setInductTask(next);
        }
      } catch (pollError) {
        if (stopped) return;
        window.clearInterval(timer);
        setInductTask(null);
        setError(errText(pollError, '查询路线归纳任务失败'));
      }
    }, 700);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [api, inductTask, qc]);

  // 页面重新挂载时恢复仍在运行的候选路线归纳任务（任务已持久化）。
  useEffect(() => {
    let cancelled = false;
    const listTasks = (
      api as unknown as {
        listArgumentTasks?: (options: { kind: string; status: string }) => Promise<ArgumentTaskStatus[]>;
      }
    ).listArgumentTasks;
    if (!listTasks) return undefined;
    void listTasks
      .call(api, { kind: 'route-induct', status: 'running' })
      .then((tasks) => {
        if (!cancelled && tasks.length > 0) setInductTask((prev) => prev ?? tasks[0]!);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api]);

  const updateMutation = useMutation({
    mutationFn: (input: { id: string; patch: ArgumentRouteUpdateInput }) => api.updateArgumentRoute(input.id, input.patch),
    onSuccess: (saved) => {
      qc.setQueryData(['argument-route', saved.id], saved);
      void qc.invalidateQueries({ queryKey: ['argument-routes'] });
      void qc.invalidateQueries({ queryKey: ['argument-route-evaluations', saved.id] });
      setEditing(false);
      setNotice('论证路线已保存/更新。');
      setError('');
    },
  onError: (mutationError) => setError(errText(mutationError, '保存论证路线失败'))
  });

  const restoreMutation = useMutation({
    mutationFn: (input: { id: string; historyId: number }) => api.restoreArgumentRoute(input.id, input.historyId),
    onSuccess: (restored) => {
      qc.setQueryData(['argument-route', restored.id], restored);
      void qc.invalidateQueries({ queryKey: ['argument-routes'] });
      void qc.invalidateQueries({ queryKey: ['argument-route-history', restored.id] });
      void qc.invalidateQueries({ queryKey: ['argument-route-evaluations', restored.id] });
      setEditing(false);
      setNotice(`已恢复旧版本内容为 v${restored.version}（候选 / 仅记录）；请重新审阅通过，原历史保留。`);
      setError('');
    },
    onError: (mutationError) => setError(errText(mutationError, '恢复历史版本失败'))
  });

  const evaluationMutation = useMutation({
    mutationFn: (input: ArgumentRouteEvaluationInput) => api.createArgumentRouteEvaluation(route!.id, input),
    onSuccess: () => {
      if (route) void qc.invalidateQueries({ queryKey: ['argument-route-evaluations', route.id] });
      setNotice('验证/采纳记录已登记（当前路线内容）；可推荐状态按当前内容的通过记录重新计算。');
      setError('');
      setEvalForm((prev) => ({ ...prev, summary: '' }));
    },
    onError: (mutationError) => setError(errText(mutationError, '登记验证记录失败'))
  });

  const generateReportMutation = useMutation({
    mutationFn: (input: ArgumentRouteValidationReportInput) =>
      api.generateArgumentRouteValidationReport(route!.id, input),
    onSuccess: (report) => {
      if (route) void qc.invalidateQueries({ queryKey: ['argument-route-validation-reports', route.id] });
      setSelectedReportId(report.id);
      setNotice(
        `已生成自动验证报告 #${report.id}（${report.decision} / ${VALIDATION_CLOSURE_LABEL[report.closureStatus] ?? report.closureStatus}）；请复核后再作为评估依据。`
      );
      setError('');
    },
    onError: (mutationError) => setError(errText(mutationError, '生成自动验证报告失败'))
  });

  const submitGenerateReport = (): void => {
    try {
      const evidence = buildEvidenceFromForm(evidenceForm);
      setError('');
      generateReportMutation.mutate(evidence ? { evidence } : {});
    } catch (evidenceError) {
      setError(errText(evidenceError, '独立证据格式不正确'));
    }
  };

  const reviewReportMutation = useMutation({
    mutationFn: (input: { reportId: number; decision: 'accepted' | 'rejected'; note: string }) =>
      api.reviewArgumentRouteValidationReport(route!.id, input.reportId, {
        decision: input.decision,
        ...(input.note.trim() ? { note: input.note.trim() } : {})
      }),
    onSuccess: (report) => {
      if (route) void qc.invalidateQueries({ queryKey: ['argument-route-validation-reports', route.id] });
      setSelectedReportId(report.id);
      setNotice(
        report.reviewStatus === 'accepted'
          ? `报告 #${report.id} 已由库主复核采纳；只有当前内容且门槛匹配的评估可按报告登记。`
          : `报告 #${report.id} 已复核退回；不会被评估记录引用。`
      );
      setError('');
    },
    onError: (mutationError) => setError(errText(mutationError, '复核验证报告失败'))
  });

  const reportEvaluationMutation = useMutation({
    mutationFn: (input: { report: ArgumentRouteValidationReport; kind: ArgumentRouteEvaluationKind }) => {
      const { report, kind } = input;
      const kindLabel = EVAL_KIND_LABEL[kind];
      const gateSummary = report.gates
        .map((gate) => `${gate.id}:${gate.status}`)
        .join('、');
      const structuralFailed = report.structuralChecks.filter((check) => !check.pass).map((check) => check.label);
      const summary = [
        `依据产品内自动验证报告 #${report.id}（绑定路线 v${report.routeVersion}，生成 ${report.created}，阈值 ${report.thresholdVersion}）。`,
        `报告判定 ${report.decision} / ${report.closureStatus}；自动检查 ${report.structuralChecks.length - structuralFailed.length}/${report.structuralChecks.length} 通过${structuralFailed.length > 0 ? `（未过：${structuralFailed.join('、')}）` : ''}；独立门槛 ${gateSummary || '无'}。`,
        `报告已由复核人 ${report.reviewedBy ?? '本机库主'} 采纳${report.reviewNote ? `（复核意见：${report.reviewNote}）` : ''}。`,
        `本次登记为「${kindLabel}」通过；自动报告不等于独立人工验证或可靠性结论，可推荐仍按当前内容指纹的门槛计算。`
      ].join('');
      return api.createArgumentRouteEvaluation(route!.id, {
        kind,
        decision: 'passed',
        summary,
        evaluator: report.reviewedBy || '本机库主',
        reportId: report.id,
        ...(kind === 'holdout'
          ? { holdoutPapers: Math.max(1, route?.evidence.documentIds.length ?? 1) }
          : {})
      });
    },
    onSuccess: () => {
      if (route) {
        void qc.invalidateQueries({ queryKey: ['argument-route-evaluations', route.id] });
        void qc.invalidateQueries({ queryKey: ['argument-route-validation-reports', route.id] });
      }
      setNotice(`已依据已采纳报告登记通过评估（${EVAL_KIND_LABEL[reportEvalKind]}）；请按当前内容就绪状态决定是否可推荐。`);
      setError('');
    },
    onError: (mutationError) => setError(errText(mutationError, '按报告登记评估失败'))
  });

  const submitEvaluation = (): void => {
    if (!route) return;
    const summary = evalForm.summary.trim();
    if (!summary) {
      setError('请写明验证/采纳依据后再登记。');
      return;
    }
    const input: ArgumentRouteEvaluationInput = {
      kind: evalForm.kind,
      decision: evalForm.decision,
      summary,
      ...(evalForm.kind === 'holdout' ? { holdoutPapers: Number(evalForm.holdoutPapers) || 0 } : {}),
      ...(evalForm.evaluator.trim() ? { evaluator: evalForm.evaluator.trim() } : {})
    };
    evaluationMutation.mutate(input);
  };

  const startInduct = async (): Promise<void> => {
    setError('');
    setNotice('');
    try {
      const { taskId } = await api.startArgumentRouteInduct();
      setInductTask({ taskId, documentId: '', status: 'running', stage: 'load', done: 0, total: 1, kind: 'route-induct' });
    } catch (startError) {
      setError(errText(startError, '发起候选路线归纳失败'));
    }
  };

  const beginEdit = (): void => {
    if (!route) return;
    setForm({
      name: route.name,
      definition: route.definition,
      questionType: route.questionType,
      targetType: route.targetType,
      scope: route.scope,
      conditions: route.conditions.join('\n'),
      materials: route.materials.join('\n'),
      criticalQuestions: route.criticalQuestions.join('\n'),
      failureModes: route.failureModes.join('\n'),
      nodes: route.nodes.map((node) => ({
        id: node.id,
        label: node.label,
        role: node.role ?? '',
        clusterId: node.clusterId ?? ''
      })),
      edges: route.edges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        groupType: edge.groupType === 'AND' || edge.groupType === 'OR' ? edge.groupType : 'SEQ',
        label: edge.label ?? ''
      }))
    });
    setEditing(true);
    setError('');
  };

  const saveEdit = (): void => {
    if (!route) return;
    const ids = form.nodes.map((node) => node.id.trim());
    if (ids.some((id) => !id)) {
      setError('每个节点都需要非空 id。');
      return;
    }
    if (new Set(ids).size !== ids.length) {
      setError('节点 id 不能重复。');
      return;
    }
    if (form.nodes.some((node) => !node.label.trim())) {
      setError('每个节点都需要标签。');
      return;
    }
    const idSet = new Set(ids);
    if (
      form.edges.some(
        (edge) => !idSet.has(edge.from) || !idSet.has(edge.to) || edge.from === edge.to
      )
    ) {
      setError('每条边的起点/终点必须是现有节点且不能自指。');
      return;
    }
    const nodes: ArgumentRouteNode[] = form.nodes.map((node) => ({
      id: node.id.trim(),
      label: node.label.trim(),
      ...(node.role.trim() ? { role: node.role.trim() } : {}),
      ...(node.clusterId ? { clusterId: node.clusterId } : {})
    }));
    updateMutation.mutate({
      id: route.id,
      patch: {
        name: form.name,
        definition: form.definition,
        questionType: form.questionType,
        targetType: form.targetType,
        scope: form.scope,
        conditions: lines(form.conditions),
        materials: lines(form.materials),
        criticalQuestions: lines(form.criticalQuestions),
        failureModes: lines(form.failureModes),
        nodes,
        edges: form.edges.map((edge) => ({
          from: edge.from,
          to: edge.to,
          groupType: edge.groupType,
          ...(edge.label.trim() ? { label: edge.label.trim() } : {})
        }))
      }
    });
  };

  const filtered = routes.filter((item) => (filter === 'all' ? true : item.status === filter));

  return (
    <div
      className="kr-argument__routes"
      data-ai-generated="true"
      onCopy={blockGeneratedCopy}
      onCut={blockGeneratedCopy}
      onKeyDown={blockGeneratedCopyShortcut}
    >
      <header className="kr-argument__head">
        <div>
          <div className="kr-argument__title-row">
            <h3>论证路线</h3>
            <ArgumentAiBadge title="论证路线由 AI 模型归纳或人工编辑生成" />
          </div>
          <p>
            P3 探索性：由已受控类型簇归纳候选路线，审阅后可手工编辑节点/边并发布；边组语义只接受 SEQ / AND / OR（缺省 SEQ）且路线图必须无环；支持历史版本恢复。只有同时满足发布、可推荐、当前内容验证就绪且依赖未失效的路线才进入 agent/写作助手取用面；验证记录仍为本机人工登记，不构成可靠性结论。
          </p>
        </div>
        <div className="kr-argument__head-actions">
          <span className="kr-argument__stat">
            受控类型簇 {reviewedClusters} 个 · 路线 {routes.length} 条
          </span>
          <button
            type="button"
            className="kr-structure__btn is-primary"
            disabled={Boolean(inductTask) || reviewedClusters < 2}
            title={reviewedClusters < 2 ? '至少需要 2 个已受控类型簇（先去「类型」通过候选簇）' : '只读取已受控类型簇归纳候选路线'}
            onClick={() => void startInduct()}
          >
            {inductTask ? '候选路线归纳中…' : '归纳候选路线'}
          </button>
        </div>
      </header>
      <ArgumentAiNotice text="论证路线由 AI 模型从受控类型簇归纳或人工编辑生成（含人工审阅），" />
      {inductTask ? (
        <div className="kr-argument__task" role="status" aria-live="polite">
          <span className="kr-structure__spinner" aria-hidden="true" />
          <span>
            正在从受控类型簇归纳候选路线…（
            {inductTask.stage === 'infer' ? '模型归纳' : inductTask.stage === 'commit' ? '写入候选路线' : '校验节点与边'}
            ）
          </span>
        </div>
      ) : null}
      {notice ? (
        <div className="kr-argument__notice" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="关闭路线提示" onClick={() => setNotice('')}>
            ×
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="kr-argument__error" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="关闭路线错误" onClick={() => setError('')}>
            ×
          </button>
        </div>
      ) : null}

      <div className="kr-argument__layout">
        <aside className="kr-argument__side">
          <div className="kr-argument__filters" role="group" aria-label="按状态筛选论证路线">
            {(
              [
                ['all', '全部'],
                ['candidate', '候选'],
                ['reviewed', '已发布']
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
          {routesQuery.isLoading ? <p className="kr-argument__hint">加载中…</p> : null}
          {routesQuery.isError ? (
            <p className="kr-argument__hint" role="alert">
              {errText(routesQuery.error, '加载论证路线失败')}
            </p>
          ) : null}
          {!routesQuery.isLoading && routes.length === 0 ? (
            <div className="kr-argument__empty">
              <p>还没有论证路线。</p>
              <p>
                {reviewedClusters < 2
                  ? '先在「类型」里把至少 2 个候选簇通过为受控簇，再回来归纳路线。'
                  : '点「归纳候选路线」让模型从受控簇提出候选。'}
              </p>
            </div>
          ) : null}
          {routes.length > 0 && filtered.length === 0 ? <p className="kr-argument__hint">当前筛选下没有路线。</p> : null}
          <ul className="kr-argument__records" aria-label="论证路线列表">
            {filtered.map((item: ArgumentRouteSummary) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`kr-argument__record-row${selectedId === item.id ? ' is-active' : ''}`}
                  aria-current={selectedId === item.id ? 'true' : undefined}
                  onClick={() => {
                    setSelectedId(item.id);
                    setEditing(false);
                  }}
                >
                  <span className="kr-argument__record-title">{item.name}</span>
                  <span className="kr-argument__record-meta">
                    <ArgumentAiBadge title="该路线由 AI 模型归纳或人工编辑生成" />
                    <span className={`kr-argument__badge is-${item.status}`}>{ROUTE_STATUS_LABEL[item.status] ?? item.status}</span>
                    {item.stale ? (
                      <span className="kr-argument__badge is-candidate" title={item.staleReason}>
                        已失效
                      </span>
                    ) : null}
                    <span className={`kr-argument__badge is-${item.quality === 'recommended' ? 'reviewed' : 'pendingq'}`}>
                      {QUALITY_LABEL[item.quality] ?? item.quality}
                    </span>
                    <span>
                      {item.nodeCount} 节点 · {item.paperCount} 篇 · v{item.version}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="kr-argument__main" aria-label="论证路线详情">
          {!selectedId ? (
            <div className="kr-argument__empty">
              <p>选择左侧论证路线查看节点、材料要求与出处；没有路线时先归纳候选。</p>
            </div>
          ) : null}
          {selectedId && detailQuery.isLoading ? <p className="kr-argument__hint">加载论证路线…</p> : null}
          {selectedId && detailQuery.isError ? (
            <p className="kr-argument__hint" role="alert">
              {errText(detailQuery.error, '加载论证路线失败')}
            </p>
          ) : null}
          {route ? (
            <>
              <div className="kr-argument__record-head">
                <div>
                  <h3>{route.name}</h3>
                  <p className="kr-argument__hint">
                    <ArgumentAiBadge title="该路线由 AI 模型归纳或人工编辑生成" />{' '}
                    <span className={`kr-argument__badge is-${route.status}`}>{ROUTE_STATUS_LABEL[route.status] ?? route.status}</span>{' '}
                    {route.stale ? (
                      <>
                        <span className="kr-argument__badge is-candidate">已失效</span>{' '}
                      </>
                    ) : null}
                    <span className={`kr-argument__badge is-${route.quality === 'recommended' ? 'reviewed' : 'pendingq'}`}>
                      {QUALITY_LABEL[route.quality] ?? route.quality}
                    </span>{' '}
                    v{route.version} · {route.nodes.length} 节点 · {route.edges.length} 边
                    {route.questionType ? ` · 入口问题：${route.questionType}` : ''}
                  </p>
                </div>
                <div className="kr-argument__record-actions">
                  {route.status === 'candidate' ? (
                    <button
                      type="button"
                      className="kr-structure__btn is-primary"
                      disabled={updateMutation.isPending}
                      onClick={() => updateMutation.mutate({ id: route.id, patch: { status: 'reviewed' } })}
                    >
                      通过并发布
                    </button>
                  ) : null}
                  {route.status === 'reviewed' ? (
                    <>
                      {route.quality === 'recordOnly' ? (
                        <button
                          type="button"
                          className="kr-structure__btn"
                          disabled={updateMutation.isPending || !readiness?.recommendable || Boolean(route.stale)}
                          title={
                            route.stale
                              ? '路线依赖已失效（引用的簇/成员/验证不再有效）；请先修复依赖并重新审阅发布'
                              : readiness?.recommendable
                                ? '当前路线内容已有通过的留出验证与库主采纳；标记为可推荐（仍为探索性人工登记）'
                                : '需先针对当前路线内容登记通过的留出验证与库主采纳（见「验证与采纳」）；结构门槛不是质量验证'
                          }
                          onClick={() => updateMutation.mutate({ id: route.id, patch: { quality: 'recommended' } })}
                        >
                          设为可推荐
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="kr-structure__btn"
                          disabled={updateMutation.isPending}
                          onClick={() => updateMutation.mutate({ id: route.id, patch: { quality: 'recordOnly' } })}
                        >
                          设为仅记录
                        </button>
                      )}
                    </>
                  ) : null}
                  {route.status !== 'deprecated' ? (
                    <>
                      <button type="button" className="kr-structure__btn" disabled={updateMutation.isPending} onClick={beginEdit}>
                        编辑
                      </button>
                      {route.status === 'reviewed' ? (
                        <button
                          type="button"
                          className="kr-structure__btn is-quiet"
                          disabled={updateMutation.isPending}
                          onClick={() => updateMutation.mutate({ id: route.id, patch: { status: 'deprecated' } })}
                        >
                          废弃
                        </button>
                      ) : null}
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="kr-structure__btn"
                    aria-expanded={showHistory}
                    onClick={() => {
                      setShowHistory((prev) => !prev);
                      if (!showHistory) void qc.invalidateQueries({ queryKey: ['argument-route-history', route.id] });
                    }}
                  >
                    {showHistory ? '收起历史版本' : '历史版本'}
                  </button>
                  <button
                    type="button"
                    className="kr-structure__btn"
                    aria-expanded={showEvaluations}
                    onClick={() => setShowEvaluations((prev) => !prev)}
                  >
                    {showEvaluations ? '收起验证与采纳' : '验证与采纳'}
                  </button>
                </div>
              </div>

              {route.stale ? (
                <div className="kr-argument__error" role="alert">
                  <span>
                    依赖已失效：{route.staleReason}。该路线仍保留上次的发布/质量标记，但不会进入 agent/写作助手取用面，也不能设为可推荐或登记通过记录；请重新审阅相关簇/成员，或编辑路线使其回到候选后重新发布。
                  </span>
                </div>
              ) : null}

              {showHistory ? (
                <div className="kr-argument__history" aria-label="论证路线历史版本">
                  <h4 className="kr-argument__h3">历史版本（每次更新前自动归档）</h4>
                  {historyQuery.isLoading ? <p className="kr-argument__hint">加载历史版本…</p> : null}
                  {historyQuery.isError ? (
                    <p className="kr-argument__hint" role="alert">
                      {errText(historyQuery.error, '加载路线历史失败')}
                    </p>
                  ) : null}
                  {!historyQuery.isLoading && historyEntries.length === 0 ? (
                    <p className="kr-argument__hint">还没有历史版本；路线被编辑、发布、切换质量或废弃前的旧版本会出现在这里。</p>
                  ) : null}
                  <ul className="kr-argument__route-list">
                    {historyEntries.map((entry: ArgumentRouteHistoryEntry) => (
                      <li key={entry.id}>
                        <b>v{entry.version}</b> · {ROUTE_ACTION_LABEL[entry.action] ?? entry.action} ·{' '}
                        {new Date(entry.archived).toLocaleString('zh-CN')} ·{' '}
                        {ROUTE_STATUS_LABEL[entry.payload.status] ?? entry.payload.status} /{' '}
                        {QUALITY_LABEL[entry.payload.quality] ?? entry.payload.quality}
                        <span className="kr-argument__hint"> 「{entry.payload.name}」</span>{' '}
                        <button
                          type="button"
                          className="kr-structure__btn"
                          disabled={restoreMutation.isPending}
                          onClick={() => restoreMutation.mutate({ id: route.id, historyId: entry.id })}
                        >
                          恢复为候选
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="kr-argument__hint">
                    恢复会把该历史快照写成新版本（候选 / 仅记录，需重新审阅发布），不会删除任何历史；当前版本也会先归档。
                  </p>
                </div>
              ) : null}

              {showEvaluations ? (
                <div className="kr-argument__history kr-argument__evaluations" aria-label="路线验证与采纳">
                  <h4 className="kr-argument__h3">验证与采纳（可推荐门槛）</h4>
                  <p className="kr-argument__hint">
                    结构门槛只是基本条件：「可推荐」还要求针对<strong>当前路线内容</strong>登记通过的留出验证与库主采纳。
                    历史内容或旧版本的评估会保留但不计入当前可推荐判定；质量评估可选。这些记录均为库内人工/本机登记，不代表已具备可靠性结论，也未接入 agent。
                  </p>
                  {evaluationsQuery.isLoading ? <p className="kr-argument__hint">加载验证记录…</p> : null}
                  {evaluationsQuery.isError ? (
                    <p className="kr-argument__hint" role="alert">
                      {errText(evaluationsQuery.error, '加载验证记录失败')}
                    </p>
                  ) : null}
                  {readiness ? (
                    <p className="kr-argument__hint" aria-label="可推荐就绪状态">
                      当前内容：留出验证 {readiness.holdout ? '已通过' : '未满足'} · 库主采纳 {readiness.adoption ? '已通过' : '未满足'} ·
                      质量评估 {readiness.quality ? '已通过' : '未记录/未通过'} ·{' '}
                      <strong>{readiness.recommendable ? '可登记为可推荐' : '尚不可推荐'}</strong>
                    </p>
                  ) : null}

                  <div className="kr-argument__history" aria-label="路线自动验证与复核">
                    <h5 className="kr-argument__h3">自动验证报告与复核闭环</h5>
                    <p className="kr-argument__hint">
                      自动报告会检查路线结构/依赖、成员覆盖与所依据记录的锚点逐字完整性，并复用正式验证门槛判定。
                      独立证据（第二位标注者、专家金标、独立读者留出、质量鉴评、agent 盲评）缺省时如实显示 no-go / 未测；
                      报告必须经库主复核采纳且绑定当前路线内容，才可用于登记评估。自动报告不冒充人工验证或可靠性结论。
                    </p>
                    <details className="kr-argument__evidence-entry" aria-label="独立人工证据录入">
                      <summary className="kr-argument__hint">
                        独立人工证据录入（可选；留空 → 报告保持未测/no-go；系统只记录库主声明，不独立核验其真实性）
                      </summary>
                      <p className="kr-argument__hint">
                        以下字段仅在确实有独立人工证据时填写；写入报告后仍需库主复核采纳。留出可按 full/partial/none 分项录入，
                        已评估篇数与 full+partial 将自动推导；缺项保持“未测”。不要在无证据时填阈值来绕过门槛。
                      </p>
                      <fieldset className="kr-argument__evidence-fieldset">
                        <legend>G1 人工一致性与专家金标</legend>
                        <div className="kr-argument__grid2">
                          <label className="kr-argument__field">
                            <span>独立标注者人数（需 ≥2）</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G1 独立标注者人数"
                              value={evidenceForm.annotators}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, annotators: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>切分 F1（≥0.80）</span>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step="any"
                              aria-label="G1 切分 F1"
                              value={evidenceForm.stepF1}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, stepF1: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>核心分面 Krippendorff α（≥0.80）</span>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step="any"
                              aria-label="G1 核心分面 α"
                              value={evidenceForm.coreFacetAlpha}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, coreFacetAlpha: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>挂接一致性 κ（≥0.67）</span>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step="any"
                              aria-label="G1 挂接 κ"
                              value={evidenceForm.attachmentKappa}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, attachmentKappa: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>专家金标精确率（≥0.80）</span>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step="any"
                              aria-label="G1 专家精确率"
                              value={evidenceForm.expertPrecision}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, expertPrecision: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>专家金标召回率（≥0.80）</span>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step="any"
                              aria-label="G1 专家召回率"
                              value={evidenceForm.expertRecall}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, expertRecall: event.target.value })}
                            />
                          </label>
                        </div>
                      </fieldset>
                      <fieldset className="kr-argument__evidence-fieldset">
                        <legend>G2 / G5 独立读者留出覆盖</legend>
                        <div className="kr-argument__grid2">
                          <label className="kr-argument__field">
                            <span>留出文献篇数</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G2 留出篇数"
                              value={evidenceForm.papers}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, papers: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>独立读者人数（需 ≥2）</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G2 独立读者人数"
                              value={evidenceForm.readers}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, readers: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>已评估篇数（可空；按分项推导）</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G2 已评估篇数"
                              value={evidenceForm.assessedPapers}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, assessedPapers: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>full 篇数（完全覆盖）</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G2 full 篇数"
                              value={evidenceForm.fullPapers}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, fullPapers: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>partial 篇数（部分覆盖）</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G2 partial 篇数"
                              value={evidenceForm.partialPapers}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, partialPapers: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>none 篇数（未覆盖）</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G2 none 篇数"
                              value={evidenceForm.nonePapers}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, nonePapers: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>实质性错误数</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G2 实质性错误数"
                              value={evidenceForm.substantiveErrors}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, substantiveErrors: event.target.value })}
                            />
                          </label>
                        </div>
                      </fieldset>
                      <fieldset className="kr-argument__evidence-fieldset">
                        <legend>G3 质量效度 / G5 agent 建议盲评</legend>
                        <div className="kr-argument__grid2">
                          <label className="kr-argument__field">
                            <span>质量分级样本数</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G3 分级样本数"
                              value={evidenceForm.gradedItems}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, gradedItems: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>高/低分对照样本数</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G3 高/低分样本数"
                              value={evidenceForm.highLowSamples}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, highLowSamples: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>质量分级是否区分高低分</span>
                            <select
                              aria-label="G3 是否区分高低分"
                              value={evidenceForm.distinguished}
                              onChange={(event) =>
                                setEvidenceForm({ ...evidenceForm, distinguished: event.target.value as '' | 'true' | 'false' })
                              }
                            >
                              <option value="">未测/未提供</option>
                              <option value="true">是（区分）</option>
                              <option value="false">否（未区分）</option>
                            </select>
                          </label>
                          <label className="kr-argument__field">
                            <span>独立盲评人数（需 ≥2）</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G5 独立盲评人数"
                              value={evidenceForm.blindReviews}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, blindReviews: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>可评估建议数</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G5 可评估建议数"
                              value={evidenceForm.blindEvaluable}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, blindEvaluable: event.target.value })}
                            />
                          </label>
                          <label className="kr-argument__field">
                            <span>达标建议数（达标率 ≥0.80）</span>
                            <input
                              type="number"
                              min={0}
                              aria-label="G5 达标建议数"
                              value={evidenceForm.blindMet}
                              onChange={(event) => setEvidenceForm({ ...evidenceForm, blindMet: event.target.value })}
                            />
                          </label>
                        </div>
                      </fieldset>
                      <label className="kr-argument__field">
                        <span>证据来源/复核备注（可选）</span>
                        <textarea
                          rows={2}
                          aria-label="独立证据说明"
                          value={evidenceForm.notes}
                          onChange={(event) => setEvidenceForm({ ...evidenceForm, notes: event.target.value })}
                        />
                      </label>
                    </details>
                    <div className="kr-argument__editor-actions">
                      <button
                        type="button"
                        className="kr-structure__btn"
                        disabled={generateReportMutation.isPending}
                        onClick={submitGenerateReport}
                      >
                        {generateReportMutation.isPending ? '生成验证报告…' : '生成自动验证报告'}
                      </button>
                    </div>
                    {reportsQuery.isLoading ? <p className="kr-argument__hint">加载自动验证报告…</p> : null}
                    {reportsQuery.isError ? (
                      <p className="kr-argument__hint" role="alert">
                        {errText(reportsQuery.error, '加载自动验证报告失败')}
                      </p>
                    ) : null}
                    {!reportsQuery.isLoading && reports.length === 0 ? (
                      <p className="kr-argument__hint">尚未生成自动验证报告；可先运行自动检查，再由库主复核。</p>
                    ) : null}
                    {reports.length > 0 ? (
                      <>
                        <label className="kr-argument__field">
                          <span>选择验证报告（保留旧内容报告供审计；旧报告不能再复核通过）</span>
                          <select
                            aria-label="选择验证报告"
                            value={selectedReport?.id ?? ''}
                            onChange={(event) => setSelectedReportId(Number(event.target.value) || null)}
                          >
                            {reports.map((item) => (
                              <option key={item.id} value={item.id}>
                                #{item.id} · 路线 v{item.routeVersion} · {item.decision}/{item.closureStatus} ·{' '}
                                {VALIDATION_REVIEW_LABEL[item.reviewStatus] ?? item.reviewStatus}
                                {currentContentKey && item.contentKey === currentContentKey ? ' · 当前内容' : ' · 旧内容'}
                              </option>
                            ))}
                          </select>
                        </label>
                        {selectedReport ? (
                          <div aria-label={`验证报告 #${selectedReport.id}`}>
                            <p className="kr-argument__hint" aria-label="验证报告摘要">
                              <b>报告 #{selectedReport.id}</b> · 绑定路线 v{selectedReport.routeVersion} · 阈值{' '}
                              {selectedReport.thresholdVersion} · 生成 {new Date(selectedReport.created).toLocaleString('zh-CN')} ·{' '}
                              {selectedReport.generatedBy || '本机自动验证'} · 判定{' '}
                              <strong>{VALIDATION_DECISION_LABEL[selectedReport.decision] ?? selectedReport.decision}</strong> ·
                              门槛 <strong>{VALIDATION_CLOSURE_LABEL[selectedReport.closureStatus] ?? selectedReport.closureStatus}</strong> ·
                              复核{' '}
                              <strong>{VALIDATION_REVIEW_LABEL[selectedReport.reviewStatus] ?? selectedReport.reviewStatus}</strong>
                              {selectedReport.evaluationIds.length > 0
                                ? ` · 已登记评估 #${selectedReport.evaluationIds.join('、#')}`
                                : ''}
                            </p>
                            {!selectedReportCurrent ? (
                              <p className="kr-argument__error" role="alert">
                                该报告绑定的是旧路线内容（或当前内容指纹尚未加载），不能复核通过或登记评估；请生成当前内容的新报告。
                              </p>
                            ) : null}
                            <p className="kr-argument__hint">
                              指标：引用簇 {selectedReport.metrics.clusterCount} · 节点 {selectedReport.metrics.nodeCount} · 边{' '}
                              {selectedReport.metrics.edgeCount} · 已审阅成员 {selectedReport.metrics.reviewedMemberCount} · 不同文献{' '}
                              {selectedReport.metrics.distinctPapers} 篇 · 锚点 {selectedReport.metrics.validAnchors}/
                              {selectedReport.metrics.anchorsChecked} 有效（{selectedReport.metrics.checkedRecordCount} 篇记录）
                              {selectedReport.metrics.externalEvidenceProvided ? ' · 已附外部独立证据（须复核确认）' : ' · 未附独立人工证据'}
                            </p>
                            {selectedReport.holdoutCoverage ? (
                              <p className="kr-argument__hint" aria-label="报告留出覆盖指标">
                                独立留出覆盖：
                                {selectedReport.holdoutCoverage.fullPapers !== null
                                  ? ` full ${selectedReport.holdoutCoverage.fullPapers} 篇`
                                  : ''}
                                {selectedReport.holdoutCoverage.partialPapers !== null
                                  ? ` · partial ${selectedReport.holdoutCoverage.partialPapers} 篇`
                                  : ''}
                                {selectedReport.holdoutCoverage.nonePapers !== null
                                  ? ` · none ${selectedReport.holdoutCoverage.nonePapers} 篇`
                                  : ''}
                                {selectedReport.holdoutCoverage.fullOrPartialPapers !== null
                                  ? ` · full/partial ${selectedReport.holdoutCoverage.fullOrPartialPapers}/${selectedReport.holdoutCoverage.assessedPapers ?? '?'} 篇`
                                  : ''}
                                {selectedReport.holdoutCoverage.fullOrPartialCoverageRatio !== null
                                  ? `（覆盖率 ${(selectedReport.holdoutCoverage.fullOrPartialCoverageRatio * 100).toFixed(1)}%）`
                                  : ''}
                                {selectedReport.holdoutCoverage.fullCoverageRatio !== null
                                  ? ` · full ${(selectedReport.holdoutCoverage.fullCoverageRatio * 100).toFixed(1)}%`
                                  : ''}
                                {selectedReport.holdoutCoverage.substantiveErrors !== null
                                  ? ` · 实质性错误 ${selectedReport.holdoutCoverage.substantiveErrors}`
                                  : ''}
                                {` · 独立读者 ${selectedReport.holdoutCoverage.independentReaders} 人`}
                              </p>
                            ) : null}
                            {selectedReport.externalEvidence ? (
                              <details aria-label="报告记录的外部独立证据">
                                <summary className="kr-argument__hint">查看生成本报告时提交的外部独立证据明细</summary>
                                <pre className="kr-argument__hint" style={{ whiteSpace: 'pre-wrap' }}>
                                  {JSON.stringify(selectedReport.externalEvidence, null, 2)}
                                </pre>
                              </details>
                            ) : null}
                            <b>自动检查</b>
                            <ul className="kr-argument__route-list" aria-label="验证报告自动检查">
                              {selectedReport.structuralChecks.map((check) => (
                                <li key={check.id}>
                                  <span className={`kr-argument__badge is-${check.pass ? 'reviewed' : 'candidate'}`}>
                                    {check.pass ? '通过' : '未通过'}
                                  </span>{' '}
                                  {check.label} <span className="kr-argument__hint">— {check.detail}</span>
                                </li>
                              ))}
                            </ul>
                            <b>正式门槛（G1/G3/G5 与锚点硬门槛）</b>
                            <ul className="kr-argument__route-list" aria-label="验证报告正式门槛">
                              {selectedReport.gates.map((gate) => (
                                <li key={gate.id}>
                                  <span
                                    className={`kr-argument__badge is-${gate.status === 'pass' ? 'reviewed' : gate.status === 'fail' ? 'candidate' : 'pendingq'}`}
                                  >
                                    {VALIDATION_GATE_STATUS_LABEL[gate.status] ?? gate.status}
                                  </span>{' '}
                                  <b>{gate.id}</b> <span className="kr-argument__hint">— {gate.detail}</span>
                                </li>
                              ))}
                            </ul>
                            {selectedReport.blockers.length > 0 ? (
                              <details>
                                <summary className="kr-argument__hint">
                                  尚未满足/待独立人工证据的阻断项（{selectedReport.blockers.length}）
                                </summary>
                                <ul className="kr-argument__route-list">
                                  {selectedReport.blockers.map((blocker, index) => (
                                    <li key={index}>{blocker}</li>
                                  ))}
                                </ul>
                              </details>
                            ) : null}
                            {selectedReportCurrent ? (
                              <>
                                <label className="kr-argument__field">
                                  <span>库主复核意见（可选；采纳后可自动写入评估依据摘要）</span>
                                  <textarea
                                    rows={2}
                                    aria-label="报告复核意见"
                                    value={reportReviewNotes[selectedReport.id] ?? ''}
                                    onChange={(event) =>
                                      setReportReviewNotes({ ...reportReviewNotes, [selectedReport.id]: event.target.value })
                                    }
                                  />
                                </label>
                                <div className="kr-argument__editor-actions">
                                  <button
                                    type="button"
                                    className="kr-structure__btn is-primary"
                                    disabled={
                                      reviewReportMutation.isPending || selectedReport.reviewStatus === 'accepted'
                                    }
                                    onClick={() =>
                                      reviewReportMutation.mutate({
                                        reportId: selectedReport.id,
                                        decision: 'accepted',
                                        note: reportReviewNotes[selectedReport.id] ?? ''
                                      })
                                    }
                                  >
                                    {reviewReportMutation.isPending ? '复核中…' : '复核采纳'}
                                  </button>
                                  <button
                                    type="button"
                                    className="kr-structure__btn is-quiet"
                                    disabled={
                                      reviewReportMutation.isPending || selectedReport.reviewStatus === 'rejected'
                                    }
                                    onClick={() =>
                                      reviewReportMutation.mutate({
                                        reportId: selectedReport.id,
                                        decision: 'rejected',
                                        note: reportReviewNotes[selectedReport.id] ?? ''
                                      })
                                    }
                                  >
                                    复核退回
                                  </button>
                                </div>
                                {selectedReport.reviewedBy ? (
                                  <p className="kr-argument__hint">
                                    最近复核：{selectedReport.reviewedBy} ·{' '}
                                    {selectedReport.reviewedAt
                                      ? new Date(selectedReport.reviewedAt).toLocaleString('zh-CN')
                                      : ''}{' '}
                                    · {VALIDATION_REVIEW_LABEL[selectedReport.reviewStatus] ?? selectedReport.reviewStatus}
                                    {selectedReport.reviewNote ? ` · 意见：${selectedReport.reviewNote}` : ''}
                                  </p>
                                ) : null}
                                {selectedReport.reviewStatus === 'accepted' ? (
                                  <>
                                    <div className="kr-argument__grid2">
                                      <label className="kr-argument__field">
                                        <span>按该报告登记为哪类通过评估</span>
                                        <select
                                          aria-label="报告评估类型"
                                          value={reportEvalKind}
                                          onChange={(event) =>
                                            setReportEvalKind(event.target.value as ArgumentRouteEvaluationKind)
                                          }
                                        >
                                          <option value="adoption">库主采纳（adoption）</option>
                                          <option value="holdout">留出验证（holdout；需报告含独立读者证据）</option>
                                          <option value="quality">质量评估（quality；需报告含独立质量鉴评）</option>
                                        </select>
                                      </label>
                                    </div>
                                    <div className="kr-argument__editor-actions">
                                      <button
                                        type="button"
                                        className="kr-structure__btn is-primary"
                                        disabled={
                                          reportEvaluationMutation.isPending || Boolean(selectedReportPassBlocker)
                                        }
                                        title={selectedReportPassBlocker ?? '按已采纳报告登记当前内容的通过评估'}
                                        onClick={() =>
                                          reportEvaluationMutation.mutate({
                                            report: selectedReport,
                                            kind: reportEvalKind
                                          })
                                        }
                                      >
                                        {reportEvaluationMutation.isPending ? '按报告登记中…' : '按报告登记通过评估'}
                                      </button>
                                    </div>
                                    {selectedReportPassBlocker ? (
                                      <p className="kr-argument__hint" role="note">
                                        当前类型不可按报告登记通过：{selectedReportPassBlocker}
                                      </p>
                                    ) : null}
                                  </>
                                ) : selectedReport.reviewStatus === 'rejected' ? (
                                  <p className="kr-argument__hint">报告已复核退回，不会被评估记录引用；如有补充意见可重新采纳。</p>
                                ) : (
                                  <p className="kr-argument__hint">报告待库主复核采纳；未采纳前不能按报告登记评估。</p>
                                )}
                              </>
                            ) : null}
                          </div>
                        ) : null}
                      </>
                    ) : null}
                  </div>

                  <p className="kr-argument__hint">以下为旧的手工登记入口（保留兼容）；如采用自动报告闭环，请先在上方生成并复核报告。</p>
                  <div className="kr-argument__grid2">
                    <label className="kr-argument__field">
                      <span>验证类型</span>
                      <select
                        aria-label="验证类型"
                        value={evalForm.kind}
                        onChange={(event) => setEvalForm({ ...evalForm, kind: event.target.value as ArgumentRouteEvaluationKind })}
                      >
                        <option value="holdout">留出验证（holdout）</option>
                        <option value="adoption">库主采纳（adoption）</option>
                        <option value="quality">质量评估（quality，可选）</option>
                      </select>
                    </label>
                    <label className="kr-argument__field">
                      <span>结论</span>
                      <select
                        aria-label="验证结论"
                        value={evalForm.decision}
                        onChange={(event) => setEvalForm({ ...evalForm, decision: event.target.value as 'passed' | 'failed' })}
                      >
                        <option value="passed">通过</option>
                        <option value="failed">未通过</option>
                      </select>
                    </label>
                    {evalForm.kind === 'holdout' ? (
                      <label className="kr-argument__field">
                        <span>留出文献篇数（通过时至少 1）</span>
                        <input
                          type="number"
                          min={0}
                          aria-label="留出文献篇数"
                          value={evalForm.holdoutPapers}
                          onChange={(event) => setEvalForm({ ...evalForm, holdoutPapers: event.target.value })}
                        />
                      </label>
                    ) : null}
                    <label className="kr-argument__field">
                      <span>评估人（可选）</span>
                      <input
                        aria-label="评估人"
                        value={evalForm.evaluator}
                        placeholder="默认：本机库主"
                        onChange={(event) => setEvalForm({ ...evalForm, evaluator: event.target.value })}
                      />
                    </label>
                  </div>
                  <label className="kr-argument__field">
                    <span>验证/采纳依据（必填：实际怎么做、留出覆盖/质量观察、为什么通过或未通过）</span>
                    <textarea
                      aria-label="验证/采纳依据"
                      rows={2}
                      value={evalForm.summary}
                      onChange={(event) => setEvalForm({ ...evalForm, summary: event.target.value })}
                    />
                  </label>
                  <div className="kr-argument__editor-actions">
                    <button
                      type="button"
                      className="kr-structure__btn is-primary"
                      disabled={evaluationMutation.isPending || !evalForm.summary.trim()}
                      onClick={submitEvaluation}
                    >
                      {evaluationMutation.isPending ? '登记中…' : '登记验证记录'}
                    </button>
                  </div>
                  {evaluationState && evaluationState.items.length === 0 ? (
                    <p className="kr-argument__hint">还没有验证/采纳记录。</p>
                  ) : null}
                  {evaluationState && evaluationState.items.length > 0 ? (
                    <ul className="kr-argument__route-list">
                      {evaluationState.items.map((item) => {
                        const isCurrent = item.contentKey === evaluationState.readiness.contentKey;
                        return (
                          <li key={item.id}>
                            <b>{EVAL_KIND_LABEL[item.kind] ?? item.kind}</b> · {EVAL_DECISION_LABEL[item.decision] ?? item.decision}
                            {item.kind === 'holdout' ? ` · 留出 ${item.holdoutPapers} 篇` : ''} · 版本 v{item.routeVersion} ·{' '}
                            {new Date(item.created).toLocaleString('zh-CN')} · {item.evaluator} ·{' '}
                            <span className={`kr-argument__badge is-${isCurrent ? 'reviewed' : 'candidate'}`}>
                              {isCurrent ? '当前内容' : '旧内容/旧版本（不计入）'}
                            </span>
                            <div className="kr-argument__hint">{item.summary}</div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {editing ? (
                <div className="kr-argument__editor" aria-label="编辑论证路线">
                  <div className="kr-argument__grid2">
                    <label className="kr-argument__field">
                      <span>路线名</span>
                      <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} aria-label="路线名" />
                    </label>
                    <label className="kr-argument__field">
                      <span>入口问题/论证任务</span>
                      <input value={form.questionType} onChange={(event) => setForm({ ...form, questionType: event.target.value })} aria-label="入口问题类型" />
                    </label>
                    <label className="kr-argument__field">
                      <span>目标类型</span>
                      <input value={form.targetType} onChange={(event) => setForm({ ...form, targetType: event.target.value })} aria-label="目标类型" />
                    </label>
                    <label className="kr-argument__field">
                      <span>适用范围</span>
                      <input value={form.scope} onChange={(event) => setForm({ ...form, scope: event.target.value })} aria-label="路线适用范围" />
                    </label>
                  </div>
                  <label className="kr-argument__field">
                    <span>定义</span>
                    <textarea value={form.definition} rows={2} onChange={(event) => setForm({ ...form, definition: event.target.value })} aria-label="路线定义" />
                  </label>
                  <div className="kr-argument__grid2">
                    <label className="kr-argument__field">
                      <span>适用条件（每行一条）</span>
                      <textarea value={form.conditions} rows={2} onChange={(event) => setForm({ ...form, conditions: event.target.value })} aria-label="适用条件" />
                    </label>
                    <label className="kr-argument__field">
                      <span>需作者自备材料（每行一条）</span>
                      <textarea value={form.materials} rows={2} onChange={(event) => setForm({ ...form, materials: event.target.value })} aria-label="需自备材料" />
                    </label>
                    <label className="kr-argument__field">
                      <span>必须回应的批评性问题（每行一条）</span>
                      <textarea value={form.criticalQuestions} rows={2} onChange={(event) => setForm({ ...form, criticalQuestions: event.target.value })} aria-label="批评性问题" />
                    </label>
                    <label className="kr-argument__field">
                      <span>常见失效（每行一条）</span>
                      <textarea value={form.failureModes} rows={2} onChange={(event) => setForm({ ...form, failureModes: event.target.value })} aria-label="常见失效" />
                    </label>
                  </div>
                  <div className="kr-argument__field">
                    <span>路线节点（可手工增删/改标签、角色与引用簇）</span>
                    {form.nodes.length === 0 ? <p className="kr-argument__hint">尚无节点，点「添加节点」。</p> : null}
                    {form.nodes.map((node, index) => (
                      <div key={`${index}-${node.id}`} className="kr-argument__grid2">
                        <label className="kr-argument__field">
                          <span>节点 id</span>
                          <input
                            aria-label={`节点 ${index + 1} id`}
                            value={node.id}
                            onChange={(event) => {
                              const oldId = node.id;
                              const nextId = event.target.value;
                              setForm({
                                ...form,
                                nodes: form.nodes.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, id: nextId } : item
                                ),
                                edges: form.edges.map((edge) => ({
                                  ...edge,
                                  from: edge.from === oldId ? nextId : edge.from,
                                  to: edge.to === oldId ? nextId : edge.to
                                }))
                              });
                            }}
                          />
                        </label>
                        <label className="kr-argument__field">
                          <span>节点标签</span>
                          <input
                            aria-label={`节点 ${index + 1} 标签`}
                            value={node.label}
                            onChange={(event) =>
                              setForm({
                                ...form,
                                nodes: form.nodes.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, label: event.target.value } : item
                                )
                              })
                            }
                          />
                        </label>
                        <label className="kr-argument__field">
                          <span>角色（可空）</span>
                          <input
                            aria-label={`节点 ${index + 1} 角色`}
                            value={node.role}
                            onChange={(event) =>
                              setForm({
                                ...form,
                                nodes: form.nodes.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, role: event.target.value } : item
                                )
                              })
                            }
                          />
                        </label>
                        <label className="kr-argument__field">
                          <span>引用的类型簇（可空＝说明性节点）</span>
                          <select
                            aria-label={`节点 ${index + 1} 引用簇`}
                            value={node.clusterId}
                            onChange={(event) =>
                              setForm({
                                ...form,
                                nodes: form.nodes.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, clusterId: event.target.value } : item
                                )
                              })
                            }
                          >
                            <option value="">说明性节点（无簇引用）</option>
                            {clusterOptions.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}（{CLUSTER_STATUS_LABEL[item.status] ?? item.status}
                                {item.stale ? '·已失效' : ''}）
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          className="kr-structure__btn is-quiet"
                          onClick={() => {
                            const removedId = node.id;
                            setForm({
                              ...form,
                              nodes: form.nodes.filter((_, itemIndex) => itemIndex !== index),
                              edges: form.edges.filter((edge) => edge.from !== removedId && edge.to !== removedId)
                            });
                          }}
                        >
                          移除节点
                        </button>
                      </div>
                    ))}
                    <div className="kr-argument__editor-actions">
                      <button
                        type="button"
                        className="kr-structure__btn"
                        onClick={() =>
                          setForm({
                            ...form,
                            nodes: [
                              ...form.nodes,
                              { id: nextNodeId(form.nodes), label: '新节点', role: '', clusterId: '' }
                            ]
                          })
                        }
                      >
                        添加节点
                      </button>
                    </div>
                  </div>

                  <div className="kr-argument__field">
                    <span>路线边（组语义仅 SEQ / AND / OR；路线图必须无环）</span>
                    {form.edges.length === 0 ? <p className="kr-argument__hint">尚无边。</p> : null}
                    {form.edges.map((edge, index) => (
                      <div key={`${index}-${edge.from}-${edge.to}`} className="kr-argument__grid2">
                        <label className="kr-argument__field">
                          <span>起点</span>
                          <select
                            aria-label={`边 ${index + 1} 起点`}
                            value={edge.from}
                            onChange={(event) =>
                              setForm({
                                ...form,
                                edges: form.edges.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, from: event.target.value } : item
                                )
                              })
                            }
                          >
                            {form.nodes.map((node) => (
                              <option key={node.id} value={node.id}>
                                {node.id} · {node.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="kr-argument__field">
                          <span>终点</span>
                          <select
                            aria-label={`边 ${index + 1} 终点`}
                            value={edge.to}
                            onChange={(event) =>
                              setForm({
                                ...form,
                                edges: form.edges.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, to: event.target.value } : item
                                )
                              })
                            }
                          >
                            {form.nodes.map((node) => (
                              <option key={node.id} value={node.id}>
                                {node.id} · {node.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="kr-argument__field">
                          <span>关系组语义</span>
                          <select
                            aria-label={`边 ${index + 1} 组语义`}
                            value={edge.groupType}
                            onChange={(event) =>
                              setForm({
                                ...form,
                                edges: form.edges.map((item, itemIndex) =>
                                  itemIndex === index
                                    ? { ...item, groupType: event.target.value as 'SEQ' | 'AND' | 'OR' }
                                    : item
                                )
                              })
                            }
                          >
                            <option value="SEQ">SEQ（顺序）</option>
                            <option value="AND">AND（合取/共同支撑）</option>
                            <option value="OR">OR（析取/备选支撑）</option>
                          </select>
                        </label>
                        <label className="kr-argument__field">
                          <span>关系说明（可空）</span>
                          <input
                            aria-label={`边 ${index + 1} 说明`}
                            value={edge.label}
                            onChange={(event) =>
                              setForm({
                                ...form,
                                edges: form.edges.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, label: event.target.value } : item
                                )
                              })
                            }
                          />
                        </label>
                        <button
                          type="button"
                          className="kr-structure__btn is-quiet"
                          onClick={() =>
                            setForm({ ...form, edges: form.edges.filter((_, itemIndex) => itemIndex !== index) })
                          }
                        >
                          移除边
                        </button>
                      </div>
                    ))}
                    <div className="kr-argument__editor-actions">
                      <button
                        type="button"
                        className="kr-structure__btn"
                        disabled={form.nodes.length < 2}
                        title={form.nodes.length < 2 ? '至少需要 2 个节点才能添加有效边' : '添加一条连接现有节点的边'}
                        onClick={() => {
                          const from = form.nodes[0]?.id ?? '';
                          const to = form.nodes.find((node) => node.id !== from)?.id ?? '';
                          setForm({
                            ...form,
                            edges: [...form.edges, { from, to, groupType: 'SEQ', label: '' }]
                          });
                        }}
                      >
                        添加边
                      </button>
                    </div>
                  </div>
                  <p className="kr-argument__hint">
                    节点与边可手工增删/改引用；保存时检查节点 id 唯一、边端点存在且无自环、整体无环图。已发布路线一旦保存语义修改会回到候选并重置为仅记录；引用的簇必须仍受控才能通过发布。
                  </p>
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
                  <p className="kr-argument__summary">{route.definition || '（尚无定义；请编辑补全后再通过发布）'}</p>
                  {route.scope || route.targetType ? (
                    <p className="kr-argument__hint">
                      {route.targetType ? `目标：${route.targetType}` : ''}
                      {route.targetType && route.scope ? ' · ' : ''}
                      {route.scope ? `范围：${route.scope}` : ''}
                    </p>
                  ) : null}
                  <h4 className="kr-argument__h3">论证路线（节点与边）</h4>
                  {route.nodes.length === 0 ? (
                    <p className="kr-argument__hint">尚无节点。</p>
                  ) : (
                    <ol className="kr-argument__steps">
                      {route.nodes.map((node, index) => (
                        <li key={node.id} className="kr-argument__step">
                          <div className="kr-argument__step-head">
                            <span className="kr-argument__step-id">{index + 1}</span>
                            <span className="kr-argument__step-summary">{node.label}</span>
                            {node.clusterName ? (
                              <span
                                className={`kr-argument__badge is-${node.clusterStatus === 'reviewed' ? 'reviewed' : 'candidate'}`}
                                title={`类型簇 ${node.clusterId}`}
                              >
                                {node.clusterName}
                                {node.clusterStatus === 'reviewed' ? '' : '（未受控）'}
                              </span>
                            ) : null}
                          </div>
                          {node.role ? <p className="kr-argument__hint">{node.role}</p> : null}
                        </li>
                      ))}
                    </ol>
                  )}
                  {route.edges.length > 0 ? (
                    <div className="kr-argument__edges">
                      <h4 className="kr-argument__h3">环节关系</h4>
                      <ul>
                        {route.edges.map((edge, index) => (
                          <li key={`${edge.from}-${edge.to}-${index}`}>
                            {edge.from} → {edge.to}
                            {edge.groupType ? ` 〔${edge.groupType}〕` : ''}
                            {edge.label ? `：${edge.label}` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {(
                    [
                      ['适用条件', route.conditions],
                      ['需要作者自备的材料', route.materials],
                      ['必须回应的批评性问题', route.criticalQuestions],
                      ['常见失效', route.failureModes]
                    ] as Array<[string, string[]]>
                  ).map(([label, items]) =>
                    items.length > 0 ? (
                      <div key={label}>
                        <h4 className="kr-argument__h3">{label}</h4>
                        <ul className="kr-argument__route-list">
                          {items.map((item, index) => (
                            <li key={`${label}-${index}`}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null
                  )}
                  <p className="kr-argument__hint kr-argument__hint--boxed">
                    来源：{route.evidence.clusterIds.length} 个受控类型簇 · {route.evidence.documentIds.length} 篇文献实例
                    {route.quality === 'recommended' ? ' · 可推荐（仅本页展示，尚未接入 agent/写作助手）' : ' · 仅记录'}
                    。归纳自已受控簇，不代表普遍有效；引用前请核对原文与统计范围。
                  </p>
                </>
              )}
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
