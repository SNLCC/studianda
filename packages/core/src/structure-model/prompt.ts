/**
 * 拆解提示词：**唯一来源**（服务端管线与 guide 不同源——guide 讲怎么取用，这里讲怎么拆）。
 *
 * 原则：
 * - 模板里不写会随库演化的清单（类型/标签是执行时读库快照拼进去的），否则库一改规则就漂；
 * - 输出契约与校验字段一一对应（改了这里必须同步 validate.ts）；
 * - 让模型直接引用 `[[bN]]` 块 id，不再让它猜 `§1.2` 这种编号——位置必须可机器核对。
 */

/** 固定方法论。改它等于改契约，同步 validate.ts 的规则号。 */
export const EXTRACTION_TEMPLATE = `# 论文结构拆解：方法论

你要做的不是总结论文内容，而是**记录这篇论文在写作上做了什么**：每个位置承担什么动作、对什么对象、为了什么目的，以及能证明这一点的原文。

## 红线
1. 只依据给定原文，不补外部知识，不猜作者意图。
2. 引文必须**逐字**摘录，8–200 字，且必须完整落在同一个块内；不得改写、拼接、跨块。
3. 每个位置必须引用原文中的块标记（如 \`[[b12]]\`）；块标记之外不要自造位置编号。
4. 识别不出时如实写「年份不详」「佚名」，不要编。
5. 判断与评分是你的判断，与原文引文分开：引文一栏只放原文。
6. 如果这篇文献篇幅过短、结构不成立（如摘要合集、书评、勘误），把 lowDecomposability 设为 true，其余字段可以省略——**不要硬凑**。

## 落格五栏
- **位置**：块 id + 该块所属章节标题（给人读）。
- **动作**：作者在这里做了什么（提出 / 界定 / 反驳 / 举例 / 归类 / 限定 / 过渡 / 小结…）。
- **对象**：动作作用于什么（概念、命题、他人观点、数据、案例…）。
- **目的**：为什么在这里做这件事（为后文铺路 / 排除替代解释 / 建立合法性…），一句话可判。
- **原文引文**：逐字摘录，能独立读出「这里在做什么」。

## 理解段
自由写作，回答三件事：这篇论文想解决什么、它的论证骨架是什么、它用什么方式让读者信。**写给三个月后的自己看**，不是摘要。

## 三层评分（1–10）
- **篇级（article）**：整篇作为「可复用范本」的价值，必须给。
- **节级（node）**：某一节写得好/差，必须挂该节的块。
- **段级（fragment）**：某一段特别值得学或特别勉强，必须挂该段的块。
三层独立，不互相推导；理由要落在可观察的文本后果上（「先给反例再给自己的定义，读者能自己对比」），不要写「写得好」「论证充分」。

## 涌现字段
- coreThesis：一句话说清核心论题（不是主题词）。
- sectionFunctions / paragraphFunctions：某节/某段的功能，挂块。
- sectionTitles：章节标题原文，挂块（用于和识别结果对齐）。
- openingClosing：开头怎么起、结尾怎么收。
- 新类型宣告：只有当这篇的组织方式无法归入任何现有类型时才提；给出定义、与现有类型的关系、依据。

## 输出
只输出一个 JSON 对象，不要代码围栏、不要解释文字。键值用**半角冒号**；字符串内部的引用用中文引号「」。`;

/** 执行时读库快照；P1 的类型/标签可能为空（空库也能拆，只是没有对齐参照）。 */
export interface LibrarySnapshot {
  types: Array<{ name: string; definition?: string }>;
  tags: string[];
  anchors: Array<{ id: string; textType: string; score: number }>;
}

