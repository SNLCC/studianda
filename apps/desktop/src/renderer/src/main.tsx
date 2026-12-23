import {
  BootstrapGate,
  CiteprocLaunchNotice,
  ShellTitleBar,
  StudiandaApp,
  WordPickerWindow,
  setAssetUrlResolver
} from '@studianda/app';
import type { RuntimeAdapter } from '@studianda/host';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '@studianda/ui/styles.css';
import { UpdateNotice } from './UpdateNotice.js';
// worker 是壳内静态资源：由 renderer 打包，再经 pdfWorkerUrl 传给 app（app 包不再依赖 Vite）。
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// 把渲染进程里漏掉的错误也打到控制台；主进程会把它写进 renderer.log，便于排查白屏。
window.addEventListener('error', (event) => {
  console.error('[renderer] window error:', event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  console.error('[renderer] unhandled rejection:', event.reason);
});

/** 兜底错误边界：单个视图出错时不要整窗白屏，至少给出错误信息和重新加载入口。 */
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[renderer] uncaught render error:', error?.stack, info.componentStack);
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;
    const message = this.state.error.stack || this.state.error.message;
    return (
      <div
        style={{
          display: 'grid',
          placeItems: 'center',
          height: '100vh',
          padding: 24,
          background: '#f4eedf',
          color: '#2c2a24',
          fontFamily: '"Studianda Sans", system-ui, sans-serif'
        }}
      >
        <div
          style={{
            maxWidth: 680,
            padding: 24,
            border: '1px solid #d8cbb2',
            borderRadius: 14,
            background: '#fbf7ec',
            boxShadow: '0 18px 50px rgb(70 55 30 / 12%)'
          }}
        >
          <h1 style={{ margin: '0 0 8px', fontSize: 18 }}>界面加载出错了</h1>
          <p style={{ margin: '0 0 12px', fontSize: 13, color: '#6f6759' }}>
            错误已写入日志。可以点「重新加载」；如果反复出现，请把下面的信息发给开发者。
          </p>
          <pre
            style={{
              maxHeight: 220,
              overflow: 'auto',
              margin: '0 0 16px',
              padding: 10,
              borderRadius: 8,
              background: '#f4eedf',
              fontSize: 11,
              lineHeight: 1.6,
              whiteSpace: 'pre-wrap'
            }}
          >
            {message}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: '7px 16px',
              border: '1px solid #4f6f5a',
              borderRadius: 7,
              background: '#4f6f5a',
              color: '#fbf7ec',
              font: 'inherit',
              fontSize: 13,
              cursor: 'pointer'
            }}
          >
            重新加载
          </button>
        </div>
      </div>
    );
  }
}

/**
 * 更新桥：preload 一定带 update（与渲染层同一份构建），这里仍然做存在性检查，
 * 这样万一宿主只提供了旧版 preload，界面会降级成"没有更新能力"而不是直接报错。
 */
const updateBridge = window.studianda.update;

/**
 * 桌面壳适配器：renderer 里唯一允许直接访问 `window.studianda` 的地方。
 * 界面层只通过这个对象拿壳能力；将来 DSH 插件实现自己的 adapter 即可复用同一套界面。
 */
