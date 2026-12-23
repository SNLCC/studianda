/**
 * 翻译编排：从内容块生成原文锚点、按 token 预算切片调用模型、落库当前译文与不可变修订。
 *
 * 数据流（单一入口）：
 *   store.getDocumentBlocks（已含 OCR 合并）→ buildAnchorSeeds（块 bbox + 页内行框）
 *   → saveTranslationAnchors（anchor_key 去重，只增不删）
 *   → translationBudget + sliceByCapacity 切片 → 分批 prompt → parseTranslationJson
 *   → saveTranslationSegment（追加 revision）→ 任务快照落库（translation_jobs）
 *
 * 失败与续跑语义（改这里之前先读）：
 * - 单批失败只把该批锚点记为 failed 并继续；连续 2 批失败或 fatal（400/401/403/404）
 *   才终止整个任务，任务状态如实落库为 failed/partial。
 * - 网络超时/中断这类「请求可能已发出但结果未确认」的错误绝不自动重放；
 *   只有「响应已收到但无法解析/漏译」才允许带纠正提示重试一次（不循环）。
 * - 非 force 续跑只补缺失/为空的段（已经译好或人工改过的段不覆盖）。
 *
 * 扫描件与文本层走同一条链路：内容块来自 getDocumentBlocks；有 OCR 行框时版式视图
 * 按行覆盖，只有整页文字（合成行）时退回按块覆盖，绝不伪造坐标。
 */
import { createHash } from 'node:crypto';
import { TRANSLATION_TARGETS, scanGeneratedContent } from '@studianda/shared';
import type {
  ContentBlock,
  ContentBlockKind,
  DocumentBlocks,
  TranslationAnchorRecord,
  TranslationJobRecord,
  TranslationJobStatus,
  TranslationLineBox,
  TranslationPagePayload,
  TranslationPageRecord,
  TranslationPageSummary,
  TranslationSegmentRecord,
  TranslationConfigRecord
} from '@studianda/shared';
import type { LayoutPage } from './pdf-layout.js';
import { readingOrderLines, type PageMask } from './structure.js';
import { ModelRequestError, requestChatCompletion } from './model-client.js';
import {
  currentTranslationConfig,
  TRANSLATION_API_KEY_SECRET,
  type TranslationModelConfig
} from './translation-config.js';
import { resolveTaskModel } from './model-providers.js';
import { reviewTranslationContent } from './safety-review.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';
import type { AnchorSeed } from './store/translation.js';
import { translationSourceHash } from './store/translation.js';
import type { DocumentRequestRegistry } from './server/document-request-registry.js';
import {
  joinTranslatedParts,
  sliceByCapacity,
  translationBudget
} from './token-budget.js';

function intersects(
  left: [number, number, number, number],
  right: [number, number, number, number]
): boolean {
  return left[0] < right[2] && left[2] > right[0] && left[1] < right[3] && left[3] > right[1];
}

/** 内容块是否值得翻译：公式与纯页码不送模型；其余按块翻译。 */
export function isTranslatableBlock(block: ContentBlock): boolean {
  const text = block.text.trim();
  if (text.length < 2) return false;
  if (block.kind === 'formula') return false;
  // 纯页码/页码+短横线（内容块识别通常已排除，这里兜底）。
  if (/^[-–—\s]*(?:p(?:age)?\.?\s*)?\d{1,4}[-–—\s]*$/i.test(text)) return false;
  return true;
}

/**
 * 从内容块生成锚点种子。
 *
 * `lineBoxes` 用当前页的阅读顺序行与块 bbox 相交得到；跨栏段落会保留两段行框，
 * 版式视图不会用一个跨栏大矩形盖住中间内容。没有行框（合成 OCR 页）时为空数组。
 */
