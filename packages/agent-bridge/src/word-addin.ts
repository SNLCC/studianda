import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WORD_ADDIN_TEMPLATE_AGENT_PROMPT } from '@studianda/shared';
import { writeAttachment } from './attachment.js';
import type { BridgeDeps, BridgeToolResult } from './tools.js';

/**
 * Word 加载项工具（内置在勘读自身的 MCP bridge 里）。
 *
 * 第三方宿主只要安装了「勘读 MCP」（即本 agent-bridge），就能直接调用这里的工具管理
 * Word 加载项的排版模板库、引用样式库与期刊缩写；不需要另配一个 MCP server。
 *
 * 所有操作都走本机 Core 的 HTTP 接口，只读写勘读的数据目录，不会改 Word 文档内容。
 */

const SETTINGS_KEY = 'citation.journal_abbreviations';

/**
 * `*_data` 的来源文件：有会话工作区时落进 `<workspace>/imports/`（可见可删、留来源记录），
 * 没有工作区（外部宿主）时退回临时文件、导入后删除。
 */
function persistImportSource(
  deps: BridgeDeps,
  fileName: unknown,
  base64: unknown,
  ext: string
): { file: string; relPath: string; cleanup(): void } {
  if (!deps.workspace || typeof base64 !== 'string' || !base64.trim()) {
    return { ...writeAttachment(fileName, base64, ext), relPath: '' };
  }
  const raw = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : `source${ext}`;
  const safe = path.basename(raw).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120) || `source${ext}`;
  const dir = path.join(deps.workspace, 'imports');
  mkdirSync(dir, { recursive: true });
  const name = `${Date.now().toString(36)}-${safe}`;
  const file = path.join(dir, name);
  const data = base64.replace(/^data:[^;]+;base64,/, '').trim();
  writeFileSync(file, Buffer.from(data, 'base64'));
  return { file, relPath: path.posix.join('imports', name), cleanup: () => undefined };
}

/** 记录「这个来源文件被导入成了什么」，供删除会话时提示模板库残留。 */
function recordImportSource(
  deps: BridgeDeps,
  relPath: string,
  kind: 'template' | 'style',
  name: string,
  imported: unknown
): void {
  if (!deps.workspace) return;
  const indexFile = path.join(deps.workspace, 'imports', 'index.json');
  let entries: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(indexFile, 'utf8'));
    if (Array.isArray(parsed)) entries = parsed;
  } catch { entries = []; }
  entries.push({
    path: relPath,
    kind,
    name,
    imported: imported && typeof imported === 'object' ? imported : null,
    sessionId: deps.sessionId ?? '',
    importedAt: new Date().toISOString()
  });
  try { writeFileSync(indexFile, JSON.stringify(entries.slice(-200), null, 2) + '\n', 'utf8'); } catch { /* ignore */ }
}

export const WORD_ADDIN_ACTIONS = [
  'status',
  'list_templates',
  'get_template',
  'import_template',
  'import_template_data',
  'delete_template',
  'list_styles',
  'get_style',
  'import_style',
  'import_style_data',
  'copy_style',
  'preview_style',
  'delete_style',
  'list_abbreviations',
  'set_abbreviations',
  'agent_prompt'
] as const;

type WordAddinAction = (typeof WORD_ADDIN_ACTIONS)[number];

