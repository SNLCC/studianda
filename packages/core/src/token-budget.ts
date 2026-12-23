/**
 * 翻译请求的 token 预算与原文切片（纯函数，不读配置、不调模型）。
 *
 * 为什么需要它：旧实现按「一页一次请求」分批，没有字符/token 上限。一页上
 * 有超长段落或整页 OCR 文本时，请求会超出模型容量而被服务端拒绝，表现为整页
 * 翻译失败。这里把问题拆成两个互相独立的部分：
 *
 * 1. `translationBudget`：内置的经验预算常量。**不支持用户配置**——让用户填
 *    上下文窗口/最大输出容易误填，反而导致请求失败或输出被截断。
 * 2. `sliceByCapacity`：把原文锚点按顺序聚合成若干批，每批原文不超过预算；
 *    单个锚点本身超预算时按句界拆成子块，子块 id 形如 `父id#2`，由调用方把
 *    各子块译文拼回父锚点（不产生新的译文段）。
 *
 * 估算刻意用「1/64 token」整数单位累加，`estimateTokens = 单位数 / 64`。分母是
 * 2 的幂，因此 `estimateTokens(a) + estimateTokens(b) === estimateTokens(a + b)`
 * 在 IEEE754 double 下严格成立，切片时先加后判不会因为浮点误差越界。这只是
 * 体积控制用的经验估算，不追求与服务商分词器逐 token 一致（真超限仍由服务端
 * 报错并如实落库）。
 */

/**
 * 单次翻译请求的输出上限（token）。
 *
 * 沿用旧版固定值 4096，理由：与旧行为一致、译文不会被无故截短，且多数
 * OpenAI 兼容端点都接受这个上限；不提供用户配置入口，避免误填。
 */
export const OUTPUT_TOKENS = 4_096;

/**
 * 每批送给模型的原文上限（token，按本文件估算器）。
 *
 * 校准后的估算器比旧版（CJK 1 / 其它 0.25）更接近真实分词，因此同样的 1800
 * token 预算能多装约 30–40% 中文原文；输出仍由 4096 兜住（译文一般不超过原文的
 * 2 倍 token）。这个批量相对任何常见上下文窗口都很保守，单段超长时再由切片拆小。
 */
export const SOURCE_TOKENS_PER_BATCH = 1_800;

/** 超长锚点找句界/空白时，从容量处最多回退的字符数。 */
const SENTENCE_LOOKBACK_CHARS = 160;

/** 每个 token 的估算单位数（权重按 1/64 token 的整数累加，见文件头）。 */
export const TOKEN_UNITS_PER_TOKEN = 64;

/** 单批容量上限（防止异常容量把切片算爆）。 */
const MAX_TOKEN_COUNT = 10_000_000;

/**
 * 各字符类别的权重（单位：1/64 token）。
 *
 * 依据 DeepSeek 实测 token 校准（原评估稿已并入 `dev-notes/roadmap/ROADMAP.md` §1.12），并用本机
 * `deepseek_v4_tokenizer` 对中文/英文/混合/代码/参考文献样本复核：
 *
 * - CJK 汉字/假名/谚文/注音与全角标点：实测约 0.50–0.55 token/字，取 0.55 基准并留
 *   约 8% 安全余量 → 38/64 ≈ 0.594 token/字（旧值 1 token/字高估约 +45%）；
 * - 普通字母（拉丁/希腊/西里尔等）：英文正文实测约 0.19 token/字符，留约 7% 余量
 *   → 13/64 ≈ 0.203 token/字符（旧值 0.25 对纯英文高估约 +31%）；
 * - 数字：DeepSeek 的分词预切分按 1–3 位一组切数字串，密集数字/编号约 0.33–0.50
 *   token/字符，取上限 → 32/64 = 0.5（旧值 0.25 让 DOI/坐标/统计结果偏低估）；
 * - 标点/符号（含 emoji 等非字母非数字字符）：正文里的标点基本各占 1 token，URL/DOI
 *   中的 `: / . ? = &` 也多为单 token，但连续标点会合并，折中取 0.65 → 42/64
 *   （旧值 0.25 是参考文献条目低估约 −32% 的主因）；
 * - 空白：词首空格通常并入单词 token，单独占 token 的比例明显低于 0.25 → 10/64
 *   ≈ 0.156（旧值 0.25 对英文/缩进文本偏保守）。
 *
 * 校准后整段估算的表现（对照本机 tokenizer 实测）：中文 +8% 左右、英文正文约
 * +7%~15%、URL/DOI 数字串约 ±5%；以表格/公式这类符号为主的极端内容仍会低估
 * 20%~35%，但 1800 token 的批预算远低于任何上下文窗口，由服务端 400 兜底，
 * 因此不再为极端内容进一步加权（否则会把正常中英文推高到更浪费请求数）。
 */