export async function buildAnchorSeeds(
  store: Store,
  documentId: string,
  page?: number
): Promise<AnchorSeed[]> {
  const blocks: DocumentBlocks = await store.getDocumentBlocks(documentId);
  const layout = await store.getPageLayout(documentId);
  const masks = store.listPageMasks(documentId);
  const pageLayouts = new Map<number, LayoutPage>(
    (layout?.pages ?? []).map((item) => [item.page, item])
  );
  const sectionTitles = blocks.sections.map((section) => section.title.trim());
  const ordinalByPage = new Map<number, number>();
  const occurrenceByPageSource = new Map<string, number>();
  const seeds: AnchorSeed[] = [];
  for (const block of blocks.blocks) {
    if (page !== undefined && block.page !== page) continue;
    if (!isTranslatableBlock(block)) continue;
    const ordinal = ordinalByPage.get(block.page) ?? 0;
    ordinalByPage.set(block.page, ordinal + 1);
    const sourceKey = block.page + ':' + translationSourceHash(block.text);
    const occurrence = occurrenceByPageSource.get(sourceKey) ?? 0;
    occurrenceByPageSource.set(sourceKey, occurrence + 1);
    const layoutPage = pageLayouts.get(block.page);
    let lineBoxes: TranslationLineBox[] = [];
    if (layoutPage && block.bbox) {
      try {
        lineBoxes = readingOrderLines(layoutPage, masks)
          .filter((line) => line.text.trim() && intersects(line.bbox, block.bbox))
          .map((line) => ({ text: line.text, bbox: line.bbox }));
      } catch {
        lineBoxes = [];
      }
    }
    seeds.push({
      page: block.page,
      blockId: block.id,
      segment: ordinal,
      kind: block.kind,
      sectionIndex: block.section,
      sectionTitle: sectionTitles[block.section] ?? '',
      source: block.text,
      bbox: block.bbox,
      lineBoxes,
      occurrence
    });
  }
  return seeds;
}

/** prompt 里的一个原文块：整段锚点或拆分后的子块。 */
export interface PromptAnchor {
  id: string;
  source: string;
  kind?: ContentBlockKind;
  sectionTitle?: string;
}

export function buildTranslationMessages(
  config: TranslationModelConfig,
  documentTitle: string,
  anchors: readonly PromptAnchor[]
): Array<{ role: 'system' | 'user'; content: string }> {
  const items = anchors.map((anchor) => ({
    id: anchor.id,
    ...(anchor.kind ? { kind: anchor.kind } : {}),
    ...(anchor.sectionTitle ? { section: anchor.sectionTitle } : {}),
    text: anchor.source
  }));
  const targetName =
    TRANSLATION_TARGETS.find((target) => target.id === config.targetLanguage)?.name ??
    config.targetLanguage;
  const user = [
    `目标语言：${targetName}（${config.targetLanguage}）`,
    `文献标题：${documentTitle || '（未命名）'}`, 
    '把下面 JSON 数组中每个对象的 text 逐段翻译成目标语言。',
    '要求：保持段落一一对应；section 只是章节上下文，不要翻译它；保留数字、公式、引文编号、缩写与专有名词；不合并、不拆分、不增删段落。',
    '只返回 JSON 数组，元素形如 {"id":"原 id","text":"译文"}；不要解释，不要 Markdown 代码块。',
    JSON.stringify(items)
  ].join('\n');
  return [
    { role: 'system', content: config.systemPrompt },
    { role: 'user', content: user }
  ];
}

/** 从模型输出里抽取 JSON；支持数组、{translations:[...]}、{id:text} 三种形态。 */
export function parseTranslationJson(
  raw: string,
  expectedIds: string[]
): Map<string, string> {
  let text = raw.trim();
  text = text.replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/i, '').trim();
  const firstBracket = text.indexOf('[');
  const firstBrace = text.indexOf('{');
  let jsonText = text;
  if (firstBracket >= 0 && (firstBrace < 0 || firstBracket < firstBrace)) {
    const last = text.lastIndexOf(']');
    if (last > firstBracket) jsonText = text.slice(firstBracket, last + 1);
  } else if (firstBrace >= 0) {
    const last = text.lastIndexOf('}');
    if (last > firstBrace) jsonText = text.slice(firstBrace, last + 1);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new ModelRequestError('模型返回的译文不是有效 JSON');
  }
  const result = new Map<string, string>();
  const add = (id: unknown, value: unknown): void => {
    if (typeof id !== 'string') return;
    if (typeof value !== 'string') return;
    if (!expectedIds.includes(id)) return;
    result.set(id, value);
  };
  if (Array.isArray(parsed)) {
    // 先按 id 映射；模型偶尔把 id 写成序号，按 expectedIds 顺序兜底。
    const positional: string[] = [];
    parsed.forEach((item, index) => {
      if (!item || typeof item !== 'object') return;
      const record = item as Record<string, unknown>;
      const id = record.id ?? record.anchorId ?? record.key;
      const value = record.text ?? record.translation ?? record.target;
      if (typeof id === 'string' && expectedIds.includes(id)) add(id, value);
      else if (typeof value === 'string') positional.push(value);
    });
    if (result.size < expectedIds.length && positional.length === expectedIds.length) {
      expectedIds.forEach((id, index) => {
        if (!result.has(id) && positional[index]) result.set(id, positional[index]!);
      });
    }
  } else if (parsed && typeof parsed === 'object') {
    const root = parsed as Record<string, unknown>;
    const translations = root.translations;
    if (Array.isArray(translations)) {
      for (const item of translations) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        add(record.id ?? record.anchorId, record.text ?? record.translation);
      }
    } else {
      for (const id of expectedIds) {
        const value = root[id];
        if (typeof value === 'string') add(id, value);
        else if (value && typeof value === 'object') {
          const record = value as Record<string, unknown>;
          add(id, record.text ?? record.translation);
        }
      }
    }
  }
  if (result.size === 0) throw new ModelRequestError('模型没有返回任何可对应的译文段');
  return result;
}

