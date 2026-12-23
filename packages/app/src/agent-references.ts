import type {
  AnnotationRecord,
  ArgumentClusterRecord,
  ArgumentRecord,
  ArgumentRouteRecord,
  ManuscriptBlock,
  ManuscriptEnvelope,
  NoteRecord,
  StructureModelSummary,
  StructureReportDetail
} from '@studianda/shared';

/**
 * Agent 输入框里「@ 引用」的统一数据模型。
 *
 * 列表项可能只有摘要（结构拆解、模型、论证记录、稿件）；真正加入输入框前由选择器
 * 补全为带正文的 AgentReference。公告给模型的提示词与输入框上方的名称块都只读这一份
 * 结构，避免各入口各拼一套格式。
 */
export type AgentReferenceKind =
  | 'annotation'
  | 'note'
  | 'standalone_note'
  | 'idea'
  | 'structure_report'
  | 'structure_model'
  | 'argument_record'
  | 'argument_cluster'
  | 'argument_route'
  | 'writing';

export interface AgentReference {
  /** kind:id，用于去重与选中状态判断。 */
  key: string;
  kind: AgentReferenceKind;
  /** 原始记录 id（批注/笔记 id、拆解 slug、模型 id、稿件 id 等）。 */
  id: string;
  /** 输入框名称块上显示的名字；无标题条目自动截取正文前几个字。 */
  title: string;
  /** 悬停/弹窗里的来源信息（文献、页码、状态等）。 */
  subtitle: string;
  /** 完整正文；进入弹窗并随提示词发给模型。 */
  content: string;
  documentId?: string;
  page?: number;
  created?: string;
}

export const AGENT_REFERENCE_KIND_LABELS: Record<AgentReferenceKind, string> = {
  annotation: '批注',
  note: '笔记',
  standalone_note: '独立笔记',
  idea: '灵感',
  structure_report: '结构拆解',
  structure_model: '结构模型',
  argument_record: '论证记录',
  argument_cluster: '类型簇',
  argument_route: '论证路线',
  writing: '稿件'
};

export const MAX_REFERENCE_CONTENT_CHARS = 12_000;
export const MAX_REFERENCE_PROMPT_CHARS = 60_000;

export function agentReferenceKey(kind: AgentReferenceKind, id: string): string {
  return `${kind}:${id}`;
}

