/**
 * 研究助手 / 阅读伙伴的 OCR 执行策略（策略 B1：本机同步；远端两阶段、批准后后台识别）。
 *
 * - 本机 Tesseract 不出本机、无费用：直接识别（仍受每会话/每文献的滚动预算限制）。
 * - MinerU / 视觉模型会把页面图像发送到第三方：工具调用立即返回「需要确认」，
 *   不占用宿主的 MCP 工具超时；用户在应用的「识别请求」卡里批准后，Core 在后台识别并写库。
 *   之后助手再次调用或读取页文字即可拿到结果；批准前不渲染、不上传任何页面。
 * - 已识别页永远跳过：重试/再次请求不会重复上传（避免 MinerU 额度与费用重复消耗）。
 * - 识别结果统一写 page_edits(origin="ocr")，检索、引用定位和助手读取都复用。
 */
import { randomUUID } from "node:crypto";
import type { ParsingMode } from "@studianda/shared";
import { parsingConfigForUse, ParsingConfigError } from "../parsing-config.js";
import { resolveTaskModel } from "../model-providers.js";
import { findDeepSeekOcrProvider } from "../deepseek-ocr.js";
import { recognizePage } from "../ocr.js";
import type { SecretStore } from "../secrets.js";
import type { Store } from "../store.js";

/** 等待用户确认识别的时长：超时自动取消，绝不上传页面图像。 */
export const AGENT_OCR_APPROVAL_TTL_MS = 2 * 60 * 1000;
/** 已结束请求保留时长：给界面轮询收尾、给助手再次调用时复用结果。 */
export const AGENT_OCR_RECENT_MS = 2 * 60 * 1000;
/** 后台识别的兜底上限：超过就标记失败，避免请求永远停在 running。 */
const AGENT_OCR_RUNNING_TIMEOUT_MS = 10 * 60 * 1000;
/** 本机自动识别的滚动窗口与页数上限（同一会话 + 同一篇文献）。 */
export const AGENT_OCR_BUDGET_WINDOW_MS = 10 * 60 * 1000;
export const AGENT_OCR_BUDGET_MAX_PAGES = 12;

export type AgentOcrRequestStatus =
  | "pending"
  | "approved"
  | "denied"
  | "expired"
  | "cancelled"
  | "running"
  | "done"
  | "failed";

/** 待用户确认的远端识别请求（只包含 MinerU / 视觉模型；本机识别不经过确认）。 */
export interface AgentOcrRequestRecord {
  id: string;
  agentName: string;
  documentId: string;
  documentName: string;
  pageStart: number;
  pageEnd: number;
  pageCount: number;
  mode: "mineru_online" | "mineru_agent" | "provider_vision" | "deepseek_ocr";
  /** 人读的识别方式，例如「MinerU 在线精准解析」。 */
  engineLabel: string;
  /** 页面图像会被发送到哪里，例如 mineru.net 或视觉模型服务的主机名。 */
  destination: string;
  created: string;
  expiresAt: string;
  status: AgentOcrRequestStatus;
  startedAt?: string;
  finishedAt?: string;
  /** 最近一页使用的识别引擎。 */
  engine?: string;
  /** 本次实际识别 / 原本已识别 / 失败的页数。 */
  done?: number;
  skipped?: number;
  failed?: number;
  errors?: Array<{ page: number; message: string }>;
}

interface ApprovalEntry {
  request: AgentOcrRequestRecord;
  timer: NodeJS.Timeout | null;
}

function requestKey(input: Pick<AgentOcrRequestRecord, "agentName" | "documentId" | "pageStart" | "pageEnd" | "mode">): string {
  return [input.agentName, input.documentId, input.pageStart, input.pageEnd, input.mode].join("|");
}

/**
 * 远端识别确认表（进程内）。
 *
 * 请求创建后立即返回（不再阻塞工具调用）；用户批准后由 agent-routes 启动后台识别，
 * 状态依次是 pending → approved → running → done/failed。拒绝/超时/取消都是终态，
 * 终态记录保留 AGENT_OCR_RECENT_MS，期间助手再次请求同一页范围会复用结果而不是重复上传。
 */
export class AgentOcrApprovals {
  private readonly entries = new Map<string, ApprovalEntry>();
  private readonly ttlMs: number;
  private readonly recentMs: number;

  constructor(options: { ttlMs?: number; recentMs?: number } = {}) {
    this.ttlMs = Math.max(1_000, options.ttlMs ?? AGENT_OCR_APPROVAL_TTL_MS);
    this.recentMs = Math.max(1_000, options.recentMs ?? AGENT_OCR_RECENT_MS);
  }