export interface TranslationJobOptions {
  page?: number;
  targetLanguage?: string;
  /** true = 覆盖已译段重译；false（默认）= 只补缺失/为空的段（续跑基础）。 */
  force?: boolean;
}

interface JobEntry {
  record: TranslationJobRecord;
  controller: AbortController;
  untrack: () => void;
  /** 本次运行使用的模型配置摘要（落库，便于诊断续跑时换了模型；不含密钥）。 */
  configFingerprint: string;
}

/** 页级进度（本次运行内统计；done 含续跑前已完成的段）。 */
interface PageProgress {
  page: number;
  total: number;
  done: number;
  failed: number;
  sources: string[];
}

/** 响应已收到但无法使用（不是有效 JSON / 漏译）：这是「结果已确认不可用」，允许带提示重试一次。 */
class TranslationOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TranslationOutputError';
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function sumHash(sources: string[]): string {
  return translationSourceHash(sources.join('\n'));
}

/** 模型配置摘要：只用于诊断，不含密钥。 */
function translationConfigFingerprint(config: TranslationModelConfig, targetLanguage: string): string {
  return createHash('sha256')
    .update([config.apiType ?? 'openai', config.baseUrl, config.model, targetLanguage].join('\n'))
    .digest('hex')
    .slice(0, 16);
}

export class TranslationService {
  private readonly jobs = new Map<string, JobEntry>();

  constructor(
    private readonly store: Store,
    private readonly secrets: SecretStore,
    private readonly requests?: DocumentRequestRegistry
  ) {}

  /**
   * 读取任务快照：优先内存实时值；没有则读 `translation_jobs`（跨重启可见）。
   * 从未开始过返回 idle 空任务。
   */
  getJob(documentId: string): TranslationJobRecord {
    const entry = this.jobs.get(documentId);
    if (entry) return entry.record;
    const persisted = this.store.getTranslationJobRecord(documentId);
    if (persisted) return persisted;
    return {
      documentId,
      targetLanguage: '',
      status: 'idle',
      total: 0,
      done: 0,
      failed: 0,
      skipped: 0,
      currentPage: null,
      error: '',
      startedAt: '',
      updatedAt: ''
    };
  }

  stop(documentId: string): TranslationJobRecord {
    const entry = this.jobs.get(documentId);
    if (!entry) return this.getJob(documentId);
    // 只停止正在跑的任务；已完成/已失败的任务保持原状（避免把 done 改成 stopped）。
    if (entry.record.status !== 'running') return entry.record;
    entry.controller.abort();
    entry.record = {
      ...entry.record,
      status: 'stopped',
      error: '用户已停止',
      updatedAt: nowIso()
    };
    // 停止立即落库：即使随后进程退出，重启后也能看到「已停止 + 覆盖统计」。
    this.persistJob(entry);
    return entry.record;
  }

  /**
   * 开始（或继续）翻译；同一文献同时只允许一个任务（重复调用返回现有任务）。
   *
   * 对 interrupted/stopped/failed/partial 都是同一条非 force 续跑路径：只补缺失/
   * 为空的段；只有显式 `force: true` 才覆盖已译段。
   */
  start(documentId: string, options: TranslationJobOptions = {}): TranslationJobRecord {
    const existing = this.jobs.get(documentId);
    if (existing?.record.status === 'running') return existing.record;
    if (!this.store.getDocument(documentId)) throw new Error('文档不存在');
    const config = this.requireConfig();
    const targetLanguage = (options.targetLanguage ?? config.targetLanguage).trim();
    if (!targetLanguage) throw new Error('目标语言不能为空');
    const controller = new AbortController();
    const record: TranslationJobRecord = {
      documentId,
      targetLanguage,
      status: 'running',
      total: 0,
      done: 0,
      failed: 0,
      skipped: 0,
      currentPage: null,
      error: '',
      startedAt: nowIso(),
      updatedAt: nowIso()
    };
    const untrack = this.requests?.track([documentId], controller) ?? (() => {});
    const entry: JobEntry = {
      record,
      controller,
      untrack,
      configFingerprint: translationConfigFingerprint(config, targetLanguage)
    };
    this.jobs.set(documentId, entry);
    // 先落 running 再开跑：进程若在此之后崩溃，启动迁移会把 running 如实改判 interrupted。
    this.persistJob(entry);
    void this.execute(entry, config, targetLanguage, options).finally(() => {
      entry.untrack();
      // 保留最近任务 30 分钟，供界面轮询到终态；之后自动清掉，避免长跑内存。
      const timer = setTimeout(() => {
        if (this.jobs.get(documentId) === entry) this.jobs.delete(documentId);
      }, 30 * 60 * 1000);
      timer.unref?.();
    });
    return record;
  }

