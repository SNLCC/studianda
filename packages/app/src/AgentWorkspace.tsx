/**
 * 左侧导航「Agent」页：面向整个文献库的 Agent 空间。
 *
 * 三个页面：
 * 1. 会话：与阅读伙伴共用同一套内置助手（PI）界面，但独立存储、面向全库；
 *    授权记录放在右侧面板，按当前会话来源过滤，避免显示别的来源留下的旧授权。
 * 2. 变更：最近由 Agent 写入的笔记/批注/整理操作，可批准待审变更或撤销。
 * 3. MCP 配置（其他 AI 应用）：生成 DeepSeek Harness 的 MCP 插件包 / 复制通用 mcpServers JSON。
 *
 * 不使用弹窗，作为 kr-app-main 里的独立页面渲染。
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { AgentGrantInfo, AgentOcrRequestInfo, AgentOperationInfo, RuntimeAdapter } from '@studianda/host';
import type { DocumentSummary } from '@studianda/shared';
import type { ApiClient } from '@studianda/api-client';
import { createDshPluginBundle, createMcpJsonHandoff, type HandoffSnippet } from '@studianda/agent-runtime';
import { copyPlainText } from './clipboard.js';
import { AGENT_RUNTIME_NAME, MCP_ACCESS_NAME, agentDisplayName } from './agent-access/labels.js';
import { QaChatPanel } from './QaChatPanel.js';
import {
  agentPermissionModeLabel,
  recordScopeGrantApproved,
  useAgentPermissionMode,
  useAgentPermissionReviewNotes
} from './agent-permissions.js';
import {
  canApplyOperation,
  canUndoOperation,
  describeAgentOperation,
  formatOperationTime,
  operationStatusLabel
} from './agent-operations.js';

type AgentPage = 'chat' | 'changes' | 'mcp';

export function AgentWorkspace({
  adapter,
  api,
  context,
  documents,
  project,
  onClearContext,
  openMcpSignal = 0,
  onActiveSessionChange
}: {
  adapter: RuntimeAdapter;
  api?: ApiClient;
  context: { documentId: string; name: string; page: number; quote: string } | null;
  documents: DocumentSummary[];
  project?: { id: string; name: string } | null;
  onClearContext?(): void;
  /** 外部入口（设置/阅读伙伴）请求跳到「MCP 配置」tab 时递增。 */
  openMcpSignal?: number;
  /** 学习计时：当前打开且有消息的顶级研究助手会话 id；空会话/切走报 null。 */
  onActiveSessionChange?(sessionId: string | null): void;
}): JSX.Element {
  const [page, setPage] = useState<AgentPage>('chat');
  useEffect(() => {
    if (openMcpSignal > 0) setPage('mcp');
  }, [openMcpSignal]);
  const projectContext = project ?? null;
  const [scopeOpen, setScopeOpen] = useState(false);
  const [grants, setGrants] = useState<AgentGrantInfo[]>([]);
  const [scopeNotice, setScopeNotice] = useState('');
  const [scopeBusy, setScopeBusy] = useState('');
  const [operations, setOperations] = useState<AgentOperationInfo[]>([]);
  const [operationNotice, setOperationNotice] = useState('');
  const [operationBusy, setOperationBusy] = useState('');
  /** 二次确认：删除单条记录 / 清空全部记录。 */
  const [operationConfirm, setOperationConfirm] = useState('');
  const [clearConfirm, setClearConfirm] = useState(false);
  const [ocrRequests, setOcrRequests] = useState<AgentOcrRequestInfo[]>([]);
  const permissionMode = useAgentPermissionMode();
  const permissionReviewNotes = useAgentPermissionReviewNotes();
  const [ocrBusy, setOcrBusy] = useState('');
  const pendingReviewCount = operations.filter((operation) => canApplyOperation(operation)).length;

  const agentName = 'pi-workspace';
  const agentLabel = (name: string): string => agentDisplayName(name);
  const isSessionAgent = (name: string): boolean => name === 'pi' || name === 'pi-workspace';
  const sessionGrants = grants.filter((grant) => grant.agentName === agentName);
  const mcpGrants = grants.filter((grant) => !isSessionAgent(grant.agentName));
  const sessionPending = sessionGrants.filter((grant) => grant.status === 'pending');
  const sessionActive = sessionGrants.filter((grant) => grant.status === 'granted');
  const mcpPending = mcpGrants.filter((grant) => grant.status === 'pending');
  const mcpActive = mcpGrants.filter((grant) => grant.status === 'granted');
  const scopePending = page === 'mcp' ? mcpPending : sessionPending;
  const scopeActive = page === 'mcp' ? mcpActive : sessionActive;
  // 识别请求不区分来源：内置 PI 会阻塞等待，外部 MCP 客户端同样在等待，
  // 而且外部客户端没有别的确认入口——所以两类请求都在授权栏里显示，按创建时间排序。
  const ocrPending = ocrRequests.filter((request) => request.status === 'pending');
  const mcpOcr = ocrPending.filter((request) => !isSessionAgent(request.agentName));
  const lastPendingOcrRef = useRef(0);

  const loadGrants = async (): Promise<void> => {
    if (!adapter.listAgentGrants) return;
    try {
      setGrants(await adapter.listAgentGrants());
    } catch {
      // 授权接口不可用时保持静默：不阻塞会话。
    }
  };

  useEffect(() => {
    void loadGrants();
    const timer = window.setInterval(() => void loadGrants(), 2500);
    return () => window.clearInterval(timer);
  }, [adapter]);

  const loadOcrRequests = async (): Promise<void> => {
    if (!adapter.listAgentOcrRequests) return;
    try {
      setOcrRequests(await adapter.listAgentOcrRequests());
    } catch {
      // 识别确认接口不可用时保持静默：不阻塞会话。
    }
  };

  useEffect(() => {
    void loadOcrRequests();
    const timer = window.setInterval(() => void loadOcrRequests(), 2000);
    return () => window.clearInterval(timer);
  }, [adapter]);

  // 新的识别请求出现时自动打开授权栏：工具调用在阻塞等待，卡片必须马上可见。
  useEffect(() => {
    if (ocrPending.length > lastPendingOcrRef.current) setScopeOpen(true);
    lastPendingOcrRef.current = ocrPending.length;
  }, [ocrPending.length]);

  const decideOcr = async (request: AgentOcrRequestInfo, approve: boolean): Promise<void> => {
    const decide = approve ? adapter.approveAgentOcrRequest : adapter.denyAgentOcrRequest;
    if (!decide) return;
    setOcrBusy(request.id);
    const result = await decide(request.id);
    setScopeNotice(result.message);
    setOcrBusy('');
    await loadOcrRequests();
  };

  const approve = async (grant: AgentGrantInfo, caps: string[]): Promise<void> => {
    if (!adapter.approveAgentGrant) return;
    setScopeBusy(grant.id);
    const result = await adapter.approveAgentGrant(grant.id, caps);
    if (result?.ok !== false && isSessionAgent(grant.agentName)) {
      recordScopeGrantApproved(grant, scopeLabel(grant));
    }
    setScopeNotice(result.message);
    setScopeBusy('');
    await loadGrants();
  };

  const revoke = async (grant: AgentGrantInfo): Promise<void> => {
    if (!adapter.revokeAgentGrant) return;
    setScopeBusy(grant.id);
    const result = await adapter.revokeAgentGrant(grant.id);
    setScopeNotice(result.message);
    setScopeBusy('');
    await loadGrants();
  };

  /** 新建/切换会话时清空当前后端授权：授权只跟随当前会话。 */
  const clearScopeForConversation = async (): Promise<void> => {
    if (!adapter.listAgentGrants || !adapter.revokeAgentGrant) return;
    try {
      const list = await adapter.listAgentGrants();
      for (const grant of list) {
        if (grant.agentName === agentName) await adapter.revokeAgentGrant(grant.id);
      }
      setScopeNotice('会话已切换，旧授权已清空。');
      await loadGrants();
    } catch {
      // 授权接口不可用时不影响会话本身。
    }
  };

  const loadOperations = async (): Promise<void> => {
    if (!adapter.listAgentOperations) return;
    try {
      setOperations(await adapter.listAgentOperations());
    } catch {
      // 变更接口不可用时保持静默：不阻塞会话。
    }
  };

  useEffect(() => {
    void loadOperations();
    // 会话页的写入不会触发渲染层事件，靠轮询把新变更带到「变更」页。
    const timer = window.setInterval(() => void loadOperations(), 5000);
    return () => window.clearInterval(timer);
  }, [adapter]);

  const applyOperation = async (operation: AgentOperationInfo): Promise<void> => {
    if (!adapter.applyAgentOperation) return;
    setOperationBusy(operation.id);
    try {
      const result = await adapter.applyAgentOperation(operation.id);
      setOperationNotice(result.message);
    } catch (cause) {
      setOperationNotice(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setOperationBusy('');
      await loadOperations();
    }
  };

  const undoOperation = async (operation: AgentOperationInfo): Promise<void> => {
    if (!adapter.undoAgentOperation) return;
    setOperationBusy(operation.id);
    try {
      const result = await adapter.undoAgentOperation(operation.id);
      setOperationNotice(result.message);
    } catch (cause) {
      setOperationNotice(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setOperationBusy('');
      await loadOperations();
    }
  };

  const deleteOperation = async (operation: AgentOperationInfo): Promise<void> => {
    if (!adapter.deleteAgentOperation) return;
    setOperationBusy(operation.id);
    try {
      const result = await adapter.deleteAgentOperation(operation.id);
      setOperationNotice(result.message);
      if (result.ok) setOperationConfirm('');
    } catch (cause) {
      setOperationNotice(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setOperationBusy('');
      await loadOperations();
    }
  };

  const clearOperations = async (): Promise<void> => {
    if (!adapter.clearAgentOperations) return;
    setOperationBusy('__all__');
    try {
      const result = await adapter.clearAgentOperations();
      setOperationNotice(result.message);
      if (result.ok) setClearConfirm(false);
    } catch (cause) {
      setOperationNotice(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setOperationBusy('');
      await loadOperations();
    }
  };

  const scopeLabel = (grant: AgentGrantInfo): string => {
    if (grant.projectId) return '项目范围';
    if (grant.documentIds.length > 0) {
      const names = grant.documentIds.map((id) => {
        const document = documents.find((item) => item.id === id);
        return document?.name ?? id.slice(0, 8);
      });
      const text = names.join('、');
      return text.length > 60 ? text.slice(0, 60) + '…' : text;
    }
    if (grant.locator?.kind === 'section') {
      return '章节：' + (grant.locator.title ?? '未命名');
    }
    return '整个文献库';
  };

  const renderScopePanel = (): JSX.Element => (
    <aside className="kr-agent-scope-panel" aria-label={page === 'mcp' ? 'MCP 授权记录' : '会话授权记录'}>
      <div className="kr-agent-scope-panel__head">
        <strong>{page === 'mcp' ? 'MCP 授权记录' : '授权记录'}</strong>
        <button type="button" onClick={() => setScopeOpen(false)} aria-label="关闭授权记录">
          ×
        </button>
      </div>
      <p className="kr-agent-scope-panel__sub">
        {page === 'mcp'
          ? MCP_ACCESS_NAME + '通过本机 MCP 服务申请的范围；批准后该应用的 MCP 工具才能继续。'
          : '当前运行时：' + AGENT_RUNTIME_NAME.pi + '；切换或新建会话会清空旧授权。'}
          {' '}当前权限模式：{agentPermissionModeLabel(permissionMode)}。
        </p>
      {ocrPending.length > 0 ? (
        <>
          <p className="kr-agent-scope-panel__sub">
            识别请求：MinerU / 视觉模型会把页面图像发送到对应服务，需要你确认后才执行；本机识别不经过这里。
          </p>
          {ocrPending.map((request) => (
            <div key={request.id} className="kr-agent-scope-panel__item is-pending">
              <strong>识别请求 · {request.documentName}</strong>
              <dl>
                <dt>来源</dt>
                <dd>{agentLabel(request.agentName)}</dd>
                <dt>页码</dt>
                <dd>第 {request.pageStart}–{request.pageEnd} 页（{request.pageCount} 页）</dd>
                <dt>方式</dt>
                <dd>{request.engineLabel}</dd>
                <dt>外发</dt>
                <dd>{request.destination}</dd>
              </dl>
              <div className="kr-agent-scope-panel__actions">
                <button type="button" disabled={ocrBusy === request.id} onClick={() => void decideOcr(request, true)}>
                  允许识别
                </button>
                <button type="button" disabled={ocrBusy === request.id} onClick={() => void decideOcr(request, false)}>
                  拒绝
                </button>
              </div>
            </div>
          ))}
        </>
      ) : null}
      {scopePending.length === 0 && scopeActive.length === 0 && ocrPending.length === 0 ? (
        <p className="kr-agent-scope-panel__empty">
          {page === 'mcp'
            ? '还没有外部应用的 MCP 授权请求。外部应用调用工具需要读取文献时，请求会出现在这里。'
            : '当前会话还没有授权。研究助手需要读取文献时，会先在这里请求你确认。'}
        </p>
      ) : null}
      {scopePending.map((grant) => (
        <div key={grant.id} className="kr-agent-scope-panel__item is-pending">
          <strong>等待批准</strong>
          <dl>
            <dt>来源</dt><dd>{agentLabel(grant.agentName)}</dd>
            <dt>范围</dt><dd>{scopeLabel(grant)}</dd>
            <dt>能力</dt><dd>{grant.caps.join(' / ')}</dd>
            {grant.locator?.kind === 'section' ? (
              <><dt>章节</dt><dd>{grant.locator.title}（第 {grant.locator.startPage}-{grant.locator.endPage} 页）</dd></>
            ) : null}
            <dt>有效期</dt><dd>{grant.expiresAt ? new Date(grant.expiresAt).toLocaleString() : '默认时长'}</dd>
          </dl>
          {permissionReviewNotes.get(grant.id) ? (
            <p className="kr-agent-scope-panel__sub" role="alert" style={{ color: '#8a4b25' }}>
              未自动批准：{permissionReviewNotes.get(grant.id)}（仍由你决定）
            </p>
          ) : null}
          <div className="kr-agent-scope-panel__actions">
            <button type="button" disabled={scopeBusy === grant.id} onClick={() => void approve(grant, ['read'])}>
              允许读取
            </button>
            <button type="button" disabled={scopeBusy === grant.id} onClick={() => void approve(grant, ['read', 'write', 'organize'])}>
              允许读写整理
            </button>
            <button type="button" disabled={scopeBusy === grant.id} onClick={() => void revoke(grant)}>
              拒绝
            </button>
          </div>
        </div>
      ))}
      {scopeActive.map((grant) => (
        <div key={grant.id} className="kr-agent-scope-panel__item">
          <strong>已授权</strong>
          <dl>
            <dt>来源</dt><dd>{agentLabel(grant.agentName)}</dd>
            <dt>范围</dt><dd>{scopeLabel(grant)}</dd>
            <dt>能力</dt><dd>{grant.caps.join(' / ')}</dd>
            <dt>到期</dt><dd>{grant.expiresAt ? new Date(grant.expiresAt).toLocaleString() : '默认时长'}</dd>
          </dl>
          <div className="kr-agent-scope-panel__actions">
            <button type="button" disabled={scopeBusy === grant.id} onClick={() => void revoke(grant)}>
              撤销
            </button>
          </div>
        </div>
      ))}
      {scopeNotice ? <p className="kr-agent-scope-panel__notice">{scopeNotice}</p> : null}
    </aside>
  );

  const renderChangeList = (): JSX.Element => (
    <div className="kr-agent-changes">
      <div className="kr-agent-changes__head">
        <div>
          <h2>最近变更</h2>
          <p>Agent 通过笔记、批注和整理工具写入的改动会记录在这里，可撤销；读伴与研究助手写的是同一个文献库。</p>
        </div>
        <span className="kr-agent-changes__head-actions">
          <button type="button" onClick={() => void loadOperations()} disabled={!adapter.listAgentOperations}>
            刷新
          </button>
          {adapter.clearAgentOperations && operations.length > 0 ? (
            clearConfirm ? (
              <>
                <button type="button" disabled={operationBusy === '__all__'} onClick={() => void clearOperations()}>
                  确认清空
                </button>
                <button type="button" onClick={() => setClearConfirm(false)}>取消</button>
              </>
            ) : (
              <button type="button" onClick={() => setClearConfirm(true)}>清空记录</button>
            )
          ) : null}
        </span>
      </div>
      {!adapter.listAgentOperations ? (
        <p className="kr-agent-changes__empty">当前宿主没有提供变更记录接口。</p>
      ) : operations.length === 0 ? (
        <p className="kr-agent-changes__empty">
          还没有 Agent 变更。它在笔记、批注或整理里写入后，这里会出现记录。
        </p>
      ) : (
        <ul className="kr-agent-changes__list">
          {operations.map((operation) => {
            const summary = describeAgentOperation(operation);
            const waiting = canApplyOperation(operation);
            const undoable = canUndoOperation(operation);
            return (
              <li key={operation.id} className={'kr-agent-changes__item' + (waiting ? ' is-pending' : '')}>
                <div className="kr-agent-changes__main">
                  <div className="kr-agent-changes__title">
                    <strong>{summary.title}</strong>
                    {summary.detail ? <span>{summary.detail}</span> : null}
                  </div>
                  <div className="kr-agent-changes__meta">
                    <span>{agentLabel(operation.agentName)}</span>
                    <span>{formatOperationTime(operation.created)}</span>
                    <span className={'kr-agent-changes__status' + (waiting ? ' is-pending' : '')}>
                      {operationStatusLabel(operation.status)}
                    </span>
                  </div>
                </div>
                <div className="kr-agent-changes__actions">
                  {waiting ? (
                    <button
                      type="button"
                      disabled={operationBusy === operation.id}
                      onClick={() => void applyOperation(operation)}
                    >
                      批准应用
                    </button>
                  ) : null}
                  {undoable ? (
                    <button
                      type="button"
                      disabled={operationBusy === operation.id}
                      onClick={() => void undoOperation(operation)}
                    >
                      撤销
                    </button>
                  ) : null}
                  {adapter.deleteAgentOperation ? (
                    operationConfirm === operation.id ? (
                      <>
                        <button
                          type="button"
                          disabled={operationBusy === operation.id}
                          onClick={() => void deleteOperation(operation)}
                        >
                          确认删除
                        </button>
                        <button type="button" onClick={() => setOperationConfirm('')}>取消</button>
                      </>
                    ) : (
                      <button
                        type="button"
                        title="只删除这条变更记录，不回滚已写入的内容"
                        onClick={() => setOperationConfirm(operation.id)}
                      >
                        删除
                      </button>
                    )
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {operationNotice ? (
        <p className="kr-agent-changes__notice" role="status">
          {operationNotice}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="kr-agent-page">
      <header className="kr-agent-page__head">
        <div className="kr-agent-page__title">
          <h1>研究助手</h1>
          <p>面向整个文献库的会话与工具空间。</p>
        </div>
        <div className="kr-agent-page__actions">
          <nav className="kr-agent-page__tabs" role="tablist" aria-label="研究助手页面">
            <button
              type="button"
              role="tab"
              aria-selected={page === 'chat'}
              className={page === 'chat' ? 'is-active' : undefined}
              onClick={() => setPage('chat')}
            >
              会话
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === 'changes'}
              className={page === 'changes' ? 'is-active' : undefined}
              onClick={() => setPage('changes')}
            >
              变更
              {pendingReviewCount > 0 ? <b className="kr-agent-page__tab-count">{pendingReviewCount}</b> : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === 'mcp'}
              className={page === 'mcp' ? 'is-active' : undefined}
              onClick={() => setPage('mcp')}
            >
              MCP 配置
            </button>
          </nav>
          {page !== 'changes' ? (
            <button
              type="button"
              className={'kr-agent-page__scope-toggle' + (scopePending.length + ocrPending.length > 0 ? ' has-pending' : '')}
              onClick={() => setScopeOpen((value) => !value)}
            >
              {page === 'mcp' ? 'MCP 授权记录' : '授权记录'}
              {scopePending.length + ocrPending.length > 0 ? <b>{scopePending.length + ocrPending.length}</b> : null}
            </button>
          ) : null}
        </div>
      </header>
      <div className="kr-agent-body">
        {page === 'chat' ? (
          <div className="kr-agent-chat-main">
            {(sessionPending.length > 0 || ocrPending.length > 0) && !scopeOpen ? (
              <div className="kr-agent-scope-alert" role="status">
                <span>
                  {sessionPending.length > 0
                    ? agentLabel(agentName) + ' 请求授权：' + sessionPending.map((grant) => scopeLabel(grant)).join('、')
                    : ''}
                  {sessionPending.length > 0 && ocrPending.length > 0 ? '；' : ''}
                  {ocrPending.length > 0
                    ? '请求识别 ' + ocrPending.map((request) => agentLabel(request.agentName) + '·' + request.documentName + ' 第 ' + request.pageStart + '–' + request.pageEnd + ' 页').join('、')
                    : ''}
                </span>
                <button type="button" onClick={() => setScopeOpen(true)}>
                  查看并批准
                </button>
              </div>
            ) : null}
            <QaChatPanel
              adapter={adapter}
              api={api}
              context={context}
              documentNames={Object.fromEntries(documents.map((item) => [item.id, item.name]))}
              onOpenWebCitation={(url) => void adapter.openExternal?.(url)}
              storageScope="workspace"
              sessionSidebar
              inlineScopeApproval={false}
              referenceVariant="research"
              projectContext={projectContext}
              onConversationChange={() => void clearScopeForConversation()}
              onClearContext={onClearContext}
              onActiveSessionChange={onActiveSessionChange}
            />
          </div>
        ) : page === 'changes' ? (
          renderChangeList()
        ) : (
          <div className="kr-agent-mcp-main">
            {mcpPending.length > 0 && !scopeOpen ? (
              <div className="kr-agent-scope-alert" role="status">
                <span>
                  {MCP_ACCESS_NAME}请求授权：{mcpPending.map((grant) => scopeLabel(grant)).join('、')}
                </span>
                <button type="button" onClick={() => setScopeOpen(true)}>
                  查看并批准
                </button>
              </div>
            ) : null}
            {mcpOcr.length > 0 && !scopeOpen ? (
              <div className="kr-agent-scope-alert" role="status">
                <span>
                  {MCP_ACCESS_NAME}请求识别：
                  {mcpOcr.map((request) => agentLabel(request.agentName) + '·' + request.documentName + ' 第 ' + request.pageStart + '–' + request.pageEnd + ' 页').join('、')}
                </span>
                <button type="button" onClick={() => setScopeOpen(true)}>
                  查看并批准
                </button>
              </div>
            ) : null}
            <McpConfigPage adapter={adapter} />
          </div>
        )}
        {scopeOpen && page !== 'changes' ? renderScopePanel() : null}
      </div>
    </div>
  );
}

function McpConfigPage({ adapter }: { adapter: RuntimeAdapter }): JSX.Element {
  const [executablePath, setExecutablePath] = useState('');
  const [bridgePath, setBridgePath] = useState('');
  const [dataDir, setDataDir] = useState('');
  const [bridgeAvailable, setBridgeAvailable] = useState<boolean | null>(null);
  const [bridgeHashVerified, setBridgeHashVerified] = useState<boolean | null>(null);
  const [pluginPath, setPluginPath] = useState('');
  const [snippet, setSnippet] = useState<HandoffSnippet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [detecting, setDetecting] = useState(false);

  const detectEnvironment = async (): Promise<void> => {
    const getInfo = adapter.getAgentIntegrationInfo;
    if (!getInfo) {
      setError('当前宿主不支持检测 Agent 环境。');
      setLoaded(true);
      return;
    }
    setDetecting(true);
    setError('');
    setNotice('');
    try {
      const info = await getInfo.call(adapter);
      if (!info) {
        setError('没有读取到 Agent 环境信息。');
        return;
      }
      setExecutablePath(info.executablePath);
      setBridgePath(info.bridgePath);
      setBridgeAvailable(info.bridgeAvailable);
      setBridgeHashVerified(info.bridgeHashVerified);
      let dir = info.dataDir;
      if (!dir && adapter.getDataLocation) {
        try { dir = await adapter.getDataLocation(); } catch { dir = ''; }
      }
      setDataDir(dir);
      setLoaded(true);
    } catch (cause) {
      setBridgeAvailable(null);
      setLoaded(true);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDetecting(false);
    }
  };

  const copy = async (text: string, ok: string): Promise<void> => {
    const copied = await copyPlainText(text);
    setNotice(copied ? ok : '复制失败，请手动选中复制。');
  };

  const generatePlugin = async (): Promise<void> => {
    setError('');
    setNotice('');
    setPluginPath('');
    if (!adapter.writeAgentConnectorBundle) {
      setError('当前宿主不支持生成插件包。');
      return;
    }
    if (bridgeAvailable && bridgeHashVerified === false) {
      setError('agent-bridge.mjs 未通过 SHA-256 校验，已拒绝生成。');
      return;
    }
    if (!dataDir) {
      setError('还没有资料目录，无法生成指向资料目录的插件。请先完成资料目录设置。');
      return;
    }
    setBusy(true);
    try {
      const bundle = createDshPluginBundle({ executablePath, bridgePath, dataDir });
      const result = await adapter.writeAgentConnectorBundle({
        kind: 'dsh',
        directoryName: bundle.directoryName,
        files: bundle.files
      });
      if (!result.ok) throw new Error(result.message);
      setPluginPath(result.path ?? '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const generateJson = (): void => {
    setError('');
    setNotice('');
    try {
      setSnippet(createMcpJsonHandoff({ executablePath, bridgePath, dataDir }));
    } catch (cause) {
      setSnippet(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <div className="kr-agent-mcp">
      <section className="kr-agent-mcp__card">
        <div className="kr-agent-mcp__row">
          <div>
            <h2>DeepSeek Harness 插件（DSH）</h2>
            <p>生成一个可安装的插件目录，让 DeepSeek Harness 通过本机 MCP 使用勘读的文献工具。
              这是「其他 AI 应用（MCP）」的一种宿主类型；配置只生成片段，不修改对方的配置文件。</p>
          </div>
          <span className={'kr-agent-mcp__status' + (loaded && bridgeAvailable ? ' is-ok' : ' is-warn')}>
            {!loaded ? '未检测' : bridgeAvailable ? 'MCP 服务可用' : '未找到 MCP 服务'}
          </span>
        </div>
        <div className="kr-agent-mcp__actions">
          <button type="button" onClick={() => void detectEnvironment()} disabled={detecting || busy}>
            {detecting ? '检测中…' : '检测环境'}
          </button>
          <button
            type="button"
            className="kr-primary"
            disabled={busy || detecting || !executablePath || !bridgePath || !dataDir}
            onClick={() => void generatePlugin()}
            title={!dataDir ? '缺少资料目录' : !bridgePath ? '缺少 bridge 路径' : undefined}
          >
            {busy ? '生成中…' : '生成 DSH 插件包'}
          </button>
          <button type="button" onClick={generateJson} disabled={!executablePath || !bridgePath || !dataDir}>
            复制通用 MCP 配置（mcpServers）
          </button>
        </div>
        {!dataDir && loaded ? (
          <p className="kr-page-error">资料目录未就绪：请先完成资料目录设置后再生成插件。</p>
        ) : null}
        {bridgeAvailable && bridgeHashVerified === false ? (
          <p className="kr-page-error">agent-bridge.mjs 已存在但未通过 SHA-256 校验，请重新安装。</p>
        ) : null}
        {!bridgeAvailable && loaded ? (
          <p className="kr-muted">当前构建没有找到 agent-bridge.mjs；打包版会提供，开发版请先构建 bridge。</p>
        ) : null}
        {error ? <p className="kr-page-error">失败：{error}</p> : null}
        {notice ? <p className="kr-muted" role="status">{notice}</p> : null}
        {pluginPath ? (
          <div className="kr-agent-mcp__result">
            <p>插件目录已生成：</p>
            <code>{pluginPath}</code>
            <div className="kr-agent-mcp__actions">
              <button type="button" onClick={() => void copy(pluginPath, '目录路径已复制。')}>复制目录路径</button>
              <button type="button" onClick={() => setPluginPath('')}>关闭提示</button>
            </div>
            <p className="kr-muted">在 DSH「插件 → 添加插件」中选择这个目录；新会话说工具列表会出现 mcp__studianda__*。</p>
          </div>
        ) : null}
      </section>

      <section className="kr-agent-mcp__card">
        <h2>{AGENT_RUNTIME_NAME.pi}</h2>
        <p className="kr-muted">{AGENT_RUNTIME_NAME.pi}已自动挂载 Studianda MCP；在会话页选它即可使用，不需要这里配置。</p>
      </section>

      <section className="kr-agent-mcp__card">
        <h2>MCP 与授权</h2>
        <p className="kr-muted">
          MCP 工具调用同样需要 scope 授权。其他 AI 应用（MCP）通过本机 MCP 服务发起的授权请求会出现在本页右上角的「MCP 授权记录」；只有内置助手（PI）会话自己发起的授权，才在「会话」页的授权记录里。识别请求同样会阻塞等待：MinerU / 视觉模型触发的识别无论来自哪个会话或外部应用，都会在右上角授权栏里等你确认，确认前不会上传页面图像。
        </p>
      </section>

      {snippet ? (
        <section className="kr-agent-mcp__card">
          <div className="kr-agent-mcp__row">
            <h2>MCP JSON</h2>
            <button type="button" onClick={() => void copy(snippet.content, 'MCP JSON 已复制。')}>复制 JSON</button>
          </div>
          <pre>{snippet.content}</pre>
          <p className="kr-muted">移除方式：{snippet.removal}</p>
        </section>
      ) : null}

      <details className="kr-agent-mcp__advanced">
        <summary>高级：连接路径</summary>
        <label>
          Studianda 可执行文件
          <input value={executablePath} onChange={(event) => setExecutablePath(event.target.value)} spellCheck={false} />
        </label>
        <label>
          agent-bridge.mjs
          <input value={bridgePath} onChange={(event) => setBridgePath(event.target.value)} spellCheck={false} />
        </label>
        <label>
          资料目录
          <input value={dataDir} onChange={(event) => setDataDir(event.target.value)} spellCheck={false} />
        </label>
      </details>
    </div>
  );
}
