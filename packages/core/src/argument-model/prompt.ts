/**
 * 论证建模 P1（探索性最小切片）：抽取提示词与输出契约。
 *
 * 口径沿用已归档的 P0 标注手册 v0 的简化版（现状与验证边界见 dev-notes/roadmap/ROADMAP.md §2.2）：
 * - 只标主干论证（4–12 个环节优先；短文可更少）；
 * - 每一步必须挂原文块锚点（blockId + hash）与逐字引文（8–200 字、同一块内），不得改写/拼接；
 * - 命题转述、挂接、分面是标注而非原文；不确定允许留空/未识别；不作论证有效性判定；
 * - 输出 JSON 必须可被程序校验；校验不过的步骤在服务端丢弃并记录，不写入假锚点。
 *
 * P1 v2：长文由服务端按原文块确定性分段、超大单块二次切块后逐段调用；
 * 本文件负责单段提示词与契约（分段规划见 chunking.ts，跨段保守去重合并与覆盖报告见 merge.ts）。
 * 仍是内部探索性实现，不宣称达到试点可靠性门槛。
 */

import { isUsableArgumentBlockKind, normalizeArgumentBlockText } from './chunking.js';

export const ARGUMENT_PROMPT_VERSION = 'argument-p1-v2-chunked';

export const ARGUMENT_SYSTEM = `# 论证拆解（P1 探索性最小切片）

你是论证标注者。你的任务不是总结论文内容，而是标出这篇论文的**主干论证**，供作者以后回看原文核对；每一条都必须能回到原文。

## 红线
1. 只依据给定原文；不要补外部知识、不要猜作者意图；不确定就留空或写“未识别”。
2. 每个环节（step）至少一个原文锚点：blockId 用原文标记里的 [[bN|hash]]，hash 原样抄；引文必须在对应块内**逐字**出现（8–200 字、不跨块、不改标点、不省略）。
3. 只标主干：4–12 个环节为宜；篇幅短或论证简单的论文可少于 4 个，不要为凑数硬造。
4. 命题转述、挂接、分面是标注（不是原文）；不得把推断写成原文引文。`+"`stated`"+` / `+"`inferred`"+` 要如实。
5. 不评判观点真假，不做有效性/谬误判定；镜片只按实际可见内容记录，没有就 null。
6. 输出只一个 JSON 对象，不要代码围栏或解释文字；字符串内引用用「」。

## 输出结构（键名必须一致）
{
  "paperSummary": "两句话：这篇在论证什么、主干怎么展开（标注者的话，不是原文）",
  "questions": [{"id":"q1","text":"这篇回应的核心问题","basis":"inferred"}],
  "propositions": [
    {"id":"p01","statement":"核心论题/子命题的规范转述","role":"core_thesis|intermediate_conclusion|opposing_view|definition|normative_thesis","basis":"stated|inferred","targetKind":"概念或定义主张/因果主张/规范或评价主张/解释性主张/…","anchors":[{"blockId":"b3","hash":"…","quote":"…逐字引文…"}]}
  ],
  "materials": [
    {"id":"m01","label":"材料/依据的简短说明","kindFree":"数据/案例/文本/定义/先前研究/理论论证…","basis":"stated|inferred","anchor":{"blockId":"b3","hash":"…","quote":"…"}}
  ],
  "steps": [
    {
      "id":"s01",
      "anchors":[{"blockId":"b3","hash":"…","quote":"…逐字引文…"}],
      "summary":"这一步在论证中做什么（自己的话）",
      "targets":[{"propositionId":"p01","stance":"establish|attack|qualify|clarify|other","basis":"stated|inferred","label":"自由标签"}],
      "question":"q1 或 null",
      "buildsOn":[{"stepId":"s00 可省","propositionId":"可省","text":"可省","basis":"inferred","label":"承接什么"}],
      "offers":[{"materialId":"m01 可省","text":"可省","basis":"stated","label":"提供了什么依据"}],
      "qualifier":[{"text":"限定/让步条件","basis":"stated|inferred"}],
      "addresses":[{"text":"它回应的质疑或对立观点","basis":"stated|inferred"}],
      "facets":{"dialecticalFunction":["从下方候选或自定义"],"inferenceForm":["…"],"materialKind":["…"],"targetKind":["…"],"notes":"可空"},
      "lenses":{"formal":null或{…},"pragma":null或{…},"dialecticalLogic":null或{…}}
    }
  ]
}

## 候选词（可自由补充、可多项；写“未识别”也允许）
- 论辩功能 dialecticalFunction：确立立场并承担举证 / 澄清概念或标准 / 给出理由或依据 / 让步或承认合理处 / 回应反例或竞争解释 / 限定适用范围 / 指出对方缺陷 / 综合收束 / 其他自由文本 / 未识别
- 推理形式 inferenceForm：演绎 / 归纳概括 / 因果推断 / 类比 / 例证 / 援引权威 / 概念分析或定义 / 反例或归谬 / 最佳解释 / 谱系或历史论证 / 其他自由文本 / 未识别
- 材料类型 materialKind：经验数据 / 案例 / 文本或档案 / 先前研究或理论 / 定义 / 公式或证明 / 思想实验 / 理论论证 / 其他自由文本 / 未识别
- 目标类型 targetKind：因果主张 / 概念或定义主张 / 规范或评价主张 / 解释性主张 / 方法正当性 / 分类或边界主张 / 其他自由文本 / 未识别

## 镜片（三副均开启，均为可选记录；没有内容就 null，不要硬编）
- formal（形式逻辑）：仅在可较忠实地整理为前提—结论时记录：{"premises":[{"text":"…","source":"stated|reconstructed","rationale":"若为还原前提的理由"}],"conclusion":"…","rule":"推理形式","validity":"valid|invalid|indeterminate|notFormalizable","notes":"…"}。还原前提必须标 reconstructed，不冒充原文。
- pragma（语用辩证法）：{"commitment":"这一步维护/挑战的立场","burden":"承担的举证责任","expectedChallenge":"预期质疑","criticalQuestions":["…"],"notes":"…"}，可省略字段。
- dialecticalLogic（辩证逻辑，方法论策略视角）：{"strategy":"自由文本，如 对立面的统一/矛盾分析/扬弃/……","basisText":"依据","note":"…"}；仅确有可描述策略时记，不作真值判定。

## 输出精简（防截断）
- 总输出尽量控制在 12000 字以内：summary/label/notes 每条不超过 60 字；materials、criticalQuestions、failureModes 各最多 5 条。
- 可省略空数组字段（buildsOn/offers/qualifier/addresses/uncertainty 为空时可完全不写）；不要复述原文长段，引文只保留 8–200 字的关键片段。
- JSON 必须完整闭合；宁可少写一个次要环节，也不要输出被截断的半个对象。

## 结构一致性自检（真实模型试用后加严，输出前逐条核对）
- 锚点 blockId 必须填**引文实际所在的那一块**（看紧挨引文的 [[bN|hash]] 标记）；不要把 b12 的句子标成 b7，也不要凭印象猜 hash（服务端会以真实块为准）。
- anchors.quote 必须是该块中连续的原文逐字片段（8–200 字），不要改写、不要拼接、不要带块标记；OCR 缺标点/空格由服务端归一匹配。
- facets 的 dialecticalFunction / inferenceForm / materialKind / targetKind **必须是字符串数组**，只有一个值时也写 ["…"]。
- 形式逻辑/语用/辩证透镜**只能写在各 step 的 lenses 对象内**（formal / pragma / dialecticalLogic）；不要把 pragma 或 formal 放到 step 顶层。
- 每篇通常提取 4–12 个主干环节；不要只输出 1–2 个（原文确实是极短论证除外）。每个 step 至少含 1 个有效锚点、summary、targets；targets 只能引用已定义的命题 id。
- 输出前自查：steps 非空且每个 step 至少 1 个合法锚点，JSON 完整闭合。若篇幅不够，优先保留主干环节，宁缺毋滥。`;

