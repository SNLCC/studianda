import { randomUUID } from 'node:crypto';
import type {
  ContentBlock,
  DocumentBlocks,
  StructureBoundary,
  StructureExtractStart,
  StructureTaskStatus
} from '@studianda/shared';
import { isExtractableDocument } from '@studianda/shared';
import type { Store } from '../store.js';
import type { InferFn } from './infer.js';
import { ExtractionParseError, handleJson, isProviderRejection } from './parse.js';
import { buildSystemPrompt, buildUserPrompt, type LibrarySnapshot } from './prompt.js';
import { renderReport, slugify } from './render.js';
import {
  MIN_SAMPLES,
  MODEL_SYSTEM,
  PROPOSAL_SYSTEM,
  buildModelUser,
  buildPartitionProposalUser,
  buildTagMergeProposalUser,
  buildTypeTargetProposalUser,
  sampleFingerprint,
  selectTagSamples,
  selectTypeSamples
} from './modeling.js';
import type { ExtractionPayload, ExtractionSlot, ValidationIssue } from './types.js';
import { validateExtraction } from './validate.js';

/**
 * 拆解服务：把一篇文献跑成一条篇目记录。
 *
 * 两条入口共用同一条链（页面 POST 与 agent 的 structure.extract）：
 * - 页面发起 → 校验通过直接 `status='ok'`；
 * - agent 发起 → `status='needs_review'`，不进检索、不进建模取样，需人在页面通过。
 *
 * 长文不截断：超出预算按章节分块（map），再用一次汇总调用（reduce）产出理解段与篇级评分。
 */

/** 单次送模型的字符预算；超出就按章节分块。 */
const DEFAULT_MAX_INPUT_CHARS = 20_000;
/** 分块数上限：再多说明这篇不适合一次拆完，宁可失败也不烧钱。 */
const MAX_CHUNKS = 6;

export interface StructureServiceOptions {
  store: Store;
  infer: InferFn;
  maxInputChars?: number;
}

/** 页面 / agent 发起拆解时的入口参数；replaceSlug 只在“从原文重新拆解”时给。 */
export interface StructureExtractEntry {
  initiatedBy: 'page' | 'agent';
  agentName: string;
  replaceSlug?: string;
}

export interface StructureService {
  start(documentId: string, options: StructureExtractEntry): StructureExtractStart;
  status(taskId: string): StructureTaskStatus | null;
  /** 同步跑一次（测试与页面直连用）；正常入口走 start + status。 */
  run(documentId: string, options: StructureExtractEntry): Promise<StructureTaskStatus>;
  /** 按类型 / 按标签归纳写作模型（版本只增不改）。 */
  startModel(input: { kind: 'type' | 'tactic'; target: string }): { taskId: string };
  /** 提议类任务：标签查重 / 类型并入推荐（只提议，不写入）。 */
  startProposal(
    input:
      | { kind: 'tag-merge' }
      | { kind: 'tag-pair'; pairKey: string }
      | { kind: 'type-target'; target: string }
      | { kind: 'partition' }
  ): { taskId: string };
}

