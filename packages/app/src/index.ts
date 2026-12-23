
export { StudiandaApp, configurePdfWorker } from './StudiandaApp.js';
export { WordPickerWindow } from './WordPickerWindow.js';
export { TranslationWindow } from './TranslationWindow.js';
export { appDialogs, setAppDialogs } from './dialogs.js';
export type { AppDialogs, ConfirmDialogOptions } from './dialogs.js';
export { BootstrapGate, CiteprocAttribution, CiteprocInlineCredit, CiteprocLaunchNotice, DataSetupView, ShellTitleBar } from './ShellChrome.js';
export {
  createShadowHost,
  type ShadowHostHandle,
  type ShadowHostOptions
} from './shadow-host.js';
export { BrandMark } from '@studianda/ui';
export { setAssetUrlResolver, setHostRoot } from '@studianda/ui';
export type { DataSetupState, WindowControlsAdapter } from './runtime.js';
export { useAppStore, type AppState } from './store.js';
export { SettingsView } from './SettingsView.js';
export { SubmissionDeskView } from './SubmissionDeskView.js';
export {
  UsageNoticeDialog,
  USAGE_NOTICE_APPLICABLE_VERSION,
  USAGE_NOTICE_EFFECTIVE_DATE,
  USAGE_NOTICE_SECTIONS,
  USAGE_NOTICE_STORAGE_KEY,
  USAGE_NOTICE_VERSION,
  AGE_CONFIRM_STORAGE_KEY,
  hasReadCurrentUsageNotice,
  markAgeConfirmed,
  markUsageNoticeRead,
  readAgeConfirmed,
  readUsageNoticeVersion,
  type UsageNoticeSection
} from './usage-notice.js';
export { USAGE_NOTICE_DOC_URL, openExternalLink } from './external-links.js';