  /** 执行一次翻译并把终态（done/partial/stopped/failed）如实落库。 */
  private async execute(
    entry: JobEntry,
    config: TranslationModelConfig,
    targetLanguage: string,
    options: TranslationJobOptions
  ): Promise<void> {
    try {
      await this.run(entry, config, targetLanguage, options);
    } catch (error) {
      const aborted = entry.controller.signal.aborted;
      const message = error instanceof Error ? error.message : String(error);
      entry.record = {
        ...entry.record,
        status: aborted ? 'stopped' : 'failed',
        error: aborted ? entry.record.error || '用户已停止' : message,
        updatedAt: nowIso()
      };
    } finally {
      this.persistJob(entry);
    }
  }

  /** 任务快照落库；失败不阻断翻译（内存态仍可读），但下次启动会丢失这条进度。 */
  private persistJob(entry: JobEntry): void {
    try {
      this.store.saveTranslationJob(entry.record, entry.configFingerprint);
    } catch {
      // 落库失败只影响跨重启可见性，不应该让正在跑的翻译任务中断。
    }
  }

  private requireConfig(): TranslationModelConfig {
    const base = currentTranslationConfig(this.store);
    // 用途分配优先：绑定后端点/模型/协议/密钥都来自服务商注册表；未绑定时回退旧配置。
    const binding = resolveTaskModel(this.store.getSettings(), this.secrets, 'translation');
    const config: TranslationModelConfig = binding
      ? {
          ...base,
          baseUrl: binding.baseUrl,
          model: binding.modelId,
          apiKey: binding.apiKey,
          apiType: binding.apiType,
          authType: binding.authType,
          headers: binding.headers
        }
      : { ...base, apiKey: this.secrets.get(TRANSLATION_API_KEY_SECRET) ?? undefined };
    if (!config.baseUrl) {
      throw new Error(
        '尚未指定翻译模型：请到「设置 → 模型服务 → 用途分配」为「翻译」选择一个已配置的模型'
      );
    }
    if (!config.model) {
      throw new Error('尚未指定翻译模型名称：请到「设置 → 模型服务 → 用途分配」重新选择');
    }
    const key = config.apiKey;
    if (!key) {
      let local = false;
      try {
        const host = new URL(config.baseUrl).hostname;
        local =
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host === '::1' ||
          host.endsWith('.local') ||
          /^127\./.test(host) ||
          /^10\./.test(host) ||
          /^192\.168\./.test(host) ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(host);
      } catch {
        local = false;
      }
      if (!local) {
        throw new Error('翻译模型缺少 API Key：请到「设置 → 模型服务」为对应服务商填写密钥');
      }
    }
    return config;
  }

  /** 写一页进度；status 为空时按 done/total 自动判定（未完成→translating）。 */
  private savePageProgress(
    documentId: string,
    progress: PageProgress,
    engine: string,
    targetLanguage: string,
    status?: TranslationPageRecord['status'],
    error = ''
  ): void {
    const resolvedStatus: TranslationPageRecord['status'] =
      status ?? (progress.done >= progress.total ? 'done' : 'translating');
    this.store.saveTranslationPageRecord(
      {
        documentId,
        page: progress.page,
        sourceHash: sumHash(progress.sources),
        engine,
        status: resolvedStatus,
        error,
        done: progress.done,
        total: progress.total,
        updated: nowIso()
      },
      targetLanguage
    );
  }

