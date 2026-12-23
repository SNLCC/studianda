import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_OCR_BUDGET_MAX_PAGES,
  AGENT_OCR_BUDGET_WINDOW_MS,
  AgentOcrApprovals,
  AgentOcrBudget,
} from "../src/server/agent-ocr.js";

const base = {
  agentName: "dsh",
  documentId: "doc1",
  documentName: "扫描文献",
  pageStart: 12,
  pageEnd: 18,
  pageCount: 7,
  mode: "mineru_agent" as const,
  engineLabel: "MinerU 轻量解析",
  destination: "mineru.net",
};

afterEach(() => {
  vi.useRealTimers();
});

describe("AgentOcrApprovals", () => {
  it("creates a pending request once and reuses it for the same range", () => {
    const approvals = new AgentOcrApprovals();
    const first = approvals.request(base);
    expect(first.status).toBe("pending");
    const second = approvals.request({ ...base });
    expect(second.id).toBe(first.id);
    expect(approvals.list()).toHaveLength(1);
    approvals.reset();
  });

  it("moves approved requests through running to done", () => {
    const approvals = new AgentOcrApprovals();
    const record = approvals.request(base);
    expect(approvals.decide(record.id, "approved")?.status).toBe("approved");
    approvals.markRunning(record.id);
    expect(approvals.get(record.id)?.status).toBe("running");
    approvals.finish(record.id, { status: "done", done: 7, skipped: 0, failed: 0, engine: "mineru_agent" });
    expect(approvals.get(record.id)?.status).toBe("done");
    // 重复决定不能覆盖终态。
    expect(approvals.decide(record.id, "denied")).toBeNull();
    approvals.reset();
  });

  it("expires unconfirmed requests and reuses the terminal record for a while", async () => {
    vi.useFakeTimers();
    const approvals = new AgentOcrApprovals({ ttlMs: 1_000, recentMs: 1_000 });
    const record = approvals.request(base);
    await vi.advanceTimersByTimeAsync(1_050);
    expect(approvals.get(record.id)?.status).toBe("expired");
    // 助手立即重试同一范围：复用超时结果，不重新弹卡。
    expect(approvals.request({ ...base }).status).toBe("expired");
    await vi.advanceTimersByTimeAsync(1_100);
    expect(approvals.get(record.id)).toBeNull();
    approvals.reset();
  });

  it("cancels pending requests when the host cancels the tool call", () => {
    const approvals = new AgentOcrApprovals();
    const record = approvals.request(base);
    expect(approvals.cancelForAgent("other")).toBe(0);
    expect(approvals.cancelForAgent("dsh")).toBe(1);
    expect(approvals.get(record.id)?.status).toBe("cancelled");
    approvals.reset();
  });
});

describe("AgentOcrBudget", () => {
  it("caps local auto OCR at 12 pages per window and resets after the window", () => {
    const budget = new AgentOcrBudget();
    const now = Date.now();
    expect(AGENT_OCR_BUDGET_MAX_PAGES).toBe(12);
    expect(budget.take("dsh", "doc1", 8, now)).toBe(true);
    expect(budget.take("dsh", "doc1", 5, now)).toBe(false);
    expect(budget.take("dsh", "doc1", 4, now)).toBe(true);
    expect(budget.take("dsh", "doc1", 1, now)).toBe(false);
    expect(budget.take("dsh", "doc1", 12, now + AGENT_OCR_BUDGET_WINDOW_MS + 1)).toBe(true);
    // 另一篇文献的额度独立。
    expect(budget.take("dsh", "doc2", 12, now)).toBe(true);
  });
});