const charUnitsByClass = {
  /** CJK/全角等宽字符。 */
  wide: 38,
  /** 普通字母。 */
  letter: 13,
  /** 数字。 */
  digit: 32,
  /** 标点/符号/其它非字母数字字符。 */
  symbol: 42,
  /** 空白（空格、制表、换行）。 */
  space: 10
} as const;

const LETTER_PATTERN = /\p{L}/u;
const DIGIT_PATTERN = /\p{N}/u;
const WHITESPACE_PATTERN = /\s/u;

/** 单个 Unicode 码点的权重（单位：1/64 token）。 */
function charUnits(codePoint: number): number {
  if (!Number.isFinite(codePoint) || codePoint < 0) return charUnitsByClass.symbol;
  // ASCII 走码点区间判断，避免热路径上的正则与字符串分配。
  if (codePoint <= 0x7f) {
    if (codePoint >= 0x30 && codePoint <= 0x39) return charUnitsByClass.digit;
    if ((codePoint >= 0x41 && codePoint <= 0x5a) || (codePoint >= 0x61 && codePoint <= 0x7a)) {
      return charUnitsByClass.letter;
    }
    if (codePoint === 0x20 || (codePoint >= 0x09 && codePoint <= 0x0d)) {
      return charUnitsByClass.space;
    }
    return charUnitsByClass.symbol;
  }
  if (isWideCodePoint(codePoint)) return charUnitsByClass.wide;
  // 非 ASCII 非 CJK（拉丁扩展、希腊、西里尔、emoji 等）：按 Unicode 大类归并。
  const char = String.fromCodePoint(codePoint);
  if (LETTER_PATTERN.test(char)) return charUnitsByClass.letter;
  if (DIGIT_PATTERN.test(char)) return charUnitsByClass.digit;
  if (WHITESPACE_PATTERN.test(char)) return charUnitsByClass.space;
  return charUnitsByClass.symbol;
}

/** 宽字符（按 CJK 权重估算）的码点范围。 */
function isWideCodePoint(codePoint: number): boolean {
  if (codePoint <= 0xff) return false;
  if (codePoint >= 0x1100 && codePoint <= 0x11ff) return true; // 谚文字母
  if (codePoint >= 0x2e80 && codePoint <= 0x9fff) return true; // 部首/CJK 标点/假名/注音/汉字
  if (codePoint >= 0xa960 && codePoint <= 0xa97f) return true; // 谚文字母扩展 A
  if (codePoint >= 0xac00 && codePoint <= 0xd7af) return true; // 谚文音节
  if (codePoint >= 0xf900 && codePoint <= 0xfaff) return true; // CJK 兼容汉字
  if (codePoint >= 0xfe10 && codePoint <= 0xfe1f) return true; // 竖排形式
  if (codePoint >= 0xfe30 && codePoint <= 0xfe4f) return true; // CJK 兼容形式
  if (codePoint >= 0xff00 && codePoint <= 0xffef) return true; // 全角/半角形式
  if (codePoint >= 0x20000 && codePoint <= 0x2fa1f) return true; // CJK 扩展 B 及以后
  return false;
}

/**
 * 估算文本 token 数。
 *
 * 精度为 1/64 token；对任意两段文本，
 * `estimateTokens(a + b) === estimateTokens(a) + estimateTokens(b)`。
 */
export function estimateTokens(text: string | null | undefined): number {
  return estimateTokenUnits(text) / TOKEN_UNITS_PER_TOKEN;
}

/** 估算文本的 1/64 token 单位数（切片内部用；导出便于测试对齐）。 */
export function estimateTokenUnits(text: string | null | undefined): number {
  if (!text) return 0;
  let units = 0;
  // for..of 按码点迭代：代理对只算一次，不会被两个码元重复计费。
  for (const char of text) units += charUnits(char.codePointAt(0) ?? 0);
  return units;
}

