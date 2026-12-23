import { writeAttachment } from './attachment.js';
import type { BridgeDeps, BridgeToolResult } from './tools.js';

/**
 * 排版规格（TypesetProfile）工具（内置在勘读 MCP bridge 里）。
 *
 * 目标：让 agent 把「模板 / 范文 / 学校格式说明」变成一份可复用的排版规格 JSON，
 * 不再只有「导出一个 .docx 模板」这一条路。P0 只做「文件 → 规格 → 预设」，
 * 不修改 Word 文档；按规格应用排版是 P1 的 Word 端能力。
 */

/** 取文件扩展名（含点、小写）；不引 node:path，避免 bridge 共享包多一条宿主依赖。 */
function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf('.');
  return index > 0 ? fileName.slice(index).toLowerCase() : '';
}

export const TYPESET_ACTIONS = [
  'extract_profile',
  'import_profile',
  'list_profiles',
  'get_profile',
  'save_profile',
  'delete_profile',
  'apply_profile',
  'materialize_profile',
  'build_from_source'
] as const;

type TypesetAction = (typeof TYPESET_ACTIONS)[number];

const SOURCE_KINDS = ['template', 'sample', 'instructions'] as const;

export const TYPESET_TOOL = {
  name: 'typeset',
  description:
    '排版规格（TypesetProfile）：把模板/范文/学校格式说明解析成结构化排版参数，并可存成预设（本机勘读必须正在运行）。' +
    'P0 只读文件、产出规格，不修改 Word 文档。' +
    'action 取值：' +
    'extract_profile（从文件抽规格：返回 profile + settings + profile.warnings，不保存）、' +
    'import_profile（抽规格并保存成预设，一条调用完成「文件 → 规格 → 预设」）、' +
    'list_profiles / get_profile / save_profile / delete_profile（规格库存取）。' +
    'apply_profile（把规格排进 Word 待执行队列：用户切到 Word 时会弹确认对话框，确认后套用；' +
    '参数 id 或 profileId，也可用 name 指定规格名）。' +
    'materialize_profile（把已保存的规格物化成模板库条目）。' +
    'build_from_source（一次完成：来源 → 抽规格 → 保存 → 物化 → 可选排队套用，返回 warnings；' +
    '扫描版说明请先 files.ocr 成文本再给 workspacePath）。' +
    '附件用法：sources 数组每项可给 path（本机绝对路径），或 fileName+base64（宿主附件）；' +
    'agent 只有工作区相对路径时用 workspacePath（相对工作区）。单个文件也可直接用顶层 path / workspacePath / fileName+base64。' +
    'kind：template（学校模板，结构化解析最准）/ sample（已排版论文，按实际用到的样式）/ ' +
    'instructions（学校写的格式说明，只解析文字里写明的参数）。' +
    '可一次给多个文件：先给的模板/范文优先，说明文档只补空缺，冲突写进 profile.warnings（带证据 profile.evidence）。' +
    'settings 是现有 Word「排版设置」能应用的标量参数，可直接转成 typeset-presets。',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...TYPESET_ACTIONS] },
      id: { type: 'string', description: '规格 id（get_profile / delete_profile 用）' },
      name: { type: 'string', description: '规格名称（import_profile / save_profile 用）' },
      path: { type: 'string', description: '单个来源文件的本机绝对路径' },
      workspacePath: { type: 'string', description: '单个来源文件相对 agent 工作区的路径（agent 自己写的文件用这个）' },
      fileName: { type: 'string', description: '单个附件文件名（含扩展名，配合 base64）' },
      base64: { type: 'string', description: '单个附件 base64（可带 data:...;base64, 前缀）' },
      kind: { type: 'string', enum: [...SOURCE_KINDS], description: '单个来源的类型' },
      sources: {
        type: 'array',
          description: '多来源：每项 { path } / { workspacePath } / { fileName, base64 }，可带 kind',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            workspacePath: { type: 'string' },
            fileName: { type: 'string' },
            base64: { type: 'string' },
            kind: { type: 'string', enum: [...SOURCE_KINDS] }
          }
        }
      },
      profile: {
        type: 'object',
        description: '完整规格 JSON（save_profile 用）'
      },
      materialize: { type: 'boolean', description: 'build_from_source：是否物化进模板库（默认 true）' },
      apply: { type: 'boolean', description: 'build_from_source：是否直接排进 Word 待执行队列（默认 false）' }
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
  if (data && typeof data === 'object' && 'message' in data) {
    const message = (data as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return JSON.stringify(data);
}

function sourceKind(value: unknown): 'template' | 'sample' | 'instructions' | undefined {
  return typeof value === 'string' && (SOURCE_KINDS as readonly string[]).includes(value)
    ? (value as 'template' | 'sample' | 'instructions')
    : undefined;
}

interface ParsedSource {
  path: string;
  kind?: 'template' | 'sample' | 'instructions';
}

/**
 * 收集来源：本机路径直接透传；宿主附件（base64）写临时文件，用完清理。
 * 支持 `sources[]` 多来源，也支持顶层的单个 path / fileName+base64。
 */
function collectSources(args: Record<string, unknown>, cleanups: Array<() => void>, deps: BridgeDeps): ParsedSource[] {
  const sources: ParsedSource[] = [];
  const addPath = (value: unknown, kind: unknown): void => {
    if (typeof value !== 'string' || !value.trim()) return;
    const parsedKind = sourceKind(kind);
    sources.push({ path: value.trim(), ...(parsedKind ? { kind: parsedKind } : {}) });
  };
  /** 工作区相对路径：只允许简单相对路径，交给 Core 前做一次包含性校验。 */
  const addWorkspacePath = (value: unknown, kind: unknown): void => {
    if (typeof value !== 'string' || !value.trim() || !deps.workspace) return;
    const relative = value.trim().replace(/^\.?[\\/]+/, '');
    if (!relative || relative.split(/[\\/]/).some((part) => part === '..' || part === ':')) return;
    const base = deps.workspace.replace(/[\\/]+$/, '');
    addPath(`${base}${base.includes('\\') ? '\\' : '/'}${relative.replace(/[\\/]/g, base.includes('\\') ? '\\' : '/')}`, kind);
  };
  const addAttachment = (fileName: unknown, base64: unknown, kind: unknown): void => {
    if (typeof base64 !== 'string' || !base64.trim()) return;
    const name = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'attachment.docx';
    const ext = extensionOf(name) || '.docx';
    const attachment = writeAttachment(name, base64, ext);
    cleanups.push(attachment.cleanup);
    addPath(attachment.file, kind);
  };

  if (Array.isArray(args.sources)) {
    for (const raw of args.sources) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as Record<string, unknown>;
      if (typeof entry.path === 'string' && entry.path.trim()) addPath(entry.path, entry.kind);
      else if (typeof entry.workspacePath === 'string' && entry.workspacePath.trim()) addWorkspacePath(entry.workspacePath, entry.kind);
      else addAttachment(entry.fileName, entry.base64, entry.kind);
    }
  }
  if (sources.length === 0) {
    if (typeof args.path === 'string' && args.path.trim()) addPath(args.path, args.kind);
    else if (typeof args.workspacePath === 'string' && args.workspacePath.trim()) addWorkspacePath(args.workspacePath, args.kind);
    else addAttachment(args.fileName, args.base64, args.kind);
  }
  return sources;
}

