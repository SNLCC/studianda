import type { StructureMapRow, StructureReportDetail } from '@studianda/shared';

/**
 * 建模链的纯逻辑：选样本、拼提示词、算指纹。
 *
 * 三条链（按类型建模 / 战术模型 / 提议）共用这里；模型调用与落库在 service.ts。
 * 提醒：样本必须来自**生效（ok）**的篇目——待审记录不能进建模样本，否则模型会把自己的
 * 初稿当成事实反复强化。
 */

/** 每篇样本最多带这么多原文（含五栏/评分），避免单篇吃掉整段预算。 */
const SAMPLE_CHARS = 1800;
/** 一次最多取这么多篇（同类型里按篇级评分降序）。 */
export const MAX_SAMPLES = 8;
/** 类型建模的最小样本数：一篇归纳不出"规律"，只会复述。 */
export const MIN_SAMPLES = 2;

export interface ModelSample {
  slug: string;
  title: string;
  authors: string;
  year: string;
  articleScore: number | null;
  tags: string[];
  /** 篇目 markdown（截断后）。 */
  text: string;
}

/** 把篇目声明过的原始类型按闭包映射解析成"当前类型"（永远单跳之后的值）。 */
export function currentTypeOf(report: Pick<StructureReportDetail, 'newType'>, map: StructureMapRow[]): string {
  const original = (report.newType ?? '').trim();
  if (!original) return '';
  const row = map.find((item) => item.original === original);
  return row?.current ?? original;
}

function rank(samples: StructureReportDetail[]): StructureReportDetail[] {
  return [...samples].sort((a, b) => (b.articleScore ?? 0) - (a.articleScore ?? 0));
}

function toSample(report: StructureReportDetail): ModelSample {
  return {
    slug: report.slug,
    title: report.title,
    authors: report.authors,
    year: report.year,
    articleScore: report.articleScore,
    tags: report.tags,
    text: report.content.slice(0, SAMPLE_CHARS)
  };
}

/** 按类型选样本：当前类型等于目标，且篇级评分不为空（没评分的样本会拉低归纳质量）。 */
export function selectTypeSamples(
  reports: StructureReportDetail[],
  map: StructureMapRow[],
  typeName: string
): ModelSample[] {
  const matched = reports.filter(
    (report) => report.status === 'ok' && currentTypeOf(report, map) === typeName
  );
  // 有评分的优先；没评分的在样本不足时也允许进来（否则新库永远建不了模型）。
  const scored = matched.filter((report) => report.articleScore !== null);
  const pool = scored.length >= MIN_SAMPLES ? scored : matched;
  return rank(pool).slice(0, MAX_SAMPLES).map(toSample);
}

/** 按标签选战术样本。 */
export function selectTagSamples(reports: StructureReportDetail[], tag: string): ModelSample[] {
  const matched = reports.filter((report) => report.status === 'ok' && report.tags.includes(tag));
  return rank(matched).slice(0, MAX_SAMPLES).map(toSample);
}

export const MODEL_SYSTEM = `# 写作模型归纳

你要从若干篇**同一类型**（或同一标签）的论文结构记录里，归纳出这个类型的写作规律。

## 输出要求

- 输出 Markdown 正文（不要 front matter、不要代码围栏）。
- 每一条规律写成三段式，且**必须可检验**：
  1. **位置**：这件事发生在论文的哪个位置（用样本自己的章节标题/编号，例如「3.2 研究方法」「讨论 第一段」）；同一类型的多个位置可以并列，但不要写成"方法论部分"这类笼统说法。
  2. **任务**：这个位置要完成的写作任务，一句话可判。
  3. **成功标准**：做到什么程度算完成，必须落在可观察的文本后果上（「先给反例再给自己的定义」），禁用"充分/深入/写好"这类不可判定表述。
- 每条规律后面附：**样本出处**（《题名》，作者 年份 · 位置）+ **一句原文引文**（逐字，8–200 字）+ **该篇评分**（没有评分就写"未评分"，不要编）。
- 统计口径单独写一行：本次归纳用了 N 篇样本、评分区间、以及"高频/低频"的依据（只统计高分样本的频率，不要与单篇事实混在一起）。
- 如果样本之间的写法**互相矛盾**，并列写出分歧并标注"待库主裁决"，**不要合并、不要取平均**。
- 不要补写样本里没有的规律；宁可少写。`;