  /**
   * 任务收口：把每一页的最终状态如实写库。
   * - 锚点全部完成 → done；
   * - 有失败锚点 → error（带错误信息，界面显示失败段）；
   * - 其余（停止/中断/待续跑）→ pending（不假装完成，也不伪造错误）。
   */
  private finalizePageProgress(
    documentId: string,
    progressByPage: Map<number, PageProgress>,
    engine: string,
    targetLanguage: string,
    error: string
  ): void {
    for (const progress of progressByPage.values()) {
      if (progress.done >= progress.total) {
        this.savePageProgress(documentId, progress, engine, targetLanguage, 'done');
      } else if (progress.failed > 0) {
        this.savePageProgress(documentId, progress, engine, targetLanguage, 'error', error);
      } else {
        this.savePageProgress(documentId, progress, engine, targetLanguage, 'pending');
      }
    }
  }

  /**
   * 执行整篇/单页翻译。
   *
   * 与旧实现的差别：不再「一页一次请求」，而是把待译锚点按 token 预算切片
   * （可能跨页）；单批失败只记 failed 并继续，连续 2 批失败或 fatal 才终止；
   * 结束时 failed>0 → status partial（可继续翻译补缺失段）。
   */
  private async run(
    entry: JobEntry,
    config: TranslationModelConfig,
    targetLanguage: string,
    options: TranslationJobOptions
  ): Promise<void> {
    const documentId = entry.record.documentId;
    const document = this.store.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const seeds = await buildAnchorSeeds(this.store, documentId, options.page);
    if (seeds.length === 0) {
      throw new Error(
        '没有可翻译的内容块。扫描版请先在阅读工具栏完成 OCR，再回到翻译窗口。'
      );
    }
    const anchors = this.store.saveTranslationAnchors(documentId, targetLanguage, seeds);
    // 稳定顺序：页序 → 页内段序（切片、失败统计与界面顺序都依赖它）。
    const ordered = [...anchors].sort(
      (left, right) => left.page - right.page || left.segment - right.segment
    );
    const existingByAnchor = new Map(
      this.store
        .listTranslationSegments(documentId)
        .filter((segment) => segment.targetLanguage === targetLanguage)
        .map((segment) => [segment.anchorId, segment] as const)
    );
    // force 才覆盖已译段；非 force 只补缺失/为空/非 done 的段 —— 续跑基础。
    // 已经人工改译（origin=user, status=done, 有文字）的段同样不会被覆盖。
    const pending = ordered.filter((anchor) => {
      if (options.force) return true;
      const existing = existingByAnchor.get(anchor.id);
      return !existing || existing.status !== 'done' || !existing.text.trim();
    });
    const skipped = ordered.length - pending.length;

    // 页级进度：done 含续跑前已完成的段；force 时视为 0（这些段会被重译覆盖）。
    const progressByPage = new Map<number, PageProgress>();
    let initialDone = 0;
    for (const anchor of ordered) {
      let progress = progressByPage.get(anchor.page);
      if (!progress) {
        progress = { page: anchor.page, total: 0, done: 0, failed: 0, sources: [] };
        progressByPage.set(anchor.page, progress);
      }
      progress.total += 1;
      progress.sources.push(anchor.source);
      if (!options.force) {
        const existing = existingByAnchor.get(anchor.id);
        if (existing && existing.status === 'done' && existing.text.trim()) {
          progress.done += 1;
          initialDone += 1;
        }
      }
    }

    // 内置经验预算（不支持用户配置）：输出上限固定 4096，原文按每批 1800 token 切片。
    const budget = translationBudget();
    const batches = sliceByCapacity(pending, budget.sourceTokens);

    entry.record = {
      ...entry.record,
      total: ordered.length,
      done: initialDone,
      failed: 0,
      skipped,
      currentPage: pending.length > 0 ? pending[0]!.page : null,
      error: '',
      updatedAt: nowIso()
    };
    this.persistJob(entry);
    // 先把每页起始状态落库：没有待译段→done，否则 translating（停止后可续跑）。
    for (const progress of progressByPage.values()) {
      this.savePageProgress(documentId, progress, config.model, targetLanguage);
    }

    let consecutiveFailures = 0;
    let lastPage: number | null = pending.length > 0 ? pending[0]!.page : null;

    try {
      for (const batch of batches) {
        if (entry.controller.signal.aborted) break;
        const batchPages = [...new Set(batch.map((piece) => piece.anchor.page))];
        lastPage = batch[batch.length - 1]!.anchor.page;
        entry.record = {
          ...entry.record,
          currentPage: batch[0]!.anchor.page,
          updatedAt: nowIso()
        };
        // 本批涉及的父锚点（拆分子块只算一次）。
        const parents: TranslationAnchorRecord[] = [];
        const seenParents = new Set<string>();
        for (const piece of batch) {
          if (seenParents.has(piece.anchor.id)) continue;
          seenParents.add(piece.anchor.id);
          parents.push(piece.anchor);
        }
        const savedParents = new Set<string>();
        try {
          const promptAnchors: PromptAnchor[] = batch.map((piece) => ({
            id: piece.id,
            source: piece.text,
            kind: piece.anchor.kind,
            sectionTitle: piece.anchor.sectionTitle
          }));
          const translated = await this.translateAnchors(
            config,
            document.name,
            promptAnchors,
            budget.outputTokens,
            entry.controller.signal
          );
          await this.assertTranslatedContentAllowed(translated);
          // 子块译文按父锚点聚合；子块 id 只在 prompt 内有效，落库仍写父锚点。
          const textByParent = new Map<string, string[]>();
          for (const piece of batch) {
            const text = translated.get(piece.id);
            if (text == null) {
              throw new TranslationOutputError('模型漏译了 ' + piece.id + ' 段');
            }
            const list = textByParent.get(piece.anchor.id) ?? [];
            list[piece.part] = text;
            textByParent.set(piece.anchor.id, list);
          }
          for (const anchor of parents) {
            if (entry.controller.signal.aborted) break;
            const parts = textByParent.get(anchor.id) ?? [];
            const text =
              parts.length > 1 ? joinTranslatedParts(parts) : (parts[0] ?? '').trim();
            if (!text) throw new TranslationOutputError('模型返回了空译文');
            this.store.saveTranslationSegment({
              anchor,
              text,
              engine: config.model,
              service: 'openai-compatible',
              targetLanguage,
              status: 'done'
            });
            savedParents.add(anchor.id);
            const progress = progressByPage.get(anchor.page);
            if (progress) progress.done += 1;
            entry.record = {
              ...entry.record,
              done: entry.record.done + 1,
              updatedAt: nowIso()
            };
          }
          if (entry.controller.signal.aborted) break;
          for (const page of batchPages) {
            const progress = progressByPage.get(page);
            if (progress) {
              this.savePageProgress(documentId, progress, config.model, targetLanguage);
            }
          }
          consecutiveFailures = 0;
          entry.record = { ...entry.record, currentPage: lastPage, updatedAt: nowIso() };
          this.persistJob(entry);
        } catch (error) {
          if (entry.controller.signal.aborted) break;
          const message = error instanceof Error ? error.message : String(error);
          // 本批没成功落库的父锚点记为失败；已保存的保持 done（续跑只补失败/缺失）。
          for (const anchor of parents) {
            if (savedParents.has(anchor.id)) continue;
            const progress = progressByPage.get(anchor.page);
            if (progress) progress.failed += 1;
            entry.record = {
              ...entry.record,
              failed: entry.record.failed + 1,
              updatedAt: nowIso()
            };
          }
          for (const page of batchPages) {
            const progress = progressByPage.get(page);
            if (!progress) continue;
            this.savePageProgress(
              documentId,
              progress,
              config.model,
              targetLanguage,
              progress.done >= progress.total ? 'done' : 'error',
              message
            );
          }
          entry.record = { ...entry.record, error: message, updatedAt: nowIso() };
          this.persistJob(entry);
          // fatal（400/401/403/404 等配置类）不重试、不续跑，直接终止整个任务。
          if (error instanceof ModelRequestError && error.fatal) throw error;
          consecutiveFailures += 1;
          if (consecutiveFailures >= 2) {
            throw new Error(`连续两批翻译失败：${message}`);
          }
        }
      }

      const aborted = entry.controller.signal.aborted;
      const failed = entry.record.failed;
      const status: TranslationJobStatus = aborted
        ? 'stopped'
        : failed > 0
          ? 'partial'
          : 'done';
      entry.record = {
        ...entry.record,
        status,
        currentPage: status === 'done' ? null : lastPage,
        error: aborted ? entry.record.error || '用户已停止' : entry.record.error,
        updatedAt: nowIso()
      };
    } finally {
      // 无论正常结束、停止还是 fatal 终止，页级状态都收口成可续跑的真实状态。
      this.finalizePageProgress(
        documentId,
        progressByPage,
        config.model,
        targetLanguage,
        entry.record.error
      );
    }
  }