/** 把 Markdown/空白压成一行，用于自动名称与列表预览。 */
export function compactReferenceText(value: unknown, max = 80): string {
  const text = String(value ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? text.slice(0, max) + '…' : text;
}

/** 无标题条目的自动名称：取正文前几个字并加省略号。 */
export function autoReferenceTitle(
  candidates: unknown[],
  fallback = '未命名条目',
  max = 16
): string {
  for (const candidate of candidates) {
    const text = compactReferenceText(candidate, max + 1);
    if (!text) continue;
    return text.length > max ? text.slice(0, max) + '…' : text;
  }
  return fallback;
}

function pageLabel(page: number | undefined): string {
  if (typeof page !== 'number' || !Number.isFinite(page) || page <= 0) return '整篇文献';
  return `第 ${Math.trunc(page)} 页`;
}

function withDocument(documentName: string | undefined, rest: string): string {
  return [documentName?.trim(), rest].filter(Boolean).join(' · ');
}

export function referenceFromAnnotation(
  annotation: AnnotationRecord,
  documentName?: string
): AgentReference {
  const parts: string[] = [];
  if (annotation.quote?.trim()) parts.push(`原文摘录：${annotation.quote.trim()}`);
  if (annotation.content?.trim()) parts.push(`批注内容：${annotation.content.trim()}`);
  return {
    key: agentReferenceKey('annotation', annotation.id),
    kind: 'annotation',
    id: annotation.id,
    title: autoReferenceTitle(
      [annotation.quote, annotation.content],
      `${pageLabel(annotation.page)}批注`
    ),
    subtitle: withDocument(documentName, `${pageLabel(annotation.page)} · 批注`),
    content: parts.join('\n') || '（空批注）',
    documentId: annotation.documentId,
    page: annotation.page > 0 ? annotation.page : undefined,
    created: annotation.created
  };
}

export function referenceFromNote(note: NoteRecord, documentName?: string): AgentReference {
  const parts: string[] = [];
  if (note.quote?.trim()) parts.push(`原文摘录：${note.quote.trim()}`);
  if (note.content?.trim()) parts.push(`笔记内容：${note.content.trim()}`);
  return {
    key: agentReferenceKey('note', note.id),
    kind: 'note',
    id: note.id,
    title: autoReferenceTitle(
      [note.quote, note.content],
      `${pageLabel(note.page)}笔记`
    ),
    subtitle: withDocument(documentName, `${pageLabel(note.page)} · 笔记`),
    content: parts.join('\n') || '（空笔记）',
    documentId: note.documentId,
    page: note.page > 0 ? note.page : undefined,
    created: note.created
  };
}

export function referenceFromStandaloneNote(note: NoteRecord): AgentReference {
  const parts: string[] = [];
  if (note.quote?.trim()) parts.push(`摘录：${note.quote.trim()}`);
  if (note.content?.trim()) parts.push(note.content.trim());
  const extra = [
    note.folderPath ? `文件夹：${note.folderPath}` : '',
    note.tags && note.tags.length > 0 ? `标签：${note.tags.join('、')}` : ''
  ].filter(Boolean);
  return {
    key: agentReferenceKey('standalone_note', note.id),
    kind: 'standalone_note',
    id: note.id,
    title: autoReferenceTitle([note.content, note.quote], '未命名独立笔记'),
    subtitle: ['独立笔记', ...extra].join(' · '),
    content: parts.join('\n') || '（空独立笔记）',
    created: note.created
  };
}

export function referenceFromIdea(note: NoteRecord): AgentReference {
  const parts: string[] = [];
  if (note.quote?.trim()) parts.push(`摘录：${note.quote.trim()}`);
  if (note.content?.trim()) parts.push(note.content.trim());
  const source = note.documentTitle?.trim()
    ? `《${note.documentTitle.trim()}》`
    : note.projectName?.trim()
      ? `项目：${note.projectName.trim()}`
      : '独立灵感';
  return {
    key: agentReferenceKey('idea', note.id),
    kind: 'idea',
    id: note.id,
    title: autoReferenceTitle([note.content, note.quote], '未命名灵感'),
    subtitle: `灵感 · ${source}`,
    content: parts.join('\n') || '（空灵感）',
    documentId: note.documentId || undefined,
    page: note.page > 0 ? note.page : undefined,
    created: note.created
  };
}

export function referenceFromStructureReport(
  detail: StructureReportDetail
): AgentReference {
  const byline = [detail.authors, detail.year].filter(Boolean).join(' · ');
  return {
    key: agentReferenceKey('structure_report', detail.slug),
    kind: 'structure_report',
    id: detail.slug,
    title: detail.title?.trim() || '未命名拆解',
    subtitle: ['结构拆解', byline].filter(Boolean).join(' · '),
    content: detail.content?.trim() || '（拆解正文为空）',
    documentId: detail.documentId || undefined,
    created: detail.generatedOn
  };
}

export function referenceFromStructureModel(
  model: StructureModelSummary,
  content: string
): AgentReference {
  const kindLabel = model.kind === 'tactic' ? '战术模型' : '写作模型';
  return {
    key: agentReferenceKey('structure_model', model.id),
    kind: 'structure_model',
    id: model.id,
    title: model.typeName?.trim() || '未命名结构模型',
    subtitle: `结构模型 · ${kindLabel} · v${model.version} · ${model.sampleSize} 篇样本`,
    content: content?.trim() || '（模型正文为空）',
    created: model.generatedOn
  };
}

function formatAnchors(anchors: ArgumentRecord['steps'][number]['anchors'] | undefined): string {
  if (!Array.isArray(anchors) || anchors.length === 0) return '';
  return anchors
    .map((anchor) => {
      const where = anchor.page ? `第 ${anchor.page} 页` : '原文';
      return `  - ${where}：${anchor.quote || '（无引文）'}`;
    })
    .join('\n');
}

export function formatArgumentRecord(record: ArgumentRecord): string {
  const lines: string[] = [
    `# 论证拆解：${record.title || record.documentId}`,
    `状态：${record.status}`,
    ...(record.paperSummary ? [`论文摘要：${record.paperSummary}`] : [])
  ];
  if (record.questions?.length) {
    lines.push('', '## 问题');
    for (const question of record.questions) lines.push(`- [${question.id}] ${question.text}`);
  }
  if (record.propositions?.length) {
    lines.push('', '## 命题');
    for (const proposition of record.propositions) {
      lines.push(`- [${proposition.id}] ${proposition.statement}`);
    }
  }
  if (record.materials?.length) {
    lines.push('', '## 材料');
    for (const material of record.materials) {
      lines.push(`- [${material.id}] ${material.label}`);
      const anchors = formatAnchors([material.anchor]);
      if (anchors) lines.push(anchors);
    }
  }
  if (record.steps?.length) {
    lines.push('', '## 论证环节');
    for (const step of record.steps) {
      lines.push(`- [${step.id}] ${step.summary}`);
      const anchors = formatAnchors(step.anchors);
      if (anchors) lines.push(anchors);
    }
  }
  return lines.join('\n');
}

export function referenceFromArgumentRecord(
  record: ArgumentRecord,
  documentName?: string
): AgentReference {
  return {
    key: agentReferenceKey('argument_record', record.documentId),
    kind: 'argument_record',
    id: record.documentId,
    title: record.title?.trim() || documentName?.trim() || '未命名论证记录',
    subtitle: withDocument(
      documentName,
      `论证记录 · ${record.status} · ${record.steps?.length ?? 0} 个环节`
    ),
    content: formatArgumentRecord(record),
    documentId: record.documentId,
    created: record.updated
  };
}

export function referenceFromArgumentCluster(cluster: ArgumentClusterRecord): AgentReference {
  const lines: string[] = [
    `# 类型簇：${cluster.name}`,
    `状态：${cluster.status} · 版本：v${cluster.version}`,
    '',
    cluster.definition?.trim() || '（无定义）'
  ];
  if (cluster.inclusion?.trim()) lines.push('', `纳入标准：${cluster.inclusion.trim()}`);
  if (cluster.exclusion?.trim()) lines.push(`排除标准：${cluster.exclusion.trim()}`);
  if (cluster.profile && Object.keys(cluster.profile).length > 0) {
    lines.push('', `特征：${JSON.stringify(cluster.profile)}`);
  }
  return {
    key: agentReferenceKey('argument_cluster', cluster.id),
    kind: 'argument_cluster',
    id: cluster.id,
    title: cluster.name?.trim() || '未命名类型簇',
    subtitle: `论证类型簇 · ${cluster.status} · v${cluster.version}`,
    content: lines.join('\n'),
    created: cluster.updatedAt || cluster.createdAt
  };
}

export function referenceFromArgumentRoute(route: ArgumentRouteRecord): AgentReference {
  const lines: string[] = [
    `# 论证路线：${route.name}`,
    `状态：${route.status} · 质量：${route.quality} · 版本：v${route.version}`,
    ...(route.questionType ? [`入口问题：${route.questionType}`] : []),
    ...(route.targetType ? [`目标类型：${route.targetType}`] : []),
    '',
    route.definition?.trim() || '（无定义）'
  ];
  if (route.materials?.length) {
    lines.push('', '## 材料要求');
    for (const material of route.materials) lines.push(`- ${material}`);
  }
  if (route.nodes?.length) {
    lines.push('', '## 节点');
    for (const node of route.nodes) {
      lines.push(`- [${node.id}] ${node.label}${node.clusterName ? `（类型簇：${node.clusterName}）` : ''}`);
    }
  }
  if (route.edges?.length) {
    lines.push('', '## 边');
    for (const edge of route.edges) {
      lines.push(`- ${edge.from} → ${edge.to}${edge.label ? `：${edge.label}` : ''}`);
    }
  }
  if (route.criticalQuestions?.length) {
    lines.push('', '## 批评性问题');
    for (const question of route.criticalQuestions) lines.push(`- ${question}`);
  }
  if (route.failureModes?.length) {
    lines.push('', '## 失败模式');
    for (const failure of route.failureModes) lines.push(`- ${failure}`);
  }
  if (route.conditions?.length) {
    lines.push('', '## 适用条件');
    for (const condition of route.conditions) lines.push(`- ${condition}`);
  }
  return {
    key: agentReferenceKey('argument_route', route.id),
    kind: 'argument_route',
    id: route.id,
    title: route.name?.trim() || '未命名论证路线',
    subtitle: `论证路线 · ${route.status}${route.quality === 'recommended' ? ' · 可推荐' : ''}`,
    content: lines.join('\n'),
    created: route.updatedAt || route.createdAt
  };
}

function inlineNodesText(nodes: unknown): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((node) => {
      if (!node || typeof node !== 'object') return '';
      const record = node as Record<string, unknown>;
      if (record.type === 'text') return String(record.text ?? '');
      if (record.type === 'link') return String(record.text ?? record.href ?? '');
      if (record.type === 'citationCluster') return '[引文]';
      if (record.type === 'noteRef') return '[注释]';
      if (record.type === 'inlineMath') return '[公式]';
      return '';
    })
    .join('');
}

