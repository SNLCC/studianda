/**
 * 新手引导「选功能 → 准备 → 试一下」的纯逻辑。
 *
 * 只做三件事，全部可在 node 环境单测（不碰 DOM）：
 * 1. 功能多选与「全部」的增删；
 * 2. 按所选功能筛出「缺哪些准备项」（模型服务 / 翻译用途分配 / 本机 OCR 语言包）；
 * 3. 进度与完成状态的持久化序列化（localStorage 键 `studianda.onboarding.tour`）。
 *
 * 组件 `onboarding-tour.tsx` 只负责渲染与读取本机设置状态；状态机留在这里，
 * 便于回归测试「选择 → 准备项筛选 → 完成/跳过状态」。
 */
import type { ParsingMode } from '@studianda/shared';

/** 引导进度与完成状态（localStorage）：键名沿用仓库现有 `studianda.*` 命名。 */
export const ONBOARDING_TOUR_STORAGE_KEY = 'studianda.onboarding.tour';
/** 存储格式版本：不兼容旧格式时当作没看过，重新引导（不做迁移）。 */
export const ONBOARDING_TOUR_STATE_VERSION = 1;

/** 第一步可选的功能。 */
export type OnboardingFeatureId = 'annotate' | 'translate' | 'qa';
/** 三步：选功能 → 准备 → 试一下。 */
export type OnboardingStepId = 'features' | 'prepare' | 'try';
/** 准备项状态：已就绪 / 待配置 / 本机状态读不到。 */
export type OnboardingPrepStatus = 'ready' | 'missing' | 'unknown';
/** 准备项点「去设置」时想去的设置分区。 */
export type OnboardingSettingsTarget = 'models' | 'ocr';

export interface OnboardingFeatureOption {
  id: OnboardingFeatureId;
  label: string;
  hint: string;
}

/** 功能多选项：顺序即界面顺序，也是「全部」勾选后的保存顺序。 */
export const ONBOARDING_FEATURES: readonly OnboardingFeatureOption[] = [
  {
    id: 'annotate',
    label: '精读批注',
    hint: '导入 PDF，在原文上批注、记笔记、看参考；扫描件需要 OCR 语言包。'
  },
  {
    id: 'translate',
    label: '翻译',
    hint: '把页面文字翻译成中文或英文，与原文对照阅读。'
  },
  {
    id: 'qa',
    label: 'AI 问答',
    hint: '就文献内容提问，回答带引用，可点引用回到原文。'
  }
];

export interface OnboardingStepMeta {
  id: OnboardingStepId;
  label: string;
}

/** 三步引导的标题（步骤条与下一步按钮共用）。 */
export const ONBOARDING_TOUR_STEPS: readonly OnboardingStepMeta[] = [
  { id: 'features', label: '选功能' },
  { id: 'prepare', label: '准备' },
  { id: 'try', label: '试一下' }
];

/** 引导状态机：status 为 in-progress 时保留当前步骤与所选功能，可稍后继续。 */
export interface OnboardingTourState {
  version: typeof ONBOARDING_TOUR_STATE_VERSION;
  status: 'in-progress' | 'done' | 'skipped';
  step: OnboardingStepId;
  features: OnboardingFeatureId[];
  /** ISO 时间串：只用于本地展示/排查，不参与判定。 */
  updatedAt: string;
}

/** 单测可注入的最小存储接口；默认用 window.localStorage。 */
export interface OnboardingTourStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 本机设置里能读到的准备状态；读不到时 known=false，界面显示「去设置确认」。 */
export interface OnboardingReadiness {
  /** 是否能读到模型目录（宿主未实现 getModelCatalog 时为 false）。 */
  modelsKnown: boolean;
  /** 「对话」用途是否已绑定模型（AI 问答需要）。 */
  chatModelReady: boolean;
  /** 「翻译」用途是否已绑定模型。 */
  translationModelReady: boolean;
  /** 是否能读到 OCR 语言包状态。 */
  ocrKnown: boolean;
  /** 所选本机 OCR 语言包是否都已安装；非本机识别方式视为就绪。 */
  ocrLanguageReady: boolean;
}

export interface OnboardingPrepItem {
  id: 'chat-model' | 'translation-model' | 'ocr-pack';
  /** 该项服务的功能，决定勾选哪些功能时才出现。 */
  feature: OnboardingFeatureId;
  title: string;
  hint: string;
  status: OnboardingPrepStatus;
  settingsTarget: OnboardingSettingsTarget;
}

/** 步骤元数据：三选一，不认得的 id 一律回落到第一步。 */
export function isOnboardingStepId(value: unknown): value is OnboardingStepId {
  return value === 'features' || value === 'prepare' || value === 'try';
}

export function isOnboardingFeatureId(value: unknown): value is OnboardingFeatureId {
  return value === 'annotate' || value === 'translate' || value === 'qa';
}

/** 步骤序号（0 起）；未知步骤按 0 处理。 */
export function onboardingStepIndex(step: OnboardingStepId): number {
  const index = ONBOARDING_TOUR_STEPS.findIndex((item) => item.id === step);
  return index < 0 ? 0 : index;
}