  /** 登记一次远端识别；同一 (会话/文献/页范围/方式) 已有记录时直接复用。 */
  request(input: Omit<AgentOcrRequestRecord, "id" | "created" | "expiresAt" | "status">): AgentOcrRequestRecord {
    const existing = this.find(input);
    if (existing) return { ...existing.request };
    const created = Date.now();
    const request: AgentOcrRequestRecord = {
      ...input,
      id: randomUUID(),
      created: new Date(created).toISOString(),
      expiresAt: new Date(created + this.ttlMs).toISOString(),
      status: "pending"
    };
    const entry: ApprovalEntry = { request, timer: null };
    this.entries.set(request.id, entry);
    this.schedule(entry, this.ttlMs, () => this.expire(entry));
    return { ...request };
  }

  get(id: string): AgentOcrRequestRecord | null {
    const entry = this.entries.get(id);
    return entry ? { ...entry.request } : null;
  }

  /** 查找同一 (会话/文献/页范围/方式) 的现有记录（含终态），用于复用结果而不是重复请求。 */
  lookup(input: Omit<AgentOcrRequestRecord, "id" | "created" | "expiresAt" | "status">): AgentOcrRequestRecord | null {
    const entry = this.find(input);
    return entry ? { ...entry.request } : null;
  }

  /** 列表：pending 用于确认卡；running/done/failed 用于「识别完成，继续」提示；终态保留一小段时间。 */
  list(agentName?: string): AgentOcrRequestRecord[] {
    return [...this.entries.values()]
      .map((entry) => entry.request)
      .filter((request) => !agentName || request.agentName === agentName)
      .sort((left, right) => left.created.localeCompare(right.created))
      .map((request) => ({ ...request }));
  }

  /** 用户决定（只接受 pending）；批准后由调用方启动后台识别。 */
  decide(id: string, status: "approved" | "denied"): AgentOcrRequestRecord | null {
    const entry = this.entries.get(id);
    if (!entry || entry.request.status !== "pending") return null;
    entry.request.status = status;
    if (status === "denied") {
      entry.request.finishedAt = new Date().toISOString();
      this.scheduleRemoval(entry);
    } else {
      this.schedule(entry, this.ttlMs, () => this.expire(entry));
    }
    return { ...entry.request };
  }

  /** 用户批准后开始后台识别。 */
  markRunning(id: string): void {
    const entry = this.entries.get(id);
    if (!entry || entry.request.status !== "approved") return;
    entry.request.status = "running";
    entry.request.startedAt = new Date().toISOString();
    this.schedule(entry, AGENT_OCR_RUNNING_TIMEOUT_MS, () => {
      this.finish(id, { status: "failed", errors: [{ page: entry.request.pageStart, message: "后台识别超时" }] });
    });
  }

  /** 后台识别结束：写入统计并进入 done/failed 终态。 */
  finish(id: string, patch: Partial<Pick<AgentOcrRequestRecord, "status" | "engine" | "done" | "skipped" | "failed" | "errors">>): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.request.status !== "running" && entry.request.status !== "approved") return;
    Object.assign(entry.request, patch);
    entry.request.finishedAt = new Date().toISOString();
    this.scheduleRemoval(entry);
  }

  /** 宿主取消工具调用 / 撤销授权时，取消该会话的待确认请求。 */
  cancelForAgent(agentName: string, documentId?: string): number {
    let cancelled = 0;
    for (const entry of this.entries.values()) {
      if (entry.request.status !== "pending" || entry.request.agentName !== agentName) continue;
      if (documentId && entry.request.documentId !== documentId) continue;
      entry.request.status = "cancelled";
      entry.request.finishedAt = new Date().toISOString();
      this.scheduleRemoval(entry);
      cancelled += 1;
    }
    return cancelled;
  }

  /** 仅供测试。 */
  reset(): void {
    for (const entry of this.entries.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.entries.clear();
  }

  private find(input: Parameters<AgentOcrApprovals["request"]>[0]): ApprovalEntry | null {
    const key = requestKey(input);
    for (const entry of this.entries.values()) {
      if (requestKey(entry.request) === key) return entry;
    }
    return null;
  }

  private expire(entry: ApprovalEntry): void {
    if (entry.request.status !== "pending" && entry.request.status !== "approved") return;
    entry.request.status = "expired";
    entry.request.finishedAt = new Date().toISOString();
    this.scheduleRemoval(entry);
  }

  private schedule(entry: ApprovalEntry, ms: number, run: () => void): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(run, ms);
    entry.timer.unref?.();
  }

  private scheduleRemoval(entry: ApprovalEntry): void {
    this.schedule(entry, this.recentMs, () => this.entries.delete(entry.request.id));
  }
}

