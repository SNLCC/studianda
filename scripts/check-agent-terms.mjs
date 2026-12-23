#!/usr/bin/env node
/**
 * 用户文档术语门禁：三种 AI 接入方式统一名称，禁止内部代号回流。
 *
 * 命名：内置助手（PI）/ 其他 AI 应用（MCP）。
 * 只扫用户可见文档；internal 代码里的 backend id、注释与历史提交不在检查范围。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

/** 用户可见文档中禁止出现的内部代号与旧名称。 */
const FORBIDDEN_PATTERNS = [
  { pattern: /外部 Agent/, label: '外部 Agent' },
  { pattern: /路径\s*1(?![0-9])/, label: '路径 1' },
  { pattern: /\b2a\b/i, label: '2a' },
  { pattern: /\b2b\b/i, label: '2b' },
  { pattern: /外部 MCP 客户端/, label: '外部 MCP 客户端' },
  { pattern: /托管 PI/, label: '托管 PI' }
];

/** 必扫的用户文档；legal/NOTICE.html 由 legal:generate 生成，存在才扫。 */
const SCAN_FILES = [
  'README.md',
  'docs/USAGE-NOTICE.md',
  'legal/THIRD-PARTY.md',
  'legal/NOTICE.html'
];
const OPTIONAL_FILES = new Set(['legal/NOTICE.html']);

/** README 与使用须知都必须出现三种接入方式的统一名称。 */
const REQUIRED_TERMS = ['内置助手（PI）', '其他 AI 应用（MCP）'];
const REQUIRED_TERM_FILES = ['README.md', 'docs/USAGE-NOTICE.md'];

const failures = [];
const texts = new Map();

for (const relative of SCAN_FILES) {
  const absolute = path.join(root, relative);
  if (!existsSync(absolute)) {
    if (!OPTIONAL_FILES.has(relative)) failures.push(`${relative}: 文件缺失，无法检查术语`);
    continue;
  }
  const text = readFileSync(absolute, 'utf8');
  texts.set(relative, text);
  const lines = text.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    for (const { pattern, label } of FORBIDDEN_PATTERNS) {
      if (pattern.test(line)) failures.push(`${relative}:${index + 1}: 命中禁用术语「${label}」：${line.trim()}`);
    }
  }
}

for (const relative of REQUIRED_TERM_FILES) {
  const text = texts.get(relative);
  if (text === undefined) continue;
  for (const term of REQUIRED_TERMS) {
    if (!text.includes(term)) failures.push(`${relative}: 缺少统一名称「${term}」`);
  }
}

if (failures.length > 0) {
  console.error('[check-agent-terms] 失败：');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('[check-agent-terms] ok：用户文档未出现内部代号，README/使用须知均含现行接入方式名称');