export const WORD_ADDIN_TOOL = {
  name: 'word_addin',
  description:
    '管理勘读 Word 加载项的格式模板库、引用样式库与期刊缩写（本机勘读必须正在运行）。' +
    'action 取值：' +
    'status（连接状态）、' +
    'list_templates / get_template / import_template / import_template_data / delete_template（排版模板库：可导入 .dotx/.dotm/.dot 模板或 .docx/.doc 样例论文，只提取格式）、' +
    'list_styles / get_style / import_style / import_style_data / copy_style / preview_style / delete_style（引用样式库：.csl 导入只读，复制为自定义后可改）、' +
    'list_abbreviations / set_abbreviations（期刊缩写对照表：只影响插件渲染的引文与参考文献表，不改正文）、' +
    'agent_prompt（取「用 python-docx 生成学位论文格式模板」的提示词）。' +
    '宿主支持附件时用 *_data：把附件 base64 传给 fileName+base64，工具会写临时文件、导入后删除；' +
    '导入完成后请在勘读的 Word 面板「排版 → 排版库…」或「引用样式 → 引用样式库…」里选用。'
  ,
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...WORD_ADDIN_ACTIONS] },
      id: { type: 'string', description: '模板/样式 id（get/delete/copy/preview 用）' },
      path: { type: 'string', description: '本机文件绝对路径（import_template / import_style 用）' },
      name: { type: 'string', description: '导入后的模板名称（可选）' },
      fileName: { type: 'string', description: '附件文件名（*_data 用，含扩展名）' },
      base64: { type: 'string', description: '附件 base64（*_data 用；可带 data:...;base64, 前缀）' },
      csl: { type: 'string', description: 'CSL 内容（preview_style 可直接传）' },
      styleId: { type: 'string', description: '已保存样式 id（preview_style 用）' },
      locale: { type: 'string', description: '预览语言，如 zh-CN / en-US（可选）' },
      abbreviations: {
        type: 'array',
        description: '期刊缩写整体覆盖：每项 { full, abbreviation }',
        items: {
          type: 'object',
          properties: {
            full: { type: 'string' },
            abbreviation: { type: 'string' }
          },
          required: ['full', 'abbreviation'],
          additionalProperties: false
        }
      }
    },
    required: ['action'],
    additionalProperties: false
  }
} as const;

function textResult(data: unknown, isError = false): BridgeToolResult {
  return {
    isError,
    content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
  };
}

function errorResult(message: string): BridgeToolResult {
  return textResult({ error: message }, true);
}

function messageOf(data: unknown): string {
  if (data && typeof data === 'object' && 'message' in data && typeof (data as { message?: unknown }).message === 'string') {
    return (data as { message: string }).message;
  }
  return JSON.stringify(data);
}

async function core(
  deps: Pick<BridgeDeps, 'client'>,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  route: string,
  body?: unknown
): Promise<{ status: number; data: unknown }> {
  return deps.client.request(method, route, body);
}

function parseAbbreviationRows(data: unknown): Array<{ full: string; abbreviation: string }> {
  const settings = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const raw = settings[SETTINGS_KEY];
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    return Object.entries(parsed as Record<string, unknown>)
      .filter(([, value]) => typeof value === 'string')
      .map(([full, abbreviation]) => ({ full, abbreviation: String(abbreviation) }));
  } catch {
    return [];
  }
}

const AGENT_PROMPT = WORD_ADDIN_TEMPLATE_AGENT_PROMPT;