export function nextOnboardingStep(step: OnboardingStepId): OnboardingStepId | null {
  const index = onboardingStepIndex(step);
  return ONBOARDING_TOUR_STEPS[index + 1]?.id ?? null;
}

export function previousOnboardingStep(step: OnboardingStepId): OnboardingStepId | null {
  const index = onboardingStepIndex(step);
  return index > 0 ? ONBOARDING_TOUR_STEPS[index - 1]!.id : null;
}

/** 默认全选：引导第一屏直接可用，用户只需取消不关心的功能。 */
export function defaultFeatureSelection(): OnboardingFeatureId[] {
  return ONBOARDING_FEATURES.map((feature) => feature.id);
}

/** 规范化外部传入的功能列表：去重、只留已知值、按界面顺序排列。 */
export function normalizeFeatureSelection(value: unknown): OnboardingFeatureId[] {
  if (!Array.isArray(value)) return [];
  const picked = new Set(value.filter(isOnboardingFeatureId));
  return ONBOARDING_FEATURES.filter((feature) => picked.has(feature.id)).map(
    (feature) => feature.id
  );
}

/** 勾选/取消一个功能；结果按界面顺序保存，避免顺序抖动。 */
export function toggleFeatureSelection(
  selection: readonly OnboardingFeatureId[],
  feature: OnboardingFeatureId
): OnboardingFeatureId[] {
  const current = normalizeFeatureSelection(selection);
  return current.includes(feature)
    ? current.filter((item) => item !== feature)
    : normalizeFeatureSelection([...current, feature]);
}

export function selectAllFeatures(): OnboardingFeatureId[] {
  return defaultFeatureSelection();
}

export function clearFeatureSelection(): OnboardingFeatureId[] {
  return [];
}

export function isAllFeaturesSelected(selection: readonly OnboardingFeatureId[]): boolean {
  return (
    selection.length === ONBOARDING_FEATURES.length &&
    ONBOARDING_FEATURES.every((feature) => selection.includes(feature.id))
  );
}

function prepStatus(known: boolean, ready: boolean): OnboardingPrepStatus {
  if (!known) return 'unknown';
  return ready ? 'ready' : 'missing';
}

/**
 * 按所选功能筛出准备项（只列缺的；已就绪的也保留一行方便核对）。
 *
 * - AI 问答 → 模型服务的「对话」用途；
 * - 翻译 → 「翻译」用途分配（模型服务里完成）；
 * - 精读批注 → 本机 OCR 语言包（仅扫描件需要，非本机识别方式视为就绪）。
 */
export function resolvePrepItems(
  features: readonly OnboardingFeatureId[],
  readiness: OnboardingReadiness
): OnboardingPrepItem[] {
  const selection = normalizeFeatureSelection(features);
  const items: OnboardingPrepItem[] = [];
  if (selection.includes('annotate')) {
    items.push({
      id: 'ocr-pack',
      feature: 'annotate',
      title: '本机 OCR 语言包',
      hint: '只有扫描件需要：在「设置 → PDF 与文字识别」下载中英文语言包；文本层 PDF 无需 OCR。',
      status: prepStatus(readiness.ocrKnown, readiness.ocrLanguageReady),
      settingsTarget: 'ocr'
    });
  }
  if (selection.includes('translate')) {
    items.push({
      id: 'translation-model',
      feature: 'translate',
      title: '翻译模型用途分配',
      hint: '保存服务商后，把模型分配给「翻译」用途；未分配时无法发起翻译。',
      status: prepStatus(readiness.modelsKnown, readiness.translationModelReady),
      settingsTarget: 'models'
    });
  }
  if (selection.includes('qa')) {
    items.push({
      id: 'chat-model',
      feature: 'qa',
      title: '模型服务 · 对话模型',
      hint: 'AI 问答与研究助手要有一个「对话」用途模型；在「设置 → 模型服务」保存服务商并分配模型。',
      status: prepStatus(readiness.modelsKnown, readiness.chatModelReady),
      settingsTarget: 'models'
    });
  }
  return items;
}

/** 准备项汇总：缺几项、几项已就绪。 */
export function summarizePrepItems(items: readonly OnboardingPrepItem[]): {
  total: number;
  ready: number;
  missing: number;
  unknown: number;
} {
  let ready = 0;
  let missing = 0;
  let unknown = 0;
  for (const item of items) {
    if (item.status === 'ready') ready += 1;
    else if (item.status === 'missing') missing += 1;
    else unknown += 1;
  }
  return { total: items.length, ready, missing, unknown };
}

/** 新引导：默认全选功能、从第一步开始、状态为进行中。 */
export function createOnboardingTourState(now: string = new Date().toISOString()): OnboardingTourState {
  return {
    version: ONBOARDING_TOUR_STATE_VERSION,
    status: 'in-progress',
    step: 'features',
    features: defaultFeatureSelection(),
    updatedAt: now
  };
}