export function buildModelUser(kind: 'type' | 'tactic', target: string, samples: ModelSample[]): string {
  const head =
    kind === 'type'
      ? `类型：${target}\n样本：${samples.length} 篇（按篇级评分降序）`
      : `标签：${target}\n样本：${samples.length} 篇（按篇级评分降序）`;
  const body = samples
    .map(
      (sample, index) =>
        `\n\n---\n## 样本 ${index + 1}：《${sample.title}》（${sample.authors || '佚名'}, ${sample.year || '年份不详'}）\n` +
        `- 篇级评分：${sample.articleScore ?? '未评分'}\n` +
        `- 标签：${sample.tags.join('、') || '（无）'}\n\n` +
        sample.text
    )
    .join('');
  return `${head}\n\n请基于以下样本归纳规律；只输出 Markdown 正文。${body}`;
}

/** 样本指纹：篇目 slug + 评分 + 标签，用来判断"样本变没变"（模型重跑是否值得）。 */
export function sampleFingerprint(samples: ModelSample[]): string {
  const parts = samples.map((sample) => `${sample.slug}:${sample.articleScore ?? '-'}:${sample.tags.join('/')}`);
  let hash = 0;
  const text = parts.join('|');
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) | 0;
  }
  return `fp${(hash >>> 0).toString(16)}`;
}

export const PROPOSAL_SYSTEM = `# 结构库提议（只提议，不裁决）

你是结构库的助手。你的输出只作为候选，最终由人裁决。

要求：
- 只输出一个 JSON 对象，不要代码围栏、不要解释文字。
- 不确定就说不确定（confidence 写 low），不要为了凑满结果而强行判断。`;

export function buildTagMergeProposalUser(pairs: Array<{ a: string; b: string; evidence: string }>): string {
  const list = pairs
    .map((pair, index) => `${index + 1}. 「${pair.a}」 vs 「${pair.b}」（${pair.evidence}）`)
    .join('\n');
  return `下面这些标签对来自共现入队，请判断每一对是不是「同一个概念的不同写法」。

输出：
{"suggestions":[{"a":"...","b":"...","same":true|false|"unknown","confidence":"high"|"medium"|"low","reason":"一句话"}]}

标签对：
${list}`;
}

export function buildTypeTargetProposalUser(
  name: string,
  candidateTypes: Array<{ name: string; definition: string }>
): string {
  const list = candidateTypes.map((type) => `- ${type.name}${type.definition ? '：' + type.definition : ''}`).join('\n');
  return `新类型候选「${name}」需要决定：并入现有某个类型，还是保留为新类型。

现有类型：
${list || '（空）'}

输出：
{"target":"现有类型名或空字符串","keep":true|false,"confidence":"high"|"medium"|"low","reason":"一句话"}`;
}

/**
 * 簇内分族：簇来自共现图的连通分量，模型只负责"分组并命名"，不负责决定哪些标签算一簇。
 */
export function buildPartitionProposalUser(tags: string[], papers: number): string {
  return `下面这些标签在同一批论文里共同出现（任意两个共现于 ${papers} 篇），请把它们分成若干「族」。
同族 = 在论文里承担相近的写作功能或指同一层面的对象；一族至少 2 个标签；分不进去的放进 unassigned。

标签：${tags.join('、')}

输出：
{"families":[{"name":"族名","tags":["标签1","标签2"],"reason":"一句话"}],"unassigned":["标签"],"confidence":"high"|"medium"|"low"}`;
}