export async function callWordAddinTool(
  args: Record<string, unknown>,
  deps: BridgeDeps
): Promise<BridgeToolResult> {
  const action = typeof args.action === 'string' ? (args.action as WordAddinAction) : '';
  if (!action || !(WORD_ADDIN_ACTIONS as readonly string[]).includes(action)) {
    return errorResult('action 必须是：' + WORD_ADDIN_ACTIONS.join(' / '));
  }
  const stringArg = (key: string): string =>
    typeof args[key] === 'string' ? (args[key] as string).trim() : '';
  try {
    if (action === 'status') {
      const health = await core(deps, 'GET', '/health');
      if (health.status !== 200) return errorResult('勘读未运行或接口不可用（请先打开勘读）');
      const templates = await core(deps, 'GET', '/typeset/templates');
      const styles = await core(deps, 'GET', '/citation-styles');
      return textResult({
        connected: true,
        core: health.data,
        templates: Array.isArray((templates.data as { templates?: unknown }).templates)
          ? (templates.data as { templates: unknown[] }).templates.length
          : null,
        styles: Array.isArray((styles.data as { styles?: unknown }).styles)
          ? (styles.data as { styles: unknown[] }).styles.length
          : null
      });
    }
    if (action === 'list_templates') {
      const response = await core(deps, 'GET', '/typeset/templates');
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'get_template') {
      const id = stringArg('id');
      if (!id) return errorResult('id 不能为空');
      const response = await core(deps, 'GET', `/typeset/templates/${encodeURIComponent(id)}`);
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'import_template') {
      const filePath = stringArg('path');
      if (!filePath) return errorResult('path 不能为空');
      const response = await core(deps, 'POST', '/typeset/templates/import', {
        path: filePath,
        ...(stringArg('name') ? { name: stringArg('name') } : {})
      });
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult({ imported: response.data });
    }
    if (action === 'import_template_data') {
      const attachment = persistImportSource(deps, args.fileName, args.base64, '.docx');
      try {
        const response = await core(deps, 'POST', '/typeset/templates/import', {
          path: attachment.file,
          ...(stringArg('name') ? { name: stringArg('name') } : {})
        });
        if (response.status !== 200) return errorResult(messageOf(response.data));
        const note = deps.workspace
          ? '已导入；来源文件保存在会话工作区 imports/（侧栏可删，不影响模板库），可在 Word「排版 → 排版库…」里选用。'
          : '已导入；请在 Word「排版 → 排版库…」里选用。';
        recordImportSource(deps, attachment.relPath ?? attachment.file, 'template', String(args.fileName ?? ''), response.data);
        return textResult({ imported: response.data, sourceFile: attachment.relPath, note });
      } finally {
        attachment.cleanup();
      }
    }
    if (action === 'delete_template') {
      const id = stringArg('id');
      if (!id) return errorResult('id 不能为空');
      const response = await core(deps, 'DELETE', `/typeset/templates/${encodeURIComponent(id)}`);
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'list_styles') {
      const response = await core(deps, 'GET', '/citation-styles');
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'get_style') {
      const id = stringArg('id');
      if (!id) return errorResult('id 不能为空');
      const response = await core(deps, 'GET', `/citation-styles/${encodeURIComponent(id)}`);
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'import_style') {
      const filePath = stringArg('path');
      if (!filePath) return errorResult('path 不能为空');
      const response = await core(deps, 'POST', '/citation-styles/import', { path: filePath });
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult({ imported: response.data });
    }
    if (action === 'import_style_data') {
      const attachment = persistImportSource(deps, args.fileName, args.base64, '.csl');
      try {
        const response = await core(deps, 'POST', '/citation-styles/import', { path: attachment.file });
        if (response.status !== 200) return errorResult(messageOf(response.data));
        const note = deps.workspace
          ? '已导入；来源文件保存在会话工作区 imports/（侧栏可删，不影响样式库），样式只读，可在引用样式库里复制为自定义。'
          : '已导入；样式只读，可在引用样式库里复制为自定义。';
        recordImportSource(deps, attachment.relPath ?? attachment.file, 'style', String(args.fileName ?? ''), response.data);
        return textResult({ imported: response.data, sourceFile: attachment.relPath, note });
      } finally {
        attachment.cleanup();
      }
    }
    if (action === 'copy_style') {
      const id = stringArg('id');
      if (!id) return errorResult('id 不能为空');
      const response = await core(deps, 'POST', `/citation-styles/${encodeURIComponent(id)}/copy`);
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult({ copied: response.data });
    }
    if (action === 'preview_style') {
      const csl = typeof args.csl === 'string' ? args.csl : '';
      const styleId = stringArg('styleId');
      if (!csl.trim() && !styleId) return errorResult('csl 或 styleId 至少给一个');
      const response = await core(deps, 'POST', '/citation-styles/preview', {
        ...(csl.trim() ? { csl } : { styleId }),
        ...(stringArg('locale') ? { locale: stringArg('locale') } : {})
      });
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'delete_style') {
      const id = stringArg('id');
      if (!id) return errorResult('id 不能为空');
      const response = await core(deps, 'DELETE', `/citation-styles/${encodeURIComponent(id)}`);
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'list_abbreviations') {
      const response = await core(deps, 'GET', '/settings');
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult({ abbreviations: parseAbbreviationRows(response.data) });
    }
    if (action === 'set_abbreviations') {
      if (!Array.isArray(args.abbreviations)) return errorResult('abbreviations 必须是数组');
      const map: Record<string, string> = {};
      for (const raw of args.abbreviations.slice(0, 5000)) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as { full?: unknown; abbreviation?: unknown };
        if (typeof row.full !== 'string' || !row.full.trim()) continue;
        map[row.full.trim()] = typeof row.abbreviation === 'string' ? row.abbreviation.trim() : '';
      }
      const response = await core(deps, 'PUT', '/settings', { [SETTINGS_KEY]: JSON.stringify(map) });
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult({ ok: true, count: Object.keys(map).length, note: '只影响插件渲染的引文/参考文献表，不改正文。' });
    }
    if (action === 'agent_prompt') {
      return textResult(AGENT_PROMPT);
    }
    return errorResult('未实现的 action：' + action);
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}
