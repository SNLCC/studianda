import { callBridgeTool, visibleBridgeTools, type BridgeDeps } from './tools.js';

const PROTOCOL_VERSION = '2024-11-05';

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function response(id: string | number, result: unknown) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id: string | number, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/** 正在执行的 tools/call：MCP 取消通知按 JSON-RPC id 找到对应调用并转告 Core。 */
const inFlight = new Map<string, { tool: string; agentName: string; documentId: string }>();

/** scope 引导语按接入方式区分：内置助手的只读请求由 Core 自动授予，外部应用仍需人工批准。 */
const SCOPE_HINT_INTERNAL = '先调用 scope.request；只读请求会自动授予，写/整理仍需用户在勘读工作台批准。该调用会阻塞等待，批准后直接返回 granted；随后先 capabilities 再读文献，不要让用户再回复“已批准”。';
const SCOPE_HINT_EXTERNAL = '先调用 scope.request；它会在工具调用内等待用户在勘读工作台批准（最长约 10 分钟），批准后直接返回 granted。随后先 capabilities 再读文献，不要让用户再回复“已批准”。';

/** Handle one MCP JSON-RPC message. Returns null for notifications. */
export async function handleRpc(message: RpcRequest, deps: BridgeDeps): Promise<unknown | null> {
  if (message.method === 'notifications/cancelled') {
    // 宿主放弃了一次工具调用：撤销它尚未确认的识别请求，避免用户之后批准时又真的上传。
    const rawId = message.params?.requestId;
    const key = rawId === undefined || rawId === null ? '' : String(rawId);
    const call = key ? inFlight.get(key) : undefined;
    if (call?.tool === 'compute') {
      void deps.client
        .request('POST', '/agent/ocr-requests/cancel', {
          agentName: call.agentName,
          ...(call.documentId ? { documentId: call.documentId } : {})
        })
        .catch(() => undefined);
    }
    return null;
  }
  if (message.id === undefined || message.id === null) return null;
  const id = message.id;
  if (message.method === 'initialize') {
    const clientInfo = message.params?.clientInfo;
    if (!deps.agentNameLocked && clientInfo && typeof clientInfo === 'object' && !Array.isArray(clientInfo)) {
      const name = (clientInfo as { name?: unknown }).name;
      if (typeof name === 'string' && name.trim()) deps.agentName = name.trim().slice(0, 80);
    }
    return response(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'studianda-agent-bridge', version: '0.0.0' },
      instructions: (deps.internal ? SCOPE_HINT_INTERNAL : SCOPE_HINT_EXTERNAL) + '引用必须带文献 id 与页码；写入受 scope caps 限制。需要联网时优先调用 web 工具（结果带 anchorId，引用写在句末）；宿主自带的联网搜索属于外部来源，不要与本桥锚点混用。扫描页（library.pages 的 textSource=none）不要当成空白页；先用一行说明要识别哪些页、用什么方式，再调用 compute.ocr（page/pageEnd，单次最多 8 页）。本机识别直接执行（离线）；MinerU/视觉模型返回 approval_required，请在回答里请用户到「识别请求」卡确认，不要在同一回合反复调用；确认完成后重新调用或读取 library.pages 获取文字。需要管理 Word 加载项的排版模板库/引用样式库/期刊缩写时用 word_addin 工具（action 见 tools/list）；附件可用 *_data 传 base64，只写本机模板/样式库，不改 Word 文档。',
    });
  }
  if (message.method === 'ping') return response(id, {});
  if (message.method === 'tools/list') {
    return response(id, { tools: visibleBridgeTools(deps) });
  }
  if (message.method === 'tools/call') {
    const name = typeof message.params?.name === 'string' ? message.params.name : '';
    const args = message.params?.arguments && typeof message.params.arguments === 'object' && !Array.isArray(message.params.arguments)
      ? message.params.arguments as Record<string, unknown>
      : {};
    if (!name) return rpcError(id, -32602, 'tools/call requires a tool name');
    // 未暴露的工具（内部工具、未配置工作区时的 files）也不能被直接指名调用，避免绕过 tools/list 跳过外部可见边界。
    if (!visibleBridgeTools(deps).some((tool) => tool.name === name)) {
      return rpcError(id, -32602, 'Unknown tool: ' + name);
    }
    const key = String(id);
    inFlight.set(key, {
      tool: name,
      agentName: deps.agentName,
      documentId: typeof args.documentId === 'string' ? args.documentId : ''
    });
    try {
      const result = await callBridgeTool(name, args, deps);
      return response(id, result);
    } finally {
      inFlight.delete(key);
    }
  }
  return rpcError(id, -32601, 'Method not found: ' + String(message.method));
}