/** 本机自动识别的滚动预算：同一会话最多每 10 分钟自动识别 12 页。 */
export class AgentOcrBudget {
  private readonly spent = new Map<string, { pages: number; resetAt: number }>();

  /** 记一次本机自动识别；超出上限时返回 false（本次不消耗额度）。 */
  take(agentName: string, documentId: string, pages: number, now = Date.now()): boolean {
    const key = agentName + "|" + documentId;
    const existing = this.spent.get(key);
    const window = existing && existing.resetAt > now ? existing : { pages: 0, resetAt: now + AGENT_OCR_BUDGET_WINDOW_MS };
    if (window.pages + pages > AGENT_OCR_BUDGET_MAX_PAGES) {
      this.spent.set(key, window);
      return false;
    }
    window.pages += pages;
    this.spent.set(key, window);
    if (this.spent.size > 50) {
      for (const [itemKey, item] of this.spent) {
        if (item.resetAt <= now) this.spent.delete(itemKey);
      }
    }
    return true;
  }

  /** 仅供测试。 */
  reset(): void {
    this.spent.clear();
  }
}

/** 进程内单例：路由与工具调用共享同一份请求表与预算。 */
export const agentOcrApprovals = new AgentOcrApprovals();
export const agentOcrBudget = new AgentOcrBudget();

export interface AgentOcrRunInput {
  store: Store;
  secrets: SecretStore;
  agentName: string;
  documentId: string;
  start: number;
  end: number;
}

/**
 * 工具调用拿到的结果：远端识别不再阻塞——status 为 approval_required / running 时，
 * 助手应告诉用户去授权栏确认，等确认完成后再调用或读取页文字。
 */
export interface AgentOcrRangeResult {
  documentId: string;
  pageStart: number;
  pageEnd: number;
  mode: ParsingMode;
  engineLabel: string;
  destination: string;
  status: "done" | "approval_required" | "running" | "denied" | "expired" | "cancelled" | "failed";
  /** true = 本机自动识别（没有经过用户确认，页面图像没有出本机）。 */
  auto: boolean;
  /** true = 用户已批准过这次远端识别。 */
  approved: boolean;
  requestId?: string;
  expiresAt?: string;
  engine?: string;
  pages?: Array<{ page: number; text: string }>;
  skipped?: number;
  errors?: Array<{ page: number; message: string }>;
  /** 给模型看的下一步说明。 */
  note: string;
}

/** 识别方式的人读名称与外发目标；provider_vision 未绑定视觉模型时返回 null。 */
function describeOcrTarget(
  store: Store,
  secrets: SecretStore,
  mode: ParsingMode
): { engineLabel: string; destination: string } | null {
  if (mode === "mineru_online") return { engineLabel: "MinerU 在线精准解析", destination: "mineru.net" };
  if (mode === "mineru_agent") return { engineLabel: "MinerU 轻量解析", destination: "mineru.net" };
  if (mode === "provider_vision") {
    const binding = resolveTaskModel(store.getSettings(), secrets, "vision");
    if (!binding) return null;
    let host = binding.baseUrl;
    try { host = new URL(binding.baseUrl).host || binding.baseUrl; } catch { /* 保留原值 */ }
    return {
      engineLabel: "模型视觉识别（" + binding.providerName + "/" + binding.modelId + "）",
      destination: host
    };
  }
  if (mode === "deepseek_ocr") {
    // 与视觉模型同一条「用户自己的服务商」路径：复用「模型服务」里的 DeepSeek API Key；
    // 未配置时返回 null，由调用方给出指向「模型服务」的提示，绝不静默改用本机。
    const provider = findDeepSeekOcrProvider(store, secrets);
    if (!provider) return null;
    let host = provider.baseUrl;
    try { host = new URL(provider.baseUrl).host || provider.baseUrl; } catch { /* 保留原值 */ }
    return { engineLabel: "DeepSeek OCR（" + provider.providerName + "）", destination: host };
  }
  return { engineLabel: "本机 Tesseract（离线）", destination: "仅本机" };
}

function ocrErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isCachedOcrPage(store: Store, documentId: string, page: number): boolean {
  return store.getPageEdit(documentId, page)?.origin === "ocr";
}

interface RangeOutcome {
  pages: Array<{ page: number; text: string }>;
  errors: Array<{ page: number; message: string }>;
  engine: string;
  done: number;
  skipped: number;
}