export interface ArgumentBlockForPrompt {
  id: string;
  hash: string;
  page: number;
  kind: string;
  text: string;
}

/**
 * 把文献块拼成带 [[bN|hash]] 标记的原文输入。
 * 服务端分段抽取时，每段只传入本段块并把 maxChars 设为足以容纳整段；
 * 若直接以较小 maxChars 调用本函数，仍保留旧的截断提示（单次直接调用的保护，不是分段覆盖路径）。
 */
export function buildArgumentUser(options: {
  title: string;
  blocks: ArgumentBlockForPrompt[];
  maxChars?: number;
  segment?: { index: number; total: number };
  /** 上一段末尾若干步骤摘要（仅避免重复/衔接参考，不是原文证据）。首段/无上一段时不传。 */
  previousSteps?: ReadonlyArray<{ summary: string }>;
}): { user: string; usedBlocks: number; truncated: boolean } {
  const maxChars = options.maxChars ?? 36000;
  const lines: string[] = [];
  let used = 0;
  let count = 0;
  let truncated = false;
  for (const block of options.blocks) {
    if (!isUsableArgumentBlockKind(block.kind)) continue;
    const text = normalizeArgumentBlockText(block.text);
    if (!text) continue;
    const piece = `[[${block.id}|${block.hash}]]\n${text}`;
    if (used + piece.length > maxChars) {
      truncated = true;
      break;
    }
    lines.push(piece);
    used += piece.length + 1;
    count += 1;
  }
  const segmentLabel =
    options.segment && options.segment.total > 1
      ? `（原文分段 ${options.segment.index}/${options.segment.total}；本次只提供该段，不含其他段）`
      : '';
  const previousSummaries = (options.previousSteps ?? [])
    .map((step) => normalizeArgumentBlockText(step.summary))
    .filter(Boolean)
    .slice(-3);
  const previousHint =
    previousSummaries.length > 0
      ? [
          '【上一段末尾步骤摘要（仅作避免重复与衔接参考，不是原文证据）】',
          ...previousSummaries.map((summary, index) => `- 参考 ${index + 1}：${summary.slice(0, 160)}`),
          '以上只是上一段模型标注摘要：不得当作原文引用或填入 anchors，不得引用上一段原文块或编造跨段锚点/跨段 stepId；本段只标当前给出的原文块。'
        ]
      : [];
  const user = [
    `文献题名：${options.title}${segmentLabel}`,
    ...previousHint,
    '原文（每个块以 [[blockId|hash]] 开头，下一行是块文字；块可能来自 OCR，含噪声；引文必须逐字取自单块）：',
    '【原文开始】',
    lines.join('\n'),
    '【原文结束】',
    truncated ? '（注意：原文较长，已截到预算上限；只标注已给出的部分。）' : ''
  ].filter(Boolean).join('\n');
  return { user, usedBlocks: count, truncated };
}