interface Chunk {
  label: string;
  blocks: ContentBlock[];
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 文献标题归一：去掉扩展名、书名号、引号、空白与常见标点，便于把
 * 库外导入（documentId 为空）的旧结构记录按标题对回文献库里的 PDF。
 */
function normalizeDocTitle(value: string): string {
  return value
    .replace(/\.[A-Za-z0-9]{1,6}$/u, '')
    .replace(/[《》〈〉「」『』“”‘’"'`\s\-—_·.。，,;；:：()（）\[\]【】]/gu, '')
    .toLowerCase();
}

function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => str(item)).filter(Boolean) : [];
}

function renderBlocks(blocks: ContentBlock[]): string {
  return blocks.map((block) => `[[${block.id}|${block.hash}]]\n${block.text}`).join('\n\n');
}

function countChars(blocks: ContentBlock[]): number {
  return blocks.reduce((sum, block) => sum + block.text.length + 8, 0);
}

/** 按章节切块；单节就超预算时返回 null（不硬拆一节，避免把一段论证劈开）。 */
function planChunks(blocks: DocumentBlocks, budget: number): Chunk[] | null {
  const content = blocks.blocks.filter((block) => block.kind !== 'footnote' && block.kind !== 'reference');
  if (content.length === 0) return null;
  if (countChars(content) <= budget) return [{ label: '', blocks: content }];

  const chunks: Chunk[] = [];
  for (const section of blocks.sections) {
    const sectionBlocks = content.filter((block) => block.section === section.index);
    if (sectionBlocks.length === 0) continue;
    if (countChars(sectionBlocks) > budget) return null;
    const label = section.title || `（未命名章节 ${section.index}）`;
    const last = chunks[chunks.length - 1];
    if (last && countChars([...last.blocks, ...sectionBlocks]) <= budget) {
      last.blocks.push(...sectionBlocks);
      last.label += ' / ' + label;
      continue;
    }
    chunks.push({ label, blocks: sectionBlocks });
  }
  if (chunks.length > MAX_CHUNKS) return null;
  return chunks.length > 0 ? chunks : null;
}

/** 只做"安全的默认值"，不做宽容纠错：类型不对的字段留给校验器报错。 */
function normalizePayload(raw: unknown, fallback: { title: string; authors: string; year: string; venue: string }): ExtractionPayload {
  const source = (raw ?? {}) as Record<string, unknown>;
  const meta = (source.meta ?? {}) as Record<string, unknown>;
  const tags = Array.isArray(meta.tags)
    ? meta.tags
        .map((tag) => (typeof tag === 'string' ? { name: tag } : (tag as Record<string, unknown>)))
        .map((tag) => ({ name: str(tag?.name), action: str(tag?.action) }))
        .filter((tag) => tag.name)
    : [];
  const boundaryRaw = str(meta.boundary);
  const boundary: StructureBoundary =
    boundaryRaw === 'collection' || boundaryRaw === 'volume_chapter' ? boundaryRaw : 'single';

  return {
    slug: str(source.slug) || undefined,
    meta: {
      title: str(meta.title) || fallback.title,
      authors: str(meta.authors) || fallback.authors || '佚名',
      year: str(meta.year) || fallback.year || '年份不详',
      venue: str(meta.venue) || fallback.venue,
      boundary,
      lowDecomposability: meta.lowDecomposability === true,
      tags,
      toVerify: strArray(meta.toVerify)
    },
    understanding: str(source.understanding),
    slots: Array.isArray(source.slots) ? (source.slots as ExtractionSlot[]) : [],
    emergent: (source.emergent ?? { coreThesis: '' }) as ExtractionPayload['emergent'],
    paragraphLogic: Array.isArray(source.paragraphLogic)
      ? (source.paragraphLogic as ExtractionPayload['paragraphLogic'])
      : undefined,
    scores: Array.isArray(source.scores) ? (source.scores as ExtractionPayload['scores']) : [],
    appreciation: (source.appreciation ?? undefined) as ExtractionPayload['appreciation'],
    newTypeProposal: (source.newTypeProposal ?? null) as ExtractionPayload['newTypeProposal']
  };
}

function mergeChunkPayloads(
  base: ExtractionPayload,
  chunks: ExtractionPayload[],
  reduce: ExtractionPayload | null
): ExtractionPayload {
  const merged: ExtractionPayload = {
    ...base,
    slots: chunks.flatMap((chunk) => chunk.slots ?? []),
    emergent: {
      coreThesis: reduce?.emergent?.coreThesis ?? base.emergent?.coreThesis ?? '',
      sectionTitles: [
        ...chunks.flatMap((chunk) => chunk.emergent?.sectionTitles ?? []),
        ...(reduce?.emergent?.sectionTitles ?? [])
      ],
      sectionFunctions: chunks.flatMap((chunk) => chunk.emergent?.sectionFunctions ?? []),
      paragraphFunctions: chunks.flatMap((chunk) => chunk.emergent?.paragraphFunctions ?? []),
      openingClosing: reduce?.emergent?.openingClosing ?? base.emergent?.openingClosing,
      skeleton: reduce?.emergent?.skeleton ?? base.emergent?.skeleton
    },
    paragraphLogic: chunks.flatMap((chunk) => chunk.paragraphLogic ?? []),
    scores: [...chunks.flatMap((chunk) => chunk.scores ?? []), ...(reduce?.scores ?? [])],
    understanding: reduce?.understanding ?? base.understanding,
    newTypeProposal: reduce?.newTypeProposal ?? base.newTypeProposal,
    appreciation: reduce?.appreciation ?? base.appreciation
  };
  return merged;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createStructureService(options: StructureServiceOptions): StructureService {
  const { store, infer } = options;
  const maxInputChars = options.maxInputChars ?? DEFAULT_MAX_INPUT_CHARS;
  const jobs = new Map<string, StructureTaskStatus>();
  let busy: string | null = null;

  const snapshot = (): LibrarySnapshot => ({
    types: store.listStructureModels().map((model) => ({ name: model.typeName })),
    tags: [],
    anchors: []
  });

  const commit = async (params: {
    payload: ExtractionPayload;
    blocks: DocumentBlocks;
    documentId: string;
    entry: StructureExtractEntry;
    model: string;
  }): Promise<string> => {
    const { payload, blocks, documentId, entry, model } = params;
    const { initiatedBy, agentName } = entry;
    const slug = slugify(payload.meta.title, payload.meta.authors, payload.meta.year);
    // 块 id → 页码：写进机器锚点注释，页面与写作侧据此跳原文。
    const anchorPages: Record<string, number> = {};
    for (const block of blocks.blocks) anchorPages[block.id] = block.page;
    const markdown = renderReport({
      payload,
      slug,
      documentId,
      revision: blocks.revision,
      parserVersion: blocks.parserVersion,
      status: initiatedBy === 'agent' ? 'needs_review' : 'ok',
      origin: initiatedBy === 'agent' ? 'agent' : 'user',
      agentName,
      generatedOn: today(),
      model,
      anchorPages
    });
    const result = store.saveStructureReport({
      slug,
      documentId,
      title: payload.meta.title,
      authors: payload.meta.authors,
      year: payload.meta.year,
      venue: payload.meta.venue ?? '',
      boundary: payload.meta.boundary,
      status: initiatedBy === 'agent' ? 'needs_review' : 'ok',
      lowDecomposability: payload.meta.lowDecomposability,
      articleScore: payload.scores.find((score) => score.level === 'article')?.score ?? null,
      slotCount: payload.slots.length,
      revision: blocks.revision,
      parserVersion: blocks.parserVersion,
      origin: initiatedBy === 'agent' ? 'agent' : 'user',
      agentName,
      generatedOn: today(),
      tags: (payload.meta.tags ?? []).map((tag) => tag.name),
      newType: payload.newTypeProposal?.name ?? '',
      markdown,
      ...(entry.replaceSlug ? { replaceSlug: entry.replaceSlug } : {})
    });
    if (result.stage === 'conflict') {
      throw new Error(
        result.reason === 'document_exists' ? '这篇文献已经有生效的结构记录（同名冲突或已拆过）' : '同名篇目已存在，拒绝覆盖'
      );
    }
    return slug;
  };

  const runOnce = async (
    documentId: string,
    entry: StructureExtractEntry,
    report: (patch: Partial<StructureTaskStatus>) => void
  ): Promise<StructureTaskStatus> => {
    const document = store.getDocument(documentId);
    if (!document) throw new Error('文献不存在');
    if (!isExtractableDocument(document)) {
      throw new Error('论文结构拆解只拆论文：著作与超过 50 页的文献不参与拆解');
    }
    assertExtractable(documentId, entry);
    report({ stage: 'load' });
    const blocks = await store.getDocumentBlocks(documentId);
    if (blocks.blocks.length === 0) {
      throw new Error('这篇文献没有可识别的正文（疑似扫描件且未 OCR），请先在阅读器里识别');
    }

    const chunks = planChunks(blocks, maxInputChars);
    if (!chunks) {
      throw new Error('这篇文献的章节结构过长（单节超出单次预算），暂不支持一次拆解；可先在「文献结构」里按节拆');
    }

    const system = buildSystemPrompt(snapshot());
    const fallback = {
      title: document.name,
      authors: (document as { author?: string }).author ?? '',
      year: (document as { year?: string }).year ?? '',
      venue: (document as { publication?: string }).publication ?? ''
    };

    report({ stage: 'infer', done: 0, total: chunks.length });
    const payloads: ExtractionPayload[] = [];
    let modelUsed = '';
    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index]!;
      const user = buildUserPrompt({
        documentTitle: document.name,
        text: renderBlocks(chunk.blocks),
        chunkLabel: chunks.length > 1 ? chunk.label : undefined,
        chunkIndex: index,
        chunkTotal: chunks.length
      });
      try {
        modelUsed = modelUsed || 'chat';
        const raw = await infer(system, user);
        const parsed = normalizePayload(handleJson(raw), fallback);
        payloads.push(parsed);
      } catch (error) {
        if (isProviderRejection(error instanceof Error ? error.message : String(error))) {
          throw new Error('模型侧拒绝了这段内容（内容安全），已停止；不会重试或规避');
        }
        throw error;
      }
      report({ done: index + 1 });
    }

    let payload = payloads[0]!;
    if (payloads.length > 1) {
      report({ stage: 'reduce' });
      const digest = payloads
        .map((item, index) =>
          [
            `## 第 ${index + 1} 段：${chunks[index]?.label ?? ''}`,
            `- 章节标题：${(item.emergent?.sectionTitles ?? []).map((entry) => entry.title).join(' / ') || '（无）'}`,
            `- 节功能：${(item.emergent?.sectionFunctions ?? []).map((entry) => (entry as { function?: string }).function ?? '').filter(Boolean).join('；') || '（无）'}`,
            `- 落格条数：${(item.slots ?? []).length}`
          ].join('\n')
        )
        .join('\n\n');
      const outline = blocks.sections.map((section) => `- ${section.title}（p${section.pageStart}–${section.pageEnd}，${section.kind}）`).join('\n');
      const reduceUser = [
        '下面是分段拆解的摘要。请综合全篇，只输出一个 JSON 对象：{"meta":{...可省略...},"understanding":"理解段","emergent":{"coreThesis":"...","openingClosing":"...","skeleton":"..."},"scores":[{"level":"article","score":1-10,"rationale":"..."}],"newTypeProposal":null}',
        '',
        '全篇章节：',
        outline,
        '',
        digest
      ].join('\n');
      const reduceRaw = await infer(system, reduceUser);
      const reduced = normalizePayload(handleJson(reduceRaw), fallback);
      payload = mergeChunkPayloads(payload, payloads, reduced);
    }

    report({ stage: 'validate' });
    const issues: ValidationIssue[] = validateExtraction(payload, blocks);
    if (issues.length > 0) {
      const messages = issues.slice(0, 20).map((issue) => `${issue.rule} ${issue.message}${issue.path ? '（' + issue.path + '）' : ''}`);
      throw Object.assign(new Error('落格校验未通过：' + messages[0]), { issues: messages });
    }

    report({ stage: 'commit' });
    const slug = await commit({
      payload,
      blocks,
      documentId,
      entry,
      model: modelUsed || 'chat'
    });
    return {
      taskId: '',
      status: 'done',
      stage: 'done',
      done: payloads.length,
      total: chunks.length,
      slug
    };
  };