export async function callTypesetTool(
  args: Record<string, unknown>,
  deps: BridgeDeps
): Promise<BridgeToolResult> {
  const action = typeof args.action === 'string' ? (args.action as TypesetAction) : '';
  if (!action || !(TYPESET_ACTIONS as readonly string[]).includes(action)) {
    return errorResult('action 必须是：' + TYPESET_ACTIONS.join(' / '));
  }
  const stringArg = (key: string): string =>
    typeof args[key] === 'string' ? (args[key] as string).trim() : '';
  const cleanups: Array<() => void> = [];
  try {
    if (action === 'list_profiles') {
      const response = await deps.client.request('GET', '/typeset/profiles');
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'get_profile') {
      const id = stringArg('id');
      if (!id) return errorResult('id 不能为空');
      const response = await deps.client.request('GET', `/typeset/profiles/${encodeURIComponent(id)}`);
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'delete_profile') {
      const id = stringArg('id');
      if (!id) return errorResult('id 不能为空');
      const response = await deps.client.request('DELETE', `/typeset/profiles/${encodeURIComponent(id)}`);
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'apply_profile') {
      let profileId = stringArg('profileId') || stringArg('id');
      const name = stringArg('name');
      if (!profileId && name) {
        // 允许按规格名排队：先查列表再匹配（agent 更容易拿到名字）。
        const list = await deps.client.request('GET', '/typeset/profiles');
        if (list.status !== 200) return errorResult(messageOf(list.data));
        const profiles = (list.data as { profiles?: Array<{ id: string; name: string }> }).profiles ?? [];
        profileId = profiles.find((profile) => profile.name === name)?.id ?? '';
        if (!profileId) return errorResult('找不到名为「' + name + '」的排版规格');
      }
      if (!profileId) return errorResult('需要 profileId / id 或 name');
      const response = await deps.client.request('POST', '/word-addin/actions', {
        kind: 'typeset-profile',
        profileId,
        requestedBy: deps.agentName,
        // 终态会写回这个会话的历史，助手下次能记住「上次排版成没成、为什么被拒」。
        ...(deps.sessionId ? { sessionId: deps.sessionId } : {}),
        surface: deps.agentName === 'pi-workspace' ? 'workspace' : 'reader'
      });
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult({
        queued: response.data,
        note:
          '已排进 Word 待执行队列：用户切到 Word 窗口（或点「排版 → 接收排队任务」）会看到确认对话框，' +
          '确认后自动套用；不需要用户手动找模板。'
      });
    }
    if (action === 'save_profile') {
      const name = stringArg('name');
      if (!name) return errorResult('name 不能为空');
      if (!args.profile || typeof args.profile !== 'object') return errorResult('profile 必须是对象');
      const response = await deps.client.request('POST', '/typeset/profiles', {
        name,
        profile: args.profile
      });
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult({
        ...(response.data as Record<string, unknown>),
        note: '规格已保存；P1 起可在 Word 里按规格排版（当前可先套用 settings 到排版设置）。'
      });
    }
    if (action === 'materialize_profile') {
      const id = stringArg('profileId') || stringArg('id');
      if (!id) return errorResult('materialize_profile 需要 profileId / id');
      const response = await deps.client.request('POST', `/typeset/profiles/${encodeURIComponent(id)}/materialize`, {});
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult(response.data);
    }
    if (action === 'build_from_source') {
      const sources = collectSources(args, cleanups, deps);
      if (sources.length === 0) return errorResult('需要来源：workspacePath / path / fileName+base64 至少一个');
      const unsupported = sources.find((source) => /\.(pdf|png|jpe?g|webp)$/i.test(source.path));
      if (unsupported) {
        return errorResult(
          '这个来源不是可解析的 Word/文本说明：' + unsupported.path.split(/[\\/]/).pop() +
          '。扫描版先用 files.ocr 识别成文字、写进工作区 txt 再给 workspacePath；PDF 文本层的格式抽取还在开发中。'
        );
      }
      const extracted = await deps.client.request('POST', '/typeset/profiles/extract', { sources });
      if (extracted.status !== 200) return errorResult(messageOf(extracted.data));
      const profile = (extracted.data as { profile?: unknown }).profile;
      if (!profile || typeof profile !== 'object') return errorResult('提取结果里没有 profile');
      const warningList = Array.isArray((profile as { warnings?: unknown }).warnings)
        ? ((profile as { warnings: unknown[] }).warnings.filter((item): item is string => typeof item === 'string'))
        : [];
      const fallbackName = sources[0]!.path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? '未命名规格';
      const name = stringArg('name') || fallbackName;
      const saved = await deps.client.request('POST', '/typeset/profiles', { name, profile });
      if (saved.status !== 200) return errorResult(messageOf(saved.data));
      const profileId = (saved.data as { saved?: { id?: unknown } }).saved?.id;
      if (typeof profileId !== 'string' || !profileId) return errorResult('保存规格失败（没有返回 id）');
      let materialized: unknown = null;
      if (args.materialize !== false) {
        const response = await deps.client.request('POST', `/typeset/profiles/${encodeURIComponent(profileId)}/materialize`, {});
        if (response.status !== 200) return errorResult(messageOf(response.data));
        materialized = response.data;
      }
      let queued: unknown = null;
      if (args.apply === true) {
        const response = await deps.client.request('POST', '/word-addin/actions', {
          kind: 'typeset-profile',
          profileId,
          requestedBy: deps.agentName,
          ...(deps.sessionId ? { sessionId: deps.sessionId } : {}),
          surface: deps.agentName === 'pi-workspace' ? 'workspace' : 'reader'
        });
        if (response.status !== 200) return errorResult(messageOf(response.data));
        queued = response.data;
      }
      return textResult({
        profileId,
        name,
        warnings: warningList,
        settings: (extracted.data as { settings?: unknown }).settings,
        materialized,
        queued,
        note:
          warningList.length > 0
            ? '规格已保存' + (materialized ? '并物化' : '') + '，但有 ' + warningList.length + ' 条待核对项（见 warnings）。'
            : '规格已保存' + (materialized ? '并物化进模板库' : '') + '。' + (queued ? '已排进 Word 待执行队列。' : '')
      });
    }
    if (action === 'extract_profile' || action === 'import_profile') {
      const sources = collectSources(args, cleanups, deps);
      if (sources.length === 0) return errorResult('path 或 fileName+base64 至少给一个');
      const route = action === 'extract_profile' ? '/typeset/profiles/extract' : '/typeset/profiles/import';
      const body: Record<string, unknown> = { sources };
      const name = stringArg('name');
      if (action === 'import_profile' && name) body.name = name;
      const response = await deps.client.request('POST', route, body);
      if (response.status !== 200) return errorResult(messageOf(response.data));
      return textResult({
        ...(response.data as Record<string, unknown>),
        note:
          action === 'extract_profile'
            ? '这是提取结果，未保存；确认无误后用 import_profile 存成预设，或直接改 profile 后 save_profile。'
            : '已保存为排版规格预设；P1 起可在 Word 里按规格排版（当前可先套用 settings 到排版设置）。'
      });
    }
    return errorResult('未实现的 action：' + action);
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  } finally {
    for (const cleanup of cleanups) cleanup();
  }
}