const adapter: RuntimeAdapter = {
  capabilities: {
    kind: 'electron',
    filePicker: 'path',
    assetUrls: 'custom-protocol',
    windowControls: true,
    updates: Boolean(updateBridge),
    dataSetup: true,
    openNoteAsset: true,
    saveBlob: true,
    multiWindow: true,
    translationWindow: true
  },
  getRuntime: () => window.studianda.getRuntime(),
  setWordPickerAttention: async (active) => {
    await window.studianda.setWordPickerAttention(active);
  },
  openWordPicker: async () => {
    await window.studianda.openWordPicker();
  },
  closeWordPicker: async () => {
    await window.studianda.closeWordPicker();
  },
  getWordAddinStatus: () => window.studianda.getWordAddinStatus(),
  installWordAddin: () => window.studianda.installWordAddin(),
  uninstallWordAddin: () => window.studianda.uninstallWordAddin(),
  pickPdf: () => window.studianda.pickPdf(),
  pickDirectory: () => window.studianda.pickDirectory(),
  pickWordFile: () => window.studianda.pickWordFile(),
  pickWordSavePath: (defaultFileName) => window.studianda.pickWordSavePath(defaultFileName),
  openLocalFile: (filePath) => window.studianda.openLocalFile(filePath),
  openNoteAsset: (url) => window.studianda.openNoteAsset(url),
  revealFile: (filePath) => window.studianda.revealFile(filePath),
  getSecretStatus: () => window.studianda.getSecretStatus(),
  setSecret: (name, value) => window.studianda.setSecret(name, value),
  clearSecret: (name) => window.studianda.clearSecret(name),
  getDataLocation: () => window.studianda.getDataLocation(),
  getAgentIntegrationInfo: () => window.studianda.getAgentIntegrationInfo(),
  fetchProviderModels: (input) => window.studianda.fetchProviderModels(input) as never,
  getModelCatalog: () => window.studianda.getModelCatalog() as never,
  saveModelProviders: (providers) => window.studianda.saveModelProviders(providers) as never,
  setModelTask: (task, profileId) => window.studianda.setModelTask(task, profileId) as never,
  getPiStatus: () => window.studianda.getPiStatus() as never,
  checkPiUpdate: () => window.studianda.checkPiUpdate() as never,
  installPi: () => window.studianda.installPi() as never,
  uninstallPi: () => window.studianda.uninstallPi() as never,
  onPiInstallProgress: (listener) => window.studianda.onPiInstallProgress(listener),
  connectPi: (sessionId, modelProfileId, thinking, scope) => window.studianda.connectPi(sessionId, modelProfileId, thinking, scope) as never,
  probeModelThinkingLevels: (input) => window.studianda.probeModelThinkingLevels(input) as never,
  generateSessionTitle: (question, answer) => window.studianda.generateSessionTitle(question, answer) as never,
  classifyAnswerMode: (question, signals) => window.studianda.classifyAnswerMode(question, signals) as never,
  verifyClaimSupport: (items) => window.studianda.verifyClaimSupport(items) as never,
  onPiUpdate: (callback) => window.studianda.onPiUpdate(callback),
  respondPiUi: (id, response) => window.studianda.respondPiUi(id, response) as never,
  promptPi: (message, images) => window.studianda.promptPi(message, images) as never,
  getPiMessages: () => window.studianda.getPiMessages() as never,
  cancelPi: () => window.studianda.cancelPi() as never,
  disconnectPi: () => window.studianda.disconnectPi() as never,
  listWorkspaceFiles: (sessionId, scope) => window.studianda.listWorkspaceFiles(sessionId, scope) as never,
  deleteWorkspaceFile: (sessionId, filePath, scope) => window.studianda.deleteWorkspaceFile(sessionId, filePath, scope) as never,
  deletePiSession: (sessionId, scope) => window.studianda.deletePiSession(sessionId, scope) as never,
  cleanupLegacyAgentData: (dryRun) => window.studianda.cleanupLegacyAgentData(dryRun) as never,
  writeAgentConnectorBundle: (bundle) => window.studianda.writeAgentConnectorBundle(bundle),
  listAgentGrants: async () => (await window.studianda.listAgentGrants()) as never,
  approveAgentGrant: (id, caps) => window.studianda.approveAgentGrant(id, caps),
  revokeAgentGrant: (id) => window.studianda.revokeAgentGrant(id),
  listAgentOcrRequests: async () => (await window.studianda.listAgentOcrRequests()) as never,
  approveAgentOcrRequest: (id) => window.studianda.approveAgentOcrRequest(id),
  denyAgentOcrRequest: (id) => window.studianda.denyAgentOcrRequest(id),
  listAgentOperations: async () => (await window.studianda.listAgentOperations()) as never,
  undoAgentOperation: (id) => window.studianda.undoAgentOperation(id),
  applyAgentOperation: (id) => window.studianda.applyAgentOperation(id),
  deleteAgentOperation: (id) => window.studianda.deleteAgentOperation(id),
  clearAgentOperations: () => window.studianda.clearAgentOperations(),

  openDataLocation: () => window.studianda.openDataLocation(),
  openLegalNotice: () => window.studianda.openLegalNotice(),
  changeDataLocation: () => window.studianda.changeDataLocation(),
  windowControls: {
    minimize: () => window.studianda.windowControls.minimize(),
    toggleMaximize: () => window.studianda.windowControls.toggleMaximize(),
    close: () => window.studianda.windowControls.close(),
    isMaximized: () => window.studianda.windowControls.isMaximized(),
    onMaximized: (callback) => window.studianda.windowControls.onMaximized(callback)
  },
  getDataSetup: () => window.studianda.getDataSetup(),
  setupDataLocation: () => window.studianda.setupDataLocation(),
  openExternal: (url) => window.studianda.openExternal(url),
  openDocumentWindow: (documentId) => window.studianda.openDocumentWindow(documentId),
  openTranslationWindow: (documentId, page, options) =>
    window.studianda.openTranslationWindow(documentId, page, options),
  sendTranslationReveal: (payload) => window.studianda.sendTranslationReveal(payload),
  onTranslationReveal: (callback) => window.studianda.onTranslationReveal(callback),
  sendTranslationPage: (documentId, page) =>
    window.studianda.sendTranslationPage(documentId, page),
  onTranslationPage: (callback) => window.studianda.onTranslationPage(callback),
  startTranslationDrag: (documentId, kind) =>
    window.studianda.startTranslationDrag(documentId, kind),
  acceptTranslationDrop: (documentId) => window.studianda.acceptTranslationDrop(documentId),
  finishTranslationDrag: (documentId, point) =>
    window.studianda.finishTranslationDrag(documentId, point),
  beginTranslationWindowDrag: (documentId, state) =>
    window.studianda.beginTranslationWindowDrag(documentId, state),
  moveTranslationWindow: () => window.studianda.moveTranslationWindow(),
  endTranslationWindowDrag: (documentId) =>
    window.studianda.endTranslationWindowDrag(documentId),
  onTranslationMerge: (callback) => window.studianda.onTranslationMerge(callback),
  reportTranslationMergeZones: (zones) =>
    window.studianda.reportTranslationMergeZones(zones),
  onTranslationMergePreview: (callback) =>
    window.studianda.onTranslationMergePreview(callback),
  startDocumentTabDrag: (documentId) => window.studianda.startDocumentTabDrag(documentId),
  finishDocumentTabDrag: () => window.studianda.finishDocumentTabDrag(),
  acceptDroppedTab: () => window.studianda.acceptDroppedTab(),
  onDocumentTabDragActive: (callback) => window.studianda.onDocumentTabDragActive(callback),
  onDocumentTabRemoved: (callback) => window.studianda.onDocumentTabRemoved(callback),
  reportTabBarRect: (rect) => window.studianda.reportTabBarRect(rect),
  onWindowMergeHint: (callback) => window.studianda.onWindowMergeHint(callback),
  onWindowMergeRequest: (callback) => window.studianda.onWindowMergeRequest(callback),
  completeWindowMerge: (payload) => window.studianda.completeWindowMerge(payload),
  onWindowMergePayload: (callback) => window.studianda.onWindowMergePayload(callback),
  applyWindowMerge: () => window.studianda.applyWindowMerge(),
  // 跨窗口拖动页签：主进程按松手位置判断「合并到目标窗口」还是「新建独立窗口」。
  dropDocumentTab: (documentId, mode, point) =>
    window.studianda.dropDocumentTab(documentId, mode, point),
  onDocumentTabReceived: (callback) => window.studianda.onDocumentTabReceived(callback),
  resolveAssetUrl: (url) => url,
  saveBlob: (data, filename) => window.studianda.saveBlob(data, filename),
  clearUserDataLogs: () => window.studianda.clearUserDataLogs(),
  update: updateBridge
    ? {
        getState: () => updateBridge.getState(),
        getAutoCheck: () => updateBridge.getAutoCheck(),
        setAutoCheck: (enabled) => updateBridge.setAutoCheck(enabled),
        check: (manual) => updateBridge.check(manual),
        download: () => updateBridge.download(),
        install: () => updateBridge.install(),
        onStatus: (callback) => updateBridge.onStatus(callback)
      }
    : undefined
};