/**
 * 分段抽取系统提示：仍以完整 ARGUMENT_SYSTEM 为主，仅在多段时追加边界说明，
 * 防止模型把当前段当作全文、推测其他段或编造跨段衔接；并说明 user 中上一段摘要只供去重参考。
 */
export function buildArgumentSegmentSystem(chunkIndex: number, chunkCount: number): string {
  if (chunkCount <= 1) return ARGUMENT_SYSTEM;
  return `${ARGUMENT_SYSTEM}

## 分段抽取说明（本次只读第 ${chunkIndex}/${chunkCount} 段）
- 本轮只提供原文按原文块顺序切分的一个连续片段，不是全文；只标注当前片段里实际给出的内容，不要根据段号推测、补写或概括其他段/全文，也不要编造跨段衔接或未给出的引文。
- 当前段若确实缺少前后文，只标注本段能支持的环节；不要为凑“全文主干”硬造结论。其余片段和跨段合并由服务端/人工审阅处理。
- 用户消息可能附带“上一段末尾步骤摘要”，仅用于避免重复标注/提示同篇衔接参考；它不是原文证据，不得填入 anchors、不得引用上一段块或据此编造跨段 buildsOn/stepId。
- 仍按上面的输出结构只返回一个 JSON；p/m/q/s 等 id 会在本段净化后由服务端全局重编号，段内引用必须指向本段已输出的对象。`;
}

export const ARGUMENT_CLUSTER_INDUCT_SYSTEM = `# 论证类型簇归纳（P2 探索性）

你是论证建模助手。请只依据用户给出的**已审阅论证环节**，归纳跨文献可复用的「环节类型簇」；你的输出是候选，最终由人裁决。

## 规则
1. 只能引用给出的实例（documentId + stepId）；不得虚构实例或文献；每个候选簇至少来自 2 篇不同文献的 2 个以上环节。
2. 簇名描述“在论证中干什么”的功能，不用主题词/具体观点命名。写清定义、纳入标准、排除标准（与相邻簇的区别）。
3. profile 四个分面参考原文分面，但可归纳为更一般的自由文本数组；允许留空。另在 profile.criticalQuestions 写 1–4 条语用辩证法的批评性问题：面对这类环节时，可追问其依据/隐含前提/范围/竞争解释/反例，不要写成真伪判定；没有就空数组。
4. 宁缺毋滥：找不到跨文献复现的簇就少给或不给；不要为凑数合并异质步骤。
5. 只输出一个 JSON 对象，无代码围栏、无解释：
{"clusters":[{"name":"…","definition":"…","inclusion":"…","exclusion":"…","profile":{"dialecticalFunction":["…"],"inferenceForm":["…"],"materialKind":["…"],"targetKind":["…"],"criticalQuestions":["…"]},"members":[{"documentId":"…","stepId":"…"}]}]}
`;