  /**
   * 译文落库前的「合成结果」审核：本机规则命中时，调用翻译服务商的 moderation 接口复核。
   * 只拦明确违法内容；复核不可用时按保守策略拦截（与对话输出同一套规则）。
   */
  private async assertTranslatedContentAllowed(translated: Map<string, string>): Promise<void> {
    const joined = [...translated.values()].join('\n').trim();
    if (!joined) return;
    const hit = scanGeneratedContent(joined);
    if (!hit) return;
    let binding = null;
    try {
      binding = resolveTaskModel(this.store.getSettings(), this.secrets, 'translation');
    } catch {
      binding = null;
    }
    const review = await reviewTranslationContent(this.store, this.secrets, binding, joined);
    if (review.verdict === 'safe') return;
    throw new Error(
      '内容安全策略拦截（疑似' +
        hit.label +
        '），本批译文未保存' +
        (review.verdict === 'unsafe' ? '（moderation 判定违规）' : '（二次判定不可用）')
    );
  }

  /**
   * 调用模型翻译一批原文块。
   *
   * 重试策略（与「不重放未确认收费请求」的硬约束对应）：
   * - 第一次请求一旦抛错（超时/网络/中断/HTTP 4xx/5xx），结果是否计费无法确认，
   *   **绝不自动重放**，直接交给批次层记失败或终止；
   * - 只有响应已收到但内容不可用（不是合法 JSON / 漏译）才带纠正提示重试一次，
   *   且只重试一次，不循环。
   */
  private async translateAnchors(
    config: TranslationModelConfig,
    documentTitle: string,
    anchors: readonly PromptAnchor[],
    outputTokens: number,
    signal: AbortSignal
  ): Promise<Map<string, string>> {
    const key = config.apiKey;
    const expected = anchors.map((anchor) => anchor.id);
    const maxTokens = outputTokens > 0 ? outputTokens : undefined;
    const messages = buildTranslationMessages(config, documentTitle, anchors);
    const response = await requestChatCompletion(config, key, messages, signal, {
      maxTokens,
      // 翻译是非对话机器调用：DeepSeek 端点显式关闭思考模式（其它服务商请求体不变）。
      disableThinking: true,
      task: 'translation'
    });
    try {
      return this.parseTranslationOutput(response.text, expected);
    } catch (error) {
      if (!(error instanceof TranslationOutputError)) throw error;
      if (signal.aborted) throw new ModelRequestError('翻译已停止');
      // 响应已收到，只是不可用：这一批允许带纠正提示再请求一次（仍受 abort 约束）。
      const retryMessages = [
        ...messages,
        {
          role: 'user' as const,
          content:
            '上次输出无法解析。请只输出 JSON 数组，元素为 {"id":"原 id","text":"译文"}，不要任何解释。'
        }
      ];
      const retry = await requestChatCompletion(config, key, retryMessages, signal, {
        maxTokens,
        disableThinking: true,
        task: 'translation.retry'
      });
      return this.parseTranslationOutput(retry.text, expected);
    }
  }