// E2E 假运行时只在 STUDIANDA_E2E=1 的构建中动态加载；正式构建由编译期常量整段消除。

const container = document.getElementById('root');
if (!container) throw new Error('root element missing');
const rootElement = container;

// 资产 URL 解析在首次渲染前装好：Electron 保持 studianda-asset://，
// 将来的 DSH/Web 宿主在挂载前注入自己的 HTTP 映射。
setAssetUrlResolver(adapter.resolveAssetUrl ?? null);

const windowMode = new URLSearchParams(window.location.search).get('window');
const isTranslationWindow = windowMode === 'translation';
const isWordPickerWindow = windowMode === 'word-picker';

/**
 * 桌面壳组合：标题栏与主界面是兄弟节点，所以「记录灵感」按钮的开关信号
 * 在这里提升成状态，再传给 StudiandaApp（无标题栏的宿主不传这个 prop）。
 */
function DesktopShell(): React.JSX.Element {
  const [captureIdeaSignal, setCaptureIdeaSignal] = React.useState(0);
  return (
    <div className="kr-root">
      <div className="kr-desktop">
        <div className="kr-desktop__body">
          <BootstrapGate adapter={adapter}>
            <StudiandaApp
              adapter={adapter}
              pdfWorkerUrl={pdfWorkerUrl}
              captureIdeaSignal={captureIdeaSignal}
            />
          </BootstrapGate>
        </div>
        <ShellTitleBar
          adapter={adapter}
          onCaptureIdea={
            isTranslationWindow
              ? undefined
              : () => setCaptureIdeaSignal((value) => value + 1)
          }
        />
        {isTranslationWindow ? null : <UpdateNotice adapter={adapter} />}
        {windowMode === null ? <CiteprocLaunchNotice /> : null}
      </div>
    </div>
  );
}

function WordPickerShell(): React.JSX.Element {
  return (
    <div className="kr-root">
      <WordPickerWindow adapter={adapter} />
    </div>
  );
}

async function mount(): Promise<void> {
  if (__STUDIANDA_E2E__) {
    try {
      if (window.localStorage.getItem('studianda.e2e.fakePi') === '1') {
        const { createE2EFakePiAdapter } = await import('../test/e2e/fake-pi.js');
        Object.assign(adapter, createE2EFakePiAdapter());
      }
    } catch {
      // localStorage 不可用或 E2E 模块加载失败时保持真实运行时
    }
  }

  createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        {isWordPickerWindow ? <WordPickerShell /> : <DesktopShell />}
      </ErrorBoundary>
    </React.StrictMode>
  );
}

void mount();
