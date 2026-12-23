/**
 * 模型输出收口：真实 Provider 返回的 JSON 经常带围栏、尾部复读、截断或全角冒号。
 *
 * 这一层是**必需项**而不是优化项：本项目没有 function calling，也没有 JSON schema 约束，
 * 只有 DeepSeek / MiMo 支持 `response_format: json_object`，其余端点完全靠这里兜住。
 *
 * 顺序：去围栏 → 字符串感知地找第一个平衡对象 → 原样解析 → 截断补全 → 全角冒号手术 → 剥包装。
 */

/** 模型输出无法解析时抛出；`raw` 留给待办与重试回灌，不丢证据。 */
export class ExtractionParseError extends Error {
  readonly raw: string;

  constructor(message: string, raw: string) {
    super(message);
    this.name = 'ExtractionParseError';
    this.raw = raw;
  }
}

/** 上游内容风控拒答：立即停，不重试、不规避（重试只会把同一段文本再送一遍）。 */
export function isProviderRejection(message: string): boolean {
  return /request was rejected|high risk|content[_\s-]?policy|数据安全|内容审核|风险/i.test(message);
}

function stripFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```$/.exec(trimmed);
  if (fenced && fenced[1] !== undefined) return fenced[1].trim();
  // 只有开头围栏、结尾被截断的情况
  return trimmed.replace(/^```[a-zA-Z]*\s*\n?/, '').replace(/\n?```$/, '').trim();
}

/** 从第一个 `{` 起，按字符串状态找第一个配平的 `}`，砍掉后面的解释/复读。 */
function firstBalancedObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

/** 截断自愈：补字符串引号、去尾逗号、`:` 结尾补 null、按栈闭合括号。 */
function repairTruncated(text: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let lastSignificant = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') stack.push('}');
    else if (char === '[') stack.push(']');
    else if (char === '}' || char === ']') stack.pop();
    if (!/\s/.test(char)) lastSignificant = char;
  }
  let output = text.replace(/[,\s]+$/, '');
  if (inString) output += '"';
  if (lastSignificant === ':') output += ' null';
  if (lastSignificant === ',') output = output.replace(/,$/, '');
  return output + stack.reverse().join('');
}

/** 全角冒号手术：只在字符串外把 `：` 换成 `:`，别碰正文里的引文。 */
function repairFullwidthColon(text: string): string {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    output += char === '：' ? ':' : char;
  }
  return output;
}

function unwrapExtraction(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 1) return value;
  const key = keys[0] ?? '';
  // 只剥明确的包装键：单键对象本身可能是合法的 `{meta:{...}}`，不能见单键就剥。
  if (!/^(extraction|report|result|data)$/i.test(key)) return value;
  const only = record[key];
  if (!only || typeof only !== 'object' || Array.isArray(only)) return value;
  const inner = only as Record<string, unknown>;
  // 只有内层看起来像拆解结果时才剥，避免把正常字段吃掉。
  const signature = ['meta', 'slots', 'scores', 'emergent', 'understanding'];
  return signature.some((key) => key in inner) ? inner : value;
}

/** 把一段模型输出解析成对象；全部尝试失败时抛 ExtractionParseError。 */
export function handleJson(raw: string): unknown {
  const text = stripFences(raw);
  if (!text) throw new ExtractionParseError('模型返回为空', raw);
  const balanced = firstBalancedObject(text) ?? text;
  const candidates = [balanced, repairTruncated(balanced), repairFullwidthColon(balanced), repairTruncated(repairFullwidthColon(balanced))];
  for (const candidate of candidates) {
    try {
      return unwrapExtraction(JSON.parse(candidate));
    } catch {
      // 继续下一个候选
    }
  }
  throw new ExtractionParseError('模型输出不是合法 JSON', raw);
}
