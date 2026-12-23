/**
 * 新手引导：选功能 → 只配缺的 → 试一下。
 *
 * 出现在「使用须知 + 年龄确认」硬门禁之后，可跳过、可稍后继续，不改变门禁顺序。
 * 三步的选择与完成状态由父组件 `StudiandaApp` 持久化（`onboarding-tour-state.ts`），
 * 本组件只渲染当前状态并读取本机设置（模型目录 / 解析配置 / OCR 语言包），
 * 不联网、不发任何外部请求。
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type { DocumentSummary } from '@studianda/shared';
import { BrandMark, onHostKeyDown } from '@studianda/ui';
import type { RuntimeAdapter } from './runtime.js';
import {
  ONBOARDING_FEATURES,
  ONBOARDING_TOUR_STEPS,
  completeOnboardingTour,
  isAllFeaturesSelected,
  nextOnboardingStep,
  onboardingStepIndex,
  previousOnboardingStep,
  resolvePrepItems,
  selectAllFeatures,
  clearFeatureSelection,
  setOnboardingTourFeatures,
  setOnboardingTourStep,
  skipOnboardingTour,
  summarizePrepItems,
  toggleFeatureSelection,
  type OnboardingFeatureId,
  type OnboardingPrepItem,
  type OnboardingPrepStatus,
  type OnboardingReadiness,
  type OnboardingSettingsTarget,
  type OnboardingStepId,
  type OnboardingTourState
} from './onboarding-tour-state.js';

/** 本机识别方式下的默认语言（与设置页「本机 OCR 语言包」默认一致）。 */
const DEFAULT_LOCAL_OCR_LANGS = ['eng', 'chi_sim'] as const;

/** 展示准备项状态的中文口径。 */
const PREP_STATUS_LABELS: Record<OnboardingPrepStatus, string> = {
  ready: '已就绪',
  missing: '待配置',
  unknown: '去设置确认'
};

export interface OnboardingTourProps {
  api: Pick<ApiClient, 'getParsingConfig' | 'getOcrLanguages'>;
  adapter: Pick<RuntimeAdapter, 'getModelCatalog'>;
  /** 文献库列表：第三步可直接打开已有文献。 */
  documents: readonly DocumentSummary[];
  state: OnboardingTourState;
  /** 每次步骤/选择变化都回传，父组件负责写 localStorage。 */
  onChange(next: OnboardingTourState): void;
  /** 关闭弹层（状态已由 onChange 保存；稍后继续 = 直接关闭）。 */
  onClose(): void;
  /** 打开设置页；`target` 表示要去的分区，便于调用方定位。 */
  /** 打开设置页并直达对应分区（关闭设置后回到当前步骤）。 */
  onOpenSettings(target: OnboardingSettingsTarget): void;
  /** 复用主界面的导入入口。 */
  onImport(): void;
  /** 打开一篇已有文献。 */
  onOpenDocument(document: DocumentSummary): void;
}

/**
 * 读取本机准备状态（全部为本地调用：宿主 IPC + 本机 Core 接口）。
 *
 * 读不到的来源标记为 unknown，由界面提示「去设置确认」，不猜测成缺失。
 */
async function readOnboardingReadiness(
  api: Pick<ApiClient, 'getParsingConfig' | 'getOcrLanguages'>,
  adapter: Pick<RuntimeAdapter, 'getModelCatalog'>
): Promise<OnboardingReadiness> {
  const readiness: OnboardingReadiness = {
    modelsKnown: false,
    chatModelReady: false,
    translationModelReady: false,
    ocrKnown: false,
    ocrLanguageReady: false
  };
  if (adapter.getModelCatalog) {
    try {
      const result = await adapter.getModelCatalog();
      if (result.ok && result.catalog) {
        readiness.modelsKnown = true;
        readiness.chatModelReady = Boolean(result.catalog.bindings.chat);
        readiness.translationModelReady = Boolean(result.catalog.bindings.translation);
      }
    } catch {
      // 读取失败按「未知」处理，界面提示去设置确认。
    }
  }
  try {
    const [parsing, ocr] = await Promise.all([
      api.getParsingConfig(),
      api.getOcrLanguages()
    ]);
    if (parsing.mode !== 'local') {
      // MinerU / 视觉识别不依赖本机语言包。
      readiness.ocrKnown = true;
      readiness.ocrLanguageReady = true;
    } else if (ocr.packs.length > 0) {
      const selected = ocr.selected.length > 0 ? ocr.selected : [...DEFAULT_LOCAL_OCR_LANGS];
      const installed = new Set(
        ocr.packs.filter((pack) => pack.installed).map((pack) => pack.code)
      );
      readiness.ocrKnown = true;
      readiness.ocrLanguageReady = selected.every((code) => installed.has(code));
    }
  } catch {
    // 读取失败按「未知」处理。
  }
  return readiness;
}

