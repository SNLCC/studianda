/**
 * 拆解链路的内部数据形状（不跨包导出：只有 core 的 structure-model 用）。
 *
 * 与篇目文件的 front matter / 正文一一对应；模型产出的 JSON 先过 handleJson → normalize → validate，
 * 校验通过后由 render 写成 markdown。**校验层是唯一强制点**，提示词只是尽力而为。
 */

export interface ExtractionSlot {
  /** 段/节锚点：blockId 必须属于该篇文献，hash 必须与块指纹一致（走 verifyCitation）。 */
  cite: { blockId: string; hash: string };
  /** 人读位置（取 section.title 或节编号），不参与校验。 */
  label?: string;
  action: string;
  object: string;
  purpose: string;
  /** 原文引文：逐字，8–200 字，且必须是块文字的子串。 */
  evidence: string;
}

export interface ExtractionScore {
  level: 'article' | 'node' | 'fragment';
  target?: { blockId: string; hash: string };
  score: number;
  rationale: string;
}

export interface ExtractionPayload {
  slug?: string;
  meta: {
    title: string;
    authors: string;
    year: string;
    venue?: string;
    boundary: 'single' | 'collection' | 'volume_chapter';
    lowDecomposability: boolean;
    tags?: Array<{ name: string; action?: string }>;
    toVerify?: string[];
  };
  understanding?: string;
  slots: ExtractionSlot[];
  emergent: {
    coreThesis: string;
    skeleton?: string | string[];
    sectionFunctions?: Array<{ cite: { blockId: string; hash: string }; function?: string; task?: string }>;
    paragraphFunctions?: Array<{ cite: { blockId: string; hash: string }; function?: string; task?: string }>;
    sectionTitles?: Array<{ cite: { blockId: string; hash: string }; title: string }>;
    openingClosing?: string | string[];
  };
  paragraphLogic?: Array<{ logic: string; cite?: { blockId: string; hash: string }; quote?: string }>;
  scores: ExtractionScore[];
  appreciation?: {
    gems?: Array<{ cite?: { blockId: string; hash: string }; note: string }>;
    weaknesses?: Array<{ cite?: { blockId: string; hash: string }; note: string }>;
    patterns?: string | string[];
  };
  newTypeProposal?: { name: string; definition: string; relation?: string; basis?: string } | null;
}

/** 校验错误：带规则号，方便测试逐条对拍与给模型回灌。 */
export interface ValidationIssue {
  rule: string;
  message: string;
  path?: string;
}

/** 一条待写篇目：渲染所需的最小上下文。 */
export interface PendingReport {
  payload: ExtractionPayload;
  slug: string;
  documentId: string;
  revision: string;
  parserVersion: string;
  status: 'ok' | 'needs_review';
  origin: 'agent' | 'user';
  agentName: string;
  generatedOn: string;
  /** 生成用的模型名（写进显式 AI 标识）。 */
  model: string;
  /** 块 id → 页码（渲染锚点注释用；缺省则不写 page 字段）。 */
  anchorPages?: Record<string, number>;
}