/** 一次翻译请求的预算：输出上限与每批原文容量。 */
export interface TranslationBudget {
  /** 请求里的 max_tokens。 */
  outputTokens: number;
  /** 每批原文 token 上限（切片容量）。 */
  sourceTokens: number;
}

/**
 * 内置经验预算，不支持用户配置。
 *
 * 这两个常量集中在这里，翻译编排只调用无参形式，避免预算参数散落到设置/模型记录里。
 */
export function translationBudget(): TranslationBudget {
  return { outputTokens: OUTPUT_TOKENS, sourceTokens: SOURCE_TOKENS_PER_BATCH };
}

/** 切片输入：只需要稳定 id、原文与可选块类别（formula 不拆）。 */
export interface BudgetAnchor {
  id: string;
  source: string;
  kind?: string;
}

/** 一个送给模型的原文块。整段锚点时 `id === anchor.id`；拆分后子块带 `#n` 后缀。 */
export interface SlicePiece<A extends BudgetAnchor = BudgetAnchor> {
  anchor: A;
  /** 送进模型的 id：整段为父 id；拆分后的第 2 块起为 `父id#2`、`父id#3`… */
  id: string;
  /** 送进模型的该块原文。 */
  text: string;
  /** 父锚点内第几块（0 起）。 */
  part: number;
  /** 父锚点一共被切成几块（1 表示未拆分）。 */
  partCount: number;
}

/** 公式/图片占位：这些锚点不做拆分（拆开会破坏占位语义）。 */
const PLACEHOLDER_PATTERN =
  /^\s*(?:\[\[(?:formula|image|figure|table)[:：][^\]]*\]\]|!\[[^\]]*\]\([^)]*\)|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$)\s*$/i;

function isSplittable(anchor: BudgetAnchor): boolean {
  if (anchor.kind === 'formula') return false;
  return !PLACEHOLDER_PATTERN.test(anchor.source);
}

/** 句末标点：拆分超长锚点时优先在这些字符之后下刀。 */
const SENTENCE_END_CHARS = new Set(['。', '！', '？', '；', '!', '?', ';', '．', '…', '\n']);
const CLOSING_CHARS = new Set(['”', '’', '）', ')', ']', '』', '」', '】', '》', '"', "'"]);

/** position 是否是一个可下刀的句界（含英文句点后接空白/结尾的情况）。 */
function isBoundaryIndex(chars: readonly string[], index: number): boolean {
  const char = chars[index];
  if (char === undefined) return false;
  if (SENTENCE_END_CHARS.has(char)) {
    // 省略号必须成对出现，单个「…」多是句中停顿。
    if (char === '…') return chars[index + 1] === '…';
    return true;
  }
  if (char === '.') {
    const next = chars[index + 1];
    return next === undefined || /\s/.test(next);
  }
  return false;
}

/** 句界之后把紧跟的右引号/右括号一起收进上一块，避免出现以引号开头的译文段。 */
function extendOverClosingChars(chars: readonly string[], index: number): number {
  let end = index;
  while (end < chars.length && CLOSING_CHARS.has(chars[end]!)) end += 1;
  return end;
}

/**
 * 把一段超长原文切成若干块，每块（按估算）不超过容量。
 *
 * 切分策略：先贪心地吃到容量上限；如果还没到末尾，就从容量处往回最多
 * `SENTENCE_LOOKBACK_CHARS`（160）个字符找句界（其次空白），在找到的位置后下刀；
 * 都找不到才硬切在容量处。因此只有当这一段长时间没有标点/空白时才会从词中间
 * 断开，且回退范围固定，不会随段落变长而扩大。
 */
