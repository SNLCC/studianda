import { contextBridge, ipcRenderer } from 'electron';
import type { RuntimeInfo, UpdateState } from '@studianda/shared';

contextBridge.exposeInMainWorld('studianda', {
  getRuntime: (): Promise<RuntimeInfo | null> => ipcRenderer.invoke('studianda:get-runtime'),
  setWordPickerAttention: (active: boolean): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:word-picker-attention', active),
  openWordPicker: (): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:open-word-picker'),
  closeWordPicker: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('studianda:close-word-picker'),
  getWordAddinStatus: (): Promise<unknown> => ipcRenderer.invoke('studianda:word-addin-status'),
  installWordAddin: (): Promise<unknown> => ipcRenderer.invoke('studianda:word-addin-install'),
  uninstallWordAddin: (): Promise<unknown> => ipcRenderer.invoke('studianda:word-addin-uninstall'),
  pickPdf: (): Promise<string | null> => ipcRenderer.invoke('studianda:pick-pdf'),
  pickDirectory: (): Promise<string | null> => ipcRenderer.invoke('studianda:pick-directory'),
  pickWordFile: (): Promise<string | null> => ipcRenderer.invoke('studianda:pick-word-file'),
  pickWordSavePath: (defaultFileName: string): Promise<string | null> =>
    ipcRenderer.invoke('studianda:pick-word-save-path', defaultFileName),
  openLocalFile: (filePath: string): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:open-local-file', filePath),
  openNoteAsset: (url: string): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('studianda:open-note-asset', url),
  revealFile: (filePath: string): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:reveal-file', filePath),
  getSecretStatus: () => ipcRenderer.invoke('studianda:secret-status'),
  setSecret: (name: string, value: string) => ipcRenderer.invoke('studianda:secret-set', name, value),
  clearSecret: (name: string) => ipcRenderer.invoke('studianda:secret-clear', name),
  getDataLocation: (): Promise<string> => ipcRenderer.invoke('studianda:get-data-location'),
  getAgentIntegrationInfo: (): Promise<unknown> =>
    ipcRenderer.invoke('studianda:get-agent-integration-info'),
  fetchProviderModels: (input: unknown): Promise<unknown> => ipcRenderer.invoke('studianda:fetch-provider-models', input),
  getModelCatalog: (): Promise<unknown> => ipcRenderer.invoke('studianda:get-model-catalog'),
  saveModelProviders: (providers: unknown): Promise<unknown> => ipcRenderer.invoke('studianda:save-model-providers', providers),
  setModelTask: (task: string, profileId: string | null): Promise<unknown> => ipcRenderer.invoke('studianda:set-model-task', task, profileId),
  getPiStatus: (): Promise<unknown> => ipcRenderer.invoke('studianda:get-pi-status'),
  checkPiUpdate: (): Promise<unknown> => ipcRenderer.invoke('studianda:check-pi-update'),
  installPi: (): Promise<unknown> => ipcRenderer.invoke('studianda:install-pi'),
  uninstallPi: (): Promise<unknown> => ipcRenderer.invoke('studianda:uninstall-pi'),
  onPiInstallProgress: (callback: (progress: unknown) => void): (() => void) => {
    const listener = (_event: unknown, progress: unknown): void => callback(progress);
    ipcRenderer.on('studianda:pi-install-progress', listener);
    return () => ipcRenderer.removeListener('studianda:pi-install-progress', listener);
  },
  connectPi: (sessionId?: string, modelProfileId?: string, thinking?: string, scope?: 'reader' | 'workspace'): Promise<unknown> => ipcRenderer.invoke('studianda:connect-pi', sessionId, modelProfileId, thinking, scope),
  probeModelThinkingLevels: (input: unknown): Promise<unknown> => ipcRenderer.invoke('studianda:probe-model-thinking', input),
  generateSessionTitle: (question: string, answer?: string): Promise<unknown> => ipcRenderer.invoke('studianda:generate-session-title', question, answer),
  classifyAnswerMode: (question: string, signals: Record<string, boolean>): Promise<unknown> => ipcRenderer.invoke('studianda:classify-answer-mode', question, signals),
  verifyClaimSupport: (items: Array<{ claim: string; quote: string }>): Promise<unknown> => ipcRenderer.invoke('studianda:verify-claim-support', items),
  respondPiUi: (id: string, response: Record<string, unknown>): Promise<unknown> => ipcRenderer.invoke('studianda:respond-pi-ui', id, response),
  onPiUpdate: (callback: (update: unknown) => void): (() => void) => {
    const listener = (_event: unknown, update: unknown): void => callback(update);
    ipcRenderer.on('studianda:pi-update', listener);
    return () => ipcRenderer.removeListener('studianda:pi-update', listener);
  },
  promptPi: (message: string, images?: Array<{ data: string; mimeType: string }>, options?: { nativeWeb?: boolean }): Promise<unknown> => ipcRenderer.invoke('studianda:prompt-pi', message, images, options),
  getPiMessages: (): Promise<unknown> => ipcRenderer.invoke('studianda:get-pi-messages'),
  cancelPi: (): Promise<unknown> => ipcRenderer.invoke('studianda:cancel-pi'),
  disconnectPi: (): Promise<unknown> => ipcRenderer.invoke('studianda:disconnect-pi'),
  listWorkspaceFiles: (sessionId: string, scope?: 'reader' | 'workspace'): Promise<unknown> => ipcRenderer.invoke('studianda:list-workspace-files', sessionId, scope),
  deleteWorkspaceFile: (sessionId: string, filePath: string, scope?: 'reader' | 'workspace'): Promise<unknown> => ipcRenderer.invoke('studianda:delete-workspace-file', sessionId, filePath, scope),
  deletePiSession: (sessionId: string, scope?: 'reader' | 'workspace'): Promise<unknown> => ipcRenderer.invoke('studianda:delete-pi-session', sessionId, scope),
  cleanupLegacyAgentData: (dryRun: boolean): Promise<unknown> => ipcRenderer.invoke('studianda:cleanup-legacy-agent-data', dryRun),
  writeAgentConnectorBundle: (bundle: unknown): Promise<unknown> =>
    ipcRenderer.invoke('studianda:write-agent-connector', bundle),
  listAgentGrants: (): Promise<unknown[]> => ipcRenderer.invoke('studianda:list-agent-grants'),
  approveAgentGrant: (id: string, caps?: string[]): Promise<unknown> =>
    ipcRenderer.invoke('studianda:approve-agent-grant', id, caps),
  revokeAgentGrant: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('studianda:revoke-agent-grant', id),
  listAgentOcrRequests: (): Promise<unknown[]> => ipcRenderer.invoke('studianda:list-agent-ocr-requests'),
  approveAgentOcrRequest: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('studianda:approve-agent-ocr-request', id),
  denyAgentOcrRequest: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('studianda:deny-agent-ocr-request', id),
  listAgentOperations: (): Promise<unknown[]> => ipcRenderer.invoke('studianda:list-agent-operations'),
  undoAgentOperation: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('studianda:undo-agent-operation', id),
  applyAgentOperation: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('studianda:apply-agent-operation', id),
  deleteAgentOperation: (id: string): Promise<unknown> =>
    ipcRenderer.invoke('studianda:delete-agent-operation', id),
  clearAgentOperations: (): Promise<unknown> =>
    ipcRenderer.invoke('studianda:clear-agent-operations'),
  openDataLocation: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('studianda:open-data-dir'),
  getDataSetup: (): Promise<{ configured: boolean; current: string }> =>
    ipcRenderer.invoke('studianda:get-data-setup'),
  setupDataLocation: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('studianda:setup-data-location'),
  openLegalNotice: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('studianda:open-legal-notice'),
  /** 打开安装包内完整版使用须知（legal/USAGE-NOTICE.md）。 */
  openUsageNotice: (): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:open-usage-notice'),
  changeDataLocation: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('studianda:change-data-location'),
  /** 清空用户数据时顺带删除 userData 下的渲染/更新日志。 */
  clearUserDataLogs: (): Promise<{ ok: boolean; removed: string[] }> =>
    ipcRenderer.invoke('studianda:clear-user-logs'),
  /** 打开外部链接：主进程只放行 http/https/mailto，交给系统浏览器。 */
  openExternal: (url: string): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:open-external', url),
  /** 把文献页签弹出为独立窗口（对照阅读）；窗口位置由主进程按鼠标位置决定。 */
  openDocumentWindow: (documentId: string): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:open-document-window', documentId),
  /** 独立翻译窗口：不覆盖阅读页，在另一扇窗口里逐段/版式对照。 */
  openTranslationWindow: (
    documentId: string,
    page?: number,
    options?: { view?: 'paragraph' | 'layout'; targetLanguage?: string }
  ): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:open-translation-window', documentId, page, options),
  /** 翻译窗口 → 阅读窗口的原文定位（只传页码与归一化 bbox）。 */
  sendTranslationReveal: (payload: unknown): void =>
    ipcRenderer.send('studianda:translation-reveal', payload),
  onTranslationReveal: (callback: (payload: unknown) => void): (() => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on('studianda:translation-reveal', listener);
    return () => ipcRenderer.removeListener('studianda:translation-reveal', listener);
  },
  /** 阅读窗口翻页 → 独立译文窗口跟随。 */
  sendTranslationPage: (documentId: string, page: number): void =>
    ipcRenderer.send('studianda:translation-page', documentId, page),
  onTranslationPage: (callback: (documentId: string, page: number) => void): (() => void) => {
    const listener = (_event: unknown, documentId: unknown, page: unknown) => {
      if (typeof documentId === 'string' && typeof page === 'number') callback(documentId, page);
    };
    ipcRenderer.on('studianda:translation-page', listener);
    return () => ipcRenderer.removeListener('studianda:translation-page', listener);
  },
  startTranslationDrag: (documentId: string, kind: 'panel' | 'window'): void =>
    ipcRenderer.send('studianda:translation-drag-start', documentId, kind),
  acceptTranslationDrop: (documentId: string): Promise<boolean> =>
    ipcRenderer.invoke('studianda:translation-drop-accept', documentId),
  finishTranslationDrag: (
    documentId: string,
    point?: { x: number; y: number; insideSourcePanel?: boolean }
  ): Promise<{ action: 'merged' | 'popout' | 'none'; message?: string }> =>
    ipcRenderer.invoke('studianda:translation-drag-finish', documentId, point),
  beginTranslationWindowDrag: (
    documentId: string,
    state?: { view?: 'paragraph' | 'layout'; targetLanguage?: string }
  ): Promise<boolean> =>
    ipcRenderer.invoke('studianda:translation-window-drag-start', documentId, state),
  moveTranslationWindow: (): void =>
    ipcRenderer.send('studianda:translation-window-drag-move'),
  endTranslationWindowDrag: (
    documentId: string
  ): Promise<{ action: 'merged' | 'none' }> =>
    ipcRenderer.invoke('studianda:translation-window-drag-end', documentId),
  onTranslationMerge: (
    callback: (
      documentId: string,
      state?: {
        view?: 'paragraph' | 'layout';
        targetLanguage?: string;
        side?: 'left' | 'right';
      }
    ) => void
  ): (() => void) => {
    const listener = (
      _event: unknown,
      documentId: unknown,
      state: unknown
    ) => {
      if (typeof documentId === 'string') callback(documentId, state as never);
    };
    ipcRenderer.on('studianda:translation-merge', listener);
    return () => ipcRenderer.removeListener('studianda:translation-merge', listener);
  },
  reportTranslationMergeZones: (zones: unknown): void =>
    ipcRenderer.send('studianda:translation-merge-zones', zones),
  onTranslationMergePreview: (callback: (side: 'left' | 'right' | null) => void): (() => void) => {
    const listener = (_event: unknown, side: unknown) => {
      callback(side === 'left' || side === 'right' ? side : null);
    };
    ipcRenderer.on('studianda:translation-merge-preview', listener);
    return () => ipcRenderer.removeListener('studianda:translation-merge-preview', listener);
  },
  /**
   * 把文献页签拖放到别的窗口。
   * mode='content' 恒新建独立窗口；mode='outside' 落在其它应用窗口上时合并给它。
   * point（可选）是 DragEvent.screenX/screenY；不传时主进程用真实鼠标位置判断目标窗口。
   */
  dropDocumentTab: (
    documentId: string,
    mode: 'content' | 'outside',
    point?: { x: number; y: number }
  ): Promise<{ action: 'merged' | 'popout' | 'none'; message?: string }> =>
    ipcRenderer.invoke('studianda:drop-document-tab', documentId, mode, point),
  /** 收到别的窗口拖来的文献页签（主进程转发）；返回取消订阅函数。 */
  onDocumentTabReceived: (callback: (documentId: string) => void): (() => void) => {
    const listener = (_event: unknown, documentId: string) => callback(documentId);
    ipcRenderer.on('studianda:document-tab-received', listener);
    return () => ipcRenderer.removeListener('studianda:document-tab-received', listener);
  },
  /** 页签拖动会话：让多窗口壳通知其它窗口（目标窗口显示可放置提示）。 */
  startDocumentTabDrag: (documentId: string): void =>
    ipcRenderer.send('studianda:tab-drag-start', documentId),
  finishDocumentTabDrag: (): void => ipcRenderer.send('studianda:tab-drag-end'),
  /** 目标窗口 drop：把当前拖动中的文献并入本窗口。 */
  acceptDroppedTab: (): Promise<{ action: 'merged' | 'none'; message?: string }> =>
    ipcRenderer.invoke('studianda:accept-dropped-tab'),
  onDocumentTabDragActive: (callback: (active: boolean) => void): (() => void) => {
    const listener = (_event: unknown, active: boolean) => callback(active === true);
    ipcRenderer.on('studianda:document-tab-drag-active', listener);
    return () => ipcRenderer.removeListener('studianda:document-tab-drag-active', listener);
  },
  /** 本人窗口的页签已被别的窗口接管（合并成功）：来源窗口移除页签。 */
  onDocumentTabRemoved: (callback: (documentId: string) => void): (() => void) => {
    const listener = (_event: unknown, documentId: string) => callback(documentId);
    ipcRenderer.on('studianda:document-tab-removed', listener);
    return () => ipcRenderer.removeListener('studianda:document-tab-removed', listener);
  },
  /* ---- 整扇窗口合并 ---- */
  reportTabBarRect: (rect: unknown): void => ipcRenderer.send('studianda:set-tabbar-rect', rect),
  onWindowMergeHint: (callback: (role: 'source' | 'target' | null) => void): (() => void) => {
    const listener = (_event: unknown, role: 'source' | 'target' | null) => callback(role ?? null);
    ipcRenderer.on('studianda:window-merge-hint', listener);
    return () => ipcRenderer.removeListener('studianda:window-merge-hint', listener);
  },
  onWindowMergeRequest: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on('studianda:window-merge-request', listener);
    return () => ipcRenderer.removeListener('studianda:window-merge-request', listener);
  },
  completeWindowMerge: (payload: unknown): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('studianda:complete-window-merge', payload),
  onWindowMergePayload: (
    callback: (payload: unknown, sourceWasPrimary: boolean) => void
  ): (() => void) => {
    const listener = (_event: unknown, payload: unknown, sourceWasPrimary: boolean) =>
      callback(payload, sourceWasPrimary === true);
    ipcRenderer.on('studianda:window-merge-payload', listener);
    return () => ipcRenderer.removeListener('studianda:window-merge-payload', listener);
  },
  applyWindowMerge: (): void => ipcRenderer.send('studianda:window-merge-applied'),
  /** 保存导出文件：主进程弹保存对话框并写盘；不把任意路径写权限暴露给 renderer。 */
  saveBlob: (data: Uint8Array, filename: string): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('studianda:save-blob', data, filename),
  /**
   * 应用内更新：只暴露"查状态 / 检查 / 下载 / 安装"四个动作。
   * 安装要重启应用，所以由主进程负责备份资料与停止 Core，渲染层不碰这些。
   */
  update: {
    getState: (): Promise<UpdateState | null> => ipcRenderer.invoke('studianda:update-state'),
    getAutoCheck: (): Promise<boolean | null> =>
      ipcRenderer.invoke('studianda:update-auto-check-get'),
    setAutoCheck: (enabled: boolean): Promise<boolean | null> =>
      ipcRenderer.invoke('studianda:update-auto-check-set', enabled),
    check: (manual: boolean): Promise<UpdateState | null> =>
      ipcRenderer.invoke('studianda:update-check', manual),
    download: (): Promise<UpdateState | null> => ipcRenderer.invoke('studianda:update-download'),
    install: (): Promise<{ ok: boolean; message?: string }> =>
      ipcRenderer.invoke('studianda:update-install'),
    onStatus: (callback: (state: UpdateState) => void): (() => void) => {
      const listener = (_event: unknown, state: UpdateState) => callback(state);
      ipcRenderer.on('studianda:update-status', listener);
      return () => ipcRenderer.removeListener('studianda:update-status', listener);
    }
  },
  windowControls: {
    minimize: () => ipcRenderer.send('studianda:window-minimize'),
    toggleMaximize: () => ipcRenderer.send('studianda:window-toggle-maximize'),
    close: () => ipcRenderer.send('studianda:window-close'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('studianda:window-is-maximized'),
    onMaximized: (callback: (maximized: boolean) => void): (() => void) => {
      const listener = (_event: unknown, maximized: boolean) => callback(maximized);
      ipcRenderer.on('studianda:window-maximized', listener);
      return () => ipcRenderer.removeListener('studianda:window-maximized', listener);
    }
  }
});