function touch(
  state: OnboardingTourState,
  patch: Partial<Pick<OnboardingTourState, 'status' | 'step' | 'features'>>,
  now: string
): OnboardingTourState {
  return {
    ...state,
    ...patch,
    updatedAt: now
  };
}

/** 切到指定步骤（只允许已知步骤，避免读到坏值时把步骤弄丢）。 */
export function setOnboardingTourStep(
  state: OnboardingTourState,
  step: OnboardingStepId,
  now: string = new Date().toISOString()
): OnboardingTourState {
  return touch(state, { step: isOnboardingStepId(step) ? step : 'features' }, now);
}

/** 更新所选功能：规范化后保存，不影响当前步骤。 */
export function setOnboardingTourFeatures(
  state: OnboardingTourState,
  features: readonly OnboardingFeatureId[],
  now: string = new Date().toISOString()
): OnboardingTourState {
  return touch(state, { features: normalizeFeatureSelection(features) }, now);
}

/** 完成引导：首启不再自动弹出。 */
export function completeOnboardingTour(
  state: OnboardingTourState,
  now: string = new Date().toISOString()
): OnboardingTourState {
  return touch(state, { status: 'done' }, now);
}

/** 跳过引导：与完成一样不再自动弹出，但如实标记为 skipped。 */
export function skipOnboardingTour(
  state: OnboardingTourState,
  now: string = new Date().toISOString()
): OnboardingTourState {
  return touch(state, { status: 'skipped' }, now);
}

/** 从帮助入口重开：已有未完成的进度时续上，否则重新开始。 */
export function restartOnboardingTour(
  stored: OnboardingTourState | null,
  now: string = new Date().toISOString()
): OnboardingTourState {
  if (stored && stored.status === 'in-progress') return { ...stored, updatedAt: now };
  return createOnboardingTourState(now);
}

/** 首启是否自动弹出：只有「从没看过」才自动弹；跳过、完成、稍后继续都不再打扰。 */
export function shouldAutoOpenOnboardingTour(stored: OnboardingTourState | null): boolean {
  return stored === null;
}

/** 序列化：JSON 字符串；写入失败由调用方（存储包装）吞掉。 */
export function serializeOnboardingTourState(state: OnboardingTourState): string {
  return JSON.stringify(state);
}

/**
 * 反序列化：坏数据返回 null（= 没看过，重新引导）。
 *
 * 兼容范围只限当前版本；状态/步骤/功能都做白名单校验，避免手改 localStorage 后界面崩。
 */
export function parseOnboardingTourState(raw: string | null | undefined): OnboardingTourState | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.version !== ONBOARDING_TOUR_STATE_VERSION) return null;
    const status = record.status;
    if (status !== 'in-progress' && status !== 'done' && status !== 'skipped') return null;
    const step: OnboardingStepId = isOnboardingStepId(record.step) ? record.step : 'features';
    const features = normalizeFeatureSelection(record.features);
    const updatedAt =
      typeof record.updatedAt === 'string' && record.updatedAt.trim() ? record.updatedAt : '';
    return {
      version: ONBOARDING_TOUR_STATE_VERSION,
      status,
      step,
      features,
      updatedAt
    };
  } catch {
    return null;
  }
}

function defaultTourStorage(): OnboardingTourStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** 读取本机引导状态；存储不可用或数据损坏时返回 null（当作没看过）。 */
export function readStoredOnboardingTourState(
  storage: OnboardingTourStorage | null = defaultTourStorage()
): OnboardingTourState | null {
  if (!storage) return null;
  try {
    return parseOnboardingTourState(storage.getItem(ONBOARDING_TOUR_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** 写本机引导状态；存储不可用时只保留当前会话（不抛错）。 */
export function writeStoredOnboardingTourState(
  state: OnboardingTourState,
  storage: OnboardingTourStorage | null = defaultTourStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(ONBOARDING_TOUR_STORAGE_KEY, serializeOnboardingTourState(state));
  } catch {
    // 本地存储不可用时不影响使用。
  }
}

/** 清除本机引导状态（帮助重开时用 restart 更稳，这里只供测试/排查）。 */
export function clearStoredOnboardingTourState(
  storage: OnboardingTourStorage | null = defaultTourStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(ONBOARDING_TOUR_STORAGE_KEY);
  } catch {
    // 忽略。
  }
}

/**
 * 本机识别方式下，已选语言包是否全部就绪的判断输入（纯函数便于测试）：
 * 非 local 方式（MinerU / 视觉模型）不依赖本机语言包，直接视为就绪。
 */
export function localOcrReady(
  mode: ParsingMode,
  selected: readonly string[],
  installed: readonly string[],
  fallbackLangs: readonly string[] = ['eng', 'chi_sim']
): boolean {
  if (mode !== 'local') return true;
  const langs = selected.length > 0 ? selected : fallbackLangs;
  if (langs.length === 0) return false;
  const installedSet = new Set(installed);
  return langs.every((code) => installedSet.has(code));
}