  /** 解析并校验模型输出：不是合法 JSON 或漏译都归为「结果已确认但不可用」。 */
  private parseTranslationOutput(raw: string, expectedIds: string[]): Map<string, string> {
    let parsed: Map<string, string>;
    try {
      parsed = parseTranslationJson(raw, expectedIds);
    } catch (error) {
      throw new TranslationOutputError(
        error instanceof Error ? error.message : '模型返回的译文不是有效 JSON'
      );
    }
    const missing = expectedIds.filter((id) => !parsed.get(id)?.trim());
    if (missing.length > 0) {
      throw new TranslationOutputError('模型漏译了 ' + missing.length + ' 段');
    }
    return parsed;
  }

  /** 单段重译：只更新这一段的当前译文，旧修订保留。 */
  async retranslateSegment(
    documentId: string,
    segmentId: string,
    targetLanguage?: string
  ): Promise<TranslationSegmentRecord> {
    const config = this.requireConfig();
    const segment = this.store.getTranslationSegment(documentId, segmentId);
    if (!segment) throw new Error('译文段不存在');
    const anchor = this.store.getTranslationAnchor(documentId, segment.anchorId);
    if (!anchor) throw new Error('原文锚点不存在');
    const language = (targetLanguage ?? segment.targetLanguage ?? config.targetLanguage).trim();
    // 重译同样走内置经验预算：请求输出上限固定 4096。
    const budget = translationBudget();
    const translated = await this.translateAnchors(
      config,
      this.store.getDocument(documentId)?.name ?? '',
      [{ id: anchor.id, source: anchor.source, kind: anchor.kind, sectionTitle: anchor.sectionTitle }],
      budget.outputTokens,
      new AbortController().signal
    );
    const text = translated.get(anchor.id);
    if (text == null) throw new Error('模型没有返回这一段译文');
    await this.assertTranslatedContentAllowed(translated);
    return this.store.saveTranslationSegment({
      anchor,
      text,
      engine: config.model,
      service: 'openai-compatible',
      targetLanguage: language,
      status: 'done',
      forceRevision: true
    }).segment;
  }