/** 识别一段页：已识别页直接复用文字，不再上传/再识别。 */
async function executeRange(
  store: Store,
  secrets: SecretStore,
  documentId: string,
  start: number,
  end: number
): Promise<RangeOutcome> {
  const pages: Array<{ page: number; text: string }> = [];
  const errors: Array<{ page: number; message: string }> = [];
  let engine = "";
  let done = 0;
  let skipped = 0;
  for (let page = start; page <= end; page += 1) {
    if (isCachedOcrPage(store, documentId, page)) {
      skipped += 1;
      pages.push({ page, text: store.getPageText(documentId, page) });
      continue;
    }
    try {
      const result = await recognizePage(store, secrets, documentId, page);
      engine = result.engine || engine;
      done += 1;
      pages.push({ page, text: result.text ?? "" });
    } catch (error) {
      errors.push({ page, message: ocrErrorMessage(error) });
    }
  }
  return { pages, errors, engine, done, skipped };
}

/** 用户批准后启动后台识别；立即返回，不阻塞工具调用。 */
export function beginApprovedOcr(store: Store, secrets: SecretStore, id: string): void {
  const record = agentOcrApprovals.get(id);
  if (!record || record.status !== "approved") return;
  agentOcrApprovals.markRunning(id);
  void executeRange(store, secrets, record.documentId, record.pageStart, record.pageEnd)
    .then((outcome) => {
      const failed = outcome.errors.length;
      if (outcome.pages.length === 0) {
        agentOcrApprovals.finish(id, {
          status: "failed",
          engine: outcome.engine,
          done: outcome.done,
          skipped: outcome.skipped,
          failed,
          errors: outcome.errors
        });
        return;
      }
      agentOcrApprovals.finish(id, {
        status: "done",
        engine: outcome.engine,
        done: outcome.done,
        skipped: outcome.skipped,
        failed,
        errors: failed > 0 ? outcome.errors : undefined
      });
    })
    .catch((error) => {
      agentOcrApprovals.finish(id, {
        status: "failed",
        failed: 1,
        errors: [{ page: record.pageStart, message: ocrErrorMessage(error) }]
      });
    });
}

/**
 * 执行一次范围 OCR（单次最多 8 页，由 agent-core 限制）：
 * - 本机识别同步执行并返回文字；
 * - 远端识别立即返回 approval_required / running，不阻塞宿主工具调用；
 * - 所有已识别页都跳过，重试不会重复上传。
 */