function splitSourceToCapacity(source: string, capacityTokens: number): string[] {
  const capacityUnits = Math.max(1, Math.floor(capacityTokens * TOKEN_UNITS_PER_TOKEN));
  const chars = Array.from(source);
  const weights = chars.map((char) => charUnits(char.codePointAt(0) ?? 0));
  const pieces: string[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = start;
    let used = 0;
    while (end < chars.length && used + weights[end]! <= capacityUnits) {
      used += weights[end]!;
      end += 1;
    }
    // 单个码点就超容量（极端小预算）：至少推进一个码点，避免死循环。
    if (end === start) end = start + 1;
    if (end < chars.length) {
      const windowStart = Math.max(start, end - SENTENCE_LOOKBACK_CHARS);
      let cut = -1;
      for (let index = end - 1; index >= windowStart; index -= 1) {
        if (isBoundaryIndex(chars, index)) {
          cut = index;
          break;
        }
      }
      if (cut < 0) {
        // 退一步找空白边界（长英文单词串的兜底），仍找不到才硬切。
        for (let index = end - 1; index >= windowStart; index -= 1) {
          if (/\s/.test(chars[index]!)) {
            cut = index;
            break;
          }
        }
      }
      if (cut >= start) end = extendOverClosingChars(chars, cut + 1);
    }
    pieces.push(chars.slice(start, end).join(''));
    start = end;
  }
  return pieces.length > 0 ? pieces : [''];
}

function normalizeCapacity(sourceTokens: number): number {
  if (!Number.isFinite(sourceTokens) || sourceTokens < 1) return 1;
  return Math.min(MAX_TOKEN_COUNT, Math.floor(sourceTokens));
}

/**
 * 按容量把锚点切成请求批次。
 *
 * - 严格保持传入顺序（同页按 `segment`，跨页按页序）；
 * - 每批原文估算不超过 `sourceTokens`；
 * - 单个锚点超容量且可拆分时按句界拆成子块，子块 id 为 `父id#2` 起；
 *   公式/图片占位不拆，独占一批（宁可控不一定全，也不破坏占位）；
 * - 空文本锚点也会保留（翻译层据此报错/跳过，而不是悄悄丢掉）。
 */
export function sliceByCapacity<A extends BudgetAnchor>(
  anchors: readonly A[],
  sourceTokens: number
): Array<Array<SlicePiece<A>>> {
  const capacityUnits = normalizeCapacity(sourceTokens) * TOKEN_UNITS_PER_TOKEN;
  const batches: Array<Array<SlicePiece<A>>> = [];
  let batch: Array<SlicePiece<A>> = [];
  let batchUnits = 0;

  const flush = (): void => {
    if (batch.length > 0) {
      batches.push(batch);
      batch = [];
      batchUnits = 0;
    }
  };

  const append = (piece: SlicePiece<A>): void => {
    const units = estimateTokenUnits(piece.text);
    if (batch.length > 0 && batchUnits + units > capacityUnits) flush();
    batch.push(piece);
    batchUnits += units;
    // 拆分出的、恰好吃满容量的块单独成批，避免和下一块挤在一起。
    if (batchUnits >= capacityUnits) flush();
  };

  for (const anchor of anchors) {
    const wholeUnits = estimateTokenUnits(anchor.source);
    if (wholeUnits <= capacityUnits || !isSplittable(anchor)) {
      append({
        anchor,
        id: anchor.id,
        text: anchor.source,
        part: 0,
        partCount: 1
      });
      continue;
    }
    flush();
    const pieces = splitSourceToCapacity(anchor.source, capacityUnits / TOKEN_UNITS_PER_TOKEN);
    pieces.forEach((text, index) => {
      append({
        anchor,
        id: index === 0 ? anchor.id : anchor.id + '#' + (index + 1),
        text,
        part: index,
        partCount: pieces.length
      });
    });
  }
  flush();
  return batches;
}

/** 目标语言一侧的 CJK 字符：拼接拆分译文时据此决定要不要补空格。 */
const CJK_TEXT_PATTERN = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;

/**
 * 把同一锚点被拆分后各子块的译文拼回一段。
 *
 * 中文/日文等 CJK 边界之间不补空格；两边都是西文且原译文没有空白时补一个
 * 空格，避免 `sentence.Next` 这种粘连。最后统一 trim。
 */
export function joinTranslatedParts(parts: readonly string[]): string {
  let joined = '';
  for (const raw of parts) {
    const part = String(raw ?? '');
    if (!part) continue;
    if (!joined) {
      joined = part;
      continue;
    }
    const left = joined.slice(-1);
    const right = part.slice(0, 1);
    const needSpace =
      !CJK_TEXT_PATTERN.test(left) &&
      !CJK_TEXT_PATTERN.test(right) &&
      !/\s$/.test(joined) &&
      !/^\s/.test(part);
    joined += (needSpace ? ' ' : '') + part;
  }
  return joined.trim();
}
