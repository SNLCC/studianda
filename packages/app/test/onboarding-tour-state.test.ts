import { describe, expect, it } from 'vitest';
import {
  ONBOARDING_TOUR_STORAGE_KEY,
  clearFeatureSelection,
  clearStoredOnboardingTourState,
  completeOnboardingTour,
  createOnboardingTourState,
  defaultFeatureSelection,
  isAllFeaturesSelected,
  localOcrReady,
  nextOnboardingStep,
  onboardingStepIndex,
  parseOnboardingTourState,
  previousOnboardingStep,
  readStoredOnboardingTourState,
  resolvePrepItems,
  restartOnboardingTour,
  selectAllFeatures,
  serializeOnboardingTourState,
  setOnboardingTourFeatures,
  setOnboardingTourStep,
  shouldAutoOpenOnboardingTour,
  skipOnboardingTour,
  summarizePrepItems,
  toggleFeatureSelection,
  writeStoredOnboardingTourState,
  type OnboardingReadiness,
  type OnboardingTourStorage
} from '../src/onboarding-tour-state.js';

const NOW = '2026-12-06T03:30:00.000Z';

function allReady(): OnboardingReadiness {
  return {
    modelsKnown: true,
    chatModelReady: true,
    translationModelReady: true,
    ocrKnown: true,
    ocrLanguageReady: true
  };
}

function allMissing(): OnboardingReadiness {
  return {
    modelsKnown: true,
    chatModelReady: false,
    translationModelReady: false,
    ocrKnown: true,
    ocrLanguageReady: false
  };
}

function unknownReadiness(): OnboardingReadiness {
  return {
    modelsKnown: false,
    chatModelReady: false,
    translationModelReady: false,
    ocrKnown: false,
    ocrLanguageReady: false
  };
}

