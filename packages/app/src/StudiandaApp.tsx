import { appDialogs, setAppDialogs, type AppDialogs } from './dialogs.js';
import { useElapsedSeconds } from './use-elapsed-seconds.js';
import { useDialogFocusTrap } from './use-dialog-focus-trap.js';
import { copyPlainText } from './clipboard.js';
import { installAiCopyGuard } from './ai-copy-guard.js';
import {
  clampFixedBox,
  useAnchoredViewportPoint,
  useClampedFixedPoint
} from './reader-overlay.js';
import type { WindowMergePayload } from '@studianda/host';
import { ApiRequestError, createApiClient, type ApiClient } from '@studianda/api-client';
import {
  API_ERROR_CODES,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_TYPE_OPTIONS,
  REFERENCE_GRAPH_ALL_NODE_LIMIT,
  annotationPages,
  annotationQuoteText,
  annotationRectsOnPage,
  annotationSegmentsOf,
  annotationTouchesPage,
  documentCategoryOf,
  documentTypeLabel,
  mergeAnnotationSegments,
  writeAnnotationSegments,
  type DocumentCategory,
  type DocumentCategoryCounts,
  type FolderSummary
} from '@studianda/shared';
import type {
  AnnotationRecord,
  AnnotationSegment,
  BacklinkRecord,
  BookmarkRecord,
  CreateAnnotationLinkInput,
  CreateBookmarkInput,
  DocumentExclusionZone,
  DocumentOcrStatus,
  DocumentReferences,
  DocumentSummary,
  IdeaStatus,
  LibrarySearchKind,
  MarkdownInternalTarget,
  NoteRecord,
  NoteFolderRecord,
  ImportJobRecord,
  OcrJobRecord,
  BookOcrJobRecord,
  UpdateBookmarkInput,
  ProjectSummary,
  ReferenceEntry,
  ReferenceEntryInput,
  ReferenceGraphNode,
  ReferenceNodeKind,
  RuntimeInfo,
  SearchHit,
  WorkSuggestion
} from '@studianda/shared';
import {
  ASSET_INDEX_ACK_STORAGE_KEY,
  shouldShowAssetIndexNotice
} from './asset-index-notice.js';
import { ProjectsView } from './ProjectsView.js';
import { SubmissionDeskView } from './SubmissionDeskView.js';
import { WritingView } from './WritingView.js';
import { StructureView } from './StructureView.js';
import { AgentWorkspace } from './AgentWorkspace.js';
import { DashboardView } from './DashboardView.js';
import { IdeaCaptureOverlay, type IdeaCaptureContext } from './IdeaCaptureOverlay.js';
import { IdeaInboxView } from './IdeaInboxView.js';
import { OPEN_AGENT_MCP_EVENT } from './agent-access/events.js';
import { QaChatPanel } from './QaChatPanel.js';
import { ZoteroBrowser } from './ZoteroBrowser.js';
import {
  chooseSearchProject,
  resolveSearchProject,
  searchScopeReady as resolveSearchScopeReady,
  switchSearchScopeMode,
  type LibraryScopeMode
} from './search-scope.js';
import {
  IconBlocks,
  IconBookmark,
  IconCompanion,
  IconExport,
  IconNav,
  IconSearch,
  IconOcr,
  IconRegion,
  IconTag,
  IconTranslate
} from './reader-icons.js';
import { DocumentInfoDialog, type DocumentInfoDraft } from './DocumentInfoDialog.js';
import { WritingStudioTabs, type WritingStudioTab } from './WritingStudioTabs.js';
import { isPageDomClick } from './page-click.js';
import { WorkSuggestionsDialog } from './WorkSuggestionsDialog.js';
import {
  ImportDuplicateDialog,
  type ImportDuplicateCandidate,
  type ImportDuplicateChoice
} from './ImportDuplicateDialog.js';
import { ReaderTabs } from './ReaderTabs.js';
import {
  hasStoredReaderTabs,
  parseReaderTabGroups,
  readStoredReaderTabs,
  writeStoredReaderTabs,
  type ReaderTabGroup,
  type ReaderTabRecord,
  type StoredReaderTabs
} from './reader-tabs-storage.js';
import {
  createManualTabGroupId,
  pickAutoTabGroupColor,
  projectTabGroupId
} from './reader-tab-groups.js';
import { readReaderWindowMode } from './reader-window.js';
import { TranslationWindow } from './TranslationWindow.js';
import { canOpenTranslationWindow, TRANSLATION_DRAG_MIME } from './translation-host.js';
import { normalizeQuoteText } from './quote-text.js';
import {
  referenceFromAnnotation,
  referenceFromNote,
  type AgentReference
} from './agent-references.js';
import {
  regionAskTextFromOcr,
  regionsFromSelectionDraft,
  selectionQuestionRequest,
  type RegionOcrRequest
} from './region-selection.js';
import { lineSpanPaddingRights } from './text-layer-tiling.js';
import {
  buildSelection,
  mergeSelectionRects,
  type SelectionSegment,
  type SelectionZone
} from './selection-filter.js';
import {
  collectBoxSelectionPages,
  collectSelectionPages,
  collectTextLayers,
  isReaderFloatingLayerTarget,
  type TextLayerHandle
} from './selection-dom.js';
import {
  AnnotationCompareDialog,
  AnnotationPanel,
  Backlinks,
  BookmarkRibbon,
  BookmarksPanel,
  BrandMark,
  DocumentList,
  ExperimentalMark,
  HealthCard,
  LibraryFilters,
  NotesPanel,
  OutlinePanel,
  ReferenceGraphView,
  ReferencePanel,
  StandaloneNotesView,
  StructurePanel,
  bookOcrProcessed,
  getAppPortalRoot,
  ocrBadge,
  onHostKeyDown,
  type DocumentReorderTarget,
  type HealthState,
  type LibraryCategoryFilter,
  type LibrarySort,
  type LibraryTypeFilterOption,
  type LibraryView
} from '@studianda/ui';
import {
  QueryClient,
  QueryClientProvider,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
import { getDocument, GlobalWorkerOptions, Util, type PDFDocumentProxy } from 'pdfjs-dist';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { createPortal } from 'react-dom';
import type { RuntimeAdapter } from './runtime.js';

type AppRuntimeAdapter = RuntimeAdapter;
import { paragraphAt, type ParagraphLine } from '@studianda/shared';
import { SettingsView } from './SettingsView.js';
import { useMediaQuery } from './use-media-query.js';
import { useReadingHeartbeat } from './reading-heartbeat.js';
import { useLearningHeartbeat } from './learning-heartbeat.js';
import type { LearningActivityKind } from '@studianda/shared';
import { normalizeForCitationMatch, planCitationNeedles } from './citation-page-locate.js';
import {
  deriveWorkspaceFlags,
  isWritingStudioDocked,
  resolveReaderHomeView,
  type WorkspaceView
} from './workspace-view.js';
import {
  READER_DEFAULT_ZOOM,
  READER_PAGE_TOP_OFFSET,
  clampReaderPage,
  clampReaderZoom,
  createReaderTabPosition,
  readerScrollDelta,
  sameReaderTabPosition,
  type ReaderTabPosition
} from './reader-tab-position.js';
import {
  USAGE_NOTICE_FIRST_RUN_POINTS,
  USAGE_NOTICE_VERSION,
  UsageNoticeDialog,
  hasAcknowledgedCurrentUsageNotice,
  hasReadCurrentUsageNotice,
  markAgeConfirmed,
  markUsageNoticeRead,
  readAgeConfirmed,
  setUsageNoticeAcknowledged
} from './usage-notice.js';
import { OnboardingTour } from './onboarding-tour.js';
import {
  createOnboardingTourState,
  readStoredOnboardingTourState,
  restartOnboardingTour,
  shouldAutoOpenOnboardingTour,
  writeStoredOnboardingTourState,
  type OnboardingSettingsTarget,
  type OnboardingTourState
} from './onboarding-tour-state.js';

function BooksIcon({ collapsed }: { collapsed: boolean }): JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
      {collapsed
        ? [3, 8, 13].map((y) => (
            <rect key={y} x="2" y={y} width="16" height="3.4" rx="0.8" fill="currentColor" />
          ))
        : [2, 8, 14].map((x) => (
            <rect key={x} x={x} y="2" width="3.4" height="16" rx="0.8" fill="currentColor" />
          ))}
    </svg>
  );
}

function SidebarNavIcon({
  name
}: {
  name:
    | 'dashboard'
    | 'library'
    | 'trash'
    | 'zotero'
    | 'notes'
    | 'idea'
    | 'graph'
    | 'project'
    | 'submissions'
    | 'agent'
    | 'writing'
    | 'structure';
}): JSX.Element {
  // 侧栏导航图标：16×16、1.3 描边、currentColor，与 reader-icons 同一画法。
  // 全部为手绘基础图元（矩形/圆/直线），未复制任何第三方图标库 path 数据。
  if (name === 'dashboard') {
    // 工作台：2×2 色块，对应每日热力图/数据卡/待办概览。
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.6" y="2.6" width="4.5" height="4.5" rx="0.9" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <rect x="8.9" y="2.6" width="4.5" height="4.5" rx="0.9" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <rect x="2.6" y="8.9" width="4.5" height="4.5" rx="0.9" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <rect x="8.9" y="8.9" width="4.5" height="4.5" rx="0.9" fill="none" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (name === 'agent') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M8 2.2v1.4M8 12.4v1.4M2.2 8h1.4M12.4 8h1.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M4.4 4.4 5.4 5.4M10.6 10.6l1 1M11.6 4.4l-1 1M5.4 10.6l-1 1" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
      </svg>
    );
  }
  if (name === 'submissions') {
    // 投稿台：纸飞机 + 一条轨迹，表示"投出去、等回音"。
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2.4 7.1 13.2 3 9.5 13l-2-3.6-3.1-1.4z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M7.5 9.4 13.2 3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }
  if (name === 'library') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.2 2.6h2.2v10.8H3.2zM6.6 2.6h2.2v10.8H6.6z" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M10.6 4.4l2.1-.5 1.6 9-2.1.5z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    );
  }
  if (name === 'trash') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.4 4.4h9.2M6.2 4.4V3h3.6v1.4M4.5 4.4l.6 8.4h5.8l.6-8.4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M6.7 6.8v3.2M9.3 6.8v3.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (name === 'zotero') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.8" y="4.2" width="9" height="8.4" rx="1.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M5.2 2.6h7.9v7.9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M5.4 6.6h4.8M5.4 8.8h3.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }
  if (name === 'notes') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 2.8h6.3l2 2v8.4H4z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M10.1 2.9v2.1H12M5.9 8h3.9M5.9 10.2h3.9" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }
  if (name === 'idea') {
    // 灵感：灯泡 + 灯丝 + 星火；手绘基础图元（弧线/折线/菱形），未复制第三方图标库 path。
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M8 2.4a3.5 3.5 0 0 1 2.1 6.3c-.4.3-.7.8-.8 1.3H6.7c-.1-.5-.4-1-.8-1.3A3.5 3.5 0 0 1 8 2.4Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path
          d="M6.9 9.7 8 8.2l1.1 1.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M6.9 12.4h2.2M7.3 14.1h1.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
        <path
          d="M12.9 2.6l.45 1.05 1.05.45-1.05.45-.45 1.05-.45-1.05-1.05-.45 1.05-.45.45-1.05Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  if (name === 'project') {
    // 项目：文件夹 + 两条文献线 + 右下角项目标记点。
    // 全部由本项目手绘的基础图元（折线/圆点）拼成，坐标自拟，未复制任何第三方图标库 path。
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M2.6 3.2h4.1l1.1 1.4h5.6v8.2H2.6z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M5.4 7.2h4.6M5.4 9.4h3.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        <circle cx="11.5" cy="11.4" r="1.05" fill="currentColor" />
      </svg>
    );
  }
  if (name === 'writing') {
    // 写作：斜置的一支笔（笔杆 + 笔尖折角 + 笔箍线），尖端朝左下；坐标自拟，未复制任何图标库 path。
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M3.2 12.8 3.8 10l6-6a1.2 1.2 0 0 1 1.7 0l.5.5a1.2 1.2 0 0 1 0 1.7l-6 6-2.8.6Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path d="m9.4 4.4 2.2 2.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (name === 'structure') {
    // 结构库：父节点 + 三枝 + 三个子节点（手绘折线与圆点，未复制任何图标库 path）。
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="3.4" cy="8" r="1.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M4.9 8h2.3M7.2 3.6v8.8M7.2 3.6h2.6M7.2 8h2.6M7.2 12.4h2.6" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        <circle cx="12.1" cy="3.6" r="1.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="12.1" cy="8" r="1.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="12.1" cy="12.4" r="1.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="4" cy="11.3" r="1.7" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="12.1" cy="4.2" r="1.7" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="11.6" cy="11.6" r="1.4" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5.5 10.2 10.6 5.5M5.3 11.8h4.9" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

function FolderRenameIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M3.4 12.3 4 9.9l6.4-6.4a1.1 1.1 0 0 1 1.5 0l.9.9a1.1 1.1 0 0 1 0 1.5l-6.4 6.4-3 .4Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path d="m9.6 4.3 2 2" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

function FolderDeleteIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4.6 5.4h6.8l-.6 7.2H5.2l-.6-7.2Zm1.8 0V4h2.8v1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path d="M2.9 4h10.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

function LibrarySidebar({
  documents,
  selectedId,
  showDashboard,
  showTrash,
  showZotero,
  showIdeas,
  showProjects,
  showReferenceGraph,
  showSubmissions,
  showAgent,
  showWritingStudio,
  submissionDueCount,
  importing,
  folders,
  unfiledTotal,
  foldersLoading,
  foldersError,
  selectedFolderId,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onHome,
  onDashboard,
  onOpen,
  onToggleTrash,
  onZotero,
  onIdeas,
  onProjects,
  onReferenceGraph,
  onSubmissions,
  onAgent,
  onWritingStudio,
  onImport,
  onSettings
}: {
  documents: DocumentSummary[];
  selectedId?: string;
  showDashboard: boolean;
  showTrash: boolean;
  showZotero: boolean;
  showIdeas: boolean;
  showProjects: boolean;
  showReferenceGraph: boolean;
  showSubmissions: boolean;
  showAgent: boolean;
  /** 写作台（写作 / 结构库 / 独立笔记）是否处于激活状态。 */
  showWritingStudio: boolean;
  submissionDueCount: number;
  importing: boolean;
  folders: FolderSummary[];
  unfiledTotal: number | null;
  foldersLoading: boolean;
  foldersError: string;
  selectedFolderId: string | null;
  onSelectFolder(folderId: string): void;
  onCreateFolder(): void;
  onRenameFolder(folder: FolderSummary): void;
  onDeleteFolder(folder: FolderSummary): void;
  onHome(): void;
  onDashboard(): void;
  onOpen(document: DocumentSummary): void;
  onToggleTrash(): void;
  onZotero(): void;
  onIdeas(): void;
  onProjects(): void;
  onReferenceGraph(): void;
  onSubmissions(): void;
  onAgent(): void;
  onWritingStudio(): void;
  onImport(): void;
  onSettings(): void;
}): JSX.Element {
  return (
    <aside className="kr-app-sidebar" aria-label="文献库导航">
      <div className="kr-app-sidebar__brand">
        <span className="kr-app-sidebar__mark">
          <BrandMark size={56} />
        </span>
        <span className="kr-app-sidebar__wordmark">
          <span className="kr-app-sidebar__title">勘读·Studianda</span>
          <small>本地 · 学术空间</small>
        </span>
      </div>
      <div className="kr-app-sidebar__label">我的空间</div>
      <button
        type="button"
        className={`kr-app-sidebar__nav${showDashboard ? ' is-active' : ''}`}
        onClick={onDashboard}
        title="工作台：每日学习热力图、数据卡与待办"
      >
        <span className="kr-app-sidebar__nav-main">
          <span className="kr-app-sidebar__nav-icon">
            <SidebarNavIcon name="dashboard" />
          </span>
          <span className="kr-app-sidebar__nav-label">工作台</span>
        </span>
      </button>
      <button
        type="button"
        className={`kr-app-sidebar__nav${
          !showDashboard &&
          !showTrash &&
          !showZotero &&
          !showWritingStudio &&
          !showIdeas &&
          !showProjects &&
          !showReferenceGraph &&
          !showSubmissions &&
          !showAgent &&
          selectedFolderId === null
            ? ' is-active'
            : ''
        }`}
        onClick={onHome}
        title="文献库"
      >
        <span className="kr-app-sidebar__nav-main">
          <span className="kr-app-sidebar__nav-icon">
            <SidebarNavIcon name="library" />
          </span>
          <span className="kr-app-sidebar__nav-label">文献库</span>
        </span>
      </button>
      <button
        type="button"
        className={`kr-app-sidebar__nav${showProjects ? ' is-active' : ''}`}
        onClick={onProjects}
        title="项目：按论文/课题分组文献与灵感"
      >
        <span className="kr-app-sidebar__nav-main">
          <span className="kr-app-sidebar__nav-icon">
            <SidebarNavIcon name="project" />
          </span>
          <span className="kr-app-sidebar__nav-label">项目</span>
        </span>
      </button>
      <button
        type="button"
        className={`kr-app-sidebar__nav${showWritingStudio ? ' is-active' : ''}`}
        onClick={onWritingStudio}
        title="写作台（实验性）：稿件写作、知识库与独立笔记"
      >
        <span className="kr-app-sidebar__nav-main">
          <span className="kr-app-sidebar__nav-icon">
            <SidebarNavIcon name="writing" />
          </span>
          <span className="kr-app-sidebar__nav-label">写作台</span>
          <ExperimentalMark size={17} />
        </span>
      </button>
      <button
        type="button"
        className={`kr-app-sidebar__nav${showIdeas ? ' is-active' : ''}`}
        onClick={onIdeas}
        title="灵感：随手记下，打磨后关联论文项目或立项"
      >
        <span className="kr-app-sidebar__nav-main">
          <span className="kr-app-sidebar__nav-icon">
            <SidebarNavIcon name="idea" />
          </span>
          <span className="kr-app-sidebar__nav-label">灵感</span>
        </span>
      </button>
      <button
        type="button"
        className={`kr-app-sidebar__nav${showReferenceGraph ? ' is-active' : ''}`}
        onClick={onReferenceGraph}
        title="查看全库笔记/批注与文献之间的引用网络"
      >
        <span className="kr-app-sidebar__nav-main">
          <span className="kr-app-sidebar__nav-icon">
            <SidebarNavIcon name="graph" />
          </span>
          <span className="kr-app-sidebar__nav-label">关系图</span>
        </span>
      </button>
      <button
        type="button"
        className={`kr-app-sidebar__nav${showSubmissions ? ' is-active' : ''}`}
        onClick={onSubmissions}
        title="投稿台：记录期刊、阶段、审稿意见与检查提醒"
      >
        <span className="kr-app-sidebar__nav-main">
          <span className="kr-app-sidebar__nav-icon">
            <SidebarNavIcon name="submissions" />
          </span>
          <span className="kr-app-sidebar__nav-label">投稿台</span>
        </span>
        {submissionDueCount > 0 ? <b>{submissionDueCount}</b> : null}
      </button>
      <button
        type="button"
        className={`kr-app-sidebar__nav${showAgent ? ' is-active' : ''}`}
        onClick={onAgent}
        title="研究助手：会话与 MCP 配置"
      >
        <span className="kr-app-sidebar__nav-main">
          <span className="kr-app-sidebar__nav-icon">
            <SidebarNavIcon name="agent" />
          </span>
          <span className="kr-app-sidebar__nav-label">研究助手</span>
        </span>
      </button>
      <button
        type="button"
        className="kr-app-sidebar__import"
        onClick={onImport}
        disabled={importing}
      >
        {importing ? '导入中…' : '+ 导入 PDF 文献'}
      </button>
      <div className="kr-app-sidebar__label kr-app-sidebar__label--folders">
        <span>文件夹</span>
        <button
          type="button"
          className="kr-app-sidebar__folder-add"
          title="新建文件夹"
          aria-label="新建文件夹"
          onClick={onCreateFolder}
        >
          ＋
        </button>
      </div>
      <div className="kr-app-sidebar__folders">
        {foldersError ? (
          <p className="kr-muted kr-app-sidebar__folders-note">文件夹读取失败：{foldersError}</p>
        ) : null}
        {foldersLoading && !foldersError ? (
          <p className="kr-muted kr-app-sidebar__folders-note">正在读取文件夹…</p>
        ) : null}
        <ul>
          {folders.map((folder) => (
            <li className="kr-folder" key={folder.id}>
              <button
                type="button"
                className={`kr-folder__open${selectedFolderId === folder.id ? ' is-active' : ''}`}
                title={folder.name}
                onClick={() => onSelectFolder(folder.id)}
              >
                <span className="kr-folder__name">{folder.name}</span>
                <small className="kr-folder__count">{folder.counts.total}</small>
              </button>
              <span className="kr-folder__tools">
                <button
                  type="button"
                  className="kr-folder__tool"
                  title={`重命名「${folder.name}」`}
                  aria-label={`重命名文件夹 ${folder.name}`}
                  onClick={() => onRenameFolder(folder)}
                >
                  <FolderRenameIcon />
                </button>
                <button
                  type="button"
                  className="kr-folder__tool is-danger"
                  title={`删除「${folder.name}」（只移到未分类）`}
                  aria-label={`删除文件夹 ${folder.name}`}
                  onClick={() => onDeleteFolder(folder)}
                >
                  <FolderDeleteIcon />
                </button>
              </span>
            </li>
          ))}
          <li className="kr-folder">
            <button
              type="button"
              className={`kr-folder__open${selectedFolderId === '' ? ' is-active' : ''}`}
              title="未分类：不属于任何文件夹的文献"
              onClick={() => onSelectFolder('')}
            >
              <span className="kr-folder__name">未分类</span>
              <small className="kr-folder__count">{unfiledTotal ?? '—'}</small>
            </button>
          </li>
        </ul>
        {/* 「未分类」本身不是文件夹：只要已有未归档文献，就不要再显示「还没有文件夹」，
            否则读起来像"明明有文件夹却提示没有"。 */}
        {!foldersLoading && !foldersError && folders.length === 0 && (unfiledTotal ?? 0) === 0 ? (
          <p className="kr-muted kr-app-sidebar__folders-note">还没有文件夹，点「＋」新建。</p>
        ) : null}
      </div>
      <div className="kr-app-sidebar__label">全部文献</div>
      <div className="kr-app-sidebar__list">
        {documents.length === 0 ? (
          <p className="kr-muted">还没有文献。</p>
        ) : (
          <ul>
            {documents.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={item.id === selectedId ? 'is-active' : ''}
                  title={item.name}
                  onClick={() => onOpen(item)}
                >
                  <span>{item.name}</span>
                  <small>
                    {item.pages} 页
                    {item.author ? ` · ${item.author}` : ''}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="kr-app-sidebar__privacy">
        本机数据与备份未加密；敏感资料请自行加密磁盘或隔离账户。
      </p>
      <div className="kr-app-sidebar__footer">
        <span className="kr-app-sidebar__dot" />
        <span>文档保存在此设备</span>
        <button
          type="button"
          className="kr-app-sidebar__hint"
          title="未启用外部服务时全部在本机处理；启用后相应内容会发送到你选择的服务。"
          onClick={onSettings}
        >
          ?
        </button>
      </div>
    </aside>
  );
}


/**
 * 配置 pdf.js 的 worker 资源。
 *
 * worker 是宿主相关的静态资源（Vite 用 `?url`，其它打包器用各自方案），
 * 所以由宿主在挂载时传入，而不是在 app 包里写死 Vite 专属导入。
 * 未提供时 pdf.js 会退回 fake worker（性能差且可能警告），宿主应尽量提供。
 */
export function configurePdfWorker(workerUrl: string): void {
  if (workerUrl && GlobalWorkerOptions.workerSrc !== workerUrl) {
    GlobalWorkerOptions.workerSrc = workerUrl;
  }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 5,
      retryDelay: (attempt) => Math.min(2000, 300 * (attempt + 1)),
      refetchOnWindowFocus: false
    }
  }
});

interface Selection {
  document: DocumentSummary;
  page?: number;
  quote?: string;
  /** 打开阅读页时默认展开的侧栏面板（笔记/批注来源据此直达）。 */
  panel?: 'annotations' | 'notes' | 'references';
}

/** 文件夹新建/重命名用应用内小弹窗（项目规范禁用 window.prompt）。 */
type FolderDialogState =
  | { mode: 'create' }
  | { mode: 'rename'; folder: FolderSummary };

/** 「编辑分类」草稿：卡片上一次改文献类型与所属文件夹。 */
interface ClassificationDraft {
  document: DocumentSummary;
  docType: string;
  folderId: string;
}

/** 按 docType 算分栏；旧数据没有 docType 时落到「未分类」。 */
function documentCategory(document: DocumentSummary): DocumentCategory {
  return document.docCategory ?? documentCategoryOf(document.docType);
}

// 文献库排序 / 视图持久化：刷新后保留；默认 = 默认排序（可拖拽）+ 卡片视图。
const LIBRARY_SORT_STORAGE_KEY = 'studianda.library.sort';
const LIBRARY_VIEW_STORAGE_KEY = 'studianda.library.view';


/** 关系图分页兜底的每页节点数（默认 all 全量模式不用它；仅超硬上限退回分页时按 500 一批）。 */
const REFERENCE_GRAPH_PAGE_SIZE = 500;

/** 字节数显示（彻底删除笔记时提示释放的图片资源大小）。 */
function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

const LIBRARY_SORTS: LibrarySort[] = [
  'manual',
  'recent',
  'title',
  'author',
  'progress',
  'pages'
];

function readLibrarySort(): LibrarySort {
  try {
    const stored = window.localStorage.getItem(LIBRARY_SORT_STORAGE_KEY);
    if (stored && (LIBRARY_SORTS as string[]).includes(stored)) return stored as LibrarySort;
  } catch {
    // 本地存储不可用时用默认值
  }
  return 'manual';
}

function readLibraryView(): LibraryView {
  try {
    const stored = window.localStorage.getItem(LIBRARY_VIEW_STORAGE_KEY);
    if (stored === 'card' || stored === 'list') return stored;
  } catch {
    // 本地存储不可用时用默认值
  }
  return 'card';
}

function useApi(runtime: RuntimeInfo | null): ApiClient | null {
  return useMemo(() => {
    if (!runtime) return null;
    return createApiClient({ baseUrl: `http://127.0.0.1:${runtime.port}`, token: runtime.token });
  }, [runtime]);
}

function RuntimeGate({
  adapter,
  captureIdeaSignal
}: {
  adapter: AppRuntimeAdapter;
  captureIdeaSignal: number;
}): JSX.Element {
  const windowMode = useMemo(
    () => readReaderWindowMode(typeof window === 'undefined' ? '' : window.location.search),
    []
  );
  const runtimeQuery = useQuery<RuntimeInfo | null>({
    queryKey: ['runtime'],
    queryFn: () => adapter.getRuntime(),
    refetchInterval: (query) => (query.state.data ? false : 500)
  });

  const runtime = runtimeQuery.data ?? null;
  const api = useApi(runtime);

  let state: HealthState;
  if (runtimeQuery.isError) {
    state = { status: 'error', message: runtimeQuery.error.message };
  } else if (!runtime) {
    state = { status: 'connecting' };
  } else {
    state = { status: 'ok', version: runtime.version, apiVersion: 1 };
  }

  if (!api) {
    return (
      <HealthCard
        state={state}
        onRetry={() => {
          void runtimeQuery.refetch();
        }}
      />
    );
  }

  if (windowMode.kind === 'translation') {
    return (
      <TranslationWindow
        api={api}
        adapter={adapter}
        documentId={windowMode.documentId}
        initialPage={windowMode.page}
        initialView={windowMode.view}
        initialTargetLanguage={windowMode.targetLanguage}
      />
    );
  }

  return <Workspace api={api} adapter={adapter} captureIdeaSignal={captureIdeaSignal} />;
}

function Workspace({
  api,
  adapter,
  captureIdeaSignal
}: {
  api: ApiClient;
  adapter: AppRuntimeAdapter;
  /** 标题栏「记录灵感」按钮的自增信号：变化即打开捕获浮层（宿主没有标题栏时为 0）。 */
  captureIdeaSignal: number;
}): JSX.Element {
  // 独立文献窗口（桌面壳从页签拖出/右键新建）：URL 带 ?window=popout&doc=<id>。
  // 主窗口没有该参数；Web/DSH 等单窗口宿主也按主窗口处理。
  const windowMode = useMemo(
    () => readReaderWindowMode(typeof window === 'undefined' ? '' : window.location.search),
    []
  );
  const isPopoutWindow = windowMode.kind === 'popout';
  const popoutInitializedRef = useRef(false);
  const [popoutMissing, setPopoutMissing] = useState(false);
  /** 关闭当前窗口：独立窗口的「关闭最后一个页签 / 返回」等价于关窗。 */
  const closeCurrentWindow = (): void => {
    if (adapter.windowControls) adapter.windowControls.close();
    else window.close();
  };
  const restoredReaderTabs = useRef<StoredReaderTabs | null>(null);
  if (restoredReaderTabs.current === null) {
    // 独立窗口的页签只存在于本窗口，不读主窗口的共享页签缓存。
    restoredReaderTabs.current = isPopoutWindow
      ? { tabs: [], activeId: null, groups: [] }
      : readStoredReaderTabs();
  }
  const [selected, setSelected] = useState<Selection | null>(() => {
    const stored = restoredReaderTabs.current!;
    if (!stored.activeId) return null;
    const tab = stored.tabs.find((item) => item.id === stored.activeId);
    return tab ? { document: tab.document } : null;
  });
  // 阅读时长心跳：只有停在阅读界面（有选中文献）且窗口聚焦时才计时、每约一分钟上报。
  useReadingHeartbeat(api, selected?.document.id ?? null);
  // 浏览器式阅读页签：主页是工作台/文献库，打开过的文献各自保留一个页签。
  const [readerTabs, setReaderTabs] = useState<ReaderTabRecord[]>(
    () => restoredReaderTabs.current!.tabs
  );
  // 浏览器式页签分组：名称/颜色随页签一起持久化。
  const [tabGroups, setTabGroups] = useState<ReaderTabGroup[]>(
    () => restoredReaderTabs.current!.groups
  );
  /** 新建分组弹窗（输入分组名）；颜色自动分配。 */
  const [tabGroupPrompt, setTabGroupPrompt] = useState<{ tabId: string } | null>(null);
  const [tabGroupPromptName, setTabGroupPromptName] = useState('');
  /** 其它窗口拖页签进来时暂存，等文献列表就绪后打开。 */
  const [incomingTabId, setIncomingTabId] = useState<string | null>(null);
  /** 有页签正从别的窗口拖过来：目标窗口据此显示可放置提示并允许 drop。 */
  const [peerTabDragActive, setPeerTabDragActive] = useState(false);
  /** 本窗口的页签被别的窗口合并走：等渲染后移除页签。 */
  const [removedTabId, setRemovedTabId] = useState<string | null>(null);
  /** 独立窗口被提升为「相当于主窗口」（主窗口整扇合并进来）后，页签也要持久化。 */
  const [persistTabsInSettings, setPersistTabsInSettings] = useState(!isPopoutWindow);
  /** 整扇窗口合并提示：source/target/null。 */
  const [windowMergeHintRole, setWindowMergeHintRole] = useState<
    'source' | 'target' | null
  >(null);
  /** 目标窗口收到的另一扇窗口页签会话。 */
  const [windowMergePayload, setWindowMergePayload] = useState<{
    payload: WindowMergePayload;
    sourceWasPrimary: boolean;
  } | null>(null);
  // 独立窗口不需要从资料库设置恢复页签集合，直接视为已就绪。
  const [tabsHydrated, setTabsHydrated] = useState(isPopoutWindow);
  /** 阅读进度写回资料库的防抖计时器（按文献 id）。 */
  const progressTimersRef = useRef(new Map<string, number>());
  // 整扇窗口合并时，源窗口把「当前会话」交给宿主：用 ref 拿最新的页签/分组/激活项。
  const readerTabsRef = useRef(readerTabs);
  readerTabsRef.current = readerTabs;
  const tabGroupsRef = useRef(tabGroups);
  tabGroupsRef.current = tabGroups;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  /** 独立窗口被提升后，主页页签/返回行为与普通主窗口一致。 */
  const actsAsMainWindow = !isPopoutWindow || persistTabsInSettings;
  // 后台页签超过一段时间没有激活就静默冻结（卸载阅读器，保留页签与页码）。
  const [frozenTabs, setFrozenTabs] = useState<Set<string>>(new Set());
  // 启动时只挂载当前页签；其余恢复的页签首次点开才加载阅读器，避免一次加载十几个 PDF。
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(() => {
    const activeId = restoredReaderTabs.current?.activeId;
    return new Set(activeId ? [activeId] : []);
  });
  const freezeTimersRef = useRef(new Map<string, number>());

  // 页签同时写入资料库设置（随备份保存）；localStorage 只作为启动前的快速缓存。
  // 独立窗口不写：否则两扇窗口会互相覆盖页签集合。
  useEffect(() => {
    if (!persistTabsInSettings || !tabsHydrated) return undefined;
    writeStoredReaderTabs(readerTabs, selected?.document.id ?? null, tabGroups);
    const timer = window.setTimeout(() => {
      void api
        .updateSettings({
          'ui.openTabs': JSON.stringify({
            tabs: readerTabs.map((tab) => ({
              id: tab.id,
              currentPage: tab.document.currentPage,
              groupId: tab.groupId ?? null
            })),
            groups: tabGroups,
            activeId: selected?.document.id ?? null
          })
        })
        .catch(() => undefined);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [api, persistTabsInSettings, readerTabs, selected, tabGroups, tabsHydrated]);

  // 空分组（最后一个页签关闭/移出后）自动清理，避免右键分组菜单越积越多。
  useEffect(() => {
    const used = new Set(
      readerTabs.map((tab) => tab.groupId).filter((id): id is string => Boolean(id))
    );
    setTabGroups((current) => {
      const next = current.filter((group) => used.has(group.id));
      return next.length === current.length ? current : next;
    });
  }, [readerTabs]);

  useEffect(() => {
    if (!selected) return;
    const id = selected.document.id;
    setMountedTabs((current) => (current.has(id) ? current : new Set(current).add(id)));
  }, [selected]);


  useEffect(() => {
    if (!selected) return;
    setReaderTabs((current) => {
      const index = current.findIndex((tab) => tab.id === selected.document.id);
      if (index < 0) {
        return [...current, { id: selected.document.id, document: selected.document }];
      }
      if (current[index]?.document === selected.document) return current;
      const next = [...current];
      next[index] = { ...current[index]!, document: selected.document };
      return next;
    });
  }, [selected]);

  // 后台页签冻结：同一时间只跑当前激活阅读器；其余页签 5 分钟后卸载，激活时重新载入。
  useEffect(() => {
    const activeId = selected?.document.id ?? null;
    for (const [id, timer] of freezeTimersRef.current) {
      if (id === activeId || !readerTabs.some((tab) => tab.id === id)) {
        window.clearTimeout(timer);
        freezeTimersRef.current.delete(id);
      }
    }
    if (activeId) {
      setFrozenTabs((current) => {
        if (!current.has(activeId)) return current;
        const next = new Set(current);
        next.delete(activeId);
        return next;
      });
    }
    for (const tab of readerTabs) {
      if (tab.id === activeId) continue;
      if (freezeTimersRef.current.has(tab.id)) continue;
      if (frozenTabs.has(tab.id)) continue;
      freezeTimersRef.current.set(
        tab.id,
        window.setTimeout(() => {
          freezeTimersRef.current.delete(tab.id);
          setFrozenTabs((current) => new Set(current).add(tab.id));
        }, 2 * 60 * 1000)
      );
    }
  }, [readerTabs, selected, frozenTabs]);

  useEffect(
    () => () => {
      for (const timer of freezeTimersRef.current.values()) window.clearTimeout(timer);
      freezeTimersRef.current.clear();
    },
    []
  );
  const [metaEdit, setMetaEdit] = useState<{
    document: DocumentSummary;
    field: 'name' | 'author' | 'tags';
    title: string;
  } | null>(null);
  const [metaValue, setMetaValue] = useState('');
  const [metaTags, setMetaTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [metaError, setMetaError] = useState('');
  // 阅读页「文献信息」弹窗：编辑当前文献的标题/作者/标签/类型/文件夹。
  const [documentInfo, setDocumentInfo] = useState<DocumentSummary | null>(null);
  const [documentInfoError, setDocumentInfoError] = useState('');
  // 「疑似同一著作」建议弹窗（P2）：逐组处理；已处理的组先本地隐藏，等服务端列表刷新。
  const [workSuggestionsOpen, setWorkSuggestionsOpen] = useState(false);
  const [handledSuggestionKeys, setHandledSuggestionKeys] = useState<string[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  // 使用须知弹窗：欢迎引导页与设置页共用同一个精简版说明（localStorage 只记已读版本）。
  const [usageNoticeOpen, setUsageNoticeOpen] = useState(false);
  // 当前版本须知的已读/已勾选确认状态：欢迎页要求先阅读并勾选，才能点「开始使用」。
  const [usageNoticeRead, setUsageNoticeRead] = useState(() => hasReadCurrentUsageNotice());
  const [noticeAcknowledged, setNoticeAcknowledged] = useState(() =>
    hasAcknowledgedCurrentUsageNotice()
  );
  // 年龄确认：首启未确认时「开始使用」保持禁用；同样只记本机 localStorage。
  const [ageConfirmed, setAgeConfirmed] = useState(() => readAgeConfirmed());
  const [showGuide, setShowGuide] = useState(() => {
    try {
      // 使用须知未勾选确认（含升级到新版本的用户）时强制重新展示引导页；
      // 确认过当前版本的，再按原来的「年龄确认 / 引导只显示一次」逻辑。
      if (!hasAcknowledgedCurrentUsageNotice()) return true;
      if (window.localStorage.getItem('studianda.guide.seen') !== 'yes') return true;
      return !readAgeConfirmed();
    } catch {
      return true;
    }
  });
  // 新手引导（选功能 → 准备 → 试一下）：只存在硬门禁之后，可跳过；进度只存本机。
  // 之前从没看过才首启自动弹出；跳过/完成/稍后继续都不再自动打扰，可从「帮助」重开。
  const [onboardingTour, setOnboardingTour] = useState<OnboardingTourState | null>(() => {
    const stored = readStoredOnboardingTourState();
    if (stored) return stored;
    // 首启到这里说明硬门禁已通过：直接准备一份新状态（随后自动弹层）。
    if (isPopoutWindow || showGuide) return null;
    return createOnboardingTourState();
  });
  const [showOnboardingTour, setShowOnboardingTour] = useState(() => {
    if (isPopoutWindow) return false;
    // 使用须知 + 年龄确认仍是硬门禁：先过硬门禁，向导不与其抢首屏。
    if (showGuide) return false;
    return shouldAutoOpenOnboardingTour(readStoredOnboardingTourState());
  });
  // 从向导跳到设置后返回时，自动把向导开回原步骤（准备状态会重新读取）。
  const [resumeTourAfterSettings, setResumeTourAfterSettings] = useState(false);
  // 向导「去设置」要直达的分区；其它入口打开设置时为 undefined（走默认分区）。
  const [settingsInitialSection, setSettingsInitialSection] = useState<string | undefined>();
  // 首启自动弹出时也要把初始状态落盘（之后每次步骤/选择变化由 persistOnboardingTour 写入）。
  useEffect(() => {
    if (!showOnboardingTour || !onboardingTour) return;
    writeStoredOnboardingTourState(onboardingTour);
  }, [onboardingTour, showOnboardingTour]);
  // 灵感：标题栏笔形按钮 / 快捷键 / 选区菜单都可打开捕获浮层。
  const [ideaCaptureOpen, setIdeaCaptureOpen] = useState(false);
  /** 从面板/项目页跳到收件箱时要定位的灵感（id + 状态）。 */
  const [ideaInboxTarget, setIdeaInboxTarget] = useState<{ id: string; status: IdeaStatus } | null>(null);
  /** 「关联到项目」弹窗：当前要关联的文献。 */
  const [associateProjectTarget, setAssociateProjectTarget] = useState<DocumentSummary | null>(
    null
  );
  const [associateProjectBusyId, setAssociateProjectBusyId] = useState('');
  const [associateProjectNotice, setAssociateProjectNotice] = useState('');
  /** 选区入口带进来的一次性上下文（含原文摘录）；标题栏/快捷键入口为 null，用当前阅读上下文。 */
  const [captureIdeaOverride, setCaptureIdeaOverride] = useState<IdeaCaptureContext | null>(null);
  const readingCaptureContext = useMemo<IdeaCaptureContext | null>(() => {
    if (!selected) return null;
    const activeTab = readerTabs.find((tab) => tab.id === selected.document.id);
    const page = activeTab?.document.currentPage ?? selected.document.currentPage;
    return {
      documentId: selected.document.id,
      documentTitle: selected.document.name,
      page: Math.max(1, Math.min(page || 1, Math.max(1, selected.document.pages)))
    };
  }, [readerTabs, selected]);
  const activeCaptureContext = captureIdeaOverride ?? readingCaptureContext;
  const openIdeaCapture = useCallback((context?: IdeaCaptureContext): void => {
    setCaptureIdeaOverride(context ?? null);
    setIdeaCaptureOpen(true);
  }, []);
  useEffect(() => {
    if (captureIdeaSignal > 0) openIdeaCapture();
  }, [captureIdeaSignal, openIdeaCapture]);

  // 主内容区当前视图：单一状态，互斥关系由 workspace-view.ts 的 deriveWorkspaceFlags 保证。
  // 默认首页是工作台（dashboard）；原「文献工作台」已改名「文献库」（library）。
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('dashboard');
  /** 写作台当前是否打开了某篇稿件（供外壳决定常规布局 / 顶栏锁定紧凑布局）。 */
  const [writingManuscriptOpen, setWritingManuscriptOpen] = useState(false);
  /** 学习时长：当前真正打开的具体内容（列表/加载中/空会话为 null）。 */
  const [writingTargetId, setWritingTargetId] = useState<string | null>(null);
  /** 投稿台 ↔ 写作台的定向导航：从写作「投稿」定位系列，从投稿台回到指定写作稿。 */
  const [submissionFocus, setSubmissionFocus] = useState<{ writingId?: string; manuscriptId?: string } | null>(null);
  const [writingFocus, setWritingFocus] = useState<string | null>(null);
  const clearSubmissionFocus = useCallback(() => setSubmissionFocus(null), []);
  const clearWritingFocus = useCallback(() => setWritingFocus(null), []);
  const [structureTarget, setStructureTarget] = useState<
    { kind: 'structure-report' | 'structure-model'; targetId: string } | null
  >(null);
  const [activeStandaloneNoteId, setActiveStandaloneNoteId] = useState<string | null>(null);
  const [agentActiveSessionId, setAgentActiveSessionId] = useState<string | null>(null);
  const {
    showDashboard,
    showTrash,
    showZotero,
    showStandaloneNotes,
    showIdeas,
    showReferenceGraph,
    showProjects,
    showSubmissions,
    showAgent,
    showWriting,
    showStructure
  } = deriveWorkspaceFlags(workspaceView);
  /** 写作台（写作 / 结构库 / 独立笔记）共用一个侧栏入口；灵感仍是独立顶级入口。 */
  const showWritingStudio = showWriting || showStructure || showStandaloneNotes;
  const writingStudioDocked = isWritingStudioDocked(workspaceView, writingManuscriptOpen);
  /** 记住上次停留的写作台子页签：从其它页面点侧栏「写作台」时回到原处，首次默认「写作」。 */
  const lastStudioViewRef = useRef<WritingStudioTab>('writing');
  if (showWriting) lastStudioViewRef.current = 'writing';
  else if (showStructure) lastStudioViewRef.current = 'structure';
  else if (showStandaloneNotes) lastStudioViewRef.current = 'notes';
  /**
   * 阅读页「主页」/关闭最后一个页签要回到的工作区页面。
   * 进入阅读前在哪（文献库/项目/独立笔记/关系图…）就回哪；本次会话从未打开过文献时才回工作台。
   */
  const [readerReturnView, setReaderReturnView] = useState<WorkspaceView>(() =>
    resolveReaderHomeView(null, restoredReaderTabs.current!.tabs.length > 0)
  );
  const readerReturnViewRef = useRef(readerReturnView);
  readerReturnViewRef.current = readerReturnView;
  /** 每个文献页签的精确阅读位置（页码 + 页内偏移 + 缩放）：切页签/回主页/冻结后恢复。 */
  const readerTabPositionsRef = useRef(new Map<string, ReaderTabPosition>());
  /** 工作区内容区（.kr-app-content）按视图分别记住滚动位置：从阅读页回来时恢复。 */
  const workspaceScrollRef = useRef<HTMLDivElement | null>(null);
  const workspaceScrollTopsRef = useRef(new Map<WorkspaceView, number>());
  /** 正在恢复工作区滚动位置：期间的 scroll 事件不覆盖已保存的位置。 */
  const workspaceScrollRestoringRef = useRef(false);
  const workspaceViewRef = useRef(workspaceView);
  workspaceViewRef.current = workspaceView;
  /** 只在“进入阅读”那一次记下当前工作区视图：阅读中其它视图变化不覆盖返回目标。 */
  const wasReadingRef = useRef(Boolean(selected));
  useEffect(() => {
    const isReading = selected !== null;
    if (isReading && !wasReadingRef.current) setReaderReturnView(workspaceView);
    wasReadingRef.current = isReading;
  }, [selected, workspaceView]);
  /** 回到阅读前的工作区页面（主页页签 / 关闭最后一个页签 / 阅读页返回）。 */
  const leaveReaderToWorkspace = (): void => {
    setSelected(null);
    setWorkspaceView(readerReturnViewRef.current);
  };
  const rememberWorkspaceScroll = (): void => {
    if (workspaceScrollRestoringRef.current) return;
    const element = workspaceScrollRef.current;
    // 阅读页显示时工作区整棵被 display:none：尺寸为 0 期间的 scrollTop 变化不可信，
    // 不能拿它覆盖进入阅读前的滚动位置。
    if (!element || element.clientWidth === 0 || element.clientHeight === 0) return;
    workspaceScrollTopsRef.current.set(workspaceViewRef.current, element.scrollTop);
  };
  // 从阅读页回到工作区后恢复离开时的滚动位置：内容异步渲染时多点对齐，用户一滚动就停手。
  useLayoutEffect(() => {
    if (selected) return undefined;
    const target = workspaceScrollTopsRef.current.get(workspaceView) ?? 0;
    if (target <= 0) return undefined;
    const element = workspaceScrollRef.current;
    if (!element) return undefined;
    let cancelled = false;
    const timers: number[] = [];
    const userEvents = ['wheel', 'touchstart', 'pointerdown'] as const;
    workspaceScrollRestoringRef.current = true;
    const apply = (): void => {
      if (cancelled) return;
      if (Math.abs(element.scrollTop - target) < 1) return;
      element.scrollTop = target;
    };
    const stop = (): void => {
      if (cancelled) return;
      cancelled = true;
      workspaceScrollRestoringRef.current = false;
      window.cancelAnimationFrame(frame);
      for (const timer of timers) window.clearTimeout(timer);
      for (const event of userEvents) element.removeEventListener(event, stop);
    };
    for (const event of userEvents) element.addEventListener(event, stop, { passive: true });
    const frame = window.requestAnimationFrame(apply);
    for (const delay of [60, 180, 400, 900]) timers.push(window.setTimeout(apply, delay));
    timers.push(window.setTimeout(stop, 1200));
    return stop;
  }, [selected, workspaceView]);
  // 独立笔记工作区（不依附文献的 Markdown 笔记）。
  const [standaloneNoteId, setStandaloneNoteId] = useState<string | null>(null);
  // 学习计时：阅读打开时永远只计阅读；写作助手/阅读伙伴不单独计时（与稿件/阅读重叠）。
  // 仅在对应工作区实际显示且打开了具体内容时挑选唯一目标，其余为 null。
  const learningKind: LearningActivityKind | null = selected
    ? null
    : showWriting && writingTargetId
      ? 'writing'
      : showStructure && structureTarget
        ? structureTarget.kind
        : showStandaloneNotes && activeStandaloneNoteId
          ? 'note'
          : showAgent && agentActiveSessionId
            ? 'assistant-session'
            : null;
  const learningTargetId =
    learningKind === 'writing'
      ? writingTargetId
      : learningKind === 'structure-report' || learningKind === 'structure-model'
        ? structureTarget?.targetId ?? null
        : learningKind === 'note'
          ? activeStandaloneNoteId
          : learningKind === 'assistant-session'
            ? agentActiveSessionId
            : null;
  useLearningHeartbeat(api, learningKind, learningTargetId);
  const [agentContext, setAgentContext] = useState<{ documentId: string; name: string; page: number; quote: string; sectionTitle?: string } | null>(null);
  const askAgentFromSelection = (doc: DocumentSummary, page: number, quote: string): void => {
    // 研究助手是主内容区里的独立页面：进入时让其它工作区让位，避免侧栏多项同时高亮。
    setSelected(null);
    setWorkspaceView('agent');
    setFolderId(null);
    setLibraryNotice('');
    setAgentContext({ documentId: doc.id, name: doc.name, page, quote });
  };

  // 全局待检查角标：不要求用户先打开投稿台也能看到提醒。
  const [submissionDueCount, setSubmissionDueCount] = useState(0);
  const [referenceGraphOffset, setReferenceGraphOffset] = useState(0);
  // 全库节点数超过单页上限时，类型/关键字筛选在服务端先过滤再分页（空数组 = 不过滤）。
  const [referenceGraphKinds, setReferenceGraphKinds] = useState<ReferenceNodeKind[]>([]);
  const [referenceGraphSearch, setReferenceGraphSearch] = useState('');
  // 全局提醒角标：每 60 秒查一次到期投稿；不弹系统通知，保持本地与安静。
  useEffect(() => {
    let disposed = false;
    const check = async (): Promise<void> => {
      try {
        const rows = await api.listDueSubmissions();
        if (!disposed) setSubmissionDueCount(rows.length);
      } catch {
        if (!disposed) setSubmissionDueCount(0);
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 60_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [api]);
  // 文件夹：null = 全部文献；'' = 未分类；其它 = 真实文件夹 id。
  const [folderId, setFolderId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<LibraryCategoryFilter>('all');
  const [typeFilter, setTypeFilter] = useState('');
  const [folderDialog, setFolderDialog] = useState<FolderDialogState | null>(null);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderDialogError, setFolderDialogError] = useState('');
  const [folderNotice, setFolderNotice] = useState('');
  const [classifyEdit, setClassifyEdit] = useState<ClassificationDraft | null>(null);
  const [classifyError, setClassifyError] = useState('');
  const [compactHeader, setCompactHeader] = useState(false);
  useEffect(() => {
    const body = document.querySelector('.kr-desktop__body');
    if (!body) return;
    const update = (): void => setCompactHeader(body.scrollTop > 72);
    body.addEventListener('scroll', update, { passive: true });
    update();
    return () => body.removeEventListener('scroll', update);
  }, []);
  // 断点 1100（§6.5）：窄窗默认折叠侧栏；用户在窄窗里手动展开是同档内的临时选择
  // （sidebarPref override），不会被后续 resize 立刻收回；只有跨过 1100 才恢复默认。
  const isNarrowSidebar = useMediaQuery('(max-width: 1100px)');
  // 独立窗口通常是并排对照用：侧栏默认收起，把宽度留给正文；用户仍可手动展开。
  const [sidebarPref, setSidebarPref] = useState<boolean | null>(
    isPopoutWindow ? true : null
  );
  // 只在真正跨过 1100 时清空 override：用 ref 记住上一档，避免 effect 因无关重渲染再跑一次
  // 就把用户刚展开的抽屉收回。
  const prevNarrowSidebarRef = useRef(isNarrowSidebar);
  useEffect(() => {
    if (prevNarrowSidebarRef.current === isNarrowSidebar) return;
    prevNarrowSidebarRef.current = isNarrowSidebar;
    setSidebarPref(null);
  }, [isNarrowSidebar]);
  const sidebarCollapsed = sidebarPref ?? isNarrowSidebar;
  const toggleSidebar = (): void => setSidebarPref(!sidebarCollapsed);
  // 窄窗抽屉：选完导航 / 打开文献就收起，不遮住正在看的内容。
  // 用「导航签名」做守卫：只有真的换了页面/文献才收起，resize 重渲染不动它。
  const navSignature = [
    workspaceView,
    folderId ?? '',
    selected?.document.id ?? '',
    selected?.page ?? '',
    selected?.panel ?? ''
  ].join('|');
  const prevNavSignatureRef = useRef(navSignature);
  useEffect(() => {
    if (prevNavSignatureRef.current === navSignature) return;
    prevNavSignatureRef.current = navSignature;
    if (isNarrowSidebar) setSidebarPref(true);
  }, [navSignature, isNarrowSidebar]);
  // 抽屉遮罩可用 Esc 收起（与弹窗的 Esc 关闭互不冲突）；只在应用宿主范围内生效。
  useEffect(() => {
    if (!isNarrowSidebar || sidebarCollapsed) return;
    return onHostKeyDown((event) => {
      if (event.key === 'Escape') setSidebarPref(true);
    });
  }, [isNarrowSidebar, sidebarCollapsed]);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem('studianda.sidebar.width'));
      // 品牌区现在是「图标 + 勘读·Studianda」：侧栏最窄 240 才放得下完整品牌名，
      // 旧版本存过的更窄宽度自动抬到 240。
      if (Number.isFinite(stored) && stored >= 220 && stored <= 520) {
        return Math.max(240, stored);
      }
    } catch {
      // 忽略不可用的本地存储
    }
    return 260;
  });
  const [sidebarResize, setSidebarResize] = useState<{
    startX: number;
    startWidth: number;
  } | null>(null);
  useEffect(() => {
    if (!sidebarResize) return;
    const move = (event: PointerEvent): void => {
      setSidebarWidth(
        Math.min(520, Math.max(240, sidebarResize.startWidth + event.clientX - sidebarResize.startX))
      );
    };
    const up = (): void => setSidebarResize(null);
    window.document.body.classList.add('kr-resizing-sidebar');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.document.body.classList.remove('kr-resizing-sidebar');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [sidebarResize]);
  useEffect(() => {
    if (sidebarCollapsed) return;
    try {
      window.localStorage.setItem('studianda.sidebar.width', String(sidebarWidth));
    } catch {
      // 本地存储不可用时只保留本次会话
    }
  }, [sidebarCollapsed, sidebarWidth]);
  const shellStyle = sidebarCollapsed
    ? undefined
    : ({ '--kr-sidebar-width': `${sidebarWidth}px` } as CSSProperties);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearch = useDeferredValue(searchTerm.trim());
  const [scopeMode, setScopeMode] = useState<LibraryScopeMode>('all');
  const [scopeTags, setScopeTags] = useState<string[]>([]);
  const [scopeDocuments, setScopeDocuments] = useState<string[]>([]);
  // 「按项目」检索范围：项目 id（空串 = 未选）。与手选文献/标签互斥，提交前再看项目是否还有效。
  const [searchProjectId, setSearchProjectId] = useState('');
  // 检索输入框：从项目详情「在此项目中检索」切过来时聚焦，让用户直接输检索词。
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchKinds, setSearchKinds] = useState<LibrarySearchKind[]>([
    'document',
    'tag',
    'chunk'
  ]);
  const queryClient = useQueryClient();

  const documentsQuery = useQuery({
    queryKey: ['documents', showTrash],
    queryFn: () => api.listDocuments(showTrash)
  });

  // 「疑似同一著作」建议（P2）：只从**未分组**文献里发现候选，不自动建组。
  // 只在文献库类视图请求（回收站/Zotero/笔记/关系图/项目/投稿台都有各自口径）。
  const workSuggestionsQuery = useQuery({
    queryKey: ['work-suggestions'],
    queryFn: () => api.listWorkSuggestions(),
    // 建议来自题录比对，短时间内重复请求没有意义；documents 变化时会被主动 invalidate。
    staleTime: 30_000,
    enabled:
      !showDashboard &&
      !showTrash &&
      !showZotero &&
      !showStandaloneNotes &&
      !showIdeas &&
      !showReferenceGraph &&
      !showProjects &&
      !showSubmissions &&
      !showAgent
  });
  // 弹窗里已处理的组在服务端列表刷新前先本地隐藏，避免点了「合并」后还留在列表里。
  const visibleWorkSuggestions = useMemo(() => {
    const handled = new Set(handledSuggestionKeys);
    return (workSuggestionsQuery.data?.suggestions ?? []).filter(
      (suggestion) => !handled.has(suggestion.key)
    );
  }, [workSuggestionsQuery.data, handledSuggestionKeys]);

  // 文献被删除/回收后，清掉残留页签；启动时恢复的页签也按当前文献库校准。
  useEffect(() => {
    if (!documentsQuery.data) return;
    const ids = new Set(documentsQuery.data.map((item) => item.id));
    setReaderTabs((current) => {
      const next = current.filter((tab) => ids.has(tab.id));
      return next.length === current.length ? current : next;
    });
    setMountedTabs((current) => {
      const next = new Set([...current].filter((id) => ids.has(id)));
      return next.size === current.size ? current : next;
    });
    setFrozenTabs((current) => {
      const next = new Set([...current].filter((id) => ids.has(id)));
      return next.size === current.size ? current : next;
    });
    if (selected && !ids.has(selected.document.id)) {
      // 独立窗口里当前文献被删除时，给一个明确的收尾页，而不是停在空白窗口。
      if (isPopoutWindow) setPopoutMissing(true);
      setSelected(null);
    }
  }, [documentsQuery.data, isPopoutWindow, selected]);

  // 整本 OCR 任务：工作台卡片/行上显示进度，并从这里启动/继续/停止。
  const bookOcrJobsQuery = useQuery({
    queryKey: ['book-ocr-jobs'],
    queryFn: () => api.listBookOcrJobs(),
    refetchInterval: (query) => {
      const jobs = query.state.data?.jobs ?? [];
      const running = jobs.some(
        (job) =>
          job.state === 'queued' ||
          job.state === 'running' ||
          job.state === 'paused' ||
          job.state === 'cancelling'
      );
      return running ? 1500 : 15000;
    }
  });
  const bookOcrByDocument = useMemo(() => {
    const map: Record<string, BookOcrJobRecord> = {};
    for (const job of bookOcrJobsQuery.data?.jobs ?? []) {
      const current = map[job.documentId];
      if (!current || job.updatedAt > current.updatedAt) map[job.documentId] = job;
    }
    return map;
  }, [bookOcrJobsQuery.data]);

  // 持久 OCR 覆盖：任务结束/重启应用后仍要说清「这本识别过多少页」。
  // 内存任务记录（book-ocr-jobs）只用于正在跑的实时进度，30 分钟后过期。
  const ocrOverviewIds = (documentsQuery.data ?? []).map((document) => document.id);
  const ocrOverviewQuery = useQuery({
    queryKey: ['ocr-overview', ocrOverviewIds.join(',')],
    enabled: ocrOverviewIds.length > 0,
    queryFn: () => api.getOcrOverview(ocrOverviewIds)
  });
  const ocrStatusByDocument = useMemo(() => {
    const map: Record<string, DocumentOcrStatus> = {};
    for (const item of ocrOverviewQuery.data ?? []) map[item.documentId] = item;
    return map;
  }, [ocrOverviewQuery.data]);
  // 整本 OCR 跑完（含暂停后停止/失败）时刷新覆盖：卡片上的「OCR 32/480」要跟着落定。
  // 按「文献 + 任务 id + 状态」记住上次看到的状态：看到收尾状态就失效一次，
  // 一次都没轮询到 running 的快任务也不会漏（不跟轮询反复刷）。
  const seenOcrJobState = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const seen = seenOcrJobState.current;
    let ended = false;
    for (const job of Object.values(bookOcrByDocument)) {
      const token = `${job.id}:${job.state}`;
      const previous = seen.get(job.documentId);
      seen.set(job.documentId, token);
      if (
        previous !== token &&
        (job.state === 'done' || job.state === 'failed' || job.state === 'cancelled')
      ) {
        ended = true;
      }
    }
    if (ended) void queryClient.invalidateQueries({ queryKey: ['ocr-overview'] });
  }, [bookOcrByDocument, queryClient]);
  const startBookOcrForDocument = (document: DocumentSummary): void => {
    const job = bookOcrByDocument[document.id];
    const inFlight =
      job &&
      (job.state === 'queued' ||
        job.state === 'running' ||
        job.state === 'paused' ||
        job.state === 'cancelling');
    const request = !inFlight
      ? api.startBookOcr(document.id)
      : job.state === 'paused'
        ? api.resumeBookOcr(document.id, job.id)
        : Promise.resolve(job);
    void request
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['book-ocr-jobs'] });
        setLibraryNotice(`已开始整本 OCR《${document.name}》；进度可在卡片上查看，也可在阅读页暂停/停止。`);
      })
      .catch((error: Error) => setLibraryNotice(`启动整本 OCR 失败：${error.message}`));
  };
  const pauseBookOcrForDocument = (document: DocumentSummary): void => {
    const job = bookOcrByDocument[document.id];
    if (!job?.id) return;
    void api
      .pauseBookOcr(document.id, job.id)
      .then(() => queryClient.invalidateQueries({ queryKey: ['book-ocr-jobs'] }))
      .catch((error: Error) => setLibraryNotice(`暂停整本 OCR 失败：${error.message}`));
  };
  const cancelBookOcrForDocument = (document: DocumentSummary): void => {
    const job = bookOcrByDocument[document.id];
    if (!job?.id) return;
    void api
      .cancelBookOcr(document.id, job.id)
      .then(() => queryClient.invalidateQueries({ queryKey: ['book-ocr-jobs'] }))
      .catch((error: Error) => setLibraryNotice(`停止整本 OCR 失败：${error.message}`));
  };

  // 设置：用于首次重建图片资源索引后的一次性提示（不阻塞界面）。
  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings()
  });


  // 资料库设置里的页签（可随备份恢复）；只有文献列表就绪后才能还原完整题录。
  // 独立窗口只显示自己的文献，不恢复主窗口的页签集合。
  useEffect(() => {
    if (isPopoutWindow || tabsHydrated || !documentsQuery.data || !settingsQuery.data) return;
    const byId = new Map(documentsQuery.data.map((item) => [item.id, item]));
    // 本地缓存已经记录过页签集合（包括「全部关闭」的空列表）时，以它为准。
    // 资料库里的 ui.openTabs 是 400ms 防抖写盘，快速退出时可能还是旧值；
    // 若两者合并，会把刚关闭/刚弹出到独立窗口的页签在下次启动时「复活」。
    // 例外：缓存里的文献在当前资料库里一个都不存在（切换过资料位置），
    // 这时回退到资料库设置，让新资料库的备份页签能恢复。
    const cacheStillValid =
      readerTabs.length === 0 || readerTabs.some((tab) => byId.has(tab.id));
    if (hasStoredReaderTabs() && cacheStillValid) {
      const usedGroupIds = new Set(
        readerTabs.map((tab) => tab.groupId).filter((id): id is string => Boolean(id))
      );
      setTabGroups((current) => current.filter((group) => usedGroupIds.has(group.id)));
      setTabsHydrated(true);
      return;
    }
    const raw = settingsQuery.data['ui.openTabs'];
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as {
          tabs?: Array<{ id?: unknown; currentPage?: unknown; groupId?: unknown }>;
          groups?: unknown;
          activeId?: unknown;
        };
        // 分组以「资料库设置为准 + localStorage 补齐」合并；同名 id 去重。
        const groupById = new Map<string, ReaderTabGroup>();
        for (const group of tabGroups) groupById.set(group.id, group);
        for (const group of parseReaderTabGroups(parsed.groups)) {
          if (!groupById.has(group.id)) groupById.set(group.id, group);
        }
        // localStorage 的页码更新；资料库设置用于恢复页签集合/备份，
        // 但同一页签的 currentPage 必须优先 localStorage，避免旧设置把进度覆盖回去。
        const localById = new Map(readerTabs.map((tab) => [tab.id, tab]));
        const settingsIds = new Set<string>();
        const restored: ReaderTabRecord[] = [];
        for (const item of Array.isArray(parsed.tabs) ? parsed.tabs : []) {
          const id = typeof item?.id === 'string' ? item.id : '';
          const document = byId.get(id);
          if (!document || settingsIds.has(id)) continue;
          settingsIds.add(id);
          const local = localById.get(id);
          const currentPage = Number(item.currentPage);
          const settingsGroupId =
            typeof item.groupId === 'string' && groupById.has(item.groupId)
              ? item.groupId
              : null;
          const groupId = settingsGroupId ?? local?.groupId ?? null;
          restored.push({
            id,
            document: {
              ...document,
              currentPage:
                local?.document.currentPage ??
                (Number.isFinite(currentPage) && currentPage > 0
                  ? Math.trunc(currentPage)
                  : document.currentPage)
            },
            ...(groupId ? { groupId } : {})
          });
        }
        for (const tab of readerTabs) {
          if (settingsIds.has(tab.id) || !byId.has(tab.id)) continue;
          restored.push(tab);
        }
        if (restored.length > 0) {
          const activeId = typeof parsed.activeId === 'string' ? parsed.activeId : null;
          const active = activeId ? restored.find((tab) => tab.id === activeId) : null;
          const usedGroupIds = new Set(
            restored.map((tab) => tab.groupId).filter((id): id is string => Boolean(id))
          );
          setTabGroups([...groupById.values()].filter((group) => usedGroupIds.has(group.id)));
          setReaderTabs(restored);
          setMountedTabs(new Set(active ? [active.id] : []));
          setSelected(active ? { document: active.document } : null);
        }
      } catch {
        // 设置内容损坏时保留 localStorage 的恢复结果。
      }
    }
    setTabsHydrated(true);
  }, [documentsQuery.data, isPopoutWindow, readerTabs, settingsQuery.data, tabsHydrated]);

  // 独立窗口：文献列表就绪后，把 URL 里的文献打开成唯一页签（只执行一次；
  // 之后用户在窗口内切换/打开别的文献仍按普通页签逻辑处理）。
  useEffect(() => {
    if (windowMode.kind !== 'popout' || popoutInitializedRef.current) return;
    if (!documentsQuery.data) return;
    popoutInitializedRef.current = true;
    const document = documentsQuery.data.find((item) => item.id === windowMode.documentId);
    if (!document) {
      setPopoutMissing(true);
      return;
    }
    setReaderTabs([{ id: document.id, document }]);
    setMountedTabs(new Set([document.id]));
    setSelected({ document });
  }, [documentsQuery.data, windowMode]);

  // 独立窗口的窗口标题带上文献名：Windows 任务栏/Alt+Tab 里能区分两扇对照窗口。
  useEffect(() => {
    if (!isPopoutWindow) return;
    document.title = selected ? `${selected.document.name} · 勘读` : '勘读 · 独立窗口';
  }, [isPopoutWindow, selected]);

  // 其它窗口把页签拖进来：等文献数据可用后在当前窗口打开并激活。
  useEffect(() => {
    const subscribe = adapter.onDocumentTabReceived;
    if (!subscribe) return undefined;
    return subscribe((documentId) => setIncomingTabId(documentId));
  }, [adapter]);

  // 「有页签正在从别的窗口拖过来」：用于目标窗口的放置提示与允许 drop。
  useEffect(() => {
    const subscribe = adapter.onDocumentTabDragActive;
    if (!subscribe) return undefined;
    return subscribe((active) => setPeerTabDragActive(active));
  }, [adapter]);

  // 页签已被目标窗口接管：来源窗口移除页签；独立窗口移空则关窗。
  useEffect(() => {
    const subscribe = adapter.onDocumentTabRemoved;
    if (!subscribe) return undefined;
    return subscribe((documentId) => setRemovedTabId(documentId));
  }, [adapter]);

  useEffect(() => {
    if (!removedTabId) return;
    const remaining = readerTabs.filter((tab) => tab.id !== removedTabId);
    setReaderTabs(remaining);
    if (selected?.document.id === removedTabId) {
      if (remaining.length === 0) {
        if (isPopoutWindow) closeCurrentWindow();
        else leaveReaderToWorkspace();
      } else {
        setSelected({ document: remaining[remaining.length - 1]!.document });
      }
    }
    setRemovedTabId(null);
  }, [removedTabId]);

  // 整扇窗口合并：显示提示 / 源窗口提交会话 / 目标窗口应用会话。
  useEffect(() => {
    const subscribe = adapter.onWindowMergeHint;
    if (!subscribe) return undefined;
    return subscribe((role) => setWindowMergeHintRole(role));
  }, [adapter]);

  useEffect(() => {
    const subscribe = adapter.onWindowMergeRequest;
    if (!subscribe) return undefined;
    return subscribe(() => {
      const payload: WindowMergePayload = {
        version: 1,
        tabs: readerTabsRef.current.map((tab) => ({
          documentId: tab.id,
          groupId: tab.groupId ?? null
        })),
        groups: tabGroupsRef.current.map((group) => ({
          id: group.id,
          name: group.name,
          color: group.color
        })),
        activeId: selectedRef.current?.document.id ?? null
      };
      void adapter.completeWindowMerge?.(payload);
    });
  }, [adapter]);

  useEffect(() => {
    const subscribe = adapter.onWindowMergePayload;
    if (!subscribe) return undefined;
    return subscribe((payload, sourceWasPrimary) =>
      setWindowMergePayload({ payload, sourceWasPrimary })
    );
  }, [adapter]);

  const reportTabBarRect = useCallback(
    (rect: { x: number; y: number; width: number; height: number } | null) => {
      adapter.reportTabBarRect?.(rect);
    },
    [adapter]
  );

  useEffect(() => {
    if (!windowMergePayload) return undefined;
    let cancelled = false;
    const { payload, sourceWasPrimary } = windowMergePayload;
    void (async () => {
      const documents = new Map((documentsQuery.data ?? []).map((item) => [item.id, item]));
      for (const tab of payload.tabs) {
        if (documents.has(tab.documentId)) continue;
        try {
          documents.set(tab.documentId, await api.getDocument(tab.documentId));
        } catch {
          // 文献已被删除：跳过该页签，不影响其它页签合并。
        }
      }
      if (cancelled) return;
      const sourceGroupIds = new Set(payload.groups.map((group) => group.id));
      setTabGroups((current) => {
        const seen = new Set(current.map((group) => group.id));
        const next = [...current];
        for (const group of payload.groups) {
          if (seen.has(group.id)) continue;
          seen.add(group.id);
          next.push(group);
        }
        return next;
      });
      setReaderTabs((current) => {
        const next = [...current];
        for (const tab of payload.tabs) {
          const document = documents.get(tab.documentId);
          if (!document) continue;
          const index = next.findIndex((item) => item.id === document.id);
          const groupId =
            tab.groupId && sourceGroupIds.has(tab.groupId) ? tab.groupId : null;
          if (index >= 0) {
            if (groupId) next[index] = { ...next[index]!, groupId };
          } else {
            next.push({
              id: document.id,
              document,
              ...(groupId ? { groupId } : {})
            });
          }
        }
        return next;
      });
      // 主窗口把整扇窗口并进来：接收窗口升级成「相当于主窗口」，页签需要持久化。
      if (sourceWasPrimary) setPersistTabsInSettings(true);
      const activeDocument = payload.activeId ? documents.get(payload.activeId) : null;
      if (activeDocument) setSelected({ document: activeDocument });
      setWindowMergePayload(null);
      adapter.applyWindowMerge?.();
    })();
    return () => {
      cancelled = true;
    };
  }, [windowMergePayload]);

  useEffect(() => {
    if (!incomingTabId) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const document =
          documentsQuery.data?.find((item) => item.id === incomingTabId) ??
          (await api.getDocument(incomingTabId));
        if (cancelled) return;
        setSelected({ document });
        void queryClient.invalidateQueries({ queryKey: ['documents'] });
      } catch {
        // 目标文献可能已被删除：静默忽略，不弹错打断对照阅读。
      } finally {
        if (!cancelled) setIncomingTabId(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, documentsQuery.data, incomingTabId, queryClient]);


  // 把「设置 → 界面字号」接通到 CSS 变量：--kr-fs-scale（相对设计基准 14px 的缩放比）。
  useEffect(() => {
    const rootEl = document.documentElement;
    const readSize = (value: unknown, fallback: number): number => {
      const parsed = Number.parseInt(String(value ?? ''), 10);
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    const uiSize = Math.min(18, Math.max(12, readSize(settingsQuery.data?.['ui.fontSize'], 14)));
    const answerSize = Math.min(
      22,
      Math.max(13, readSize(settingsQuery.data?.['ui.answerFontSize'], 16))
    );
    rootEl.style.setProperty('--kr-fs-scale', String(uiSize / 14));
    rootEl.style.setProperty('--kr-user-answer-size', `${answerSize}px`);
    window.dispatchEvent(new Event('studianda:type-settings'));
  }, [settingsQuery.data]);

  const [assetIndexAck, setAssetIndexAck] = useState(() => {
    try {
      return window.localStorage.getItem(ASSET_INDEX_ACK_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const showAssetIndexNotice = shouldShowAssetIndexNotice(
    settingsQuery.data,
    assetIndexAck
  );
  const assetIndexFiles = Number(settingsQuery.data?.['note_assets.indexed_files'] ?? '0');
  const assetIndexRefs = Number(settingsQuery.data?.['note_assets.indexed_refs'] ?? '0');
  const dismissAssetIndexNotice = (): void => {
    const indexedAt = settingsQuery.data?.['note_assets.indexed_at'] ?? '';
    try {
      window.localStorage.setItem(ASSET_INDEX_ACK_STORAGE_KEY, indexedAt);
    } catch {
      // 本地存储不可用时只关闭本次会话的提示。
    }
    setAssetIndexAck(indexedAt);
  };

  // 侧栏文件夹树（真实文件夹 + 未分类）。计数由服务端按未删除文献统计。
  const foldersQuery = useQuery({
    queryKey: ['folders'],
    queryFn: () => api.listFolders()
  });

  // 独立笔记：侧栏计数与独立笔记工作区共用。
  const standaloneNotesQuery = useQuery({
    queryKey: ['standalone-notes'],
    queryFn: () => api.listStandaloneNotes()
  });
  // 独立笔记回收站：按需加载。
  const [standaloneTrashOpen, setStandaloneTrashOpen] = useState(false);
  const standaloneTrashQuery = useQuery({
    queryKey: ['standalone-notes', 'trash'],
    queryFn: () => api.listStandaloneNotes(true),
    enabled: standaloneTrashOpen
  });

  // 项目列表：独立笔记/灵感的「关联项目」选择与项目页共用。
  const projectsQuery = useQuery({
    queryKey: ['projects', false],
    queryFn: () => api.listProjects(false)
  });

  // 快捷键：记录灵感（默认 Ctrl+Shift+N，可在「设置 → 阅读显示」里改）。
  // 输入框 / 设置弹窗内不触发；用 ref 存最新键位，避免每次改设置都重挂监听。
  const captureIdeaShortcut = settingsQuery.data?.['shortcut.captureIdea'] || 'Ctrl+Shift+N';
  const captureIdeaShortcutRef = useRef(captureIdeaShortcut);
  captureIdeaShortcutRef.current = captureIdeaShortcut;
  useEffect(() => {
    return onHostKeyDown((event) => {
      if (!matchesShortcut(event, captureIdeaShortcutRef.current)) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (window.document.querySelector('.kr-settings-backdrop')) return;
      event.preventDefault();
      openIdeaCapture();
    });
  }, [openIdeaCapture]);

  // 独立笔记文件夹与标签（含空文件夹）。
  const noteFoldersQuery = useQuery({
    queryKey: ['note-folders'],
    queryFn: () => api.listNoteFolders()
  });
  const noteTagsQuery = useQuery({
    queryKey: ['note-tags'],
    queryFn: () => api.listNoteTags()
  });

  // 笔记域实时刷新：不比较 revision，任何一条事件都当作“可能已变化”，
  // 250ms 内合并成一次缓存失效。这样 EventSource 重连、Core 重启都不需要额外状态。
  useEffect(() => {
    if (!api.subscribeNotesChanges) return;
    let timer: number | null = null;
    const scheduleRefresh = (): void => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
        void queryClient.invalidateQueries({ queryKey: ['notes'] });
        void queryClient.invalidateQueries({ queryKey: ['ideas'] });
        void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
        void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
        void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
        void queryClient.invalidateQueries({ queryKey: ['reference-graph'] });
      }, 250);
    };
    const unsubscribe = api.subscribeNotesChanges(() => scheduleRefresh());
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      unsubscribe();
    };
  }, [api, queryClient]);

  // 全库引用关系图：默认 all 全量模式，一次返回全部节点+全部边（A 与 B/C/D 的关系边一次画全，
  // 不再有「D 在别的页只显示 stub」的问题）；只有全库超过服务端硬上限、hasMore=true 时，
  // 类型筛选/关键字/分页才改走服务端兜底（见 ReferenceGraphView 的 serverSideFilter）。
  const referenceGraphQuery = useQuery({
    queryKey: [
      'reference-graph',
      referenceGraphOffset,
      referenceGraphKinds.join(','),
      referenceGraphSearch
    ],
    queryFn: () =>
      api.getReferenceGraph({
        all: true,
        limit: REFERENCE_GRAPH_PAGE_SIZE,
        offset: referenceGraphOffset,
        kinds: referenceGraphKinds,
        search: referenceGraphSearch
      }),
    enabled: showReferenceGraph,
    placeholderData: keepPreviousData
  });

  // 极端情况：库从「超过全量硬上限」缩小到上限以内后，清掉残留的服务端筛选，
  // 让全量 + 客户端过滤重新接管（否则再勾选别的类型会因为数据已被服务端筛掉而看不到）。
  useEffect(() => {
    const data = referenceGraphQuery.data;
    if (!data) return;
    const counts = data.kindCounts;
    const fullTotal = counts
      ? counts.document + counts.note + counts.annotation + counts.writing
      : data.totalNodes;
    const allNodeLimit = data.allNodeLimit ?? REFERENCE_GRAPH_ALL_NODE_LIMIT;
    if (fullTotal > allNodeLimit) return;
    if (referenceGraphKinds.length === 0 && !referenceGraphSearch) return;
    setReferenceGraphKinds([]);
    setReferenceGraphSearch('');
    setReferenceGraphOffset(0);
  }, [referenceGraphQuery.data, referenceGraphKinds.length, referenceGraphSearch]);


  // 文献库的检索只回答"哪些文献命中"：命中段落不再单独成栏展示，
  // 而是直接过滤下方的文献列表，避免出现一个和列表割裂的"搜索结果栏"。
  // 回收站/Zotero 页不提供检索（检索索引只覆盖在用文献），搜索栏随视图隐藏。
  const searchActive =
    !showDashboard &&
    !showTrash &&
    !showZotero &&
    !showStandaloneNotes &&
    !showIdeas &&
    !showProjects &&
    deferredSearch.length > 0 &&
    // 项目检索只匹配正文，上方类型筛选不参与：项目模式下不需要「至少一种类型」。
    (scopeMode === 'project' || searchKinds.length > 0);
  // 统一走本地词法检索（library-search）：项目范围只是在命中结果上再按项目成员过滤。
  const searchQuery = useQuery({
    queryKey: ['library-search-documents', deferredSearch, searchKinds.join(',')],
    enabled: searchActive,
    placeholderData: keepPreviousData,
    queryFn: () => api.searchLibraryDocuments(deferredSearch, searchKinds)
  });

  const availableTags = [
    ...new Set((documentsQuery.data ?? []).flatMap((document) => document.tags))
  ].sort();
  const availableTagsKey = availableTags.join('\u0000');
  // 默认排序 = manual（拖拽顺序）；其它排序只是浏览排序，不改 manualOrder。
  const [sortMode, setSortMode] = useState<LibrarySort>(readLibrarySort);
  const [libraryView, setLibraryView] = useState<LibraryView>(readLibraryView);
  const [tagFilter, setTagFilter] = useState('');
  // 标签只在仍有未删除文献/笔记时存在：最后一次删除后，筛选状态要跟着失效的标签一起清掉。
  useEffect(() => {
    if (tagFilter && !availableTags.includes(tagFilter)) setTagFilter('');
  }, [availableTagsKey, tagFilter]);
  const [libraryNotice, setLibraryNotice] = useState('');
  // ---------------------------------------------------------------------------
  // 检索范围：按项目（复用项目页的 listProjects / listProjectDocuments 查询键）
  // ---------------------------------------------------------------------------
  const searchProjectsQuery = useQuery({
    queryKey: ['projects', false],
    queryFn: () => api.listProjects(false)
  });
  const searchProjects = searchProjectsQuery.data ?? [];
  const {
    project: searchProject,
    active: searchProjectActive,
    empty: searchProjectEmpty
  } = resolveSearchProject(searchProjects, scopeMode, searchProjectId);
  // 项目成员（空项目不发请求）：有搜索词时以检索命中为准，没搜索词时用它把列表收窄到项目内。
  // 先等 listProjects 回来（documentCount 已知）再决定要不要读成员，空项目一个请求都不发。
  const projectScopeDocumentsQuery = useQuery({
    queryKey: ['project-documents', searchProjectId],
    queryFn: () => api.listProjectDocuments(searchProjectId),
    enabled: searchProjectActive && !searchProjectEmpty && searchProjectsQuery.isSuccess
  });
  const projectScopeDocumentIds = useMemo(
    () => new Set((projectScopeDocumentsQuery.data ?? []).map((document) => document.id)),
    [projectScopeDocumentsQuery.data]
  );
  const searchMatchedIds = useMemo(() => new Set(searchQuery.data ?? []), [searchQuery.data]);
  // 已选项目被归档/删除（不再出现在「未归档项目」清单里）：降级回全部文献，绝不静默带一个 404 的 id。
  const searchProjectsRevision = searchProjectsQuery.data;
  useEffect(() => {
    if (scopeMode !== 'project' || searchProjectId === '') return;
    if (!searchProjectsRevision) return;
    if (searchProjectsRevision.some((project) => project.id === searchProjectId)) return;
    setScopeMode('all');
    setSearchProjectId('');
    setLibraryNotice('所选项目已不可用（可能已删除或已归档），检索范围已切回全部文献。');
  }, [scopeMode, searchProjectId, searchProjectsRevision]);
  useEffect(() => {
    try {
      window.localStorage.setItem(LIBRARY_SORT_STORAGE_KEY, sortMode);
    } catch {
      // 本地存储不可用时只保留本次会话
    }
  }, [sortMode]);
  useEffect(() => {
    try {
      window.localStorage.setItem(LIBRARY_VIEW_STORAGE_KEY, libraryView);
    } catch {
      // 本地存储不可用时只保留本次会话
    }
  }, [libraryView]);
  // 检索生效时，下方列表只保留命中文献；"范围"（指定文献/标签/项目）在命中集上再收窄。
  const searchScopeReady = resolveSearchScopeReady({
    mode: scopeMode,
    documents: scopeDocuments,
    tags: scopeTags,
    projectId: searchProjectId
  });
  const allDocuments = documentsQuery.data ?? [];
  const folders = foldersQuery.data?.folders ?? [];
  const unfiledTotal = foldersQuery.data?.unfiled.counts.total ?? null;

  // 文献集合每变一次（导入、移入回收站、恢复、彻底删除、改文件夹）就刷新侧栏文件夹计数。
  // 只在 documents 真正更新后触发，文件夹自身的刷新不会反过来改 documents，不会成环。
  const documentsRevision = documentsQuery.dataUpdatedAt;
  useEffect(() => {
    if (!documentsRevision) return;
    void queryClient.invalidateQueries({ queryKey: ['folders'] });
    // 文献集合变化（导入、删除、归组、解散）后「疑似同一著作」候选也会变，跟着一起失效。
    void queryClient.invalidateQueries({ queryKey: ['work-suggestions'] });
  }, [documentsRevision, queryClient]);

  // 文件夹只收窄「文献库」的列表；回收站/Zotero 保持各自口径（回收站按分栏筛选，不按文件夹）。
  const folderScopedDocuments =
    showTrash || showZotero || folderId === null
      ? allDocuments
      : allDocuments.filter((document) => (document.folderId ?? '') === folderId);
  const folderNames = Object.fromEntries(folders.map((folder) => [folder.id, folder.name]));
  const activeFolderName =
    folderId === null
      ? null
      : folderId === ''
        ? '未分类'
        : (folders.find((folder) => folder.id === folderId)?.name ?? '文件夹');

  // 文件夹被删掉后（例如在别的窗口删除）不要让列表停在空文件夹上。
  useEffect(() => {
    if (folderId === null || folderId === '') return;
    if (foldersQuery.isSuccess && !folders.some((folder) => folder.id === folderId)) {
      setFolderId(null);
    }
  }, [folderId, folders, foldersQuery.isSuccess]);

  // 搜索 / 标签筛选之后的文献：分栏数量、类型下拉都以这个范围为准，保证数字与列表一致。
  const filteredDocuments = folderScopedDocuments
    // 按项目：没输入搜索词时列表就是「项目里的文献」；空项目不显示任何文献（范围不泄漏到全库）。
    .filter((document) => {
      if (!searchProjectActive) return true;
      if (searchProjectEmpty) return false;
      if (searchActive) return true;
      return projectScopeDocumentIds.has(document.id);
    })
    .filter((document) => !searchActive || searchMatchedIds.has(document.id))
    .filter((document) => {
      if (searchProjectActive) return true; // 项目范围已经收窄过，不再叠加手选文献/标签
      if (!searchActive || scopeMode === 'all' || !searchScopeReady) return true;
      if (scopeMode === 'documents') return scopeDocuments.includes(document.id);
      if (scopeMode === 'tags') return document.tags.some((tag) => scopeTags.includes(tag));
      return true;
    })
    .filter((document) => !tagFilter || document.tags.includes(tagFilter));

  const categoryCounts: DocumentCategoryCounts = {
    total: filteredDocuments.length,
    book: 0,
    paper: 0,
    other: 0,
    unknown: 0
  };
  for (const document of filteredDocuments) categoryCounts[documentCategory(document)] += 1;

  // 先按分栏收窄，再算类型下拉：下拉里只出现当前分栏里真实存在的具体 Zotero 类型。
  const categoryScopedDocuments = filteredDocuments.filter((document) => {
    if (categoryFilter === 'all') return true;
    const category = documentCategory(document);
    if (categoryFilter === 'other') return category === 'other' || category === 'unknown';
    return category === categoryFilter;
  });
  const typeCounts = new Map<string, number>();
  for (const document of categoryScopedDocuments) {
    const value = (document.docType ?? '').trim();
    if (value) typeCounts.set(value, (typeCounts.get(value) ?? 0) + 1);
  }
  const typeOrder = new Map(
    DOCUMENT_TYPE_OPTIONS.map((option, index) => [option.value, index])
  );
  const typeOptions: LibraryTypeFilterOption[] = [...typeCounts.entries()]
    .map(([value, count]) => ({ value, label: documentTypeLabel(value), count }))
    .sort((left, right) => {
      const leftOrder = typeOrder.get(left.value) ?? Number.MAX_SAFE_INTEGER;
      const rightOrder = typeOrder.get(right.value) ?? Number.MAX_SAFE_INTEGER;
      return leftOrder - rightOrder || right.count - left.count;
    });
  // 派生一个"当前范围内有效"的类型：切换文件夹/分栏的那一刻列表不会闪成空结果。
  const activeTypeFilter = typeOptions.some((option) => option.value === typeFilter)
    ? typeFilter
    : '';
  useEffect(() => {
    // 切换文件夹 / 分栏 / 搜索后，原先选中的类型可能已不在当前范围里，回退到「全部类型」。
    if (typeFilter && !activeTypeFilter) setTypeFilter('');
  }, [typeFilter, activeTypeFilter]);

  const visibleDocuments = categoryScopedDocuments
    .filter((document) => !activeTypeFilter || (document.docType ?? '').trim() === activeTypeFilter)
    .sort((left, right) => {
      if (sortMode === 'manual') {
        // 默认排序：manualOrder 升序；没有 manualOrder 的旧数据排到后面并按导入时间稳定排序。
        const leftOrder =
          typeof left.manualOrder === 'number' && Number.isFinite(left.manualOrder)
            ? left.manualOrder
            : null;
        const rightOrder =
          typeof right.manualOrder === 'number' && Number.isFinite(right.manualOrder)
            ? right.manualOrder
            : null;
        if (leftOrder !== null && rightOrder !== null && leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
        if (leftOrder !== null && rightOrder === null) return -1;
        if (leftOrder === null && rightOrder !== null) return 1;
        const byCreated = left.created.localeCompare(right.created);
        return byCreated !== 0 ? byCreated : left.id.localeCompare(right.id);
      }
      if (sortMode === 'title') return left.name.localeCompare(right.name, 'zh-CN');
      if (sortMode === 'author') return left.author.localeCompare(right.author, 'zh-CN');
      if (sortMode === 'pages') return right.pages - left.pages;
      if (sortMode === 'progress') {
        const leftRatio = left.pages > 0 ? left.currentPage / left.pages : 0;
        const rightRatio = right.pages > 0 ? right.currentPage / right.pages : 0;
        return rightRatio - leftRatio;
      }
      return right.created.localeCompare(left.created);
    });

  // 文件夹自身的计数（不随搜索变化）：工作台标题下方显示口径。
  const folderScopeCounts: DocumentCategoryCounts = {
    total: folderScopedDocuments.length,
    book: 0,
    paper: 0,
    other: 0,
    unknown: 0
  };
  for (const document of folderScopedDocuments) {
    folderScopeCounts[documentCategory(document)] += 1;
  }

  // 附件缺失的文献：卡片仍保留（索引/批注/笔记都在），但要在列表上方显式提示并可重新连接。
  const missingDocuments = (documentsQuery.data ?? []).filter(
    (document) => document.missing_file === true
  );

  // ---- 导入任务（后台解析 + 进度轮询 + 取消） ----
  const [importJob, setImportJob] = useState<ImportJobRecord | null>(null);
  const importActive =
    importJob != null && ['queued', 'running', 'cancelling'].includes(importJob.state);
  const importElapsed = useElapsedSeconds(importActive);
  type ImportSource = { path: string } | { file: File };
  const importRetryRef = useRef<{
    source: ImportSource;
    confirmLarge: boolean;
    confirmDuplicate: boolean;
    /** 本次重试是否按「同一著作的新版本」导入（归组）；只有用户选「新版本」才为 true。 */
    groupAsVersion: boolean;
  } | null>(null);

  /**
   * 导入查重三选一：用应用内弹窗而不是 appDialogs.confirm。
   * `groupAsVersion` 不在查重确认时默认开启——分组改变文献库结构，必须用户明确选择。
   */
  const [duplicateChoice, setDuplicateChoice] = useState<{
    candidates: ImportDuplicateCandidate[];
    resolve: (choice: ImportDuplicateChoice) => void;
  } | null>(null);
  const askDuplicateChoice = useCallback(
    (candidates: ImportDuplicateCandidate[]): Promise<ImportDuplicateChoice> =>
      new Promise((resolve) => setDuplicateChoice({ candidates, resolve })),
    []
  );

  const importStageLabel = (stage: string): string =>
    ({
      queued: '排队中',
      reading: '读取文件',
      hashing: '校验文件',
      parsing: '解析 PDF',
      writing: '写入索引',
      cancelling: '正在取消',
      done: '完成',
      cancelled: '已取消'
    })[stage] ?? stage;

  /**
   * 导入来源统一入口：桌面壳给本机路径，DSH/Web 宿主给 File。
   * 两条分支都走同一个后台导入任务与进度/取消界面。
   */
  const startImportSource = async (
    source: ImportSource,
    confirmLarge: boolean,
    confirmDuplicate: boolean,
    groupAsVersion = false
  ): Promise<void> => {
    importRetryRef.current = { source, confirmLarge, confirmDuplicate, groupAsVersion };
    try {
      const { jobId } =
        'file' in source
          ? await api.startDocumentUpload(
              source.file,
              source.file.name || '未命名.pdf',
              confirmLarge,
              confirmDuplicate,
              groupAsVersion
            )
          : await api.startDocumentImport(
              source.path,
              confirmLarge,
              confirmDuplicate,
              groupAsVersion
            );
      setLibraryNotice('');
      setImportJob({
        id: jobId,
        state: 'queued',
        progress: 0,
        stage: 'queued',
        startedAt: new Date().toISOString()
      });
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409) {
        if (error.code === API_ERROR_CODES.confirmationRequired) {
          if (appDialogs.confirm(error.message)) {
            await startImportSource(source, true, confirmDuplicate, groupAsVersion);
          }
          return;
        }
        if (error.code === API_ERROR_CODES.duplicateRequired) {
          void handleImportFailure({
            code: error.code,
            message: error.message,
            details: error.details
          });
          return;
        }
      }
      setLibraryNotice(`导入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const startImportPath = (
    path: string,
    confirmLarge: boolean,
    confirmDuplicate: boolean
  ): Promise<void> => startImportSource({ path }, confirmLarge, confirmDuplicate);

  const startImportFile = (
    file: File,
    confirmLarge: boolean,
    confirmDuplicate: boolean
  ): Promise<void> => startImportSource({ file }, confirmLarge, confirmDuplicate);

  const handleImportFailure = async (error: {
    code?: string;
    message: string;
    details?: unknown;
  }): Promise<void> => {
    if (error.code === API_ERROR_CODES.duplicateRequired) {
      const details = error.details as
        | {
            candidates?: Array<{
              id: string;
              name: string;
              author?: string;
              publication?: string;
              reasons?: string[];
            }>;
            canOverride?: boolean;
          }
        | undefined;
      const candidates = details?.candidates ?? [];
      const lines = candidates.map(
        (candidate) =>
          `《${candidate.name}》${candidate.author ? ` · ${candidate.author}` : ''}（${(
            candidate.reasons ?? []
          ).join('、')}）`
      );
      if (details?.canOverride) {
        // canOverride = 题录相似但文件不同：让用户选「新版本（归组）」还是「独立文献」。
        // 分组改变文献库结构，绝不默认替用户决定。
        const choice = await askDuplicateChoice(candidates);
        if (choice === 'cancel') return;
        const retry = importRetryRef.current;
        if (retry) {
          await startImportSource(
            retry.source,
            retry.confirmLarge,
            true,
            choice === 'version'
          );
        }
        return;
      }
      if (
        candidates[0] &&
        appDialogs.confirm(`文献库中已有同一文件：\n\n${lines.join('\n')}\n\n打开已有文献？`)
      ) {
        void api
          .getDocument(candidates[0].id)
          .then((document) => setSelected({ document }))
          .catch(() => undefined);
        return;
      }
      setLibraryNotice(error.message);
      return;
    }
    setLibraryNotice(`导入失败：${error.message}`);
  };

  const finishImportJob = (job: ImportJobRecord): void => {
    setImportJob(null);
    if (job.state === 'done') {
      // 导入完成后若正停在回收站，回到文献库列表查看新文献（其它视图保持不动）。
      setWorkspaceView((current) => (current === 'trash' ? 'library' : current));
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['search'] });
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      setLibraryNotice(
        `已导入《${job.documentName ?? '文献'}》${job.pages ? `（${job.pages} 页）` : ''}。`
      );
      if (job.documentId) {
        void api
          .getDocument(job.documentId)
          .then((document) => {
            setSelected({ document });
            // 作为同一著作的新版本导入时，提示实际归入的分组与主版本，
            // 避免用户以为库里多了一份重复文献。
            const workId = (document.workId ?? '').trim();
            if (!workId || (document.workDocumentCount ?? 0) < 2) return;
            void api
              .getWork(workId)
              .then((work) => {
                const primary = work.documents.find(
                  (item) => item.id === work.primaryDocumentId
                );
                setLibraryNotice(
                  `已作为《${primary?.name ?? document.name}》的新版本导入，已归入同一著作分组。`
                );
              })
              .catch(() => {
                // 分组详情读取失败时保留上面的通用导入提示。
              });
          })
          .catch(() => undefined);
      }
      return;
    }
    if (job.state === 'cancelled') {
      setLibraryNotice('导入已取消。');
      return;
    }
    void handleImportFailure(job.error ?? { message: '导入失败' });
  };

  // 轮询任务：只在 queued/running/cancelling 时继续；终态只处理一次。
  useEffect(() => {
    if (!importJob || !importActive) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next = await api.getDocumentImportJob(importJob.id);
          if (cancelled) return;
          if (next.state === 'done' || next.state === 'failed' || next.state === 'cancelled') {
            finishImportJob(next);
          } else {
            setImportJob(next);
          }
        } catch (error) {
          if (cancelled) return;
          setImportJob(null);
          setLibraryNotice(
            `导入任务状态读取失败：${error instanceof Error ? error.message : String(error)}`
          );
        }
      })();
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [importJob, importActive]);

  const startImport = async (): Promise<void> => {
    if (adapter.pickPdfFile) {
      const file = await adapter.pickPdfFile();
      if (!file) return;
      await startImportFile(file, false, false);
      return;
    }
    const path = await adapter.pickPdf();
    if (!path) return;
    await startImportPath(path, false, false);
  };

  const cancelImport = async (): Promise<void> => {
    if (!importJob) return;
    try {
      const next = await api.cancelDocumentImport(importJob.id);
      setImportJob(next);
    } catch (error) {
      setLibraryNotice(
        `取消导入失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  const deleteMutation = useMutation({
    mutationFn: (document: DocumentSummary) => api.deleteDocument(document.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      // 文献笔记随文献进入回收站：笔记标签列表也要同步（没有剩余笔记的标签自动消失）。
      void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
    }
  });

  const restoreMutation = useMutation({
    mutationFn: (document: DocumentSummary) => api.restoreDocument(document.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
    }
  });

  const purgeMutation = useMutation({
    mutationFn: (document: DocumentSummary) => api.purgeDocument(document.id, document.name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
    }
  });

  const renameMutation = useMutation({
    mutationFn: (input: { id: string; name: string }) =>
      api.updateDocument(input.id, { name: input.name }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    }
  });

  const authorMutation = useMutation({
    mutationFn: (input: { id: string; author: string }) =>
      api.setDocumentAuthor(input.id, input.author),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    }
  });

  const tagsMutation = useMutation({
    mutationFn: (input: { id: string; tags: string[] }) =>
      api.setDocumentTags(input.id, input.tags),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    }
  });

  // ---- 文件夹：单层、单归属；`id === ''` 的「未分类」是虚拟集合，不落库 ----
  const createFolderMutation = useMutation({
    mutationFn: (name: string) => api.createFolder(name),
    onSuccess: (folder) => {
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      setFolderDialog(null);
      setFolderDialogError('');
      setFolderNotice(`已新建文件夹「${folder.name}」。`);
    },
    onError: (error: Error) => setFolderDialogError(error.message)
  });

  const renameFolderMutation = useMutation({
    mutationFn: (input: { id: string; name: string }) =>
      api.renameFolder(input.id, input.name),
    onSuccess: (folder) => {
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      setFolderDialog(null);
      setFolderDialogError('');
      setFolderNotice(`文件夹已重命名为「${folder.name}」。`);
    },
    onError: (error: Error) => setFolderDialogError(error.message)
  });

  const deleteFolderMutation = useMutation({
    mutationFn: (folder: FolderSummary) => api.deleteFolder(folder.id),
    onSuccess: (result, folder) => {
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      // 删除后其中文献出现在「未分类」：如果正停在该文件夹，直接带用户过去。
      if (folderId === folder.id) setFolderId('');
      setFolderNotice(
        `已删除文件夹「${folder.name}」，${result.movedDocuments} 篇文献已移到「未分类」（文献本身没有删除）。`
      );
    },
    onError: (error: Error) => appDialogs.alert(`删除文件夹失败：${error.message}`)
  });

  // 「编辑分类」：一次改文献类型与所属文件夹，保存后同时刷新文献库与文件夹计数。
  const classifyMutation = useMutation({
    mutationFn: (input: { id: string; docType: string; folderId: string }) =>
      api.updateDocument(input.id, { docType: input.docType, folderId: input.folderId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      setClassifyEdit(null);
      setClassifyError('');
    },
    onError: (error: Error) => setClassifyError(error.message)
  });

  // 阅读页「文献信息」：题录（含责任者）/类型/文件夹走 PATCH，标签走专用接口
  // （只在确实改动时才多发请求）。接口按顺序执行，失败时停在下错的字段并在弹窗里如实报错。
  const documentInfoMutation = useMutation({
    mutationFn: async (input: { document: DocumentSummary; draft: DocumentInfoDraft }) => {
      let updated = await api.updateDocument(input.document.id, {
        name: input.draft.name,
        // 责任者总是随题录一起提交：服务端以 creators 为准并同步 author 展示文本
        // （见 documents.updateDocument），所以不再单独调用 setDocumentAuthor——
        // 少一次请求，也不会出现 creators 与 author 短暂不一致的中间态。
        creators: input.draft.creators,
        language: input.draft.language,
        year: input.draft.year,
        volume: input.draft.volume,
        issue: input.draft.issue,
        pageRange: input.draft.pageRange,
        publication: input.draft.publication,
        publisherPlace: input.draft.publisherPlace,
        doi: input.draft.doi,
        // 版本标注（schema_version 39）：空串表示未标注，与题录一起保存。
        versionLabel: input.draft.versionLabel,
        docType: input.draft.docType,
        folderId: input.draft.folderId
      });
      const tagsChanged =
        input.draft.tags.length !== input.document.tags.length ||
        input.draft.tags.some((tag, index) => tag !== input.document.tags[index]);
      if (tagsChanged) {
        const saved = await api.setDocumentTags(input.document.id, input.draft.tags);
        updated = { ...updated, tags: saved.tags };
      }
      return updated;
    },
    onSuccess: (updated) => {
      setDocumentInfo(null);
      setDocumentInfoError('');
      // 阅读页用的是选中文献的快照：保存后立刻替换，标题/标签不必等列表重新拉取。
      setSelected((current) =>
        current && current.document.id === updated.id
          ? { ...current, document: { ...current.document, ...updated } }
          : current
      );
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      void queryClient.invalidateQueries({ queryKey: ['document', updated.id] });
    },
    onError: (error: Error, input) => {
      setDocumentInfoError(`保存失败：${error.message}（可再次保存重试）`);
      // 多个接口顺序执行：失败前可能已有字段落库。刷新文献库并回读本文献，
      // 让界面显示的是库里真实的字段，而不是弹窗里的草稿。
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      void api
        .getDocument(input.document.id)
        .then((latest) => {
          setSelected((current) =>
            current && current.document.id === latest.id
              ? { ...current, document: { ...current.document, ...latest } }
              : current
          );
        })
        .catch(() => {
          // 文献已被删除或读不到时保持现有快照，下一次打开文献库会重新拉取。
        });
    }
  });

  /**
   * 著作分组操作（schema_version 39）：建组 / 换主版本 / 移出成员 / 解散。
   *
   * 只改 works 关系，不动题录、批注与译文；成功后刷新文献库并回读当前文献，
   * 让弹窗里的「同一著作」区块立即拿到最新的 workId / workPrimary / 成员数。
   */
  type WorkMutationAction =
    | { kind: 'create'; documentIds: string[]; primaryDocumentId?: string }
    | { kind: 'setPrimary'; workId: string; documentId: string }
    | { kind: 'remove'; workId: string; documentId: string }
    | { kind: 'dissolve'; workId: string };

  const workMutation = useMutation({
    mutationFn: async (action: WorkMutationAction): Promise<void> => {
      if (action.kind === 'create') {
        await api.createWork({
          documentIds: action.documentIds,
          primaryDocumentId: action.primaryDocumentId
        });
        return;
      }
      if (action.kind === 'setPrimary') {
        await api.setWorkPrimary(action.workId, action.documentId);
        return;
      }
      if (action.kind === 'remove') {
        await api.removeWorkDocument(action.workId, action.documentId);
        return;
      }
      await api.dissolveWork(action.workId);
    },
    onSuccess: (_result, action) => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      // 优先回读弹窗里正在编辑的文献；弹窗已关闭时按动作目标回读，保证阅读页快照不过期。
      const refreshId =
        documentInfo?.id ??
        (action.kind === 'create'
          ? action.documentIds[0]
          : action.kind === 'dissolve'
            ? undefined
            : action.documentId);
      if (!refreshId) return;
      void api
        .getDocument(refreshId)
        .then((latest) => {
          setDocumentInfo((current) =>
            current && current.id === latest.id ? latest : current
          );
          setSelected((current) =>
            current && current.document.id === latest.id
              ? { ...current, document: { ...current.document, ...latest } }
              : current
          );
        })
        .catch(() => {
          // 读不到时保持现有快照；文献库列表已刷新，下次打开会重新拉取。
        });
    },
    onError: (error: Error, action) => {
      const label =
        action.kind === 'create'
          ? '合并为同一著作'
          : action.kind === 'setPrimary'
            ? '设为主版本'
            : action.kind === 'remove'
              ? '移出该著作'
              : '解散分组';
      appDialogs.alert(`${label}失败：${error.message}`);
    }
  });

  /**
   * 「疑似同一著作」建议处理（P2）：合并为同一著作 / 忽略。
   *
   * 合并只建立 works 关系（主版本取弹窗列表第一条），不改题录、批注与译文；
   * 忽略按建议 key 持久化，不再重复提示。成功后刷新列表，并让弹窗里的该组消失。
   */
  type WorkSuggestionAction =
    | { kind: 'merge'; suggestion: WorkSuggestion }
    | { kind: 'dismiss'; suggestion: WorkSuggestion };

  const workSuggestionMutation = useMutation({
    mutationFn: async (action: WorkSuggestionAction): Promise<void> => {
      if (action.kind === 'dismiss') {
        await api.dismissWorkSuggestion(action.suggestion.key);
        return;
      }
      const primary = action.suggestion.documents[0];
      if (!primary) throw new Error('建议里没有可合并的文献');
      await api.createWork({
        documentIds: action.suggestion.documents.map((document) => document.id),
        primaryDocumentId: primary.id
      });
    },
    onSuccess: (_result, action) => {
      setHandledSuggestionKeys((current) =>
        current.includes(action.suggestion.key)
          ? current
          : [...current, action.suggestion.key]
      );
      if (action.kind === 'merge') {
        void queryClient.invalidateQueries({ queryKey: ['documents'] });
      }
      void queryClient.invalidateQueries({ queryKey: ['work-suggestions'] });
    },
    onError: (error: Error, action) => {
      appDialogs.alert(
        `${action.kind === 'merge' ? '合并为同一著作' : '忽略建议'}失败：${error.message}`
      );
    }
  });

  /** 打开建议弹窗：清掉上一次的本地隐藏，服务端可能仍给出同一组（例如忽略失败后重试）。 */
  const openWorkSuggestions = (): void => {
    setHandledSuggestionKeys([]);
    setWorkSuggestionsOpen(true);
  };

  // 处理完最后一组后自动关闭；打开时列表本来就是空时保留「没有待处理的建议」。
  useEffect(() => {
    if (!workSuggestionsOpen) return;
    if (workSuggestionMutation.isPending) return;
    if (visibleWorkSuggestions.length > 0) return;
    if (handledSuggestionKeys.length === 0) return;
    setWorkSuggestionsOpen(false);
  }, [
    workSuggestionsOpen,
    workSuggestionMutation.isPending,
    visibleWorkSuggestions.length,
    handledSuggestionKeys.length
  ]);

  /**
   * 组行「拆分」：确认后解散同一著作分组。
   *
   * 只解除版本关联，不删除文献内容；成功后刷新文献库，并回读当前选中文献，
   * 避免阅读页快照里的 workId / workPrimary 仍指向已解散的分组。
   */
  const dissolveWorkFromList = (workId: string): void => {
    if (!workId) return;
    const confirmed = appDialogs.confirm(
      '解散「同一著作」分组？文献本身、题录、批注与译文都保留，只是不再并列为同一著作的版本。'
    );
    if (!confirmed) return;
    void api
      .dissolveWork(workId)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['documents'] });
        const selectedId = selected?.document.id;
        if (!selectedId) return;
        void api
          .getDocument(selectedId)
          .then((latest) => {
            setSelected((current) =>
              current && current.document.id === latest.id
                ? { ...current, document: { ...current.document, ...latest } }
                : current
            );
          })
          .catch(() => {
            // 读不到时保持现有快照；文献库列表已刷新，下次打开会重新拉取。
          });
      })
      .catch((error: Error) => appDialogs.alert(`解散分组失败：${error.message}`));
  };

  // 默认排序拖拽：按当前显示顺序里的邻居调用 moveDocument；其它排序不触碰 manualOrder。
  const moveDocumentMutation = useMutation({
    mutationFn: (input: { id: string } & DocumentReorderTarget) =>
      api.moveDocument(input.id, { beforeId: input.beforeId, afterId: input.afterId }),
    onSuccess: () => {
      setLibraryNotice('');
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (error: Error) => setLibraryNotice(`调整顺序失败：${error.message}`)
  });

  // 独立笔记（不依附文献）：新建 / 保存 / 删除。
  const createStandaloneNoteMutation = useMutation({
    mutationFn: (content: string) => api.createStandaloneNote(content),
    onSuccess: (note) => {
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
      setStandaloneNoteId(note.id);
    },
    onError: (error: Error) => appDialogs.alert(`新建独立笔记失败：${error.message}`)
  });

  const updateStandaloneNoteMutation = useMutation({
    mutationFn: (input: { id: string; content: string }) =>
      api.updateNote(input.id, { page: 0, content: input.content }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
    },
    onError: (error: Error) => appDialogs.alert(`保存独立笔记失败：${error.message}`)
  });

  const invalidateNoteLibrary = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
    void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
    void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
    void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
  };

  interface NoteCacheSnapshot {
    active?: NoteRecord[];
    trash?: NoteRecord[];
    folders?: NoteFolderRecord[];
    tags?: string[];
  }

  const snapshotNoteCaches = (): NoteCacheSnapshot => ({
    active: queryClient.getQueryData<NoteRecord[]>(['standalone-notes']),
    trash: queryClient.getQueryData<NoteRecord[]>(['standalone-notes', 'trash']),
    folders: queryClient.getQueryData<NoteFolderRecord[]>(['note-folders']),
    tags: queryClient.getQueryData<string[]>(['note-tags'])
  });

  const restoreNoteCaches = (snapshot: NoteCacheSnapshot | undefined): void => {
    if (!snapshot) return;
    if (snapshot.active) queryClient.setQueryData(['standalone-notes'], snapshot.active);
    if (snapshot.trash) queryClient.setQueryData(['standalone-notes', 'trash'], snapshot.trash);
    if (snapshot.folders) queryClient.setQueryData(['note-folders'], snapshot.folders);
    if (snapshot.tags) queryClient.setQueryData(['note-tags'], snapshot.tags);
  };

  const cancelNoteCaches = async (): Promise<void> => {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: ['standalone-notes'] }),
      queryClient.cancelQueries({ queryKey: ['note-folders'] }),
      queryClient.cancelQueries({ queryKey: ['note-tags'] })
    ]);
  };

  const updateNoteCaches = (updater: (note: NoteRecord) => NoteRecord): void => {
    for (const key of [['standalone-notes'], ['standalone-notes', 'trash']] as const) {
      queryClient.setQueryData<NoteRecord[]>(key, (current) =>
        (current ?? []).map(updater)
      );
    }
  };

  const updateFolderCaches = (
    updater: (folder: NoteFolderRecord) => NoteFolderRecord | null
  ): void => {
    queryClient.setQueryData<NoteFolderRecord[]>(['note-folders'], (current) =>
      (current ?? []).map(updater).filter((folder): folder is NoteFolderRecord => Boolean(folder))
    );
  };

  const updateTagCaches = (nextTags: string[]): void => {
    queryClient.setQueryData<string[]>(['note-tags'], (current) => {
      const set = new Set(current ?? []);
      for (const tag of nextTags) set.add(tag);
      return [...set].sort((left, right) => left.localeCompare(right, 'zh-Hans-CN'));
    });
  };

  const createNoteFolderMutation = useMutation({
    mutationFn: (path: string) => api.createNoteFolder(path),
    onMutate: async (path) => {
      await cancelNoteCaches();
      const snapshot = snapshotNoteCaches();
      queryClient.setQueryData<NoteFolderRecord[]>(['note-folders'], (current) => [
        ...(current ?? []).filter((folder) => folder.path !== path),
        { path, noteCount: 0, createdAt: new Date().toISOString() }
      ]);
      return snapshot;
    },
    onSuccess: (folder) => {
      setFolderNotice(`已新建文件夹「${folder.path}」。`);
    },
    onError: (error: Error, _path, context) => {
      restoreNoteCaches(context);
      appDialogs.alert(`新建文件夹失败：${error.message}`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
    }
  });

  const renameNoteFolderMutation = useMutation({
    mutationFn: (input: { from: string; to: string }) =>
      api.renameNoteFolder(input.from, input.to),
    onMutate: async (input) => {
      await cancelNoteCaches();
      const snapshot = snapshotNoteCaches();
      const folders = snapshot.folders ?? [];
      const fromFolder = folders.find((folder) => folder.path === input.from);
      const target = folders.find((folder) => folder.path === input.to);
      updateFolderCaches((folder) => {
        if (folder.path === input.from) {
          return target ? null : { ...folder, path: input.to };
        }
        if (folder.path.startsWith(`${input.from}/`)) {
          return { ...folder, path: input.to + folder.path.slice(input.from.length) };
        }
        if (target && folder.path === input.to) {
          return { ...folder, noteCount: folder.noteCount + (fromFolder?.noteCount ?? 0) };
        }
        return folder;
      });
      updateNoteCaches((note) => {
        const path = note.folderPath ?? '';
        if (path === input.from) return { ...note, folderPath: input.to };
        if (path.startsWith(`${input.from}/`)) {
          return { ...note, folderPath: input.to + path.slice(input.from.length) };
        }
        return note;
      });
      return snapshot;
    },
    onSuccess: (result) => {
      // 服务端返回规范快照：精确覆盖缓存，避免整片失效。
      if (result.folders) {
        queryClient.setQueryData(['note-folders'], result.folders);
      }
      if (result.notes) {
        const moved = new Map(result.notes.map((note) => [note.id, note.folderPath]));
        updateNoteCaches((note) =>
          moved.has(note.id) ? { ...note, folderPath: moved.get(note.id) ?? '' } : note
        );
      }
      const movedDeleted = result.movedDeletedNotes ?? 0;
      setFolderNotice(
        `文件夹已重命名${result.movedNotes > 0 ? `，移动 ${result.movedNotes} 篇笔记` : ''}${
          movedDeleted > 0 ? `，另移动 ${movedDeleted} 篇回收站笔记` : ''
        }。`
      );
    },
    onError: (error: Error, _input, context) => {
      restoreNoteCaches(context);
      appDialogs.alert(`重命名/合并文件夹失败：${error.message}`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
    }
  });

  const deleteNoteFolderMutation = useMutation({
    mutationFn: (path: string) => api.deleteNoteFolder(path),
    onMutate: async (path) => {
      await cancelNoteCaches();
      const snapshot = snapshotNoteCaches();
      const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      updateFolderCaches((folder) => (folder.path === path ? null : folder));
      updateNoteCaches((note) => {
        const notePath = note.folderPath ?? '';
        if (notePath === path) return { ...note, folderPath: parentPath };
        return note;
      });
      return snapshot;
    },
    onSuccess: (result) => {
      if (result.folders) {
        queryClient.setQueryData(['note-folders'], result.folders);
      }
      if (result.notes) {
        const moved = new Map(result.notes.map((note) => [note.id, note.folderPath]));
        updateNoteCaches((note) =>
          moved.has(note.id) ? { ...note, folderPath: moved.get(note.id) ?? '' } : note
        );
      }
      const movedDeleted = result.movedDeletedNotes ?? 0;
      setFolderNotice(
        result.movedNotes > 0
          ? `文件夹已删除，${result.movedNotes} 篇笔记已移到上一级/根目录${
              movedDeleted > 0 ? `，另移动 ${movedDeleted} 篇回收站笔记` : ''
            }。`
          : '文件夹已删除。'
      );
    },
    onError: (error: Error, _path, context) => {
      restoreNoteCaches(context);
      appDialogs.alert(`删除文件夹失败：${error.message}`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
    }
  });

  const moveNoteToFolderMutation = useMutation({
    mutationFn: (input: { id: string; folderPath: string }) =>
      api.moveNoteToFolder(input.id, input.folderPath),
    onMutate: async (input) => {
      await cancelNoteCaches();
      const snapshot = snapshotNoteCaches();
      updateNoteCaches((note) =>
        note.id === input.id ? { ...note, folderPath: input.folderPath } : note
      );
      return snapshot;
    },
    onSuccess: (_result, input) => {
      setFolderNotice(
        input.folderPath ? `笔记已移动到「${input.folderPath}」。` : '笔记已移动到根目录。'
      );
    },
    onError: (error: Error, _input, context) => {
      restoreNoteCaches(context);
      appDialogs.alert(`移动笔记失败：${error.message}（已恢复原位置）`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
      void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
    }
  });

  // 独立笔记：列表内拖拽排序（乐观更新当前文件夹内的显示顺序，失败回滚）。
  const reorderStandaloneNotesMutation = useMutation({
    mutationFn: (input: { folderPath: string; ids: string[] }) =>
      api.reorderStandaloneNotes(input.folderPath, input.ids),
    onMutate: async (input) => {
      await cancelNoteCaches();
      const snapshot = snapshotNoteCaches();
      const normalizeFolder = (path?: string): string =>
        (path ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      queryClient.setQueryData<NoteRecord[]>(['standalone-notes'], (current) => {
        if (!current) return current;
        const inFolder = current.filter(
          (note) => normalizeFolder(note.folderPath) === input.folderPath
        );
        if (inFolder.length === 0) return current;
        const byId = new Map(inFolder.map((note) => [note.id, note]));
        const ordered = input.ids
          .map((id) => byId.get(id))
          .filter((note): note is NoteRecord => Boolean(note));
        const listed = new Set(ordered.map((note) => note.id));
        const nextFolderNotes = [
          ...ordered,
          ...inFolder.filter((note) => !listed.has(note.id))
        ];
        let cursor = 0;
        return current.map((note) =>
          normalizeFolder(note.folderPath) === input.folderPath
            ? (nextFolderNotes[cursor++] ?? note)
            : note
        );
      });
      return snapshot;
    },
    onSuccess: () => {
      setFolderNotice('笔记顺序已保存。');
    },
    onError: (error: Error, _input, context) => {
      restoreNoteCaches(context);
      appDialogs.alert(`保存笔记顺序失败：${error.message}（已恢复原顺序）`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
    }
  });

  // 独立笔记：批量移入回收站。
  const batchDeleteStandaloneNotesMutation = useMutation({
    mutationFn: (ids: string[]) => api.batchDeleteStandaloneNotes(ids),
    onSuccess: (result, ids) => {
      invalidateNoteLibrary();
      setFolderNotice(`已将 ${result.deleted || ids.length} 篇笔记移入回收站。`);
    },
    onError: (error: Error) => appDialogs.alert(`批量移入回收站失败：${error.message}`)
  });

  // 独立笔记：批量移动到文件夹（乐观更新 folderPath，失败回滚）。
  const batchMoveStandaloneNotesMutation = useMutation({
    mutationFn: (input: { ids: string[]; folderPath: string }) =>
      api.batchMoveStandaloneNotes(input.ids, input.folderPath),
    onMutate: async (input) => {
      await cancelNoteCaches();
      const snapshot = snapshotNoteCaches();
      const ids = new Set(input.ids);
      updateNoteCaches((note) =>
        ids.has(note.id) ? { ...note, folderPath: input.folderPath } : note
      );
      return snapshot;
    },
    onSuccess: (result, input) => {
      setFolderNotice(
        input.folderPath
          ? `已将 ${result.moved} 篇笔记移动到「${input.folderPath}」。`
          : `已将 ${result.moved} 篇笔记移动到根目录。`
      );
    },
    onError: (error: Error, _input, context) => {
      restoreNoteCaches(context);
      appDialogs.alert(`批量移动笔记失败：${error.message}（已恢复原位置）`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
      void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
    }
  });

  const setNoteTagsMutation = useMutation({
    mutationFn: (input: { id: string; tags: string[] }) =>
      api.setNoteTags(input.id, input.tags),
    onMutate: async (input) => {
      await cancelNoteCaches();
      const snapshot = snapshotNoteCaches();
      updateNoteCaches((note) =>
        note.id === input.id ? { ...note, tags: input.tags } : note
      );
      updateTagCaches(input.tags);
      return snapshot;
    },
    onSuccess: (result, input) => {
      updateNoteCaches((note) =>
        note.id === input.id ? { ...note, tags: result.tags } : note
      );
      queryClient.setQueryData(['note-tags'], result.tags);
    },
    onError: (error: Error, _input, context) => {
      restoreNoteCaches(context);
      appDialogs.alert(`保存标签失败：${error.message}`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
      void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
    }
  });

  const deleteStandaloneNoteMutation = useMutation({
    mutationFn: (id: string) => api.deleteNote(id),
    onSuccess: () => {
      // 删除后标签可能已不存在：一并刷新标签列表，避免筛选里残留空标签。
      invalidateNoteLibrary();
      setFolderNotice('独立笔记已移入回收站，可恢复或彻底删除。');
    },
    onError: (error: Error) => appDialogs.alert(`移入回收站失败：${error.message}`)
  });

  const restoreStandaloneNoteMutation = useMutation({
    mutationFn: (id: string) => api.restoreNote(id),
    onSuccess: () => {
      invalidateNoteLibrary();
      setFolderNotice('独立笔记已恢复。');
    },
    onError: (error: Error) => appDialogs.alert(`恢复独立笔记失败：${error.message}`)
  });

  const purgeStandaloneNoteMutation = useMutation({
    mutationFn: (id: string) => api.purgeNote(id),
    onSuccess: (result, id) => {
      // 彻底删除后该笔记的标签不再属于任何笔记，必须让标签列表/筛选同步消失。
      invalidateNoteLibrary();
      if (standaloneNoteId === id) setStandaloneNoteId(null);
      setFolderNotice(
        result.freedAssets > 0
          ? `已彻底删除独立笔记，释放 ${result.freedAssets} 个图片资源（${formatByteSize(
              result.freedBytes
            )}）。`
          : '已彻底删除独立笔记。'
      );
    },
    onError: (error: Error) => appDialogs.alert(`彻底删除独立笔记失败：${error.message}`)
  });

  /** 统一从独立笔记视图打开某篇文献的指定页。 */
  const openDocumentFromStandalone = (documentId: string, page?: number): void => {
    const document = (documentsQuery.data ?? []).find((item) => item.id === documentId);
    if (!document) {
      appDialogs.alert('引用的文献不存在或已从文献库删除。');
      return;
    }
    const targetPage = page && page > 0 ? page : document.currentPage;
    // 不重置 workspaceView：关掉阅读页要回到进入阅读前的页面（独立笔记/关系图/文献库…）。
    setSelected({
      document,
      page: Math.min(Math.max(1, targetPage || 1), Math.max(1, document.pages))
    });
  };

  const openStandaloneView = (): void => {
    setSelected(null);
    setWorkspaceView('notes');
    lastStudioViewRef.current = 'notes';
    setFolderId(null);
    setLibraryNotice('');
  };

  /** 把文献加入项目（文献库行菜单 / 阅读页签右键）：只建关联，不移动文献。 */
  const associateDocumentToProject = async (project: ProjectSummary): Promise<void> => {
    const document = associateProjectTarget;
    if (!document) return;
    setAssociateProjectBusyId(project.id);
    setAssociateProjectNotice('');
    try {
      await api.addProjectDocument(project.id, document.id);
      setAssociateProjectNotice(`已把《${document.name}》加入项目「${project.name}」。`);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['project-documents', project.id] });
      void queryClient.invalidateQueries({ queryKey: ['ideas'] });
    } catch (error) {
      setAssociateProjectNotice(error instanceof Error ? error.message : '关联失败，请重试。');
    } finally {
      setAssociateProjectBusyId('');
    }
  };

  /** 独立笔记关联项目：与灵感共用 notes.projectId；成功后刷新笔记/项目列表。 */
  const setStandaloneNoteProject = async (noteId: string, projectId: string): Promise<void> => {
    await api.updateNote(noteId, { projectId: projectId || null });
    await queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    void queryClient.invalidateQueries({ queryKey: ['ideas'] });
  };

  /** 阅读页选区「记为灵感」：带走页码与选中原文，打开捕获浮层。 */
  const captureIdeaFromSelection = (
    document: DocumentSummary,
    page: number,
    quote: string
  ): void => {
    const text = quote.trim();
    openIdeaCapture(
      text
        ? {
            documentId: document.id,
            documentTitle: document.name,
            page: Math.max(1, page),
            quote: text
          }
        : undefined
    );
  };

  /** 灵感收件箱：与其它工作区互斥；可带上要定位的灵感（来自面板列表/项目页）。 */
  const openIdeasView = (target?: { id: string; status: IdeaStatus }): void => {
    setSelected(null);
    setWorkspaceView('ideas');
    setFolderId(null);
    setLibraryNotice('');
    setIdeaInboxTarget(target ?? null);
  };

  /** 写作：与其它工作区互斥；打开即进入稿件列表（列表内自行选择稿件）。 */
  const openWritingView = (writingId?: string): void => {
    setSelected(null);
    setWorkspaceView('writing');
    lastStudioViewRef.current = 'writing';
    setFolderId(null);
    setLibraryNotice('');
    setWritingFocus(writingId ?? null);
  };

  /** 结构库：唯一能发起拆解与裁决的入口；与其它工作区互斥。 */
  const openStructureView = (): void => {
    setSelected(null);
    setWorkspaceView('structure');
    lastStudioViewRef.current = 'structure';
    setFolderId(null);
    setLibraryNotice('');
  };

  /** 侧栏「写作台」入口：恢复上次停留的子页签（写作 / 结构库 / 独立笔记）。 */
  const openWritingStudio = (): void => {
    const target = lastStudioViewRef.current;
    if (target === 'structure') openStructureView();
    else if (target === 'notes') openStandaloneView();
    else openWritingView();
  };

  const openReferenceGraphView = (): void => {
    setSelected(null);
    setWorkspaceView('graph');
    setFolderId(null);
    // 每次打开都回到「默认一屏看整体」：清空服务端筛选、回到第一页。
    const hadFilter = referenceGraphKinds.length > 0 || referenceGraphSearch.length > 0;
    setReferenceGraphKinds([]);
    setReferenceGraphSearch('');
    setReferenceGraphOffset(0);
    if (!hadFilter && referenceGraphOffset === 0) {
      void referenceGraphQuery.refetch();
    }
    setLibraryNotice('');
  };

  /** 关系图节点点击：文献直接打开；独立笔记切视图；文献笔记/批注打开对应文献页。 */
  const openReferenceNode = (node: ReferenceGraphNode): void => {
    if (node.kind === 'writing') {
      const writingId = node.id.startsWith('writing:') ? node.id.slice('writing:'.length) : node.id;
      openWritingView(writingId);
      return;
    }
    if (node.kind === 'document') {
      const documentId =
        node.documentId ||
        (node.id.startsWith('document:') ? node.id.slice('document:'.length) : node.id);
      openDocumentFromStandalone(documentId);
      return;
    }
    if (node.kind === 'note' && !node.documentId) {
      const noteId = node.id.startsWith('note:') ? node.id.slice('note:'.length) : node.id;
      void openStandaloneNoteById(noteId);
      return;
    }
    openDocumentFromStandalone(node.documentId, node.page);
  };

  /** 打开指定独立笔记（会先刷新列表，确认它仍存在）。 */
  const openStandaloneNoteById = async (noteId: string): Promise<void> => {
    try {
      const notes = await api.listStandaloneNotes();
      queryClient.setQueryData(['standalone-notes'], notes);
      if (!notes.some((note) => note.id === noteId)) {
        appDialogs.alert('引用的独立笔记不存在或已删除。');
        return;
      }
      setSelected(null);
      setWorkspaceView('notes');
      lastStudioViewRef.current = 'notes';
      setStandaloneNoteId(noteId);
    } catch (error) {
      appDialogs.alert(`打开独立笔记失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };


  /** 独立笔记视图内的 [[内部引用]] 导航：document / 独立笔记 / 文献笔记 / 批注。 */
  const openStandaloneInternal = async (target: MarkdownInternalTarget): Promise<void> => {
    if (target.kind === 'note' && !target.documentId) {
      await openStandaloneNoteById(target.noteId);
      return;
    }
    const targetDocument = (documentsQuery.data ?? []).find(
      (item) => item.id === target.documentId
    );
    if (!targetDocument) {
      appDialogs.alert('引用的文献不存在或已从文献库删除。');
      return;
    }
    if (target.kind === 'document') {
      openDocumentFromStandalone(targetDocument.id, targetDocument.currentPage);
      return;
    }
    try {
      const itemId = target.kind === 'annotation' ? target.annotationId : target.noteId;
      const items = (await (target.kind === 'annotation'
        ? api.listAnnotations(target.documentId)
        : api.listNotes(target.documentId))) as Array<{ id: string; page: number }>;
      const entry = items.find((item) => item.id === itemId);
      if (!entry) {
        appDialogs.alert(
          `引用的${target.kind === 'annotation' ? '批注' : '笔记'}不存在或已删除。`
        );
        return;
      }
      openDocumentFromStandalone(
        targetDocument.id,
        entry.page > 0 ? entry.page : targetDocument.currentPage
      );
    } catch (error) {
      appDialogs.alert(`打开内部引用失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  /** 独立笔记卡片上的反向链接：独立笔记 → 切到该笔记；文献来源 → 打开阅读页。 */
  const openStandaloneBacklink = (backlink: BacklinkRecord): void => {
    if (!backlink.documentId) {
      void openStandaloneNoteById(backlink.id);
      return;
    }
    openDocumentFromStandalone(
      backlink.documentId,
      backlink.page > 0 ? backlink.page : 1
    );
  };

  const resetLibraryFilters = (): void => {
    setCategoryFilter('all');
    setTypeFilter('');
  };

  /** 文献库（全部文献）：工作台/其它工作区的公共落点。 */
  const openAllDocuments = (): void => {
    setSelected(null);
    setWorkspaceView('library');
    setFolderId(null);
    setFolderNotice('');
    setLibraryNotice('');
  };

  /** 工作台（默认首页）：清掉当前文献与库内筛选，回到每日学习概览。 */
  const openDashboardView = (): void => {
    setSelected(null);
    setWorkspaceView('dashboard');
    setFolderId(null);
    setFolderNotice('');
    setLibraryNotice('');
  };

  const openFolder = (id: string): void => {
    setSelected(null);
    setWorkspaceView('library');
    setFolderId(id);
    setFolderNotice('');
    setLibraryNotice('');
  };

  const openTrashView = (): void => {
    setSelected(null);
    setWorkspaceView('trash');
    setFolderId(null);
    setLibraryNotice('');
  };

  const openZoteroView = (): void => {
    setSelected(null);
    setWorkspaceView('zotero');
    setFolderId(null);
    setLibraryNotice('');
  };

  /** 项目工作区：清掉当前文献与其它视图/文件夹/筛选，避免标题与筛选条件残留。 */
  const openProjectsView = (): void => {
    setSelected(null);
    setWorkspaceView('projects');
    setFolderId(null);
    setLibraryNotice('');
  };

  /** 投稿台工作区：与其它工作区互斥，清掉当前文献与筛选。 */
  const openSubmissionsView = (): void => {
    setSelected(null);
    setWorkspaceView('submissions');
    setFolderId(null);
    setLibraryNotice('');
    setSubmissionFocus(null);
  };
  const openSubmissionsForWriting = (target: { writingId: string; writingTitle?: string }): void => {
    openSubmissionsView();
    setSubmissionFocus({ writingId: target.writingId });
  };

  /** 左侧导航 Agent：主内容区里的独立页面，与其它工作区互斥。 */
  const openAgentView = (): void => {
    setSelected(null);
    setWorkspaceView('agent');
    setFolderId(null);
    setLibraryNotice('');
    setAgentContext(null);
  };

  // 其他 AI 应用（MCP）的配置入口统一落到研究助手「MCP 配置」：设置里只做总览+跳转，不再重复表单。
  const [agentMcpSignal, setAgentMcpSignal] = useState(0);
  useEffect(() => {
    const handler = (): void => {
      setShowSettings(false);
      openAgentView();
      setAgentMcpSignal((value) => value + 1);
    };
    window.addEventListener(OPEN_AGENT_MCP_EVENT, handler);
    return () => window.removeEventListener(OPEN_AGENT_MCP_EVENT, handler);
    // openAgentView 是稳定的一次性入口：这里只挂一次监听。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  /**
   * 项目详情「在此项目中检索」：切回文献库，把检索范围设成该项目并聚焦检索框。
   *
   * 空项目（documentCount = 0）不发检索请求：只在范围行提示「该项目暂无文献」。
   */
  const openSearchInProject = (project: ProjectSummary): void => {
    openAllDocuments();
    // 从项目详情进入：直接进入「按项目」范围，并清空互斥的手选文献/标签。
    const selection = chooseSearchProject(project.id);
    setScopeMode(selection.mode);
    setSearchProjectId(selection.projectId);
    setScopeDocuments([...selection.documents]);
    setScopeTags([...selection.tags]);
    setSearchTerm('');
    setLibraryNotice('');
    // 视图切换后检索区才可见：等一帧再聚焦，避免对隐藏元素 focus 无效。
    window.setTimeout(() => searchInputRef.current?.focus(), 0);
  };

  const openCreateFolder = (): void => {
    setFolderDialog({ mode: 'create' });
    setFolderNameInput('');
    setFolderDialogError('');
    setFolderNotice('');
  };

  const openRenameFolder = (folder: FolderSummary): void => {
    setFolderDialog({ mode: 'rename', folder });
    setFolderNameInput(folder.name);
    setFolderDialogError('');
    setFolderNotice('');
  };

  const submitFolderDialog = (): void => {
    if (!folderDialog) return;
    const name = folderNameInput.trim();
    if (!name) {
      setFolderDialogError('文件夹名称不能为空。');
      return;
    }
    if (name.length > 60) {
      setFolderDialogError('文件夹名称最多 60 个字符。');
      return;
    }
    if (folderDialog.mode === 'create') {
      createFolderMutation.mutate(name);
    } else {
      renameFolderMutation.mutate({ id: folderDialog.folder.id, name });
    }
  };

  const confirmDeleteFolder = (folder: FolderSummary): void => {
    const confirmed = appDialogs.confirm(
      `删除文件夹「${folder.name}」？\n\n只会把文献移到「未分类」（含回收站里的），不会删除任何文献。其中在用文献 ${folder.counts.total} 篇。`
    );
    if (confirmed) deleteFolderMutation.mutate(folder);
  };

  const openClassificationEditor = (document: DocumentSummary): void => {
    setClassifyEdit({
      document,
      docType: document.docType ?? '',
      folderId: document.folderId ?? ''
    });
    setClassifyError('');
  };

  const saveClassification = (): void => {
    if (!classifyEdit) return;
    classifyMutation.mutate({
      id: classifyEdit.document.id,
      docType: classifyEdit.docType,
      folderId: classifyEdit.folderId
    });
  };

  /** 阅读页「文献信息」：标题/作者/标签/类型/文件夹一次改完，保存后同步文献库。 */
  const openDocumentInfo = (document: DocumentSummary): void => {
    setDocumentInfo(document);
    setDocumentInfoError('');
  };

  // 附件缺失时重新连接：选文件 → relink；大文件 409 让用户确认后再试。
  const relinkMutation = useMutation({
    mutationFn: async (document: DocumentSummary) => {
      if (adapter.pickPdfFile) {
        const file = await adapter.pickPdfFile();
        if (!file) return null;
        try {
          return await api.relinkDocumentFile(document.id, file);
        } catch (error) {
          if ((error as { status?: number }).status === 409) {
            const confirmed = appDialogs.confirm(
              '这个 PDF 比较大，重新连接会增加解析时间，后续 OCR 可能更慢。仍要继续吗？'
            );
            if (confirmed) return await api.relinkDocumentFile(document.id, file, true);
          }
          throw error;
        }
      }
      const filePath = await adapter.pickPdf();
      if (!filePath) return null;
      try {
        return await api.relinkDocument(document.id, filePath);
      } catch (error) {
        if ((error as { status?: number }).status === 409) {
          const confirmed = appDialogs.confirm(
            '这个 PDF 比较大，重新连接会增加解析时间，后续 OCR 可能更慢。仍要继续吗？'
          );
          if (confirmed) return await api.relinkDocument(document.id, filePath, true);
        }
        throw error;
      }
    },
    onSuccess: (document) => {
      if (!document) return;
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['document', document.id] });
      // 项目详情里的文献可能带 missing_file：重新连接成功后要让项目清单同步刷新。
      void queryClient.invalidateQueries({ queryKey: ['project-documents'] });
      // 换了 PDF（sha256 变）后旧 OCR 覆盖按版本失效，覆盖标识必须重新读。
      void queryClient.invalidateQueries({ queryKey: ['ocr-overview'] });
      // 页数变化/批注页码越界要如实告诉用户，不能只说"已重新连接"。
      appDialogs.alert(
        `已重新连接「${document.name}」。${document.warning ? `\n\n${document.warning}` : ''}`
      );
    },
    onError: (error: Error) => appDialogs.alert(`重新连接失败：${error.message}`)
  });


  const openMetaEdit = (
    document: DocumentSummary,
    field: 'name' | 'author' | 'tags'
  ): void => {
    const title =
      field === 'name' ? '重命名文献' : field === 'author' ? '编辑作者' : '编辑标签';
    const value =
      field === 'name' ? document.name : field === 'author' ? document.author : document.tags.join(', ');
    setMetaEdit({ document, field, title });
    setMetaValue(value);
    setMetaTags(document.tags);
    setTagInput('');
    setMetaError('');
  };

  const saveMetaEdit = (): void => {
    if (!metaEdit) return;
    const value = metaEdit.field === 'tags' ? metaTags.join(', ') : metaValue.trim();
    if (metaEdit.field === 'name' && !value) {
      setMetaError('标题不能为空。');
      return;
    }
    if (metaEdit.field === 'name') {
      renameMutation.mutate(
        { id: metaEdit.document.id, name: value },
        { onError: (error: Error) => setMetaError(error.message) }
      );
    } else if (metaEdit.field === 'author') {
      authorMutation.mutate(
        { id: metaEdit.document.id, author: value },
        { onError: (error: Error) => setMetaError(error.message) }
      );
    } else {
      tagsMutation.mutate(
        {
          id: metaEdit.document.id,
          tags: value
            .split(/[,，]/)
            .map((tag) => tag.trim())
            .filter(Boolean)
        },
        { onError: (error: Error) => setMetaError(error.message) }
      );
    }
    setMetaEdit(null);
  };

  // 文件夹弹窗与「编辑分类」弹窗：文献库与阅读视图都要能打开（侧栏在两处都常驻）。
  const libraryDialogs = (
    <>
      {folderDialog ? (
        <div
          className="kr-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setFolderDialog(null);
          }}
        >
          <div
            className="kr-modal kr-modal--folder"
            role="dialog"
            aria-modal="true"
            aria-label={folderDialog.mode === 'create' ? '新建文件夹' : '重命名文件夹'}
            onClick={(event) => event.stopPropagation()}
          >
            <h2>{folderDialog.mode === 'create' ? '新建文件夹' : '重命名文件夹'}</h2>
            {folderDialog.mode === 'rename' ? (
              <p className="kr-muted">原名称：{folderDialog.folder.name}</p>
            ) : (
              <p className="kr-muted">文件夹是单层结构，一篇文献只属于一个文件夹。</p>
            )}
            <label className="kr-modal__field">
              文件夹名称
              <input
                autoFocus
                maxLength={60}
                value={folderNameInput}
                placeholder="例如：待读、方法论、我的论文"
                onChange={(event) => setFolderNameInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submitFolderDialog();
                  }
                  if (event.key === 'Escape') setFolderDialog(null);
                }}
              />
            </label>
            {folderDialogError ? (
              <p className="kr-modal__error" role="alert">
                {folderDialogError}
              </p>
            ) : null}
            <div className="kr-modal__actions">
              <button type="button" className="kr-ghost" onClick={() => setFolderDialog(null)}>
                取消
              </button>
              <button
                type="button"
                className="kr-primary"
                onClick={submitFolderDialog}
                disabled={
                  (folderDialog.mode === 'create'
                    ? createFolderMutation.isPending
                    : renameFolderMutation.isPending) || folderNameInput.trim().length === 0
                }
              >
                {folderDialog.mode === 'create' ? '新建' : '保存'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {classifyEdit ? (
        <div
          className="kr-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setClassifyEdit(null);
          }}
        >
          <div
            className="kr-modal kr-modal--classify"
            role="dialog"
            aria-modal="true"
            aria-label="编辑分类"
            onClick={(event) => event.stopPropagation()}
          >
            <h2>编辑分类</h2>
            <p className="kr-muted">{classifyEdit.document.name}</p>
            <label className="kr-modal__field">
              文献类型
              <select
                value={classifyEdit.docType}
                onChange={(event) =>
                  setClassifyEdit({ ...classifyEdit, docType: event.target.value })
                }
              >
                <option value="">未分类</option>
                {DOCUMENT_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="kr-modal__field">
              所在文件夹
              <select
                value={classifyEdit.folderId}
                onChange={(event) =>
                  setClassifyEdit({ ...classifyEdit, folderId: event.target.value })
                }
              >
                <option value="">未分类</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="kr-modal__hint">分类会同步到文献库的分栏与文件夹计数。</p>
            {classifyError ? (
              <p className="kr-modal__error" role="alert">
                {classifyError}
              </p>
            ) : null}
            <div className="kr-modal__actions">
              <button type="button" className="kr-ghost" onClick={() => setClassifyEdit(null)}>
                取消
              </button>
              <button
                type="button"
                className="kr-primary"
                onClick={saveClassification}
                disabled={classifyMutation.isPending}
              >
                {classifyMutation.isPending ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );

  /** 在系统文件管理器中定位文献 PDF（仅桌面宿主支持）。 */
  const revealDocumentFile = async (target: DocumentSummary): Promise<void> => {
    if (!adapter.revealFile) {
      appDialogs.alert('当前运行环境不支持「打开本地文件位置」。');
      return;
    }
    try {
      const location = await api.getDocumentFileLocation(target.id);
      if (!location.path) {
        appDialogs.alert('这篇文献没有本机文件（Zotero 只读链接或附件缺失）。');
        return;
      }
      if (!location.exists) {
        appDialogs.alert('文献文件不存在，可能已被移动或删除；可尝试「重新连接」。');
        return;
      }
      const result = await adapter.revealFile(location.path);
      if (!result.ok) appDialogs.alert(result.message ?? '无法打开本地文件位置该文件。');
    } catch (error) {
      appDialogs.alert(
        `无法打开本地文件位置：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  // 阅读页「文献信息」弹窗：文献库分支也渲染，避免切换视图时状态丢失。
  const documentInfoDialog = documentInfo ? (
    <DocumentInfoDialog
      document={documentInfo}
      folders={folders}
      saving={documentInfoMutation.isPending}
      error={documentInfoError}
      // 同一著作的成员取自当前已加载的文献列表（回收站文献不参与分组）；未分组为空数组。
      workMembers={
        (documentInfo.workId ?? '').trim() === ''
          ? []
          : allDocuments.filter(
              (item) => (item.workId ?? '').trim() === (documentInfo.workId ?? '').trim()
            )
      }
      allDocuments={allDocuments}
      workBusy={workMutation.isPending}
      onSetWorkPrimary={(documentId) => {
        const workId = (documentInfo.workId ?? '').trim();
        if (!workId) return;
        workMutation.mutate({ kind: 'setPrimary', workId, documentId });
      }}
      onRemoveFromWork={(documentId) => {
        const workId = (documentInfo.workId ?? '').trim();
        if (!workId) return;
        workMutation.mutate({
          kind: 'remove',
          workId,
          documentId: documentId ?? documentInfo.id
        });
      }}
      onDissolveWork={() => {
        const workId = (documentInfo.workId ?? '').trim();
        if (!workId) return;
        workMutation.mutate({ kind: 'dissolve', workId });
      }}
      onMergeIntoWork={(otherDocumentId) => {
        // 新建分组时把当前文献作为主版本：组行展示的题录与用户此刻正在看的文献一致。
        workMutation.mutate({
          kind: 'create',
          documentIds: [documentInfo.id, otherDocumentId],
          primaryDocumentId: documentInfo.id
        });
      }}
      onRevealFile={
        adapter.revealFile ? () => void revealDocumentFile(documentInfo) : undefined
      }
      onClose={() => {
        setDocumentInfo(null);
        setDocumentInfoError('');
      }}
      onEnrichDoi={
        api?.enrichDocumentFromDoi
          ? async (doi) => {
              try {
                const result = await api.enrichDocumentFromDoi(documentInfo.id, { doi });
                if (!result?.ok || !result.document) {
                  return { ok: false, message: '补全接口没有返回文献' };
                }
                const updated = result.document;
                setSelected((current) =>
                  current && current.document.id === updated.id
                    ? { ...current, document: { ...current.document, ...updated } }
                    : current
                );
                setDocumentInfo((current) =>
                  current && current.id === updated.id ? { ...current, ...updated } : current
                );
                setDocumentInfoError('');
                void queryClient.invalidateQueries({ queryKey: ['documents'] });
                void queryClient.invalidateQueries({ queryKey: ['document', updated.id] });
                return {
                  ok: true,
                  document: updated,
                  appliedFields: result.appliedFields ?? []
                };
              } catch (error) {
                return {
                  ok: false,
                  message: error instanceof Error ? error.message : String(error)
                };
              }
            }
          : undefined
      }
      onSave={(draft) => {
        if (documentInfoMutation.isPending) return;
        setDocumentInfoError('');
        documentInfoMutation.mutate({ document: documentInfo, draft });
      }}
    />
  ) : null;

  // 「疑似同一著作」建议弹窗：逐组合并/忽略；处理完最后一组自动关闭，也可手动关闭。
  const workSuggestionsDialog = workSuggestionsOpen ? (
    <WorkSuggestionsDialog
      suggestions={visibleWorkSuggestions}
      busy={workSuggestionMutation.isPending}
      onMerge={(suggestion) => workSuggestionMutation.mutate({ kind: 'merge', suggestion })}
      onDismiss={(suggestion) =>
        workSuggestionMutation.mutate({ kind: 'dismiss', suggestion })
      }
      onClose={() => setWorkSuggestionsOpen(false)}
    />
  ) : null;

  // 导入查重三选一弹窗（新版本 / 独立文献 / 取消）：与文献信息弹窗同层渲染，切视图不丢状态。
  const importDuplicateDialog = duplicateChoice ? (
    <ImportDuplicateDialog
      candidates={duplicateChoice.candidates}
      onChoose={(choice) => {
        const { resolve } = duplicateChoice;
        setDuplicateChoice(null);
        resolve(choice);
      }}
    />
  ) : null;

  // 使用须知弹窗（欢迎引导页 / 设置页共用）：关闭时记录已读版本；
  // 欢迎页据「已读当前版本」启用勾选确认框。
  const usageNoticeDialog = usageNoticeOpen ? (
    <UsageNoticeDialog
      adapter={adapter}
      onClose={() => {
        setUsageNoticeOpen(false);
        setUsageNoticeRead(hasReadCurrentUsageNotice());
      }}
    />
  ) : null;

  // 新手引导状态落盘：localStorage 不可用时只保留本次会话，不阻塞使用。
  const persistOnboardingTour = (next: OnboardingTourState): void => {
    setOnboardingTour(next);
    writeStoredOnboardingTourState(next);
  };
  // 进入新手引导：未完成的从上次步骤继续，其余情况从第一步重新开始。
  // 只在硬门禁（使用须知 + 年龄确认）之后调用，顺序与首启一致。
  const startOnboardingTour = (): void => {
    const next = restartOnboardingTour(readStoredOnboardingTourState());
    persistOnboardingTour(next);
    setResumeTourAfterSettings(false);
    setShowOnboardingTour(true);
  };
  // 向导里点「去设置」：先收起向导，直接打开对应设置分区；关闭设置后原样开回当前步骤，
  // 准备项会重新读取（刚配好/刚装好的项状态随之更新）。
  const openSettingsFromTour = (target: OnboardingSettingsTarget): void => {
    setSettingsInitialSection(target === 'models' ? '模型服务' : 'PDF 与文字识别');
    setResumeTourAfterSettings(true);
    setShowOnboardingTour(false);
    setShowSettings(true);
  };
  const closeOnboardingTour = (): void => {
    setShowOnboardingTour(false);
  };

  if (showGuide) {
    return (
      <>
        <div className="kr-guide">
          <div className="kr-guide__card">
            <header className="kr-guide__header">
              <div className="kr-guide__seal">
                <BrandMark size={52} />
              </div>
              <div className="kr-guide__intro">
                <h1>欢迎使用勘读</h1>
                <p className="kr-guide__lead">本地优先的学术空间：阅读、批注与笔记。</p>
              </div>
            </header>
            <ol>
              <li>
                <strong>导入 PDF</strong>
                <span>复制进资料目录</span>
              </li>
              <li>
                <strong>阅读与批注</strong>
                <span>批注、笔记、参考同页</span>
              </li>
              <li>
                <strong>本地检索</strong>
                <span>文本层 PDF 直接搜正文</span>
              </li>
            </ol>
            <section className="kr-guide__summary" aria-label="开始使用前请知悉">
              <strong>开始使用前，请先了解这几件事</strong>
              <ul>
                {USAGE_NOTICE_FIRST_RUN_POINTS.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
              <p className="kr-guide__notice-link">
                <button type="button" onClick={() => setUsageNoticeOpen(true)}>
                  查看《使用须知与隐私说明》
                </button>
                <span className="kr-muted">
                  {' '}
                  · 版本 {USAGE_NOTICE_VERSION}
                  {usageNoticeRead ? '（已读）' : ''}
                </span>
              </p>
            </section>
            <div className="kr-guide__consent-box">
              <label className="kr-guide__consent">
                <input
                  type="checkbox"
                  checked={noticeAcknowledged}
                  onChange={(event) => {
                    setNoticeAcknowledged(event.target.checked);
                    setUsageNoticeAcknowledged(event.target.checked);
                  }}
                />
                <span>我已阅读并理解上述要点及《使用须知与隐私说明》（版本 {USAGE_NOTICE_VERSION}）。</span>
              </label>
              {!noticeAcknowledged ? (
                <p className="kr-guide__consent-hint" data-tone="info" role="status">
                  勾选后才能开始使用；无需先打开全文，完整版可随时查看。
                </p>
              ) : null}
              <label className="kr-guide__consent">
                <input
                  type="checkbox"
                  checked={ageConfirmed}
                  onChange={(event) => setAgeConfirmed(event.target.checked)}
                />
                <span>我已年满 18 周岁，并知悉本工具不面向未成年人。</span>
              </label>
              {!ageConfirmed ? (
                <p className="kr-guide__consent-hint" role="status">
                  未满 18 周岁请勿使用。
                </p>
              ) : null}
            </div>
            <div className="kr-guide__actions">
              <button
                type="button"
                disabled={!ageConfirmed || !noticeAcknowledged}
                onClick={() => {
                  markAgeConfirmed();
                  markUsageNoticeRead();
                  setUsageNoticeRead(true);
                  setUsageNoticeAcknowledged(true);
                  setAgeConfirmed(true);
                  setNoticeAcknowledged(true);
                  try {
                    window.localStorage.setItem('studianda.guide.seen', 'yes');
                  } catch {
                    // 存储不可用时只在本次会话关闭
                  }
                  setShowGuide(false);
                  // 硬门禁通过后进入可跳过的新手引导（选功能 → 准备 → 试一下）。
                  startOnboardingTour();
                }}
              >
                开始使用
              </button>
            </div>
          </div>
        </div>
        {usageNoticeDialog}
      </>
    );
  }

  const settingsOverlay = showSettings ? (
    <SettingsView
      api={api}
      adapter={adapter}
      initialSection={settingsInitialSection}
      onBack={() => {
        setShowSettings(false);
        // 分区只对本次「从向导进来」生效，回到主界面后恢复默认，避免下次设置页停在旧分区。
        setSettingsInitialSection(undefined);
        // 从新手引导点「去设置」进来的：返回时把向导开回原步骤，不丢进度。
        if (resumeTourAfterSettings) {
          setResumeTourAfterSettings(false);
          setShowOnboardingTour(true);
        }
      }}
      onShowGuide={() => {
        try {
          window.localStorage.removeItem('studianda.guide.seen');
        } catch {
          // 存储不可用时只在本次会话显示
        }
        // 用户在设置页可能刚读过/勾选过须知，重新展示引导页前同步一次本机状态。
        setUsageNoticeRead(hasReadCurrentUsageNotice());
        setNoticeAcknowledged(hasAcknowledgedCurrentUsageNotice());
        // 这条路径走欢迎页重看，不再回到新手引导。
        setResumeTourAfterSettings(false);
        setShowSettings(false);
        setShowGuide(true);
      }}
    />
  ) : null;

  // 新手引导弹层：只在硬门禁之后渲染，可跳过；不改变主界面结构。
  const onboardingTourOverlay = showOnboardingTour && onboardingTour ? (
    <OnboardingTour
      api={api}
      adapter={adapter}
      documents={documentsQuery.data ?? []}
      state={onboardingTour}
      onChange={persistOnboardingTour}
      onClose={closeOnboardingTour}
      onOpenSettings={openSettingsFromTour}
      onImport={() => void startImport()}
      onOpenDocument={(document) => setSelected({ document })}
    />
  ) : null;

  /** 阅读进度写回资料库：页签/本地缓存之外，重新从文献库打开也能续读。 */
  const persistReadingProgress = (documentId: string, page: number): void => {
    if (!documentId || !Number.isFinite(page) || page < 1) return;
    queryClient.setQueriesData<DocumentSummary[]>({ queryKey: ['documents'] }, (previous) => {
      let changed = false;
      const next = previous?.map((item) => {
        if (item.id !== documentId || item.currentPage === page) return item;
        changed = true;
        return { ...item, currentPage: page };
      });
      return changed ? next : previous;
    });
    const timers = progressTimersRef.current;
    const existing = timers.get(documentId);
    if (existing) window.clearTimeout(existing);
    timers.set(
      documentId,
      window.setTimeout(() => {
        timers.delete(documentId);
        void api
          .updateDocument(documentId, { currentPage: page })
          .catch(() => undefined);
      }, 500)
    );
  };
  const flushReadingProgress = (documentId: string | null | undefined): void => {
    if (!documentId) return;
    const timer = progressTimersRef.current.get(documentId);
    if (!timer) return;
    window.clearTimeout(timer);
    progressTimersRef.current.delete(documentId);
    const tab = readerTabs.find((item) => item.id === documentId);
    if (!tab) return;
    void api
      .updateDocument(documentId, { currentPage: tab.document.currentPage })
      .catch(() => undefined);
  };

  const activateReaderTab = (id: string): void => {
    if (selected && selected.document.id !== id) flushReadingProgress(selected.document.id);
    const tab = readerTabs.find((item) => item.id === id);
    if (!tab) return;
    const latest = documentsQuery.data?.find((item) => item.id === id) ?? tab.document;
    setSelected({ document: latest });
  };

  /** 同一著作的其它版本/译本：只在该文献确属一个 ≥2 成员的著作分组时返回。 */
  const readerWorkVersions = (target: DocumentSummary): DocumentSummary[] => {
    const workId = (target.workId ?? '').trim();
    if (!workId || (target.workDocumentCount ?? 0) < 2) return [];
    return (documentsQuery.data ?? []).filter(
      (item) => (item.workId ?? '').trim() === workId
    );
  };

  /**
   * 在阅读页切换同一著作的版本：替换当前页签里的文献（页签位置不变），
   * 旧版本的精确阅读位置仍按 documentId 留在 readerTabPositionsRef，切回时能恢复。
   */
  const switchWorkVersion = (targetId: string): void => {
    const current = selected?.document;
    if (!current || current.id === targetId) return;
    const target = (documentsQuery.data ?? []).find((item) => item.id === targetId);
    if (!target) return;
    flushReadingProgress(current.id);
    setReaderTabs((tabs) => {
      const index = tabs.findIndex((tab) => tab.id === current.id);
      if (index < 0) return tabs;
      const next = [...tabs];
      next[index] = { ...tabs[index]!, id: target.id, document: target };
      return next;
    });
    setMountedTabs((currentSet) => {
      const next = new Set(currentSet);
      next.delete(current.id);
      next.add(target.id);
      return next;
    });
    setFrozenTabs((currentSet) => {
      const next = new Set(currentSet);
      next.delete(current.id);
      next.add(target.id);
      return next;
    });
    setSelected({
      document: target,
      page: Math.min(Math.max(1, target.currentPage || 1), Math.max(1, target.pages))
    });
  };

  const closeReaderTab = (id: string): void => {
    // 跨窗口合并时目标窗口先打开了文献，随后来源窗口的 dragend 可能再走一次移除：
    // 页签已经被移除就直接返回，避免误切换/误关窗口。
    if (!readerTabs.some((tab) => tab.id === id)) return;
    flushReadingProgress(id);
    const remaining = readerTabs.filter((tab) => tab.id !== id);
    setReaderTabs(remaining);
    if (selected?.document.id !== id) return;
    const next = remaining[remaining.length - 1];
    if (!next) {
      // 独立窗口没有主页：关掉最后一个页签就等于关掉这扇对照窗口。
      if (!actsAsMainWindow) closeCurrentWindow();
      else leaveReaderToWorkspace();
      return;
    }
    const latest = documentsQuery.data?.find((item) => item.id === next.id) ?? next.document;
    setSelected({ document: latest });
  };

  /**
   * 把页签弹出为独立窗口（右键菜单 / 拖出窗口）。
   *
   * 先等宿主确认新窗口创建成功，再从当前窗口移除页签：创建失败时页签留在原处，
   * 不会出现「两个窗口都没有这篇文献」的丢页签状态。
   */
  const popOutReaderTab = (id: string): void => {
    const openWindow = adapter.openDocumentWindow;
    if (!openWindow) return;
    flushReadingProgress(id);
    void openWindow(id)
      .then((result) => {
        if (!result.ok) {
          appDialogs.alert(result.message || '无法在新窗口打开这篇文献。');
          return;
        }
        closeReaderTab(id);
      })
      .catch((error: unknown) => {
        appDialogs.alert(
          `无法在新窗口打开这篇文献：${error instanceof Error ? error.message : String(error)}`
        );
      });
  };

  /** 把页签放进分组 / 移出分组（null）。 */
  const assignTabGroup = (tabId: string, groupId: string | null): void => {
    setReaderTabs((current) =>
      current.map((tab) => (tab.id === tabId ? { ...tab, groupId } : tab))
    );
  };

  /** 新建分组：先弹窗让用户输名字，颜色从调色板自动分配（避免与已有组撞色）。 */
  const requestNewTabGroup = (tabId: string): void => {
    setTabGroupPrompt({ tabId });
    setTabGroupPromptName('');
  };

  const submitNewTabGroup = (): void => {
    if (!tabGroupPrompt) return;
    const name = tabGroupPromptName.trim().slice(0, 30);
    if (!name) return;
    const group: ReaderTabGroup = {
      id: createManualTabGroupId(),
      name,
      color: pickAutoTabGroupColor(tabGroups)
    };
    setTabGroups((current) => [...current, group]);
    assignTabGroup(tabGroupPrompt.tabId, group.id);
    setTabGroupPrompt(null);
    setTabGroupPromptName('');
  };

  /** 手动改分组颜色：允许与其它组同色（自动配色时才避免重复）。 */
  const changeTabGroupColor = (groupId: string, color: string): void => {
    setTabGroups((current) =>
      current.map((group) => (group.id === groupId ? { ...group, color } : group))
    );
  };

  /** 删除分组：组内页签移出分组（保留页签本身，不关闭）。 */
  const deleteTabGroup = (groupId: string): void => {
    setReaderTabs((current) =>
      current.map((tab) => (tab.groupId === groupId ? { ...tab, groupId: null } : tab))
    );
    setTabGroups((current) => current.filter((group) => group.id !== groupId));
  };

  /** 拖拽排序：insertIndex 是原数组的插入槽位，移除被拖项后要补偿下标。 */
  const reorderReaderTab = (tabId: string, insertIndex: number): void => {
    setReaderTabs((current) => {
      const from = current.findIndex((tab) => tab.id === tabId);
      if (from < 0) return current;
      const next = [...current];
      const [item] = next.splice(from, 1);
      if (!item) return current;
      const target = insertIndex > from ? insertIndex - 1 : insertIndex;
      next.splice(Math.max(0, Math.min(next.length, target)), 0, item);
      return next;
    });
  };

  /**
   * 拖出页签栏 / 拖出窗口：交给宿主判断是「新开独立窗口」还是「并入鼠标下的另一扇窗口」。
   * 宿主成功后才从当前窗口移除页签；失败保留。
   */
  const dropReaderTab = (
    id: string,
    mode: 'content' | 'outside',
    point?: { x: number; y: number }
  ): void => {
    const drop = adapter.dropDocumentTab;
    if (!drop) {
      if (mode === 'content') popOutReaderTab(id);
      return;
    }
    flushReadingProgress(id);
    void drop(id, mode, point)
      .then((result) => {
        if (result.action === 'merged' || result.action === 'popout') {
          closeReaderTab(id);
          return;
        }
        if (result.action === 'none' && result.message) appDialogs.alert(result.message);
      })
      .catch((error: unknown) => {
        appDialogs.alert(
          `无法移动页签：${error instanceof Error ? error.message : String(error)}`
        );
      });
  };

  /** 项目分组：同一项目固定复用同一个分组（id 由项目 id 决定）。 */
  const ensureProjectTabGroup = (project: { id: string; name: string }): ReaderTabGroup => {
    const id = projectTabGroupId(project.id);
    const name = project.name.trim().slice(0, 30) || '项目';
    const existing = tabGroups.find((group) => group.id === id) ?? null;
    if (existing) {
      if (existing.name !== name) {
        setTabGroups((current) =>
          current.map((group) => (group.id === id ? { ...group, name } : group))
        );
      }
      return { ...existing, name };
    }
    const group: ReaderTabGroup = { id, name, color: pickAutoTabGroupColor(tabGroups) };
    setTabGroups((current) => (current.some((item) => item.id === id) ? current : [...current, group]));
    return group;
  };

  /** 从项目详情打开文献：自动归入该项目的页签分组。 */
  const openDocumentFromProject = (
    document: DocumentSummary,
    project: { id: string; name: string }
  ): void => {
    if (document.missing_file) {
      const confirmed = appDialogs.confirm(
        `「${document.name}」的 PDF 附件缺失。现在选择文件重新连接吗？`
      );
      if (confirmed) relinkMutation.mutate(document);
      return;
    }
    // 不重置 workspaceView：关掉阅读页要回到项目页，而不是落到文献库。
    const group = ensureProjectTabGroup(project);
    setReaderTabs((current) => {
      const index = current.findIndex((tab) => tab.id === document.id);
      if (index < 0) {
        return [...current, { id: document.id, document, groupId: group.id }];
      }
      const next = [...current];
      next[index] = { ...current[index]!, document, groupId: group.id };
      return next;
    });
    setSelected({ document });
  };

  const readerTabBar = (
    <ReaderTabs
      tabs={readerTabs}
      groups={tabGroups}
      activeId={selected?.document.id ?? null}
      homeActive={!selected}
      surface={selected ? 'reader' : 'library'}
      showHome={actsAsMainWindow}
      canPopOut={Boolean(adapter.openDocumentWindow)}
      onHome={() => {
        // 已经在主页时不重置视图：主页页签只负责“离开阅读页”。
        if (!selected) return;
        flushReadingProgress(selected.document.id);
        leaveReaderToWorkspace();
      }}
      onActivate={activateReaderTab}
      onClose={closeReaderTab}
      onAssociateProject={(document: DocumentSummary) => {
          setAssociateProjectNotice('');
          setAssociateProjectTarget(document);
        }}
      onPopOut={popOutReaderTab}
      onReorder={reorderReaderTab}
      onDropTab={dropReaderTab}
      onGroupChange={assignTabGroup}
      onRequestNewGroup={requestNewTabGroup}
      onGroupColorChange={changeTabGroupColor}
      onDeleteGroup={deleteTabGroup}
      peerTabDragActive={peerTabDragActive}
      onTabDragStart={(id) => adapter.startDocumentTabDrag?.(id)}
      onTabDragEnd={() => adapter.finishDocumentTabDrag?.()}
      onAcceptDroppedTab={() => {
        void adapter.acceptDroppedTab?.();
      }}
      windowMergeHintRole={windowMergeHintRole}
      onTabBarRectChange={reportTabBarRect}
    />
  );

  /** 新建页签分组的小弹窗：只输名字，颜色自动分配。 */
  const closeTabGroupPrompt = (): void => {
    setTabGroupPrompt(null);
    setTabGroupPromptName('');
  };
  const tabGroupDialog = tabGroupPrompt ? (
    <div
      className="kr-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) closeTabGroupPrompt();
      }}
    >
      <div
        className="kr-modal kr-modal--folder"
        role="dialog"
        aria-modal="true"
        aria-label="新建页签分组"
        onClick={(event) => event.stopPropagation()}
      >
        <h2>新建分组</h2>
        <p className="kr-muted">
          把页签按课题或阅读场景分组；颜色会自动选一个当前分组没用过的，之后可点分组名改色。
        </p>
        <label className="kr-modal__field">
          分组名称
          <input
            autoFocus
            maxLength={30}
            value={tabGroupPromptName}
            placeholder="例如：毕业论文、对照阅读"
            onChange={(event) => setTabGroupPromptName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submitNewTabGroup();
              }
              if (event.key === 'Escape') closeTabGroupPrompt();
            }}
          />
        </label>
        <div className="kr-modal__actions">
          <button type="button" className="kr-ghost" onClick={closeTabGroupPrompt}>
            取消
          </button>
          <button
            type="button"
            className="kr-primary"
            disabled={tabGroupPromptName.trim().length === 0}
            onClick={submitNewTabGroup}
          >
            新建
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const readerShell = (
      <div
        className={`kr-app-shell${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}
        style={shellStyle}
      >
        {isNarrowSidebar && !sidebarCollapsed ? (
          <button
            type="button"
            className="kr-app-sidebar-backdrop"
            aria-label="收起侧栏"
            onClick={() => setSidebarPref(true)}
          />
        ) : null}
        {!sidebarCollapsed ? (
          <LibrarySidebar
            documents={documentsQuery.data ?? []}
            selectedId={selected?.document.id ?? ''}
            showDashboard={workspaceView === 'dashboard'}
            onDashboard={openDashboardView}
            showTrash={false}
            showZotero={false}
            showWritingStudio={showWritingStudio}
            showIdeas={showIdeas}
            showProjects={showProjects}
            showReferenceGraph={false}
            showSubmissions={false}
            showAgent={false}
            submissionDueCount={submissionDueCount}
            importing={importActive}
            folders={folders}
            unfiledTotal={unfiledTotal}
            foldersLoading={foldersQuery.isLoading}
            foldersError={foldersQuery.isError ? foldersQuery.error.message : ''}
            selectedFolderId={folderId}
            onSelectFolder={openFolder}
            onCreateFolder={openCreateFolder}
            onRenameFolder={openRenameFolder}
            onDeleteFolder={confirmDeleteFolder}
            onHome={openAllDocuments}
            onOpen={(document) => setSelected({ document })}
            onToggleTrash={openTrashView}
            onZotero={openZoteroView}
            onIdeas={() => openIdeasView()}
            onProjects={openProjectsView}
            onReferenceGraph={openReferenceGraphView}
            onSubmissions={openSubmissionsView}
            onAgent={openAgentView}
            onWritingStudio={openWritingStudio}
            onImport={() => void startImport()}
            onSettings={() => setShowSettings(true)}
          />
        ) : null}
        {!sidebarCollapsed ? (
          <div
            className="kr-sidebar-splitter"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整文献库宽度"
            title="拖动调整文献库宽度，双击恢复默认"
            onPointerDown={(event) => {
              event.preventDefault();
              setSidebarResize({ startX: event.clientX, startWidth: sidebarWidth });
            }}
            onDoubleClick={() => setSidebarWidth(260)}
          />
        ) : null}
        <main className="kr-app-main">
          <header className="kr-app-header">
            <button
              type="button"
              className="kr-sidebar-toggle"
              aria-label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
              onClick={toggleSidebar}
            >
              <BooksIcon collapsed={sidebarCollapsed} />
            </button>
            {readerTabBar}
            <div className="kr-app-header__actions">
              <button
                type="button"
                onClick={startOnboardingTour}
                title="帮助：重新打开新手引导（选功能 → 准备 → 试一下）"
              >
                帮助
              </button>
              <button type="button" onClick={() => setShowSettings(true)}>
                设置
              </button>
            </div>
          </header>
          <div className="kr-app-content kr-app-content--reader">
            {(selected && !readerTabs.some((tab) => tab.id === selected.document.id)
              ? [...readerTabs, { id: selected.document.id, document: selected.document }]
              : readerTabs
            ).map((tab) => {
              const active = selected?.document.id === tab.id;
              const mounted = active || mountedTabs.has(tab.id);
              const frozen = !active && frozenTabs.has(tab.id);
              return (
                <div
                  key={tab.id}
                  className={active ? 'kr-reader-pane is-active' : 'kr-reader-pane'}
                  aria-hidden={!active}
                >
                  {!mounted ? null : frozen ? (
                    <div className="kr-reader-pane__frozen">
                      <p>「{tab.document.name}」已在后台冻结，恢复后会从上次阅读页继续。</p>
                      <button type="button" onClick={() => activateReaderTab(tab.id)}>
                        恢复阅读
                      </button>
                    </div>
                  ) : (
                    <ReaderView
                      key={tab.id}
                      api={api}
                      adapter={adapter}
                      document={tab.document}
                      documents={documentsQuery.data ?? []}
                      standaloneNotes={standaloneNotesQuery.data ?? []}
                      active={active}
                      initialPage={tab.document.currentPage}
                      initialPosition={readerTabPositionsRef.current.get(tab.id) ?? null}
                      initialQuote={active ? selected?.quote : undefined}
                      initialPanel={active ? selected?.panel : undefined}
                      onAskAgent={(page, quote) => askAgentFromSelection(tab.document, page, quote)}
                      onCaptureIdea={(page, quote) => captureIdeaFromSelection(tab.document, page, quote)}
                      onPageChange={(nextPage) => {
                        persistReadingProgress(tab.id, nextPage);
                        setReaderTabs((current) => {
                          let changed = false;
                          const next = current.map((item) => {
                            if (item.id !== tab.id || item.document.currentPage === nextPage) {
                              return item;
                            }
                            changed = true;
                            return {
                              ...item,
                              document: { ...item.document, currentPage: nextPage }
                            };
                          });
                          return changed ? next : current;
                        });
                      }}
                      onPositionChange={(position) => {
                        readerTabPositionsRef.current.set(tab.id, position);
                      }}
                      onOpenDocument={(documentId, page, quote) => {
                        const target = documentsQuery.data?.find(
                          (item) => item.id === documentId
                        );
                        if (target) setSelected({ document: target, page, quote });
                      }}
                      onOpenStandaloneNote={(noteId) => void openStandaloneNoteById(noteId)}
                      onOpenDocumentInfo={() => openDocumentInfo(tab.document)}
                      workVersions={readerWorkVersions(tab.document)}
                      onSwitchWorkVersion={switchWorkVersion}
                      onBack={() => {
                        // 独立窗口的「返回」= 关掉这扇对照窗口；被提升为主窗口后回到主页。
                        if (!actsAsMainWindow) {
                          closeCurrentWindow();
                          return;
                        }
                        leaveReaderToWorkspace();
                        void queryClient.invalidateQueries({ queryKey: ['documents'] });
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </main>
        {selected ? (
          <>
            {settingsOverlay}
            {libraryDialogs}
            {documentInfoDialog}
            {workSuggestionsDialog}
          {importDuplicateDialog}
            {usageNoticeDialog}
          </>
        ) : null}
      </div>
  );

  if (isPopoutWindow && popoutMissing) {
    return (
      <div className="kr-page-status kr-window-missing">
        <p>无法打开独立窗口：这篇文献不存在或已被删除。</p>
        <button type="button" onClick={closeCurrentWindow}>
          关闭窗口
        </button>
      </div>
    );
  }

  // 独立窗口在文献列表/目标文献就绪前不要先闪一下文献库主界面。
  if (isPopoutWindow && !selected) {
    return <p className="kr-page-status">正在打开独立窗口…</p>;
  }

  if (!selected && documentsQuery.isLoading && !documentsQuery.data) {
    return <p className="kr-page-status">正在读取…</p>;
  }

  if (!selected && documentsQuery.isError && !documentsQuery.data) {
    return (
      <div className="kr-page-error" role="alert">
        <p>读取失败：{documentsQuery.error.message}</p>
        <button type="button" onClick={() => void documentsQuery.refetch()}>
          重试
        </button>
      </div>
    );
  }

  const openHit = async (hit: SearchHit): Promise<void> => {
    let document = documentsQuery.data?.find((item) => item.id === hit.documentId);
    if (!document) {
      document = await api.getDocument(hit.documentId);
    }
    setSelected({ document, page: hit.page });
  };

  // 页面标题：写作 / 结构库 / 独立笔记 合并为「写作台」（内容区由子页签切换）；其余视图各自命名。
  const workspaceTitle = showWritingStudio
    ? '写作台'
    : showDashboard
      ? '工作台'
      : showReferenceGraph
        ? '关系图'
        : showIdeas
          ? '灵感'
          : showProjects
            ? '项目'
            : showSubmissions
              ? '投稿台'
              : showZotero
                ? '从 Zotero 导入'
                : showTrash
                  ? '回收站'
                  : (activeFolderName ?? '文献库');

  // 工作台级操作（+ 导入文献 / 导入进度）只属于文献库类视图：
  // Zotero、独立笔记、关系图、阅读流程、回收站、项目都有自己的头部/页签，不能出现悬浮的导入按钮。
  const showLibraryHeadingActions =
    !showDashboard &&
    !showZotero &&
    !showWritingStudio &&
    !showIdeas &&
    !showReferenceGraph &&
    !showProjects &&
    !showSubmissions &&
    !showTrash;

  let libraryShell: JSX.Element | null = null;
  if (!selected || (!documentsQuery.isLoading && !documentsQuery.isError)) {
    libraryShell = (
    <div
      className={`kr-app-shell${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}
      style={shellStyle}
    >
      {isNarrowSidebar && !sidebarCollapsed ? (
        <button
          type="button"
          className="kr-app-sidebar-backdrop"
          aria-label="收起侧栏"
          onClick={() => setSidebarPref(true)}
        />
      ) : null}
      {!sidebarCollapsed ? (
        <LibrarySidebar
          documents={documentsQuery.data ?? []}
          showDashboard={showDashboard}
          onDashboard={openDashboardView}
          showTrash={showTrash}
          showZotero={showZotero}
          showWritingStudio={showWritingStudio}
          showIdeas={showIdeas}
          showProjects={showProjects}
          showReferenceGraph={showReferenceGraph}
          showSubmissions={showSubmissions}
          showAgent={showAgent}
          submissionDueCount={submissionDueCount}
          importing={importActive}
          folders={folders}
          unfiledTotal={unfiledTotal}
          foldersLoading={foldersQuery.isLoading}
          foldersError={foldersQuery.isError ? foldersQuery.error.message : ''}
          selectedFolderId={folderId}
          onSelectFolder={openFolder}
          onCreateFolder={openCreateFolder}
          onRenameFolder={openRenameFolder}
          onDeleteFolder={confirmDeleteFolder}
          onHome={openAllDocuments}
          onOpen={(document) => {
            if (showTrash) return;
            if (document.missing_file) {
              const confirmed = appDialogs.confirm(
                `「${document.name}」的 PDF 附件缺失。现在选择文件重新连接吗？`
              );
              if (confirmed) relinkMutation.mutate(document);
              return;
            }
            setSelected({ document });
          }}
          onToggleTrash={() => {
            if (showTrash) openAllDocuments();
            else openTrashView();
          }}
          onZotero={openZoteroView}
          onIdeas={() => openIdeasView()}
          onProjects={openProjectsView}
          onReferenceGraph={openReferenceGraphView}
          onSubmissions={openSubmissionsView}
            onAgent={openAgentView}
            onWritingStudio={openWritingStudio}
            onImport={() => void startImport()}
          onSettings={() => setShowSettings(true)}
        />
      ) : null}
      {!sidebarCollapsed ? (
        <div
          className="kr-sidebar-splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整文献库宽度"
          title="拖动调整文献库宽度，双击恢复默认"
          onPointerDown={(event) => {
            event.preventDefault();
            setSidebarResize({ startX: event.clientX, startWidth: sidebarWidth });
          }}
          onDoubleClick={() => setSidebarWidth(260)}
        />
      ) : null}
      <main className="kr-app-main">
        <header className="kr-app-header">
          <button
            type="button"
            className="kr-sidebar-toggle"
            aria-label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
            onClick={toggleSidebar}
          >
            <BooksIcon collapsed={sidebarCollapsed} />
          </button>
          {readerTabBar}
          <div className="kr-app-header__actions">
            <button
              type="button"
              onClick={startOnboardingTour}
              title="帮助：重新打开新手引导（选功能 → 准备 → 试一下）"
            >
              帮助
            </button>
            <button type="button" onClick={() => setShowSettings(true)}>
              设置
            </button>
          </div>
        </header>
        {showAgent ? (
          <AgentWorkspace
            adapter={adapter}
            api={api}
            context={agentContext}
            documents={documentsQuery.data ?? []}
            project={scopeMode === 'project' && searchProject ? { id: searchProject.id, name: searchProject.name } : null}
            onClearContext={() => setAgentContext(null)}
            openMcpSignal={agentMcpSignal}
            onActiveSessionChange={setAgentActiveSessionId}
          />
        ) : (
        <div
          className="kr-app-content"
          ref={workspaceScrollRef}
          onScroll={rememberWorkspaceScroll}
        >
          {showAssetIndexNotice ? (
            <div className="kr-asset-index-notice" role="status">
              <span>
                已重建图片资源索引：{assetIndexFiles} 个文件、{assetIndexRefs}{' '}
                条引用。首次升级后的启动可能比平时稍慢，之后不再全量扫描。
              </span>
              <button
                type="button"
                className="kr-link-button"
                onClick={dismissAssetIndexNotice}
                title="关闭提示（资源索引重建后才会再次提示）"
              >
                知道了
              </button>
            </div>
          ) : null}
          <div
            className={`kr-workspace-heading${compactHeader ? ' is-compact' : ''}${
              showSubmissions || showDashboard || showIdeas || showWritingStudio ? ' is-hidden' : ''
            }`}
          >
            <div>
              <h1>{workspaceTitle}</h1>
              <p>
                {showProjects
                  ? '把文献按课题或论文分组；项目只保存关联，不移动、不删除文献。'
                  : !showZotero && !showTrash && folderId !== null
                    ? `共 ${folderScopeCounts.total} 篇 · 著作 ${folderScopeCounts.book} · 论文 ${folderScopeCounts.paper} · 其他 ${folderScopeCounts.other + folderScopeCounts.unknown}`
                    : '管理文献、继续阅读，让资料有序积累。'}
              </p>
            </div>
            <div className="kr-workspace-heading__actions">
              {!showDashboard &&
              !showSubmissions &&
              !showWritingStudio &&
              !showIdeas &&
              !showProjects &&
              !showReferenceGraph ? (
                <nav className="kr-library-tabs" aria-label="文献库视图">
                  <button
                    type="button"
                    className={!showTrash && !showZotero && !showProjects ? 'is-active' : ''}
                    onClick={openAllDocuments}
                  >
                    文献库
                  </button>
                  <button
                    type="button"
                    className={showTrash && !showZotero ? 'is-active' : ''}
                    onClick={openTrashView}
                  >
                    回收站
                  </button>
                  <button
                    type="button"
                    className={showZotero ? 'is-active' : ''}
                    onClick={openZoteroView}
                  >
                    从 Zotero 导入
                  </button>
                </nav>
              ) : null}
              {showLibraryHeadingActions ? (
                <>
                  {importActive ? (
                    <>
                      <span className="kr-settings__message" role="status">
                        导入中… {importJob?.progress ?? 0}%（
                        {importStageLabel(importJob?.stage ?? '')}，已用时 {importElapsed}s）
                      </span>
                      <button
                        type="button"
                        className="kr-secondary"
                        onClick={() => void cancelImport()}
                        disabled={importJob?.state === 'cancelling'}
                      >
                        {importJob?.state === 'cancelling' ? '正在取消…' : '取消导入'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="kr-library__import"
                      onClick={() => void startImport()}
                    >
                      + 导入文献
                    </button>
                  )}
                </>
              ) : null}
            </div>
          </div>
          <div
            className={`kr-workspace${compactHeader ? ' is-compact' : ''}${
              showWritingStudio
                ? ` is-studio${writingStudioDocked ? ' is-studio-docked' : ' is-studio-airy'}`
                : ''
            }${showStructure ? ' is-structure-wide' : ''}`}
          >
        {showWritingStudio ? (
          <WritingStudioTabs
            active={showWriting ? 'writing' : showStructure ? 'structure' : 'notes'}
            onSelect={(tab) => {
              if (tab === 'structure') openStructureView();
              else if (tab === 'notes') openStandaloneView();
              else openWritingView();
            }}
          />
        ) : null}
      <section
        className={`kr-search${
          showDashboard ||
          showZotero ||
          showTrash ||
          showStandaloneNotes ||
          showIdeas ||
          showReferenceGraph ||
          showProjects ||
          showSubmissions ||
          showWriting ||
          showStructure ||
          showAgent
            ? ' is-hidden'
            : ''
        }`}
        aria-label="全文搜索"
      >
        <div className="kr-search__kinds">
          {(
            [
              ['document', '标题 / 作者'],
              ['tag', '标签'],
              ['chunk', '正文'],
              ['annotation', '批注'],
              ['note', '笔记']
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              className={searchKinds.includes(kind) ? 'is-active' : ''}
              onClick={() =>
                setSearchKinds((current) =>
                  current.includes(kind)
                    ? current.filter((item) => item !== kind)
                    : [...current, kind]
                )
              }
            >
              {label}
            </button>
          ))}
        </div>
        <input
          ref={searchInputRef}
          type="search"
          value={searchTerm}
          onChange={(event) => setSearchTerm(event.target.value)}
          placeholder={
            scopeMode === 'project' ? '在所选项目里检索全文（正文）' : '搜索文献全文（标题或正文）'
          }
        />
        <div className="kr-search__scope">
          <label>
            范围
            <select
              value={scopeMode}
              onChange={(event) => {
                const next = event.target.value as LibraryScopeMode;
                // 范围方式与项目 id 互斥：切走就清掉项目，避免切回来时残留一个旧项目。
                const selection = switchSearchScopeMode(next, {
                  mode: scopeMode,
                  documents: scopeDocuments,
                  tags: scopeTags,
                  projectId: searchProjectId
                });
                setScopeMode(selection.mode);
                setScopeTags([...selection.tags]);
                setScopeDocuments([...selection.documents]);
                setSearchProjectId(selection.projectId);
              }}
            >
              <option value="all">全部文献</option>
              <option value="documents">指定文献</option>
              <option value="tags">标签</option>
              <option value="project">按项目</option>
            </select>
          </label>
          {scopeMode === 'documents' ? (
            <select
              className="kr-search__scope-list"
              multiple
              size={4}
              aria-label="指定文献"
              value={scopeDocuments}
              onChange={(event) =>
                setScopeDocuments(
                  [...event.target.selectedOptions]
                    .map((option) => option.value)
                    .filter(Boolean)
                )
              }
            >
              {(documentsQuery.data ?? []).map((document) => (
                <option key={document.id} value={document.id}>
                  {document.name}
                </option>
              ))}
            </select>
          ) : null}
          {scopeMode === 'project' ? (
            <select
              className="kr-search__scope-list"
              size={4}
              aria-label="项目"
              value={searchProjectId}
              onChange={(event) => {
                // 按项目与手选文献/标签互斥：选了项目就清空手选范围。
                const selection = chooseSearchProject(event.target.value);
                setSearchProjectId(selection.projectId);
                setScopeDocuments([...selection.documents]);
                setScopeTags([...selection.tags]);
                setLibraryNotice('');
              }}
            >
              {searchProjects.length === 0 ? (
                <option value="">还没有可用项目</option>
              ) : null}
              {searchProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}（{project.documentCount} 篇）
                </option>
              ))}
            </select>
          ) : null}
          {scopeMode === 'tags' ? (
            <select
              className="kr-search__scope-list"
              multiple
              size={4}
              aria-label="标签"
              value={scopeTags}
              onChange={(event) =>
                setScopeTags(
                  [...event.target.selectedOptions]
                    .map((option) => option.value)
                    .filter(Boolean)
                )
              }
            >
              {availableTags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          ) : null}
          {scopeMode === 'documents' && scopeDocuments.length === 0 ? (
            <span className="kr-search__scope-warn">请至少选择 1 项</span>
          ) : null}
          {scopeMode === 'tags' && scopeTags.length === 0 ? (
            <span className="kr-search__scope-warn">请至少选择 1 项</span>
          ) : null}
          {scopeMode === 'project' && searchProjectId === '' ? (
            <span className="kr-search__scope-warn">请选择 1 个项目</span>
          ) : null}
          {searchProjectEmpty ? (
            <span className="kr-search__scope-warn">该项目暂无文献</span>
          ) : null}
        </div>
        {scopeMode === 'project' && !searchProjectEmpty ? (
          <p className="kr-search__status">
            按项目检索只匹配正文（含图表/公式识别文本）；上方的类型筛选不参与项目检索。
          </p>
        ) : null}
        {searchActive && searchQuery.isPending ? (
          <p className="kr-search__status">正在搜索…</p>
        ) : null}
        {searchActive && searchQuery.isError ? (
          <p className="kr-page-error">搜索失败：{searchQuery.error.message}</p>
        ) : null}
        {deferredSearch.length > 0 &&
        searchKinds.length === 0 &&
        scopeMode !== 'project' ? (
          <p className="kr-search__status">请至少选择一种搜索类型。</p>
        ) : null}
      </section>

      {!showDashboard &&
      !showZotero &&
      !showTrash &&
      !showWritingStudio &&
      !showIdeas &&
      !showReferenceGraph &&
      !showProjects &&
      !showSubmissions &&
      missingDocuments.length > 0 ? (
        <div className="kr-health" role="status">
          <strong>
            附件缺失 {missingDocuments.length} 篇：索引、批注与笔记仍在，阅读/检索需要重新连接 PDF。
          </strong>
          <ul>
            {missingDocuments.map((document) => (
              <li key={document.id}>
                <span>{document.name}</span>
                <button
                  type="button"
                  onClick={() => relinkMutation.mutate(document)}
                  disabled={relinkMutation.isPending}
                >
                  {relinkMutation.isPending ? '连接中…' : '重新连接'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!showDashboard &&
      !showTrash &&
      !showZotero &&
      !showWritingStudio &&
      !showIdeas &&
      !showReferenceGraph &&
      !showProjects &&
      !showWriting &&
      !showStructure &&
      !showSubmissions ? (
        <LibraryFilters
          category={categoryFilter}
          counts={categoryCounts}
          onCategoryChange={setCategoryFilter}
          typeFilter={activeTypeFilter}
          typeOptions={typeOptions}
          onTypeFilterChange={setTypeFilter}
        />
      ) : null}

      {/* 文献库「疑似同一著作」提示：只在默认/文件夹视图显示，搜索/标签/项目/回收站不打扰。 */}
      {!showDashboard &&
      !showTrash &&
      !showZotero &&
      !showStandaloneNotes &&
      !showIdeas &&
      !showReferenceGraph &&
      !showProjects &&
      !showSubmissions &&
      !searchActive &&
      !searchProjectActive &&
      tagFilter === '' &&
      visibleWorkSuggestions.length > 0 ? (
        <div className="kr-work-suggestions">
          <span className="kr-work-suggestions__text">
            发现 {visibleWorkSuggestions.length} 组疑似同一著作
          </span>
          <button
            type="button"
            className="kr-work-suggestions__open"
            onClick={openWorkSuggestions}
          >
            查看
          </button>
        </div>
      ) : null}

      {showDashboard ? (
        <DashboardView
          api={api}
          onOpenLibrary={openAllDocuments}
          onOpenSubmissions={openSubmissionsView}
          onOpenIdeas={() => openIdeasView()}
          onDueCountChange={setSubmissionDueCount}
        />
      ) : showReferenceGraph ? (
        <ReferenceGraphView
          graph={referenceGraphQuery.data ?? null}
          loading={referenceGraphQuery.isLoading || referenceGraphQuery.isFetching}
          error={referenceGraphQuery.isError ? referenceGraphQuery.error.message : ''}
          onRetry={() => void referenceGraphQuery.refetch()}
          onOpenNode={openReferenceNode}
          limit={REFERENCE_GRAPH_PAGE_SIZE}
          onPageChange={(offset) => setReferenceGraphOffset(Math.max(0, offset))}
          onKindFilterChange={(kinds) => {
            setReferenceGraphKinds(kinds);
            setReferenceGraphOffset(0);
          }}
          onSearchChange={(search) => {
            setReferenceGraphSearch(search);
            setReferenceGraphOffset(0);
          }}
        />
      ) : showStandaloneNotes ? (
        <StandaloneNotesView
          onActiveNoteChange={setActiveStandaloneNoteId}
          loadSourceWritings={async (noteId) => {
            if (typeof api.listWritings !== 'function') return [];
            const rows = await api.listWritings({ sourceNoteId: noteId });
            return rows.map((row) => ({
              id: row.id,
              title: row.title,
              updated: row.updated
            }));
          }}
          onOpenWriting={(writingId) => openWritingView(writingId)}
          onCreateWriting={async (noteId) => {
            if (typeof api.createWritingFromNote !== 'function') return;
            try {
              const created = await api.createWritingFromNote(noteId);
              await queryClient.invalidateQueries({ queryKey: ['writings'] });
              void queryClient.invalidateQueries({ queryKey: ['project-writings'] });
              openWritingView(created.id);
            } catch (caught) {
              setLibraryNotice(caught instanceof Error ? caught.message : '转为写作稿件失败');
            }
          }}
          confirmAction={appDialogs.confirm}
          notes={standaloneNotesQuery.data ?? []}
          loading={standaloneNotesQuery.isLoading}
          error={standaloneNotesQuery.isError ? standaloneNotesQuery.error.message : ''}
          creating={createStandaloneNoteMutation.isPending}
          saving={updateStandaloneNoteMutation.isPending}
          deleting={deleteStandaloneNoteMutation.isPending}
          selectedId={standaloneNoteId}
          documents={documentsQuery.data ?? []}
          loadAnnotations={(documentId) => api.listAnnotations(documentId)}
          loadNotes={(documentId) => api.listNotes(documentId)}
          uploadImage={(input) => api.uploadNoteAsset(input)}
          projects={projectsQuery.data ?? []}
          onSetProject={setStandaloneNoteProject}
          loadBacklinks={(target) => api.listBacklinks(target)}
          onOpenBacklink={openStandaloneBacklink}
          onOpenInternal={(target) => void openStandaloneInternal(target)}
          onSelect={setStandaloneNoteId}
          onCreate={() => createStandaloneNoteMutation.mutate('')}
          onSave={(id, content) => updateStandaloneNoteMutation.mutate({ id, content })}
          onDelete={(id) => deleteStandaloneNoteMutation.mutate(id)}
          onRestore={(id) => restoreStandaloneNoteMutation.mutate(id)}
          onPurge={(id) => purgeStandaloneNoteMutation.mutate(id)}
          trashNotes={standaloneTrashQuery.data ?? []}
          trashLoading={standaloneTrashQuery.isLoading || standaloneTrashQuery.isFetching}
          onTrashChange={setStandaloneTrashOpen}
          folders={noteFoldersQuery.data ?? []}
          tags={noteTagsQuery.data ?? []}
          onCreateFolder={(path) => createNoteFolderMutation.mutate(path)}
          onRenameFolder={(from, to) => renameNoteFolderMutation.mutate({ from, to })}
          onDeleteFolder={(path) => deleteNoteFolderMutation.mutate(path)}
          onMoveNote={(id, folderPath) =>
            moveNoteToFolderMutation.mutateAsync({ id, folderPath }).then(() => undefined)
          }
          onReorderNotes={(folderPath, ids) =>
            reorderStandaloneNotesMutation
              .mutateAsync({ folderPath, ids })
              .then(() => undefined)
          }
          onBatchDeleteNotes={(ids) =>
            batchDeleteStandaloneNotesMutation.mutateAsync(ids).then(() => undefined)
          }
          onBatchMoveNotes={(ids, folderPath) =>
            batchMoveStandaloneNotesMutation
              .mutateAsync({ ids, folderPath })
              .then(() => undefined)
          }
          onRenameNote={(id, content) =>
            updateStandaloneNoteMutation.mutateAsync({ id, content }).then(() => undefined)
          }
          onSetTags={(id, tags) =>
            setNoteTagsMutation.mutateAsync({ id, tags }).then(() => undefined)
          }
          onOpenAsset={async (url) => {
            if (!adapter.openNoteAsset) {
              throw new Error('当前运行环境不支持打开本地附件');
            }
            const result = await adapter.openNoteAsset(url);
            if (!result.ok) throw new Error(result.message || '打开附件失败');
          }}
          onRetry={() => void standaloneNotesQuery.refetch()}
        />
      ) : showIdeas ? (
        <IdeaInboxView
          api={api}
          confirmAction={appDialogs.confirm}
          documents={documentsQuery.data ?? []}
          standaloneNotes={standaloneNotesQuery.data ?? []}
          loadAnnotations={(documentId) => api.listAnnotations(documentId)}
          loadNotes={(documentId) => api.listNotes(documentId)}
          uploadImage={(input) => api.uploadNoteAsset(input)}
          onOpenInternal={(target) => void openStandaloneInternal(target)}
          onOpenAsset={async (url) => {
            if (!adapter.openNoteAsset) {
              throw new Error('当前运行环境不支持打开本地附件');
            }
            const result = await adapter.openNoteAsset(url);
            if (!result.ok) throw new Error(result.message || '打开附件失败');
          }}
          onOpenDocument={(documentId, page) => openDocumentFromStandalone(documentId, page)}
          onOpenNote={(noteId) => {
            setSelected(null);
            void openStandaloneNoteById(noteId);
          }}
          initialTarget={ideaInboxTarget}
          onCapture={() => setIdeaCaptureOpen(true)}
        />
      ) : showZotero ? (
        <ZoteroBrowser
          api={api}
          askDuplicateChoice={askDuplicateChoice}
          onOpen={(document) => {
            // 不重置 workspaceView：关掉阅读页要回到 Zotero 导入页。
            setSelected({ document });
          }}
        />
      ) : showSubmissions ? (
        <SubmissionDeskView
          api={api}
          onDueCountChange={setSubmissionDueCount}
          initialFocus={submissionFocus}
          onFocusHandled={clearSubmissionFocus}
          onOpenWriting={(writingId) => {
            openWritingView(writingId);
          }}
        />
      ) : showWriting ? (
        <WritingView
          api={api}
          adapter={adapter}
          documents={documentsQuery.data ?? []}
          onManuscriptOpenChange={setWritingManuscriptOpen}
          onActiveManuscriptChange={setWritingTargetId}
          initialWritingId={writingFocus}
          onInitialWritingHandled={clearWritingFocus}
          onOpenSubmissions={openSubmissionsForWriting}
          onOpenStructure={openStructureView}
          onRevealFile={adapter.revealFile ? (filePath) => adapter.revealFile!(filePath) : undefined}
          onOpenDocument={(documentId, page) => {
            const target = documentsQuery.data?.find((item) => item.id === documentId);
            if (target) setSelected({ document: target, page });
          }}
        />
      ) : showStructure ? (
        <StructureView
          api={api}
          documents={documentsQuery.data ?? []}
          onActiveTargetChange={setStructureTarget}
          onOpenDocument={(documentId, page) => {
            const target = documentsQuery.data?.find((item) => item.id === documentId);
            if (target) setSelected({ document: target, page });
          }}
        />
      ) : showProjects ? (
        <ProjectsView
          api={api}
          documents={documentsQuery.data ?? []}
          onSearchInProject={openSearchInProject}
          onOpenDocument={openDocumentFromProject}
          onOpenNote={(noteId) => void openStandaloneNoteById(noteId)}
          onOpenWriting={(writingId) => openWritingView(writingId)}
          onOpenExternalWriting={(writing) => {
            if (!adapter.openLocalFile) {
              appDialogs.alert('当前运行环境不支持打开本地 Word 文档。');
              return;
            }
            void adapter.openLocalFile(writing.filePath).then((result) => {
              if (!result.ok) appDialogs.alert(result.message ?? '打开 Word 文档失败');
            });
          }}
          onOpenIdea={(idea) =>
            openIdeasView({ id: idea.id, status: idea.ideaStatus ?? 'inbox' })
          }
        />
      ) : (
      <DocumentList
        documents={visibleDocuments}
        trash={showTrash}
        // 只在默认视图 / 文件夹视图折叠同一著作；搜索、标签、项目范围保持平铺，
        // 避免分组把检索结果合并掉或藏起命中项。
        groupWorks={!showTrash && !searchActive && !searchProjectActive && tagFilter === ''}
        searchQuery={searchActive ? deferredSearch : ''}
        folderName={!showTrash ? activeFolderName : null}
        categoryLabel={
          categoryFilter === 'all' ? '' : DOCUMENT_CATEGORY_LABELS[categoryFilter]
        }
        typeLabel={activeTypeFilter ? documentTypeLabel(activeTypeFilter) : ''}
        onClearFilters={resetLibraryFilters}
        folderNames={folderNames}
        onEditInfo={(document) => openDocumentInfo(document)}
        onAssociateProject={(document: DocumentSummary) => {
          setAssociateProjectNotice('');
          setAssociateProjectTarget(document);
        }}
        sort={sortMode}
        onSortChange={setSortMode}
        view={libraryView}
        onViewChange={setLibraryView}
        reorderable={sortMode === 'manual' && !showTrash}
        reorderPending={moveDocumentMutation.isPending}
        onReorder={(documentId, target) =>
          moveDocumentMutation.mutate({ id: documentId, ...target })
        }
        // 组行「拆分」：确认后解散该著作分组（只解除版本关联，不删文献内容）。
        onDissolveWork={dissolveWorkFromList}
        tags={availableTags}
        tagFilter={tagFilter}
        onTagFilterChange={setTagFilter}
        onRevealFile={
          adapter.revealFile ? (document) => void revealDocumentFile(document) : undefined
        }
        onDelete={(document) => {
          if (appDialogs.confirm(`将「${document.name}」移入回收站？`)) {
            deleteMutation.mutate(document);
          }
        }}
        onRestore={(document) => restoreMutation.mutate(document)}
        onPurge={(document) => {
          if (appDialogs.confirm(`彻底删除「${document.name}」？该操作不可恢复。`)) {
            purgeMutation.mutate(document);
          }
        }}

        onOpen={(document) => {
          if (showTrash) return;
          if (document.missing_file) {
            const confirmed = appDialogs.confirm(
              `「${document.name}」的 PDF 附件缺失。现在选择文件重新连接吗？`
            );
            if (confirmed) relinkMutation.mutate(document);
            return;
          }
          setSelected({ document });
        }}
        onRelink={(document) => relinkMutation.mutate(document)}
        ocrJobs={bookOcrByDocument}
        ocrStatus={ocrStatusByDocument}
        onStartOcr={startBookOcrForDocument}
        onPauseOcr={pauseBookOcrForDocument}
        onCancelOcr={cancelBookOcrForDocument}
      />
      )}
      {folderNotice ? (
        <p className="kr-settings__message" role="status">
          {folderNotice}
        </p>
      ) : null}
      {libraryNotice ? (
        <p className="kr-page-error" role="alert">
          {libraryNotice}
        </p>
      ) : null}
          </div>
        </div>
        )}
      </main>
      {metaEdit ? (
        <div
          className="kr-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setMetaEdit(null);
          }}
        >
          <div
            className="kr-modal"
            role="dialog"
            aria-modal="true"
            aria-label={metaEdit.title}
            onClick={(event) => event.stopPropagation()}
          >
            <h2>{metaEdit.title}</h2>
            <p className="kr-muted">{metaEdit.document.name}</p>
            {metaEdit.field === 'tags' ? (
              <div className="kr-tag-editor">
                <div className="kr-tag-editor__chips">
                  {metaTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setMetaTags((current) => current.filter((item) => item !== tag))}
                      title="移除标签"
                    >
                      {tag} ×
                    </button>
                  ))}
                </div>
                <div className="kr-tag-editor__input">
                  <input
                    autoFocus
                    value={tagInput}
                    placeholder="输入标签，按 Enter 添加"
                    onChange={(event) => setTagInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        const tag = tagInput.trim();
                        if (tag && !metaTags.includes(tag)) setMetaTags([...metaTags, tag]);
                        setTagInput('');
                      }
                      if (event.key === 'Escape') setMetaEdit(null);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const tag = tagInput.trim();
                      if (tag && !metaTags.includes(tag)) setMetaTags([...metaTags, tag]);
                      setTagInput('');
                    }}
                  >
                    添加
                  </button>
                </div>
              </div>
            ) : (
              <label className="kr-modal__field">
                {metaEdit.field === 'name' ? '文献标题' : '作者'}
                <input
                  autoFocus
                  value={metaValue}
                  onChange={(event) => setMetaValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      saveMetaEdit();
                    }
                    if (event.key === 'Escape') setMetaEdit(null);
                  }}
                />
              </label>
            )}
            {metaError ? (
              <p className="kr-modal__error" role="alert">
                {metaError}
              </p>
            ) : null}
            <div className="kr-modal__actions">
              <button type="button" className="kr-ghost" onClick={() => setMetaEdit(null)}>
                取消
              </button>
              <button type="button" className="kr-primary" onClick={saveMetaEdit}>
                保存
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {!selected ? (
        <>
          {settingsOverlay}
          {libraryDialogs}
          {documentInfoDialog}
          {workSuggestionsDialog}
          {importDuplicateDialog}
          {usageNoticeDialog}
        </>
      ) : null}
    </div>
    );
  }

  return (
    <>
      {libraryShell ? (
        <div style={{ display: selected ? 'none' : 'contents' }}>{libraryShell}</div>
      ) : null}
      <div style={{ display: selected ? 'contents' : 'none' }}>{readerShell}</div>
      {associateProjectTarget ? (
        <div
          className="kr-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAssociateProjectTarget(null);
          }}
        >
          <section
            className="kr-modal kr-modal--associate"
            role="dialog"
            aria-modal="true"
            aria-label="关联到项目"
          >
            <h2>关联到项目</h2>
            <p className="kr-muted">
              把《{associateProjectTarget.name}》加入项目：只保存关联，不移动或复制文献。
            </p>
            {projectsQuery.isLoading ? (
              <p className="kr-muted">正在读取项目…</p>
            ) : (projectsQuery.data ?? []).length === 0 ? (
              <p className="kr-muted">还没有项目。先到侧栏「项目」新建，再回来关联。</p>
            ) : (
              <ul className="kr-associate-projects">
                {(projectsQuery.data ?? []).map((project) => (
                  <li key={project.id}>
                    <span>{project.name}</span>
                    <button
                      type="button"
                      disabled={associateProjectBusyId === project.id}
                      onClick={() => void associateDocumentToProject(project)}
                    >
                      {associateProjectBusyId === project.id ? '加入中…' : '加入'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {associateProjectNotice ? (
              <p className="kr-modal__hint" role="status">
                {associateProjectNotice}
              </p>
            ) : null}
            <div className="kr-modal__actions">
              <button type="button" onClick={() => setAssociateProjectTarget(null)}>
                关闭
              </button>
            </div>
          </section>
        </div>
      ) : null}
      <IdeaCaptureOverlay
        open={ideaCaptureOpen}
        api={api}
        context={activeCaptureContext}
        onClose={() => {
          setIdeaCaptureOpen(false);
          setCaptureIdeaOverride(null);
        }}
        onSaved={() => {
          setCaptureIdeaOverride(null);
          // 收件箱计数/列表与笔记面板都从同一批查询刷新；Agent 实时写入走 notes SSE。
          void queryClient.invalidateQueries({ queryKey: ['ideas'] });
          void queryClient.invalidateQueries({ queryKey: ['notes'] });
          void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
          void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
        }}
        onOpenInbox={(ideaId) => {
          setIdeaCaptureOpen(false);
          setCaptureIdeaOverride(null);
          openIdeasView(ideaId ? { id: ideaId, status: 'inbox' } : undefined);
        }}
      />
      {tabGroupDialog}
      {onboardingTourOverlay}
    </>
  );
}

const ANNOTATION_COLORS: Record<string, string> = {
  yellow: '#ebc743',
  green: '#74ba6a',
  blue: '#66aadb',
  pink: '#e58cac',
  purple: '#b083d2',
  orange: '#efaa57'
};

/**
 * 把浮窗夹在窗口内：宽度/高度用元素当前实际尺寸量，不用估计值——
 * 批注弹窗里有摘引、输入框和操作行，实际高度常常比 300px 高得多，
 * 按固定 260/280 夹取会让它下半截跑到屏幕外。
 */
/**
 * OCR 模型有时不返回正文，而是返回一句描述（例如「图片中没有可识别的文字。」）。
 * 这类结果不能当成引文写进批注；区域内确实没有文字时也要给用户明确提示。
 */
function looksLikeOcrNoTextReply(text: string): boolean {
  const value = text.trim();
  if (!value) return true;
  return /(图片|图像|照片|截图|画面).{0,12}(没有|未|无法|不含).{0,8}(识别|检测|发现).{0,8}(到)?(任何)?(文字|文本)|(没有|未|无法).{0,8}(识别|检测|发现).{0,8}(到)?(任何)?(可识别|可见|有效)?(文字|文本)|no (recognizable |visible |detectable )?text/i.test(
    value
  );
}

function clampBoxToViewport(
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number } {
  return clampFixedBox(x, y, width, height, {
    width: window.innerWidth,
    height: window.innerHeight
  });
}

type SelectionStyle = 'highlight' | 'underline' | 'margin';

interface SelectionDraft {
  quote: string;
  rects: number[][];
  paragraphQuote?: string;
  paragraphRects?: number[][];
  /**
   * 选区锚点（页面内归一化坐标，0–1）。
   * 快捷菜单挂到窗口层后按当前页面矩形换算，缩放时不会二次缩放或错位。
   */
  anchor: { x: number; y: number };
  isRegion?: boolean;
  /**
   * 与这次选区明显重叠的已有批注（同页）。
   * 只是提示：用户可以把这段并入已有批注，也可以照常新建一条（不并入）。
   */
  overlaps?: Array<{ id: string; quote: string; page: number }>;
  /**
   * 跨页选区：每页一段（与批注的 segments 同形）。有值时落库以它为准，
   * `page / rects / quote` 只是给菜单/编辑器看的合并视图。
   */
  segments?: SelectionSegment[];
  /** 选区起始页；跨页时与菜单所在页可能不同。 */
  startPage?: number;
  /** 选区结束页（单页时等于 startPage）。 */
  endPage?: number;
  /** 跨页选区剔除了页眉页脚/页码/脚注（界面据此提示，不悄悄少字）。 */
  filtered?: boolean;
}

/**
 * 阅读器级的跨页选区草稿。
 *
 * 选区可能横跨多页，但快捷菜单只能挂在一页上（鼠标松开的那页），所以草稿由 ReaderView
 * 持有、只注入菜单所在页的 ReaderPage；菜单/编辑器仍复用页内那一套，不另写一份。
 */
interface CrossPageDraft {
  draft: SelectionDraft;
  /** 快捷菜单挂在哪一页（1 起）。 */
  menuPage: number;
}

function maskAppliesToPage(
  mask: {
    page: number;
    scope?: string;
    rangeStart?: number;
    rangeEnd?: number;
    excludePages?: number[];
  },
  page: number
): boolean {
  switch (mask.scope ?? (mask.page === 0 ? 'all' : 'page')) {
    case 'all':
      return true;
    case 'odd':
      return page % 2 === 1;
    case 'even':
      return page % 2 === 0;
    case 'range':
      return page >= (mask.rangeStart ?? 1) && page <= (mask.rangeEnd ?? page);
    case 'exclude':
      return !(mask.excludePages ?? []).includes(page);
    default:
      return mask.page === page;
  }
}

function hintBoxStyle(bbox: readonly number[] | undefined): CSSProperties | undefined {  if (!bbox || bbox.length !== 4) return undefined;
  const [x0, y0, x1, y1] = bbox;
  if (
    ![x0, y0, x1, y1].every(
      (value) => typeof value === 'number' && Number.isFinite(value)
    )
  ) {
    return undefined;
  }
  const left = Math.min(x0!, x1!);
  const top = Math.min(y0!, y1!);
  const width = Math.abs(x1! - x0!);
  const height = Math.abs(y1! - y0!);
  return {
    left: `${left * 100}%`,
    top: `${top * 100}%`,
    width: `${width * 100}%`,
    height: `${height * 100}%`
  };
}

const APP_CITE_NUMERIC = /\[(\d{1,3}(?:\s*[,，、\-–—~至]\s*\d{1,3})*)\]/g;
const APP_CITE_AUTHOR_YEAR =
  /\(\s*([A-Z][A-Za-zÀ-ÿ'’\-]{1,30})(?:\s+et\s+al\.?)?\s*,\s*((?:19|20)\d{2}[a-z]?)\s*\)/g;

function expandAppCitationLabels(body: string): string[] {
  const labels: string[] = [];
  for (const part of body.split(/[,，、]/)) {
    const range = part.match(/^(\d{1,3})\s*[-–—~至]\s*(\d{1,3})$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (end >= start && end - start <= 20) {
        for (let value = start; value <= end; value += 1) labels.push(String(value));
      }
      continue;
    }
    const single = part.trim().match(/^\d{1,3}$/);
    if (single) labels.push(single[0]);
  }
  return labels;
}

/** 一行文字里的引用标记（`[1]`、`[1–3]`、`(Smith, 2020)`）及其字符下标范围。 */
function citationMarkersInLine(
  text: string
): Array<{ labels: string[]; start: number; end: number }> {
  const markers: Array<{ labels: string[]; start: number; end: number }> = [];
  APP_CITE_NUMERIC.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = APP_CITE_NUMERIC.exec(text)) !== null) {
    const labels = expandAppCitationLabels(match[1] ?? '');
    if (labels.length > 0) {
      markers.push({ labels, start: match.index, end: match.index + match[0].length });
    }
  }
  APP_CITE_AUTHOR_YEAR.lastIndex = 0;
  while ((match = APP_CITE_AUTHOR_YEAR.exec(text)) !== null) {
    markers.push({
      labels: [`${match[1]} ${match[2]}`],
      start: match.index,
      end: match.index + match[0].length
    });
  }
  return markers.sort((left, right) => left.start - right.start);
}

/**
 * 点击正文某一点时，命中哪条引用标记。
 *
 * 行数据来自 PDF 文本层（与文本层同一坐标口径），标记位置按字符比例估算；
 * 点在标记附近（同行、字符范围或行宽的 12% 内）才算命中，避免随便点正文就弹窗。
 */
function citationLabelsAtPoint(
  lines: ParagraphLine[],
  x: number,
  y: number
): string[] {
  const line = lines.find(
    (item) =>
      y >= item.top - 0.006 &&
      y <= item.bottom + 0.006 &&
      x >= item.left - 0.006 &&
      x <= item.right + 0.006
  );
  if (!line) return [];
  const text = line.text;
  if (!text) return [];
  const width = Math.max(1e-6, line.right - line.left);
  const xAt = (index: number): number => line.left + (index / Math.max(1, text.length)) * width;
  const markers = citationMarkersInLine(text);
  if (markers.length === 0) return [];
  const direct = markers.find(
    (marker) => x >= xAt(marker.start) - 0.006 && x <= xAt(marker.end) + 0.006
  );
  if (direct) return direct.labels;
  let best: (typeof markers)[number] | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const marker of markers) {
    const center = (xAt(marker.start) + xAt(marker.end)) / 2;
    const distance = Math.abs(x - center);
    if (distance < bestDistance) {
      best = marker;
      bestDistance = distance;
    }
  }
  const tolerance = Math.max(0.02, width * 0.12);
  return best && bestDistance <= tolerance ? best.labels : [];
}

function referenceEntrySummary(entry: ReferenceEntry): string {
  const parts = [entry.authors, entry.year, entry.title].filter((part) => part.trim());
  if (parts.length > 0) return parts.join(' · ');
  return entry.raw.length > 140 ? `${entry.raw.slice(0, 140)}…` : entry.raw;
}

/**
 * 文本层度量工具。
 *
 * 文本层 span 的宽度修正不能再读 getBoundingClientRect：阅读页缩放是对整帧做 CSS
 * transform，祖先 transform 会把量到的宽度一起放大。用它和目标宽度相除时，缩放越大
 * span 被压得越窄——文本层只盖住正文的 1/zoom，鼠标落空就没有选区，表现就是「放大后
 * 有时能选、有时选不中」。这里改用 canvas 在布局坐标系里量宽（不受 transform 影响），
 * 量的是同一字体、同一字号的文字宽度。
 */
let textLayerMeasureContext: CanvasRenderingContext2D | null = null;
const textLayerFontMetricCache = new Map<string, { ascent: number; descent: number }>();

function textLayerMeasureCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!textLayerMeasureContext) {
    textLayerMeasureContext = document.createElement('canvas').getContext('2d');
  }
  return textLayerMeasureContext;
}

function textLayerFontMetrics(family: string): { ascent: number; descent: number } {
  const cached = textLayerFontMetricCache.get(family);
  if (cached) return cached;
  let ascent = 0.8;
  let descent = 0.2;
  const context = textLayerMeasureCtx();
  if (context) {
    context.font = `100px ${family}`;
    const metrics = context.measureText('') as TextMetrics & {
      fontBoundingBoxAscent?: number;
      fontBoundingBoxDescent?: number;
    };
    const boxAscent = metrics.fontBoundingBoxAscent ?? 0;
    const rawDescent = metrics.fontBoundingBoxDescent;
    if (Number.isFinite(boxAscent) && boxAscent > 0) {
      ascent = boxAscent / 100;
      descent =
        typeof rawDescent === 'number' && Number.isFinite(rawDescent)
          ? Math.abs(rawDescent) / 100
          : 0.2;
    }
  }
  const value = { ascent, descent };
  textLayerFontMetricCache.set(family, value);
  return value;
}

function textLayerMeasureText(text: string, fontHeight: number, family: string): number {
  const context = textLayerMeasureCtx();
  if (!context) return 0;
  context.font = `${fontHeight}px ${family}`;
  return context.measureText(text).width;
}

function ReaderPage({
  pdf,
  api,
  documentId,
  pageNumber,
  width,
  defaultPageRatio = 1.414,
  renderQuality = 1,
  annotations,
  bookmarks = [],
  onOpenBookmark,
  pulseBookmarkId = null,
  masks,
  totalPages,
  locatedBoxes,
  references,
  onRequestReferences,
  onLocateReferenceEntry,
  onAddMask,
  onUpdateMask,
  onDeleteMask,
  onRecognizeRegions,
  onAskRegion,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onRecognizeRegion,
  onCreate,
  appendTarget,
  onAppendSegment,
  onBeginAppend,
  onPainted,
  onAddReference,
  onAskAgent,
  onCaptureIdea,
  crossDraft = null,
  onDismissCrossDraft
}: {
  pdf: PDFDocumentProxy;
  api: ApiClient;
  documentId: string;
  pageNumber: number;
  width: number;
  /** 全书默认页宽高比：首屏页面在图片加载前就用正确高度，避免打开时滚动位置跳动。 */
  defaultPageRatio?: number;
  /** 仅用于提高 canvas 内部分辨率（缩放停止后重绘），不影响页面布局尺寸。 */
  renderQuality?: number;
  annotations: AnnotationRecord[];
  /** 本页的页边书签（同一页可多条；由阅读器按页过滤后传入）。 */
  bookmarks?: BookmarkRecord[];
  /** 点击页边丝带：打开书签清单并聚焦这一条。 */
  onOpenBookmark?(page: number, bookmarkId: string): void;
  /** 刚被修改的书签：页面丝带做一次短脉冲，避免“改了没感觉”。 */
  pulseBookmarkId?: string | null;
  /** 本页生效的忽略区（页遮罩）：只用于渲染与右键管理，绘制由阅读器统一处理。 */
  masks: Array<{
    id: string;
    page: number;
    scope: string;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }>;
  totalPages: number;
  locatedBoxes?: number[][];
  /** 参考文献识别结果（正文点击引用标记时弹条目）。 */
  references?: DocumentReferences | null;
  /** 还没加载参考文献时，点引用标记触发的按需加载。 */
  onRequestReferences?(): void;
  /** 从弹窗跳到某条参考文献。 */
  onLocateReferenceEntry?(entryId: string): void;
  onAddMask(input: {
    page: number;
    scope?: 'page' | 'all' | 'odd' | 'even' | 'range' | 'exclude';
    rangeStart?: number;
    rangeEnd?: number;
    excludePages?: number[];
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }): void;
  onUpdateMask?(
    maskId: string,
    input: {
      scope?: 'page' | 'all' | 'odd' | 'even' | 'range' | 'exclude';
      page?: number;
      rangeStart?: number;
      rangeEnd?: number;
      excludePages?: number[];
      x0?: number;
      y0?: number;
      x1?: number;
      y1?: number;
    }
  ): void;
  onDeleteMask?(maskId: string): void;
  /**
   * 区域识别：一块区域可能跨页，按页逐个识别。单页时数组长度为 1。
   * 结果由阅读器统一排队、汇总展示。
   */
  onRecognizeRegions?(regions: Array<{
    page: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }>): void;
  /** 框选区域没有文字层时先做区域 OCR，再把识别文本交给阅读伙伴提问。 */
  onAskRegion?(regions: RegionOcrRequest[]): void;
  onUpdateAnnotation?(id: string, input: { content: string; color: string; style: string }): void;
  onDeleteAnnotation?(id: string): void;
  /** 对已有框选批注重新做区域 OCR（写回 quote）。 */
  onRecognizeRegion?(annotation: AnnotationRecord): Promise<void>;
  onCreate(input: {
    page: number;
    quote: string;
    rects: number[][];
    content: string;
    color: string;
    style: string;
    /** 跨页选区：每页一段；传了就按段落库（服务端派生 page/rects/quote）。 */
    segments?: SelectionSegment[];
  }): void;
  /**
   * 追加模式：选中文字或框选区域不再新建批注，而是并入这条已有批注（可以跨页继续追加）。
   * 为 null 表示不在追加模式。
   */
  appendTarget?: { id: string; label: string } | null;
  /** 选中文字追加到已有批注：由阅读器统一更新 segments（段数据是唯一真相）。框选区域由外层 finishRegionDrag 同样并入。 */
  onAppendSegment?(input: {
    targetId: string;
    page: number;
    rects: number[][];
    quote: string;
  }): void;
  /** 从批注浮窗进入追加模式：关闭浮窗后提示用户继续选文字。 */
  onBeginAppend?(annotation: AnnotationRecord): void;
  /** 本页首次 canvas 绘制完成（用于打开文献时等目标页画好再显示）。 */
  onPainted?(pageNumber: number): void;
  /** 把选中的文字/区域加为参考文献条目。 */
  onAddReference?(page: number, text: string): void;
  /** 把选中文本交给 Agent 作为上下文提问。 */
  onAskAgent?(page: number, quote: string): void;
  /** 把选中文字带页码记入灵感收件箱。 */
  onCaptureIdea?(page: number, quote: string): void;
  /**
   * 阅读器级的跨页选区草稿：只有快捷菜单所在的那一页会收到（其余页为 null）。
   * 菜单与编辑器复用页内同一套，区别只是草稿来源与落库时的 segments。
   */
  crossDraft?: CrossPageDraft | null;
  /** 关闭跨页选区草稿（页外点击、Esc、提交、换页时由 ReaderPage 回报）。 */
  onDismissCrossDraft?(): void;
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderedKeyRef = useRef('');
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const layoutLinesRef = useRef<ParagraphLine[]>([]);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [pageRatio, setPageRatio] = useState(defaultPageRatio);
  const [painted, setPainted] = useState(false);
  const paintedNotifiedRef = useRef(false);
  const [active, setActive] = useState(false);
  const [renderError, setRenderError] = useState('');
  const [renderAttempt, setRenderAttempt] = useState(0);
  /** 正文引用的弹窗：点 `[1]`、`(Smith, 2020)` 时显示对应条目。 */
  const [citationPopup, setCitationPopup] = useState<{
    label: string;
    /** 点击位置在页面内的归一化坐标，弹窗据此贴住正文且不随缩放放大。 */
    anchor: { x: number; y: number };
  } | null>(null);
  const citationPopRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<SelectionDraft | null>(null);
  const selectionMenuRef = useRef<HTMLDivElement | null>(null);
  /** 「复制」按钮的短暂反馈：成功/失败都要让用户看见，不能静默。 */
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyStateTimerRef = useRef(0);
  const [maskMenu, setMaskMenu] = useState<{
    id: string;
    page: number;
    x: number;
    y: number;
  } | null>(null);
  const [excludeEditor, setExcludeEditor] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const [maskEditing, setMaskEditing] = useState<{
    id: string;
    rect: { x0: number; y0: number; x1: number; y1: number };
  } | null>(null);
  // 遮罩对齐提示：只在编辑遮罩时取当前页文本行/文本项框，仅用于显示，不写任何数据。
  const pageDataHintQuery = useQuery({
    queryKey: ['page-data', documentId, pageNumber],
    queryFn: () => api.getPageData(documentId, pageNumber),
    enabled: Boolean(maskEditing)
  });
  const maskDragRef = useRef<{
    startX: number;
    startY: number;
    rect: { x0: number; y0: number; x1: number; y1: number };
  } | null>(null);
  const maskResizeRef = useRef<{
    corner: 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    rect: { x0: number; y0: number; x1: number; y1: number };
  } | null>(null);
  const [selectionRects, setSelectionRects] = useState<number[][]>([]);
  /**
   * 当前生效的选区草稿：跨页选区由阅读器注入（只注入菜单所在页），单页选区用本页 state。
   * 菜单、编辑器、复制、提问都只认这一份，避免跨页与单页走成两套逻辑。
   */
  const activeDraft: SelectionDraft | null = crossDraft?.draft ?? draft;
  const draftPage = activeDraft?.startPage ?? pageNumber;
  const draftEndPage = activeDraft?.endPage ?? draftPage;
  const selectionQuestion = activeDraft
    ? selectionQuestionRequest(activeDraft, pageNumber)
    : null;
  const draftPageLabel =
    draftEndPage !== draftPage ? `${draftPage}–${draftEndPage}` : String(draftPage);
  const crossDraftRef = useRef<CrossPageDraft | null>(crossDraft);
  crossDraftRef.current = crossDraft;
  const dismissCrossDraftRef = useRef(onDismissCrossDraft);
  dismissCrossDraftRef.current = onDismissCrossDraft;
  /** 区域框选菜单里的「忽略范围」二级选择是否展开。 */
  const [maskScopeChoice, setMaskScopeChoice] = useState(false);
  /** 关掉当前草稿（跨页草稿要同时通知阅读器清掉，否则菜单会留在页面上）。 */
  const clearDraft = (): void => {
    setDraft(null);
    setSelectionRects([]);
    setCopyState('idle');
    setMaskScopeChoice(false);
    if (crossDraftRef.current) dismissCrossDraftRef.current?.();
  };
  const [activeAnnotation, setActiveAnnotation] = useState<AnnotationRecord | null>(null);
  const [activeAnnotationNote, setActiveAnnotationNote] = useState('');
  const [activeAnnotationColor, setActiveAnnotationColor] = useState('yellow');
  const [activeAnnotationStyle, setActiveAnnotationStyle] = useState('highlight');
  /** 批注浮窗里「重新识别区域文字」的进行状态与结果提示。 */
  const [regionOcrPending, setRegionOcrPending] = useState(false);
  const [regionOcrNotice, setRegionOcrNotice] = useState('');
  /** 当前浮窗批注的区间与页码：多段批注要逐段列出原文，不能让用户以为只标了一句。 */
  const activeSegments = activeAnnotation ? annotationSegmentsOf(activeAnnotation) : [];
  const activePages = activeAnnotation ? annotationPages(activeAnnotation) : [];
  const activeHasRects = activeSegments.some((segment) => segment.rects.length > 0);
  const [annotationPopoverPos, setAnnotationPopoverPos] = useState({ x: 420, y: 120 });
  const annotationPopoverRef = useRef<HTMLDivElement | null>(null);
  const [annotationPopoverDrag, setAnnotationPopoverDrag] = useState<{
    offsetX: number;
    offsetY: number;
  } | null>(null);

  // 打开、窗口变化、用户拖右下角改大小时，都按元素真实尺寸重新夹回窗口内。
  useLayoutEffect(() => {
    if (!activeAnnotation) return;
    const element = annotationPopoverRef.current;
    if (!element) return;
    const apply = (): void => {
      setAnnotationPopoverPos((current) => {
        const next = clampBoxToViewport(
          current.x,
          current.y,
          element.offsetWidth,
          element.offsetHeight
        );
        return next.x === current.x && next.y === current.y ? current : next;
      });
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
    };
  }, [activeAnnotation]);

  useEffect(() => {
    if (!annotationPopoverDrag) return;
    const move = (event: PointerEvent): void => {
      const element = annotationPopoverRef.current;
      setAnnotationPopoverPos(
        clampBoxToViewport(
          event.clientX - annotationPopoverDrag.offsetX,
          event.clientY - annotationPopoverDrag.offsetY,
          element?.offsetWidth ?? 360,
          element?.offsetHeight ?? 320
        )
      );
    };
    const up = (): void => setAnnotationPopoverDrag(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [annotationPopoverDrag]);
  const [annotationEditor, setAnnotationEditor] = useState<{
    style: SelectionStyle;
    color: string;
  } | null>(null);
  /**
   * 打开批注编辑器时快照的选区。
   * 菜单按钮的 pointerdown 会被全局“点外面关闭”监听看到，draft 可能先被清掉；
   * 编辑器不能因此打不开或保存空选区（v0.1.49 修复“点批注没反应”）。
   */
  const [annotationEditorDraft, setAnnotationEditorDraft] = useState<SelectionDraft | null>(null);
  const editorDraft: SelectionDraft | null = annotationEditorDraft ?? activeDraft;
  const editorPage = editorDraft?.startPage ?? pageNumber;
  const editorEndPage = editorDraft?.endPage ?? editorPage;
  const editorPageLabel =
    editorEndPage !== editorPage ? `${editorPage}–${editorEndPage}` : String(editorPage);
  const openAnnotationEditor = (nextStyle: SelectionStyle, nextColor: string): void => {
    if (!activeDraft) return;
    setAnnotationEditorDraft(activeDraft);
    setAnnotationEditor({ style: nextStyle, color: nextColor });
  };
  const closeAnnotationEditor = (): void => {
    setAnnotationEditor(null);
    setAnnotationEditorDraft(null);
  };
  // 与 v0.1.48 一致的拖拽定位实现：编辑器用 fixed 坐标，按住标题栏拖动；
  // 首次打开居中，之后保留上次位置并夹在视口内。
  const [annotationEditorPos, setAnnotationEditorPos] = useState({ x: 0, y: 0 });
  const annotationEditorRef = useRef<HTMLDivElement | null>(null);
  const [annotationEditorDrag, setAnnotationEditorDrag] = useState<{
    offsetX: number;
    offsetY: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (!annotationEditor) return;
    const element = annotationEditorRef.current;
    if (!element) return;
    const apply = (): void => {
      setAnnotationEditorPos((current) => {
        const width = element.offsetWidth || 460;
        const height = element.offsetHeight || 300;
        // 第一次打开居中；之后保留用户上次拖动后的位置（不再强制居中）。
        const base =
          current.x === 0 && current.y === 0
            ? {
                x: window.innerWidth / 2 - width / 2,
                y: window.innerHeight / 2 - height / 2
              }
            : current;
        const next = clampBoxToViewport(base.x, base.y, width, height);
        return next.x === current.x && next.y === current.y ? current : next;
      });
    };
    apply();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', apply);
      return () => window.removeEventListener('resize', apply);
    }
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
    };
  }, [annotationEditor]);
  useEffect(() => {
    if (!annotationEditorDrag) return;
    const move = (event: PointerEvent): void => {
      const element = annotationEditorRef.current;
      setAnnotationEditorPos(
        clampBoxToViewport(
          event.clientX - annotationEditorDrag.offsetX,
          event.clientY - annotationEditorDrag.offsetY,
          element?.offsetWidth ?? 460,
          element?.offsetHeight ?? 340
        )
      );
    };
    const up = (): void => setAnnotationEditorDrag(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    window.addEventListener('pointercancel', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [annotationEditorDrag]);
  const [style, setStyle] = useState<SelectionStyle>('highlight');
  const [note, setNote] = useState('');

  useEffect(
    () => () => {
      if (copyStateTimerRef.current) window.clearTimeout(copyStateTimerRef.current);
    },
    []
  );

  useEffect(() => {
    const dismiss = (event: MouseEvent | PointerEvent): void => {
      const target = event.target as Element | null;
      if (target?.closest('.kr-selection-actions, .kr-annotation-editor')) return;
      if (crossDraftRef.current) dismissCrossDraftRef.current?.();
      setDraft((current) => (current ? null : current));
      setAnnotationEditor((current) => (current ? null : current));
      setSelectionRects((current) => (current.length > 0 ? [] : current));
      setCopyState('idle');
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setDraft(null);
        setAnnotationEditor(null);
        setSelectionRects([]);
        setCopyState('idle');
        if (crossDraftRef.current) dismissCrossDraftRef.current?.();
      }
    };
    window.document.addEventListener('pointerdown', dismiss, true);
    const removeKeyDown = onHostKeyDown(onKey);
    return () => {
      window.document.removeEventListener('pointerdown', dismiss, true);
      removeKeyDown();
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const near = entries.some((entry) => entry.isIntersecting);
        setActive(near);
        // 不在这里清空 canvas：卸载/取消一次正在进行的 render 会留下白页。
        // 页面内容只在宽度变化或用户重试时重新绘制，滚动时直接复用。
      },
      { rootMargin: '2200px 0px' }
    );
    observer.observe(host);
    const fallback = window.setTimeout(() => {
      const rect = host.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) setActive(true);
    }, 900);
    return () => {
      window.clearTimeout(fallback);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!active || size || renderError) return;
    const timer = window.setTimeout(
      () => setRenderError('页面渲染超时，可以点击重试。'),
      12000
    );
    return () => window.clearTimeout(timer);
  }, [active, size, renderError]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setRenderError('');
    const render = async (): Promise<void> => {
      const renderKey = `${pageNumber}:${width}:${renderQuality}:${renderAttempt}`;
      if (renderedKeyRef.current === renderKey) return;
      const pdfPage = await pdf.getPage(pageNumber);
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      renderedKeyRef.current = renderKey;
      const base = pdfPage.getViewport({ scale: 1 });
      setPageRatio(base.height / base.width);
      const scale = width / base.width;
      const viewport = pdfPage.getViewport({ scale });
      // 1.5 倍内部像素在 Windows 高分屏上已足够清晰；2 倍会让整页画布内存翻倍。
      const dpr = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
      // 清晰度倍率只影响 canvas 内部分辨率，不影响页面布局/文本层坐标；
      // 缩放停止后提高倍率重绘，画面变清晰但不会引起重排或跳动。
      const quality = Math.max(1, Math.min(1.5, renderQuality));
      let pixelScale = scale * dpr * quality;
      let renderViewport = pdfPage.getViewport({ scale: pixelScale });
      // 单页位图上限 6MP：既能保证 1.5 倍缩放清晰度，又显著降低 GPU 内存/绘制压力。
      const maxPixels = 6_000_000;
      if (renderViewport.width * renderViewport.height > maxPixels) {
        pixelScale *= Math.sqrt(
          maxPixels / (renderViewport.width * renderViewport.height)
        );
        renderViewport = pdfPage.getViewport({ scale: pixelScale });
      }
      const offscreen = window.document.createElement('canvas');
      offscreen.width = Math.max(1, Math.ceil(renderViewport.width));
      offscreen.height = Math.max(1, Math.ceil(renderViewport.height));
      const offscreenContext = offscreen.getContext('2d');
      if (!offscreenContext) throw new Error('无法创建 Canvas 上下文');
      await pdfPage.render({
        canvasContext: offscreenContext,
        canvas: offscreen,
        viewport: renderViewport,
        intent: 'print'
      }).promise;
      if (cancelled) return;
      canvas.width = offscreen.width;
      canvas.height = offscreen.height;
      // 画布 CSS 尺寸由样式表统一为「铺满页面框」：缩放时页面框先按目标宽度变化、
      // 清晰位图稍后补上，位图会被浏览器拉伸到页面框而不是留下半页空白（批注/文本层不跳位）。
      const context = canvas.getContext('2d');
      if (!context) throw new Error('无法创建 Canvas 上下文');
      context.drawImage(offscreen, 0, 0);
      setSize({ width: viewport.width, height: viewport.height });
      // 首次绘制完成；由 ReaderView 决定何时显示整页，避免看到白页。
      setPainted(true);
      if (!paintedNotifiedRef.current) {
        paintedNotifiedRef.current = true;
        onPainted?.(pageNumber);
      }

      const layer = textLayerRef.current;
      if (!layer) return;
      layer.replaceChildren();
      layer.style.width = `${Math.floor(viewport.width)}px`;
      layer.style.height = `${Math.floor(viewport.height)}px`;
      const textContent = await pdfPage.getTextContent();
      if (cancelled) return;
      const layoutLines: ParagraphLine[] = [];
      let currentLine: {
        text: string;
        x0: number;
        x1: number;
        baseline: number;
        size: number;
        lastRight: number;
        lastFont: number;
      } | null = null;
      // 本行已创建的 span 几何：行结束时做一次行内补齐（见 tileLineSpans）。
      let lineSpans: Array<{
        span: HTMLSpanElement;
        left: number;
        advance: number;
        fontHeight: number;
        scale: number;
      }> = [];
      const tileLineSpans = (): void => {
        if (lineSpans.length === 0) return;
        const pads = lineSpanPaddingRights(lineSpans);
        lineSpans.forEach((entry, index) => {
          const pad = pads[index] ?? 0;
          // padding 在 span 的布局坐标里给出，除以 scaleX 换算成样式值；
          // 旋转项的 padding 同样随 rotate 变换方向，公式一致。
          if (pad > 0 && entry.scale > 0) {
            entry.span.style.paddingRight = `${(pad / entry.scale).toFixed(3)}px`;
          }
        });
        lineSpans = [];
      };
      const finishLine = (): void => {
        if (!currentLine) return;
        const text = currentLine.text.replace(/\s+/g, ' ').trim();
        if (text && currentLine.x1 > currentLine.x0) {
          layoutLines.push({
            text,
            left: Math.max(0, Math.min(1, currentLine.x0 / viewport.width)),
            top: Math.max(
              0,
              Math.min(1, (currentLine.baseline - currentLine.size) / viewport.height)
            ),
            right: Math.min(1, currentLine.x1 / viewport.width),
            bottom: Math.min(1, currentLine.baseline / viewport.height),
            size: currentLine.size / viewport.height
          });
        }
        tileLineSpans();
        currentLine = null;
      };
      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        if (!item.str) {
          // PDF.js 用"空字符串 + hasEOL"标出版面行的结束。双栏页左右两栏的基线
          // 完全一样，只靠纵坐标会把两栏并成一行，段落识别就会横跨两栏。
          if ((item as { hasEOL?: boolean }).hasEOL) finishLine();
          continue;
        }
        const tx = Util.transform(viewport.transform, item.transform);
        const fontHeight =
          Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || (item.height ?? 0) * viewport.scale;
        if (!fontHeight) continue;
        const itemWidth = Math.max(0, (item.width ?? 0) * viewport.scale);
        const left = tx[4]!;
        const baseline = tx[5] ?? 0;
        const startsNewLine =
          currentLine == null ||
          Math.abs(baseline - currentLine.baseline) >
            0.55 * Math.max(fontHeight, currentLine.size) ||
          left - currentLine.x1 > Math.max(0.9 * Math.max(fontHeight, currentLine.size), 2) ||
          left + fontHeight < currentLine.x0;
        if (startsNewLine) {
          finishLine();
          currentLine = {
            text: '',
            x0: left,
            x1: left + itemWidth,
            baseline,
            size: fontHeight,
            lastRight: left + itemWidth,
            lastFont: fontHeight
          };
        }
        const line = currentLine as NonNullable<typeof currentLine>;
        const raw = item.str;
        const text = raw.replace(/\s+/g, ' ').trim();
        if (text) {
          const gap = left - line.lastRight;
          const separator =
            line.text && (gap > 0.18 * Math.max(fontHeight, line.lastFont) || /^\s/.test(raw))
              ? ' '
              : '';
          line.text += separator + text;
          line.lastRight = left + itemWidth;
          line.lastFont = fontHeight;
        }
        line.x0 = Math.min(line.x0, left);
        line.x1 = Math.max(line.x1, left + itemWidth);
        line.size = Math.max(line.size, fontHeight);
        if (text) {
          // 文本层 span 保留 PDF 的原始空格：宽度与 item.width 一一对应，不再用
          // text.length/item.str.length 估算——行尾空格会把最后一个字截掉一截，
          // 那一段既高亮不到、也点不中。
          const family =
            textContent.styles?.[item.fontName]?.fontFamily ?? '"Studianda Sans"';
          const metrics = textLayerFontMetrics(family);
          const baselineInBox =
            (fontHeight + (metrics.ascent - metrics.descent) * fontHeight) / 2;
          const angle = Math.atan2(tx[1] ?? 0, tx[0] ?? 1);
          const rotated = Math.abs(angle) > 0.001;
          // 个别 PDF 会把换行写进同一个文本项；span 保持单行，位置才和 PDF 一致。
          const spanText = raw.replace(/[\r\n]+/g, ' ');
          const span = window.document.createElement('span');
          span.textContent = spanText;
          span.style.left = `${
            rotated ? left + baselineInBox * Math.sin(angle) : left
          }px`;
          span.style.top = `${
            rotated ? baseline - baselineInBox * Math.cos(angle) : baseline - baselineInBox
          }px`;
          span.style.fontSize = `${fontHeight}px`;
          span.style.fontFamily = family;
          span.style.whiteSpace = 'pre';
          span.style.transformOrigin = '0 0';
          layer.appendChild(span);
          // 宽度在布局坐标系里量（canvas 不受页面缩放 transform 影响），再按 PDF 的
          // 实际步进宽度做 scaleX；缩放前后量出来的比例都一致。
          const measuredWidth = textLayerMeasureText(spanText, fontHeight, family);
          let appliedScale = 1;
          if (measuredWidth > 0 && itemWidth > 0) {
            const scaleX = itemWidth / measuredWidth;
            if (Math.abs(scaleX - 1) > 0.002) {
              span.style.transform = rotated
                ? `rotate(${angle}rad) scaleX(${scaleX})`
                : `scaleX(${scaleX})`;
              appliedScale = scaleX;
            } else if (rotated) {
              span.style.transform = `rotate(${angle}rad)`;
            }
          } else if (rotated) {
            span.style.transform = `rotate(${angle}rad)`;
          }
          lineSpans.push({
            span,
            left,
            // 视觉宽度：有 scaleX 时就是 PDF 项步进宽度；无变换时是文字自然
            // 量宽（OCR 层把宽度过写成 0 的项仍要按实际占位参与补齐计算）。
            advance: appliedScale !== 1 || measuredWidth <= 0 ? itemWidth : measuredWidth,
            fontHeight,
            scale: appliedScale
          });
        }
        if ((item as { hasEOL?: boolean }).hasEOL) finishLine();
      }
      finishLine();
      layoutLinesRef.current = layoutLines;
    };
    void render().catch((error: unknown) => {
      renderedKeyRef.current = '';
      if (!cancelled) {
        setRenderError(error instanceof Error ? error.message : '页面渲染失败');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [active, pdf, pageNumber, width, renderQuality, renderAttempt]);

  const rectsFor = (annotation: AnnotationRecord): number[][] =>
    annotationRectsOnPage(annotation, pageNumber);

  const startSelection = (): void => {
    if (!size || !textLayerRef.current || !canvasRef.current) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (!textLayerRef.current.contains(range.commonAncestorContainer)) return;
    // 新的单页选区出现时，阅读器上的跨页草稿（及其菜单）必须让位。
    if (crossDraftRef.current) dismissCrossDraftRef.current?.();
    // 选区文本可能跨行/跨段：中文去掉换行附带的空格，英文保留单词间空格，空行保留段落。
    const quote = normalizeQuoteText(selection.toString());
    if (!quote) return;
    const canvasRect = canvasRef.current.getBoundingClientRect();
    const rawRects = [...range.getClientRects()]
      .map(
        (rect): [number, number, number, number] => [
          Math.max(0, (rect.left - canvasRect.left) / canvasRect.width),
          Math.max(0, (rect.top - canvasRect.top) / canvasRect.height),
          Math.min(1, (rect.right - canvasRect.left) / canvasRect.width),
          Math.min(1, (rect.bottom - canvasRect.top) / canvasRect.height)
        ]
      )
      .filter((rect) => rect[2] - rect[0] > 0.002 && rect[3] - rect[1] > 0.002);
    // 同一行的多个文本项合并成一个高亮框（与跨页选区共用同一套阈值）。
    const rects = mergeSelectionRects(rawRects);
    if (rects.length === 0) return;
    // 追加模式：这一段直接并入目标批注，不弹新建菜单（允许跨页连续追加）。
    if (appendTarget && onAppendSegment) {
      onAppendSegment({ targetId: appendTarget.id, page: pageNumber, rects, quote });
      window.getSelection()?.removeAllRanges();
      setSelectionRects([]);
      setDraft(null);
      return;
    }
    setSelectionRects(rects);
    const bounds = range.getBoundingClientRect();
    const spans = [...textLayerRef.current.querySelectorAll('span')].sort(
      (left, right) => left.getBoundingClientRect().left - right.getBoundingClientRect().left
    );
    const lineItems: Array<{
      top: number;
      bottom: number;
      left: number;
      right: number;
      texts: string[];
      size: number;
    }> = [];
    for (const span of spans) {
      const rect = span.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const top = (rect.top - canvasRect.top) / canvasRect.height;
      const bottom = (rect.bottom - canvasRect.top) / canvasRect.height;
      const left = (rect.left - canvasRect.left) / canvasRect.width;
      const right = (rect.right - canvasRect.left) / canvasRect.width;
      const fontSize = Number.parseFloat(span.style.fontSize) || 0;
      const line = lineItems.find(
        (item) =>
          Math.abs(item.top - top) < 0.014 ||
          (top >= item.top - 0.006 && bottom <= item.bottom + 0.01)
      );
      if (line) {
        line.top = Math.min(line.top, top);
        line.bottom = Math.max(line.bottom, bottom);
        line.left = Math.min(line.left, left);
        line.right = Math.max(line.right, right);
        line.size = Math.max(line.size, fontSize);
        if (span.textContent) line.texts.push(span.textContent);
      } else {
        lineItems.push({
          top,
          bottom,
          left,
          right,
          size: fontSize,
          texts: span.textContent ? [span.textContent] : []
        });
      }
    }
    const selectionTop = Math.min(...rects.map((rect) => rect[1]!));
    const selectionBottom = Math.max(...rects.map((rect) => rect[3]!));
    const selectionLeft = Math.min(...rects.map((rect) => rect[0]!));
    const selectionRight = Math.max(...rects.map((rect) => rect[2]!));
    const aspect = canvasRect.height / Math.max(1, canvasRect.width);
    const domLines: ParagraphLine[] = [...lineItems]
      .sort((left, right) => left.top - right.top)
      .map((line) => ({
        text: line.texts.join(' ').replace(/\s+/g, ' ').trim(),
        left: line.left,
        right: line.right,
        top: line.top,
        bottom: line.bottom,
        size: line.size / Math.max(1, canvasRect.height)
      }))
      .filter((line) => line.text.length > 0);
    const layoutLines = layoutLinesRef.current;
    const candidateLines = layoutLines.length > 0 ? layoutLines : domLines;
    const coversSelection = (line: ParagraphLine): number => {
      const vertical =
        Math.min(line.bottom, selectionBottom) - Math.max(line.top, selectionTop);
      const horizontal =
        Math.min(line.right, selectionRight) - Math.max(line.left, selectionLeft);
      return vertical > 0 && horizontal > 0 ? vertical * horizontal : 0;
    };
    const bestLineIndex = (lines: ParagraphLine[]): number => {
      let best = -1;
      let score = 0;
      lines.forEach((line, index) => {
        const value = coversSelection(line);
        if (value > score) {
          score = value;
          best = index;
        }
      });
      return best;
    };
    let paragraph: ReturnType<typeof paragraphAt> = null;
    const candidateIndex = bestLineIndex(candidateLines);
    if (candidateIndex >= 0) {
      paragraph = paragraphAt(candidateLines, candidateIndex, aspect);
    } else if (layoutLines.length > 0 && domLines.length > 0) {
      // 文本层与结构化行对不上时退回按 DOM 行识别（例如页面上是复核后的文字层）。
      const fallbackIndex = bestLineIndex(domLines);
      if (fallbackIndex >= 0) paragraph = paragraphAt(domLines, fallbackIndex, aspect);
    }
    const paragraphQuote = paragraph?.quote ?? quote;
    // 段落侧线只存"段落左边缘的一条竖线"：整段 bbox 会盖住正文、让已批注段落
    // 里的文字无法再被选中（选文提问），而侧线本来只需要位置和高度。
    const paragraphRects: number[][] | undefined = paragraph
      ? [
          [
            paragraph.rect[0],
            paragraph.rect[1],
            Math.min(paragraph.rect[2], paragraph.rect[0] + 0.008),
            paragraph.rect[3]
          ]
        ]
      : undefined;
    setStyle('highlight');
    setNote('');
    // 与已有批注明显重叠时只提示"可并入"，不拦截新建：直接点下方样式仍然新建一条。
    // 这正是"重复关注同一句"的场景；是否并入由用户决定（也要允许不并入）。
    const overlaps = annotations
      .map((annotation) => {
        const boxes = annotationRectsOnPage(annotation, pageNumber);
        const ratio = boxes.reduce(
          (best, box) =>
            Math.max(
              best,
              ...rects.map((current) => rectOverlapRatio(current, box))
            ),
          0
        );
        return { annotation, ratio };
      })
      .filter((item) => item.ratio >= 0.5)
      .sort((left, right) => right.ratio - left.ratio)
      .slice(0, 3)
      .map(({ annotation }) => ({
        id: annotation.id,
        page: pageNumber,
        quote: annotationQuoteText(annotationSegmentsOf(annotation)).slice(0, 24)
      }));
    setDraft({
      quote,
      rects,
      paragraphQuote: paragraphQuote || quote,
      paragraphRects,
      overlaps,
      anchor: {
        // 归一化后再换算：缩放/滚动只改页面矩形，不改这个比例，菜单因此贴着原文而不被二次缩放。
        x: Math.max(
          0,
          Math.min(1, (bounds.left - canvasRect.left) / Math.max(1, canvasRect.width))
        ),
        y: Math.max(
          0,
          Math.min(1, (bounds.bottom - canvasRect.top) / Math.max(1, canvasRect.height))
        )
      }
    });
    setCopyState('idle');
  };

  const commit = (nextStyle: SelectionStyle, color: string): void => {
    // 优先用当前选区（与 v0.1.48 一致）；当前选区已被清空时用打开编辑器时的快照兜底。
    const target = activeDraft ?? annotationEditorDraft;
    if (!target) return;
    const targetPage = target.startPage ?? pageNumber;
    const paragraphQuote = nextStyle === 'margin' ? target.paragraphQuote : undefined;
    const paragraphRects = nextStyle === 'margin' ? target.paragraphRects : undefined;
    onCreate({
      page: targetPage,
      quote: paragraphQuote ?? target.quote,
      rects: paragraphRects ?? target.rects,
      content: note.trim(),
      color,
      style: nextStyle,
      // 跨页选区按段写库：服务端据 segments 派生 page/rects/quote，客户端不自己算镜像。
      ...(target.segments ? { segments: target.segments } : {})
    });
    setNote('');
    clearDraft();
    closeAnnotationEditor();
    window.getSelection()?.removeAllRanges();
  };

  /**
   * 复制选区原文：Clipboard API 失败时退回 execCommand，并给按钮一个短暂的
   * “已复制 / 复制失败”反馈。之前这里只有一句 void writeText，权限被拒或
   * 无安全上下文时用户看到的就是“点了没反应”。
   */
  const copyDraftQuote = async (): Promise<void> => {
    if (!activeDraft) return;
    const copied = await copyPlainText(activeDraft.quote);
    setCopyState(copied ? 'copied' : 'failed');
    if (copyStateTimerRef.current) window.clearTimeout(copyStateTimerRef.current);
    copyStateTimerRef.current = window.setTimeout(
      () => setCopyState('idle'),
      copied ? 1400 : 2400
    );
  };

  const pointAt = (event: { clientX: number; clientY: number }): { x: number; y: number } | null => {
    if (!canvasRef.current) return null;
    const rect = canvasRef.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    };
  };

  /** 页面归一化坐标命中的批注：后画的在上层，取最后一条。 */
  const annotationAtPoint = (x: number, y: number): AnnotationRecord | null => {
    let hit: AnnotationRecord | null = null;
    for (const annotation of annotations) {
      const boxes = annotationRectsOnPage(annotation, pageNumber);
      if (
        boxes.some(
          (box) => x >= box[0]! && x <= box[2]! && y >= box[1]! && y <= box[3]!
        )
      ) {
        hit = annotation;
      }
    }
    return hit;
  };

  const openAnnotationPopover = (
    annotation: AnnotationRecord,
    clientX: number,
    clientY: number
  ): void => {
    setActiveAnnotation(annotation);
    setActiveAnnotationNote(annotation.content);
    setActiveAnnotationColor(annotation.color || 'yellow');
    setActiveAnnotationStyle(annotation.style || 'highlight');
    setRegionOcrNotice('');
    setAnnotationPopoverPos({
      x: Math.max(8, Math.min(window.innerWidth - 380, clientX - 40)),
      y: Math.max(8, Math.min(window.innerHeight - 260, clientY + 12))
    });
  };

  /**
   * 页面级单击：批注覆盖层不再接收鼠标（否则已批注的段落里选不了文字），
   * 「点开批注」改由这里按矩形几何命中判定。拖选过（选区非折叠）就不算单击。
   */
  const handlePageClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    // portal 浮层（批注查看/编辑、选择菜单等）的合成事件会沿组件树冒泡到这里：
    // 它们实际挂在应用根下，不在页面 DOM 内。先按 DOM 归属过滤，否则点浮层里的
    // 「关闭」会按坐标再次命中下面的区域批注，把刚关掉的弹窗又打开。
    if (!isPageDomClick(hostRef.current, event.target)) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const point = pointAt(event);
    if (!point) return;
    const annotation = annotationAtPoint(point.x, point.y);
    if (!annotation) return;
    event.stopPropagation();
    openAnnotationPopover(annotation, event.clientX, event.clientY);
  };

  useEffect(() => {
    if (!citationPopup) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setCitationPopup(null);
    };
    const dismiss = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (target?.closest('.kr-cite-pop')) return;
      setCitationPopup(null);
    };
    const removeKeyDown = onHostKeyDown(onKey);
    window.document.addEventListener('pointerdown', dismiss, true);
    return () => {
      removeKeyDown();
      window.document.removeEventListener('pointerdown', dismiss, true);
    };
  }, [citationPopup]);

  const handleTextClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const host = hostRef.current;
    if (!host) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const bounds = host.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    // 批注覆盖层已不接收鼠标：点在批注上时优先打开批注，不弹引用标记。
    if (annotationAtPoint(x, y)) return;
    const labels = citationLabelsAtPoint(layoutLinesRef.current, x, y);
    if (labels.length === 0) {
      setCitationPopup(null);
      return;
    }
    event.stopPropagation();
    setCitationPopup({
      label: labels[0]!,
      // 保存原始点击位置（不预先夹取）：弹窗挂到窗口层后会按自身尺寸夹回视口。
      anchor: {
        x: Math.max(0, Math.min(1, x)),
        y: Math.max(0, Math.min(1, y))
      }
    });
    // 首次点引用时按需加载参考文献数据（面板没打开也没关系）。
    onRequestReferences?.();
  };

  // 弹窗内容：按引用标签找页面引用 → 条目；识别没覆盖到时按标签直接匹配条目兜底。
  const popupCitations =
    citationPopup && references
      ? (references.citations[String(pageNumber)] ?? []).filter(
          (citation) => citation.label === citationPopup.label
        )
      : [];
  const popupEntries: ReferenceEntry[] = [];
  const pushEntry = (entry: ReferenceEntry | undefined): void => {
    if (entry && !popupEntries.some((item) => item.id === entry.id)) popupEntries.push(entry);
  };
  for (const citation of popupCitations) {
    for (const id of citation.entryIds) {
      pushEntry(references?.entries.find((entry) => entry.id === id));
    }
  }
  if (popupEntries.length === 0 && references && citationPopup) {
    const label = citationPopup.label;
    if (/^\d{1,3}$/.test(label)) {
      for (const entry of references.entries) {
        if (entry.kind === 'end' && entry.label === label) pushEntry(entry);
      }
    } else {
      const space = label.lastIndexOf(' ');
      const surname = label.slice(0, space).trim().toLowerCase();
      const year = label.slice(space + 1).trim().toLowerCase();
      for (const entry of references.entries) {
        if (
          entry.year.toLowerCase() === year &&
          (entry.authors.toLowerCase().includes(surname) ||
            entry.raw.toLowerCase().includes(surname))
        ) {
          pushEntry(entry);
        }
      }
    }
  }

  // 页面框宽度（width）在缩放停止后会立刻变成目标值，但文本层 span 还是按上一次渲染的
  // 像素坐标定位的。先把整个文本层 transform 缩放到新宽度（和画布拉伸、百分比定位的
  // 批注层保持同一口径），等清晰位图与文本层重绘完成后自然回到 1，避免文本层/批注错位。
  const textScaleRaw = size && size.width > 0 ? width / size.width : 1;
  const textScale = Math.abs(textScaleRaw - 1) < 0.002 ? 1 : textScaleRaw;

  // 选区快捷菜单、引用弹窗挂到窗口层：按页面当前窗口矩形换算坐标，滚动/缩放时跟着原文走，
  // 但浮层尺寸不参与页面 transform，不会跟文献一起放大缩小。
  const readerScroll = hostRef.current?.closest<HTMLElement>('.kr-reader__scroll') ?? null;
  const selectionMenuPoint = useAnchoredViewportPoint(
    Boolean(activeDraft),
    readerScroll,
    hostRef.current,
    activeDraft?.anchor ?? null,
    { x: 0, y: 8 }
  );
  const selectionMenuPos = useClampedFixedPoint(
    Boolean(activeDraft),
    selectionMenuPoint,
    selectionMenuRef,
    { width: 360, height: 44 }
  );
  const citationPopPoint = useAnchoredViewportPoint(
    Boolean(citationPopup),
    readerScroll,
    hostRef.current,
    citationPopup?.anchor ?? null,
    { x: 6, y: 6 }
  );
  const citationPopPos = useClampedFixedPoint(
    Boolean(citationPopup),
    citationPopPoint,
    citationPopRef,
    { width: 260, height: 72 }
  );

  // 删除书签时查询会立刻少一条；保留一小段“离场副本”，让页面丝带也能渐隐消失。
  const [exitingBookmarks, setExitingBookmarks] = useState<BookmarkRecord[]>([]);
  const previousBookmarksRef = useRef<BookmarkRecord[]>(bookmarks);
  const bookmarkExitTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const previous = previousBookmarksRef.current;
    previousBookmarksRef.current = bookmarks;
    if (previous.length === 0) return;
    const currentIds = new Set(bookmarks.map((bookmark) => bookmark.id));
    const removed = previous.filter((bookmark) => !currentIds.has(bookmark.id));
    if (removed.length === 0) return;
    setExitingBookmarks(removed);
    if (bookmarkExitTimerRef.current) window.clearTimeout(bookmarkExitTimerRef.current);
    bookmarkExitTimerRef.current = window.setTimeout(() => {
      setExitingBookmarks([]);
      bookmarkExitTimerRef.current = null;
    }, 240);
  }, [bookmarks]);
  useEffect(
    () => () => {
      if (bookmarkExitTimerRef.current) window.clearTimeout(bookmarkExitTimerRef.current);
    },
    []
  );

  return (
    <div
      ref={hostRef}
      className="kr-pdf-page"
      data-page={pageNumber}
      onClick={handlePageClick}
      style={{
        width: `${Math.floor(width)}px`,
        aspectRatio: `${1} / ${pageRatio}`
      }}
    >
      <canvas
        ref={canvasRef}
        className={painted ? 'kr-page__image is-painted' : 'kr-page__image'}
        aria-hidden="true"
      />
      {renderError ? (
        <div className="kr-page-error" role="alert">
          <p>
            第 {pageNumber} 页渲染失败：{renderError}
          </p>
          <button
            type="button"
            onClick={() => {
              setRenderError('');
              setSize(null);
              setRenderAttempt((value) => value + 1);
            }}
          >
            重试这一页
          </button>
        </div>
      ) : null}
      <div className={`kr-highlights${appendTarget ? ' is-appending' : ''}`} aria-hidden>
        {maskEditing && pageDataHintQuery.data ? (
          <>
            {pageDataHintQuery.data.lines.map((line, index) => (
              <span
                key={`text-line-hint-${index}`}
                className="kr-text-line-hint"
                style={hintBoxStyle(line.bbox)}
              />
            ))}
            {(pageDataHintQuery.data.spans ?? []).map((span, index) => (
              <span
                key={`text-span-hint-${index}`}
                className="kr-text-span-hint"
                style={hintBoxStyle(span.bbox)}
              />
            ))}
            <span className="kr-text-hint-legend">
              细框=文本行，虚线框=文本项（用于对齐无关区域）
            </span>
          </>
        ) : null}
        {masks.map((mask) => {
          const editing = maskEditing?.id === mask.id;
          const rect = editing ? maskEditing.rect : mask;
          return (
          <div
            key={mask.id}
            className={`kr-page-mask${editing ? ' is-editing' : ''}${
              editing ? ' is-resizing' : ''
            }`}
            title="忽略区（非正文）：右键可改范围、调整或删除"
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMaskMenu({
                id: mask.id,
                page: mask.page || pageNumber,
                x: event.clientX,
                y: event.clientY
              });
            }}
            onPointerDown={
              editing
                ? (event) => {
                    event.stopPropagation();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    maskDragRef.current = {
                      startX: event.clientX,
                      startY: event.clientY,
                      rect: { x0: rect.x0, y0: rect.y0, x1: rect.x1, y1: rect.y1 }
                    };
                  }
                : undefined
            }
            onPointerMove={
              editing
                ? (event) => {
                    const drag = maskDragRef.current;
                    const host = hostRef.current;
                    if (!drag || !host) return;
                    const bounds = host.getBoundingClientRect();
                    const dx = (event.clientX - drag.startX) / bounds.width;
                    const dy = (event.clientY - drag.startY) / bounds.height;
                    const width = drag.rect.x1 - drag.rect.x0;
                    const height = drag.rect.y1 - drag.rect.y0;
                    const x0 = Math.min(1 - width, Math.max(0, drag.rect.x0 + dx));
                    const y0 = Math.min(1 - height, Math.max(0, drag.rect.y0 + dy));
                    setMaskEditing({
                      id: mask.id,
                      rect: { x0, y0, x1: x0 + width, y1: y0 + height }
                    });
                  }
                : undefined
            }
            onPointerUp={
              editing
                ? () => {
                    const current = maskEditing;
                    maskDragRef.current = null;
                    if (current) {
                      onUpdateMask?.(current.id, current.rect);
                    }
                    setMaskEditing(null);
                  }
                : undefined
            }
            style={{
              left: `${rect.x0 * 100}%`,
              top: `${rect.y0 * 100}%`,
              width: `${(rect.x1 - rect.x0) * 100}%`,
              height: `${(rect.y1 - rect.y0) * 100}%`
            }}
          >
            {editing
              ? (['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                  <span
                    key={corner}
                    className={`kr-mask-handle kr-mask-handle--${corner}`}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      event.currentTarget.setPointerCapture(event.pointerId);
                      maskResizeRef.current = {
                        corner,
                        startX: event.clientX,
                        startY: event.clientY,
                        rect: { x0: rect.x0, y0: rect.y0, x1: rect.x1, y1: rect.y1 }
                      };
                    }}
                    onPointerMove={(event) => {
                      const drag = maskResizeRef.current;
                      const host = hostRef.current;
                      if (!drag || !host) return;
                      const bounds = host.getBoundingClientRect();
                      const dx = (event.clientX - drag.startX) / bounds.width;
                      const dy = (event.clientY - drag.startY) / bounds.height;
                      const next = { ...drag.rect };
                      if (drag.corner.includes('w')) next.x0 = Math.min(
                        next.x1 - 0.01,
                        Math.max(0, drag.rect.x0 + dx)
                      );
                      if (drag.corner.includes('e')) next.x1 = Math.max(
                        next.x0 + 0.01,
                        Math.min(1, drag.rect.x1 + dx)
                      );
                      if (drag.corner.includes('n')) next.y0 = Math.min(
                        next.y1 - 0.01,
                        Math.max(0, drag.rect.y0 + dy)
                      );
                      if (drag.corner.includes('s')) next.y1 = Math.max(
                        next.y0 + 0.01,
                        Math.min(1, drag.rect.y1 + dy)
                      );
                      setMaskEditing({ id: mask.id, rect: next });
                    }}
                    onPointerUp={() => {
                      maskResizeRef.current = null;
                      const current = maskEditing;
                      if (current) onUpdateMask?.(current.id, current.rect);
                      setMaskEditing(null);
                    }}
                  />
                ))
              : null}
          </div>
          );
        })}
        {locatedBoxes?.map((rect, index) => (
          <div
            key={`located-${index}`}
            className="kr-located"
            style={{
              left: `${rect[0]! * 100}%`,
              top: `${rect[1]! * 100}%`,
              width: `${(rect[2]! - rect[0]!) * 100}%`,
              height: `${(rect[3]! - rect[1]!) * 100}%`
            }}
          />
        ))}
        {size
          ? annotations.flatMap((annotation) => {
              const annotationStyle = annotation.style || 'highlight';
              const rawRects = rectsFor(annotation);
              const displayRects =
                annotationStyle === 'margin' && rawRects.length > 0
                  ? [
                      [
                        Math.min(...rawRects.map((rect) => rect[0]!)),
                        Math.min(...rawRects.map((rect) => rect[1]!)),
                        Math.min(...rawRects.map((rect) => rect[0]!)) + 0.008,
                        Math.max(...rawRects.map((rect) => rect[3]!))
                      ]
                    ]
                  : rawRects;
              return displayRects.map((rect, index) => {
                const color = ANNOTATION_COLORS[annotation.color] ?? ANNOTATION_COLORS.yellow!;
                const underline = annotationStyle === 'underline';
                const margin = annotationStyle === 'margin';
                const region = annotationStyle === 'region';
                return (
                  <div
                    key={`${annotation.id}-${index}`}
                    className={`kr-highlight kr-highlight--${annotationStyle}`}
                    style={{
                      left: `${rect[0]! * 100}%`,
                      top: `${rect[1]! * 100}%`,
                      width: `${(rect[2]! - rect[0]!) * 100}%`,
                      height: `${(rect[3]! - rect[1]!) * 100}%`,
                      background: underline
                        ? 'transparent'
                        : margin
                          ? 'transparent'
                          : `${color}47`,
                      borderBottom: underline ? `3px solid ${color}` : '2px solid transparent',
                      borderLeft: margin ? `2px solid ${color}` : undefined,
                      color: margin ? color : undefined,
                      border: region ? `2px solid ${color}` : undefined,
                      ['--kr-annotation-color' as string]: color
                    }}
                  />
                );
              });
            })
          : null}
      </div>
      <div
        ref={textLayerRef}
        className="kr-text-layer"
        style={textScale === 1 ? undefined : { transform: `scale(${textScale})` }}
        onMouseUp={startSelection}
        onClick={handleTextClick}
      />
      {bookmarks.length > 0 || exitingBookmarks.length > 0 ? (
        <div className="kr-page-bookmarks" aria-label="本页书签">
          {bookmarks.slice(0, 4).map((bookmark, index) => (
            <button
              key={bookmark.id}
              type="button"
              className={`kr-page-bookmark${
                pulseBookmarkId === bookmark.id ? ' is-pulse' : ''
              }`}
              style={{
                right: `${8 + index * 26}px`,
                animationDelay: `${index * 36}ms`
              }}
              title={`第 ${pageNumber} 页${bookmark.label ? ` · ${bookmark.label}` : ''}`}
              aria-label={`第 ${pageNumber} 页书签${bookmark.label ? `：${bookmark.label}` : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                onOpenBookmark?.(pageNumber, bookmark.id);
              }}
            >
              <BookmarkRibbon
                shape={bookmark.shape}
                color={bookmark.color}
                pattern={bookmark.pattern}
                width={bookmark.shape === 'E' ? 14 : 24}
              />
              <span className="kr-page-bookmark__label">
                第 {pageNumber} 页
                {bookmark.label ? ` · ${bookmark.label}` : ''}
              </span>
            </button>
          ))}
          {exitingBookmarks.map((bookmark, index) => (
            <div
              key={`exiting-${bookmark.id}`}
              className="kr-page-bookmark is-removing"
              style={{ right: `${8 + (bookmarks.length + index) * 26}px` }}
              aria-hidden="true"
            >
              <BookmarkRibbon
                shape={bookmark.shape}
                color={bookmark.color}
                pattern={bookmark.pattern}
                width={bookmark.shape === 'E' ? 14 : 24}
              />
            </div>
          ))}
          {bookmarks.length > 4 ? (
            <button
              type="button"
              className="kr-page-bookmarks__more"
              title={`本页还有 ${bookmarks.length - 4} 条书签`}
              aria-label={`本页还有 ${bookmarks.length - 4} 条书签`}
              onClick={(event) => {
                event.stopPropagation();
                onOpenBookmark?.(pageNumber, bookmarks[4]!.id);
              }}
            >
              +{bookmarks.length - 4}
            </button>
          ) : null}
        </div>
      ) : null}
      {citationPopup
        ? createPortal(
            <div
              ref={citationPopRef}
              className="kr-cite-pop"
              style={{
                left: citationPopPos?.x ?? -9999,
                top: citationPopPos?.y ?? -9999
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="kr-cite-pop__head">
                <strong>引用 {citationPopup.label}</strong>
                <button
                  type="button"
                  aria-label="关闭引用弹窗"
                  onClick={() => setCitationPopup(null)}
                >
                  ×
                </button>
              </div>
              {!references ? (
                <p className="kr-cite-pop__empty">正在识别参考文献…</p>
              ) : popupEntries.length === 0 ? (
                <p className="kr-cite-pop__empty">未在参考文献表中找到对应条目。</p>
              ) : (
                <ul>
                  {popupEntries.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onLocateReferenceEntry?.(entry.id);
                          setCitationPopup(null);
                        }}
                      >
                        {referenceEntrySummary(entry)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>,
            getAppPortalRoot()
          )
        : null}
      {activeDraft?.isRegion
        ? activeDraft.rects.map((rect, index) => (
            <div
              key={`region-selection-${index}`}
              className="kr-region-selection"
              style={{
                left: `${rect[0]! * 100}%`,
                top: `${rect[1]! * 100}%`,
                width: `${(rect[2]! - rect[0]!) * 100}%`,
                height: `${(rect[3]! - rect[1]!) * 100}%`
              }}
            />
          ))
        : null}
      {activeDraft
        ? createPortal(
            <div
              ref={selectionMenuRef}
              className="kr-selection-actions"
              style={{
                // 坐标由 useAnchoredViewportPoint/useClampedFixedPoint 量出来；
                // 首帧先放到视口外，避免在旧位置闪一下。
                left: selectionMenuPos?.x ?? -9999,
                top: selectionMenuPos?.y ?? -9999
              }}
              onMouseDown={(event) => event.preventDefault()}
            >
              {activeDraft.isRegion ? (
                <span className="kr-selection-actions__hint">框选区域</span>
              ) : null}
              {activeDraft.segments && activeDraft.segments.length > 1 ? (
                <span className="kr-selection-actions__hint">
                  第 {draftPageLabel} 页 · {activeDraft.segments.length} 段
                </span>
              ) : null}
              {activeDraft.filtered ? (
                <span
                  className="kr-selection-actions__hint"
                  title="页眉页脚与页边页码不会进入引文；同时选中正文时脚注也不会进入，单独选脚注仍照原样保留"
                >
                  已排除页眉页脚 / 页码 / 脚注
                </span>
              ) : null}
              {activeDraft.isRegion ? (
                <>
                  <button
                    type="button"
                    title="识别这块区域的文字（只识别，不创建批注；跨页时逐页识别）"
                    onClick={() => {
                      onRecognizeRegions?.(
                        regionsFromSelectionDraft(activeDraft, pageNumber)
                      );
                      clearDraft();
                    }}
                  >
                    识别文字
                  </button>
                  {/* 「屏蔽」不再是一个模式：框完这块区域直接选忽略范围即可。 */}
                  {activeDraft.segments && activeDraft.segments.length > 1 ? null : maskScopeChoice ? (
                    <>
                      <span className="kr-selection-actions__hint">忽略范围：</span>
                      {(
                        [
                          ['page', '仅当前页'],
                          ['all', '所有页'],
                          ['odd', '奇数页'],
                          ['even', '偶数页'],
                          ['range', '本页到末页']
                        ] as const
                      ).map(([scope, label]) => (
                        <button
                          key={scope}
                          type="button"
                          onClick={() => {
                            const rect = activeDraft.rects[0];
                            if (rect) {
                              onAddMask?.({
                                page: pageNumber,
                                scope,
                                x0: rect[0] ?? 0,
                                y0: rect[1] ?? 0,
                                x1: rect[2] ?? 1,
                                y1: rect[3] ?? 1
                              });
                            }
                            clearDraft();
                          }}
                        >
                          {label}
                        </button>
                      ))}
                      <button type="button" onClick={() => setMaskScopeChoice(false)}>
                        返回
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      title="把这块区域标记为非正文（忽略区）：不参与识别、检索、翻译与选区/复制；之后在页面上右键可改范围或删除"
                      onClick={() => setMaskScopeChoice(true)}
                    >
                      忽略此区域…
                    </button>
                  )}
                </>
              ) : (
                <>
                </>
              )}
              {!activeDraft.isRegion &&
              activeDraft.overlaps &&
              activeDraft.overlaps.length > 0 ? (
                <div className="kr-selection-actions__overlap">
                  <span className="kr-selection-actions__hint">这段文字已有批注：</span>
                  {activeDraft.overlaps.map((overlap) => (
                    <button
                      key={overlap.id}
                      type="button"
                      title={`把这一段并入第 ${overlap.page} 页的已有批注（之后仍可继续追加）`}
                      onClick={() => {
                        onAppendSegment?.({
                          targetId: overlap.id,
                          page: draftPage,
                          rects: activeDraft.rects,
                          quote: activeDraft.quote
                        });
                        clearDraft();
                        window.getSelection()?.removeAllRanges();
                      }}
                    >
                      并入「{overlap.quote || `第 ${overlap.page} 页批注`}」
                    </button>
                  ))}
                  <span className="kr-selection-actions__hint">或直接选下方样式新建，不并入。</span>
                </div>
              ) : null}
              {/* 用 pointerdown 打开：这是唯一既不会被全局“点外面关闭”提前卸载按钮、
                  也不依赖 click 合成的事件；preventDefault 顺便保住选区。 */}
              <button
                type="button"
                onPointerDown={(event) => {
                  event.preventDefault();
                  openAnnotationEditor('highlight', 'yellow');
                }}
              >高亮</button>
              <button
                type="button"
                onPointerDown={(event) => {
                  event.preventDefault();
                  openAnnotationEditor('underline', 'yellow');
                }}
              >下划线</button>
              {/* 跨页选区没有「本页的一整段」可言，段落侧线会变成每页各一条，不给这个入口。 */}
              {activeDraft.segments ? null : (
                <button
                  type="button"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    openAnnotationEditor('margin', 'yellow');
                  }}
                >段落批注</button>
              )}
              {activeDraft.quote || activeDraft.isRegion ? (
                <button
                  type="button"
                  title="把选中的文字（或框选区域）加为本篇文献的参考文献条目，可在右侧「阅读伙伴 → 参考」中继续编辑"
                  onClick={() => {
                    onAddReference?.(
                      draftPage,
                      activeDraft.isRegion ? `（第 ${pageNumber} 页框选区域）` : activeDraft.quote
                    );
                    clearDraft();
                  }}
                >
                  加为参考文献
                </button>
              ) : null}
              {selectionQuestion ? (
                <button
                  type="button"
                  title={
                    selectionQuestion.kind === 'text'
                      ? '把这段文字作为上下文，在阅读伙伴中提问'
                      : '识别框选区域的文字，并在阅读伙伴中提问（扫描页会先做区域 OCR）'
                  }
                  onClick={() => {
                    if (selectionQuestion.kind === 'text') {
                      onAskAgent?.(draftPage, selectionQuestion.quote);
                    } else {
                      onAskRegion?.(selectionQuestion.regions);
                    }
                    clearDraft();
                  }}
                >
                  提问
                </button>
              ) : null}
              {activeDraft.quote ? (
                <button
                  type="button"
                  title="把选中文字连同页码记入灵感收件箱，稍后整理成笔记或待办"
                  onClick={() => {
                    onCaptureIdea?.(draftPage, activeDraft.quote);
                    clearDraft();
                  }}
                >
                  记为灵感
                </button>
              ) : null}
              {activeDraft.quote ? (
                <button
                  type="button"
                  className={`kr-selection-actions__copy${
                    copyState === 'copied'
                      ? ' is-copied'
                      : copyState === 'failed'
                        ? ' is-failed'
                        : ''
                  }`}
                  title={
                    copyState === 'failed'
                      ? '复制失败：请手动选中文字后按 Ctrl+C'
                      : '复制选中的文字'
                  }
                  onClick={() => void copyDraftQuote()}
                >
                  {copyState === 'copied'
                    ? '已复制'
                    : copyState === 'failed'
                      ? '复制失败'
                      : '复制'}
                </button>
              ) : null}
            </div>,
            getAppPortalRoot()
          )
        : null}
      {annotationEditor && editorDraft
        ? createPortal(
            <div
          className="kr-annotation-editor-backdrop"
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => {
                if (event.target === event.currentTarget) closeAnnotationEditor();
              }}
            >
              <div
                ref={annotationEditorRef}
                className="kr-annotation-editor"
                role="dialog"
                aria-modal="true"
                aria-label="添加批注"
                style={{
                  position: 'fixed',
                  left: annotationEditorPos.x,
                  top: annotationEditorPos.y,
                  margin: 0
                }}
                onMouseDown={(event) => event.stopPropagation()}
              >
            <header
              onPointerDown={(event) => {
                // 只响应标题栏上的拖拽；「清空」按钮仍走自己的点击。
                if ((event.target as Element | null)?.closest('button')) return;
                const rect = event.currentTarget.parentElement?.getBoundingClientRect();
                if (!rect) return;
                setAnnotationEditorDrag({
                  offsetX: event.clientX - rect.left,
                  offsetY: event.clientY - rect.top
                });
              }}
            >
              <strong>添加批注 · 第 {editorPageLabel} 页</strong>
              <button
                type="button"
                className="kr-annotation-editor__reset"
                onClick={() => {
                  setNote('');
                  setAnnotationEditor({ style: 'highlight', color: 'yellow' });
                }}
              >清空</button>
            </header>
            <blockquote>
              {annotationEditor.style === 'margin' && editorDraft.paragraphQuote
                ? editorDraft.paragraphQuote
                : editorDraft.quote || '区域批注'}
            </blockquote>
            <textarea
              value={note}
              placeholder="写下想法，或直接保存原文高亮"
              onChange={(event) => setNote(event.target.value)}
            />
            <div className="kr-annotation-editor__row">
              <label>标记颜色
                <select
                  value={annotationEditor.color}
                  onChange={(event) => setAnnotationEditor({ ...annotationEditor, color: event.target.value })}
                >
                  <option value="yellow">黄色</option>
                  <option value="green">绿色</option>
                  <option value="blue">蓝色</option>
                  <option value="pink">粉色</option>
                  <option value="purple">紫色</option>
                  <option value="orange">橙色</option>
                </select>
              </label>
              <label>样式
                <select
                  value={annotationEditor.style}
                  onChange={(event) =>
                    setAnnotationEditor({
                      ...annotationEditor,
                      style: event.target.value as SelectionStyle
                    })
                  }
                >
                  <option value="highlight">高亮</option>
                  <option value="underline">下划线</option>
                  <option value="margin">段落批注</option>
                </select>
              </label>
            </div>
            {onRecognizeRegion && activeHasRects ? (
              <div className="kr-annotation-editor__row">
                <button
                  type="button"
                  className="kr-ghost"
                  aria-label="重新识别区域文字"
                  disabled={regionOcrPending}
                  title="对这条批注的区域重新做一次 OCR，并把识别文字写回批注原文"
                  onClick={async () => {
                    const annotation = activeAnnotation;
                    if (!annotation) return;
                    setRegionOcrPending(true);
                    setRegionOcrNotice('');
                    try {
                      await onRecognizeRegion(annotation);
                      setRegionOcrNotice('已识别并写回批注原文');
                    } catch (caught) {
                      setRegionOcrNotice(
                        `识别失败：${caught instanceof Error ? caught.message : '未知错误'}`
                      );
                    } finally {
                      setRegionOcrPending(false);
                    }
                  }}
                >
                  {regionOcrPending ? '正在识别文字…' : '重新识别区域文字'}
                </button>
                {regionOcrNotice ? (
                  <span className="kr-muted" role="status">{regionOcrNotice}</span>
                ) : null}
              </div>
            ) : null}
            <footer>
              <button type="button" onClick={closeAnnotationEditor}>取消</button>
              <button
                type="button"
                className="kr-primary"
                onClick={() => {
                  commit(annotationEditor.style, annotationEditor.color);
                  setAnnotationEditor(null);
                }}
              >保存批注</button>
            </footer>
              </div>
            </div>,
            getAppPortalRoot()
          )
        : null}
      {activeAnnotation
        ? createPortal(
            <div
              ref={annotationPopoverRef}
              className="kr-annotation-popover"
              style={{ left: annotationPopoverPos.x, top: annotationPopoverPos.y }}
              onClick={(event) => event.stopPropagation()}
            >
            <header
              onPointerDown={(event) => {
                const rect = event.currentTarget.parentElement?.getBoundingClientRect();
                if (!rect) return;
                setAnnotationPopoverDrag({
                  offsetX: event.clientX - rect.left,
                  offsetY: event.clientY - rect.top
                });
              }}
            >
              <strong>
                {activeAnnotationStyle === 'margin'
                  ? '段落侧线'
                  : activeAnnotationStyle === 'underline'
                    ? '下划线'
                    : '高亮'}{' '}
                · 第 {activePages.length > 0 ? activePages.join('、') : activeAnnotation.page} 页
                {activeSegments.length > 1 ? ` · ${activeSegments.length} 段` : ''}
              </strong>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setActiveAnnotation(null);
                }}
              >
                关闭
              </button>
            </header>
            {activeSegments.length > 1 ? (
              <div className="kr-annotation-segments">
                {activeSegments.map((segment, index) => (
                  <blockquote key={`${segment.page}-${index}`}>
                    <span>第 {segment.page} 页</span>
                    {segment.quote || '（无摘引）'}
                  </blockquote>
                ))}
              </div>
            ) : activeAnnotation.quote ? (
              <blockquote>{activeAnnotation.quote}</blockquote>
            ) : null}
            <textarea
              value={activeAnnotationNote}
              placeholder="仅标记，无文字批注"
              onChange={(event) => setActiveAnnotationNote(event.target.value)}
            />
            <div className="kr-annotation-editor__row">
              <label>标记颜色
                <select value={activeAnnotationColor} onChange={(event) => setActiveAnnotationColor(event.target.value)}>
                  <option value="yellow">黄色</option>
                  <option value="green">绿色</option>
                  <option value="blue">蓝色</option>
                  <option value="pink">粉色</option>
                  <option value="purple">紫色</option>
                  <option value="orange">橙色</option>
                </select>
              </label>
              <label>样式
                <select value={activeAnnotationStyle} onChange={(event) => setActiveAnnotationStyle(event.target.value)}>
                  <option value="highlight">高亮</option>
                  <option value="underline">下划线</option>
                  <option value="margin">段落批注</option>
                </select>
              </label>
            </div>
            <footer>
              {activeHasRects ? (
                <button
                  type="button"
                  title="关闭浮窗后继续选中文字或框选区域，追加到这条批注（可跨页继续追加）"
                  onClick={() => {
                    onBeginAppend?.(activeAnnotation);
                    setActiveAnnotation(null);
                  }}
                >追加文字/框选</button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  onDeleteAnnotation?.(activeAnnotation.id);
                  setActiveAnnotation(null);
                }}
              >删除批注</button>
              <button
                type="button"
                className="kr-primary"
                onClick={() => {
                  onUpdateAnnotation?.(activeAnnotation.id, {
                    content: activeAnnotationNote,
                    color: activeAnnotationColor,
                    style: activeAnnotationStyle
                  });
                  setActiveAnnotation(null);
                }}
              >保存</button>
            </footer>
            </div>,
            getAppPortalRoot()
          )
        : null}
      {maskMenu ? (
        <div
          className="kr-mask-menu"
          style={{ left: maskMenu.x, top: maskMenu.y }}
          role="menu"
        >
          <strong>屏蔽区域</strong>
          <button
            type="button"
            onClick={() => {
              onUpdateMask?.(maskMenu.id, { scope: 'page', page: pageNumber });
              setMaskMenu(null);
            }}
          >
            仅当前页
          </button>
          <button
            type="button"
            onClick={() => {
              onUpdateMask?.(maskMenu.id, { scope: 'all', page: 0 });
              setMaskMenu(null);
            }}
          >
            所有页
          </button>
          <button
            type="button"
            onClick={() => {
              onUpdateMask?.(maskMenu.id, { scope: 'odd' });
              setMaskMenu(null);
            }}
          >
            奇数页
          </button>
          <button
            type="button"
            onClick={() => {
              onUpdateMask?.(maskMenu.id, { scope: 'even' });
              setMaskMenu(null);
            }}
          >
            偶数页
          </button>
          <button
            type="button"
            onClick={() => {
              onUpdateMask?.(maskMenu.id, {
                scope: 'range',
                page: pageNumber,
                rangeStart: pageNumber,
                rangeEnd: totalPages
              });
              setMaskMenu(null);
            }}
          >
            当前页到末页
          </button>
          <button
            type="button"
            onClick={() => {
              const mask = masks.find((item) => item.id === maskMenu.id);
              if (mask) {
                setMaskEditing({
                  id: mask.id,
                  rect: { x0: mask.x0, y0: mask.y0, x1: mask.x1, y1: mask.y1 }
                });
              }
              setMaskMenu(null);
            }}
          >
            调整区域
          </button>
          <button
            type="button"
            onClick={() => {
              setExcludeEditor({ id: maskMenu.id, value: '' });
              setMaskMenu(null);
            }}
          >
            排除指定页…
          </button>
          <button
            type="button"
            className="kr-danger"
            onClick={() => {
              onDeleteMask?.(maskMenu.id);
              setMaskMenu(null);
            }}
          >
            删除
          </button>
          <button type="button" onClick={() => setMaskMenu(null)}>
            关闭
          </button>
        </div>
      ) : null}
      {excludeEditor ? (
        <div className="kr-mask-dialog" role="dialog" aria-label="排除指定页">
          <strong>排除指定页</strong>
          <p>输入页码，例如 1,3,5-7；屏蔽应用到除这些页外的全部页面。</p>
          <input
            autoFocus
            value={excludeEditor.value}
            onChange={(event) =>
              setExcludeEditor({ ...excludeEditor, value: event.target.value })
            }
            placeholder="1,3,5-7"
          />
          <div className="kr-mask-dialog__actions">
            <button type="button" onClick={() => setExcludeEditor(null)}>
              取消
            </button>
            <button
              type="button"
              className="kr-primary"
              disabled={!excludeEditor.value.trim()}
              onClick={() => {
                const pages = new Set<number>();
                for (const part of excludeEditor.value.split(/[,，、\s]+/)) {
                  if (!part) continue;
                  const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(part);
                  if (range) {
                    const start = Number(range[1]);
                    const end = Number(range[2]);
                    for (
                      let page = Math.min(start, end);
                      page <= Math.max(start, end);
                      page += 1
                    ) {
                      if (page >= 1 && page <= totalPages) pages.add(page);
                    }
                  } else if (/^\d+$/.test(part)) {
                    const page = Number(part);
                    if (page >= 1 && page <= totalPages) pages.add(page);
                  }
                }
                if (pages.size === 0) return;
                onUpdateMask?.(excludeEditor.id, {
                  scope: 'exclude',
                  page: 0,
                  excludePages: [...pages].sort((a, b) => a - b)
                });
                setExcludeEditor(null);
              }}
            >
              应用
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface OutlineEntry {
  title: string;
  page: number | null;
  items: OutlineEntry[];
}

function PageThumbnail({
  pdf,
  pageNumber,
  active,
  onOpen
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  onOpen(page: number): void;
}): JSX.Element {
  const hostRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendered, setRendered] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let started = false;
    const load = (): void => {
      if (started) return;
      started = true;
      void (async () => {
        const page = await pdf.getPage(pageNumber);
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const viewport = page.getViewport({ scale: 0.4 });
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        const context = canvas.getContext('2d');
        if (!context) return;
        await page.render({ canvasContext: context, canvas, viewport }).promise;
        if (!cancelled) setRendered(true);
      })().catch(() => undefined);
    };
    const host = hostRef.current;
    if (!host) {
      load();
      return () => undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          load();
          observer.disconnect();
        }
      },
      { rootMargin: '260px' }
    );
    observer.observe(host);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [pdf, pageNumber]);
  return (
    <button
      ref={hostRef}
      type="button"
      className={`kr-thumbnail${active ? ' is-active' : ''}`}
      title={`第 ${pageNumber} 页`}
      aria-label={`第 ${pageNumber} 页`}
      onClick={() => onOpen(pageNumber)}
    >
      <canvas
        ref={canvasRef}
        className="kr-thumbnail__canvas"
        style={{ display: rendered ? 'block' : 'none' }}
        aria-hidden="true"
      />
      {rendered ? null : <span className="kr-thumbnail__placeholder" />}
      <span className="kr-thumbnail__number">{pageNumber}</span>
    </button>
  );
}

function PageThumbnails({
  pdf,
  pages,
  current,
  onOpen
}: {
  pdf: PDFDocumentProxy;
  pages: number;
  current: number;
  onOpen(page: number): void;
}): JSX.Element {
  return (
    <div className="kr-thumbnails-panel">
      <div className="kr-thumbnails">
        {Array.from({ length: pages }, (_, index) => (
          <PageThumbnail
            key={index + 1}
            pdf={pdf}
            pageNumber={index + 1}
            active={current === index + 1}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  );
}

function OutlineList({
  items,
  onOpen,
  depth = 0
}: {
  items: OutlineEntry[];
  onOpen(entry: OutlineEntry): void;
  depth?: number;
}): JSX.Element {
  return (
    <ul className="kr-outline" style={{ paddingLeft: depth === 0 ? 0 : 14 }}>
      {items.map((item, index) => (
        <li key={`${item.title}-${index}`}>
          <button
            type="button"
            disabled={item.page == null}
            onClick={() => {
              if (item.page != null) onOpen(item);
            }}
          >
            {item.title || '（无标题）'}
          </button>
          {item.items.length > 0 ? (
            <OutlineList items={item.items} onOpen={onOpen} depth={depth + 1} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// 实验原型：连续滚动尚未纳入重构方案/parity 范围；保留待定。
function matchesShortcut(event: KeyboardEvent, spec: string): boolean {
  const parts = spec
    .split('+')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return false;
  const key = parts[parts.length - 1] ?? '';
  const ctrl = parts.includes('ctrl') || parts.includes('control');
  const shift = parts.includes('shift');
  const alt = parts.includes('alt') || parts.includes('option');
  const meta = parts.includes('meta') || parts.includes('cmd') || parts.includes('command');
  if (event.ctrlKey !== ctrl || event.shiftKey !== shift || event.altKey !== alt) return false;
  if (event.metaKey !== meta) return false;
  const eventKey = event.key.toLowerCase();
  const normalizedKey =
    key === 'space' ? ' ' : key === 'esc' ? 'escape' : key === 'del' ? 'delete' : key;
  return eventKey === normalizedKey;
}

function isMeaningfulNavigationLabel(label: string): boolean {
  const cleaned = label
    .replace(/[\s\d.,，。、；;:：""''（）()[\]《》〈〉\-—_/\\|]/g, '')
    .trim();
  return cleaned.length >= 2;
}

/**
 * 解析「目录页」输入：支持 `3`、`3,4`、`3-5`、`3–5`，去重排序并限制在 1..total。
 * 非法输入返回空数组（界面据此禁用按钮）。
 */
function parseTocPagesInput(input: string, total: number): number[] {
  const result = new Set<number>();
  const text = input.trim().replace(/[，、]/g, ',').replace(/[–—~至]/g, '-');
  if (!text) return [];
  for (const part of text.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^(\d{1,4})\s*-\s*(\d{1,4})$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (end >= start && end - start <= 200) {
        for (let page = start; page <= end; page += 1) {
          if (page >= 1 && (total <= 0 || page <= total)) result.add(page);
        }
      }
      continue;
    }
    const single = trimmed.match(/^\d{1,4}$/);
    if (single) {
      const page = Number(single[0]);
      if (page >= 1 && (total <= 0 || page <= total)) result.add(page);
    }
  }
  return [...result].sort((left, right) => left - right);
}

/**
 * 两个归一化矩形（左上原点）的重叠比例：交集面积 / 较小矩形面积。
 *
 * 用"较小矩形"做分母：选区整句落在一个大区域批注里也算明显重叠（比例接近 1），
 * 不会因为区域批注面积大而被稀释掉。只用于提示"要不要并入已有批注"，不写数据。
 */
function rectOverlapRatio(left: number[], right: number[]): number {
  const width = Math.min(left[2]!, right[2]!) - Math.max(left[0]!, right[0]!);
  const height = Math.min(left[3]!, right[3]!) - Math.max(left[1]!, right[1]!);
  if (width <= 0 || height <= 0) return 0;
  const overlap = width * height;
  const leftArea = (left[2]! - left[0]!) * (left[3]! - left[1]!);
  const rightArea = (right[2]! - right[0]!) * (right[3]! - right[1]!);
  const smaller = Math.min(leftArea, rightArea);
  return smaller > 0 ? overlap / smaller : 0;
}

/**
 * 把工具栏二级菜单固定定位到触发按钮下方，避免被横向滚动容器裁切。
 */
function positionToolbarMenu(details: HTMLDetailsElement, selector: string): void {
  const menu = details.querySelector<HTMLElement>(selector);
  if (!menu) return;
  const rect = details.getBoundingClientRect();
  const width = menu.offsetWidth;
  const left = Math.min(
    Math.max(8, rect.right - width),
    Math.max(8, window.innerWidth - width - 8)
  );
  menu.style.left = `${left}px`;
  menu.style.top = `${rect.bottom + 6}px`;
  menu.style.right = 'auto';
}

/** 检索结果分页：页码支持双击输入跳转。 */
function SearchPager({
  page,
  pageCount,
  onChange
}: {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
}): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(page + 1));
  useEffect(() => {
    if (!editing) setDraft(String(page + 1));
  }, [page, editing]);
  const commit = (): void => {
    const parsed = Number.parseInt(draft, 10);
    if (Number.isFinite(parsed)) {
      onChange(Math.min(pageCount - 1, Math.max(0, parsed - 1)));
    }
    setEditing(false);
  };
  return (
    <span className="kr-reader-search__pager-inline">
      <button
        type="button"
        disabled={page <= 0}
        onClick={() => onChange(Math.max(0, page - 1))}
        aria-label="上一页检索结果"
      >
        ‹
      </button>
      {editing ? (
        <input
          className="kr-reader-search__page-input"
          autoFocus
          inputMode="numeric"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setEditing(false);
            }
          }}
          aria-label="输入页码"
        />
      ) : (
        <button
          type="button"
          className="kr-reader-search__page-number"
          title="双击输入页码"
          onDoubleClick={() => {
            setDraft(String(page + 1));
            setEditing(true);
          }}
        >
          {page + 1}
        </button>
      )}
      <span>/ {pageCount}</span>
      <button
        type="button"
        disabled={page >= pageCount - 1}
        onClick={() => onChange(Math.min(pageCount - 1, page + 1))}
        aria-label="下一页检索结果"
      >
        ›
      </button>
    </span>
  );
}
function ReaderView({
  api,
  adapter,
  document,
  documents,
  standaloneNotes,
  initialPage,
  initialPosition,
  initialQuote,
  initialPanel,
  active = true,
  onPageChange,
  onPositionChange,
  onOpenDocument,
  onOpenStandaloneNote,
  onOpenDocumentInfo,
  onAskAgent,
  onCaptureIdea,
  onBack,
  workVersions,
  onSwitchWorkVersion
}: {
  api: ApiClient;
  adapter: AppRuntimeAdapter;
  document: DocumentSummary;
  documents?: DocumentSummary[];
  /** 独立笔记列表：阅读侧栏新建笔记时可在内部引用里选独立笔记。 */
  standaloneNotes?: NoteRecord[];
  initialPage?: number;
  /** 该页签上次离开时的精确阅读位置（页码 + 页内偏移 + 缩放）；切页签/回主页/冻结后据此恢复。 */
  initialPosition?: ReaderTabPosition | null;
  initialQuote?: string;
  /** 打开时的默认侧栏面板：笔记/批注来源可直接落到对应面板。 */
  initialPanel?: 'annotations' | 'notes' | 'references';
  /** 是否为当前激活页签；后台页签为 false，不响应全局快捷键。 */
  active?: boolean;
  /** 当前阅读页变化时回报，供页签保存页码。 */
  onPageChange?(page: number): void;
  /** 滚动/缩放后回报最新精确阅读位置，Workspace 按页签保存。 */
  onPositionChange?(position: ReaderTabPosition): void;
  onOpenDocument?(documentId: string, page: number, quote?: string): void;
  /** 内部引用目标是独立笔记（documentId=''）时切到独立笔记视图。 */
  onOpenStandaloneNote?(noteId: string): void;
  /** 打开「文献信息」编辑弹窗（从阅读伙伴顶部进入）。 */
  onOpenDocumentInfo?(): void;
  /** 同一著作的其它版本/译本（含当前版本）；≥2 条时在工具栏显示版本切换。 */
  workVersions?: DocumentSummary[];
  /** 切换到同一著作的另一个版本；由 Workspace 替换当前页签的文献。 */
  onSwitchWorkVersion?(documentId: string): void;
  /** 把阅读器选中文本交给 Agent 提问。 */
  onAskAgent?(page: number, quote: string): void;
  /** 把选中文字带页码记入灵感收件箱。 */
  onCaptureIdea?(page: number, quote: string): void;
  onBack(): void;
}): JSX.Element {
  const queryClient = useQueryClient();
  // 整本 OCR：逐页识别扫描版文献；进度、暂停/继续、停止都在阅读工具栏里完成。
  const bookOcrQuery = useQuery({
    queryKey: ['book-ocr-job', document.id],
    queryFn: () => api.getBookOcrJob(document.id),
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      return state === 'queued' ||
        state === 'running' ||
        state === 'paused' ||
        state === 'cancelling'
        ? 1000
        : false;
    }
  });
  const bookOcrJob = bookOcrQuery.data;
  const bookOcrActive =
    bookOcrJob?.state === 'queued' ||
    bookOcrJob?.state === 'running' ||
    bookOcrJob?.state === 'paused' ||
    bookOcrJob?.state === 'cancelling';
  // 持久 OCR 覆盖：任务结束时内存记录只剩 30 分钟，阅读工具栏还要能说清
  // 「这本识别过多少页、是否完整」——与工作台同一接口，单篇 id 的查询键可以直接复用缓存。
  const documentOcrQuery = useQuery({
    queryKey: ['ocr-overview', document.id],
    queryFn: () => api.getOcrOverview([document.id])
  });
  const documentOcrStatus = documentOcrQuery.data?.[0];
  // 工具栏文案与工作台共用同一套判定：任务在跑=「识别中」，结束=失败页/差几页/已完整。
  const readerOcrBadge = ocrBadge(bookOcrJob, documentOcrStatus);
  const applyBookOcrJob = (job: BookOcrJobRecord): void => {
    queryClient.setQueryData(['book-ocr-job', document.id], job);
    if (job.state === 'done' || job.state === 'cancelled' || job.state === 'failed') {
      void queryClient.invalidateQueries({ queryKey: ['book-ocr-jobs'] });
      // 覆盖随每页识别落库，任务收尾后重新读一次，工具栏的「OCR 32/480」才是最终值。
      void queryClient.invalidateQueries({ queryKey: ['ocr-overview'] });
    }
    if (job.state === 'done') {
      void queryClient.invalidateQueries({ queryKey: ['page-text', document.id] });
    }
  };
  // 从工作台启动、在阅读页轮询到的任务收尾（不是本页的按钮触发）同样要刷新覆盖。
  const bookOcrState = bookOcrJob?.state;
  useEffect(() => {
    if (bookOcrState === 'done' || bookOcrState === 'cancelled' || bookOcrState === 'failed') {
      void queryClient.invalidateQueries({ queryKey: ['ocr-overview'] });
    }
  }, [bookOcrJob?.id, bookOcrState, queryClient]);
  const startBookOcr = async (): Promise<void> => {
    try {
      applyBookOcrJob(await api.startBookOcr(document.id));
    } catch (error) {
      appDialogs.alert(
        `启动整本 OCR 失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };
  const pauseBookOcr = async (): Promise<void> => {
    if (!bookOcrJob?.id) return;
    try {
      applyBookOcrJob(await api.pauseBookOcr(document.id, bookOcrJob.id));
    } catch (error) {
      appDialogs.alert(
        `暂停整本 OCR 失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };
  const resumeBookOcr = async (): Promise<void> => {
    if (!bookOcrJob?.id) return;
    try {
      applyBookOcrJob(await api.resumeBookOcr(document.id, bookOcrJob.id));
    } catch (error) {
      appDialogs.alert(
        `继续整本 OCR 失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };
  const cancelBookOcr = async (): Promise<void> => {
    if (!bookOcrJob?.id) return;
    try {
      applyBookOcrJob(await api.cancelBookOcr(document.id, bookOcrJob.id));
    } catch (error) {
      appDialogs.alert(
        `停止整本 OCR 失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };
  // 断点 1180（§6.5）：≤1180 时右栏为覆盖层，需要 JS 参与默认开合。
  const isOverlay = useMediaQuery('(max-width: 1180px)');
  const [notePurgeNotice, setNotePurgeNotice] = useState('');
  const [sessionsReady, setSessionsReady] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState('');
  // 文档级反向链接：右栏「被引用」页签的计数徽标要在打开侧栏时立刻可见，
  // 所以随阅读页一起拉取（本地 API，一次请求；页签内容复用同一份数据）。
  const documentBacklinksQuery = useQuery({
    queryKey: ['backlinks', 'document', document.id],
    queryFn: () => api.listBacklinks({ kind: 'document', documentId: document.id })
  });
  const shortcutSettings = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings()
  });
  const shortcut = (name: string, fallback: string): string =>
    shortcutSettings.data?.[`shortcut.${name}`] || fallback;
  const [page, setPage] = useState(Math.max(1, initialPage ?? document.currentPage));
  const restoredPageRef = useRef(false);
  // 首帧对齐完成前先隐藏页面，避免用户看到“先闪到页首再跳回阅读页”。
  const [initialPageAligned, setInitialPageAligned] = useState(false);
  // 目标页的 canvas 是否已画好：画好后再显示页面，避免打开时先看到白页。
  const [targetPagePainted, setTargetPagePainted] = useState(false);
  const initialTargetPageRef = useRef(1);
  /**
   * 键盘快捷键用 ref 保存"最新一次渲染的 handler"再注册一次监听：
   * 避免 effect 依赖不全导致闭包读到旧的面板状态（stale closure），
   * 也避免每次面板/设置变化都重复 add/removeEventListener。
   */
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (event: KeyboardEvent): void => {
    if (!active) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
      return;
    }
    // 设置以覆盖层打开时，阅读器快捷键不应在背后响应（焦点/输入仍归设置）。
    if (window.document.querySelector('.kr-settings-backdrop')) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      setSearchOpen(true);
      return;
    }
    if (event.key === 'Escape' && searchOpen) {
      event.preventDefault();
      setSearchOpen(false);
      return;
    }
    if (matchesShortcut(event, shortcut('prevPage', 'PageUp')) || event.key === 'ArrowLeft') {
      event.preventDefault();
      setPage((value) => Math.max(1, value - 1));
      return;
    }
    if (matchesShortcut(event, shortcut('nextPage', 'PageDown')) || event.key === 'ArrowRight') {
      event.preventDefault();
      setPage((value) => Math.min(document.pages, value + 1));
      return;
    }
    if (matchesShortcut(event, shortcut('zoomIn', 'Ctrl+='))) {
      event.preventDefault();
      setZoomAnchored(Math.min(240, Math.round(zoomRef.current * 100) + 5) / 100);
      return;
    }
    if (matchesShortcut(event, shortcut('zoomOut', 'Ctrl+-'))) {
      event.preventDefault();
      setZoomAnchored(Math.max(60, Math.round(zoomRef.current * 100) - 5) / 100);
      return;
    }
    if (matchesShortcut(event, shortcut('fitWidth', 'Ctrl+0'))) {
      event.preventDefault();
      setZoomAnchored(1);
      return;
    }
    if (matchesShortcut(event, shortcut('toggleSidebar', 'Ctrl+Shift+L'))) {
      event.preventDefault();
      togglePanel();
      return;
    }
    if (matchesShortcut(event, shortcut('ocrBox', 'Ctrl+Shift+O'))) {
      event.preventDefault();
      setRegionMode((value) => !value);
      return;
    }
    if (matchesShortcut(event, shortcut('stop', 'Escape'))) {
      setRegionMode(false);
      setOcrRegionResult(null);
      setOcrRegionError(null);
      return;
    }
  };
  useEffect(() => {
    return onHostKeyDown((event) => keyHandlerRef.current(event));
  }, []);
  const [annotationScope, setAnnotationScope] = useState<'page' | 'document'>('page');
  const [panel, setPanel] = useState<
    'agent' | 'annotations' | 'notes' | 'references' | 'backlinks'
  >(initialPanel ?? 'annotations');
  /** 正文里点了引用标记、但还没打开「参考」面板时，按需拉取参考文献数据。 */
  const [referencesWanted, setReferencesWanted] = useState(false);
  const [readerNav, setReaderNav] = useState<'pages' | 'outline' | 'blocks' | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchPanelRef = useRef<HTMLDivElement | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [blocksHost, setBlocksHost] = useState<HTMLDivElement | null>(null);
  const [docSearchQuery, setDocSearchQuery] = useState('');
  const [docSearchPage, setDocSearchPage] = useState(0);
  const [docSearchTextPage, setDocSearchTextPage] = useState(0);
  const docSearchRef = useRef<HTMLInputElement | null>(null);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [bookmarkFocusId, setBookmarkFocusId] = useState<string | null>(null);
  const [bookmarkPulseId, setBookmarkPulseId] = useState<string | null>(null);
  const [bookmarkPanelPos, setBookmarkPanelPos] = useState({ top: 56, right: 18 });
  const bookmarksRef = useRef<HTMLDivElement | null>(null);
  const bookmarksPanelRef = useRef<HTMLDivElement | null>(null);
  const [structureOpen, setStructureOpen] = useState(false);
  const blocksQuery = useQuery({
    queryKey: ['document-blocks', document.id],
    queryFn: () => api.getDocumentBlocks(document.id),
    enabled: readerNav !== null || searchOpen,
    staleTime: 60_000
  });
  useEffect(() => {
    if (!searchOpen) return undefined;
    const frame = window.requestAnimationFrame(() => docSearchRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [searchOpen]);

  // 点击检索面板以外区域关闭检索。
  useEffect(() => {
    if (!searchOpen) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (!target) return;
      if (searchPanelRef.current?.contains(target)) return;
      if (searchTriggerRef.current?.contains(target)) return;
      setSearchOpen(false);
    };
    window.document.addEventListener('pointerdown', onPointerDown, true);
    return () => window.document.removeEventListener('pointerdown', onPointerDown, true);
  }, [searchOpen]);

  useEffect(() => {
    setDocSearchPage(0);
    setDocSearchTextPage(0);
  }, [docSearchQuery]);

  useEffect(() => {
    if (!readerNav) return;
    const closeOnOutside = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      // 「目录生成」弹窗 portal 到应用根节点，DOM 上不在 .kr-reader-nav 里：
      // 不排除它的话，点输入框/「识别目录页」会先被这里当成“点了外面”，
      // 把整个页面与目录面板关掉，弹窗也跟着消失（功能不可用）。
      if (
        target?.closest('.kr-reader-nav, .kr-reader__reader-nav, .kr-outline2-modal')
      ) {
        return;
      }
      setReaderNav(null);
    };
    window.document.addEventListener('pointerdown', closeOnOutside, true);
    return () => {
      window.document.removeEventListener('pointerdown', closeOnOutside, true);
    };
  }, [readerNav]);

  useEffect(() => {
    setBookmarksOpen(false);
    setBookmarkFocusId(null);
  }, [document.id]);

  const placeBookmarkPanel = (): void => {
    const rect = bookmarksRef.current?.getBoundingClientRect();
    if (!rect) return;
    setBookmarkPanelPos({
      top: rect.bottom + 8,
      right: Math.max(12, window.innerWidth - rect.right)
    });
  };

  useEffect(() => {
    if (!bookmarksOpen) return;
    placeBookmarkPanel();
    const onResize = (): void => placeBookmarkPanel();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [bookmarksOpen]);

  useEffect(() => {
    if (!bookmarksOpen) return;
    const closeOnOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (bookmarksRef.current?.contains(target)) return;
      if (bookmarksPanelRef.current?.contains(target)) return;
      setBookmarksOpen(false);
      setBookmarkFocusId(null);
    };
    window.document.addEventListener('pointerdown', closeOnOutside, true);
    const removeKeyDown = onHostKeyDown((event) => {
      if (event.key !== 'Escape') return;
      setBookmarksOpen(false);
      setBookmarkFocusId(null);
    });
    return () => {
      window.document.removeEventListener('pointerdown', closeOnOutside, true);
      removeKeyDown();
    };
  }, [bookmarksOpen]);
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [outlineEditing, setOutlineEditing] = useState(false);
  const [outlineDraft, setOutlineDraft] = useState<Array<{ page: number; label: string }>>([]);
  /** 目录面板当前展示哪个来源：PDF 内置目录优先，其次本地目录。 */
  const [outlineSource, setOutlineSource] = useState<'embedded' | 'local'>('embedded');
  /** 「按目录页生成」输入（如 3-5 / 3,4）。 */
  const [tocPagesInput, setTocPagesInput] = useState('');
  /**
   * 当前页所属章节标题（阅读伙伴上下文前缀用）。
   *
   * 优先用已加载的内容块结构（用户打开过结构/检索面板才有），否则退回 PDF 内置目录；
   * 两者都没有就返回空串，由前缀省略——不为一个标题额外发请求。
   */
  const sectionTitleAt = (targetPage: number): string => {
    const section = blocksQuery.data?.sections.find(
      (item) =>
        item.title.trim().length > 0 && item.pageStart <= targetPage && targetPage <= item.pageEnd
    );
    if (section) return section.title.trim();
    let bestPage = -1;
    let bestTitle = '';
    const walk = (entries: OutlineEntry[]): void => {
      for (const entry of entries) {
        const page = typeof entry.page === 'number' ? entry.page : 0;
        if (page > 0 && page <= targetPage && page >= bestPage) {
          bestPage = page;
          bestTitle = entry.title.trim() || bestTitle;
        }
        if (entry.items.length > 0) walk(entry.items);
      }
    };
    walk(outline);
    return bestTitle;
  };
  const saveOutline = useMutation({
    mutationFn: (nodes: Array<{ page: number; label: string }>) =>
      api.saveNavigation(document.id, nodes),
    onSuccess: () => {
      setOutlineEditing(false);
      // 保存的是本地目录：切到本地来源，避免用户改完还停在"PDF 内置目录"上。
      setOutlineSource('local');
      void queryClient.invalidateQueries({ queryKey: ['navigation', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-preview', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-status', document.id] });
    }
  });
  const [pageInput, setPageInput] = useState(String(page));
  /**
   * 区域框选：阅读器级的一个手势（单页/跨页都用它）。拖完弹「区域」动作菜单：
   * 识别文字 / 区域批注 / 标记为非正文（忽略区）/ 提问 / 加为参考文献。
   * 「屏蔽」不再是独立模式，只是菜单里的一个动作。
   */
  const [regionMode, setRegionMode] = useState(false);
  /** 拖拽中的选框（视口坐标，fixed 定位画出来）。 */
  const [regionBox, setRegionBox] = useState<{
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null>(null);
  const regionCleanupRef = useRef<(() => void) | null>(null);
  /** 刚结束区域框选的时间戳：紧接着的 mouseup/click 不该把刚弹出的动作菜单清掉。 */
  const regionDragCompletedAtRef = useRef(0);
  /**
   * 跨页文字选区草稿：选区横跨两页以上时由阅读器接管（单页仍走 ReaderPage 自己那套）。
   * 菜单只挂在鼠标松开的那一页，所以这里记录 menuPage 与页内归一化锚点。
   */
  const [crossDraft, setCrossDraft] = useState<CrossPageDraft | null>(null);
  // 区域 OCR：框选页面的一块（可跨页），逐页识别后汇总展示；不写回页面文字。
  const [ocrRegionPending, setOcrRegionPending] = useState(false);
  const [ocrRegionProgress, setOcrRegionProgress] = useState({ done: 0, total: 0 });
  const [ocrJob, setOcrJob] = useState<OcrJobRecord | null>(null);
  const [ocrRegionError, setOcrRegionError] = useState<string | null>(null);
  /** 最近一次区域识别的请求：失败后「重试」直接复用，不用重新框选。 */
  const lastRegionRequestRef = useRef<
    Array<{ page: number; x0: number; y0: number; x1: number; y1: number }>
  >([]);
  /** 这次区域识别是为了展示结果，还是识别后直接作为选文在阅读伙伴中提问。 */
  const regionOcrPurposeRef = useRef<'result' | 'ask'>('result');
  /** 区域识别队列（跨页逐页跑）与已收集到的逐页结果。 */
  const ocrRegionQueueRef = useRef<Array<{ page: number; x0: number; y0: number; x1: number; y1: number }>>([]);
  const ocrRegionCollectedRef = useRef<
    Array<{ page: number; text: string; textReflowed: string; engine: string }>
  >([]);
  /** 区域识别来源提示（信息性横幅，10 秒后自动消失）。 */
  const [ocrRegionNotice, setOcrRegionNotice] = useState('');
  useEffect(() => {
    if (!ocrRegionNotice) return undefined;
    // 来源提示是信息性的：顶部横幅展示，10 秒后自动消失；重新识别时也会清空。
    const timer = window.setTimeout(() => setOcrRegionNotice(''), 10_000);
    return () => window.clearTimeout(timer);
  }, [ocrRegionNotice]);
  const [ocrRegionResult, setOcrRegionResult] = useState<{
    page: number;
    /** 这次识别覆盖的页码（跨页框选时多页）。 */
    pages: number[];
    /** 多页结果拼在一起：不允许整段写回某一页原文。 */
    multiPage: boolean;
    text: string;
    textReflowed: string;
    bbox: [number, number, number, number];
    engine: string;
  } | null>(null);
  const [ocrRegionCopyMessage, setOcrRegionCopyMessage] = useState('');
  const [ocrRegionSaving, setOcrRegionSaving] = useState(false);
  /** 把区域识别结果（可先在上方文本框里改）写回本页原文：替换整页或追加到末尾。 */
  const saveRegionAsPageText = async (mode: 'replace' | 'append'): Promise<void> => {
    if (!ocrRegionResult) return;
    if (ocrRegionResult.multiPage) {
      setOcrRegionCopyMessage('多页框选的识别结果不能整段写回某一页原文；需要写回时请逐页框选。');
      return;
    }
    const text = ocrRegionResult.textReflowed.trim();
    if (!text) {
      setOcrRegionCopyMessage('识别结果为空，没有可保存的文字。');
      return;
    }
    if (
      mode === 'replace' &&
      !appDialogs.confirm(
        `用识别结果替换第 ${ocrRegionResult.page} 页原文？本页原有文字会被覆盖，检索将使用新文字。`
      )
    ) {
      return;
    }
    setOcrRegionSaving(true);
    try {
      let next = text;
      if (mode === 'append') {
        const current = await api.getPageText(document.id, ocrRegionResult.page);
        next = current.text?.trim() ? `${current.text.trim()}\n\n${text}` : text;
      }
      await api.savePageText(document.id, ocrRegionResult.page, next);
      void queryClient.invalidateQueries({ queryKey: ['page-text'] });
      setOcrRegionCopyMessage(mode === 'append' ? '已追加到本页原文。' : '已替换本页原文。');
    } catch (error) {
      setOcrRegionCopyMessage(
        `保存失败：${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      setOcrRegionSaving(false);
    }
  };

  /** 区域识别的收尾：把逐页结果拼成一份可编辑的文本（跨页时每页带页标）。 */
  const finishRegionOcr = (): void => {
    const collected = ocrRegionCollectedRef.current;
    setOcrRegionPending(false);
    setOcrJob(null);
    setOcrRegionProgress({ done: collected.length, total: collected.length });
    if (regionOcrPurposeRef.current === 'ask') {
      const ask = regionAskTextFromOcr(collected);
      if (!ask || looksLikeOcrNoTextReply(ask.text)) {
        setOcrRegionError('该区域没有可识别的文字（可能框到了图片或空白）；请调整框选区域后重试。');
        return;
      }
      setOcrRegionResult(null);
      setOcrRegionCopyMessage('');
      openAgentForSelection(ask.page, ask.text);
      setOcrRegionNotice(
        `已识别第 ${[...new Set(collected.map((item) => item.page))].join('、')} 页的框选文字，并在阅读伙伴中填入作为提问上下文。`
      );
      return;
    }
    if (collected.length === 0) return;
    const multiPage = collected.length > 1;
    const label = (page: number): string => (multiPage ? `【第 ${page} 页】\n` : '');
    setOcrRegionResult({
      page: collected[0]!.page,
      pages: collected.map((item) => item.page),
      multiPage,
      text: collected.map((item) => `${label(item.page)}${item.text}`).join('\n\n'),
      textReflowed: collected
        .map((item) => `${label(item.page)}${item.textReflowed}`)
        .join('\n\n'),
      bbox: [0, 0, 1, 1],
      engine:
        [...new Set(collected.map((item) => item.engine).filter(Boolean))].join(' / ') || '未知'
    });
    setOcrRegionCopyMessage('');
  };

  const startNextRegionOcr = async (): Promise<void> => {
    const queue = ocrRegionQueueRef.current;
    const next = queue.shift();
    if (!next) {
      finishRegionOcr();
      return;
    }
    setOcrJob(null);
    try {
      const { jobId } = await api.startOcrRegionJob(document.id, next.page, {
        x0: next.x0,
        y0: next.y0,
        x1: next.x1,
        y1: next.y1
      });
      setOcrJob({
        id: jobId,
        state: 'queued',
        progress: 0,
        stage: 'queued',
        page: next.page,
        startedAt: new Date().toISOString()
      });
    } catch (error) {
      ocrRegionQueueRef.current = [];
      setOcrRegionPending(false);
      setOcrRegionError(
        `区域识别失败（第 ${next.page} 页）：${error instanceof Error ? error.message : '未知错误'}`
      );
    }
  };

  /**
   * 一次区域识别可能跨页：按页排队、逐页识别，最后汇总成一份结果。
   * 服务端的区域识别是单页任务，跨页只能在这里串起来。
   */
  const startRegionOcr = (
    regions: Array<{ page: number; x0: number; y0: number; x1: number; y1: number }>,
    purpose: 'result' | 'ask' = 'result'
  ): void => {
    if (ocrRegionPending) return;
    const queue = regions.filter(
      (region) => region.x1 > region.x0 && region.y1 > region.y0
    );
    if (queue.length === 0) return;
    lastRegionRequestRef.current = queue;
    regionOcrPurposeRef.current = purpose;
    ocrRegionQueueRef.current = queue;
    ocrRegionCollectedRef.current = [];
    setOcrRegionResult(null);
    setOcrRegionCopyMessage('');
    setOcrRegionError(null);
    setOcrRegionNotice('');
    setOcrRegionPending(true);
    setOcrRegionProgress({ done: 0, total: queue.length });
    void startNextRegionOcr();
  };

  const retryRegionOcr = (): void => {
    const regions = lastRegionRequestRef.current;
    if (regions.length === 0) return;
    setOcrRegionError(null);
    startRegionOcr(regions, regionOcrPurposeRef.current);
  };

  // 轮询区域 OCR 任务：识别在 Core 内异步执行，按钮显示进度；取消后丢弃结果。
  useEffect(() => {
    if (!ocrJob || !['queued', 'running', 'cancelling'].includes(ocrJob.state)) {
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next = await api.getOcrRegionJob(document.id, ocrJob.id);
          if (cancelled) return;
          if (next.state === 'done') {
            const result = next.result;
            if (result) {
              ocrRegionCollectedRef.current.push({
                page: next.page,
                text: result.text ?? '',
                textReflowed: result.textReflowed ?? '',
                engine: result.engine ?? ''
              });
            }
            setOcrRegionProgress((current) => ({
              done: Math.min(current.total, current.done + 1),
              total: current.total
            }));
            setOcrJob(null);
            // 还有下一页就继续跑；跑完统一汇总。
            void startNextRegionOcr();
          } else if (next.state === 'failed') {
            ocrRegionQueueRef.current = [];
            setOcrRegionPending(false);
            setOcrJob(null);
            setOcrRegionError(
              `区域识别失败（第 ${next.page} 页）：${next.error?.message ?? '未知错误'}`
            );
          } else if (next.state === 'cancelled') {
            ocrRegionQueueRef.current = [];
            setOcrRegionPending(false);
            setOcrJob(null);
            setOcrRegionError('区域识别已取消。');
          } else {
            setOcrJob(next);
          }
        } catch (error) {
          if (cancelled) return;
          setOcrRegionPending(false);
          setOcrJob(null);
          setOcrRegionError(
            `区域识别状态读取失败：${error instanceof Error ? error.message : '未知错误'}`
          );
        }
      })();
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ocrJob, document.id, api]);

  const cancelOcrRegion = async (): Promise<void> => {
    // 清掉排队中的页，当前任务按服务端取消流程走；轮询收到 cancelled 后收尾。
    ocrRegionQueueRef.current = [];
    if (!ocrJob) {
      setOcrRegionPending(false);
      return;
    }
    try {
      setOcrJob(await api.cancelOcrRegionJob(document.id, ocrJob.id));
    } catch (error) {
      setOcrRegionError(
        `取消区域识别失败：${error instanceof Error ? error.message : '未知错误'}`
      );
    }
  };

  const copyReflowedRegionText = async (): Promise<void> => {
    const text = ocrRegionResult?.textReflowed || ocrRegionResult?.text || '';
    const marked = text;
    try {
      await navigator.clipboard.writeText(marked);
      setOcrRegionCopyMessage('已复制整理后的文本。');
    } catch {
      setOcrRegionCopyMessage('复制失败：请手动选中文本复制。');
    }
  };
  // 指定了默认面板（从会话来源的笔记/批注跳进来）时直接展开侧栏，窄窗口也照常打开。
  const [agentContext, setAgentContext] = useState<{ documentId: string; name: string; page: number; quote: string; sectionTitle?: string } | null>(null);
  /** 批注/笔记卡片点「提问」时预置到阅读伙伴输入框的引用条目；被消费后清空。 */
  const [agentReferenceSeed, setAgentReferenceSeed] = useState<{ refs: AgentReference[] } | null>(null);
  const openAgentCitation = async (
    targetPage: number,
    quote: string,
    lineStart?: number,
    lineEnd?: number,
    hint?: string,
    wholePage?: boolean
  ): Promise<void> => {
    // 每次点击递增令牌：连点不同引用时，上一次的异步结果不得再改高亮/滚动。
    const requestId = ++locateCancelRef.current;
    const stale = (): boolean => locateCancelRef.current !== requestId;
    scrollToPage(targetPage);
    if (locateTimerRef.current !== null) {
      window.clearTimeout(locateTimerRef.current);
      locateTimerRef.current = null;
    }
    setLocated(null);
    clearLocateHint();
    const showLocatedHighlight = (page: number, boxes: number[][]): void => {
      if (boxes.length === 0) return;
      // 用一帧间隔确保「清空 → 新高亮」在视觉上生效（同一页重复跳转也能刷新）。
      window.requestAnimationFrame(() => {
        if (stale()) return;
        setLocated({ page, boxes });
        locateTimerRef.current = window.setTimeout(() => {
          locateTimerRef.current = null;
          setLocated(null);
        }, 6000);
      });
    };
    const scrollToBox = (page: number, box: number[] | undefined): void => {
      if (!box) return;
      window.setTimeout(() => {
        if (!stale()) scrollPdfToBox(page, box);
      }, 260);
    };
    // 客户端行匹配：中文 OCR 常在字符间插空格、全半角标点混用，先去掉空白与标点再比。
    // 直接用行框覆盖整句话，避免 API 只返回其中一行时高亮看起来“缺一截”。
    const normalizeForMatch = normalizeForCitationMatch;
    let pageLines: Array<{ text: string; bbox: number[] }> = [];
    try {
      const data = await api.getPageData(document.id, targetPage);
      if (stale()) return;
      pageLines = data.lines;
    } catch {
      // 页数据暂时读不到时退回服务端定位。
    }
    const pageNormLines = pageLines.map((line) => normalizeForMatch(line.text));
    const lineOffsets: Array<{ start: number; end: number }> = [];
    let pageJoined = '';
    for (const text of pageNormLines) {
      lineOffsets.push({ start: pageJoined.length, end: pageJoined.length + text.length });
      pageJoined += text;
    }
    const lineRangeForNeedle = (needle: string): { start: number; end: number } | null => {
      const normalized = normalizeForMatch(needle);
      if (normalized.length < 6 || !pageJoined) return null;
      const index = pageJoined.indexOf(normalized);
      if (index < 0) return null;
      const end = index + normalized.length;
      let startLine = -1;
      let endLine = -1;
      for (let i = 0; i < lineOffsets.length; i += 1) {
        const offset = lineOffsets[i]!;
        if (offset.end > index && offset.start < end) {
          if (startLine < 0) startLine = i;
          endLine = i;
        }
      }
      return startLine >= 0 ? { start: startLine, end: endLine } : null;
    };
    const boxesForRange = (range: { start: number; end: number }): number[][] =>
      pageLines.slice(range.start, range.end + 1).map((line) => line.bbox);
    /** 服务端只返回命中行的一部分时，按首末行 y 坐标补齐中间连续行，避免高亮缺一截。 */
    const expandBoxesToLines = (bboxes: number[][], lines: Array<{ bbox: number[] }>): number[][] => {
      if (bboxes.length === 0 || lines.length === 0) return bboxes;
      const centers = bboxes.map((box) => (box[1]! + box[3]!) / 2);
      const top = Math.min(...centers);
      const bottom = Math.max(...centers);
      const covered = lines.filter((line) => {
        const center = (line.bbox[1]! + line.bbox[3]!) / 2;
        return center >= top - 0.003 && center <= bottom + 0.003;
      });
      return covered.length >= bboxes.length ? covered.map((line) => line.bbox) : bboxes;
    };

    // 行号来自工具结果（与阅读器 lines 同一套遮罩顺序）：行区间与摘引对得上就直接高亮，
    // 这样即使页内 OCR 与工具原文有出入，也能落到工具记录的那几行。
    if (typeof lineStart === 'number' && typeof lineEnd === 'number' && lineEnd >= lineStart && lineStart >= 1) {
      if (pageLines.length >= lineEnd) {
        const lines = pageLines.slice(lineStart - 1, lineEnd);
        const quoteNorm = normalizeForMatch(quote);
        const joined = lines.map((line) => normalizeForMatch(line.text)).join('');
        if (lines.length > 0 && (!quoteNorm || joined.includes(quoteNorm))) {
          const boxes = lines.map((line) => line.bbox);
          showLocatedHighlight(targetPage, boxes);
          scrollToBox(targetPage, boxes[0]);
          return;
        }
      }
    }

    // 引用锚点常常落在「整页文字」上（尤其 library.pages 的页对象），锚点里的 quote 只是
    // 页首 160 字，不是回答所依据的那句话。因此整页锚点只用标记前正文逐句/模糊找行，
    // 绝不拿页首摘录做“精确引文”高亮；真正带具体原文的引用才把 quote 作为候选。
    // 只认记录页，避免一句话定位正确、下一句话却跨页跳到别处。
    const needlePlan = planCitationNeedles({ quote, hint, wholePage, pageLines });
    const hintNeedles = needlePlan.hintNeedles;
    const allNeedles = needlePlan.allNeedles;

    // 客户端先精确匹配「标记前正文」的句子：同一段落里匹配到多句时取并集，
    // 这样 [1] 不会只亮半行、[2] 也不会只亮第一行的一部分。
    const hintRanges = hintNeedles
      .map((needle) => lineRangeForNeedle(needle))
      .filter((range): range is { start: number; end: number } => Boolean(range));
    if (hintRanges.length > 0) {
      const first = Math.min(...hintRanges.map((range) => range.start));
      const last = Math.max(...hintRanges.map((range) => range.end));
      const chosen = last - first + 1 <= 14
        ? { start: first, end: last }
        : hintRanges[hintRanges.length - 1]!;
      const boxes = boxesForRange(chosen);
      showLocatedHighlight(targetPage, boxes);
      scrollToBox(targetPage, boxes[0]);
      return;
    }
    if (!needlePlan.pageExcerpt) {
      const quoteRange = lineRangeForNeedle(quote);
      if (quoteRange) {
        const boxes = boxesForRange(quoteRange);
        showLocatedHighlight(targetPage, boxes);
        scrollToBox(targetPage, boxes[0]);
        return;
      }
    }

    let fallback: { page: number; boxes: Array<{ bbox: number[] }>; message?: string } | null = null;
    let fuzzyFallback: { page: number; boxes: Array<{ bbox: number[] }>; message?: string } | null = null;
    for (const needle of allNeedles.slice(0, 8)) {
      if (stale()) return;
      try {
        const location = await api.locateQuote(document.id, targetPage, needle, undefined, { pageOnly: true });
        if (stale()) return;
        if (location.boxes.length === 0) continue;
        // 逐字命中的候选优先；靠二字重合度猜出来的区域先记下，所有候选都不精确时才用，
        // 避免同一段里先撞上一个“看起来像”的模糊行、把精确的那句盖掉。
        const fuzzy = (location.message ?? '').includes('概括/转述');
        if (location.page === targetPage) {
          if (fuzzy) {
            if (!fuzzyFallback) fuzzyFallback = location;
            continue;
          }
          const boxes = expandBoxesToLines(location.boxes.map((box) => box.bbox), pageLines);
          showLocatedHighlight(targetPage, boxes);
          scrollToBox(targetPage, boxes[0]);
          return;
        }
        if (!fuzzy && !fallback) fallback = location;
      } catch {
        // 单个候选定位失败不影响其他候选。
      }
    }
    if (fuzzyFallback) {
      const boxes = expandBoxesToLines(fuzzyFallback.boxes.map((box) => box.bbox), pageLines);
      showLocatedHighlight(fuzzyFallback.page, boxes);
      scrollToBox(fuzzyFallback.page, boxes[0]);
      if (fuzzyFallback.message) showLocateHint(fuzzyFallback.message);
      return;
    }

    // 记录页确实找不到：再允许一次跨页找回（旧文档页码可能偏移），并如实说明。
    const crossNeedle = needlePlan.crossNeedle;
    if (crossNeedle) {
      try {
        const location = await api.locateQuote(document.id, targetPage, crossNeedle);
        if (stale()) return;
        if (location.boxes.length > 0) {
          if (location.corrected) scrollToPage(location.page);
          let lines = pageLines;
          if (location.page !== targetPage) {
            try { lines = (await api.getPageData(document.id, location.page)).lines; } catch { /* 保持原框 */ }
          }
          const boxes = expandBoxesToLines(location.boxes.map((box) => box.bbox), lines);
          showLocatedHighlight(location.page, boxes);
          scrollToBox(location.page, boxes[0]);
          if (location.corrected) showLocateHint(location.message ?? '这段文字实际不在记录页，已按实际位置定位。');
          return;
        }
      } catch {
        // 定位失败时仍停留在目标页。
      }
    }
    if (fallback) {
      if (fallback.page !== targetPage) scrollToPage(fallback.page);
      const boxes = expandBoxesToLines(fallback.boxes.map((box) => box.bbox), pageLines);
      showLocatedHighlight(fallback.page, boxes);
      scrollToBox(fallback.page, boxes[0]);
      if (fallback.page !== targetPage) {
        showLocateHint(fallback.message ?? '这段文字实际不在记录页，已按实际位置定位。');
      }
      return;
    }
    showLocateHint(
      needlePlan.pageExcerpt
        ? '这条引用标注的是整页文字，回答里没有可逐字定位到具体行的对应句；请在页内搜索关键词核对。'
        : '第 ' + targetPage + ' 页没有找到这条引文的精确位置：锚点可能来自转述，或该页文字与 OCR 识别不一致；可在页内搜索关键词核对。'
    );
  };

  const openAgentForSelection = (page: number, quote: string): void => {
    setAgentContext({
      documentId: document.id,
      name: document.name,
      page,
      quote,
      sectionTitle: sectionTitleAt(page)
    });
    setPanel('agent');
    setPanelOpen(true);
  };
  /** 批注/笔记卡片的「提问」：把该条作为引用块带入阅读伙伴输入框。 */
  const askAboutReference = (reference: AgentReference): void => {
    const targetPage = reference.page ?? page;
    setAgentContext({
      documentId: document.id,
      name: document.name,
      page: targetPage,
      quote: '',
      sectionTitle: sectionTitleAt(targetPage)
    });
    setAgentReferenceSeed({ refs: [reference] });
    setPanel('agent');
    setPanelOpen(true);
  };
  const askAboutAnnotation = (annotation: AnnotationRecord): void => {
    askAboutReference(referenceFromAnnotation(annotation, document.name));
  };
  const askAboutNote = (note: NoteRecord): void => {
    askAboutReference(referenceFromNote(note, document.name));
  };
  // 选区只对「本页这一轮」有效：翻页时清掉选文并同步页码与章节，
  // 避免前缀停在上一次的页码/选文上（同一页内仍可继续追问）。
  useEffect(() => {
    setAgentContext((current) => {
      if (!current) return current;
      const sectionTitle = sectionTitleAt(page);
      if (current.page === page && !current.quote && current.sectionTitle === sectionTitle) {
        return current;
      }
      return { ...current, page, quote: '', sectionTitle };
    });
    // sectionTitleAt 只读当前已加载的结构/目录，不随它变化重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);
  const [panelOpen, setPanelOpen] = useState(
    () => Boolean(initialPanel) || window.innerWidth > 1180
  );
  // 翻译：默认在阅读页右侧开一栏；栏内可再弹出独立窗口。
  const [translationPanelOpen, setTranslationPanelOpen] = useState(false);
  const [translationPanelInherit, setTranslationPanelInherit] = useState<{
    view: 'paragraph' | 'layout';
    targetLanguage: string;
  } | null>(null);
  const [translationSide, setTranslationSide] = useState<'left' | 'right'>('right');
  const [translationMergePreview, setTranslationMergePreview] = useState<
    'left' | 'right' | null
  >(null);
  const [translationMergeZones, setTranslationMergeZones] = useState<{
    left: { x: number; y: number; width: number; height: number };
    right: { x: number; y: number; width: number; height: number };
  } | null>(null);
  const openPanel = (): void => {
    setPanelOpen(true);
  };
  const togglePanel = (): void => {
    setPanelOpen((value) => !value);
  };
  const canPopOutTranslation = canOpenTranslationWindow(adapter);
  const openTranslation = (): void => {
    setTranslationPanelOpen((value) => !value);
  };
  const popOutTranslation = (state?: {
    view: 'paragraph' | 'layout';
    targetLanguage: string;
  }): void => {
    const openWindow = adapter.openTranslationWindow;
    if (!canPopOutTranslation || !openWindow) return;
    void openWindow(document.id, page, state)
      .then((result) => {
        if (result.ok) {
          setTranslationPanelOpen(false);
          return;
        }
        if (result.message) appDialogs.alert(result.message);
      })
      .catch((error: unknown) => {
        appDialogs.alert(
          '打开翻译窗口失败：' + (error instanceof Error ? error.message : String(error))
        );
      });
  };
  const [sideWidth, setSideWidth] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem('studianda.side.width'));
      if (Number.isFinite(stored) && stored >= 240 && stored <= 560) return stored;
    } catch {
      // 忽略不可用的本地存储
    }
    return 320;
  });
  const [sideResize, setSideResize] = useState<{
    startX: number;
    startWidth: number;
  } | null>(null);
  /** 拖拽阅读伙伴宽度期间冻结 PDF 重排，松手后再一次性适配。 */
  const sideDraggingRef = useRef(false);
  const updateWidthRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!sideResize) return;
    sideDraggingRef.current = true;
    resizingRef.current = true;
    let frame = 0;
    const move = (event: PointerEvent): void => {
      const next = Math.min(
        560,
        Math.max(240, sideResize.startWidth + sideResize.startX - event.clientX)
      );
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setSideWidth(next);
      });
    };
    const up = (): void => {
      sideDraggingRef.current = false;
      resizingRef.current = false;
      setSideResize(null);
      // 松手后按最终宽度重排一次，并保持当前页。
      window.requestAnimationFrame(() => updateWidthRef.current());
    };
    window.document.body.classList.add('kr-resizing-side');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      sideDraggingRef.current = false;
      resizingRef.current = false;
      window.document.body.classList.remove('kr-resizing-side');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [sideResize]);
  useEffect(() => {
    try {
      window.localStorage.setItem('studianda.side.width', String(sideWidth));
    } catch {
      // 本地存储不可用时只保留本次会话
    }
  }, [sideWidth]);
  const [translationWidth, setTranslationWidth] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem('studianda.translation.width'));
      if (Number.isFinite(stored) && stored >= 320 && stored <= 720) return stored;
    } catch {
      // 忽略不可用的本地存储
    }
    return 460;
  });
  const [translationResize, setTranslationResize] = useState<{
    startX: number;
    startWidth: number;
  } | null>(null);
  useEffect(() => {
    if (!translationResize) return;
    let frame = 0;
    const move = (event: PointerEvent): void => {
      const delta =
        translationSide === 'right'
          ? translationResize.startX - event.clientX
          : event.clientX - translationResize.startX;
      const next = Math.min(720, Math.max(320, translationResize.startWidth + delta));
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setTranslationWidth(next);
      });
    };
    const up = (): void => {
      setTranslationResize(null);
    };
    window.document.body.classList.add('kr-resizing-translation');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.document.body.classList.remove('kr-resizing-translation');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [translationResize, translationSide]);
  useEffect(() => {
    try {
      window.localStorage.setItem('studianda.translation.width', String(translationWidth));
    } catch {
      // 本地存储不可用时只保留本次会话
    }
  }, [translationWidth]);
  const sideStyle = {
    '--kr-side-width': `${sideWidth}px`,
    '--kr-translation-width': `${translationWidth}px`
  } as CSSProperties;
  const [located, setLocated] = useState<{ page: number; boxes: number[][] } | null>(null);
  /** 引用跳转高亮计时器：连续点击不同引用时，旧计时器不能提前清掉新的高亮。 */
  const locateTimerRef = useRef<number | null>(null);
  /** 检索定位的取消令牌：连点时旧结果不得覆盖新结果。 */
  const locateCancelRef = useRef(0);
  /** 高亮框 8 秒后自动消失的定时器。 */
  const locateClearTimerRef = useRef<number | null>(null);
  /** 定位提示（没有行坐标时的如实说明）与自动消失定时器。 */
  const locateHintTimerRef = useRef<number | null>(null);
  const [locateHint, setLocateHint] = useState('');
  // 关闭页签/切走时清掉定位定时器，避免在已卸载的组件上 setState。
  useEffect(
    () => () => {
      if (locateClearTimerRef.current) window.clearTimeout(locateClearTimerRef.current);
      if (locateHintTimerRef.current) window.clearTimeout(locateHintTimerRef.current);
    },
    []
  );
  /**
   * 缩放只做视觉变换：页面布局宽度始终是 baseWidth，滚动范围由 spacer 按 zoom 放大。
   * 这样缩放过程不重排 266 页、不重绘画布、不触发 React 渲染，也就没有松手跳变和闪烁。
   * 工具栏百分比用 ref 命令式更新，不进入 React state。
   */
  const pagesFrameRef = useRef<HTMLDivElement | null>(null);
  const pagesSpacerRef = useRef<HTMLDivElement | null>(null);
  const frameSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const zoomRef = useRef(1);
  const [renderQuality, setRenderQuality] = useState(1);
  const zoomInputRef = useRef<HTMLInputElement | null>(null);
  const zoomAnchorRef = useRef<{
    page: number;
    fx: number;
    fy: number;
    viewX: number;
    viewY: number;
  } | null>(null);
  const zoomSettleTimerRef = useRef(0);
  /** 缩放校正滚动期间跳过昂贵的页码检测（避免每个滚轮 tick 扫描 266 页 DOM）。 */
  const zoomingRef = useRef(false);
  const handleScrollRef = useRef<() => void>(() => {});

  const syncZoomInput = (value: number): void => {
    const input = zoomInputRef.current;
    if (input) input.value = `${Math.round(value * 100)}%`;
  };

  /** 预览时把占位层尺寸一起缩放：transform 不改布局，不扩占位层则滚动范围/锚点会被旧尺寸夹住。 */
  const setSpacerSize = (preview: number): void => {
    const spacer = pagesSpacerRef.current;
    if (!spacer) return;
    const size = frameSizeRef.current;
    if (size.width <= 0 || size.height <= 0) return;
    spacer.style.width = `${Math.round(size.width * preview)}px`;
    spacer.style.height = `${Math.round(size.height * preview)}px`;
  };

  /** 以页面锚点校正滚动位置：让鼠标下（或视口中心）的那一点在缩放前后保持不动。 */
  const correctZoomAnchor = (): void => {
    const anchor = zoomAnchorRef.current;
    const container = scrollRef.current;
    if (!anchor || !container) return;
    const page = container.querySelector<HTMLElement>(`[data-page="${anchor.page}"]`);
    if (!page) return;
    const pageRect = page.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    container.scrollLeft +=
      pageRect.left + pageRect.width * anchor.fx - (containerRect.left + anchor.viewX);
    container.scrollTop +=
      pageRect.top + pageRect.height * anchor.fy - (containerRect.top + anchor.viewY);
    // 缩放会改变页内偏移：校正后记下新位置（含缩放），切页签/回主页后按同一缩放恢复。
    rememberReaderPosition(anchor.page, page);
  };

  /**
   * 统一缩放入口：transform + spacer 同步更新，纯 DOM 操作。
   * `center` 为 true 时（工具栏/快捷键/输入框）以阅读区中心为锚点；滚轮由 onWheel 自己设鼠标锚点。
   */
  const applyZoomValue = (nextValue: number, options?: { center?: boolean }): void => {
    const clamped = Math.min(2.4, Math.max(0.6, nextValue));
    zoomRef.current = clamped;
    const container = scrollRef.current;
    const frame = pagesFrameRef.current;
    if (options?.center && container) {
      const containerRect = container.getBoundingClientRect();
      const viewX = containerRect.width / 2;
      const viewY = containerRect.height / 2;
      const element = window.document.elementFromPoint(
        containerRect.left + viewX,
        containerRect.top + viewY
      );
      const pageEl =
        (element?.closest?.('.kr-pdf-page') as HTMLElement | null) ??
        container.querySelector<HTMLElement>(`[data-page="${page}"]`);
      if (pageEl) {
        const rect = pageEl.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          zoomAnchorRef.current = {
            page: Number(pageEl.dataset.page ?? '1'),
            fx: Math.max(0, Math.min(1, (containerRect.left + viewX - rect.left) / rect.width)),
            fy: Math.max(0, Math.min(1, (containerRect.top + viewY - rect.top) / rect.height)),
            viewX,
            viewY
          };
        }
      }
    }
    syncZoomInput(clamped);
    if (!container || !frame) return;
    zoomingRef.current = true;
    frameSizeRef.current = { width: frame.offsetWidth, height: frame.offsetHeight };
    container.style.setProperty('--kr-preview-zoom', String(clamped));
    container.classList.toggle('is-zooming', clamped !== 1);
    frame.style.willChange = clamped === 1 ? '' : 'transform';
    setSpacerSize(clamped);
    window.requestAnimationFrame(() => {
      correctZoomAnchor();
      if (zoomSettleTimerRef.current) window.clearTimeout(zoomSettleTimerRef.current);
      zoomSettleTimerRef.current = window.setTimeout(() => {
        correctZoomAnchor();
        zoomAnchorRef.current = null;
        zoomingRef.current = false;
        // 缩放停止后提高位图分辨率重绘（只改 canvas 内部分辨率，不改布局）。
        const targetQuality = zoomRef.current >= 1.3 ? 1.5 : 1;
        setRenderQuality((previous) => (previous === targetQuality ? previous : targetQuality));
        // 缩放结束后补一次页码检测（缩放期间的滚动事件被跳过了），并记下带新缩放的精确位置。
        handleScrollRef.current();
        rememberReaderPosition();
      }, 260);
    });
  };

  const setZoomAnchored = (nextValue: number): void => {
    applyZoomValue(nextValue, { center: true });
  };

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const nextPercent = Math.min(
        240,
        Math.max(60, Math.round(zoomRef.current * 100) + (event.deltaY < 0 ? 10 : -10))
      );
      const next = nextPercent / 100;
      if (next === zoomRef.current) return;
      const containerRect = container.getBoundingClientRect();
      const target = (event.target as Element | null)?.closest?.('.kr-pdf-page');
      const rect = target?.getBoundingClientRect();
      if (target && rect && rect.width > 0 && rect.height > 0) {
        zoomAnchorRef.current = {
          page: Number((target as HTMLElement).dataset.page ?? '1'),
          fx: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
          fy: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
          viewX: event.clientX - containerRect.left,
          viewY: event.clientY - containerRect.top
        };
      }
      // 直接改 DOM，不 setState：滚轮期间完全不触发 React 渲染。
      applyZoomValue(next);
    };
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', onWheel);
      if (zoomSettleTimerRef.current) {
        window.clearTimeout(zoomSettleTimerRef.current);
        zoomSettleTimerRef.current = 0;
      }
    };
  }, []);
  const [baseWidth, setBaseWidth] = useState(() => {
    // 首帧就用接近真实容器的宽度，避免打开文献时页面先窄后宽、产生跳动。
    const available = (typeof window === 'undefined' ? 1200 : window.innerWidth) - 420;
    return Math.min(920, Math.max(360, available - 56));
  });
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const suppressScrollRef = useRef(false);
  /** 侧栏展开/收起等宽度变化期间，暂停滚动测页，避免把页码测成相邻页。 */
  const resizingRef = useRef(false);
  const resizeSettleTimerRef = useRef(0);
  const scrollFrameRef = useRef(0);
  /** 当前与滚动视口相交的页面元素：滚动时只量这几页，不再每帧遍历整本书。 */
  const visiblePagesRef = useRef(new Map<number, HTMLElement>());
  const pageRef = useRef(page);
  pageRef.current = page;
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  const baseWidthRef = useRef(baseWidth);
  baseWidthRef.current = baseWidth;
  /** 最近一次记录的精确阅读位置（页码 + 页内偏移 + 缩放）：切回页签/重新挂载时恢复。 */
  const initialPositionRef = useRef<ReaderTabPosition | null>(initialPosition ?? null);
  const positionRef = useRef<ReaderTabPosition | null>(initialPosition ?? null);
  const onPositionChangeRef = useRef(onPositionChange);
  onPositionChangeRef.current = onPositionChange;
  /** 后台页签 display:none 时尺寸为 0，不参与页码/位置检测。 */
  const activeRef = useRef(active);
  activeRef.current = active;
  /** 连续对齐恢复的取消函数：再次恢复/用户滚动时停手。 */
  const restorePositionCancelRef = useRef<(() => void) | null>(null);

  /**
   * 记录当前精确阅读位置（页码 + 页内偏移 + 缩放）。
   * 只在位置有变化时回报给 Workspace：滚动/缩放过程中不触发 React 渲染。
   */
  const rememberReaderPosition = (pageNumber?: number, pageElement?: HTMLElement | null): void => {
    const container = scrollRef.current;
    if (!container || container.clientWidth === 0 || container.clientHeight === 0) return;
    const target = Math.max(1, Math.trunc(pageNumber ?? pageRef.current));
    const element =
      pageElement ?? container.querySelector<HTMLElement>(`[data-page="${target}"]`);
    if (!element) return;
    const next = createReaderTabPosition(
      target,
      element.getBoundingClientRect().top - container.getBoundingClientRect().top,
      zoomRef.current
    );
    if (!next) return;
    if (sameReaderTabPosition(positionRef.current, next)) return;
    positionRef.current = next;
    onPositionChangeRef.current?.(next);
  };

  /** 把某一页的顶部对齐到记录位置；布局稳定前可能被多次调用。 */
  const alignReaderPosition = (position: ReaderTabPosition, container: HTMLDivElement): void => {
    if (container.clientWidth === 0 || container.clientHeight === 0) return;
    const element = container.querySelector<HTMLElement>(`[data-page="${position.page}"]`);
    if (!element) return;
    const delta = readerScrollDelta(
      position,
      element.getBoundingClientRect().top - container.getBoundingClientRect().top
    );
    if (Math.abs(delta) > 1) container.scrollTop += delta;
  };

  /**
   * 恢复到记录位置：页图/页高在挂载后 1–2 秒内才稳定，期间持续对齐；
   * 用户一滚轮/触摸/按键就停手，不把人拉回去。
   */
  const restoreReaderPosition = (position: ReaderTabPosition | null): void => {
    const container = scrollRef.current;
    if (!container || !position) return;
    restorePositionCancelRef.current?.();
    let cancelled = false;
    const timers: number[] = [];
    const userEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    let observer: ResizeObserver | undefined;
    const stop = (): void => {
      if (cancelled) return;
      cancelled = true;
      observer?.disconnect();
      for (const event of userEvents) container.removeEventListener(event, stop);
      for (const timer of timers) window.clearTimeout(timer);
      if (restorePositionCancelRef.current === stop) restorePositionCancelRef.current = null;
    };
    const align = (): void => {
      if (!cancelled) alignReaderPosition(position, container);
    };
    for (const event of userEvents) container.addEventListener(event, stop, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      const pages = container.querySelector('.kr-pages');
      if (pages) {
        observer = new ResizeObserver(align);
        observer.observe(pages);
      }
    }
    restorePositionCancelRef.current = stop;
    window.requestAnimationFrame(align);
    for (const delay of [60, 180, 360, 700, 1100]) timers.push(window.setTimeout(align, delay));
    timers.push(window.setTimeout(stop, 1600));
  };
  useEffect(
    () => () => {
      restorePositionCancelRef.current?.();
    },
    []
  );
  const exportMenuRef = useRef<HTMLDetailsElement | null>(null);
  const ocrMenuRef = useRef<HTMLDetailsElement | null>(null);
  useEffect(() => {
    const close = (event: MouseEvent): void => {
      for (const menu of [exportMenuRef.current, ocrMenuRef.current]) {
        if (menu?.open && !menu.contains(event.target as Node)) menu.removeAttribute('open');
      }
    };
    window.document.addEventListener('mousedown', close);
    return () => window.document.removeEventListener('mousedown', close);
  }, []);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [defaultPageRatio, setDefaultPageRatio] = useState(1.414);
  /** 每页真实宽高比（打开时一次算好）；让所有页面框从一开始就是最终高度。 */
  const [pageRatios, setPageRatios] = useState<number[]>([]);
  const [pdfError, setPdfError] = useState<string | null>(null);
  useLayoutEffect(() => {
    const frame = pagesFrameRef.current;
    if (!frame || typeof ResizeObserver === 'undefined') return undefined;
    const measure = (): void => {
      frameSizeRef.current = { width: frame.offsetWidth, height: frame.offsetHeight };
      if (zoomRef.current === 1) setSpacerSize(1);
      else setSpacerSize(zoomRef.current);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [pdf]);

  const annotationsQuery = useQuery({
    queryKey: ['annotations', document.id],
    queryFn: () => api.listAnnotations(document.id)
  });

  // 批注关系（同一篇文献内的对称边）：整篇一次取回，面板按条目过滤；
  // 对照窗与图都用同一份数据，避免每条批注各发一次请求。
  const annotationLinksQuery = useQuery({
    queryKey: ['annotation-links', document.id],
    queryFn: () => api.listAnnotationLinks(document.id)
  });

  const bookmarksQuery = useQuery({
    queryKey: ['bookmarks', document.id],
    queryFn: () => api.listBookmarks(document.id)
  });

  const notesQuery = useQuery({
    queryKey: ['notes', document.id],
    queryFn: () => api.listNotes(document.id)
  });

  // 参考文献识别（文末列表 + 页下注 + 页面内引用）：只在切到「参考」面板时请求一次。
  const referencesQuery = useQuery({
    queryKey: ['references', document.id],
    queryFn: () => api.getReferences(document.id),
    enabled: panel === 'references' || referencesWanted,
    retry: false,
    staleTime: 60_000
  });
  const applyReferenceResult = (data: DocumentReferences): void => {
    queryClient.setQueryData(['references', document.id], data);
  };
  const updateReference = useMutation({
    mutationFn: (input: { entryId: string; patch: ReferenceEntryInput }) =>
      api.updateReferenceEntry(document.id, input.entryId, input.patch),
    onSuccess: applyReferenceResult
  });
  const addReference = useMutation({
    mutationFn: (input: ReferenceEntryInput) => api.addReferenceEntry(document.id, input),
    onSuccess: applyReferenceResult
  });
  const deleteReference = useMutation({
    mutationFn: (entryId: string) => api.deleteReferenceEntry(document.id, entryId),
    onSuccess: applyReferenceResult
  });
  const resetReferences = useMutation({
    mutationFn: () => api.resetReferenceEdits(document.id),
    onSuccess: applyReferenceResult
  });

  /** 选中的一段文字可能含多条参考文献：按行首 [1]/[2]/① 拆开，逐条新增。 */
  const splitReferenceSelection = (text: string): string[] => {
    const value = text.replace(/\r/g, '').trim();
    if (!value) return [];
    const byLine = value
      .split(/\n(?=\s*(?:\[\d{1,3}\]|[\u2460-\u2473]))/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (byLine.length > 1) return byLine;
    const inline = value
      .split(/(?=\s*\[\d{1,3}\])/)
      .map((part) => part.trim())
      .filter(Boolean);
    return inline.length > 1 ? inline : [value];
  };


  const addReferencesFromSelection = async (
    targetPage: number,
    text: string
  ): Promise<void> => {
    const parts = splitReferenceSelection(text);
    if (parts.length === 0) return;
    setReferencesWanted(true);
    try {
      let latest: DocumentReferences | null = null;
      for (const raw of parts) {
        latest = await api.addReferenceEntry(document.id, {
          raw,
          page: targetPage,
          kind: 'manual'
        });
      }
      if (latest) applyReferenceResult(latest);
      appDialogs.alert(
        parts.length > 1
          ? `已添加 ${parts.length} 条参考文献。可在右侧「阅读伙伴 → 参考」中继续编辑。`
          : '已加入参考文献。可在右侧「阅读伙伴 → 参考」中继续编辑。'
      );
    } catch (error) {
      appDialogs.alert(
        `加入参考文献失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  // 回收站按需加载：只有切到笔记/批注回收站视图时才请求。
  const [notesTrashOpen, setNotesTrashOpen] = useState(false);
  const [annotationsTrashOpen, setAnnotationsTrashOpen] = useState(false);
  const trashNotesQuery = useQuery({
    queryKey: ['notes', document.id, 'trash'],
    queryFn: () => api.listNotes(document.id, true),
    enabled: notesTrashOpen
  });
  const trashAnnotationsQuery = useQuery({
    queryKey: ['annotations', document.id, 'trash'],
    queryFn: () => api.listAnnotations(document.id, true),
    enabled: annotationsTrashOpen
  });

  const navigationQuery = useQuery({
    queryKey: ['navigation', document.id],
    queryFn: () => api.listNavigation(document.id)
  });

  // 目录预览：前 120 条 + nodes_truncated，状态仍以 navigation-status 为准。
  const navigationPreviewQuery = useQuery({
    queryKey: ['navigation-preview', document.id],
    queryFn: () => api.getNavigationPreview(document.id)
  });


  const navigationStatusQuery = useQuery({
    queryKey: ['navigation-status', document.id],
    queryFn: () => api.getNavigationStatus(document.id),
    refetchInterval: (query) =>
      query.state.data?.state === 'building' ? 800 : false
  });

  const masksQuery = useQuery({
    queryKey: ['masks', document.id],
    queryFn: () => api.listPageMasks(document.id)
  });

  /**
   * 选区/复制要排除的区域（页眉页脚、页边页码、脚注块）。
   *
   * 与内容块识别同源同版本，打开阅读页就开始取：等用户拖选时已经就绪。取不到就当没有
   * 排除项（不阻塞选区，也不乱删字），下轮识别/重开阅读页自然恢复。
   */
  const exclusionZonesQuery = useQuery({
    queryKey: ['exclusion-zones', document.id],
    queryFn: () => api.getDocumentExclusionZones(document.id),
    staleTime: 60_000
  });

  // 页遮罩索引重建状态：后台重建超过页数阈值时轮询，结束后停止；失败如实展示。
  const maskStatusQuery = useQuery({
    queryKey: ['mask-status', document.id],
    queryFn: () => api.getMaskIndexStatus(document.id),
    refetchInterval: (query) =>
      query.state.data?.state === 'rebuilding' ? 1500 : false
  });
  // 遮罩变更后服务端可能异步启动后台重建：稍后再刷一次状态，才能看到 rebuilding 并开始轮询。
  const refreshMaskStatusSoon = (): void => {
    window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ['mask-status', document.id] });
    }, 800);
  };

  // 框选批注的 OCR 是异步回填：按批注 id 记录创建时的空 quote。
  // 用户在识别完成前手工改过 quote 后，后台结果不再覆盖；不同批注互不影响。
  const pendingAnnotationOcrRef = useRef<Map<string, string>>(new Map());
  const createAnnotation = useMutation({
    mutationFn: async (input: {
      page: number;
      content?: string;
      quote?: string;
      rects?: string;
      color?: string;
      style?: string;
      origin?: 'ai' | 'user';
      /** 跨页选区：多段原文区间（JSON）；传了就以段为准，服务端派生 page/rects/quote。 */
      segments?: string;
    }) => {
      // 先落库框选批注，让批注框立刻出现；扫描件的区域 OCR 随后在后台补 quote。
      // 每条批注按自己的 id 回填，OCR 并发/乱序不会把文字写到别的批注上。
      const created = await api.createAnnotation({
        documentId: document.id,
        ...input,
        quote: input.quote ?? ''
      });
      if (!input.quote && input.rects) {
        pendingAnnotationOcrRef.current.set(created.id, created.quote);
        setAnnotationPurgeNotice('正在自动识别框选区域的文字…');
        void (async () => {
          try {
            /*
             * 跨页框选时 `rects` 只是菜单所在页的矩形，OCR 必须用与 page 对应的那一段；
             * 否则会拿 A 页的 bbox 去识别 B 页，结果为空（v0.1.52 的框选批注“不识别文字”）。
             */
            const segments = input.segments
              ? (JSON.parse(input.segments) as Array<{ page: number; rects: number[][] }>)
              : null;
            const matchedSegment =
              segments?.find((segment) => segment.page === input.page) ??
              segments?.find((segment) => segment.rects.length > 0) ??
              null;
            const rects = matchedSegment?.rects ?? (JSON.parse(input.rects!) as number[][]);
            const bbox = Array.isArray(rects) ? rects[0] : null;
            if (!Array.isArray(bbox) || bbox.length < 4) return;
            const region = await api.recognizeRegion(document.id, matchedSegment?.page ?? input.page, {
              x0: bbox[0]!,
              y0: bbox[1]!,
              x1: bbox[2]!,
              y1: bbox[3]!
            });
            const quote = normalizeQuoteText(region.textReflowed || region.text || '');
            if (!quote || looksLikeOcrNoTextReply(quote)) {
              setAnnotationPurgeNotice(
                '该区域没有可识别的文字（可能框到了图片或空白）；可调整选区重新框选，或在批注卡片里点「识别文字」重试。'
              );
              return;
            }
            // 用户在 OCR 完成前已经改过 quote：尊重用户输入，不覆盖。
            if (pendingAnnotationOcrRef.current.get(created.id) !== created.quote) return;
            await api.updateAnnotation(created.id, { quote });
            await queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
            setAnnotationPurgeNotice('已自动识别并写入批注原文。');
          } catch {
            // OCR 不可用（未下载语言包/服务未配置）或用户已删除这条批注：
            // 批注框和用户内容已经保存，这里静默保留空 quote，用户可手动补。
            setAnnotationPurgeNotice(
              '自动识别未成功：可在批注浮窗里点「重新识别区域文字」重试。'
            );
          } finally {
            pendingAnnotationOcrRef.current.delete(created.id);
          }
        })();
      }
      return created;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
    }
  });

  /**
   * 对已有框选批注重新做区域 OCR（v0.1.53）：
   * 自动识别只在创建时 quote 为空才跑；文字层有乱码、扫描页当时没装语言包等情况，
   * 用户可以在批注浮窗里手动重试，识别结果写回 quote（不改批注内容与样式）。
   */
  const recognizeAnnotationRegion = useMutation({
    mutationFn: async (annotation: AnnotationRecord) => {
      const segment = annotationSegmentsOf(annotation).find((item) => item.rects.length > 0);
      if (!segment) throw new Error('这条批注没有区域坐标，无法重新识别。');
      const rect = segment.rects[0]!;
      const result = await api.recognizeRegion(document.id, segment.page, {
        x0: rect[0]!,
        y0: rect[1]!,
        x1: rect[2]!,
        y1: rect[3]!
      });
      const quote = normalizeQuoteText(result.textReflowed || result.text || '');
      if (!quote || looksLikeOcrNoTextReply(quote)) {
        throw new Error(
          '该区域没有可识别的文字（可能框到了图片或空白）：请调整选区，或确认已下载本机 OCR 语言包后重试。'
        );
      }
      await api.updateAnnotation(annotation.id, { quote });
      return quote;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
    }
  });

  const deleteAnnotation = useMutation({
    mutationFn: (id: string) => api.deleteAnnotation(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      setAnnotationPurgeNotice('批注已移入回收站，可在批注回收站恢复或彻底删除。');
    },
    onError: (error: Error) => setAnnotationPurgeNotice(`移入回收站失败：${error.message}`)
  });

  const restoreAnnotation = useMutation({
    mutationFn: (id: string) => api.restoreAnnotation(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      setAnnotationPurgeNotice('批注已恢复。');
    },
    onError: (error: Error) => setAnnotationPurgeNotice(`恢复批注失败：${error.message}`)
  });

  const purgeAnnotation = useMutation({
    mutationFn: (id: string) => api.purgeAnnotation(id),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      setAnnotationPurgeNotice(
        result.freedAssets > 0
          ? `已彻底删除批注，释放 ${result.freedAssets} 个图片资源（${formatByteSize(
              result.freedBytes
            )}）。`
          : '已彻底删除批注。'
      );
    },
    onError: (error: Error) =>
      setAnnotationPurgeNotice(`彻底删除批注失败：${error.message}`)
  });

  const updateAnnotation = useMutation({
    mutationFn: ({
      id,
      input
    }: {
      id: string;
      input: {
        content?: string;
        quote?: string;
        color?: string;
        style?: string;
        origin?: 'ai' | 'user';
        segments?: string;
      };
    }) => {
      // 用户手工改过 quote：取消该批注的 OCR 回填，避免后台结果覆盖用户文字。
      if (
        input.quote !== undefined &&
        pendingAnnotationOcrRef.current.has(id) &&
        input.quote !== pendingAnnotationOcrRef.current.get(id)
      ) {
        pendingAnnotationOcrRef.current.delete(id);
      }
      return api.updateAnnotation(id, input);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
    }
  });

  // 多段批注的追加模式与合并/拆分：追加模式挂在阅读器上（可以跨页），面板/浮窗只
  // 负责进入模式；真正写 segments 的入口只有 appendAnnotationSegment 一处。
  const [appendTargetId, setAppendTargetId] = useState<string | null>(null);
  const [appendHint, setAppendHint] = useState('');
  const [annotationMergeNotice, setAnnotationMergeNotice] = useState<{
    message: string;
    mergeId?: string;
  } | null>(null);
  const appendTargetAnnotation =
    (annotationsQuery.data ?? []).find((annotation) => annotation.id === appendTargetId) ?? null;

  // Esc 退出追加模式；目标批注被删除/合并后也自动退出，避免选区写进不存在的批注。
  useEffect(() => {
    if (!appendTargetId) return;
    if (
      annotationsQuery.data &&
      !annotationsQuery.data.some((annotation) => annotation.id === appendTargetId)
    ) {
      setAppendTargetId(null);
      setAppendHint('');
      return;
    }
    // 只在应用挂载根内监听 Esc：嵌进 DSH 面板时不能把别的输入框的 Esc 也吞掉。
    return onHostKeyDown((event) => {
      if (event.key !== 'Escape') return;
      setAppendTargetId(null);
      setAppendHint('');
    });
  }, [appendTargetId, annotationsQuery.data]);

  const beginAppendTo = (annotation: AnnotationRecord): void => {
    setAppendTargetId(annotation.id);
    setAppendHint('');
  };

  /**
   * 把一组新区间并进已有批注：段数据是唯一真相，页/矩形/原文都由它派生（服务端算）。
   * 用 mergeAnnotationSegments 统一排序与去重，连续追加多段时顺序稳定。
   * 跨页选区一次并入多页时也走这里，避免逐段 mutate 互相覆盖。
   */
  const appendAnnotationSegments = (input: {
    targetId: string;
    segments: AnnotationSegment[];
  }): void => {
    const annotation = (annotationsQuery.data ?? []).find((item) => item.id === input.targetId);
    if (!annotation) {
      setAppendTargetId(null);
      setAnnotationMergeNotice({ message: '要追加的批注已不存在，已退出追加模式。' });
      return;
    }
    const segments = mergeAnnotationSegments(
      annotationSegmentsOf(annotation),
      input.segments
    );
    updateAnnotation.mutate(
      { id: input.targetId, input: { segments: writeAnnotationSegments(segments) } },
      {
        onSuccess: (updated) => {
          // 立刻把最新批注写回缓存：连续追加多段时不能等下一次 refetch，
          // 否则第二次追加会基于旧 segments 计算，把刚加的那段吞掉。
          queryClient.setQueryData<AnnotationRecord[]>(
            ['annotations', document.id],
            (current) =>
              current
                ? current.map((item) => (item.id === updated.id ? updated : item))
                : current
          );
          const pages = input.segments.map((segment) => segment.page);
          setAppendHint(
            `已追加第 ${pages.join('、')} 页的一段（共 ${segments.length} 段）。`
          );
        },
        onError: (error) => {
          setAnnotationMergeNotice({ message: `追加失败：${error.message}` });
        }
      }
    );
  };

  /** 单段追加（原有入口）：并入一条区间，行为不变。 */
  const appendAnnotationSegment = (input: {
    targetId: string;
    page: number;
    rects: number[][];
    quote: string;
  }): void => {
    appendAnnotationSegments({
      targetId: input.targetId,
      segments: [{ page: input.page, rects: input.rects, quote: input.quote }]
    });
  };

  /** 页面上生效的排除框：识别出的噪声/脚注 + 用户忽略区（页遮罩）。 */
  const exclusionZonesForPage = (page: number): readonly SelectionZone[] => {
    const zones: SelectionZone[] = [];
    for (const zone of exclusionZonesQuery.data?.zones ?? []) {
      if (zone.page !== page) continue;
      zones.push({
        bbox: zone.bbox,
        kind: zone.kind === 'footnote' ? 'footnote' : 'noise'
      });
    }
    for (const mask of masksQuery.data ?? []) {
      if (!maskAppliesToPage(mask, page)) continue;
      zones.push({ bbox: [mask.x0, mask.y0, mask.x1, mask.y1], kind: 'noise' });
    }
    return zones;
  };

  /** 指针下是哪一页（画布矩形命中即可，框选不必点在文字上）。 */
  const pageHandleAtPoint = (
    x: number,
    y: number,
    layers: readonly TextLayerHandle[]
  ): TextLayerHandle | undefined =>
    layers.find((handle) => {
      const box = (handle.canvas ?? handle.layer).getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    });

  /** 视口坐标 → 某页内的归一化坐标。 */
  const normalizedPointInPage = (
    x: number,
    y: number,
    handle: TextLayerHandle
  ): { x: number; y: number } => {
    const box = (handle.canvas ?? handle.layer).getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (x - box.left) / Math.max(1, box.width))),
      y: Math.max(0, Math.min(1, (y - box.top) / Math.max(1, box.height)))
    };
  };

  /**
   * 区域框选收尾：可跨页，每页一段。
   *
   * 有文字层的页把框内文字一起带出来（引用/复制/提问直接用）；没有文字层的扫描页
   * 只留每页矩形段，区域批注与 OCR 仍然可用。单页仍走旧的 page/rects/quote 口径，
   * 跨页才写成 segments。
   */
  const finishRegionDrag = (box: {
    left: number;
    top: number;
    right: number;
    bottom: number;
  }): void => {
    regionDragCompletedAtRef.current = Date.now();
    setRegionBox(null);
    if (box.right - box.left < 6 || box.bottom - box.top < 6) return;
    const layers = collectTextLayers(scrollRef.current);
    if (layers.length === 0) return;
    const built = buildSelection(
      collectBoxSelectionPages(box, layers, exclusionZonesForPage)
    );
    const quoteByPage = new Map(
      built.segments.map((segment) => [segment.page, segment.quote])
    );
    const segments = layers
      .map((handle) => {
        const pageBox = (handle.canvas ?? handle.layer).getBoundingClientRect();
        const left = Math.max(box.left, pageBox.left);
        const top = Math.max(box.top, pageBox.top);
        const right = Math.min(box.right, pageBox.right);
        const bottom = Math.min(box.bottom, pageBox.bottom);
        if (right - left < 2 || bottom - top < 2) return null;
        const normalize = (value: number, origin: number, size: number): number =>
          Math.max(0, Math.min(1, (value - origin) / Math.max(1, size)));
        return {
          page: handle.page,
          rects: [
            [
              normalize(left, pageBox.left, pageBox.width),
              normalize(top, pageBox.top, pageBox.height),
              normalize(right, pageBox.left, pageBox.width),
              normalize(bottom, pageBox.top, pageBox.height)
            ]
          ],
          quote: quoteByPage.get(handle.page) ?? ''
        };
      })
      .filter(
        (segment): segment is { page: number; rects: number[][]; quote: string } =>
          Boolean(segment)
      );
    if (segments.length === 0) return;
    // 追加模式同样支持框选（单页或跨页）：每页一块区域作为新段并入目标批注，不弹新建菜单。
    if (appendTargetAnnotation) {
      appendAnnotationSegments({ targetId: appendTargetAnnotation.id, segments });
      window.getSelection()?.removeAllRanges();
      setRegionMode(false);
      return;
    }
    const multiPage = segments.length > 1;
    const menuLayer =
      pageHandleAtPoint(box.right, box.bottom, layers) ??
      pageHandleAtPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2, layers) ??
      layers[0]!;
    const menuSegment =
      segments.find((segment) => segment.page === menuLayer.page) ?? segments[0]!;
    setCrossDraft({
      menuPage: menuLayer.page,
      draft: {
        quote: multiPage
          ? segments
              .map((segment) => segment.quote)
              .filter(Boolean)
              .join('\n\n')
          : menuSegment.quote,
        rects: menuSegment.rects,
        anchor: normalizedPointInPage(box.right, box.bottom, menuLayer),
        isRegion: true,
        startPage: segments[0]!.page,
        endPage: segments[segments.length - 1]!.page,
        ...(multiPage ? { segments } : {}),
        filtered: built.filtered
      }
    });
    // 区域框选是一次性手势（同 Word 的截图/框选工具）：画完就把模式关掉，
    // 否则动作菜单与批注编辑器上的鼠标事件会继续被框选捕获（保存/拖拽失灵）。
    // 要再框一块，重新点一下工具栏的「区域框选」。
    setRegionMode(false);
  };

  /**
   * 区域框选的按下点：阅读器级一个手势，拖到哪页算哪页、可跨页；
   * 靠近滚动区上下边缘时自动滚动，这样长区域不用先缩放。
   */
  const handleRegionPointerDownCapture = (
    event: ReactPointerEvent<HTMLDivElement>
  ): void => {
    if (!regionMode || event.button !== 0) return;
    const scroll = scrollRef.current;
    if (!scroll) return;
    /*
     * 只接管「按在阅读区里」的按下。
     *
     * React 的 portal 事件按 React 树冒泡，挂在阅读区上的 onPointerDownCapture 也会收到
     * 选区菜单、批注编辑器这些挂在 body 上的浮层的 pointerdown。它们只做几何命中
     * （pageHandleAtPoint 不看谁在最上层），于是：
     *   - 点菜单里的「高亮」被当成又画了一次区域 → stopPropagation，编辑器根本打不开；
     *   - 点弹窗的「保存批注」/ 拖弹窗标题栏同样被吞掉 → 表现为「鼠标还在操作阅读界面」。
     * 用 DOM 祖先判断把浮层排除：浮层都 portal 到 body，不在 .kr-reader__scroll 里。
     * 再加一层 class 兜底，避免以后有浮层被渲染进滚动容器。
     */
    const target = event.target as Element | null;
    if (!target) return;
    if (!target.closest('.kr-reader__scroll') || isReaderFloatingLayerTarget(target)) {
      return;
    }
    const layers = collectTextLayers(scroll);
    if (!pageHandleAtPoint(event.clientX, event.clientY, layers)) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    let lastX = startX;
    let lastY = startY;
    let autoScroll = 0;
    let frame = 0;
    let dragging = true;
    const update = (): void => {
      setRegionBox({
        left: Math.min(startX, lastX),
        top: Math.min(startY, lastY),
        right: Math.max(startX, lastX),
        bottom: Math.max(startY, lastY)
      });
    };
    const tick = (): void => {
      if (!dragging) return;
      if (autoScroll !== 0) scroll.scrollTop += autoScroll;
      update();
      frame = window.requestAnimationFrame(tick);
    };
    const onMove = (ev: PointerEvent): void => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      const rect = scroll.getBoundingClientRect();
      const edge = 48;
      autoScroll = lastY < rect.top + edge ? -16 : lastY > rect.bottom - edge ? 16 : 0;
      update();
    };
    const cleanup = (): void => {
      dragging = false;
      window.cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      regionCleanupRef.current = null;
    };
    // 拖框结束后浏览器还会补一个 click：吞掉它，避免误触批注弹窗/引用弹窗。
    // 监听要留到 click 真的来了（或兜底超时）再摘，不能在 pointerup 就摘。
    const swallowClick = (ev: MouseEvent): void => {
      ev.preventDefault();
      ev.stopPropagation();
      window.removeEventListener('click', swallowClick, true);
    };
    const onUp = (ev: PointerEvent): void => {
      cleanup();
      finishRegionDrag({
        left: Math.min(startX, ev.clientX),
        top: Math.min(startY, ev.clientY),
        right: Math.max(startX, ev.clientX),
        bottom: Math.max(startY, ev.clientY)
      });
    };
    regionCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('click', swallowClick, true);
    window.setTimeout(() => {
      window.removeEventListener('click', swallowClick, true);
    }, 800);
    update();
    frame = window.requestAnimationFrame(tick);
  };

  // 卸载时（切页签/关文献）把进行中的框选监听收掉。
  useEffect(
    () => () => {
      regionCleanupRef.current?.();
    },
    []
  );

  /**
   * 跨页文字选区的接管点。
   *
   * 阅读页的 `onMouseUp` 只认「选区完整落在本页文本层里」；一旦跨页就不处理——历史上
   * 的表现正是：浏览器画出蓝色选区，但没有任何菜单。这里在捕获阶段先看一眼：跨页就由
   * 阅读器把选区拆成每页一段并挂菜单，同时阻止页级处理；单页原样放行，口径不变。
   */
  /** 选区端点落在哪一页（端点都在文本层 span 的文本节点里）。 */
  const pageOfSelectionNode = (node: Node | null | undefined): number | null => {
    if (!node) return null;
    const element =
      node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    const host = element?.closest<HTMLElement>('.kr-pdf-page');
    const page = host ? Number(host.dataset.page) : Number.NaN;
    return Number.isInteger(page) && page > 0 ? page : null;
  };

  const handleSelectionMouseUp = (event: ReactMouseEvent<HTMLDivElement>): void => {
    // 选区菜单/批注浮层是 portal 到 body 的；React 事件仍会冒泡到阅读区的
    // onMouseUpCapture。点菜单按钮的 mouseup 不能当成「点了阅读区空白」去清掉
    // crossDraft，否则 click 触发前菜单已经卸载，表现为「点提问没有反应」。
    if (isReaderFloatingLayerTarget(event.target)) return;
    const selection = window.getSelection();
    const range =
      selection && !selection.isCollapsed && selection.rangeCount > 0
        ? selection.getRangeAt(0)
        : null;
    // 区域框选刚结束时也会来一次 mouseup/click：别把刚弹出的区域动作菜单清掉。
    const recentlyRegionDragged = Date.now() - regionDragCompletedAtRef.current < 500;
    if (!range) {
      if (crossDraft && !recentlyRegionDragged) setCrossDraft(null);
      return;
    }
    // 用选区两端的端点页判断是否跨页：比「跟几个文本层相交」直接，
    // 也不会被页间空隙、别的已挂载阅读页签的文本层干扰。
    const startPage = pageOfSelectionNode(range.startContainer);
    const endPage = pageOfSelectionNode(range.endContainer);
    if (startPage === null || endPage === null || startPage === endPage) {
      // 单页选区交给 ReaderPage 自己处理；顺手清掉上一次的跨页草稿。
      if (crossDraft && !recentlyRegionDragged) setCrossDraft(null);
      return;
    }
    event.stopPropagation();
    const layers = collectTextLayers(scrollRef.current);
    const built = buildSelection(
      collectSelectionPages(range, layers, exclusionZonesForPage)
    );
    if (built.segments.length === 0) {
      setCrossDraft(null);
      return;
    }
    // 追加模式：跨页选区一次性并入目标批注，不弹新建菜单。
    if (appendTargetAnnotation) {
      appendAnnotationSegments({
        targetId: appendTargetAnnotation.id,
        segments: built.segments
      });
      selection?.removeAllRanges();
      return;
    }
    const hovered = layers.find((handle) => {
      const box = (handle.canvas ?? handle.layer).getBoundingClientRect();
      return (
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom
      );
    });
    const menuHandle =
      hovered ??
      layers.find((handle) => handle.page === endPage) ??
      layers[layers.length - 1]!;
    const box = (menuHandle.canvas ?? menuHandle.layer).getBoundingClientRect();
    setCrossDraft({
      menuPage: menuHandle.page,
      draft: {
        quote: built.quote,
        rects: built.segments.find((segment) => segment.page === menuHandle.page)?.rects ?? [],
        anchor: {
          x: Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width))),
          y: Math.max(0, Math.min(1, (event.clientY - box.top) / Math.max(1, box.height)))
        },
        segments: built.segments,
        startPage: built.segments[0]!.page,
        endPage: built.segments[built.segments.length - 1]!.page,
        filtered: built.filtered
      }
    });
  };

  /**
   * 跨页选区的事件入口：包一层 try/catch，异常不能静默——否则用户看到的就是
   * 「画出了选区但什么都没发生」。打到控制台，方便下次定位。
   */
  const handleSelectionMouseUpCapture = (event: ReactMouseEvent<HTMLDivElement>): void => {
    try {
      handleSelectionMouseUp(event);
    } catch (error) {
      console.error('[reader] 跨页选区处理失败', error);
    }
  };

  const mergeAnnotations = useMutation({
    mutationFn: ({ targetId, sourceId }: { targetId: string; sourceId: string }) =>
      api.mergeAnnotations(targetId, sourceId),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      setAnnotationMergeNotice({
        message: '已合并两条批注：源批注在回收站，合并可撤销。',
        mergeId: result.mergeId
      });
    },
    onError: (error: Error) => setAnnotationMergeNotice({ message: `合并失败：${error.message}` })
  });

  const undoAnnotationMerge = useMutation({
    mutationFn: (mergeId: string) => api.undoAnnotationMerge(mergeId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
      setAnnotationMergeNotice({ message: '已撤销合并。' });
    },
    onError: (error: Error) =>
      setAnnotationMergeNotice({ message: `撤销合并失败：${error.message}` })
  });

  const splitAnnotation = useMutation({
    mutationFn: (id: string) => api.splitAnnotation(id),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      setAnnotationMergeNotice({ message: `已拆分为 ${result.annotations.length} 条批注。` });
    },
    onError: (error: Error) => setAnnotationMergeNotice({ message: `拆分失败：${error.message}` })
  });

  // 批注关系：整篇一次取回，面板里按条目过滤；建立/解除后只刷新关系列表。
  const createAnnotationLink = useMutation({
    mutationFn: (input: CreateAnnotationLinkInput) => api.createAnnotationLink(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['annotation-links', document.id] });
      setAnnotationMergeNotice({ message: '已建立批注关联，可在条目下并排对照。' });
    },
    onError: (error: Error) =>
      setAnnotationMergeNotice({ message: `建立关联失败：${error.message}` })
  });

  const deleteAnnotationLink = useMutation({
    mutationFn: (id: string) => api.deleteAnnotationLink(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['annotation-links', document.id] });
      setAnnotationMergeNotice({ message: '已解除批注关联。' });
    },
    onError: (error: Error) =>
      setAnnotationMergeNotice({ message: `解除关联失败：${error.message}` })
  });

  /** 并排对照的两条批注；null 表示关闭对照窗。 */
  const [compareAnnotations, setCompareAnnotations] = useState<{
    left: AnnotationRecord;
    right: AnnotationRecord;
  } | null>(null);

  const createBookmark = useMutation({
    mutationFn: (input: CreateBookmarkInput) => api.createBookmark(document.id, input),
    onSuccess: (bookmark) => {
      void queryClient.invalidateQueries({ queryKey: ['bookmarks', document.id] });
      setBookmarkFocusId(bookmark.id);
      setBookmarksOpen(true);
    }
  });

  const updateBookmark = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateBookmarkInput }) =>
      api.updateBookmark(document.id, id, input),
    onSuccess: (_updated, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['bookmarks', document.id] });
      setBookmarkPulseId(variables.id);
      window.setTimeout(() => {
        setBookmarkPulseId((current) => (current === variables.id ? null : current));
      }, 460);
    }
  });

  const deleteBookmark = useMutation({
    mutationFn: (id: string) => api.deleteBookmark(document.id, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['bookmarks', document.id] });
    }
  });

  const createNote = useMutation({
    mutationFn: (input: { page: number; content: string; origin?: 'ai' | 'user' }) =>
      api.createNote({ documentId: document.id, page: input.page, content: input.content, origin: input.origin }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notes', document.id] });
    }
  });

  const updateNote = useMutation({
    mutationFn: ({
      id,
      input
    }: {
      id: string;
      input: { page: number; content: string; origin?: 'ai' | 'user' };
    }) => api.updateNote(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notes', document.id] });
    }
  });

  const deleteNote = useMutation({
    mutationFn: (id: string) => api.deleteNote(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notes', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      setNotePurgeNotice('笔记已移入回收站，可在笔记回收站恢复或彻底删除。');
    },
    onError: (error: Error) => setNotePurgeNotice(`移入回收站失败：${error.message}`)
  });

  const restoreNote = useMutation({
    mutationFn: (id: string) => api.restoreNote(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notes', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      setNotePurgeNotice('笔记已恢复。');
    },
    onError: (error: Error) => setNotePurgeNotice(`恢复笔记失败：${error.message}`)
  });

  const purgeNote = useMutation({
    mutationFn: (id: string) => api.purgeNote(id),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['notes', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
      void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
      void queryClient.invalidateQueries({ queryKey: ['note-asset-usage'] });
      setNotePurgeNotice(
        result.freedAssets > 0
          ? `已彻底删除笔记，释放 ${result.freedAssets} 个图片资源（${formatByteSize(
              result.freedBytes
            )}）。`
          : '已彻底删除笔记。'
      );
    },
    onError: (error: Error) => setNotePurgeNotice(`彻底删除笔记失败：${error.message}`)
  });

  // 阅读视图内的「从 Zotero 导入批注与笔记」入口（设置页的 Zotero 分区仍有同一入口）。
  // 只对 Zotero 来源文献显示；流程为预览 → window.confirm → 导入，结果/错误都显示在批注面板内。
  const [zoteroNotice, setZoteroNotice] = useState<string | null>(null);
  const [annotationPurgeNotice, setAnnotationPurgeNotice] = useState('');
  const [zoteroError, setZoteroError] = useState<string | null>(null);
  const importZoteroAnnotations = useMutation({
    mutationFn: async () => {
      const preview = await api.previewZoteroAnnotations(document.id);
      // 预览报告 message 说明将导入的批注/笔记数量；这里再把"已存在/跳过"与警告补进确认框。
      const details: string[] = [preview.message];
      const already = preview.skippedExisting + preview.notesSkippedExisting;
      if (already) details.push(`已存在 ${already} 条，不会重复导入。`);
      const skipped =
        preview.skippedType +
        preview.skippedPage +
        preview.skippedEmpty +
        preview.notesSkippedEmpty;
      if (skipped) {
        details.push(`另有 ${skipped} 条无法导入（类型不支持 / 缺少位置 / 内容为空），会跳过。`);
      }
      for (const warning of preview.warnings.slice(0, 2)) details.push(`提示：${warning}`);
      if (!appDialogs.confirm(`${details.join('\n')}\n\n确认导入？`)) return null;
      return api.importZoteroAnnotations(document.id);
    },
    onSuccess: (report) => {
      // 用户在确认框里取消：保持面板现有内容不变。
      if (!report) return;
      void queryClient.invalidateQueries({ queryKey: ['annotations', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['notes', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      setZoteroError(null);
      setZoteroNotice(
        `${report.message}${report.warnings.length ? `；${report.warnings[0]}` : ''}`
      );
    },
    onError: (error: Error) => {
      setZoteroNotice(null);
      setZoteroError(`从 Zotero 导入批注与笔记失败：${error.message}`);
    }
  });
  const zoteroAvailable =
    document.fileState.storageKind === 'zotero' ||
    document.fileState.storageKind === 'zotero_cache';

  const pageTextQuery = useQuery({
    queryKey: ['page-text', document.id, page],
    queryFn: () => api.getPageText(document.id, page)
  });
  const savePageText = useMutation({
    mutationFn: (text: string) => api.savePageText(document.id, page, text),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['page-text'] });
    }
  });
  // 本页原文校对：OCR 结果（含整本 OCR）允许直接改，保存后问答/检索用修改后的文字。
  const [pageTextEditorOpen, setPageTextEditorOpen] = useState(false);
  const [pageTextDraft, setPageTextDraft] = useState('');
  const [pageTextEditorNotice, setPageTextEditorNotice] = useState('');
  useEffect(() => {
    // 换页时关闭编辑器，避免把上一页的草稿存到新页。
    setPageTextEditorOpen(false);
  }, [page]);
  const openPageTextEditor = (): void => {
    setPageTextDraft(pageTextQuery.data?.text ?? '');
    setPageTextEditorNotice('');
    setPageTextEditorOpen(true);
    // 整本 OCR 可能刚处理过这一页：打开时再拉一次，避免拿旧缓存校对。
    void pageTextQuery.refetch().then((result) => {
      if (result.data) setPageTextDraft(result.data.text ?? '');
    });
  };
  const submitPageTextDraft = (): void => {
    const text = pageTextDraft.trim();
    if (!text) {
      setPageTextEditorNotice('原文不能为空。');
      return;
    }
    savePageText.mutate(text, {
      onSuccess: () => {
        setPageTextEditorNotice('已保存；阅读伙伴与检索会使用修改后的原文。');
        setPageTextEditorOpen(false);
      },
      onError: (error: Error) => setPageTextEditorNotice(`保存失败：${error.message}`)
    });
  };

  /**
   * 导出下载：优先交给壳的"保存到用户选择位置"（桌面弹保存框），
   * 宿主未实现 saveBlob 时退回浏览器下载，保证 DSH/Web 宿主也能用。
   */
  const downloadBlob = async (blob: Blob, filename: string): Promise<void> => {
    if (adapter.saveBlob) {
      const result = await adapter.saveBlob(new Uint8Array(await blob.arrayBuffer()), filename);
      if (result.ok) return;
    }
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const exportMutation = useMutation({
    mutationFn: () => api.exportDocument(document.id),
    onSuccess: (html) => {
      const blob = new Blob([html], {
        type: 'text/html;charset=utf-8'
      });
      void downloadBlob(blob, `${document.name.replace(/\.pdf$/i, '')}-批注.html`);
    }
  });

  const exportAnnotatedPdf = useMutation({
    mutationFn: () => api.exportAnnotatedPdf(document.id),
    onSuccess: ({ bytes }) => {
      const blob = new Blob([bytes], { type: 'application/pdf' });
      void downloadBlob(blob, `${document.name.replace(/\.pdf$/i, '')}-批注.pdf`);
    }
  });

  const buildNavigation = useMutation({
    mutationFn: (options?: { tocPages?: number[] }) =>
      api.buildNavigation(document.id, options),
    onSuccess: () => {
      // 生成的是本地目录：切到本地来源，让用户马上看到结果。
      setOutlineSource('local');
      void queryClient.invalidateQueries({ queryKey: ['navigation', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-preview', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-status', document.id] });
    },
    onError: () => {
      // 失败（含"0 条目录"这种明确错误）要刷新状态，面板才能显示 failed 与原因，
      // 而不是停在旧的"已就绪"上让用户以为没反应。
      void queryClient.invalidateQueries({ queryKey: ['navigation-status', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-preview', document.id] });
    }
  });

  // 「按目录页生成目录」：先预览识别结果（条目 + 页码偏移），确认后再生成。
  const previewTocNavigation = useMutation({
    mutationFn: (tocPages: number[]) => api.previewTocNavigation(document.id, tocPages)
  });

  // 勾选启用、但当前只有 PDF 内置目录（或本地目录已过期）时：先把内置目录保存成本地副本。
  const materializeOutline = useMutation({
    mutationFn: (nodes: Array<{ page: number; label: string }>) =>
      api.saveNavigation(document.id, nodes, { materialize: true }),
    onSuccess: () => {
      setOutlineSource('local');
      void queryClient.invalidateQueries({ queryKey: ['navigation', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-preview', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-status', document.id] });
    }
  });

  const setNavigationEnabled = useMutation({
    mutationFn: (enabled: boolean) => api.setNavigationEnabled(document.id, enabled),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['navigation-status', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-preview', document.id] });
    }
  });

  const addMask = useMutation({
    mutationFn: (input: {
      page: number;
      scope?: 'page' | 'all' | 'odd' | 'even' | 'range' | 'exclude';
      rangeStart?: number;
      rangeEnd?: number;
      excludePages?: number[];
      x0: number;
      y0: number;
      x1: number;
      y1: number;
    }) => api.addPageMask(document.id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['masks', document.id] });
      // 忽略区变了，识别出的噪声/脚注框也会变：选区过滤依据必须一起刷新。
      void queryClient.invalidateQueries({ queryKey: ['exclusion-zones', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['page-data', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-status', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['mask-status', document.id] });
      refreshMaskStatusSoon();
    }
  });

  const deleteMask = useMutation({
    mutationFn: (maskId: string) => api.deletePageMask(document.id, maskId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['masks', document.id] });
      // 忽略区变了，识别出的噪声/脚注框也会变：选区过滤依据必须一起刷新。
      void queryClient.invalidateQueries({ queryKey: ['exclusion-zones', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['page-data', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-status', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['mask-status', document.id] });
      refreshMaskStatusSoon();
    }
  });

  const updateMask = useMutation({
    mutationFn: (input: {
      maskId: string;
      scope?: 'page' | 'all' | 'odd' | 'even' | 'range' | 'exclude';
      page?: number;
      rangeStart?: number;
      rangeEnd?: number;
      excludePages?: number[];
      x0?: number;
      y0?: number;
      x1?: number;
      y1?: number;
    }) => api.updatePageMask(document.id, input.maskId, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['masks', document.id] });
      // 忽略区变了，识别出的噪声/脚注框也会变：选区过滤依据必须一起刷新。
      void queryClient.invalidateQueries({ queryKey: ['exclusion-zones', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['page-data', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-status', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['mask-status', document.id] });
      refreshMaskStatusSoon();
    }
  });

  useEffect(() => {
    if (navigationStatusQuery.data?.state === 'ready') {
      void queryClient.invalidateQueries({ queryKey: ['navigation', document.id] });
      void queryClient.invalidateQueries({ queryKey: ['navigation-preview', document.id] });
    }
  }, [navigationStatusQuery.data?.state, document.id, queryClient]);

  useLayoutEffect(() => {
    const alignToPage = (targetPage: number): void => {
      const container = scrollRef.current;
      if (!container) return;
      const target = Math.max(1, targetPage);
      const element = container.querySelector<HTMLElement>(`[data-page="${target}"]`);
      if (!element) return;
      // 宽度变化是按比例改页高：对齐到「当前页 + 页内偏移」，不能回到页顶，
      // 否则切页签/侧栏开合后页内滚动位置会丢。
      const position = positionRef.current;
      if (position && position.page === target) {
        alignReaderPosition(position, container);
        return;
      }
      container.scrollTop +=
        element.getBoundingClientRect().top - container.getBoundingClientRect().top - 8;
    };
    const updateWidth = (): void => {
      if (sideDraggingRef.current) return;
      const available = scrollRef.current?.clientWidth ?? 0;
      // 后台页签 display:none 时容器宽度为 0：不能据此把页宽算成 360，
      // 否则切回来会整本重排、把阅读位置顶到页首。
      if (available <= 0) return;
      const next = Math.min(920, Math.max(360, available - 56));
      if (Math.abs(baseWidthRef.current - next) < 1) return;
      // 宽度变化会按比例改变所有页高。先锁定「当前页」，暂停滚动测页，
      // 再在布局稳定后多次对齐，避免侧栏展开/收起时被误判成相邻页。
      const target = Math.max(1, pageRef.current);
      resizingRef.current = true;
      if (resizeSettleTimerRef.current) window.clearTimeout(resizeSettleTimerRef.current);
      resizeSettleTimerRef.current = window.setTimeout(() => {
        resizingRef.current = false;
      }, 380);
      setBaseWidth(next);
      window.requestAnimationFrame(() => alignToPage(target));
      window.setTimeout(() => alignToPage(target), 80);
      window.setTimeout(() => alignToPage(target), 240);
    };
    updateWidthRef.current = updateWidth;
    updateWidth();
    window.addEventListener('resize', updateWidth);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && scrollRef.current) {
      observer = new ResizeObserver(updateWidth);
      observer.observe(scrollRef.current);
    }
    return () => {
      window.removeEventListener('resize', updateWidth);
      observer?.disconnect();
      if (resizeSettleTimerRef.current) window.clearTimeout(resizeSettleTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPdf(null);
    setPdfError(null);
    const baseUrl =
      window.location.protocol === 'file:'
        ? // 打包后渲染页从 file:// 加载，pdf.js 的 cmaps/wasm/standard_fonts/iccs 走
          // studianda-asset 自定义协议；固定用 `app` 主机名，主进程会把 `app/`
          // 前缀剥掉再映射到 out/renderer/（空主机名写法在 Electron 里可能被当成
          // 非法 base URL）。
          'studianda-asset://app/'
        : new URL('.', window.location.href).href;
    const source = api.getDocumentFileSource(document.id);
    const task = getDocument({
      // 通过本地 HTTP Range 按需读取，不把整本 PDF 复制进渲染进程。
      url: source.url,
      httpHeaders: source.httpHeaders,
      rangeChunkSize: 256 * 1024,
      // 页面在 Chromium 中绘制：嵌入字体走字形路径，缺字体交给系统回退。
      disableAutoFetch: true,
      disableStream: false,
      disableFontFace: true,
      useSystemFonts: true,
      cMapUrl: new URL('cmaps/', baseUrl).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('standard_fonts/', baseUrl).href,
      iccUrl: new URL('iccs/', baseUrl).href,
      wasmUrl: new URL('wasm/', baseUrl).href
    });
    task.promise
      .then(async (loaded) => {
        if (cancelled) return;
        // 打开时一次算准每一页的真实宽高比：页面框从第一帧就是最终高度，
        // 前面页面的宽高比变化不会再把当前页位置顶来顶去（长文献打开时不再错位闪现）。
        let ratio = 1.414;
        const ratios: number[] = new Array(loaded.numPages).fill(ratio);
        try {
          const first = await loaded.getPage(1);
          const viewport = first.getViewport({ scale: 1 });
          if (viewport.width > 0) ratio = viewport.height / viewport.width;
          ratios.fill(ratio);
          let nextPage = 2;
          const worker = async (): Promise<void> => {
            for (;;) {
              const pageNumber = nextPage;
              nextPage += 1;
              if (pageNumber > loaded.numPages) return;
              try {
                const page = await loaded.getPage(pageNumber);
                const pageViewport = page.getViewport({ scale: 1 });
                if (pageViewport.width > 0) {
                  ratios[pageNumber - 1] = pageViewport.height / pageViewport.width;
                }
              } catch {
                // 单页读不到时保留首页比例，不影响其它页。
              }
            }
          };
          const concurrency = Math.min(12, Math.max(1, loaded.numPages - 1));
          await Promise.all(Array.from({ length: concurrency }, () => worker()));
        } catch {
          // 拿不到页面尺寸时退回统一比例。
        }
        if (cancelled) return;
        setDefaultPageRatio(ratio);
        setPageRatios(ratios);
        setPdf(loaded);
      })
      .catch((error: unknown) => {
        if (!cancelled) setPdfError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [api, document.id]);

  useLayoutEffect(() => {
    if (!pdf || restoredPageRef.current) return;
    restoredPageRef.current = true;
    // 页签再打开/冻结后重挂载时，按上次记录的「页 + 页内偏移 + 缩放」精确恢复；
    // 没有记录（首次打开）才落到页顶 -8px。
    const saved = initialPositionRef.current;
    const target = clampReaderPage(
      saved?.page ?? initialPage ?? document.currentPage,
      pdf.numPages
    );
    setPage(target);
    // 只恢复一次；不能因为阅读过程中 currentPage 更新而反复把用户拉回页首。
    const container = scrollRef.current;
    if (!container) return;
    // 先恢复缩放，再按同一页内位置对齐（缩放只改视觉尺寸，不改页高布局）。
    const savedZoom = clampReaderZoom(saved?.zoom ?? READER_DEFAULT_ZOOM);
    if (savedZoom !== zoomRef.current) applyZoomValue(savedZoom);
    const restoreOffset = saved?.offset ?? READER_PAGE_TOP_OFFSET;
    initialTargetPageRef.current = target;
    setTargetPagePainted(false);
    let stopped = false;
    const align = (): void => {
      if (stopped) return;
      const element = container.querySelector<HTMLElement>(`[data-page="${target}"]`);
      if (!element) return;
      const delta =
        element.getBoundingClientRect().top - container.getBoundingClientRect().top - restoreOffset;
      if (Math.abs(delta) > 2) container.scrollTop += delta;
      // 记录对齐后的位置：页签再切走/回主页时继续用同一精确位置。
      rememberReaderPosition(target, element);
      // 滚动位置先对齐；真正显示还要等目标页画好（见下面的 targetPagePainted）。
      setInitialPageAligned(true);
    };
    // 首屏页面图、页高比、字体/宽度都可能在恢复后 1–2 秒才稳定；期间持续对齐，
    // 用户一旦自己滚动/按键就立即停手，不再把位置拉回去。
    const stop = (): void => {
      stopped = true;
      observer?.disconnect();
      for (const event of userEvents) container.removeEventListener(event, stop);
    };
    const userEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    for (const event of userEvents) container.addEventListener(event, stop, { passive: true });
    let observer: ResizeObserver | undefined;
    const pages = container.querySelector('.kr-pages');
    if (typeof ResizeObserver !== 'undefined' && pages) {
      observer = new ResizeObserver(align);
      observer.observe(pages);
    }
    const frame = window.requestAnimationFrame(align);
    const timers = [120, 300, 600, 1000, 1600].map((delay) =>
      window.setTimeout(align, delay)
    );
    const stopTimer = window.setTimeout(stop, 2200);
    return () => {
      window.cancelAnimationFrame(frame);
      for (const timer of timers) window.clearTimeout(timer);
      window.clearTimeout(stopTimer);
      stop();
    };
  }, [pdf]);

  // 后台页签切回来：display:none 期间滚动位置可能被浏览器重置，按记录精确恢复。
  const wasActiveRef = useRef(active);
  useLayoutEffect(() => {
    const becameActive = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (!becameActive || !pdf || !restoredPageRef.current) return;
    restoreReaderPosition(positionRef.current);
  }, [active, pdf]);

  // 兜底：目标页因缺页/超时一直没画好时，最多等 2 秒也把页面显示出来。
  useEffect(() => {
    if (!pdf || (initialPageAligned && targetPagePainted)) return undefined;
    const timer = window.setTimeout(() => {
      setInitialPageAligned(true);
      setTargetPagePainted(true);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [pdf, initialPageAligned, targetPagePainted]);

  /**
   * 把当前页同步进文献库列表缓存：从阅读页返回文献库后再次打开，
   * `document.currentPage` 必须是最新页，否则会跳回上次刷新列表时的旧页。
   */
  const syncLibraryCurrentPage = (nextPage: number): void => {
    queryClient.setQueriesData<DocumentSummary[]>({ queryKey: ['documents'] }, (list) =>
      Array.isArray(list)
        ? list.map((item) =>
            item.id === document.id ? { ...item, currentPage: nextPage } : item
          )
        : list
    );
  };

  // 翻页后 400ms 落库（避免快速滚动刷一屏请求），同时更新列表缓存。
  useEffect(() => {
    if (!pdf || !restoredPageRef.current) return;
    const next = page;
    const timer = window.setTimeout(() => {
      void api
        .updateDocument(document.id, { currentPage: next })
        .then(() => syncLibraryCurrentPage(next))
        .catch(() => {
          // 页码保存失败不影响阅读；离开阅读页时还会再补一次。
        });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [api, document.id, page, pdf]);

  // 离开阅读页（返回文献库/切换文献）时补一次：debounce 可能还没触发，避免"读到的页没记住"。
  useEffect(() => {
    return () => {
      if (!restoredPageRef.current) return;
      const last = pageRef.current;
      void api
        .updateDocument(document.id, { currentPage: last })
        .then(() => syncLibraryCurrentPage(last))
        .catch(() => undefined);
    };
  }, [api, document.id]);

  useEffect(() => {
    return () => {
      // 页面在渲染进程绘制，离开阅读页时无需清理服务端页面缓存。
    };
  }, []);

  useEffect(() => {
    setPageInput(String(page));
  }, [page]);

  useEffect(() => {
    if (!active) return;
    onPageChangeRef.current?.(page);
  }, [active, page]);

  useEffect(() => {
    if (!pdf) {
      setOutline([]);
      return;
    }
    let cancelled = false;
    const pageForDestination = async (destination: unknown): Promise<number | null> => {
      try {
        const resolved =
          typeof destination === 'string'
            ? await pdf.getDestination(destination)
            : destination;
        if (!Array.isArray(resolved) || resolved.length === 0) return null;
        const index = await pdf.getPageIndex(resolved[0] as Parameters<typeof pdf.getPageIndex>[0]);
        return index + 1;
      } catch {
        return null;
      }
    };
    const build = async (nodes: unknown[]): Promise<OutlineEntry[]> => {
      const entries: OutlineEntry[] = [];
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const item = node as {
          title?: unknown;
          dest?: unknown;
          items?: unknown[];
        };
        entries.push({
          title: typeof item.title === 'string' ? item.title : '',
          page: item.dest != null ? await pageForDestination(item.dest) : null,
          items: Array.isArray(item.items) ? await build(item.items) : []
        });
      }
      return entries;
    };
    void pdf.getOutline().then(async (nodes) => {
      if (cancelled) return;
      setOutline(await build((nodes ?? []) as unknown[]));
    });
    return () => {
      cancelled = true;
    };
  }, [pdf]);

  const annotations = (annotationsQuery.data ?? []).filter((annotation: AnnotationRecord) =>
    annotationTouchesPage(annotation, page)
  );

  const commitZoomInput = (): void => {
    const raw = zoomInputRef.current?.value ?? '100%';
    const next = Number(raw.replace('%', '').trim());
    if (!Number.isFinite(next)) {
      syncZoomInput(zoomRef.current);
      return;
    }
    const percent = Math.min(240, Math.max(60, Math.round(next)));
    setZoomAnchored(percent / 100);
  };

  const fitWidth = (): void => {
    const targetPage = page;
    suppressScrollRef.current = true;
    setZoomAnchored(1);
    setPage(targetPage);
    window.requestAnimationFrame(() => {
      const container = scrollRef.current;
      if (container) container.scrollLeft = 0;
      const target = container?.querySelector<HTMLElement>(`[data-page="${targetPage}"]`);
      if (container && target) {
        container.scrollTop +=
          target.getBoundingClientRect().top - container.getBoundingClientRect().top - 8;
      }
      rememberReaderPosition(targetPage, target);
      window.setTimeout(() => {
        suppressScrollRef.current = false;
      }, 420);
    });
  };

  const scrollToPage = (next: number): void => {
    const total = pdf?.numPages ?? document.pages;
    const target = Math.min(Math.max(1, next), total);
    suppressScrollRef.current = true;
    setPage(target);
    const container = scrollRef.current;
    const element = container?.querySelector<HTMLElement>(`[data-page="${target}"]`);
    if (container && element) {
      container.scrollTop +=
        element.getBoundingClientRect().top - container.getBoundingClientRect().top - 8;
    }
    rememberReaderPosition(target, element);
    window.setTimeout(() => {
      suppressScrollRef.current = false;
    }, 420);
  };

  /** 把某一页的目标区域滚到阅读区里；只在目标不在视口舒适区时才滚。 */
  const scrollPdfToBox = (targetPage: number, box: number[]): void => {
    const container = scrollRef.current;
    if (!container) return;
    const pageElement = container.querySelector<HTMLElement>(`[data-page="${targetPage}"]`);
    if (!pageElement) return;
    const containerRect = container.getBoundingClientRect();
    const pageRect = pageElement.getBoundingClientRect();
    const top = pageRect.top - containerRect.top + box[1]! * pageRect.height;
    const bottom = pageRect.top - containerRect.top + box[3]! * pageRect.height;
    const comfort = container.clientHeight * 0.32;
    if (top >= comfort && bottom <= container.clientHeight - comfort) return;
    // 跳转定位期间不更新当前页，避免页码被滚动同步改掉。
    suppressScrollRef.current = true;
    // 目标行靠近页首时，固定居中会把滚动位置推到上一页；限制在本页范围内。
    const pageTop = pageRect.top - containerRect.top;
    const minScroll = container.scrollTop + pageTop;
    const maxScroll = Math.max(
      minScroll,
      minScroll + pageRect.height - container.clientHeight
    );
    const desired = container.scrollTop + top - container.clientHeight * 0.32;
    container.scrollTop = Math.min(maxScroll, Math.max(minScroll, desired));
    rememberReaderPosition(targetPage, pageElement);
    window.setTimeout(() => {
      suppressScrollRef.current = false;
    }, 600);
  };

  // 翻译窗口悬停/点击译文段 → 阅读窗口高亮/滚动到原文块。
  // 中继消息只带页码与归一化 bbox；这里不解析译文内容，也不改任何数据。
  useEffect(() => {
    const unsubscribe = adapter.onTranslationReveal?.((payload) => {
      if (!payload || payload.documentId !== document.id) return;
      if (!Array.isArray(payload.bbox) || payload.bbox.length !== 4) return;
      setLocated({ page: payload.page, boxes: [payload.bbox as number[]] });
      if (payload.mode === 'click') scrollToPage(payload.page);
      window.requestAnimationFrame(() => scrollPdfToBox(payload.page, payload.bbox as number[]));
      window.setTimeout(() => setLocated(null), 3600);
    });
    return () => unsubscribe?.();
  }, [adapter, document.id]);

  // 独立译文窗口跟随阅读页翻页；译文栏由 page prop 直接同步，不依赖 IPC。
  useEffect(() => {
    adapter.sendTranslationPage?.(document.id, page);
  }, [adapter, document.id, page]);

  // 独立译文窗口原生拖回原阅读窗口：主进程确认后通知这里展开译文栏。
  useEffect(() => {
    const off = adapter.onTranslationMerge?.((documentId, state) => {
      if (documentId !== document.id) return;
      if (state) {
        setTranslationPanelInherit({
          view: state.view === 'layout' ? 'layout' : 'paragraph',
          targetLanguage: state.targetLanguage ?? ''
        });
        if (state.side) setTranslationSide(state.side);
      }
      setTranslationMergePreview(null);
      setTranslationPanelOpen(true);
    });
    return () => off?.();
  }, [adapter, document.id]);

  // 上报阅读窗口顶部左/右合并区；独立译文窗口拖近时主进程据此显示预览。
  useEffect(() => {
    const report = (): void => {
      const element = window.document.querySelector<HTMLElement>('.kr-reader__scroll');
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const width = Math.max(90, Math.min(260, rect.width * 0.26));
      const height = Math.max(100, Math.min(180, rect.height * 0.32));
      const zones = {
        left: { x: rect.left, y: rect.top, width, height },
        right: { x: rect.right - width, y: rect.top, width, height }
      };
      setTranslationMergeZones(zones);
      adapter.reportTranslationMergeZones?.(zones);
    };
    report();
    const element = window.document.querySelector<HTMLElement>('.kr-reader__scroll');
    const observer = element ? new ResizeObserver(report) : null;
    if (element && observer) observer.observe(element);
    window.addEventListener('resize', report);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', report);
      setTranslationMergeZones(null);
      adapter.reportTranslationMergeZones?.(null);
    };
  }, [adapter, translationPanelOpen, panelOpen, translationSide]);

  useEffect(() => {
    const off = adapter.onTranslationMergePreview?.((side) => {
      setTranslationMergePreview(side);
    });
    return () => off?.();
  }, [adapter]);

  // 译文栏/独立译文窗口拖到本阅读窗口：只有同一篇文献才接受，避免 A 的译文并进 B。
  useEffect(() => {
    const onDragOver = (event: DragEvent): void => {
      if (!event.dataTransfer) return;
      if (Array.from(event.dataTransfer.types).includes(TRANSLATION_DRAG_MIME)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }
    };
    const onDrop = (event: DragEvent): void => {
      const rawPayload = event.dataTransfer?.getData(TRANSLATION_DRAG_MIME);
      if (!rawPayload) return;
      let draggedDocumentId = rawPayload;
      let inherited: { view: 'paragraph' | 'layout'; targetLanguage: string } | null = null;
      try {
        const parsed = JSON.parse(rawPayload) as {
          documentId?: unknown;
          view?: unknown;
          targetLanguage?: unknown;
        };
        if (typeof parsed.documentId === 'string') {
          draggedDocumentId = parsed.documentId;
          inherited = {
            view: parsed.view === 'layout' ? 'layout' : 'paragraph',
            targetLanguage: typeof parsed.targetLanguage === 'string' ? parsed.targetLanguage : ''
          };
        }
      } catch {
        // 兼容只写文献 id 的旧拖动数据。
      }
      if (draggedDocumentId !== document.id) return;
      event.preventDefault();
      const pending = adapter.acceptTranslationDrop?.(document.id);
      if (pending) {
        void pending.then((accepted) => {
          if (!accepted) return;
          if (inherited) setTranslationPanelInherit(inherited);
          setTranslationPanelOpen(true);
        });
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [adapter, document.id]);

  const openOutlineEntry = (entry: OutlineEntry): void => {
    if (entry.page == null) return;
    const targetPage = entry.page;
    scrollToPage(targetPage);
    setLocated(null);
    void (async () => {
      try {
        const location = await api.locateQuote(document.id, targetPage, entry.title);
        const boxes = location.boxes;
        if (location.corrected) {
          scrollToPage(location.page);
          appDialogs.alert(location.message);
        }
        const first = boxes[0];
        const container = scrollRef.current;
        const element = container?.querySelector<HTMLElement>(`[data-page="${location.page}"]`);
        if (!first || !container || !element) return;
        const containerRect = container.getBoundingClientRect();
        const pageRect = element.getBoundingClientRect();
        const y = first.bbox[1];
        container.scrollTop += pageRect.top - containerRect.top + y * pageRect.height - 48;
        setLocated({ page: location.page, boxes: boxes.map((box) => box.bbox) });
        window.setTimeout(() => setLocated(null), 3500);
      } catch {
        // 找不到标题位置时保留滚到页首的降级行为。
      }
    })();
  };

  // 用 IntersectionObserver 维护「当前可见页」，滚动时只测量可见的 1-3 页。
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !pdf) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const element = entry.target as HTMLElement;
          const page = Number(element.dataset.page ?? '0');
          if (!page) continue;
          if (entry.isIntersecting) {
            if (!visiblePagesRef.current.has(page)) {
              visiblePagesRef.current.set(page, element);
              changed = true;
            }
          } else if (visiblePagesRef.current.delete(page)) {
            changed = true;
          }
        }
        if (changed) handleScrollRef.current();
      },
      { root: container, rootMargin: '0px' }
    );
    for (const element of container.querySelectorAll<HTMLElement>('[data-page]')) {
      observer.observe(element);
    }
    return () => {
      observer.disconnect();
      visiblePagesRef.current.clear();
    };
  }, [pdf]);

  const handleScroll = (): void => {
    // 后台页签 display:none 时尺寸为 0：不测页也不记位置，否则页码会被误判成第 1 页。
    if (!activeRef.current) return;
    // 跳页/缩放/侧栏宽度变化期间锁住页码。
    if (suppressScrollRef.current || zoomingRef.current || resizingRef.current) return;
    const container = scrollRef.current;
    if (!container || container.clientWidth === 0 || container.clientHeight === 0) return;
    if (scrollFrameRef.current) return;
    // 滚动事件很密集：每帧最多检测一次，避免每个事件都遍历 266 个页面读布局。
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = 0;
      const container = scrollRef.current;
      if (
        !container ||
        !activeRef.current ||
        container.clientWidth === 0 ||
        container.clientHeight === 0 ||
        suppressScrollRef.current ||
        zoomingRef.current ||
        resizingRef.current
      ) {
        return;
      }
      const containerRect = container.getBoundingClientRect();
      const anchor = containerRect.top + containerRect.height * 0.28;
      let bestPage = pageRef.current;
      let bestDistance = Number.POSITIVE_INFINITY;
      let bestElement: HTMLElement | null = null;
      const candidates =
        visiblePagesRef.current.size > 0
          ? [...visiblePagesRef.current.entries()]
          : [...container.querySelectorAll<HTMLElement>('[data-page]')].map(
              (element) => [Number(element.dataset.page ?? '1'), element] as const
            );
      for (const [candidatePage, element] of candidates) {
        const rect = element.getBoundingClientRect();
        if (rect.bottom < containerRect.top || rect.top > containerRect.bottom) continue;
        const distance = Math.abs(rect.top - anchor);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestPage = candidatePage;
          bestElement = element;
        }
      }
      if (bestPage !== pageRef.current) setPage(bestPage);
      // 同一帧顺手记录精确位置（页内偏移）：切页签/回主页/冻结后按它恢复。
      rememberReaderPosition(bestPage, bestElement);
    });
  };
  handleScrollRef.current = handleScroll;

  // 预算确认的响应没有回答内容：沿用上一条助手回答，避免把已有依据/审计面板清空。
  const generatedOutline: OutlineEntry[] = (
    navigationPreviewQuery.data?.nodes ??
    navigationQuery.data ??
    []
  )
    .filter((node) => isMeaningfulNavigationLabel(node.label))
    .map((node) => ({
      title: node.label,
      page: node.page,
      items: []
    }));
  const navigationBuilding = navigationStatusQuery.data?.state === 'building';
  // 目录启用门禁的如实说明：未生成/过期/失败时不能假装已启用。
  const navigationGateReason = (() => {
    const status = navigationStatusQuery.data;
    if (!status) return '';
    if (status.state === 'missing') {
      return status.enabled
        ? '目录已启用，但还没有生成：请先生成目录'
        : '目录未生成（默认关闭，需要手动生成并启用）';
    }
    if (status.state === 'stale') {
      return status.stale_reason
        ? `目录已过期（${status.stale_reason}）：请重新生成`
        : '目录已过期（文献文件已变化/无关区域规则已变化/索引已过期）：请重新生成';
    }
    if (status.state === 'failed') return `目录生成失败：${status.error || '未知原因'}`;
    if (status.state === 'building') {
      return `目录正在生成中：${status.done ?? 0}/${status.total ?? document.pages} 页`;
    }
    if (status.state === 'ready') {
      return status.enabled
        ? '目录已启用：参与章节选择与阅读范围建议（不进入回答与证据）'
        : '目录已生成，但未启用（启用后参与章节选择与阅读范围建议，不进入回答与证据）';
    }
    return '';
  })();
  const navigationGateDisabled =
    setNavigationEnabled.isPending ||
    materializeOutline.isPending ||
    saveOutline.isPending ||
    navigationStatusQuery.data?.state === 'building' ||
    (navigationStatusQuery.data?.state !== 'ready' && outline.length === 0);
  /**
   * 启用目录参与阅读规划。
   *
   * 阅读规划只读本地目录（`doc_navigation`）；如果当前只有 PDF 内置目录（或本地目录已过期），
   * 勾选时先把内置目录落成本地目录（标记为 materialized）再启用，避免"有内置目录却无法勾选"。
   */
  const toggleNavigationEnabled = async (enabled: boolean): Promise<void> => {
    const state = navigationStatusQuery.data?.state;
    if (enabled && state !== 'ready' && outline.length > 0) {
      try {
        await materializeOutline.mutateAsync(
          outline
            .filter((entry) => entry.page != null)
            .map((entry) => ({ page: entry.page as number, label: entry.title }))
        );
        setNavigationEnabled.mutate(true);
      } catch {
        // 错误由 enableError 文案展示，这里不再覆盖。
      }
      return;
    }
    setNavigationEnabled.mutate(enabled);
  };
  useEffect(() => {
    if (!pdf || !initialQuote) return;
    let cancelled = false;
    const targetPage = Math.min(Math.max(1, initialPage ?? 1), pdf.numPages);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const location = await api.locateQuote(document.id, targetPage, initialQuote);
          if (cancelled) return;
          if (location.corrected) scrollToPage(location.page);
          if (location.boxes.length === 0) {
            // 全文都找不到时如实说明，不静默停在目标页装作已定位。
            return;
          }
          setLocated({
            page: location.page,
            boxes: location.boxes.map((box) => box.bbox)
          });
          if (location.corrected) appDialogs.alert(location.message);
          window.setTimeout(() => {
            if (!cancelled) setLocated(null);
          }, 6000);
        } catch {
          // 跨文献引用定位失败时仍停留在目标页
        }
      })();
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, document.id, initialPage, initialQuote, pdf]);
  const locateReference = (target: { page: number; bbox: [number, number, number, number] }): void => {
    scrollToPage(target.page);
    // 不只停在页首：等目标页渲染后把视口滚到条目所在行，再高亮该块。
    window.requestAnimationFrame(() => {
      scrollPdfToBox(target.page, target.bbox);
    });
    setLocated({ page: target.page, boxes: [target.bbox] });
    window.setTimeout(() => setLocated(null), 4000);
  };


  // [[内部引用]] 跳转：document 直接打开；annotation/note 先查列表拿页码再打开并跳页。
  // 同一文献内跳页直接 scrollToPage（不重建阅读视图，保留页内位置/面板/缩放）；跨文献走 onOpenDocument。
  const loadAnnotationsForReference = (
    documentId: string,
    trash = false
  ): Promise<AnnotationRecord[]> => api.listAnnotations(documentId, trash);
  const loadNotesForReference = (documentId: string): Promise<NoteRecord[]> =>
    api.listNotes(documentId);
  const openMarkdownInternal = async (target: MarkdownInternalTarget): Promise<void> => {
    // 独立笔记（没有 documentId）：切到独立笔记工作区并选中该笔记。
    if (target.kind === 'note' && !target.documentId) {
      onOpenStandaloneNote?.(target.noteId);
      return;
    }
    const targetDocument = (documents ?? []).find((item) => item.id === target.documentId);
    if (!targetDocument) {
      appDialogs.alert('引用的文献不存在或已从文献库删除。');
      return;
    }
    const fallbackPage = Math.max(1, targetDocument.currentPage || 1);
    if (target.kind === 'document') {
      // 同一文献内不重建阅读视图（保留当前面板与缩放），只滚动到当前阅读页。
      if (targetDocument.id === document.id) {
        scrollToPage(Math.max(1, page));
        return;
      }
      onOpenDocument?.(targetDocument.id, fallbackPage);
      return;
    }
    try {
      const itemId = target.kind === 'annotation' ? target.annotationId : target.noteId;
      const entries = (await (target.kind === 'annotation'
        ? loadAnnotationsForReference(target.documentId)
        : loadNotesForReference(target.documentId))) as Array<{ id: string; page: number }>;
      let entry = entries.find((item) => item.id === itemId);
      if (!entry && target.kind === 'annotation') {
        // 被并入其他批注的源批注软删除在回收站里，mergedInto 指向合并后的目标：
        // 内部引用跳到目标批注，而不是把「已删除」报给用户。
        const trashed = (await loadAnnotationsForReference(target.documentId, true)) as Array<{
          id: string;
          mergedInto?: string;
        }>;
        const merged = trashed.find((item) => item.id === itemId);
        if (merged?.mergedInto) {
          const active = (await loadAnnotationsForReference(target.documentId)) as Array<{
            id: string;
            page: number;
          }>;
          entry = active.find((item) => item.id === merged.mergedInto);
        }
      }
      if (!entry) {
        appDialogs.alert(`引用的${target.kind === 'annotation' ? '批注' : '笔记'}不存在或已删除。`);
        return;
      }
      // 页码 0 表示整篇笔记/无页码：退回到文献当前阅读页，而不是报"找不到"。
      const targetPageNumber = entry.page > 0 ? entry.page : fallbackPage;
      if (targetDocument.id === document.id) {
        // 同一文献内跳页：直接滚动并更新当前页，避免重建阅读视图把侧栏面板切回对话。
        scrollToPage(entry.page > 0 ? entry.page : Math.max(1, page));
        return;
      }
      onOpenDocument?.(targetDocument.id, targetPageNumber);
    } catch (error) {
      appDialogs.alert(`打开内部引用失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // 反向链接跳转：打开来源文献并跳到来源页；同文献直接滚动，跨文献走 onOpenDocument。
  const openBacklink = (backlink: BacklinkRecord): void => {
    const targetDocument = (documents ?? []).find((item) => item.id === backlink.documentId);
    if (!targetDocument) {
      appDialogs.alert('反向链接的来源文献不存在或已从文献库删除。');
      return;
    }
    const pageNumber =
      backlink.page > 0 ? backlink.page : Math.max(1, targetDocument.currentPage || 1);
    if (targetDocument.id === document.id) {
      // 同一文献：滚动到来源页，并把侧栏切到来源类型，方便继续看上下文。
      setPanel(backlink.kind === 'note' ? 'notes' : 'annotations');
      scrollToPage(pageNumber);
      return;
    }
    onOpenDocument?.(targetDocument.id, pageNumber);
  };

  const locateAnnotation = async (annotation: AnnotationRecord): Promise<void> => {
    // 多段/跨页批注：优先跳当前阅读页上的那一段，当前页没有就跳第一段（离阅读位置最近的
    // 区间比"永远跳到第一页"更接近用户意图）。
    const segments = annotationSegmentsOf(annotation);
    const segment = segments.find((item) => item.page === page) ?? segments[0];
    // 优先用这一段自己的矩形（应用内框选、或从 Zotero 坐标换算来的高亮/下划线）：
    // 不再拿字号/空格可能不一致的文本层重新查找。
    const ownBoxes = segment?.rects ?? [];
    if (segment && ownBoxes.length > 0) {
      scrollToPage(segment.page);
      // 跳页后继续滚到批注所在位置（页首不等于批注位置，尤其是长页/双栏页）。
      const first = ownBoxes[0];
      window.requestAnimationFrame(() => {
        if (first) scrollPdfToBox(segment.page, first);
      });
      setLocated({ page: segment.page, boxes: ownBoxes });
      window.setTimeout(() => setLocated(null), 4000);
      return;
    }
    // 页级批注 / 没有可用框也没有摘引：直接滚到它记录的页，不弹"找不到原文"。
    const targetPage = segment?.page ?? annotation.page;
    if (annotation.style === 'page' || !(segment?.quote ?? annotation.quote).trim()) {
      scrollToPage(targetPage);
      setLocated(null);
      return;
    }
    try {
      const location = await api.locateQuote(
        document.id,
        targetPage,
        segment?.quote ?? annotation.quote
      );
      if (location.boxes.length === 0) {
        appDialogs.alert(location.message || '没有在这页原文中逐字找到这段摘引，未猜测位置。');
        return;
      }
      if (location.corrected) {
        scrollToPage(location.page);
        appDialogs.alert(location.message);
      } else {
        scrollToPage(targetPage);
      }
      // 同样滚到命中位置本身，而不是只停在页首。
      const firstBox = location.boxes[0]?.bbox;
      window.requestAnimationFrame(() => {
        if (firstBox) scrollPdfToBox(location.page, firstBox);
      });
      setLocated({
        page: location.page,
        boxes: location.boxes.map((box) => box.bbox)
      });
      window.setTimeout(() => setLocated(null), 4000);
    } catch (error) {
      appDialogs.alert(error instanceof Error ? error.message : '定位失败');
    }
  };

  const jumpToPageInput = (): void => {
    const next = Number(pageInput);
    if (Number.isFinite(next)) {
      scrollToPage(next);
      setPageInput(String(Math.min(Math.max(1, Math.trunc(next)), pdf?.numPages ?? document.pages)));
    } else {
      setPageInput(String(page));
    }
  };

  // 全文索引检索：直接扫描该文献全部文字块（含 OCR/校订后的原文），
  // 比内容块识别更完整；中文逐字空格在 Core 端已做去空白匹配。
  const documentTextSearchQuery = useQuery({
    queryKey: ['document-text-search', document.id, docSearchQuery, docSearchTextPage],
    queryFn: () =>
      api.searchDocumentText(document.id, docSearchQuery, 100, docSearchTextPage * 100),
    enabled: searchOpen && docSearchQuery.trim().length > 0,
    placeholderData: (previous) => previous,
    staleTime: 30_000
  });

  // 本篇文献检索：章节标题 + 内容块正文；期刊短文与长文献共用同一个入口。
  // 中文 PDF 文字层常逐字空格（`现 代 性`），匹配时忽略空白；结果再映射回原文位置。
  const compactSearchText = (text: string): string =>
    text.replace(/\s+/g, '').toLowerCase();
  const docSearchTerm = compactSearchText(docSearchQuery);
  const docSearchHits = documentTextSearchQuery.data?.hits ?? [];
  const docSearchTotal = documentTextSearchQuery.data?.total ?? 0;
  const docSearchTextPageCount = Math.max(1, Math.ceil(docSearchTotal / 100));
  const docSearchTextSafePage = Math.min(docSearchTextPage, docSearchTextPageCount - 1);
  useEffect(() => {
    if (docSearchTextPage > docSearchTextPageCount - 1) {
      setDocSearchTextPage(docSearchTextPageCount - 1);
    }
  }, [docSearchTextPage, docSearchTextPageCount]);
  const docSearchBlocks =
    docSearchTerm && blocksQuery.data
      ? blocksQuery.data.blocks.filter((block) =>
          compactSearchText(block.text).includes(docSearchTerm)
        )
      : [];
  const docSearchSections =
    docSearchTerm && blocksQuery.data
      ? blocksQuery.data.sections.filter((section) =>
          compactSearchText(section.title).includes(docSearchTerm)
        )
      : [];
  const DOC_SEARCH_PAGE_SIZE = 100;
  const docSearchPageCount = Math.max(
    1,
    Math.ceil(docSearchBlocks.length / DOC_SEARCH_PAGE_SIZE)
  );
  const docSearchSafePage = Math.min(docSearchPage, docSearchPageCount - 1);
  const docSearchPageStart = docSearchSafePage * DOC_SEARCH_PAGE_SIZE;
  const docSearchPageBlocks = docSearchBlocks.slice(
    docSearchPageStart,
    docSearchPageStart + DOC_SEARCH_PAGE_SIZE
  );
  const blockKindLabels: Record<string, string> = {
    heading: '标题',
    paragraph: '正文',
    list: '列表',
    caption: '题注',
    table: '表格',
    formula: '公式',
    footnote: '脚注',
    reference: '参考文献'
  };
  const searchSnippet = (
    text: string
  ): { before: string; match: string; after: string } => {
    if (!docSearchTerm) return { before: text.slice(0, 140), match: '', after: '' };
    // 按「去空白」后的文本找匹配，并记录每个字符回到原文的位置，
    // 这样能围绕真正命中的文字截取片段，并精确标红。
    let compact = '';
    const offsets: number[] = [];
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index]!;
      if (/\s/.test(char)) continue;
      compact += char.toLowerCase();
      offsets.push(index);
    }
    const at = compact.indexOf(docSearchTerm);
    if (at < 0) return { before: text.slice(0, 140), match: '', after: '' };
    const start = offsets[at]!;
    const end = offsets[at + docSearchTerm.length - 1]! + 1;
    // 结果行是单行截断：命中词前只留很短一段，保证红字一定落在可见范围内。
    const from = Math.max(0, start - 14);
    const to = Math.min(text.length, end + 60);
    return {
      before: `${from > 0 ? '…' : ''}${text.slice(from, start)}`,
      match: text.slice(start, end),
      after: `${text.slice(end, to)}${to < text.length ? '…' : ''}`
    };
  };
  const revealSearchBlock = (block: {
    page: number;
    bbox: [number, number, number, number];
    text: string;
  }): void => {
    scrollToPage(block.page);
    const showBoxes = (
      pageNumber: number,
      boxes: Array<[number, number, number, number]>
    ): void => {
      setLocated({ page: pageNumber, boxes });
      window.setTimeout(() => setLocated(null), 4000);
    };
    const quote = block.text.trim();
    if (!quote) {
      showBoxes(block.page, [block.bbox]);
      return;
    }
    void api
      .locateQuote(document.id, block.page, quote.slice(0, 160), block.bbox)
      .then((location) => {
        showBoxes(location.page, location.boxes.map((box) => box.bbox));
      })
      .catch(() => showBoxes(block.page, [block.bbox]));
  };

  /** 用命中词在源文本里的真实位置生成摘要，确保结果里一定看得到检索词。 */
  const renderSearchHitSnippet = (hit: SearchHit): JSX.Element => {
    const source = hit.sourceText ?? hit.snippet;
    const rawMatch = (hit.match ?? '').trim();
    let at = rawMatch ? source.toLowerCase().indexOf(rawMatch.toLowerCase()) : -1;
    let matchLength = rawMatch.length;
    if (at < 0 && rawMatch) {
      // 原文可能逐字空格：用去空白后的索引映射回原文位置。
      let compact = '';
      const offsets: number[] = [];
      for (let index = 0; index < source.length; index += 1) {
        const char = source[index]!;
        if (/\s/.test(char)) continue;
        const lowered = char.toLowerCase();
        compact += lowered;
        for (let part = 0; part < lowered.length; part += 1) offsets.push(index);
      }
      const compactMatch = rawMatch.replace(/\s+/g, '').toLowerCase();
      const compactAt = compactMatch ? compact.indexOf(compactMatch) : -1;
      if (compactAt >= 0) {
        at = offsets[compactAt]!;
        matchLength = offsets[compactAt + compactMatch.length - 1]! + 1 - at;
      }
    }
    if (at < 0) return <>{hit.snippet}</>;
    const from = Math.max(0, at - 12);
    const to = Math.min(source.length, at + matchLength + 60);
    return (
      <>
        {from > 0 ? '…' : ''}
        {source.slice(from, at)}
        <mark className="kr-reader-search__mark">{source.slice(at, at + matchLength)}</mark>
        {source.slice(at + matchLength, to)}
        {to < source.length ? '…' : ''}
      </>
    );
  };

  /** 显示命中框：8 秒后自动消失，再次定位会重置计时。 */
  const showLocatedBoxes = (pageNumber: number, boxes: number[][]): void => {
    if (boxes.length === 0) return;
    setLocated({ page: pageNumber, boxes });
    if (locateClearTimerRef.current) window.clearTimeout(locateClearTimerRef.current);
    locateClearTimerRef.current = window.setTimeout(() => {
      setLocated(null);
      locateClearTimerRef.current = null;
    }, 8000);
  };

  const clearLocateHint = (): void => {
    if (locateHintTimerRef.current) {
      window.clearTimeout(locateHintTimerRef.current);
      locateHintTimerRef.current = null;
    }
    setLocateHint('');
  };

  /** 定位提示：这页暂时没有行坐标时，如实说明原因与下一步（不是错误弹窗）。 */
  const showLocateHint = (message: string): void => {
    if (!message) return;
    setLocateHint(message);
    if (locateHintTimerRef.current) window.clearTimeout(locateHintTimerRef.current);
    locateHintTimerRef.current = window.setTimeout(() => {
      setLocateHint('');
      locateHintTimerRef.current = null;
    }, 15000);
  };

  /**
   * 数字版 PDF 的精确高亮：在页面文本层里找到命中字符，用 Range 取它们的真实矩形。
   * 同一个词一页里出现多次时，用命中上下文（结果摘要）挑最贴近的那一次。
   */
  const locateTextLayerMatch = (
    pageNumber: number,
    context: string,
    needle: string,
    contextOffset: number
  ): number[][] | null => {
    const pageElement = scrollRef.current?.querySelector<HTMLElement>(`[data-page="${pageNumber}"]`);
    const layer = pageElement?.querySelector<HTMLElement>('.kr-text-layer');
    if (!pageElement || !layer) return null;
    const pageRect = pageElement.getBoundingClientRect();
    if (pageRect.width <= 0 || pageRect.height <= 0) return null;
    const target = compactSearchText(needle);
    if (!target) return null;
    const walker = window.document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
    if (nodes.length === 0) return null;
    // 拼一份去空白的小写文本，并记下每个字符在 DOM 里的首/尾位置。
    let compact = '';
    const starts: Array<{ node: Text; offset: number }> = [];
    const ends: Array<{ node: Text; offset: number }> = [];
    for (const node of nodes) {
      const value = node.nodeValue ?? '';
      for (let index = 0; index < value.length; index += 1) {
        const char = value[index]!;
        if (/\s/.test(char)) continue;
        compact += char.toLowerCase();
        starts.push({ node, offset: index });
        ends.push({ node, offset: index + 1 });
      }
    }
    const positions: number[] = [];
    let from = 0;
    while (positions.length < 64) {
      const at = compact.indexOf(target, from);
      if (at < 0) break;
      positions.push(at);
      from = at + Math.max(1, target.length);
    }
    if (positions.length === 0) return null;
    const compactContext = compactSearchText(context);
    // 命中词在上下文里的真实位置：同一行/同一段里同词多次出现时，靠它区分是哪一次。
    let contextAt = compactSearchText(context.slice(0, Math.max(0, contextOffset))).length;
    if (compactContext.slice(contextAt, contextAt + target.length) !== target) {
      contextAt = compactContext.indexOf(target);
      if (contextAt < 0) return null;
    }
    const contextNeedleEnd = contextAt + target.length;
    const bigramSet = (value: string): Set<string> => {
      const grams = new Set<string>();
      for (let index = 0; index + 1 < value.length; index += 1) {
        grams.add(value.slice(index, index + 2));
      }
      return grams;
    };
    const dice = (left: string, right: string): number => {
      const leftGrams = bigramSet(left);
      const rightGrams = bigramSet(right);
      if (leftGrams.size === 0 || rightGrams.size === 0) return 0;
      let shared = 0;
      for (const gram of leftGrams) if (rightGrams.has(gram)) shared += 1;
      return (2 * shared) / (leftGrams.size + rightGrams.size);
    };
    const scoreAt = (at: number): number => {
      // 以命中词为锚，对上下文取同长度窗口做 Dice（窗口被行/上下文边界裁剪）。
      const before = Math.min(at, contextAt, 24);
      const afterNode = compact.length - (at + target.length);
      const afterContext = compactContext.length - contextNeedleEnd;
      const after = Math.min(Math.max(0, afterNode), Math.max(0, afterContext), 48);
      const nodeWindow = compact.slice(at - before, at + target.length + after);
      const contextWindow = compactContext.slice(contextAt - before, contextNeedleEnd + after);
      return dice(nodeWindow, contextWindow);
    };
    let chosen = positions[0]!;
    let bestScore = -1;
    for (const at of positions) {
      const score = scoreAt(at);
      if (score > bestScore) {
        bestScore = score;
        chosen = at;
      }
    }
    const start = starts[chosen];
    const end = ends[chosen + target.length - 1];
    if (!start || !end) return null;
    const range = window.document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5);
    if (rects.length === 0) return null;
    return rects.map((rect) => [
      Math.max(0, (rect.left - pageRect.left) / pageRect.width),
      Math.max(0, (rect.top - pageRect.top) / pageRect.height),
      Math.min(1, (rect.right - pageRect.left) / pageRect.width),
      Math.min(1, (rect.bottom - pageRect.top) / pageRect.height)
    ]);
  };

  /**
   * 点检索结果：跳到命中页并高亮命中词本身，8 秒后消失。
   *
   * 三种来源，按精度从高到低：
   * 1. 检索接口已给出命中词的行内框（扫描页补过行框）——直接用；
   * 2. 数字版 PDF 的文本层——等渲染后按字符 Range 取真实矩形（精确到词）；
   * 3. 扫描页没有行坐标——请本机 OCR 按页图补行框后返回行内框。
   * 三层都没有就只跳页并如实提示，绝不用整段/整块的大框假装定位。
   */
  const revealSearchHit = (hit: SearchHit): void => {
    scrollToPage(hit.page);
    // 连续点不同结果时，旧的异步定位结果不能再覆盖新的。
    locateCancelRef.current += 1;
    const token = locateCancelRef.current;
    const rawSnippet = hit.snippet ?? '';
    const context = rawSnippet.replace(/^…/, '').replace(/…$/, '');
    // 结果摘要里命中词的位置：前缀固定最多 12 个字，命中词起点更靠前时以 matchStart 为准。
    const contextOffset = rawSnippet.startsWith('…')
      ? 12
      : Math.min(12, Math.max(0, hit.matchStart ?? 0));
    const needle = (hit.match ?? docSearchQuery).trim();
    const apply = (boxes: number[][]): boolean => {
      if (token !== locateCancelRef.current || boxes.length === 0) return false;
      clearLocateHint();
      showLocatedBoxes(hit.page, boxes);
      const first = boxes[0]!;
      window.requestAnimationFrame(() => scrollPdfToBox(hit.page, first));
      // 页面画布/文本层可能稍后才稳定，再对齐一次。
      window.setTimeout(() => {
        if (token === locateCancelRef.current) scrollPdfToBox(hit.page, first);
      }, 240);
      return true;
    };
    if (hit.matchBbox) {
      apply([[...hit.matchBbox]]);
      return;
    }
    void (async () => {
      const startedAt = Date.now();
      const deadline = startedAt + 5000;
      let applied = false;
      const applyOnce = (boxes: number[][]): boolean => {
        if (applied || token !== locateCancelRef.current) return applied;
        if (boxes.length > 0 && apply(boxes)) applied = true;
        return applied;
      };
      // 扫描页补行框要几秒：与文本层等待并行发起，谁先给出精确位置就用谁。
      const locateRequest = api
        .locateSearchHit(document.id, hit.page, {
          query: docSearchQuery,
          match: hit.match ?? '',
          snippet: hit.snippet ?? '',
          start: hit.matchStart
        })
        .catch((error: unknown) => ({
          boxes: [] as number[][],
          ready: false,
          message: error instanceof Error ? error.message : '定位失败'
        }))
        .then((located) => {
          applyOnce(located.boxes);
          return located;
        });
      // 首次补行坐标需要几秒：1.5 秒还没结果就给一条「正在补」的提示，避免看起来没反应。
      const progressTimer = window.setTimeout(() => {
        if (applied || token !== locateCancelRef.current) return;
        // 有文本层的数字版 PDF 不需要补行坐标，别误报进度提示。
        const hasTextLayer = Boolean(
          scrollRef.current?.querySelector(`[data-page="${hit.page}"] .kr-text-layer span`)
        );
        if (hasTextLayer) return;
        showLocateHint('这页只有整页文字，正在按页图补行坐标（首次约几秒）…');
      }, 700);
      // 数字版 PDF：等文本层渲染后按字符矩形精确定位。
      while (!applied && token === locateCancelRef.current && Date.now() < deadline) {
        const pageElement = scrollRef.current?.querySelector<HTMLElement>(`[data-page="${hit.page}"]`);
        const painted = Boolean(pageElement?.querySelector('.is-painted'));
        const spans = pageElement?.querySelectorAll('.kr-text-layer span').length ?? 0;
        if (spans > 0) {
          const boxes = locateTextLayerMatch(hit.page, context, needle, contextOffset);
          if (boxes) applyOnce(boxes);
          break;
        }
        // 页面已经画完还是没有文本层：这是扫描页，不必再等。
        if (painted && Date.now() - startedAt > 600) break;
        await new Promise((resolve) => window.setTimeout(resolve, 100));
      }
      const located = await locateRequest;
      window.clearTimeout(progressTimer);
      if (token !== locateCancelRef.current) return;
      if (applyOnce(located.boxes)) return;
      if (located.message) showLocateHint(located.message);
    })();
  };

  const translationPreviewZone =
    translationMergePreview && translationMergeZones
      ? translationMergeZones[translationMergePreview]
      : null;

  return (
    <div className={`kr-reader${panelOpen ? ' is-side-open' : ''}`} style={sideStyle}>
      {translationMergePreview && translationPreviewZone ? (
        <div
          className={`kr-translation-merge-preview is-${translationMergePreview}`}
          style={{
            left: translationPreviewZone.x,
            top: translationPreviewZone.y,
            width: translationPreviewZone.width,
            height: translationPreviewZone.height
          }}
          aria-hidden="true"
        >
          <span>合并到{translationMergePreview === 'left' ? '左' : '右'}侧</span>
        </div>
      ) : null}
      <header className="kr-reader__bar">
        <div className="kr-reader__reader-nav" role="group" aria-label="页面与目录">
          <button
            type="button"
            className={readerNav ? 'kr-icon-btn is-active' : 'kr-icon-btn'}
            aria-pressed={Boolean(readerNav)}
            aria-label="页面与目录"
            title="页面与目录"
            onClick={() => setReaderNav((value) => (value ? null : 'pages'))}
          >
            <IconNav />
          </button>
        </div>
        <div className="kr-reader__pagebar">
          <button
            type="button"
            className="kr-reader__page-arrow"
            aria-label="上一页"
            disabled={page <= 1}
            onClick={() => scrollToPage(page - 1)}
          >
            ‹
          </button>
          <input
            className="kr-reader__page-input"
            value={pageInput}
            inputMode="numeric"
            aria-label="跳转页码"
            onChange={(event) => setPageInput(event.target.value)}
            onBlur={jumpToPageInput}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                jumpToPageInput();
              }
            }}
          />
          <span className="kr-reader__page-total">/ {pdf?.numPages ?? document.pages}</span>
          <button
            type="button"
            className="kr-reader__page-arrow"
            aria-label="下一页"
            disabled={page >= (pdf?.numPages ?? document.pages)}
            onClick={() => scrollToPage(page + 1)}
          >
            ›
          </button>
        </div>
        <select
          className="kr-reader__section-select"
          value=""
          aria-label="按章节跳转"
          onChange={(event) => {
            const target = Number(event.target.value);
            if (Number.isFinite(target) && target > 0) scrollToPage(target);
          }}
        >
          <option value="">章节跳转…</option>
          {(navigationPreviewQuery.data?.nodes ?? navigationQuery.data ?? [])
            .filter((entry) => isMeaningfulNavigationLabel(entry.label))
            .map((entry) => (
            <option value={entry.page} key={`${entry.page}-${entry.label}`}>
              第 {entry.page} 页 · {entry.label}
            </option>
          ))}
        </select>
        {workVersions && workVersions.length >= 2 ? (
          <select
            className="kr-reader__work-version"
            value={document.id}
            aria-label="切换同一著作的版本"
            title="同一著作的其它版本/译本"
            onChange={(event) => {
              const target = event.target.value;
              if (target && target !== document.id) onSwitchWorkVersion?.(target);
            }}
          >
            {workVersions.map((version) => {
              const label =
                (version.versionLabel ?? '').trim() ||
                (version.year ?? '').trim() ||
                version.name;
              return (
                <option value={version.id} key={version.id}>
                  {label}
                </option>
              );
            })}
          </select>
        ) : null}
        <div className="kr-reader__zoom" role="group" aria-label="缩放">
          <button
            type="button"
            onClick={() =>
              setZoomAnchored(Math.max(60, Math.round(zoomRef.current * 100) - 5) / 100)
            }
          >
            −
          </button>
          <input
            ref={zoomInputRef}
            className="kr-reader__zoom-input"
            defaultValue="100%"
            inputMode="numeric"
            aria-label="缩放百分比"
            onBlur={commitZoomInput}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitZoomInput();
              }
            }}
          />
          <button
            type="button"
            onClick={() =>
              setZoomAnchored(Math.min(240, Math.round(zoomRef.current * 100) + 5) / 100)
            }
          >
            +
          </button>
        </div>
        <div className="kr-reader__edit-tools">
          <button
            type="button"
            className={regionMode ? 'kr-icon-btn is-active' : 'kr-icon-btn'}
            aria-pressed={regionMode}
            aria-label="区域框选"
            title="框选一块区域（可跨页）：识别文字、区域批注、标记为非正文，或对此处提问"
            onClick={() => setRegionMode((value) => !value)}
          >
            <IconRegion />
          </button>
          <details
            className="kr-ocr-menu"
            ref={ocrMenuRef}
            onToggle={(event) => {
              if (event.currentTarget.open) {
                positionToolbarMenu(event.currentTarget, '.kr-ocr-menu__items');
              }
            }}
          >
            <summary className="kr-icon-btn" title="OCR 与原文校对" aria-label="OCR 与原文校对">
              <IconOcr />
            </summary>
            <div className="kr-ocr-menu__items">
              <p className="kr-ocr-menu__status">
                {bookOcrJob && bookOcrActive
                  ? bookOcrJob.state === 'paused'
                    ? `OCR 已暂停 ${bookOcrProcessed(bookOcrJob)}/${bookOcrJob.total}`
                    : `OCR 识别中 ${bookOcrProcessed(bookOcrJob)}/${bookOcrJob.total}`
                  : documentOcrStatus?.status === 'complete'
                    ? `已完整识别 ${documentOcrStatus.ocrPages}/${documentOcrStatus.totalPages}`
                    : documentOcrStatus && documentOcrStatus.ocrPages > 0
                      ? `已识别 ${documentOcrStatus.ocrPages}/${documentOcrStatus.totalPages}，剩余 ${documentOcrStatus.pendingPages} 页`
                      : '尚未识别（扫描版可在此开始整本 OCR）'}
              </p>
              {bookOcrJob && bookOcrActive ? (
                <>
                  <button
                    type="button"
                    onClick={(event) => {
                      (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                      void (bookOcrJob.state === 'paused' ? resumeBookOcr() : pauseBookOcr());
                    }}
                  >
                    {bookOcrJob.state === 'paused' ? '继续' : '暂停'}
                  </button>
                  <button
                    type="button"
                    disabled={bookOcrJob.state === 'cancelling'}
                    onClick={(event) => {
                      (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                      void cancelBookOcr();
                    }}
                  >
                    {bookOcrJob.state === 'cancelling' ? '停止中…' : '停止'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={(event) => {
                    (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                    void startBookOcr();
                  }}
                >
                  {documentOcrStatus?.status === 'complete' ? '重新识别整本 OCR' : '开始整本 OCR'}
                </button>
              )}
              <button
                type="button"
                onClick={(event) => {
                  (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  openPageTextEditor();
                }}
              >
                查看 / 修改本页原文
              </button>
            </div>
          </details>
          <button
            type="button"
            className={translationPanelOpen ? 'kr-icon-btn is-active' : 'kr-icon-btn'}
            aria-label="翻译"
            aria-pressed={translationPanelOpen}
            title="翻译：在右侧打开译文栏，可再弹出独立窗口"
            onClick={openTranslation}
          >
            <IconTranslate />
          </button>
        </div>
        <div className="kr-reader__nav">
          <button
            ref={searchTriggerRef}
            type="button"
            className={searchOpen ? 'kr-icon-btn is-active' : 'kr-icon-btn'}
            aria-pressed={searchOpen}
            aria-label="检索本篇文献"
            title="检索本篇文献（Ctrl/Cmd+F）"
            onClick={() => setSearchOpen((value) => !value)}
          >
            <IconSearch />
          </button>
          <div className="kr-bookmarks-anchor" ref={bookmarksRef}>
            <button
              type="button"
              className={bookmarksOpen ? 'kr-icon-btn is-active' : 'kr-icon-btn'}
              aria-expanded={bookmarksOpen}
              aria-label="书签"
              title="页边书签：在当前页夹一条，或从清单跳回"
              onClick={() => {
                if (!bookmarksOpen) placeBookmarkPanel();
                setBookmarksOpen((value) => !value);
                setBookmarkFocusId(null);
              }}
            >
              <IconBookmark />
              {(bookmarksQuery.data?.length ?? 0) > 0 ? (
                <span className="kr-reader__bookmark-count">
                  {bookmarksQuery.data?.length}
                </span>
              ) : null}
            </button>
          </div>
          {bookmarksOpen
            ? createPortal(
                // 阅读工具栏在窄窗口下是横向滚动容器（overflow-y: hidden）；
                // 面板若留在 header 内会被整块裁掉，表现为“点了书签没反应”。
                // 因此 portal 到应用根节点，按按钮位置 fixed 定位。
                <div
                  ref={bookmarksPanelRef}
                  className="kr-bookmarks-portal"
                  style={{
                    top: `${bookmarkPanelPos.top}px`,
                    right: `${bookmarkPanelPos.right}px`
                  }}
                >
                  <BookmarksPanel
                    bookmarks={bookmarksQuery.data ?? []}
                    currentPage={page}
                    totalPages={pdf?.numPages ?? document.pages}
                    busy={
                      createBookmark.isPending ||
                      updateBookmark.isPending ||
                      deleteBookmark.isPending
                    }
                    focusId={bookmarkFocusId}
                    onCreate={(nextPage) =>
                      createBookmark.mutate({
                        page: nextPage,
                        shape: 'A',
                        color: 'celadon',
                        pattern: 'ridge',
                        label: ''
                      })
                    }
                    onUpdate={(bookmarkId, input) =>
                      updateBookmark.mutate({ id: bookmarkId, input })
                    }
                    onDelete={(bookmarkId) => deleteBookmark.mutate(bookmarkId)}
                    onJump={(bookmark) => {
                      scrollToPage(bookmark.page);
                      setBookmarkPulseId(bookmark.id);
                      window.setTimeout(() => {
                        setBookmarkPulseId((current) =>
                          current === bookmark.id ? null : current
                        );
                      }, 620);
                      setBookmarksOpen(false);
                      setBookmarkFocusId(null);
                    }}
                    onClose={() => {
                      setBookmarksOpen(false);
                      setBookmarkFocusId(null);
                    }}
                  />
                </div>,
                getAppPortalRoot()
              )
            : null}
          <details
            className="kr-export-menu"
            ref={exportMenuRef}
            onToggle={(event) => {
              if (event.currentTarget.open) {
                positionToolbarMenu(event.currentTarget, '.kr-export-menu__items');
              }
            }}
          >
            <summary className="kr-icon-btn" title="导出批注或带批注的 PDF" aria-label="导出"><IconExport /></summary>
            <div className="kr-export-menu__items">
              <button
                type="button"
                disabled={exportMutation.isPending}
                onClick={(event) => {
                  (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  exportMutation.mutate();
                }}
              >
                {exportMutation.isPending ? '导出中…' : '导出批注（HTML）'}
              </button>
              <button
                type="button"
                disabled={exportAnnotatedPdf.isPending}
                title="生成带批注的 PDF 副本"
                onClick={(event) => {
                  (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  exportAnnotatedPdf.mutate();
                }}
              >
                {exportAnnotatedPdf.isPending ? '生成 PDF…' : '导出带批注 PDF'}
              </button>
            </div>
          </details>
          <button
            type="button"
            className="kr-reader__panel-toggle kr-icon-btn"
            aria-expanded={panelOpen}
            aria-label={panelOpen ? '收起阅读伙伴' : '展开阅读伙伴'}
            title={panelOpen ? '收起阅读伙伴' : '展开阅读伙伴'}
            onClick={togglePanel}
          >
            <IconCompanion />
          </button>
        </div>

      {searchOpen ? (
        <div
              ref={searchPanelRef}
              className="kr-reader-search-panel"
              role="dialog"
              aria-label="检索本篇文献"
            >
          <div className="kr-reader-search-panel__head">
            <strong>检索本篇文献</strong>
            <button
              type="button"
              className="kr-reader-search-panel__close"
              aria-label="关闭检索"
              onClick={() => setSearchOpen(false)}
            >
              ×
            </button>
          </div>
          <div className="kr-reader-search">
                  <input
                    ref={docSearchRef}
                    type="search"
                    value={docSearchQuery}
                    placeholder="检索本篇文献的章节与正文…"
                    aria-label="检索本篇文献"
                    onChange={(event) => setDocSearchQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        setSearchOpen(false);
                      }
                    }}
                  />
                  {!docSearchTerm ? (
                    <p className="kr-reader-search__hint">
                      输入关键词检索这篇文献的全文（章节标题 + 全部正文）；期刊短文和长文献都可以用。
                      快捷键：Ctrl/Cmd + F。
                    </p>
                  ) : documentTextSearchQuery.isLoading && docSearchHits.length === 0 && docSearchBlocks.length === 0 ? (
                    <p className="kr-reader-search__hint">正在检索全文…</p>
                  ) : documentTextSearchQuery.isError && docSearchHits.length === 0 && docSearchBlocks.length === 0 ? (
                    <p className="kr-reader-search__hint">全文检索失败：{documentTextSearchQuery.error instanceof Error ? documentTextSearchQuery.error.message : '未知错误'}</p>
                  ) : docSearchHits.length === 0 && docSearchSections.length === 0 && docSearchBlocks.length === 0 ? (
                    <p className="kr-reader-search__hint">没有找到匹配「{docSearchQuery.trim()}」的章节或正文。</p>
                  ) : (
                    <>
                      {docSearchHits.length > 0 ? (
                        <section className="kr-reader-search__group">
                          <h4>
                            <span>
                              全文 · {docSearchTotal} 条
                              {docSearchTotal > 100
                                ? `（第 ${docSearchTextSafePage * 100 + 1}–${Math.min(
                                    (docSearchTextSafePage + 1) * 100,
                                    docSearchTotal
                                  )} 条）`
                                : ''}
                            </span>
                            {docSearchTextPageCount > 1 ? (
                              <SearchPager
                                page={docSearchTextSafePage}
                                pageCount={docSearchTextPageCount}
                                onChange={setDocSearchTextPage}
                              />
                            ) : null}
                          </h4>
                          <ul>
                            {docSearchHits.map((hit) => (
                              <li key={hit.chunkId}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSearchOpen(false);
                                    revealSearchHit(hit);
                                  }}
                                  title={`跳到第 ${hit.page} 页并高亮命中内容`}
                                >
                                  <span className="kr-reader-search__kind">全文</span>
                                  <span className="kr-reader-search__snippet">
                                    {renderSearchHitSnippet(hit)}
                                  </span>
                                  <span className="kr-reader-search__meta">第 {hit.page} 页</span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        </section>
                      ) : null}
                      {docSearchSections.length > 0 ? (
                        <section className="kr-reader-search__group">
                          <h4>章节 · {docSearchSections.length}</h4>
                          <ul>
                            {docSearchSections.slice(0, 50).map((section) => (
                              <li key={`section-${section.index}`}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSearchOpen(false);
                                    scrollToPage(section.pageStart);
                                  }}
                                >
                                  <span className="kr-reader-search__title">{section.title}</span>
                                  <span className="kr-reader-search__meta">
                                    第 {section.pageStart} 页
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                          {docSearchTextPageCount > 1 ? (
                            <div className="kr-reader-search__pager">
                              <SearchPager
                                page={docSearchTextSafePage}
                                pageCount={docSearchTextPageCount}
                                onChange={setDocSearchTextPage}
                              />
                            </div>
                          ) : null}
                        </section>
                      ) : null}
                      {docSearchBlocks.length > 0 && docSearchHits.length === 0 ? (
                        <section className="kr-reader-search__group">
                          <h4>
                            正文 · {docSearchBlocks.length} 条
                            {docSearchBlocks.length > DOC_SEARCH_PAGE_SIZE
                              ? `（第 ${docSearchPageStart + 1}–${Math.min(
                                  docSearchPageStart + DOC_SEARCH_PAGE_SIZE,
                                  docSearchBlocks.length
                                )} 条）`
                              : ''}
                          </h4>
                          <ul>
                            {docSearchPageBlocks.map((block) => (
                              <li key={block.id}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSearchOpen(false);
                                    revealSearchBlock(block);
                                  }}
                                  title={`跳到第 ${block.page} 页并高亮这一段`}
                                >
                                  <span className="kr-reader-search__kind">
                                    {blockKindLabels[block.kind] ?? block.kind}
                                  </span>
                                  <span className="kr-reader-search__snippet">
                                    {(() => {
                                      const snippet = searchSnippet(block.text);
                                      return (
                                        <>
                                          {snippet.before}
                                          {snippet.match ? (
                                            <mark className="kr-reader-search__mark">
                                              {snippet.match}
                                            </mark>
                                          ) : null}
                                          {snippet.after}
                                        </>
                                      );
                                    })()}
                                  </span>
                                  <span className="kr-reader-search__meta">
                                    第 {block.page} 页
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                          {docSearchPageCount > 1 ? (
                            <div className="kr-reader-search__pager">
                              <button
                                type="button"
                                disabled={docSearchSafePage <= 0}
                                onClick={() =>
                                  setDocSearchPage((current) => Math.max(0, current - 1))
                                }
                              >
                                上一页
                              </button>
                              <span>
                                {docSearchSafePage + 1} / {docSearchPageCount}
                              </span>
                              <button
                                type="button"
                                disabled={docSearchSafePage >= docSearchPageCount - 1}
                                onClick={() =>
                                  setDocSearchPage((current) =>
                                    Math.min(docSearchPageCount - 1, current + 1)
                                  )
                                }
                              >
                                下一页
                              </button>
                            </div>
                          ) : null}
                        </section>
                      ) : null}
                    </>
                  )}
                </div>
          </div>
      ) : null}
      </header>

      {appendTargetAnnotation ? (
        <p className="kr-reader__append-hint" role="status" aria-live="polite">
          <span>
            追加模式：选中的文字或框选的区域会并入
            {annotationPages(appendTargetAnnotation).length > 1
              ? `第 ${annotationPages(appendTargetAnnotation).join('、')} 页的`
              : `第 ${annotationPages(appendTargetAnnotation)[0] ?? appendTargetAnnotation.page} 页的`}
            批注「
            {annotationQuoteText(annotationSegmentsOf(appendTargetAnnotation)).slice(0, 30) ||
              '无摘引'}
            」，可跨页继续选；点击工具栏的「区域框选」可框选一块区域追加。
          </span>
          {appendHint ? (
            <span className="kr-reader__append-hint__done">{appendHint}</span>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setAppendTargetId(null);
              setAppendHint('');
            }}
          >
            完成（Esc）
          </button>
        </p>
      ) : null}

      {locateHint ? (
        <p className="kr-reader__locate-hint" role="status" aria-live="polite">
          <span>{locateHint}</span>
          <button
            type="button"
            onClick={() => setLocateHint('')}
            aria-label="关闭定位提示"
            title="关闭"
          >
            ×
          </button>
        </p>
      ) : null}

      {/*
        区域识别进度/错误。不能放进阅读工具栏：工具栏是横向滚动容器
        （.kr-reader__bar { overflow-x:auto }），长错误会被裁到视口外，用户点完
        「识别文字」看起来像什么都没发生。这里固定在正文顶部浮层，带「重试」。
      */}
      {ocrRegionPending || ocrRegionError ? (
        <div
          className={`kr-reader__ocr-status${ocrRegionError ? ' is-error' : ''}`}
          role={ocrRegionError ? 'alert' : 'status'}
          aria-live={ocrRegionError ? 'assertive' : 'polite'}
        >
          <span className="kr-reader__ocr-status-text">
            {ocrRegionError
              ? ocrRegionError
              : ocrRegionProgress.total > 1
                ? `区域识别中：第 ${Math.min(
                    ocrRegionProgress.total,
                    ocrRegionProgress.done + 1
                  )}/${ocrRegionProgress.total} 页…`
                : '区域识别中…'}
          </span>
          {ocrRegionPending ? (
            <button
              type="button"
              className="kr-reader__ocr-status-btn"
              onClick={() => void cancelOcrRegion()}
              disabled={ocrJob?.state === 'cancelling'}
            >
              {ocrJob?.state === 'cancelling' ? '取消中…' : '取消'}
            </button>
          ) : null}
          {!ocrRegionPending && ocrRegionError ? (
            <>
              {lastRegionRequestRef.current.length > 0 ? (
                <button
                  type="button"
                  className="kr-reader__ocr-status-btn is-primary"
                  onClick={retryRegionOcr}
                >
                  重试
                </button>
              ) : null}
              <button
                type="button"
                className="kr-reader__ocr-status-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(ocrRegionError).catch(() => undefined);
                }}
                title="复制失败原因，便于排查或反馈"
              >
                复制原因
              </button>
              <button
                type="button"
                className="kr-reader__ocr-status-btn"
                onClick={() => setOcrRegionError(null)}
                aria-label="关闭识别错误提示"
              >
                关闭
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {ocrRegionNotice ? (
        // 区域识别来源提示（信息性横幅）。
        <p
          className="kr-outline2__hint"
          role="status"
          aria-live="polite"
          style={{ margin: 0, padding: '6px 14px' }}
        >
          {ocrRegionNotice}
        </p>
      ) : null}

      {structureOpen ? (
        <StructurePanel
          data={blocksQuery.data}
          loading={blocksQuery.isLoading}
          error={
            blocksQuery.error instanceof Error
              ? blocksQuery.error.message
              : blocksQuery.isError
                ? '读取结构失败'
                : null
          }
          currentPage={page}
          onOpenPage={(targetPage) => {
            setStructureOpen(false);
            scrollToPage(targetPage);
          }}
          onOpenBlock={(targetPage, bbox, quote) => {
            setStructureOpen(false);
            scrollToPage(targetPage);
            const showBoxes = (pageNumber: number, boxes: Array<[number, number, number, number]>) => {
              setLocated({ page: pageNumber, boxes });
              window.setTimeout(() => setLocated(null), 4000);
            };
            // 用户要求直接给最精确位置：先做行级定位，找不到才退回块高亮。
            if (!quote?.trim()) {
              showBoxes(targetPage, [bbox]);
              return;
            }
            void api
              .locateQuote(document.id, targetPage, quote.trim(), bbox)
              .then((location) => {
                if (location.boxes.length > 0) {
                  showBoxes(
                    location.page,
                    location.boxes.map((box) => box.bbox)
                  );
                  return;
                }
                showBoxes(targetPage, [bbox]);
              })
              .catch(() => showBoxes(targetPage, [bbox]));
          }}
          onOpenOutline={() => {
            setStructureOpen(false);
            setReaderNav('pages');
          }}
          pins={(() => {
            try {
              const raw = shortcutSettings.data?.[`structure.pins.${document.id}`];
              const parsed = raw ? JSON.parse(raw) : [];
              return Array.isArray(parsed) ? parsed : [];
            } catch {
              return [];
            }
          })()}
          onPinSection={(action, sectionStart, endPage) => {
            void (async () => {
              const key = `structure.pins.${document.id}`;
              let pins: Array<{ action: 'end' | 'merge'; sectionStart: number; endPage?: number; created: string }> = [];
              try {
                const raw = shortcutSettings.data?.[key];
                const parsed = raw ? JSON.parse(raw) : [];
                if (Array.isArray(parsed)) pins = parsed;
              } catch {
                pins = [];
              }
              const next = pins.filter((pin) => pin.sectionStart !== sectionStart);
              next.push({
                action,
                sectionStart,
                ...(action === 'end' && endPage !== undefined ? { endPage } : {}),
                created: new Date().toISOString()
              });
              await api.updateSettings({ [key]: JSON.stringify(next) });
              await queryClient.invalidateQueries({ queryKey: ['document-blocks', document.id] });
              await queryClient.invalidateQueries({ queryKey: ['settings'] });
            })();
          }}
          onClearPins={() => {
            void (async () => {
              await api.updateSettings({ [`structure.pins.${document.id}`]: '' });
              await queryClient.invalidateQueries({ queryKey: ['document-blocks', document.id] });
              await queryClient.invalidateQueries({ queryKey: ['settings'] });
            })();
          }}
          onOpenHit={(targetPage, quote, bbox) => {
            setStructureOpen(false);
            scrollToPage(targetPage);
            const showBoxes = (
              pageNumber: number,
              boxes: Array<[number, number, number, number]>
            ) => {
              setLocated({ page: pageNumber, boxes });
              window.setTimeout(() => setLocated(null), 5000);
            };
            // 直接按命中行定位；行定位失败才退回块高亮。
            void api
              .locateQuote(document.id, targetPage, quote, bbox)
              .then((location) => {
                if (location.boxes.length > 0) {
                  if (location.corrected) scrollToPage(location.page);
                  showBoxes(
                    location.page,
                    location.boxes.map((box) => box.bbox)
                  );
                  return;
                }
                if (bbox) showBoxes(targetPage, [bbox]);
              })
              .catch(() => {
                if (bbox) showBoxes(targetPage, [bbox]);
              });
          }}
          onClose={() => setStructureOpen(false)}
        />
      ) : null}

      <div
        className={`kr-reader__body${readerNav ? ' has-reader-nav' : ''}${
          translationPanelOpen ? ' is-translation-open' : ''
        }${translationPanelOpen ? ' is-translation-' + translationSide : ''}${
          panelOpen ? '' : ' is-side-closed'
        }`}
        style={sideStyle}
      >
        {readerNav ? (
          <aside className={`kr-reader-nav${readerNav === 'outline' ? ' is-outline' : ''}`}>
            <div className="kr-reader-nav__head">
              <div className="kr-reader-nav__tabs" role="tablist" aria-label="导航与结构">
                <button
                  type="button"
                  role="tab"
                  aria-selected={readerNav === 'pages'}
                  className={readerNav === 'pages' ? 'is-active' : ''}
                  onClick={() => setReaderNav('pages')}
                >
                  缩略图
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={readerNav === 'outline'}
                  className={readerNav === 'outline' ? 'is-active' : ''}
                  onClick={() => setReaderNav('outline')}
                >
                  目录
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={readerNav === 'blocks'}
                  className={readerNav === 'blocks' ? 'is-active' : ''}
                  onClick={() => setReaderNav('blocks')}
                >
                  内容块
                </button>
              </div>
              <button
                type="button"
                className="kr-reader-nav__close"
                aria-label="关闭页面与目录"
                onClick={() => setReaderNav(null)}
              >
                ×
              </button>
            </div>
            <div className="kr-reader-nav__body">
              {readerNav === 'pages' ? (
                pdf ? (
                  <PageThumbnails
                    pdf={pdf}
                    pages={pdf.numPages}
                    current={page}
                    onOpen={(target) => scrollToPage(target)}
                  />
                ) : (
                  <p className="kr-muted">正在加载页面…</p>
                )
              ) : readerNav === 'outline' ? (
                <div className="kr-outline-panel">
                  {navigationBuilding ? (
                    <p className="kr-outline2__hint">
                      正在生成目录 {navigationStatusQuery.data?.done ?? 0} /{' '}
                      {navigationStatusQuery.data?.total ?? document.pages} 页…
                    </p>
                  ) : null}
                  {maskStatusQuery.data?.state === 'rebuilding' ? (
                    <p className="kr-outline2__hint">
                      正在重建遮罩索引 {maskStatusQuery.data.done ?? 0}/
                      {maskStatusQuery.data.total ?? 0} 页…
                    </p>
                  ) : null}
                  {maskStatusQuery.data?.state === 'failed' ? (
                    <p className="kr-page-error">
                      遮罩索引重建失败：{maskStatusQuery.data.error || '未知原因'}
                    </p>
                  ) : null}
                  <OutlinePanel
                    totalPages={document.pages}
                    currentPage={page}
                    embedded={outline.map((entry) => ({
                      title: entry.title,
                      page: entry.page
                    }))}
                    generated={generatedOutline.map((entry) => ({
                      title: entry.title,
                      page: entry.page
                    }))}
                    source={outlineSource}
                    onSourceChange={setOutlineSource}
                    status={navigationStatusQuery.data ?? null}
                    statusLoading={navigationStatusQuery.isLoading}
                    gateReason={navigationGateReason}
                    enabled={Boolean(navigationStatusQuery.data?.enabled)}
                    enabledDisabled={navigationGateDisabled}
                    enableError={
                      setNavigationEnabled.isError
                        ? setNavigationEnabled.error instanceof Error
                          ? setNavigationEnabled.error.message
                          : '更新目录启用状态失败'
                        : materializeOutline.isError
                          ? materializeOutline.error instanceof Error
                            ? materializeOutline.error.message
                            : '保存内置目录失败'
                          : saveOutline.isError && !outlineEditing
                            ? saveOutline.error instanceof Error
                              ? saveOutline.error.message
                              : '保存目录失败'
                            : ''
                    }
                    onToggleEnabled={(value) => void toggleNavigationEnabled(value)}
                    tocPagesInput={tocPagesInput}
                    onTocPagesInputChange={setTocPagesInput}
                    tocPagesValid={parseTocPagesInput(tocPagesInput, document.pages).length > 0}
                    preview={previewTocNavigation.data ?? null}
                    previewPending={previewTocNavigation.isPending}
                    previewError={
                      previewTocNavigation.isError
                        ? previewTocNavigation.error instanceof Error
                          ? previewTocNavigation.error.message
                          : '识别目录页失败'
                        : ''
                    }
                    onPreview={() =>
                      previewTocNavigation.mutate(
                        parseTocPagesInput(tocPagesInput, document.pages)
                      )
                    }
                    onGenerateFromToc={() =>
                      buildNavigation.mutateAsync({
                        tocPages:
                          previewTocNavigation.data?.toc_pages ??
                          parseTocPagesInput(tocPagesInput, document.pages)
                      })
                    }
                    onClearTocPages={() => buildNavigation.mutate({ tocPages: [] })}
                    onGenerateFromTitles={() => buildNavigation.mutateAsync({ tocPages: [] })}
                    generating={buildNavigation.isPending || navigationBuilding}
                    buildError={buildNavigation.isError ? buildNavigation.error.message : ''}
                    editing={outlineEditing}
                    draft={outlineDraft}
                    onDraftChange={setOutlineDraft}
                    onStartEdit={(seed) => {
                      setOutlineSource((current) =>
                        current === 'embedded' && outline.length > 0 ? current : 'local'
                      );
                      setOutlineDraft(seed);
                      setOutlineEditing(true);
                    }}
                    onStartManual={() => {
                      setOutlineSource('local');
                      setOutlineDraft([]);
                      setOutlineEditing(true);
                    }}
                    onSave={() =>
                      saveOutline.mutate(
                        outlineDraft
                          .filter((entry) => entry.label.trim())
                          .map((entry) => ({ ...entry, label: entry.label.trim() }))
                      )
                    }
                    onCancelEdit={() => setOutlineEditing(false)}
                    saving={saveOutline.isPending}
                    saveError={saveOutline.isError ? saveOutline.error.message : ''}
                    onOpenEntry={(entry) =>
                      openOutlineEntry({
                        title: entry.title,
                        page: entry.page ?? page,
                        items: []
                      })
                    }
                    structureIndex={blocksQuery.data?.index ?? null}
                    onOpenStructure={(targetPage) => {
                      setReaderNav('blocks');
                      scrollToPage(targetPage);
                    }}
                    truncated={
                      navigationPreviewQuery.data?.nodes_truncated
                        ? {
                            shown: navigationPreviewQuery.data.nodes.length,
                            total: navigationPreviewQuery.data.total_nodes
                          }
                        : null
                    }
                  />
                </div>
              ) : (
                <div className="kr-reader-nav__blocks" ref={setBlocksHost} />
              )}

            </div>
            {readerNav === 'blocks' && blocksHost ? (
              <StructurePanel
                embedded
                initialTab="blocks"
                portalTarget={blocksHost}
                data={blocksQuery.data}
                loading={blocksQuery.isLoading}
                error={
                  blocksQuery.error instanceof Error
                    ? blocksQuery.error.message
                    : blocksQuery.isError
                      ? '读取结构失败'
                      : null
                }
                currentPage={page}
                onOpenPage={(targetPage) => scrollToPage(targetPage)}
                onOpenBlock={(targetPage, bbox, quote) => {
                  scrollToPage(targetPage);
                  const showBoxes = (
                    pageNumber: number,
                    boxes: Array<[number, number, number, number]>
                  ) => {
                    setLocated({ page: pageNumber, boxes });
                    window.setTimeout(() => setLocated(null), 4000);
                  };
                  if (!quote?.trim()) {
                    showBoxes(targetPage, [bbox]);
                    return;
                  }
                  void api
                    .locateQuote(document.id, targetPage, quote.trim(), bbox)
                    .then((location) => {
                      showBoxes(location.page, location.boxes.map((box) => box.bbox));
                    })
                    .catch(() => showBoxes(targetPage, [bbox]));
                }}
                onClose={() => setReaderNav('pages')}
              />
            ) : null}
          </aside>
        ) : null}
        <div
          className="kr-reader__scroll"
          ref={scrollRef}
          onScroll={handleScroll}
          onMouseUpCapture={handleSelectionMouseUpCapture}
          onPointerDownCapture={handleRegionPointerDownCapture}
        >
          {pdfError ? <p className="kr-page-error">PDF 解析失败：{pdfError}</p> : null}
          {!pdf && !pdfError ? <p className="kr-page-status">正在渲染 PDF…</p> : null}
          {pdf ? (
            <div
              className="kr-pages"
              style={{
                visibility:
                  initialPageAligned && targetPagePainted ? undefined : 'hidden'
              }}
            >
              {/*
                缩放预览层：用 transform 缩放整页内容（画布位图 + 文本层 + 批注/高亮/区域框）。
                transform 不触发重排（CSS zoom 会让 266 页全部重新布局，滚轮缩放时明显粘滞），
                视觉上立刻跟手且互不错位；静止 160ms 后才把目标缩放写进真实页宽并重绘清晰画布。
              */}
              <div ref={pagesSpacerRef} className="kr-pages__spacer">
                <div
                  ref={pagesFrameRef}
                  className="kr-pages__frame"
                  style={{ width: `${Math.round(baseWidth)}px` }}
                >
              {Array.from({ length: pdf.numPages }, (_, index) => (
                <ReaderPage
                  key={index + 1}
                  pdf={pdf}
                  api={api}
                  documentId={document.id}
                  pageNumber={index + 1}
                  width={Math.round(baseWidth)}
                  defaultPageRatio={pageRatios[index] ?? defaultPageRatio}
                  onPainted={(paintedPage) => {
                    if (paintedPage === initialTargetPageRef.current) {
                      setTargetPagePainted(true);
                    }
                  }}
                  onAddReference={(targetPage, text) => {
                    void addReferencesFromSelection(targetPage, text);
                  }}
                  onAskAgent={(targetPage, text) => openAgentForSelection(targetPage, text)}
                  onCaptureIdea={(targetPage, text) => onCaptureIdea?.(targetPage, text)}
                  renderQuality={renderQuality}
                  onRecognizeRegions={(regions) => startRegionOcr(regions)}
                  onAskRegion={(regions) => startRegionOcr(regions, 'ask')}
                  totalPages={pdf.numPages}
                  references={referencesQuery.data ?? null}
                  onRequestReferences={() => setReferencesWanted(true)}
                  onLocateReferenceEntry={(entryId) => {
                    const entry = referencesQuery.data?.entries.find(
                      (item) => item.id === entryId
                    );
                    if (entry) locateReference(entry);
                  }}
                  masks={(masksQuery.data ?? [])
                    .filter((mask) => maskAppliesToPage(mask, index + 1))
                    .map((mask) => ({
                      id: mask.id,
                      page: mask.page,
                      scope: mask.scope,
                      x0: mask.x0,
                      y0: mask.y0,
                      x1: mask.x1,
                      y1: mask.y1
                    }))}
                  onAddMask={(input) => {
                    // 「忽略此区域」在动作菜单里已经选好范围；没传的按本页处理。
                    const scope = input.scope ?? 'page';
                    addMask.mutate({
                      ...input,
                      scope,
                      page: scope === 'page' ? input.page : 0,
                      ...(scope === 'range'
                        ? { rangeStart: input.page, rangeEnd: pdf.numPages }
                        : {}),
                      ...(scope === 'exclude' ? { excludePages: [input.page] } : {})
                    });
                  }}
                  onDeleteMask={(maskId) => deleteMask.mutate(maskId)}
                  onUpdateMask={(maskId, input) =>
                    updateMask.mutate({ maskId, ...input })
                  }
                  onUpdateAnnotation={(id, input) => updateAnnotation.mutate({ id, input })}
                  onDeleteAnnotation={(id) => deleteAnnotation.mutate(id)}
                  onRecognizeRegion={async (annotation) => {
                    await recognizeAnnotationRegion.mutateAsync(annotation);
                  }}
                  appendTarget={
                    appendTargetAnnotation
                      ? { id: appendTargetAnnotation.id, label: '追加模式' }
                      : null
                  }
                  onAppendSegment={appendAnnotationSegment}
                  onBeginAppend={beginAppendTo}
                  locatedBoxes={located?.page === index + 1 ? located.boxes : undefined}
                  annotations={(annotationsQuery.data ?? []).filter((annotation) =>
                    annotationTouchesPage(annotation, index + 1)
                  )}
                  bookmarks={(bookmarksQuery.data ?? []).filter(
                    (bookmark) => bookmark.page === index + 1
                  )}
                  onOpenBookmark={(_pageNumber, bookmarkId) => {
                    placeBookmarkPanel();
                    setBookmarksOpen(true);
                    setBookmarkFocusId(bookmarkId);
                  }}
                  pulseBookmarkId={bookmarkPulseId}
                  onCreate={({ segments, ...input }) =>
                    createAnnotation.mutate({
                      ...input,
                      rects: JSON.stringify(input.rects),
                      // 跨页选区：段数据是唯一真相，服务端据此派生 page/rects/quote。
                      ...(segments ? { segments: writeAnnotationSegments(segments) } : {})
                    })
                  }
                  // 跨页选区草稿只注入菜单所在页，菜单/编辑器复用页内同一套。
                  crossDraft={crossDraft?.menuPage === index + 1 ? crossDraft : null}
                  onDismissCrossDraft={() => setCrossDraft(null)}
                />
                ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {regionBox
          ? createPortal(
              <div
                className="kr-region-draft-fixed"
                style={{
                  left: regionBox.left,
                  top: regionBox.top,
                  width: Math.max(0, regionBox.right - regionBox.left),
                  height: Math.max(0, regionBox.bottom - regionBox.top)
                }}
              />,
              getAppPortalRoot()
            )
          : null}

        {translationPanelOpen ? (
          <div
            className="kr-side-splitter kr-reader__translation-splitter"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整译文栏宽度"
            title="拖动调整译文栏宽度，双击恢复默认"
            onPointerDown={(event) => {
              event.preventDefault();
              setTranslationResize({ startX: event.clientX, startWidth: translationWidth });
            }}
            onDoubleClick={() => setTranslationWidth(460)}
          />
        ) : null}
        {translationPanelOpen ? (
          <TranslationWindow
            api={api}
            adapter={adapter}
            documentId={document.id}
            embedded
            page={page}
            initialView={translationPanelInherit?.view}
            initialTargetLanguage={translationPanelInherit?.targetLanguage}
            onClose={() => setTranslationPanelOpen(false)}
            onPopOut={canPopOutTranslation ? popOutTranslation : undefined}
          />
        ) : null}

        {panelOpen ? (
          <div
            className="kr-side-splitter"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整阅读伙伴宽度"
            title="拖动调整阅读伙伴宽度，双击恢复默认"
            onPointerDown={(event) => {
              event.preventDefault();
              setSideResize({ startX: event.clientX, startWidth: sideWidth });
            }}
            onDoubleClick={() => setSideWidth(320)}
          />
        ) : null}
        {panelOpen ? (
          <button
            type="button"
            className="kr-side-backdrop"
            aria-label="关闭侧栏"
            onClick={() => setPanelOpen(false)}
          />
        ) : null}

        <aside
          className={`kr-side${panelOpen ? ' is-open' : ' is-closed'}`}
          aria-hidden={!panelOpen}
        >
          <button
            type="button"
            className="kr-side__close"
            aria-label="关闭侧栏"
            onClick={() => setPanelOpen(false)}
          >
            ×
          </button>
          <div className="kr-side__top">
            <div className="kr-side__heading">
              <div
                className="kr-side__identity"
                title={`第 ${page} 页 · ${document.name}`}
              >
                <strong>阅读伙伴</strong>
                <span>第 {page} 页</span>
              </div>
              <button
                type="button"
                className="kr-side__doc-info"
                aria-label="编辑文献信息"
                title="编辑本文献的标题、作者、标签、分类与文件夹"
                onClick={() => onOpenDocumentInfo?.()}
              >
                <IconTag />
                文献信息
              </button>
            </div>
            <div className="kr-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={panel === 'agent'}
              className={panel === 'agent' ? 'is-active' : ''}
              title="用当前文献和页码提问"
              onClick={() => setPanel('agent')}
            >
              问答
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panel === 'annotations'}
              className={panel === 'annotations' ? 'is-active' : ''}
              onClick={() => setPanel('annotations')}
            >
              批注
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panel === 'notes'}
              className={panel === 'notes' ? 'is-active' : ''}
              onClick={() => setPanel('notes')}
            >
              笔记
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panel === 'references'}
              className={panel === 'references' ? 'is-active' : ''}
              onClick={() => setPanel('references')}
            >
              参考
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panel === 'backlinks'}
              className={panel === 'backlinks' ? 'is-active' : ''}
              title="查看哪些笔记与批注引用了本文献"
              onClick={() => setPanel('backlinks')}
            >
              被引用
              {documentBacklinksQuery.data ? (
                <span
                  className={`kr-tab__count${
                    documentBacklinksQuery.data.length === 0 ? ' is-zero' : ''
                  }`}
                >
                  {documentBacklinksQuery.data.length}
                </span>
              ) : null}
            </button>
          </div>
          </div>

          {panel === 'agent' ? (
            <div style={{ flex: 1, minHeight: 0, display: 'flex', width: '100%' }}>
              {/* 换文献就换一个面板实例：连接状态、当前会话、消息列表都不继承上一篇，
                  再配合 sessionDomain 把「会话列表」按文献隔离。 */}
              <QaChatPanel
                key={`reader-agent-${document.id}`}
                adapter={adapter}
                api={api}
                sessionDomain={`doc:${document.id}`}
                referenceVariant="reader"
                seedReferences={agentReferenceSeed?.refs}
                onReferenceSeedConsumed={() => setAgentReferenceSeed(null)}
                context={
                  agentContext
                    ? {
                        ...agentContext,
                        sectionTitle: agentContext.sectionTitle || sectionTitleAt(page)
                      }
                    : {
                        documentId: document.id,
                        name: document.name,
                        page,
                        quote: '',
                        sectionTitle: sectionTitleAt(page)
                      }
                }
                documentNames={Object.fromEntries(
                  (documents ?? []).map((item) => [item.id, item.name])
                )}
                onOpenPage={(next) => setPage(next)}
                onOpenCitation={(targetPage, quote, lineStart, lineEnd, hint, wholePage) => void openAgentCitation(targetPage, quote, lineStart, lineEnd, hint, wholePage)}
                onOpenWebCitation={(url) => void adapter.openExternal?.(url)}
                onQuoteConsumed={() => {
                  // 选文已随消息发出或被关闭：清掉待发送的选文，选文卡不再保留在输入框上方。
                  // 同一页重新划选并点「提问」时，quote 从空变为文本，选文卡会再次打开。
                  setAgentContext((current) =>
                    current && current.quote ? { ...current, quote: '' } : current
                  );
                }}
              />
            </div>
          ) : null}

          {panel === 'backlinks' ? (
            <Backlinks
              target={{ kind: 'document', documentId: document.id }}
              expanded
              loadBacklinks={(target) => api.listBacklinks(target)}
              onOpenBacklink={(backlink) => openBacklink(backlink)}
            />
          ) : null}

          {panel === 'annotations' ? (
            <>
              {annotationPurgeNotice ? (
                <p className="kr-settings__message" role="status">
                  {annotationPurgeNotice}
                </p>
              ) : null}
              {annotationMergeNotice ? (
                <p className="kr-settings__message" role="status">
                  {annotationMergeNotice.message}
                  {annotationMergeNotice.mergeId ? (
                    <button
                      type="button"
                      className="kr-link-button"
                      onClick={() => {
                        if (annotationMergeNotice.mergeId) {
                          undoAnnotationMerge.mutate(annotationMergeNotice.mergeId);
                        }
                      }}
                    >
                      撤销合并
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="kr-link-button"
                    onClick={() => setAnnotationMergeNotice(null)}
                  >
                    知道了
                  </button>
                </p>
              ) : null}
              <AnnotationPanel
                confirmAction={appDialogs.confirm}
                onAsk={askAboutAnnotation}
                annotations={annotationScope === 'document' ? (annotationsQuery.data ?? []) : annotations}
                scope={annotationScope}
                onScopeChange={setAnnotationScope}
                creating={createAnnotation.isPending}
                updating={updateAnnotation.isPending}
                merging={mergeAnnotations.isPending}
                splitting={splitAnnotation.isPending}
                appendTargetId={appendTargetId}
                onAppendTo={beginAppendTo}
                onMerge={(targetId, sourceId) => mergeAnnotations.mutate({ targetId, sourceId })}
                onSplit={(annotation) => splitAnnotation.mutate(annotation.id)}
                onUndoMerge={(mergeId) => undoAnnotationMerge.mutate(mergeId)}
                annotationLinks={annotationLinksQuery.data ?? []}
                allAnnotations={annotationsQuery.data ?? []}
                onCreateLink={(input) => createAnnotationLink.mutate(input)}
                onDeleteLink={(id) => deleteAnnotationLink.mutate(id)}
                onCompare={(left, right) => setCompareAnnotations({ left, right })}
                linking={createAnnotationLink.isPending}
                unlinking={deleteAnnotationLink.isPending}
                onCreate={(content, origin) =>
                  createAnnotation.mutate({ page, content, ...(origin ? { origin } : {}) })
                }
                onUpdate={(id, input) => updateAnnotation.mutate({ id, input })}
                onLocate={(annotation) => void locateAnnotation(annotation)}
                onDelete={(id) => deleteAnnotation.mutate(id)}
                onRecognizeRegion={async (annotation) => {
                  await recognizeAnnotationRegion.mutateAsync(annotation);
                }}
                onRestore={(id) => restoreAnnotation.mutate(id)}
                onPurge={(id) => purgeAnnotation.mutate(id)}
                trashAnnotations={trashAnnotationsQuery.data ?? []}
                trashLoading={trashAnnotationsQuery.isLoading || trashAnnotationsQuery.isFetching}
                onTrashChange={setAnnotationsTrashOpen}
                zoteroAvailable={zoteroAvailable}
                zoteroImporting={importZoteroAnnotations.isPending}
                zoteroNotice={zoteroNotice}
                zoteroError={zoteroError}
                onImportZotero={() => {
                  setZoteroError(null);
                  importZoteroAnnotations.mutate();
                }}
                onDismissZoteroNotice={() => setZoteroNotice(null)}
                documents={documents ?? []}
                loadAnnotations={loadAnnotationsForReference}
                loadNotes={loadNotesForReference}
                standaloneNotes={standaloneNotes ?? []}
                onOpenInternal={(target) => void openMarkdownInternal(target)}
                uploadImage={(input) => api.uploadNoteAsset(input)}
                onOpenAsset={async (url) => {
                  if (!adapter.openNoteAsset) {
                    throw new Error('当前运行环境不支持打开本地附件');
                  }
                  const result = await adapter.openNoteAsset(url);
                  if (!result.ok) throw new Error(result.message || '打开附件失败');
                }}
                loadBacklinks={(target) => api.listBacklinks(target)}
                onOpenBacklink={(backlink) => openBacklink(backlink)}
              />
            </>
          ) : panel === 'references' ? (
            <ReferencePanel
              confirmAction={appDialogs.confirm}
              currentPage={page}
              references={referencesQuery.data ?? null}
              loading={referencesQuery.isLoading || referencesQuery.isFetching}
              error={referencesQuery.isError ? referencesQuery.error.message : ''}
              saving={
                updateReference.isPending ||
                addReference.isPending ||
                deleteReference.isPending ||
                resetReferences.isPending
              }
              onLocateEntry={(entry) => locateReference(entry)}
              onLocateCitation={(citation) => locateReference(citation)}
              onEditEntry={(entryId, patch) => updateReference.mutate({ entryId, patch })}
              onDeleteEntry={(entryId) => deleteReference.mutate(entryId)}
              onAddEntry={(input) => addReference.mutate(input)}
              onResetEdits={() => resetReferences.mutate()}
            />
          ) : panel === 'notes' ? (
            <>
              {notePurgeNotice ? (
                <p className="kr-settings__message" role="status">
                  {notePurgeNotice}
                </p>
              ) : null}
              <NotesPanel
                confirmAction={appDialogs.confirm}
                onAsk={askAboutNote}
                notes={notesQuery.data ?? []}
                currentPage={page}
                creating={createNote.isPending}
                updating={updateNote.isPending}
                documents={documents ?? []}
                loadAnnotations={loadAnnotationsForReference}
                loadNotes={loadNotesForReference}
                standaloneNotes={standaloneNotes ?? []}
                onOpenInternal={(target) => void openMarkdownInternal(target)}
                uploadImage={(input) => api.uploadNoteAsset(input)}
                onOpenAsset={async (url) => {
                  if (!adapter.openNoteAsset) {
                    throw new Error('当前运行环境不支持打开本地附件');
                  }
                  const result = await adapter.openNoteAsset(url);
                  if (!result.ok) throw new Error(result.message || '打开附件失败');
                }}
                loadBacklinks={(target) => api.listBacklinks(target)}
                onOpenBacklink={(backlink) => openBacklink(backlink)}
                onCreate={(targetPage, content, origin) =>
                  createNote.mutate({ page: targetPage, content, ...(origin ? { origin } : {}) })
                }
                onUpdate={(id, input) => updateNote.mutate({ id, input })}
                onDelete={(id) => deleteNote.mutate(id)}
                onRestore={(id) => restoreNote.mutate(id)}
                onPurge={(id) => purgeNote.mutate(id)}
                trashNotes={trashNotesQuery.data ?? []}
                trashLoading={trashNotesQuery.isLoading || trashNotesQuery.isFetching}
                onTrashChange={setNotesTrashOpen}
              />
            </>
          ) : null}
          </aside>
      </div>
      {pageTextEditorOpen ? (
        <div
          className="kr-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setPageTextEditorOpen(false);
          }}
        >
          <div
            className="kr-modal kr-page-text-modal"
            role="dialog"
            aria-modal="true"
            aria-label="修改本页原文"
            onClick={(event) => event.stopPropagation()}
          >
            <h2>修改本页原文</h2>
            <p className="kr-muted">
              第 {page} 页 · 来源：
              {pageTextQuery.data?.origin === 'ocr'
                ? 'OCR 识别'
                : pageTextQuery.data?.origin === 'user'
                  ? '人工校对'
                  : 'PDF 文本层'}
              。保存后阅读伙伴与检索都会使用这里的文字。
            </p>
            <label className="kr-modal__field">
              本页原文（可编辑）
              <textarea
                className="kr-page-text-modal__input"
                value={pageTextDraft}
                rows={16}
                onChange={(event) => setPageTextDraft(event.target.value)}
                placeholder="本页还没有可用的原文；可粘贴或输入校对后的文字"
              />
            </label>
            {pageTextEditorNotice ? (
              <p className="kr-settings__message" role="status">
                {pageTextEditorNotice}
              </p>
            ) : null}
            <div className="kr-modal__actions">
              <button
                type="button"
                className="kr-ghost"
                onClick={() => setPageTextEditorOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="kr-primary"
                onClick={submitPageTextDraft}
                disabled={savePageText.isPending}
              >
                {savePageText.isPending ? '保存中…' : '保存原文'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {ocrRegionResult ? (
        <div
          className="kr-modal-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setOcrRegionResult(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setOcrRegionResult(null);
            }
          }}
        >
          <div
            className="kr-modal kr-modal--ocr-region"
            role="dialog"
            aria-modal="true"
            aria-label="区域识别结果"
            onClick={(event) => event.stopPropagation()}
          >
            <h2>区域识别结果</h2>
            <p className="kr-muted" role="note">
              OCR 识别结果可能出错，请核对原图。
            </p>
            <p className="kr-muted">
              第 {ocrRegionResult.pages.join('、')} 页 · 识别方式：
              {ocrRegionResult.engine || '未知'}
            </p>
            {ocrRegionResult.multiPage ? (
              <p className="kr-muted" role="note">
                这次框选跨了多页，识别结果按页分段汇总；不能整段写回某一页原文，需要写回时请逐页框选。
              </p>
            ) : (
              <p className="kr-muted">
                上面的文字可直接修改；保存后会替换或追加到本页原文，检索使用保存后的文字。
              </p>
            )}
            <label className="kr-modal__field">
              整理后的文本（可编辑）
              <textarea
                className="kr-ocr-region__text"
                value={ocrRegionResult.textReflowed}
                rows={8}
                onChange={(event) =>
                  setOcrRegionResult((current) =>
                    current ? { ...current, textReflowed: event.target.value } : current
                  )
                }
              />
            </label>
            {ocrRegionResult.text &&
            ocrRegionResult.text !== ocrRegionResult.textReflowed ? (
              <details className="kr-ocr-region__raw">
                <summary>逐行原文</summary>
                <pre>
                  {ocrRegionResult.text}
                </pre>
              </details>
            ) : null}
            {ocrRegionCopyMessage ? (
              <p className="kr-settings__message" role="status">
                {ocrRegionCopyMessage}
              </p>
            ) : null}
            <div className="kr-modal__actions">
              <button
                type="button"
                className="kr-ghost"
                onClick={() => setOcrRegionResult(null)}
              >
                关闭
              </button>
              {ocrRegionResult.multiPage ? null : (
                <>
                  <button
                    type="button"
                    className="kr-ghost"
                    disabled={ocrRegionSaving}
                    title="把上面编辑后的文字追加到本页原文末尾（保留原有文字）"
                    onClick={() => void saveRegionAsPageText('append')}
                  >
                    {ocrRegionSaving ? '保存中…' : '追加到本页原文'}
                  </button>
                  <button
                    type="button"
                    className="kr-ghost"
                    disabled={ocrRegionSaving}
                    title="用上面编辑后的文字替换本页原文（会覆盖原有文字，需确认）"
                    onClick={() => void saveRegionAsPageText('replace')}
                  >
                    替换本页原文
                  </button>
                </>
              )}
              <button
                type="button"
                className="kr-primary"
                title="复制整理后的文本"
                onClick={() => void copyReflowedRegionText()}
              >
                复制整理后文本
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {compareAnnotations ? (
        <AnnotationCompareDialog
          left={compareAnnotations.left}
          right={compareAnnotations.right}
          onClose={() => setCompareAnnotations(null)}
          onLocate={(annotation) => {
            setCompareAnnotations(null);
            void locateAnnotation(annotation);
          }}
        />
      ) : null}
    </div>
  );
}

export function StudiandaApp({
  adapter,
  pdfWorkerUrl,
  dialogs,
  captureIdeaSignal
}: {
  adapter: AppRuntimeAdapter;
  /** pdf.js worker 资源 URL；桌面壳传 Vite `?url`，其它宿主传自己的资源地址。 */
  pdfWorkerUrl?: string;
  /** 可选：宿主覆盖确认/提示/输入对话框实现（默认浏览器原生）。 */
  dialogs?: Partial<AppDialogs>;
  /** 可选：宿主标题栏「记录灵感」按钮的自增信号（无标题栏的宿主不传）。 */
  captureIdeaSignal?: number;
}): JSX.Element {
  // 全局弹窗焦点陷阱（设置页有自己的更严格实现，这里跳过）。
  useDialogFocusTrap();
  // AI 生成内容的复制兜底：用 Ctrl+C / 右键复制选中 AI 内容时补上显式标识。
  useEffect(() => installAiCopyGuard(document), []);
  if (pdfWorkerUrl) configurePdfWorker(pdfWorkerUrl);
  useEffect(() => {
    setAppDialogs(dialogs ?? null);
    return () => setAppDialogs(null);
  }, [dialogs]);
  return (
    <div className="kr-root">
      <QueryClientProvider client={queryClient}>
        <RuntimeGate adapter={adapter} captureIdeaSignal={captureIdeaSignal ?? 0} />
      </QueryClientProvider>
    </div>
  );
}