  const run = async (
    documentId: string,
    entry: StructureExtractEntry
  ): Promise<StructureTaskStatus> => {
    const taskId = randomUUID();
    const state: StructureTaskStatus = { taskId, status: 'running', stage: 'load', done: 0, total: 1 };
    jobs.set(taskId, state);
    try {
      const result = await runOnce(documentId, entry, (patch) => Object.assign(state, patch));
      Object.assign(state, result, { taskId, status: 'done', stage: 'done' });
      return state;
    } catch (error) {
      const issues = (error as { issues?: string[] }).issues;
      Object.assign(state, {
        status: 'failed',
        stage: 'failed',
        error: error instanceof Error ? error.message : String(error),
        ...(issues ? { errors: issues } : {})
      });
      store.recordStructureFailure({
        source: documentId,
        stage: state.stage,
        error: state.error ?? '',
        payload: issues ? JSON.stringify(issues) : ''
      });
      return state;
    } finally {
      jobs.set(taskId, state);
    }
  };

  /** 起一个后台任务：并发闸 + 进度 + 失败落待办，三件事统一在这里做。 */
  const launch = (
    source: string,
    work: (report: (patch: Partial<StructureTaskStatus>) => void) => Promise<Partial<StructureTaskStatus>>
  ): { taskId: string } => {
    if (busy) throw new Error('另一条任务还在跑，请等它结束（同一时间只跑一条，避免重复烧模型）');
    const taskId = randomUUID();
    busy = taskId;
    const state: StructureTaskStatus = { taskId, status: 'running', stage: 'collect', done: 0, total: 1 };
    jobs.set(taskId, state);
    void work((patch) => Object.assign(state, patch))
      .then((result) => Object.assign(state, result, { taskId, status: 'done', stage: 'done' }))
      .catch((error: unknown) => {
        Object.assign(state, {
          status: 'failed',
          stage: 'failed',
          error: error instanceof Error ? error.message : String(error)
        });
        store.recordStructureFailure({ source, stage: 'modeling', error: state.error ?? '' });
      })
      .finally(() => {
        jobs.set(taskId, state);
        busy = null;
      });
    return { taskId };
  };

