import type { HandoffSnippet } from './contracts.js';

/** Input shared by the 2b handoff generators. The app never writes these files. */
export interface HandoffInput {
  /** Absolute path to the Studianda executable that runs the MCP bridge. */
  executablePath: string;
  /** Absolute path to resources/agent-bridge.mjs. */
  bridgePath: string;
  /** User-selected library data directory. */
  dataDir: string;
  /** MCP server name shown to the external agent; defaults to studianda. */
  serverName?: string;
  /** Per-call timeout for the MCP bridge; defaults to 300000（远端识别要先等用户在应用里确认，窗口需要留足）. */
  toolCallTimeoutMs?: number;
}

const SERVER_NAME = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * 外部 MCP 工具默认超时：远端识别需要用户先在应用授权栏确认，
 * 确认窗口本身是 2 分钟，再算上识别耗时，120 秒太紧；默认放到 5 分钟。
 */
const DEFAULT_TOOL_CALL_TIMEOUT_MS = 300_000;

function validate(input: HandoffInput): string {
  const serverName = input.serverName ?? 'studianda';
  if (!SERVER_NAME.test(serverName)) throw new Error('serverName must match [A-Za-z0-9_-]{1,32}');
  for (const [field, value] of Object.entries({ executablePath: input.executablePath, bridgePath: input.bridgePath, dataDir: input.dataDir })) {
    if (!value || /[\r\n\0]/.test(value)) throw new Error(field + ' must be a non-empty single-line path');
  }
  return serverName;
}

function yamlString(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'";
}

/**
 * Generate a DSH cordis.patch.yml entry for the 2b mode.
 * The user pastes it into their own DSH profile; the app must not write it.
 */
export function createDshMcpHandoff(input: HandoffInput): HandoffSnippet {
  // DSH 0.3.0-rc.4 的 patch 方言：没有目标 id 时，裸条目会被当作“修改已有条目”而跳过。
  // 直接复用插件包的 insert 片段，保证粘贴到 profile 的 cordis.patch.yml 也能插入。
  const content = createDshPluginBundle(input).files['cordis.patch.yml']!;
  return {
    format: 'dsh-plugin',
    content,
    removal: '在 DSH 的 cordis.patch.yml 中删除 id 为 mcp-studianda 的条目；如果通过插件页安装，则在插件页卸载「勘读文献库」。',
  };
}

/** Generic mcpServers JSON for clients that accept the common MCP JSON shape. */
export function createMcpJsonHandoff(input: HandoffInput): HandoffSnippet {
  const serverName = validate(input);
  const timeout = input.toolCallTimeoutMs ?? DEFAULT_TOOL_CALL_TIMEOUT_MS;
  const content = JSON.stringify({
    mcpServers: {
      [serverName]: {
        command: input.executablePath,
        args: [input.bridgePath, '--data-dir', input.dataDir],
        env: { ELECTRON_RUN_AS_NODE: '1', STUDIANDA_DATA_DIR: input.dataDir },
        timeout: Math.ceil(timeout / 1000),
      },
    },
  }, null, 2) + '\n';
  return {
    format: 'mcp-json',
    content,
    removal: '从该 agent 的 mcpServers 配置中删除 ' + serverName + ' 条目；应用不会自动写入或删除该文件。',
  };
}

export interface DshPluginBundle {
  directoryName: string;
  files: Record<string, string>;
}

const DSH_PLUGIN_NAME = 'studianda-mcp-bridge';

/**
 * Build a local DSH plugin bundle directory (files only; the host writes it).
 * The user installs the directory through DSH Plugins > Add plugin.
 * This never edits the user's DSH profile directly.
 */
export function createDshPluginBundle(input: HandoffInput): DshPluginBundle {
  const serverName = validate(input);
  const timeout = input.toolCallTimeoutMs ?? DEFAULT_TOOL_CALL_TIMEOUT_MS;
  const patch = [
    '- insert:',
    '    - id: mcp-studianda',
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: ' + serverName,
    '        transport: stdio',
    '        command: ' + yamlString(input.executablePath),
    '        args:',
    '          - ' + yamlString(input.bridgePath),
    '          - --data-dir',
    '          - ' + yamlString(input.dataDir),
    '        env:',
    "          ELECTRON_RUN_AS_NODE: '1'",
    '          STUDIANDA_DATA_DIR: ' + yamlString(input.dataDir),
    '        failOnStartupError: true',
    '        toolCallTimeoutMs: ' + timeout,
    '',
  ].join('\n');
  const packageJson = {
    name: DSH_PLUGIN_NAME,
    version: '1.0.0',
    private: true,
    type: 'module',
    description: 'Studianda MCP bridge for DeepSeek Harness',
    exports: {
      './locale/*.json': './locale/*.json',
      './icon': './icon.svg',
    },
    files: ['cordis.patch.yml', 'locale/*.json', 'icon.svg', 'docs'],
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  };
  const localeEn = {
    meta: {
      title: 'Studianda MCP bridge',
      description: 'Exposes Studianda library tools to DSH over MCP.',
      detail: 'docs/DETAIL.md',
    },
  };
  const localeZh = {
    meta: {
      title: '勘读文献库 MCP',
      description: '把勘读的文献工具通过 MCP 提供给 DSH。',
      detail: 'docs/DETAIL.md',
    },
  };
  // 原创几何图形：圆角底 + 一张翻页纸 + 一个圆点；不使用任何第三方图标库路径。
  const icon = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Studianda MCP bridge">',
    '  <rect width="64" height="64" rx="14" fill="#4f6f5a"/>',
    '  <path d="M18 18h20a8 8 0 0 1 8 8v20H26a8 8 0 0 1-8-8V18Z" fill="none" stroke="#fbf7ec" stroke-width="3"/>',
    '  <path d="M26 26h20M26 34h14" fill="none" stroke="#fbf7ec" stroke-width="3" stroke-linecap="round"/>',
    '  <circle cx="44" cy="44" r="5" fill="#fbf7ec"/>',
    '</svg>',
    '',
  ].join('\n');
  const detail = [
    '# 勘读文献库 MCP',
    '',
    '这个 DSH 插件把勘读的 MCP 工具暴露给你自己的 DSH 会话。它只启动本地 bridge，不包含模型、密钥或文献内容。',
    '',
    '## 安装',
    '',
    '1. 在 DSH 打开插件页；',
    '2. 选择「添加插件」，指向本目录；',
    '3. 新开一个会话，工具列表里应出现 mcp__studianda__*。',
    '',
    '## 卸载',
    '',
    '在 DSH 插件页移除「勘读文献库 MCP」；本插件不会修改勘读的资料目录。',
    '',
    '## 边界',
    '',
    'MCP 工具写入仍走勘读的 scope + 变更集；但 DSH 自身的 shell/fs 工具不受勘读控制。',
    '',
  ].join('\n');
  return {
    directoryName: DSH_PLUGIN_NAME,
    files: {
      'package.json': JSON.stringify(packageJson, null, 2) + '\n',
      'cordis.patch.yml': patch,
      'locale/en.json': JSON.stringify(localeEn, null, 2) + '\n',
      'locale/zh.json': JSON.stringify(localeZh, null, 2) + '\n',
      'icon.svg': icon,
      'docs/DETAIL.md': detail,
    },
  };
}

