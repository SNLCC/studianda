import type { PiInstallProgress, TranslationRevealPayload, WindowMergePayload, WordAddinActionResult, WordAddinIntegrationStatus } from '@studianda/host';
import type {
  ModelCapability,
  ModelCatalogRecord,
  ModelProviderRecord,
  ModelTaskId,
  RuntimeInfo,
  UpdateState
} from '@studianda/shared';

declare module '*?url' {
  const src: string;
  export default src;
}

declare global {
  /** 由 electron.vite.config.ts 注入：仅 STUDIANDA_E2E=1 的构建为 true。 */
  const __STUDIANDA_E2E__: boolean;

  interface Window {
    studianda: {
      getRuntime(): Promise<RuntimeInfo | null>;
      setWordPickerAttention(active: boolean): Promise<{ ok: boolean; message?: string }>;
      openWordPicker(): Promise<{ ok: boolean; message?: string }>;
      closeWordPicker(): Promise<{ ok: boolean }>;
      getWordAddinStatus(): Promise<WordAddinIntegrationStatus & { ok?: boolean; message?: string }>;
      installWordAddin(): Promise<WordAddinActionResult>;
      uninstallWordAddin(): Promise<WordAddinActionResult>;
      pickPdf(): Promise<string | null>;
      pickDirectory(): Promise<string | null>;
      pickWordFile(): Promise<string | null>;
      pickWordSavePath(defaultFileName: string): Promise<string | null>;
      openLocalFile(filePath: string): Promise<{ ok: boolean; message?: string }>;
      openNoteAsset(url: string): Promise<{ ok: boolean; message: string }>;
      revealFile(path: string): Promise<{ ok: boolean; message?: string }>;
      getSecretStatus(): Promise<{ encryptionAvailable: boolean; configured: string[] }>;
      setSecret(name: string, value: string): Promise<{ encryptionAvailable: boolean; configured: string[] }>;
      clearSecret(name: string): Promise<{ encryptionAvailable: boolean; configured: string[] }>;
      getDataLocation(): Promise<string>;
      getAgentIntegrationInfo(): Promise<{
        executablePath: string;
        bridgePath: string;
        bridgeAvailable: boolean;
        bridgeHashVerified: boolean;
        dataDir: string;
      }>;
      fetchProviderModels(input: { base_url: string; api_key?: string; api_type?: 'openai' | 'anthropic' | 'openai-responses'; auth_type?: 'api_key' | 'plan'; provider_id?: string; headers?: Record<string, string> }): Promise<{ ok: boolean; models?: Array<{ id: string; name: string; capabilities?: ModelCapability[]; thinking_levels?: string[] }>; message?: string }>;
      getModelCatalog(): Promise<{ ok: boolean; catalog?: ModelCatalogRecord; message?: string }>;
      saveModelProviders(providers: ModelProviderRecord[]): Promise<{ ok: boolean; catalog?: ModelCatalogRecord; message?: string }>;
      setModelTask(task: ModelTaskId, profileId: string | null): Promise<{ ok: boolean; catalog?: ModelCatalogRecord; message?: string }>;
      getPiStatus(): Promise<{ ok: boolean; info?: { version: string; integrity: string; executablePath: string }; message?: string }>;
      /** 只查官方 npm 上的最新稳定版版本号（不下载、不安装）。 */
      checkPiUpdate(): Promise<{ ok: boolean; currentVersion?: string; latestVersion?: string; updateAvailable: boolean; message?: string }>;
      installPi(): Promise<{ ok: boolean; info?: { version: string; integrity: string; executablePath: string; source?: 'official' | 'mirror'; pinned?: boolean }; message?: string }>;
      uninstallPi(): Promise<{ ok: boolean; message?: string }>;
      onPiInstallProgress(callback: (progress: PiInstallProgress) => void): () => void;
      connectPi(sessionId?: string, modelProfileId?: string, thinking?: string, scope?: 'reader' | 'workspace'): Promise<{ ok: boolean; message: string; version?: string; model?: string; sessionId?: string }>;
      probeModelThinkingLevels(input: { provider_id: string; base_url: string; api_type: 'openai' | 'anthropic' | 'openai-responses'; auth_type: 'api_key' | 'plan'; headers?: Record<string, string>; model_id: string; api_key?: string; supports_reasoning?: boolean; thinking_levels?: string[] }): Promise<{ ok: boolean; levels?: string[]; message?: string }>;
      generateSessionTitle(question: string, answer?: string): Promise<{ ok: boolean; title?: string; message?: string }>;
      classifyAnswerMode(question: string, signals: Record<string, boolean>): Promise<{ ok: boolean; mode?: 'only-source' | 'source-first' | 'open'; reason?: string; contextScope?: 'page' | 'document' | 'cross'; message?: string; search?: { need: 'yes' | 'no' | 'optional'; reason: string; queries: string[]; freshness: 'any' | 'week' | 'month' | 'year' } }>;
      verifyClaimSupport(items: Array<{ claim: string; quote: string }>): Promise<{ ok: boolean; results?: Array<{ status: 'supported' | 'unsupported' | 'unknown'; reason: string }>; message?: string }>;
      onPiUpdate(callback: (update: unknown) => void): () => void;
      respondPiUi(id: string, response: Record<string, unknown>): Promise<{ ok: boolean; message?: string }>;
      promptPi(message: string, images?: Array<{ data: string; mimeType: string }>, options?: { nativeWeb?: boolean }): Promise<{ ok: boolean; text?: string; message?: string }>;
      getPiMessages(): Promise<{ ok: boolean; messages?: unknown[]; message?: string }>;
      cancelPi(): Promise<{ ok: boolean; message?: string }>;
      disconnectPi(): Promise<{ ok: boolean; message?: string }>;
      listWorkspaceFiles(sessionId: string, scope?: 'reader' | 'workspace'): Promise<{ ok: boolean; message?: string; files: Array<{ path: string; size: number; mtime: number }> }>;
      deleteWorkspaceFile(sessionId: string, filePath: string, scope?: 'reader' | 'workspace'): Promise<{ ok: boolean; message?: string }>;
      deletePiSession(sessionId: string, scope?: 'reader' | 'workspace'): Promise<{
        ok: boolean;
        message?: string;
        leftovers?: { templates: number; styles: number };
      }>;
      cleanupLegacyAgentData(dryRun: boolean): Promise<{
        ok: boolean;
        message?: string;
        dryRun?: boolean;
        workspace?: { files: number; bytes: number; samples: string[] };
        attachments?: { dryRun: boolean; unbound: number; orphans: number; bytes: number; samples: string[] } | null;
      }>;
      writeAgentConnectorBundle(bundle: { kind: 'dsh'; directoryName: string; files: Record<string, string> }): Promise<{ ok: boolean; path?: string; message: string }>;
      listAgentGrants(): Promise<unknown[]>;
      approveAgentGrant(id: string, caps?: string[]): Promise<{ ok: boolean; message: string }>;
      revokeAgentGrant(id: string): Promise<{ ok: boolean; message: string }>;
      listAgentOcrRequests(): Promise<unknown[]>;
      approveAgentOcrRequest(id: string): Promise<{ ok: boolean; message: string }>;
      denyAgentOcrRequest(id: string): Promise<{ ok: boolean; message: string }>;
      listAgentOperations(): Promise<unknown[]>;
      undoAgentOperation(id: string): Promise<{ ok: boolean; message: string }>;
      applyAgentOperation(id: string): Promise<{ ok: boolean; message: string }>;
  deleteAgentOperation(id: string): Promise<{ ok: boolean; message: string }>;
  clearAgentOperations(): Promise<{ ok: boolean; message: string }>;
      openDataLocation(): Promise<{ ok: boolean; message: string }>;
      getDataSetup(): Promise<{ configured: boolean; current: string }>;
      setupDataLocation(): Promise<{ ok: boolean; message: string }>;
      openLegalNotice(): Promise<{ ok: boolean }>;
      changeDataLocation(): Promise<{ ok: boolean; message: string }>;
      openExternal(url: string): Promise<{ ok: boolean; message?: string }>;
      openDocumentWindow(documentId: string): Promise<{ ok: boolean; message?: string }>;
      openTranslationWindow(
        documentId: string,
        page?: number,
        options?: { view?: 'paragraph' | 'layout'; targetLanguage?: string }
      ): Promise<{ ok: boolean; message?: string }>;
      sendTranslationReveal(payload: TranslationRevealPayload): void;
      onTranslationReveal(callback: (payload: TranslationRevealPayload) => void): () => void;
      sendTranslationPage(documentId: string, page: number): void;
      onTranslationPage(callback: (documentId: string, page: number) => void): () => void;
      startTranslationDrag(documentId: string, kind: 'panel' | 'window'): void;
      acceptTranslationDrop(documentId: string): Promise<boolean>;
      finishTranslationDrag(
        documentId: string,
        point?: { x: number; y: number; insideSourcePanel?: boolean }
      ): Promise<{ action: 'merged' | 'popout' | 'none'; message?: string }>;
      beginTranslationWindowDrag(
        documentId: string,
        state?: { view?: 'paragraph' | 'layout'; targetLanguage?: string }
      ): Promise<boolean>;
      moveTranslationWindow(): void;
      endTranslationWindowDrag(documentId: string): Promise<{ action: 'merged' | 'none' }>;
      onTranslationMerge(
        callback: (
          documentId: string,
          state?: {
            view?: 'paragraph' | 'layout';
            targetLanguage?: string;
            side?: 'left' | 'right';
          }
        ) => void
      ): () => void;
      reportTranslationMergeZones(
        zones: {
          left: { x: number; y: number; width: number; height: number };
          right: { x: number; y: number; width: number; height: number };
        } | null
      ): void;
      onTranslationMergePreview(callback: (side: 'left' | 'right' | null) => void): () => void;
      startDocumentTabDrag(documentId: string): void;
      finishDocumentTabDrag(): void;
      acceptDroppedTab(): Promise<{ action: 'merged' | 'none'; message?: string }>;
      onDocumentTabDragActive(callback: (active: boolean) => void): () => void;
      onDocumentTabRemoved(callback: (documentId: string) => void): () => void;
      reportTabBarRect(rect: { x: number; y: number; width: number; height: number } | null): void;
      onWindowMergeHint(callback: (role: 'source' | 'target' | null) => void): () => void;
      onWindowMergeRequest(callback: () => void): () => void;
      completeWindowMerge(payload: WindowMergePayload): Promise<{ ok: boolean }>;
      onWindowMergePayload(
        callback: (payload: WindowMergePayload, sourceWasPrimary: boolean) => void
      ): () => void;
      applyWindowMerge(): void;
      /** 把文献页签拖放到别的窗口：content=总是新建独立窗口，outside=落在其它窗口则合并。 */
      dropDocumentTab(
        documentId: string,
        mode: 'content' | 'outside',
        /** 松手时的屏幕坐标（DIP，DragEvent.screenX/screenY）；省略时用真实鼠标位置。 */
        point?: { x: number; y: number }
      ): Promise<{ action: 'merged' | 'popout' | 'none'; message?: string }>;
      /** 收到别的窗口拖来的文献页签；返回取消订阅函数。 */
      onDocumentTabReceived(callback: (documentId: string) => void): () => void;
      saveBlob(data: Uint8Array, filename: string): Promise<{ ok: boolean; message?: string }>;
      clearUserDataLogs(): Promise<{ ok: boolean; removed: string[] }>;
      update: {
        getState(): Promise<UpdateState | null>;
        getAutoCheck(): Promise<boolean | null>;
        setAutoCheck(enabled: boolean): Promise<boolean | null>;
        check(manual: boolean): Promise<UpdateState | null>;
        download(): Promise<UpdateState | null>;
        install(): Promise<{ ok: boolean; message?: string }>;
        onStatus(callback: (state: UpdateState) => void): () => void;
      };
      windowControls: {
        minimize(): void;
        toggleMaximize(): void;
        close(): void;
        isMaximized(): Promise<boolean>;
        onMaximized(callback: (maximized: boolean) => void): () => void;
      };
    };
  }
}

export {};