  const runModelGeneration = async (
    input: { kind: 'type' | 'tactic'; target: string },
    report: (patch: Partial<StructureTaskStatus>) => void
  ): Promise<Partial<StructureTaskStatus>> => {
    const target = input.target.trim();
    if (!target) throw new Error('缺少目标（类型名或标签）');
    report({ stage: 'collect' });
    const details = store
      .listStructureReports()
      .filter((item) => item.status === 'ok')
      .map((item) => store.getStructureReport(item.slug))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const samples =
      input.kind === 'type'
        ? selectTypeSamples(details, store.listStructureMap(), target)
        : selectTagSamples(details, target);
    if (samples.length < MIN_SAMPLES) {
      throw new Error(`生效样本不足（${samples.length} 篇），至少要 ${MIN_SAMPLES} 篇才值得归纳`);
    }

    const fingerprint = sampleFingerprint(samples);
    const latest = store.listStructureModels(target).find((model) => model.kind === input.kind);
    if (latest) {
      const previous = store.getStructureModel(latest.id)?.content ?? '';
      const match = /^fingerprint: (.*)$/m.exec(previous);
      if ((match?.[1] ?? '').trim() === fingerprint) {
        // 样本没变就不涨版本：否则每点一次都多一个"内容相同的新版本"。
        return { done: 1, total: 1, slug: latest.id, result: { id: latest.id, version: latest.version, unchanged: true } };
      }
    }

    report({ stage: 'infer', done: 0, total: 1 });
    const text = (await infer(MODEL_SYSTEM, buildModelUser(input.kind, target, samples))).trim();
    if (text.length < 100) throw new Error('模型输出过短（不足 100 字），未写入');

    report({ stage: 'commit' });
    const saved = store.saveStructureModel({
      typeName: target,
      kind: input.kind,
      body: text,
      sampleSize: samples.length,
      sampleSlugs: samples.map((sample) => sample.slug),
      generatedOn: today(),
      fingerprint,
      confidenceBasis: `样本 ${samples.length} 篇（生效篇目按篇级评分降序取前 8）`,
      scoreGrouping: '高频只统计高分样本；单篇位置事实不参与频率'
    });
    return { done: 1, total: 1, slug: saved.id, result: { id: saved.id, version: saved.version } };
  };

