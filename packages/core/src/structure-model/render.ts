import type { ExtractionPayload, PendingReport } from './types.js';

/**
 * 把校验过的拆解写成篇目 markdown。
 *
 * 两个硬约束：
 * - **front matter 是机器的索引**（简单 key: value，解析器在 store/structure.ts），正文给人读；
 * - **AI 生成的必须有显式标识**：正文顶部一段声明写清模型、日期、来源与「引文是原文摘录」，
 *   再配合 `origin: agent` 与后续导出时注入的 `<meta name="AIGC">`。
 */

/** 单行化：front matter 只支持单行值，换行会破坏解析。 */
function oneLine(value: string | undefined): string {
  return (value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/** front matter 的数组值不能含逗号（解析器按逗号切）。 */
function tagList(tags: Array<{ name: string }> | undefined): string {
  const names = (tags ?? [])
    .map((tag) => oneLine(tag.name).replace(/[,[\]]/g, '·'))
    .filter(Boolean);
  return `[${names.join(', ')}]`;
}

function cell(value: string | undefined): string {
  // 表格里只转义竖线与换行；引文不做反斜杠转义（逐字比对依赖原文）。
  return oneLine(value).replace(/\|/g, '\\|');
}

function renderSlots(payload: ExtractionPayload): string {
  const rows = payload.slots.map((slot, index) => {
    const position = cell(slot.label) || `块 ${cell(slot.cite.blockId)}`;
    return `| ${index + 1} | ${position} | ${cell(slot.action)} | ${cell(slot.object)} | ${cell(slot.purpose)} | ${cell(slot.evidence)} |`;
  });
  return [
    '| # | 位置 | 动作 | 对象 | 目的 | 原文引文 |',
    '|---|---|---|---|---|---|',
    ...rows
  ].join('\n');
}

function renderScores(payload: ExtractionPayload): string {
  const rows = payload.scores.map((score) => {
    const target = score.target ? cell(score.target.blockId) : '—';
    return `| ${score.level} | ${target} | ${score.score} | ${cell(score.rationale)} |`;
  });
  return ['| 层级 | 位置 | 分数 | 理由 |', '|---|---|---|---|', ...rows].join('\n');
}

export function renderReport(pending: PendingReport): string {
  const { payload } = pending;
  const tags = (payload.meta.tags ?? []).map((tag) => tag.name).filter(Boolean);
  const frontMatter = [
    '---',
    `slug: ${oneLine(pending.slug)}`,
    `documentId: ${oneLine(pending.documentId)}`,
    `title: ${oneLine(payload.meta.title)}`,
    `authors: ${oneLine(payload.meta.authors)}`,
    `year: ${oneLine(payload.meta.year)}`,
    `venue: ${oneLine(payload.meta.venue)}`,
    `boundary: ${payload.meta.boundary}`,
    `status: ${pending.status}`,
    `lowDecomposability: ${payload.meta.lowDecomposability ? 'true' : 'false'}`,
    `articleScore: ${payload.scores.find((score) => score.level === 'article')?.score ?? ''}`,
    `slotCount: ${payload.slots.length}`,
    `revision: ${oneLine(pending.revision)}`,
    `parserVersion: ${oneLine(pending.parserVersion)}`,
    `origin: ${pending.origin}`,
    `agentName: ${oneLine(pending.agentName)}`,
    `generatedOn: ${oneLine(pending.generatedOn)}`,
    `model: ${oneLine(pending.model)}`,
    `tags: ${tagList(payload.meta.tags)}`,
    `newType: ${oneLine(payload.newTypeProposal?.name)}`,
    'ai: true',
    '---'
  ].join('\n');

  const banner =
    '> **AI 生成内容**：本篇结构记录由模型拆解生成（模型 `' +
    oneLine(pending.model) +
    '`；日期 ' +
    oneLine(pending.generatedOn) +
    '；来源 ' +
    (pending.origin === 'agent' ? `agent「${oneLine(pending.agentName)}」` : '页面手动') +
    '）。表中的「原文引文」是他人原文的逐字摘录，未改写；分析与评分由模型给出，未经人工确认时状态为待审。';

  const sections: string[] = [
    frontMatter,
    '',
    banner,
    '',
    `# ${oneLine(payload.meta.title)}（${oneLine(payload.meta.authors)}, ${oneLine(payload.meta.year)}）`,
    '',
    '## 0. 元信息',
    '',
    `- 篇级边界：${payload.meta.boundary}`,
    `- 低可拆解度：${payload.meta.lowDecomposability ? '是（理解段 / 落格段 / 评分豁免）' : '否'}`,
    `- 标签：${tags.length > 0 ? tags.join('、') : '（无）'}`,
    `- 待核：${(payload.meta.toVerify ?? []).length > 0 ? (payload.meta.toVerify ?? []).join('；') : '（无）'}`,
    '',
    '## 1. 理解段',
    '',
    payload.meta.lowDecomposability ? '（本篇篇幅/结构不足以拆解，按低可拆解度处理。）' : oneLine(payload.understanding) || '（空）',
    '',
    '## 2. 落格段',
    '',
    '### 2.1 五栏',
    '',
    payload.meta.lowDecomposability ? '（低可拆解度，无落格。）' : renderSlots(payload),
    '',
    '### 2.2 涌现',
    '',
    `- 核心论题：${oneLine(payload.emergent.coreThesis) || '（空）'}`,
    `- 章节标题：${(payload.emergent.sectionTitles ?? []).map((item) => oneLine(item.title)).join(' / ') || '（无）'}`,
    `- 开头结尾策略：${Array.isArray(payload.emergent.openingClosing) ? payload.emergent.openingClosing.join('；') : oneLine(payload.emergent.openingClosing) || '（无）'}`,
    '',
    '### 2.3 三层评分',
    '',
    payload.meta.lowDecomposability ? '（低可拆解度，无评分。）' : renderScores(payload),
    ''
  ];

  if (payload.newTypeProposal && oneLine(payload.newTypeProposal.name)) {
    sections.push(
      '### 2.5 新类型宣告（候选，待库主裁决）',
      '',
      `- 类型名：${oneLine(payload.newTypeProposal.name)}`,
      `- 定义：${oneLine(payload.newTypeProposal.definition)}`,
      `- 与现有类型的关系：${oneLine(payload.newTypeProposal.relation)}`,
      `- 依据：${oneLine(payload.newTypeProposal.basis)}`,
      ''
    );
  }

  // 机器锚点：表格里放块 id 会污染人读内容，改成正文末尾的一段注释——
  // 它让"写作/结构库 → 原文页"的回跳成为可能（blockId + 页码），
  // 同时不参与渲染、不影响 markdown 阅读。
  const anchors = payload.slots
    .map((slot, index) => {
      const blockId = slot.cite?.blockId ?? '';
      const page = pending.anchorPages?.[blockId];
      return {
        slot: index + 1,
        blockId,
        hash: slot.cite?.hash ?? '',
        ...(typeof page === 'number' ? { page } : {})
      };
    })
    .filter((anchor) => anchor.blockId);
  const machine = anchors.length > 0 ? `\n<!-- structure-anchors: ${JSON.stringify(anchors)} -->\n` : '';

  return sections.join('\n') + machine;
}

/** 从标题/作者/年份生成稳定 slug；只留字母数字汉字与连字符。 */
export function slugify(title: string, authors: string, year: string): string {
  const firstAuthor = oneLine(authors).split(/[、,，;；\s]/).filter(Boolean)[0] ?? '';
  const parts = [title, firstAuthor, year].map((part) => oneLine(part));
  const joined = parts.filter(Boolean).join('-');
  const cleaned = joined
    .replace(/[^\p{L}\p{N}-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned.slice(0, 80) || 'untitled';
}