function manuscriptBlockText(block: ManuscriptBlock): string {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(Math.max(1, Math.min(6, block.level)))} ${inlineNodesText(block.content).trim()}`.trim();
    case 'paragraph':
      return inlineNodesText(block.content).trim();
    case 'list':
      return block.items
        .map((item, index) => {
          const prefix = block.ordered ? `${index + 1}. ` : '- ';
          const child = (item.children ?? []).map(manuscriptBlockText).filter(Boolean).join('\n');
          return `${prefix}${inlineNodesText(item.content).trim()}${child ? '\n' + child : ''}`;
        })
        .join('\n');
    case 'quote':
      return block.blocks
        .map(manuscriptBlockText)
        .filter(Boolean)
        .map((line) => `> ${line.replace(/\n/g, '\n> ')}`)
        .join('\n');
    case 'table':
      return block.rows
        .map((row) => row.cells.map((cell) => inlineNodesText(cell.content).trim()).join(' | '))
        .join('\n');
    case 'figure':
      return block.caption ? `[图] ${inlineNodesText(block.caption.content).trim()}` : '[图]';
    case 'equation':
      return `[公式] ${block.latex ?? block.mathml ?? ''}`.trim();
    case 'bibliography':
      return `[${block.title || '参考文献'}]`;
    case 'pageBreak':
      return '---';
    default:
      return '';
  }
}

export function manuscriptPlainText(manuscript: ManuscriptEnvelope['manuscript']): string {
  const body = (manuscript.body ?? [])
    .map(manuscriptBlockText)
    .filter(Boolean)
    .join('\n\n')
    .trim();
  const title = manuscript.meta?.title?.trim();
  return [title ? `# ${title}` : '', body].filter(Boolean).join('\n\n') || '（空稿件）';
}

