export { getAppPortalRoot, setAppPortalRoot } from './portal-root.js';
export {
  ASSET_SOURCE_ATTRIBUTE,
  resolveAssetUrl,
  setAssetUrlResolver,
  type AssetUrlResolver
} from './asset-url.js';
export {
  getHostRoot,
  isEventInHostScope,
  onHostKeyDown,
  setHostRoot
} from './host-scope.js';
export { StructurePanel, type StructurePanelProps } from './StructurePanel.js';
export { HealthCard, type HealthCardProps, type HealthState } from './HealthCard.js';
export { BrandMark } from './BrandMark.js';
export {
  ExperimentalMark,
  EXPERIMENTAL_MARK_LABEL,
  EXPERIMENTAL_MARK_TEXT,
  EXPERIMENTAL_MARK_TITLE,
  type ExperimentalMarkProps
} from './ExperimentalMark.js';
export {
  DocumentList,
  type DocumentListProps,
  type DocumentReorderTarget,
  type LibrarySort,
  type LibraryView
} from './DocumentList.js';
export {
  bookOcrActive,
  bookOcrMenuLabel,
  bookOcrProcessed,
  ocrBadge,
  type OcrBadge,
  type OcrBadgeTone
} from './ocr-labels.js';
export {
  LibraryFilters,
  type LibraryCategoryFilter,
  type LibraryFiltersProps,
  type LibraryTypeFilterOption
} from './LibraryFilters.js';
export {
  ASSET_URL_PREFIX,
  MarkdownContent,
  isNoteAssetUrl,
  type MarkdownContentProps
} from './MarkdownContent.js';
export {
  MarkdownEditor,
  resolveImageSource,
  type MarkdownEditorProps,
  type MarkdownImageUpload
} from './MarkdownEditor.js';
export {
  htmlToMarkdown,
  escapeHtmlAttribute,
  escapeHtmlText,
  escapeMarkdownText,
  normalizeCssColor
} from './markdown-serializer.js';
export {
  ReferenceGraphView,
  ALL_KINDS_VISIBLE,
  INITIAL_GRAPH_VIEW,
  activeReferenceKinds,
  clampGraphScale,
  clampNodePosition,
  computeCrossEdgeStubs,
  computeGraphLayout,
  crossEdgeSummary,
  filterReferenceGraph,
  graphAllNodeLimit,
  graphFullNodeTotal,
  graphKindTotals,
  graphPageRange,
  moveGraphNode,
  needsServerSideFilter,
  placeVisibleLabels,
  selectVisibleLabelIds,
  zoomViewAt,
  type CrossEdgeStub,
  type GraphLayoutNode,
  type GraphViewTransform,
  type LabelDirection,
  type LabelPlacement,
  type ReferenceGraphViewProps,
  type ReferenceKindFilter
} from './ReferenceGraphView.js';
export {
  buildStandaloneFolderTree,
  collectFolderNotes,
  collectFolderPaths,
  filterStandaloneFolderTree,
  filterStandaloneNotesByTags,
  type StandaloneFolder
} from './standalone-folders.js';
export { Backlinks, type BacklinkTarget, type BacklinksProps } from './Backlinks.js';
export {
  PURGE_ANNOTATION_CONFIRM_TEXT,
  PURGE_NOTE_CONFIRM_TEXT,
  confirmPurgeAnnotation,
  confirmPurgeNote
} from './note-purge.js';
export {
  STANDALONE_SIDEBAR_COLLAPSED_KEY,
  StandaloneNotesView,
  folderOptionToPath,
  orderFolderTreeNotes,
  readStandaloneSidebarCollapsed,
  renameNoteFirstLine,
  reorderNoteIds,
  standaloneNoteTitle,
  standaloneNoteTitleRaw,
  filterStandaloneNotes,
  writeStandaloneSidebarCollapsed,
  type StandaloneNotesViewProps
} from './StandaloneNotesView.js';
export {
  planTableEdit,
  type TableEditAction,
  type TableEditPlan,
  type TableEditState
} from './table-editor.js';
export { AnnotationPanel, type AnnotationPanelProps } from './AnnotationPanel.js';
export {
  AnnotationCompareDialog,
  type AnnotationCompareDialogProps
} from './AnnotationCompareDialog.js';
export { NotesPanel, type NotesPanelProps } from './NotesPanel.js';
export {
  IdentityBadge,
  IdentityFilterControl,
  type IdentityBadgeProps,
  type IdentityFilterControlProps
} from './IdentityBadge.js';
export {
  filterByIdentity,
  identityEmptyText,
  identityKindOf,
  identityOf,
  matchesIdentityFilter,
  type IdentityCarrier,
  type IdentityFilter,
  type IdentityKind,
  type IdentityView
} from './identity.js';
export {
  BOOKMARK_COLORS,
  BOOKMARK_PATTERNS,
  BOOKMARK_SHAPES,
  BookmarkRibbon,
  BookmarksPanel,
  type BookmarkRibbonProps,
  type BookmarksPanelProps
} from './bookmarks.js';
export { ReferencePanel, type ReferencePanelProps } from './ReferencePanel.js';
export {
  OutlinePanel,
  type OutlinePanelProps,
  type OutlineDraftEntry,
  type OutlineNodeView
} from './OutlinePanel.js';