/** 单测用的最小 localStorage 替身（不依赖 jsdom）。 */
class FakeStorage implements OnboardingTourStorage {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe('功能多选', () => {
  it('默认全选三项，勾选「全部」即三项都在', () => {
    expect(defaultFeatureSelection()).toEqual(['annotate', 'translate', 'qa']);
    expect(isAllFeaturesSelected(defaultFeatureSelection())).toBe(true);
    expect(selectAllFeatures()).toEqual(defaultFeatureSelection());
  });

  it('切换单个功能按界面顺序去重保存', () => {
    expect(toggleFeatureSelection([], 'qa')).toEqual(['qa']);
    expect(toggleFeatureSelection(['qa'], 'annotate')).toEqual(['annotate', 'qa']);
    expect(toggleFeatureSelection(['annotate', 'translate'], 'annotate')).toEqual(['translate']);
    expect(clearFeatureSelection()).toEqual([]);
    expect(isAllFeaturesSelected([])).toBe(false);
  });

  it('未知值与重复值在规范化时丢弃', () => {
    // 通过 setOnboardingTourFeatures 间接覆盖规范化。
    const state = createOnboardingTourState(NOW);
    const next = setOnboardingTourFeatures(state, [
      'qa',
      'qa',
      'unknown' as never,
      'translate'
    ] as never);
    expect(next.features).toEqual(['translate', 'qa']);
  });
});

describe('准备项筛选', () => {
  it('只列所选功能对应的准备项', () => {
    expect(resolvePrepItems(['annotate'], allReady()).map((item) => item.id)).toEqual([
      'ocr-pack'
    ]);
    expect(resolvePrepItems(['translate'], allReady()).map((item) => item.id)).toEqual([
      'translation-model'
    ]);
    expect(resolvePrepItems(['qa'], allReady()).map((item) => item.id)).toEqual(['chat-model']);
    expect(resolvePrepItems(defaultFeatureSelection(), allReady()).map((item) => item.id)).toEqual([
      'ocr-pack',
      'translation-model',
      'chat-model'
    ]);
    expect(resolvePrepItems([], allReady())).toEqual([]);
  });

  it('已就绪与待配置如实标注，并给出对应设置分区', () => {
    const [ocr, translation, chat] = resolvePrepItems(defaultFeatureSelection(), allMissing());
    expect(ocr).toMatchObject({
      id: 'ocr-pack',
      status: 'missing',
      settingsTarget: 'ocr'
    });
    expect(translation).toMatchObject({
      id: 'translation-model',
      status: 'missing',
      settingsTarget: 'models'
    });
    expect(chat).toMatchObject({ id: 'chat-model', status: 'missing', settingsTarget: 'models' });

    for (const item of resolvePrepItems(defaultFeatureSelection(), allReady())) {
      expect(item.status).toBe('ready');
    }
  });

  it('读不到本机设置时标记为 unknown，不误报为缺失', () => {
    const items = resolvePrepItems(defaultFeatureSelection(), unknownReadiness());
    expect(items.map((item) => item.status)).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('汇总数量与状态一致', () => {
    const mixed: OnboardingReadiness = {
      modelsKnown: true,
      chatModelReady: true,
      translationModelReady: false,
      ocrKnown: false,
      ocrLanguageReady: false
    };
    expect(summarizePrepItems(resolvePrepItems(defaultFeatureSelection(), mixed))).toEqual({
      total: 3,
      ready: 1,
      missing: 1,
      unknown: 1
    });
    expect(summarizePrepItems([])).toEqual({ total: 0, ready: 0, missing: 0, unknown: 0 });
  });
});

describe('步骤推进', () => {
  it('三步顺序与序号固定', () => {
    expect(onboardingStepIndex('features')).toBe(0);
    expect(onboardingStepIndex('prepare')).toBe(1);
    expect(onboardingStepIndex('try')).toBe(2);
    expect(nextOnboardingStep('features')).toBe('prepare');
    expect(nextOnboardingStep('try')).toBeNull();
    expect(previousOnboardingStep('features')).toBeNull();
    expect(previousOnboardingStep('try')).toBe('prepare');
  });

  it('切换步骤保留功能选择；完成/跳过不再自动弹出', () => {
    const created = createOnboardingTourState(NOW);
    expect(created.status).toBe('in-progress');
    expect(created.step).toBe('features');
    expect(created.features).toEqual(defaultFeatureSelection());

    const prepare = setOnboardingTourStep(created, 'prepare', NOW);
    expect(prepare.step).toBe('prepare');
    expect(prepare.features).toEqual(defaultFeatureSelection());

    const done = completeOnboardingTour(prepare, NOW);
    expect(done.status).toBe('done');
    expect(done.step).toBe('prepare');

    expect(skipOnboardingTour(prepare, NOW).status).toBe('skipped');
    expect(shouldAutoOpenOnboardingTour(null)).toBe(true);
    expect(shouldAutoOpenOnboardingTour(created)).toBe(false);
    expect(shouldAutoOpenOnboardingTour(done)).toBe(false);
  });

  it('帮助重开：进行中的续上，已结束的重新开始', () => {
    const inProgress = setOnboardingTourStep(createOnboardingTourState(NOW), 'try', NOW);
    const resumed = restartOnboardingTour(inProgress, '2026-12-07T00:00:00.000Z');
    expect(resumed.step).toBe('try');
    expect(resumed.status).toBe('in-progress');

    const restarted = restartOnboardingTour(completeOnboardingTour(inProgress, NOW), NOW);
    expect(restarted.step).toBe('features');
    expect(restarted.status).toBe('in-progress');
    expect(restarted.features).toEqual(defaultFeatureSelection());
    expect(restartOnboardingTour(null, NOW)).toEqual(createOnboardingTourState(NOW));
  });
});

describe('持久化', () => {
  it('序列化后能原样解析', () => {
    const state = setOnboardingTourFeatures(
      setOnboardingTourStep(createOnboardingTourState(NOW), 'prepare', NOW),
      ['translate', 'qa'],
      NOW
    );
    expect(parseOnboardingTourState(serializeOnboardingTourState(state))).toEqual(state);
  });

  it('坏数据/旧版本/非法状态一律当作没看过', () => {
    expect(parseOnboardingTourState(null)).toBeNull();
    expect(parseOnboardingTourState('')).toBeNull();
    expect(parseOnboardingTourState('not-json')).toBeNull();
    expect(parseOnboardingTourState('[]')).toBeNull();
    expect(parseOnboardingTourState('"done"')).toBeNull();
    expect(parseOnboardingTourState(JSON.stringify({ version: 0, status: 'done' }))).toBeNull();
    expect(parseOnboardingTourState(JSON.stringify({ version: 1, status: 'weird' }))).toBeNull();
  });

  it('手改坏字段时回落到安全值：未知步骤回第一步、未知功能被丢弃', () => {
    const parsed = parseOnboardingTourState(
      JSON.stringify({
        version: 1,
        status: 'in-progress',
        step: 'nope',
        features: ['qa', 'hack', 42],
        updatedAt: '   '
      })
    );
    expect(parsed).toEqual({
      version: 1,
      status: 'in-progress',
      step: 'features',
      features: ['qa'],
      updatedAt: ''
    });
  });

  it('读写 localStorage 替身并支持清除', () => {
    const storage = new FakeStorage();
    expect(readStoredOnboardingTourState(storage)).toBeNull();

    const state = setOnboardingTourStep(createOnboardingTourState(NOW), 'try', NOW);
    writeStoredOnboardingTourState(state, storage);
    expect(storage.getItem(ONBOARDING_TOUR_STORAGE_KEY)).toBeTruthy();
    expect(readStoredOnboardingTourState(storage)).toEqual(state);

    clearStoredOnboardingTourState(storage);
    expect(readStoredOnboardingTourState(storage)).toBeNull();
    expect(shouldAutoOpenOnboardingTour(readStoredOnboardingTourState(storage))).toBe(true);
  });

  it('存储抛错时静默降级，不影响引导', () => {
    const broken: OnboardingTourStorage = {
      getItem() {
        throw new Error('no storage');
      },
      setItem() {
        throw new Error('no storage');
      },
      removeItem() {
        throw new Error('no storage');
      }
    };
    expect(readStoredOnboardingTourState(broken)).toBeNull();
    expect(() =>
      writeStoredOnboardingTourState(createOnboardingTourState(NOW), broken)
    ).not.toThrow();
    expect(() => clearStoredOnboardingTourState(broken)).not.toThrow();
  });
});

describe('本机 OCR 就绪判断', () => {
  it('非本机识别方式不依赖语言包', () => {
    expect(localOcrReady('mineru_online', [], [])).toBe(true);
    expect(localOcrReady('provider_vision', ['eng'], [])).toBe(true);
  });

  it('本机识别要求已选语言包全部安装，缺省回落到中英文', () => {
    expect(localOcrReady('local', ['eng', 'chi_sim'], ['eng', 'chi_sim'])).toBe(true);
    expect(localOcrReady('local', ['eng', 'chi_sim'], ['eng'])).toBe(false);
    expect(localOcrReady('local', [], ['eng', 'chi_sim'])).toBe(true);
    expect(localOcrReady('local', [], ['eng'])).toBe(false);
    expect(localOcrReady('local', [], [], [])).toBe(false);
  });
});