export function referenceFromWriting(
  manuscript: ManuscriptEnvelope['manuscript']
): AgentReference {
  return {
    key: agentReferenceKey('writing', manuscript.id),
    kind: 'writing',
    id: manuscript.id,
    title: manuscript.meta?.title?.trim() || '未命名稿件',
    subtitle: `稿件 · 更新 ${(manuscript.updatedAt ?? '').slice(0, 10)}`.trim(),
    content: manuscriptPlainText(manuscript),
    created: manuscript.updatedAt
  };
}

/** 列表摘要（无正文时）也能得到一致名称的轻量引用对象；用于初次加载前的占位。 */
export function referenceSummaryTitle(
  kind: AgentReferenceKind,
  item: unknown
): string {
  if (!item || typeof item !== 'object') return '未命名条目';
  const record = item as Record<string, unknown>;
  const value = (...keys: string[]): string => {
    for (const key of keys) {
      const candidate = record[key];
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    }
    return '';
  };
  switch (kind) {
    case 'structure_report':
      return value('title') || '未命名拆解';
    case 'structure_model':
      return value('typeName', 'name') || '未命名结构模型';
    case 'argument_record':
      return value('title') || '未命名论证记录';
    case 'argument_cluster':
    case 'argument_route':
      return value('name') || '未命名论证模型';
    case 'writing':
      return value('title') || '未命名稿件';
    case 'idea':
      return autoReferenceTitle([record.content, record.quote], '未命名灵感');
    case 'standalone_note':
      return autoReferenceTitle([record.content, record.quote], '未命名独立笔记');
    case 'annotation':
      return autoReferenceTitle([record.quote, record.content], '未命名批注');
    case 'note':
      return autoReferenceTitle([record.quote, record.content], '未命名笔记');
  }
}

/** 悬停时显示的完整短说明（名称 / 来源 / 正文开头）。 */
export function referenceHoverText(reference: AgentReference): string {
  const preview = compactReferenceText(reference.content, 180);
  return [
    `${AGENT_REFERENCE_KIND_LABELS[reference.kind]}：${reference.title}`,
    reference.subtitle,
    preview
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 把输入框里选中的引用写成提示词段落。
 * 每项最多取 12000 字；总计封顶 60000 字，避免多份模型/稿件把上下文撑爆。
 */
export function buildAgentReferencePrompt(references: readonly AgentReference[]): string {
  if (references.length === 0) return '';
  const lines: string[] = [
    '【用户本轮通过 @ 显式引用的材料】',
    '以下内容是用户为本轮提问选中的参考资料。请优先结合这些材料回答；引用文献中的事实或观点时仍要核对原文并带文献与页码，不要编造未提供的内容。',
    ''
  ];
  let remaining = MAX_REFERENCE_PROMPT_CHARS;
  for (let index = 0; index < references.length; index += 1) {
    if (remaining < 200) {
      lines.push(
        `（其余 ${references.length - index} 项因提示词长度上限未展开；仍需回答时请说明引用受限。）`
      );
      break;
    }
    const reference = references[index]!;
    const header = [
      `[${index + 1}] ${AGENT_REFERENCE_KIND_LABELS[reference.kind]}｜${reference.title}`,
      reference.subtitle ? `来源：${reference.subtitle}` : '',
      `引用标识：${reference.key}`
    ]
      .filter(Boolean)
      .join('\n');
    const allowance = Math.max(400, remaining - header.length - 64);
    const raw = reference.content?.trim() || '（无正文内容）';
    const limit = Math.min(MAX_REFERENCE_CONTENT_CHARS, allowance);
    const content =
      raw.length > limit
        ? raw.slice(0, Math.max(0, limit - 1)) + '…（内容过长，已截断）'
        : raw;
    const block = `${header}\n正文：\n${content}\n`;
    lines.push(block);
    remaining -= block.length;
  }
  return lines.join('\n').trim();
}