  const runProposal = async (
    input:
      | { kind: 'tag-merge' }
      | { kind: 'tag-pair'; pairKey: string }
      | { kind: 'type-target'; target: string }
      | { kind: 'partition' },
    report: (patch: Partial<StructureTaskStatus>) => void
  ): Promise<Partial<StructureTaskStatus>> => {
    report({ stage: 'collect' });
    if (input.kind === 'partition') {
      const clusters = store.listStructureTagClusters();
      if (clusters.length === 0) {
        return { done: 0, total: 0, result: { families: [], clusters: [] } };
      }
      const cluster = clusters[0]!;
      report({ stage: 'infer', done: 0, total: 1 });
      const raw = await infer(PROPOSAL_SYSTEM, buildPartitionProposalUser(cluster.tags, cluster.papers));
      return { done: 1, total: 1, result: { cluster, ...(handleJson(raw) as Record<string, unknown>) } };
    }
    if (input.kind === 'tag-merge') {
      const pairs = store
        .listStructurePairs()
        .filter((pair) => pair.decision === '')
        .slice(0, 10);
      if (pairs.length === 0) {
        return { done: 0, total: 0, result: { suggestions: [] } };
      }
      report({ stage: 'infer', done: 0, total: 1 });
      const raw = await infer(PROPOSAL_SYSTEM, buildTagMergeProposalUser(pairs));
      const parsed = handleJson(raw) as { suggestions?: unknown };
      return { done: 1, total: 1, result: { suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [] } };
    }
    if (input.kind === 'tag-pair') {
      const pair = store.listStructurePairs().find((item) => item.pairKey === input.pairKey);
      if (!pair) throw new Error('标签对不存在');
      report({ stage: 'infer', done: 0, total: 1 });
      const raw = await infer(
        PROPOSAL_SYSTEM,
        buildTagMergeProposalUser([{ a: pair.a, b: pair.b, evidence: pair.evidence }])
      );
      const parsed = handleJson(raw) as { suggestions?: unknown };
      const suggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
      return {
        done: 1,
        total: 1,
        result: { pairKey: pair.pairKey, suggestions }
      };
    }

    const target = input.target.trim();
    if (!target) throw new Error('缺少类型候选名');
    const types = store.listStructureTypes().filter((type) => type.status === 'active');
    report({ stage: 'infer', done: 0, total: 1 });
    const raw = await infer(
      PROPOSAL_SYSTEM,
      buildTypeTargetProposalUser(target, types.map((type) => ({ name: type.name, definition: type.definition })))
    );
    return { done: 1, total: 1, result: handleJson(raw) };
  };