export interface ReviewedStepForInduct {
  documentId: string;
  stepId: string;
  paperTitle: string;
  summary: string;
  anchorQuote: string;
  anchorPage?: number;
  facets: {
    dialecticalFunction: string[];
    inferenceForm: string[];
    materialKind: string[];
    targetKind: string[];
    notes?: string;
  };
}

export function buildClusterInductUser(steps: ReviewedStepForInduct[]): string {
  const lines = steps.map(
    (step) =>
      `- ${step.documentId} | ${step.stepId} | 《${step.paperTitle}》 | ${step.summary} | 论辩功能:${step.facets.dialecticalFunction.join('/')} | 推理形式:${step.facets.inferenceForm.join('/')} | 材料:${step.facets.materialKind.join('/')} | 目标:${step.facets.targetKind.join('/')}`
  );
  return [
    `以下是从已审阅论证记录中取出的 ${steps.length} 个已审阅环节（格式：documentId | stepId | 题名 | 摘要 | 分面）：`,
    lines.join('\n'),
    '请归纳候选环节类型簇，只输出 JSON。'
  ].join('\n');
}

export const ARGUMENT_ROUTE_INDUCT_SYSTEM = `# 论证路线归纳（P3 探索性）

你是论证建模助手。请只依据给定的**已受控环节类型簇**及其成员实例，提出「论证路线」候选：一类问题可以怎样被论证的有序环节组合。输出是候选，最终由人审阅发布；不得虚构簇或实例。

## 规则
1. 节点只能引用给出的受控簇 id；每条路线至少 2 个节点、至少 1 条边；边 from/to 必须是节点 id。
2. 边语义 groupType 用 SEQ（先后）/ AND（需同时）/ OR（可选路径）之一；没有明确依据时写 SEQ，不要硬凑 AND/OR。不要输出环。
3. 只提出有多个已受控簇/实例支撑、可复用的路线；宁缺毋滥；找不到就不给。
4. 写清：入口问题类型 questionType、目标类型 targetType、适用条件 conditions、作者需自备材料 materials、必须回应的批评性问题 criticalQuestions、常见失效 failureModes、定义 definition。
5. 只输出 JSON，无代码围栏、无解释：
{"routes":[{"name":"…","definition":"…","questionType":"…","targetType":"…","scope":"…","nodes":[{"id":"n1","clusterId":"给出的簇 id","label":"…","role":"…"}],"edges":[{"from":"n1","to":"n2","label":"…","groupType":"SEQ"}],"materials":["…"],"criticalQuestions":["…"],"failureModes":["…"],"conditions":["…"]}]}
`;

/** 供路线归纳的受控簇输入（只读已受控簇；P3 不读取候选簇）。 */
export interface ReviewedClusterForRoute {
  id: string;
  name: string;
  definition: string;
  inclusion?: string;
  exclusion?: string;
  profile?: unknown;
  members: Array<{ documentId: string; stepId: string; paperTitle?: string; stepSummary?: string }>;
}

export function buildRouteInductUser(clusters: ReviewedClusterForRoute[]): string {
  const sections = clusters.map((cluster) => {
    const members = cluster.members
      .map((member) => `  - ${member.documentId} / ${member.stepId}《${member.paperTitle ?? ''}》：${member.stepSummary ?? ''}`)
      .join('\n');
    return [
      `### 簇 ${cluster.id}：${cluster.name}`,
      `定义：${cluster.definition}`,
      cluster.inclusion ? `纳入：${cluster.inclusion}` : '',
      cluster.exclusion ? `排除：${cluster.exclusion}` : '',
      `分面：${JSON.stringify(cluster.profile ?? {})}`,
      `成员实例（${cluster.members.length}）：`,
      members
    ]
      .filter(Boolean)
      .join('\n');
  });
  return [`以下是 ${clusters.length} 个已受控的环节类型簇：`, sections.join('\n\n'), '请仅基于这些受控簇归纳候选论证路线，只输出 JSON。'].join('\n');
}