/** 把库快照拼在方法论后面。快照为空时明确说「空库」，避免模型假装对齐。 */
export function buildSystemPrompt(snapshot: LibrarySnapshot): string {
  const types = snapshot.types.length > 0
    ? snapshot.types.map((type) => `- ${type.name}${type.definition ? '：' + type.definition : ''}`).join('\n')
    : '（空：还没有归并出的类型，本篇可以是第一个样本）';
  const tags = snapshot.tags.length > 0 ? snapshot.tags.join('、') : '（空）';
  const anchors = snapshot.anchors.length > 0
    ? snapshot.anchors.map((anchor) => `- ${anchor.id}（${anchor.textType}，${anchor.score} 分）`).join('\n')
    : '（空：还没有锚点样本）';
  return [
    EXTRACTION_TEMPLATE,
    '',
    '---',
    '# 结构库动态快照（执行时读取，禁止写回）',
    '',
    '## 现有类型（可供对齐；不要为了对齐而扭曲记录）',
    types,
    '',
    '## 现有标签',
    tags,
    '',
    '## 锚点样本（只给清单，不给全文）',
    anchors
  ].join('\n');
}

/** 输出契约：字段与 validate.ts 一一对应。 */
const CONTRACT = `只输出一个 JSON 对象，结构如下（键必须完全一致）：

{
  "meta": {
    "title": "题名（取原文）",
    "authors": "作者（多作者用、分隔；识别不出写佚名）",
    "year": "年份（识别不出写年份不详）",
    "venue": "期刊/出处（可空）",
    "boundary": "single | collection | volume_chapter",
    "lowDecomposability": false,
    "tags": [{"name": "标签", "action": "可空的处置动作"}],
    "toVerify": ["待人工核对的点"]
  },
  "understanding": "理解段（低可拆解度时可省略）",
  "slots": [
    {
      "cite": {"blockId": "b12", "hash": "该块的指纹，见原文标记"},
      "label": "所属章节标题（人读）",
      "action": "动作",
      "object": "对象",
      "purpose": "目的",
      "evidence": "原文逐字引文（8-200字，必须落在同一个块内）"
    }
  ],
  "emergent": {
    "coreThesis": "核心论题",
    "sectionTitles": [{"cite": {"blockId": "b3", "hash": "..."}, "title": "章节标题原文"}],
    "sectionFunctions": [{"cite": {"blockId": "b3", "hash": "..."}, "function": "本节功能"}],
    "paragraphFunctions": [{"cite": {"blockId": "b9", "hash": "..."}, "function": "本段功能"}],
    "openingClosing": "开头怎么起、结尾怎么收（可省略）",
    "skeleton": "论证骨架（可省略）"
  },
  "paragraphLogic": [{"cite": {"blockId": "b9", "hash": "..."}, "logic": "段内推进方式", "quote": "可空的短引文"}],
  "scores": [
    {"level": "article", "score": 7, "rationale": "可检验的理由"},
    {"level": "node", "target": {"blockId": "b3", "hash": "..."}, "score": 8, "rationale": "..."},
    {"level": "fragment", "target": {"blockId": "b9", "hash": "..."}, "score": 3, "rationale": "..."}
  ],
  "newTypeProposal": {"name": "候选类型名", "definition": "定义", "relation": "与现有类型的关系", "basis": "依据"} 或 null
}`;

/**
 * 组装 user 消息。
 * `chunkLabel` 非空时是分块调用：只处理这一节，understanding / article 级评分交给汇总阶段。
 */
export function buildUserPrompt(options: {
  documentTitle: string;
  text: string;
  chunkLabel?: string;
  chunkIndex?: number;
  chunkTotal?: number;
}): string {
  const scope = options.chunkLabel
    ? `本次只处理其中一节：「${options.chunkLabel}」（第 ${(options.chunkIndex ?? 0) + 1}/${options.chunkTotal ?? 1} 段）。` +
      '只产出本节的 slots / sectionFunctions / paragraphFunctions / sectionTitles / paragraphLogic / fragment 与 node 级评分；' +
      'meta 里只填你能确认的题录，understanding 与 article 级评分留空（汇总阶段再写）。'
    : '本次处理全文。';
  return [
    CONTRACT,
    '',
    `文献题名：${options.documentTitle}`,
    scope,
    '',
    '原文（每块以 [[块id|指纹]] 开头，下一行是块文字）：',
    '【原文开始】',
    options.text,
    '【原文结束】'
  ].join('\n');
}