  /**
   * 拆解前置闸：同一篇已有记录（含待审 / 失效）时不再重复烧模型。
   * 重新拆解必须显式带 `replaceSlug`，并且旧记录必须还属于这篇文献。
   */
  const assertExtractable = (documentId: string, entry: StructureExtractEntry): void => {
    const document = store.getDocument(documentId);
    if (!document) throw new Error('文献不存在');
    const reports = store.listStructureReports();
    if (entry.replaceSlug) {
      const target = reports.find((report) => report.slug === entry.replaceSlug);
      if (!target) throw new Error('要替换的结构记录不存在；请刷新后重试');
      const belongs = target.documentId
        ? target.documentId === documentId
        : normalizeDocTitle(target.title) !== '' &&
          normalizeDocTitle(target.title) === normalizeDocTitle(document.name);
      if (!belongs) throw new Error('要替换的结构记录不属于这篇文献；请刷新后重试');
      return;
    }
    // 无 replaceSlug 时只按 documentId 拦截：同名标题不能证明是同一篇，
    // 不能因为重名就阻止用户拆另一篇文献。导入记录要覆盖时由页面显式带 replaceSlug。
    const existing = reports.find((report) => report.documentId === documentId);
    if (existing) {
      const label = existing.status === 'needs_review' ? '待审记录' : existing.status === 'stale' ? '失效记录' : '结构记录';
      throw new Error(`这篇文献已有${label}（${existing.title}），请先在结构库里删除，或点「重新拆解」覆盖`);
    }
  };

  return {
    start(documentId, entry) {
      if (busy) throw new Error('另一篇正在拆解，请等它结束（同一时间只跑一条，避免重复烧模型）');
      assertExtractable(documentId, entry);
      const taskId = randomUUID();
      busy = taskId;
      const state: StructureTaskStatus = { taskId, status: 'running', stage: 'load', done: 0, total: 1 };
      jobs.set(taskId, state);
      void runOnce(documentId, entry, (patch) => Object.assign(state, patch))
        .then((result) => Object.assign(state, result, { taskId, status: 'done', stage: 'done' }))
        .catch((error: unknown) => {
          const issues = (error as { issues?: string[] }).issues;
          Object.assign(state, {
            status: 'failed',
            stage: 'failed',
            error: error instanceof Error ? error.message : String(error),
            ...(issues ? { errors: issues } : {})
          });
          store.recordStructureFailure({
            source: documentId,
            stage: state.stage,
            error: state.error ?? '',
            payload: issues ? JSON.stringify(issues) : ''
          });
        })
        .finally(() => {
          jobs.set(taskId, state);
          busy = null;
        });
      return { taskId, documentId };
    },
    status(taskId) {
      return jobs.get(taskId) ?? null;
    },
    run,
    startModel(input) {
      return launch(`model:${input.kind}:${input.target}`, (report) => runModelGeneration(input, report));
    },
    startProposal(input) {
      const source =
        input.kind === 'tag-merge'
          ? 'proposal:tag-merge'
          : input.kind === 'tag-pair'
            ? `proposal:tag-pair:${input.pairKey}`
          : input.kind === 'partition'
            ? 'proposal:partition'
            : `proposal:type:${input.target}`;
      return launch(source, (report) => runProposal(input, report));
    }
  };
}

export { ExtractionParseError };
