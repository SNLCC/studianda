import { describe, expect, it } from 'vitest';
import { createDshMcpHandoff, createDshPluginBundle, createMcpJsonHandoff } from '../src/handoff.js';

const input = {
  executablePath: 'C:\\Program Files\\Studianda\\Studianda.exe',
  bridgePath: 'C:\\Program Files\\Studianda\\resources\\agent-bridge.mjs',
  dataDir: "D:\\资料\\O'Brien",
  toolCallTimeoutMs: 90000,
};

describe('createDshMcpHandoff', () => {
  it('generates a DSH patch entry without writing files', () => {
    const snippet = createDshMcpHandoff(input);
    expect(snippet.format).toBe('dsh-plugin');
    expect(snippet.content).toContain('- insert:');
    expect(snippet.content).toContain('    - id: mcp-studianda');
    expect(snippet.content).toContain("name: '@deepseek-ai/dsh-mcp-client'");
    expect(snippet.content).toContain("command: 'C:\\Program Files\\Studianda\\Studianda.exe'");
    expect(snippet.content).toContain('serverName: studianda');
    expect(snippet.content).toContain("STUDIANDA_DATA_DIR: 'D:\\资料\\O''Brien'");
    expect(snippet.content).toContain('toolCallTimeoutMs: 90000');
    expect(snippet.removal).toContain('mcp-studianda');
  });

  it('rejects invalid server names and multiline paths', () => {
    expect(() => createDshMcpHandoff({ ...input, serverName: 'bad name' })).toThrow();
    expect(() => createDshMcpHandoff({ ...input, dataDir: 'D:\\a\nb' })).toThrow();
  });
});

describe('createMcpJsonHandoff', () => {
  it('generates parseable mcpServers JSON', () => {
    const snippet = createMcpJsonHandoff(input);
    expect(snippet.format).toBe('mcp-json');
    const parsed = JSON.parse(snippet.content) as { mcpServers: Record<string, { args: string[]; env: Record<string, string>; timeout: number }> };
    expect(parsed.mcpServers.studianda.args).toEqual([input.bridgePath, '--data-dir', input.dataDir]);
    expect(parsed.mcpServers.studianda.env.ELECTRON_RUN_AS_NODE).toBe('1');
    expect(parsed.mcpServers.studianda.timeout).toBe(90);
    expect(snippet.removal).toContain('studianda');
  });
});

describe('default tool call timeout', () => {
  it('leaves enough time for a remote OCR confirmation (5 minutes)', () => {
    const withoutTimeout = { ...input, toolCallTimeoutMs: undefined };
    expect(createDshMcpHandoff(withoutTimeout).content).toContain('toolCallTimeoutMs: 300000');
    const mcp = JSON.parse(createMcpJsonHandoff(withoutTimeout).content) as {
      mcpServers: Record<string, { timeout: number }>;
    };
    expect(mcp.mcpServers.studianda.timeout).toBe(300);
    expect(createDshPluginBundle(withoutTimeout).files['cordis.patch.yml']).toContain('toolCallTimeoutMs: 300000');
  });
});

describe('createDshPluginBundle', () => {
  it('builds a local DSH plugin directory with metadata and patch', () => {
    const bundle = createDshPluginBundle(input);
    expect(bundle.directoryName).toBe('studianda-mcp-bridge');
    const pkg = JSON.parse(bundle.files['package.json']) as { dsh: { bundle: { patch: string } }; files: string[] };
    expect(pkg.dsh.bundle.patch).toBe('./cordis.patch.yml');
    expect(pkg.files).toContain('cordis.patch.yml');
    expect(bundle.files['cordis.patch.yml']).toContain("serverName: studianda");
    expect(bundle.files['cordis.patch.yml']).toContain("STUDIANDA_DATA_DIR: 'D:\\资料\\O''Brien'");
    expect(bundle.files['cordis.patch.yml']).not.toContain('STUDIANDA_AGENT_CAPS');
    const zh = JSON.parse(bundle.files['locale/zh.json']) as { meta: { title: string } };
    expect(zh.meta.title).toBe('勘读文献库 MCP');
    expect(bundle.files['icon.svg']).toContain('<svg');
    expect(bundle.files['docs/DETAIL.md']).toContain('安装');
  });
});