export async function runAgentOcr(input: AgentOcrRunInput): Promise<AgentOcrRangeResult> {
  const document = input.store.getDocument(input.documentId);
  if (!document) throw new Error("not_found: document not found");
  const start = Math.max(1, Math.min(Math.trunc(input.start), document.pages));
  const end = Math.max(start, Math.min(Math.trunc(input.end), document.pages));
  const pageCount = end - start + 1;

  let config;
  try {
    config = parsingConfigForUse(input.store, input.secrets);
  } catch (error) {
    if (error instanceof ParsingConfigError) throw new Error("bad_request: " + error.message);
    throw error;
  }
  const target = describeOcrTarget(input.store, input.secrets, config.mode);

  const missing: number[] = [];
  for (let page = start; page <= end; page += 1) {
    if (!isCachedOcrPage(input.store, input.documentId, page)) missing.push(page);
  }
  const cachedPageTexts = (): Array<{ page: number; text: string }> => {
    const pages: Array<{ page: number; text: string }> = [];
    for (let page = start; page <= end; page += 1) {
      pages.push({ page, text: input.store.getPageText(input.documentId, page) });
    }
    return pages;
  };

  if (config.mode === "local") {
    if (missing.length > 0 && !agentOcrBudget.take(input.agentName, input.documentId, missing.length)) {
      throw new Error(
        "bad_request: 本机自动识别每 10 分钟最多 " + AGENT_OCR_BUDGET_MAX_PAGES + " 页（这篇已用完）。" +
        "请先继续读已识别的页；要识别整本，请让用户在阅读器里发起「整本 OCR」。"
      );
    }
    const outcome = await executeRange(input.store, input.secrets, input.documentId, start, end);
    if (outcome.pages.length === 0) {
      throw new Error("core_error: 识别失败：" + (outcome.errors[0]?.message ?? "未知原因"));
    }
    return {
      documentId: input.documentId,
      pageStart: start,
      pageEnd: end,
      mode: config.mode,
      engineLabel: target?.engineLabel ?? "本机 Tesseract（离线）",
      destination: target?.destination ?? "仅本机",
      status: "done",
      auto: true,
      approved: false,
      engine: outcome.engine,
      pages: outcome.pages,
      skipped: outcome.skipped,
      errors: outcome.errors.length > 0 ? outcome.errors : undefined,
      note:
        "本机 Tesseract 自动识别了第 " + start + "–" + end + " 页（离线，页面图像没有上传）；" +
        "回答里用一行说明已识别哪些页，并提醒识别结果可能出错、引用需核对原文。"
    };
  }

  if (!target) {
    throw new Error(
      config.mode === "deepseek_ocr"
        ? "bad_request: DeepSeek OCR 还没有可用的 DeepSeek API Key：请到「设置 → 模型服务」添加 DeepSeek 服务商并填写密钥（DeepSeek OCR 复用该密钥）。"
        : "bad_request: 模型视觉识别还没有绑定视觉模型：请到「设置 → 模型服务 → 用途分配」为「图片识别」选择模型。"
    );
  }
  const base = {
    documentId: input.documentId,
    pageStart: start,
    pageEnd: end,
    mode: config.mode,
    engineLabel: target.engineLabel,
    destination: target.destination,
    auto: false
  };

  const requestInput = {
    agentName: input.agentName,
    documentId: input.documentId,
    documentName: document.name,
    pageStart: start,
    pageEnd: end,
    pageCount,
    mode: config.mode,
    engineLabel: target.engineLabel,
    destination: target.destination
  };
  const existing = agentOcrApprovals.lookup(requestInput);

  // 全部页都已识别：不再发确认请求，也绝不上传。
  if (missing.length === 0) {
    return {
      ...base,
      status: "done",
      approved: Boolean(existing && existing.status !== "denied" && existing.status !== "expired" && existing.status !== "cancelled"),
      requestId: existing?.id,
      engine: existing?.engine,
      pages: cachedPageTexts(),
      skipped: pageCount,
      note:
        existing?.status === "done"
          ? "识别已完成（第 " + start + "–" + end + " 页），直接使用已有文字；不会再次发送页面图像。"
          : "第 " + start + "–" + end + " 页此前已经识别过，直接使用已有文字；不会再次发送页面图像。"
    };
  }

  const request = existing ?? agentOcrApprovals.request(requestInput);

  if (request.status === "pending") {
    return {
      ...base,
      status: "approval_required",
      approved: false,
      requestId: request.id,
      expiresAt: request.expiresAt,
      note:
        "已提交识别请求：第 " + start + "–" + end + " 页，方式 " + target.engineLabel + "，页面图像会发送到 " + target.destination + "。" +
        "请告诉用户到应用的「识别请求」卡里确认；确认后识别在后台进行。不要在本回合反复调用，稍后再调用本工具或读取 library.pages 即可拿到文字。"
    };
  }
  if (request.status === "approved") {
    beginApprovedOcr(input.store, input.secrets, request.id);
    return {
      ...base,
      status: "running",
      approved: true,
      requestId: request.id,
      note: "用户已批准，识别正在后台进行（第 " + start + "–" + end + " 页）。稍后再调用本工具或读取 library.pages 获取文字。"
    };
  }
  if (request.status === "running") {
    return {
      ...base,
      status: "running",
      approved: true,
      requestId: request.id,
      note: "识别正在进行（第 " + start + "–" + end + " 页）。稍后再读取。"
    };
  }
  if (request.status === "done") {
    return {
      ...base,
      status: "done",
      approved: true,
      requestId: request.id,
      engine: request.engine,
      pages: cachedPageTexts(),
      skipped: request.skipped,
      errors: request.errors,
      note: "识别已完成（第 " + start + "–" + end + " 页，方式 " + target.engineLabel + "）。可以继续回答；引用需核对原文。"
    };
  }
  if (request.status === "failed") {
    return {
      ...base,
      status: "failed",
      approved: true,
      requestId: request.id,
      errors: request.errors,
      note: "识别失败：" + (request.errors?.[0]?.message ?? "未知原因") + "。请告诉用户，不要立即重试。"
    };
  }
  return {
    ...base,
    status: request.status,
    approved: false,
    requestId: request.id,
    note:
      request.status === "denied"
        ? "用户拒绝了这次识别请求，没有上传任何页面。不要立即重试；可以改用本机识别或跳过这些页。"
        : request.status === "expired"
          ? "等待用户确认超时，已取消，没有上传任何页面。需要时请重新发起。"
          : "识别请求已被取消，没有上传任何页面。"
  };
}