/** 「去设置」按钮文案：让用户在跳转前就知道该去哪个分区。 */
function settingsButtonLabel(target: OnboardingSettingsTarget): string {
  return target === 'models' ? '去设置 · 模型服务' : '去设置 · PDF 与文字识别';
}

function featureHint(id: OnboardingFeatureId): string {
  return ONBOARDING_FEATURES.find((feature) => feature.id === id)?.hint ?? '';
}

function featureLabel(id: OnboardingFeatureId): string {
  return ONBOARDING_FEATURES.find((feature) => feature.id === id)?.label ?? id;
}

/** 第三步「下一步提示」：按所选功能给一句可执行的动作说明。 */
function nextStepHint(id: OnboardingFeatureId): string {
  switch (id) {
    case 'annotate':
      return '打开文献后选中文字即可添加批注；右侧「阅读伙伴」可切换批注 / 笔记 / 参考 / 被引用。';
    case 'translate':
      return '在阅读页顶部点「翻译」；首次会让你确认目标语言，然后按页生成译文。';
    case 'qa':
      return '在「研究助手」或阅读伙伴的问答里提问；回答里的引用可以点回原文对应位置。';
  }
}

export function OnboardingTour({
  api,
  adapter,
  documents,
  state,
  onChange,
  onClose,
  onOpenSettings,
  onImport,
  onOpenDocument
}: OnboardingTourProps): JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [readiness, setReadiness] = useState<OnboardingReadiness | null>(null);
  const [readinessFailed, setReadinessFailed] = useState(false);

  const stepIndex = onboardingStepIndex(state.step);
  const allSelected = isAllFeaturesSelected(state.features);

  // 只在「准备」这一步读取本机设置；读取失败按未知处理，不阻塞引导。
  useEffect(() => {
    if (state.step !== 'prepare' || readiness !== null) return undefined;
    let disposed = false;
    void readOnboardingReadiness(api, adapter)
      .then((next) => {
        if (!disposed) setReadiness(next);
      })
      .catch(() => {
        if (disposed) return;
        setReadinessFailed(true);
        setReadiness({
          modelsKnown: false,
          chatModelReady: false,
          translationModelReady: false,
          ocrKnown: false,
          ocrLanguageReady: false
        });
      });
    return () => {
      disposed = true;
    };
  }, [api, adapter, state.step, readiness]);

  // 步骤切换后把焦点放到本步主操作上；全局 useDialogFocusTrap 负责 Tab 循环与关闭后还原。
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const root = dialogRef.current;
      const primary = root?.querySelector<HTMLElement>('[data-tour-primary="true"]');
      (primary ?? root)?.focus?.();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [state.step]);

  // Esc = 稍后继续（保存当前进度后关闭），不当作完成。
  // 用捕获阶段先于阅读器/设置的全局快捷键处理，避免弹层下层同时响应 Esc。
  useEffect(
    () =>
      onHostKeyDown((event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }, true),
    [onClose]
  );

  const goStep = (step: OnboardingStepId): void => {
    onChange(setOnboardingTourStep(state, step));
  };
  const updateFeatures = (features: readonly OnboardingFeatureId[]): void => {
    onChange(setOnboardingTourFeatures(state, features));
  };
  const finish = (): void => {
    onChange(completeOnboardingTour(state));
    onClose();
  };
  const skip = (): void => {
    onChange(skipOnboardingTour(state));
    onClose();
  };

  const prepItems: OnboardingPrepItem[] = readiness
    ? resolvePrepItems(state.features, readiness)
    : [];
  const prepSummary = summarizePrepItems(prepItems);
  // 第三步只列能直接打开的已有文献（缺附件的留到主界面重新连接，避免点开空阅读器）。
  const openableDocuments = documents
    .filter((document) => !document.missing_file)
    .slice(0, 3);

  const updateFeaturesAndContinue = (features: readonly OnboardingFeatureId[]): void => {
    const next = setOnboardingTourFeatures(state, features);
    onChange(setOnboardingTourStep(next, 'prepare'));
  };

  const title = state.step === 'features' ? '我要做什么' : state.step === 'prepare' ? '准备一下' : '试一下';

  return (
    <div className="kr-onboarding-tour-backdrop" role="presentation">
      <div
        className="kr-onboarding-tour"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kr-onboarding-tour-title"
        ref={dialogRef}
        tabIndex={-1}
      >
        <header className="kr-onboarding-tour__head">
          <span className="kr-onboarding-tour__mark" aria-hidden="true">
            <BrandMark size={42} />
          </span>
          <div className="kr-onboarding-tour__head-main">
            <span className="kr-onboarding-tour__eyebrow">新手引导 · {stepIndex + 1}/3</span>
            <h2 id="kr-onboarding-tour-title">{title}</h2>
          </div>
          <button
            type="button"
            className="kr-onboarding-tour__close"
            aria-label="稍后继续（关闭新手引导）"
            title="稍后继续：保存进度，下次从帮助里继续"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <ol className="kr-onboarding-tour__steps" aria-label="新手引导进度">
          {ONBOARDING_TOUR_STEPS.map((step, index) => {
            const current = step.id === state.step;
            return (
              <li
                key={step.id}
                aria-current={current ? 'step' : undefined}
                data-state={index < stepIndex ? 'done' : current ? 'current' : 'upcoming'}
              >
                <span className="kr-onboarding-tour__step-num" aria-hidden="true">
                  {index + 1}
                </span>
                <span>{step.label}</span>
              </li>
            );
          })}
        </ol>

        <div className="kr-onboarding-tour__body">
          {state.step === 'features' ? (
            <section aria-labelledby="kr-onboarding-tour-features">
              <p className="kr-onboarding-tour__lead" id="kr-onboarding-tour-features">
                先选你打算用勘读做什么。这只决定下一步列出哪些准备项，之后随时能在设置里改。
              </p>
              <div className="kr-onboarding-tour__features">
                <label className="kr-onboarding-tour__feature kr-onboarding-tour__feature--all">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() =>
                      updateFeatures(
                        allSelected ? clearFeatureSelection() : selectAllFeatures()
                      )
                    }
                  />
                  <span className="kr-onboarding-tour__check" aria-hidden="true" />
                  <span className="kr-onboarding-tour__feature-text">
                    <strong>全部</strong>
                    <span>三种功能都要用（默认）</span>
                  </span>
                </label>
                {ONBOARDING_FEATURES.map((feature) => (
                  <label className="kr-onboarding-tour__feature" key={feature.id}>
                    <input
                      type="checkbox"
                      checked={state.features.includes(feature.id)}
                      onChange={() =>
                        updateFeatures(toggleFeatureSelection(state.features, feature.id))
                      }
                    />
                    <span className="kr-onboarding-tour__check" aria-hidden="true" />
                    <span className="kr-onboarding-tour__feature-text">
                      <strong>{feature.label}</strong>
                      <span>{feature.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              {state.features.length === 0 ? (
                <p className="kr-onboarding-tour__hint" role="status">
                  至少选择一项功能；也可以点「全部」一键勾选。
                </p>
              ) : null}
            </section>
          ) : null}

          {state.step === 'prepare' ? (
            <section aria-labelledby="kr-onboarding-tour-prepare">
              <p className="kr-onboarding-tour__lead" id="kr-onboarding-tour-prepare">
                只列出你选中功能会用到的准备项；已就绪的不必再配，缺的可以现在去设置，也可以跳过。
              </p>
              {readiness === null ? (
                <p className="kr-onboarding-tour__hint" role="status">
                  正在读取本机设置…
                </p>
              ) : prepItems.length === 0 ? (
                <p className="kr-onboarding-tour__hint" role="status">
                  没有需要准备的项目：这些功能在当前设置下可以直接用。
                </p>
              ) : (
                <>
                  <p className="kr-onboarding-tour__summary" role="status">
                    {prepSummary.missing === 0 && prepSummary.unknown === 0
                      ? `已就绪 ${prepSummary.ready}/${prepSummary.total} 项，可以继续。`
                      : `已就绪 ${prepSummary.ready}/${prepSummary.total} 项，还差 ${prepSummary.missing} 项${
                          prepSummary.unknown > 0 ? `、${prepSummary.unknown} 项待确认` : ''
                        }（可跳过，之后在设置里补）。`}
                  </p>
                  <ul className="kr-onboarding-tour__prep-list">
                    {prepItems.map((item) => (
                      <li
                        className="kr-onboarding-tour__prep"
                        data-status={item.status}
                        key={item.id}
                      >
                        <div className="kr-onboarding-tour__prep-main">
                          <div className="kr-onboarding-tour__prep-title">
                            <strong>{item.title}</strong>
                            <span className="kr-onboarding-tour__status" data-status={item.status}>
                              {PREP_STATUS_LABELS[item.status]}
                            </span>
                          </div>
                          <p>{item.hint}</p>
                        </div>
                        <button
                          type="button"
                          className="kr-onboarding-tour__prep-action"
                          onClick={() => onOpenSettings(item.settingsTarget)}
                        >
                          {settingsButtonLabel(item.settingsTarget)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {readinessFailed ? (
                <p className="kr-onboarding-tour__hint" role="status">
                  有一部分本机设置没读出来，可以去设置页确认；不读也不影响继续。
                </p>
              ) : null}
              {readiness !== null && readinessFailed ? (
                <button
                  type="button"
                  className="kr-onboarding-tour__retry"
                  onClick={() => {
                    setReadinessFailed(false);
                    setReadiness(null);
                  }}
                >
                  重新读取本机设置
                </button>
              ) : null}
            </section>
          ) : null}

          {state.step === 'try' ? (
            <section aria-labelledby="kr-onboarding-tour-try">
              <p className="kr-onboarding-tour__lead" id="kr-onboarding-tour-try">
                最后一步：导入一篇 PDF，或打开已有文献，看看实际效果。
              </p>
              <div className="kr-onboarding-tour__try-actions">
                <button
                  type="button"
                  className="kr-primary"
                  onClick={() => {
                    finish();
                    onImport();
                  }}
                >
                  导入一篇 PDF
                </button>
                <span className="kr-onboarding-tour__hint">文本层 PDF 导入后可直接检索与阅读。</span>
              </div>
              {openableDocuments.length > 0 ? (
                <div className="kr-onboarding-tour__existing">
                  <p className="kr-onboarding-tour__existing-title">或打开已有文献</p>
                  <ul>
                    {openableDocuments.map((document) => (
                      <li key={document.id}>
                        <button
                          type="button"
                          onClick={() => {
                            finish();
                            onOpenDocument(document);
                          }}
                        >
                          <span className="kr-onboarding-tour__doc-name">{document.name}</span>
                          <span className="kr-onboarding-tour__doc-meta">
                            {document.currentPage > 1
                              ? `上次读到第 ${document.currentPage} 页`
                              : `共 ${document.pages} 页`}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="kr-onboarding-tour__next">
                <p className="kr-onboarding-tour__next-title">接下来可以</p>
                <ul>
                  {state.features.map((id) => (
                    <li key={id}>
                      <strong>{featureLabel(id)}</strong>
                      <span>{nextStepHint(id)}</span>
                    </li>
                  ))}
                  {state.features.length === 0 ? (
                    <li>
                      <span>你没有勾选功能，可从帮助里重新打开引导再选。</span>
                    </li>
                  ) : null}
                </ul>
                <details className="kr-onboarding-tour__feature-detail">
                  <summary>功能说明</summary>
                  <ul>
                    {ONBOARDING_FEATURES.map((feature) => (
                      <li key={feature.id}>
                        <strong>{feature.label}</strong>
                        <span>{featureHint(feature.id)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            </section>
          ) : null}
        </div>

        <footer className="kr-onboarding-tour__foot">
          <div className="kr-onboarding-tour__foot-left">
            <button type="button" className="kr-ghost" onClick={onClose}>
              稍后继续
            </button>
            <button type="button" className="kr-ghost" onClick={skip}>
              跳过引导（不再自动提示）
            </button>
          </div>
          <div className="kr-onboarding-tour__foot-main">
            {stepIndex > 0 ? (
              <button
                type="button"
                onClick={() => {
                  const previous = previousOnboardingStep(state.step);
                  if (previous) goStep(previous);
                }}
              >
                上一步
              </button>
            ) : null}
            {state.step === 'features' ? (
              <button
                type="button"
                className="kr-primary"
                data-tour-primary="true"
                disabled={state.features.length === 0}
                onClick={() => updateFeaturesAndContinue(state.features)}
              >
                下一步：准备清单
              </button>
            ) : state.step === 'prepare' ? (
              <button
                type="button"
                className="kr-primary"
                data-tour-primary="true"
                onClick={() => {
                  const next = nextOnboardingStep('prepare');
                  if (next) goStep(next);
                }}
              >
                下一步：试一下
              </button>
            ) : (
              <button
                type="button"
                className="kr-primary"
                data-tour-primary="true"
                onClick={finish}
              >
                完成，开始使用
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}