  async probe(targetLanguage?: string): Promise<{
    ok: boolean;
    message: string;
    latency_ms: number;
    sample: string;
  }> {
    const config = this.requireConfig();
    const key = config.apiKey;
    try {
      const response = await requestChatCompletion(
        { ...config, timeoutMs: Math.min(config.timeoutMs, 30_000) },
        key,
        buildTranslationMessages(
          { ...config, targetLanguage: targetLanguage ?? config.targetLanguage },
          '连接测试',
          [{ id: 'probe', source: 'The library is open.', kind: 'paragraph' }]
        ),
        undefined,
        { disableThinking: true, task: 'translation.probe' }
      );
      const parsed = parseTranslationJson(response.text, ['probe']);
      return {
        ok: true,
        message: '连接成功，模型已返回译文。',
        latency_ms: response.latencyMs,
        sample: parsed.get('probe') ?? ''
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
        latency_ms: 0,
        sample: ''
      };
    }
  }

  /** 页面视图：未翻译时也返回锚点，界面可先展示原文与「翻译本页」。 */
  async getPagePayload(
    documentId: string,
    page: number,
    targetLanguage?: string
  ): Promise<TranslationPagePayload> {
    const document = this.store.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    if (!Number.isInteger(page) || page < 1 || page > document.pages) {
      throw new Error('页码超出范围');
    }
    const config = currentTranslationConfig(this.store);
    const language = (targetLanguage ?? config.targetLanguage).trim();
    let segments = this.store
      .listTranslationSegments(documentId, page)
      .filter((segment) => !language || !segment.targetLanguage || segment.targetLanguage === language);
    let anchors = this.store
      .listTranslationAnchors(documentId)
      .filter((anchor) => anchor.page === page);
    if (anchors.length === 0) {
      try {
        const seeds = await buildAnchorSeeds(this.store, documentId, page);
        if (seeds.length > 0) {
          anchors = this.store.saveTranslationAnchors(documentId, language, seeds);
        }
      } catch {
        // 内容块识别失败不影响已有译文展示。
      }
    }
    if (anchors.length > 0) {
      const anchorIds = new Set(anchors.map((anchor) => anchor.id));
      // 当前识别结果里已经不存在的旧锚点不再混进当前页译文；旧批注仍可通过 revision 追溯。
      segments = segments.filter((segment) => !segment.anchorId || anchorIds.has(segment.anchorId));
    }
    let pageSize: { width: number; height: number } | null = null;
    try {
      const layout = await this.store.getPageLayout(documentId, page);
      if (layout?.width && layout?.height && layout.width > 1 && layout.height > 1) {
        pageSize = { width: layout.width, height: layout.height };
      }
    } catch {
      pageSize = null;
    }
    const pageRecord =
      this.store.listTranslationPageRecords(documentId).find((item) => item.page === page) ?? null;
    return {
      documentId,
      page,
      pageSize,
      targetLanguage: language,
      pageRecord,
      segments,
      anchors
    };
  }

  listPages(documentId: string): TranslationPageSummary[] {
    return this.store.listTranslationPageRecords(documentId).map((record) => ({
      page: record.page,
      status: record.status,
      done: record.done,
      total: record.total,
      error: record.error,
      updated: record.updated
    }));
  }

  summary(documentId: string): {
    documentId: string;
    targetLanguage: string;
    pages: number;
    translatedPages: number;
    totalSegments: number;
    translatedSegments: number;
    status: 'none' | 'partial' | 'running' | 'done' | 'error';
    updated: string;
  } {
    const document = this.store.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const config = currentTranslationConfig(this.store);
    const pageRecords = this.store.listTranslationPageRecords(documentId);
    const counts = this.store.getTranslationCounts(documentId);
    const job = this.getJob(documentId);
    const translatedPages = pageRecords.filter(
      (record) => record.status === 'done' && record.total > 0
    ).length;
    const hasError = pageRecords.some((record) => record.status === 'error');
    const status =
      job.status === 'running'
        ? 'running'
        : counts.translated === 0
          ? 'none'
          : hasError
            ? 'error'
            : translatedPages >= pageRecords.filter((record) => record.total > 0).length &&
                counts.translated >= counts.anchors
              ? 'done'
              : 'partial';
    const updated =
      pageRecords
        .map((record) => record.updated)
        .sort()
        .at(-1) ?? '';
    return {
      documentId,
      targetLanguage: config.targetLanguage,
      pages: document.pages,
      translatedPages,
      totalSegments: Math.max(counts.anchors, counts.segments),
      translatedSegments: counts.translated,
      status,
      updated
    };
  }
}
