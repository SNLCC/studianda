import type {
  ArgumentAnchor,
  ArgumentFacets,
  ArgumentMaterial,
  ArgumentProposition,
  ArgumentQuestion,
  ArgumentRecord,
  ArgumentStep,
  ArgumentTargetLink,
  DocumentBlocks
} from '@studianda/shared';

/**
 * 论证记录的服务端校验与模型输出净化（P1）。
 *
 * 两类校验分开：
 * 1) `sanitizeGeneratedRecord`：把模型 JSON 变成可保存记录——丢弃锚点无效的步骤/材料/引文并记录 issue；
 *    不允许把无效锚点写进库（模型幻觉不落盘）。
 * 2) `validateRecordAgainstBlocks`：保存页面编辑时校验引用完整性；有 issue 则路由拒绝写入。
 *
 * 两条原则：引文是事实（必须逐字同块且 8–200 字）；转述/挂接/分面是注释（可为推断，未识别允许）。
 */

export interface ArgumentIssue {
  path: string;
  message: string;
}

type BlockLike = DocumentBlocks['blocks'][number];
export type BlockIndex = Map<string, BlockLike>;

export function indexBlocks(blocks: DocumentBlocks): BlockIndex {
  return new Map(blocks.blocks.map((block) => [block.id, block]));
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 在块原文中定位引文：先按逐字子串；若因 OCR 缺失标点/控制字符或空白差异匹配失败，
 * 则按“只保留字母、数字与汉字”的紧凑序列匹配（不改变任何实词/词序），并返回块原文中对应的精确片段。
 * 存库/展示的永远是块原文的逐字子串（非模型改写文本），以兼容 OCR 噪声且不放松语义逐字约束。
 */
function locateVerbatimQuote(blockText: string, quote: string): string | null {
  if (quote.length >= 8 && quote.length <= 200 && blockText.includes(quote)) return quote;
  const compact = (text: string): { out: string; map: number[] } => {
    let out = '';
    const map: number[] = [];
    for (let index = 0; index < text.length; index += 1) {
      const ch = text[index]!;
      if (!/[\p{L}\p{N}]/u.test(ch)) continue;
      out += ch;
      map.push(index);
    }
    return { out, map };
  };
  const block = compact(blockText);
  const target = compact(quote);
  // 紧凑序列不少于 8 个字，避免仅标点/极短片段被误认；原文对应片段仍须 8–200 字。
  if (target.out.length < 8) return null;
  const at = block.out.indexOf(target.out);
  if (at < 0) return null;
  const start = block.map[at]!;
  const end = block.map[at + target.out.length - 1]!;
  const raw = blockText.slice(start, end + 1);
  return raw.length >= 8 && raw.length <= 200 ? raw : null;
}

function checkAnchor(
  raw: unknown,
  blocks: BlockIndex,
  path: string,
  issues: ArgumentIssue[],
  strictHash = true
): ArgumentAnchor | null {
  if (!isRecord(raw)) {
    issues.push({ path, message: '锚点不是对象' });
    return null;
  }
  const blockId = str(raw.blockId);
  let block = blocks.get(blockId);
  if (!block && strictHash) {
    issues.push({ path, message: `锚点块不存在：${blockId || '（空）'}` });
    return null;
  }
  const rawHash = str(raw.hash);
  if (block && rawHash && rawHash !== block.hash && strictHash) {
    issues.push({ path, message: `锚点 hash 与当前原文块不一致：${blockId}` });
    return null;
  }
  const rawQuote = typeof raw.quote === 'string' ? raw.quote : '';
  let resolved = block ? locateVerbatimQuote(block.text, rawQuote) : null;
  // 真实模型试用：pro 把 b12 的句子误标为 b7（引文真实存在，只是块归属错）。
  // 仅对“生成输出”做确定性跨块纠正：若所标块找不到而引文在另一块唯一逐字定位，则改挂到真实块并记录 issue。
  // 人工编辑保存（strictHash）不做此纠正，归错仍会被拒绝。
  if (!resolved && !strictHash && rawQuote.length >= 8 && rawQuote.length <= 200) {
    const hits: Array<{ block: BlockLike; quote: string }> = [];
    for (const candidate of blocks.values()) {
      if (block && candidate.id === block.id) continue;
      const quote = locateVerbatimQuote(candidate.text, rawQuote);
      if (quote) hits.push({ block: candidate, quote });
    }
    if (hits.length === 1) {
      const hit = hits[0]!;
      issues.push({ path, message: `锚点块归属已纠正：${blockId || '（空）'} → ${hit.block.id}（以引文实际所在块为准）` });
      block = hit.block;
      resolved = hit.quote;
    } else if (hits.length > 1) {
      issues.push({
        path,
        message: `引文在所述块 ${blockId || '（空）'} 中未找到，且在其它 ${hits.length} 个块中重复出现，无法确定归属；已丢弃`
      });
      return null;
    }
  }
  if (!resolved) {
    if (rawQuote.length < 8 || rawQuote.length > 200) {
      issues.push({ path, message: `引文长度须 8–200 字（当前 ${rawQuote.length}）：${blockId}` });
      return null;
    }
    issues.push({
      path,
      message: block
        ? `引文不是该块原文的逐字子串（OCR 空白/标点归一后仍不匹配）：${blockId}`
        : `锚点块不存在：${blockId || '（空）'}`
    });
    return null;
  }
  return { blockId: block!.id, hash: block!.hash, page: block!.page, quote: resolved };
}

function checkAnchors(
  raw: unknown,
  blocks: BlockIndex,
  path: string,
  issues: ArgumentIssue[],
  strictHash = true
): ArgumentAnchor[] {
  const out: ArgumentAnchor[] = [];
  for (const [index, item] of arr(raw).entries()) {
    const anchor = checkAnchor(item, blocks, `${path}[${index}]`, issues, strictHash);
    if (anchor) out.push(anchor);
  }
  return out;
}

function stringList(value: unknown): string[] {
  // 真实模型试用：部分模型把分面值输出为单个字符串而非数组；这里兼容为单元素数组（不丢标注）。
  const raw = typeof value === 'string' ? [value] : arr(value);
  return raw
    .map((item) => str(item))
    .filter(Boolean);
}

function normalizeFacets(raw: unknown): ArgumentFacets {
  const source = isRecord(raw) ? raw : {};
  const pick = (key: string): string[] => {
    const list = stringList(source[key]);
    return list.length > 0 ? list : ['未识别'];
  };
  const notes = str(source.notes);
  return {
    dialecticalFunction: pick('dialecticalFunction'),
    inferenceForm: pick('inferenceForm'),
    materialKind: pick('materialKind'),
    targetKind: pick('targetKind'),
    ...(notes ? { notes } : {})
  };
}

function normalizeLenses(raw: unknown, step?: Record<string, unknown>): ArgumentStep['lenses'] {
  // 真实模型试用：pro 曾把 pragma 写在 step 顶层而不是 lenses 内；两边都接住，避免丢透镜信息。
  const source = isRecord(raw) ? raw : {};
  const pickLens = (key: 'formal' | 'pragma' | 'dialecticalLogic'): Record<string, unknown> | null => {
    if (isRecord(source[key])) return source[key];
    if (step && isRecord(step[key])) return step[key];
    return null;
  };
  const out: NonNullable<ArgumentStep['lenses']> = {
    formal: pickLens('formal'),
    pragma: pickLens('pragma'),
    dialecticalLogic: pickLens('dialecticalLogic')
  };
  if (Array.isArray(source.lensConflicts) && source.lensConflicts.length > 0) out.lensConflicts = source.lensConflicts;
  return out;
}

/**
 * 把模型输出净化成候选记录。id 统一重排：pNN / mNN / qNN / sNN。
 * 长文分段时每段单独调用本函数，编号只在本段内有效；跨段合并时由 mergeArgumentSegments 全局重映射。
 * 传入的 blocks 应为本段所包含的原文块（防止某段锚定到其他段/全文块）。
 * 若没有任何可用环节，抛出错误（由调用方转任务失败），不写空壳。
 */
export function sanitizeGeneratedRecord(options: {
  raw: unknown;
  documentId: string;
  title: string;
  blocks: DocumentBlocks;
  model: string;
  promptVersion: string;
  scope?: string;
}): { record: ArgumentRecord; issues: ArgumentIssue[] } {
  const { raw, blocks } = options;
  const blockIndex = indexBlocks(blocks);
  const issues: ArgumentIssue[] = [];
  const source = isRecord(raw) ? raw : {};

  // 命题
  const propIdMap = new Map<string, string>();
  const propositions: ArgumentProposition[] = [];
  arr(source.propositions).forEach((item, index) => {
    if (!isRecord(item)) return;
    const statement = str(item.statement);
    if (!statement) {
      issues.push({ path: `propositions[${index}]`, message: '命题缺少 statement' });
      return;
    }
    const id = `p${String(propositions.length + 1).padStart(2, '0')}`;
    const oldId = str(item.id);
    if (oldId) propIdMap.set(oldId, id);
    const anchors = checkAnchors(item.anchors, blockIndex, `propositions[${index}].anchors`, issues, false);
    const role = str(item.role);
    const basis = str(item.basis) === 'stated' ? 'stated' : 'inferred';
    const targetKind = str(item.targetKind);
    propositions.push({
      id,
      statement,
      ...(role ? { role } : {}),
      basis,
      anchors,
      ...(targetKind ? { targetKind } : {})
    });
  });

  // 材料
  const materialIdMap = new Map<string, string>();
  const materials: ArgumentMaterial[] = [];
  arr(source.materials).forEach((item, index) => {
    if (!isRecord(item)) return;
    const label = str(item.label);
    if (!label) return;
    const anchor = checkAnchor(item.anchor, blockIndex, `materials[${index}].anchor`, issues, false);
    if (!anchor) return;
    const id = `m${String(materials.length + 1).padStart(2, '0')}`;
    const oldId = str(item.id);
    if (oldId) materialIdMap.set(oldId, id);
    const kindFree = str(item.kindFree);
    const basis = str(item.basis) === 'inferred' ? 'inferred' : 'stated';
    materials.push({ id, label, ...(kindFree ? { kindFree } : {}), basis, anchor });
  });

  // 问题
  const questionIdMap = new Map<string, string>();
  const questions: ArgumentQuestion[] = [];
  arr(source.questions).forEach((item, index) => {
    if (!isRecord(item)) return;
    const text = str(item.text);
    if (!text) return;
    const id = `q${String(questions.length + 1).padStart(2, '0')}`;
    const oldId = str(item.id);
    if (oldId) questionIdMap.set(oldId, id);
    const anchors = checkAnchors(item.anchors, blockIndex, `questions[${index}].anchors`, issues, false);
    const basis = str(item.basis) === 'stated' ? 'stated' : 'inferred';
    questions.push({ id, text, basis, ...(anchors.length > 0 ? { anchors } : {}) });
  });

  // 步骤（先收集，再处理引用）
  interface DraftStep {
    id: string;
    oldId: string;
    raw: Record<string, unknown>;
    anchors: ArgumentAnchor[];
    summary: string;
    issuesBefore: number;
  }
  const drafts: DraftStep[] = [];
  arr(source.steps).forEach((item, index) => {
    if (!isRecord(item)) return;
    const before = issues.length;
    const anchors = checkAnchors(item.anchors, blockIndex, `steps[${index}].anchors`, issues, false);
    if (anchors.length === 0) {
      issues.push({ path: `steps[${index}]`, message: '没有有效锚点，丢弃该步骤' });
      return;
    }
    let summary = str(item.summary);
    if (!summary) {
      summary = `（模型未写摘要）${(anchors[0]?.quote ?? '').slice(0, 30)}…`;
      issues.push({ path: `steps[${index}].summary`, message: '缺少摘要，已用占位摘要（待人工补写）' });
    }
    const id = `s${String(drafts.length + 1).padStart(2, '0')}`;
    drafts.push({ id, oldId: str(item.id), raw: item, anchors, summary, issuesBefore: before });
  });

  const stepIdMap = new Map<string, string>();
  for (const draft of drafts) if (draft.oldId) stepIdMap.set(draft.oldId, draft.id);

  const steps: ArgumentStep[] = drafts.map((draft, index) => {
    const item = draft.raw;
    const targets: ArgumentTargetLink[] = [];
    arr(item.targets).forEach((t) => {
      if (!isRecord(t)) return;
      const old = str(t.propositionId);
      const mapped = propIdMap.get(old);
      if (!mapped) {
        issues.push({ path: `steps[${index}].targets`, message: `未知命题 ${old || '（空）'}，已丢弃该挂接` });
        return;
      }
      targets.push({
        propositionId: mapped,
        stance: str(t.stance) || 'other',
        basis: str(t.basis) === 'stated' ? 'stated' : 'inferred',
        ...(str(t.label) ? { label: str(t.label) } : {})
      });
    });
    const buildsOn = arr(item.buildsOn)
      .filter(isRecord)
      .map((b) => ({ ...b }))
      .filter((b) => {
        const stepId = str(b.stepId);
        const mapped = stepId ? stepIdMap.get(stepId) : '';
        if (stepId && !mapped) return false;
        if (mapped) b.stepId = mapped;
        const propId = str(b.propositionId);
        if (propId) {
          const mappedProp = propIdMap.get(propId);
          if (!mappedProp) return false;
          b.propositionId = mappedProp;
        }
        return true;
      }) as ArgumentStep['buildsOn'];
    const offers = arr(item.offers)
      .filter(isRecord)
      .map((o) => ({ ...o }))
      .filter((o) => {
        const materialId = str(o.materialId);
        if (!materialId) return true;
        const mapped = materialIdMap.get(materialId);
        if (!mapped) return false;
        o.materialId = mapped;
        return true;
      }) as ArgumentStep['offers'];
    const rawQuestion = str(item.question);
    const question = rawQuestion ? questionIdMap.get(rawQuestion) ?? null : null;
    return {
      id: draft.id,
      anchors: draft.anchors,
      summary: draft.summary,
      targets,
      question,
      buildsOn: buildsOn ?? [],
      offers: offers ?? [],
      qualifier: arr(item.qualifier).filter(isRecord),
      addresses: arr(item.addresses).filter(isRecord),
      facets: normalizeFacets(item.facets),
      lenses: normalizeLenses(item.lenses, item),
      status: 'candidate',
      ...(item.sharedSpan === true ? { sharedSpan: true } : {}),
      ...(Array.isArray(item.uncertainty) && item.uncertainty.length > 0 ? { uncertainty: item.uncertainty } : {})
    };
  });

  if (steps.length === 0) {
    throw new Error('模型输出没有可用的论证环节（每条都必须通过锚点校验）；未写入记录');
  }

  const record: ArgumentRecord = {
    documentId: options.documentId,
    title: options.title,
    status: 'candidate',
    paperSummary: str(source.paperSummary),
    questions,
    propositions,
    materials,
    steps,
    revision: blocks.revision,
    parserVersion: blocks.parserVersion,
    model: options.model,
    promptVersion: options.promptVersion,
    ...(options.scope ? { scope: options.scope } : {})
  };
  return { record, issues };
}

/**
 * 保存页面编辑时的完整性校验：锚点必须仍对应当前块、引文逐字且 8–200 字、引用闭合、状态合法。
 * 返回空数组表示通过。
 */
export function validateRecordAgainstBlocks(record: ArgumentRecord, blocks: DocumentBlocks): string[] {
  const issues: string[] = [];
  const blockIndex = indexBlocks(blocks);
  const propIds = new Set(record.propositions.map((p) => p.id));
  const materialIds = new Set(record.materials.map((m) => m.id));
  const questionIds = new Set((record.questions ?? []).map((q) => q.id));
  const stepIds = new Set(record.steps.map((s) => s.id));

  const collected: ArgumentIssue[] = [];
  const tap = (raw: unknown, path: string): void => {
    checkAnchor(raw, blockIndex, path, collected);
  };
  record.propositions.forEach((p, i) => arr(p.anchors).forEach((a, j) => tap(a, `propositions[${i}].anchors[${j}]`)));
  record.materials.forEach((m, i) => tap(m.anchor, `materials[${i}].anchor`));
  (record.questions ?? []).forEach((q, i) => arr(q.anchors).forEach((a, j) => tap(a, `questions[${i}].anchors[${j}]`)));
  record.steps.forEach((s, i) => {
    if (!s.id || !s.summary || s.summary.trim().length < 2) issues.push(`steps[${i}]: 缺少 id 或摘要`);
    if (s.status !== undefined && s.status !== 'candidate' && s.status !== 'reviewed' && s.status !== 'rejected') {
      issues.push(`steps[${i}].status 非法`);
    }
    if (arr(s.anchors).length === 0) issues.push(`steps[${i}]: 至少需要一个锚点`);
    arr(s.anchors).forEach((a, j) => tap(a, `steps[${i}].anchors[${j}]`));
    for (const t of s.targets ?? []) {
      if (!propIds.has(t.propositionId)) issues.push(`steps[${i}].targets: 指向不存在的命题 ${t.propositionId}`);
    }
    for (const o of s.offers ?? []) {
      if (o.materialId && !materialIds.has(o.materialId)) issues.push(`steps[${i}].offers: 指向不存在的材料 ${o.materialId}`);
    }
    for (const b of s.buildsOn ?? []) {
      if (b.stepId && !stepIds.has(b.stepId)) issues.push(`steps[${i}].buildsOn: 指向不存在的环节 ${b.stepId}`);
      if (b.propositionId && !propIds.has(b.propositionId)) issues.push(`steps[${i}].buildsOn: 指向不存在的命题 ${b.propositionId}`);
    }
    if (s.question && !questionIds.has(s.question)) issues.push(`steps[${i}].question: 指向不存在的问题 ${s.question}`);
    const formal = s.lenses?.formal;
    if (isRecord(formal)) {
      for (const [j, premise] of arr(formal.premises).entries()) {
        if (isRecord(premise) && premise.source === 'stated' && premise.anchor) {
          tap(premise.anchor, `steps[${i}].lenses.formal.premises[${j}].anchor`);
        }
      }
    }
  });
  for (const issue of collected) issues.push(`${issue.path}: ${issue.message}`);
  return issues;
}
