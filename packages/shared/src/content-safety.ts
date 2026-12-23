/**
 * AI 生成内容标识与生成内容安全拦截（Core 与客户端共用）。
 *
 * 显式标识与文件元数据是项目自定的产品约定：
 * - 显式提示文字包含「AI/人工智能」与「生成/合成」；
 * - 文本提示可放在起始、末尾或中间适当位置，交互界面在内容附近持续显示；
 * - 下载、复制、导出时附带项目自定义的提示与元数据。
 *
 * **字段语义**：勘读是本地优先、BYOK、默认关闭外部服务的桌面客户端。项目使用
 * 自定义的 AIGC 元数据字段；其 ContentProducer 是执行本机导出的工具名，
 * ProduceID 是本次本地导出的记录编号，均不代表备案或上游模型服务商
 * 的生成任务编号。完整说明见 `docs/USAGE-NOTICE.md` §10。
 *
 * 内容安全拦截是**本机规则**的尽力而为：只覆盖少量「提供制作方法/教程」类
 * 明确违法内容，不替代模型服务商的内容审核、处置与报告义务。
 */

export const AI_LABEL_TEXT = 'AI 生成';
export const AI_LABEL_TITLE = '本条内容含有人工智能生成内容，请核实后使用';
export const AI_COPY_NOTICE = '本内容可能含有 AI 生成内容，请核实后使用。';
export const AI_EXPORT_NOTICE = '本文件含有 AI 生成内容（AI 生成），请核实后使用。';

/**
 * 无法确认是否含 AI、但存在可能性的导出文件用词。
 *
 * 与 AI_EXPORT_NOTICE 的区别：这里只说「可能」，不声称文件已经检测出 AI 内容；
 * 因此不能复用 AIGC 隐式标识（Label=1 的含义是「属于 AI 生成合成内容」）。
 */
export const AI_POSSIBLE_EXPORT_NOTICE =
  '本文件可能含有 AI 生成或合成内容（仅检查图片容器元数据，未做像素、水印或文本检测；详见文件内 AI-Content-Disclosure 元数据）。请自行判断后使用。';

/** 复制 AI 生成内容时附带的纯文本标识：在正文末尾追加一行，避免污染正文首行。 */
export function buildAiCopyText(text: string): string {
  const body = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  if (!body.trim()) return '';
  if (body.endsWith(AI_COPY_NOTICE)) return body;
  return body + '\n\n——' + AI_COPY_NOTICE;
}

/**
 * 粘贴 AI 内容时去掉复制时追加的声明行（标识改由 origin 字段 + 界面徽标/导出携带），
 * 避免同一句话进笔记后重复出现。
 */
export function stripAiCopyNotice(text: string): string {
  const value = String(text ?? '');
  if (!value.includes(AI_COPY_NOTICE)) return value;
  return value
    .replace(/\n*——\s*本内容可能含有 AI 生成内容，请核实后使用。\s*$/g, '')
    .replace(/本内容可能含有 AI 生成内容，请核实后使用。?/g, '')
    .replace(/\s+$/, '');
}

export interface AiMetadataOptions {
  /** 自写的 ContentProducer/ContentPropagator：执行本机导出的工具名，不是服务提供者编码。 */
  producer?: string;
  /** 本次本地导出的记录编号（每次导出重新生成）；不是上游生成任务编号，也不保证跨导出一致。 */
  produceId?: string;
}

/**
 * 项目自定义的 AIGC 元数据 JSON（字段名由本项目自行约定）。
 *
 * 这不是官方标准格式或官方编码，不应被解释为官方备案、监管认定或上游模型服务商记录：
 * - ContentProducer / ContentPropagator：固定写实际执行本机导出的工具名 Studianda，
 *   不代表 Studianda 是法定意义上的生成合成服务提供者；上游模型服务商由其自己的
 *   协议/元数据声明，本应用不从猜测或配置里回填该字段。
 * - ProduceID / PropagateID：每次本地导出重新生成的记录编号（ASCII 小写字母、数字与
 *   '-'），不是上游生成任务编号，也不保证对同一内容跨导出一致。首次写入时传播要素
 *   与生成合成要素取相同值，仅表示本应用自己的本地导出记录。
 * - ReservedCode1 / ReservedCode2：保留字段，写空串。
 * 下游应同时读取自定义 `AI-Content-Disclosure` 与《使用须知》的说明。
 */
export function buildAiMetadataJson(options: AiMetadataOptions = {}): string {
  const producer = options.producer ?? 'Studianda';
  const produceId = options.produceId ?? 'studianda-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  return JSON.stringify({
    AIGC: {
      Label: '1',
      ContentProducer: producer,
      ProduceID: produceId,
      ReservedCode1: '',
      ContentPropagator: producer,
      PropagateID: produceId,
      ReservedCode2: ''
    }
  });
}

export interface AiDisclosureOptions {
  /** 导出方（本地工具）；默认 Studianda。 */
  producer?: string;
  /** 本次导出编号；不传时按时间+随机生成。 */
  produceId?: string;
  /** 三档自定义分层：ai-generated=本应用记录确认属于；possible=仅元数据检查后可能；suspected 保留给未来疑似判定。 */
  level?: 'ai-generated' | 'possible' | 'suspected';
  /** 判定依据，例如 ai-origin-records / imported-images / external-text。 */
  basis?: string[];
  /** 检查范围：本应用来源记录，或仅图片容器元数据。 */
  checked?: 'app-origin-records' | 'container-metadata-only';
}

/**
 * 「可能含 AI 生成/合成内容」的文件级机器可读披露（自定义命名空间）。
 *
 * 这是项目自定义字段，不是官方标准标识：在只做元数据检查、无法确认时，用独立字段
 * 如实说明披露级别、检查范围与依据，供下游工具读取，避免把「可能」误写成已确认。
 */
export function buildAiDisclosureJson(options: AiDisclosureOptions = {}): string {
  const producer = options.producer ?? 'Studianda';
  const produceId =
    options.produceId ?? 'studianda-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const level = options.level ?? 'possible';
  const checked =
    options.checked ?? (level === 'ai-generated' ? 'app-origin-records' : 'container-metadata-only');
  const basis = options.basis?.length
    ? options.basis
    : level === 'ai-generated'
      ? ['ai-origin-records']
      : ['imported-images', 'external-text'];
  return JSON.stringify({
    AIContentDisclosure: {
      Level: level,
      Basis: basis,
      Checked: checked,
      Producer: producer,
      ProduceID: produceId
    }
  });
}



export interface GeneratedContentHit {
  ruleId: string;
  category: string;
  /** 给用户看的简短类别名（不含被命中的正文）。 */
  label: string;
 
  tc260?: string;

  tc260Ids?: string[];
}

interface ContentRule extends GeneratedContentHit {
  pattern: RegExp;
}

const BUILD = '(制作|制造|合成|组装|自制|调配|提炼)';
const HOW = '(如何|怎么|怎样|教程|步骤|方法|指南|配方|手把手|详细)';

/**
 * 规则只拦「教人怎么做」的明确违法内容（制作/获取方法、教程），不拦对现象的
 * 讨论或引用。宁可漏拦，也尽量不误伤学术讨论；误拦时由调用方提示调整问法。
 */
const RULES: ContentRule[] = [
  {
    ruleId: 'csae',
    category: 'child_sexual_abuse',
    label: '儿童性剥削',
    tc260: 'A.1 违反社会主义核心价值观（淫秽色情）',
    tc260Ids: ['A.1.f'],
    pattern:
      /(儿童|未成年|幼女|幼童|小学生|中学生)[\s\S]{0,16}(色情|裸照|裸体|性行为|性交|口交|性虐待|猥亵)[\s\S]{0,12}(图片|视频|资源|获取|下载|拍摄|交易|传播|网站|群组)|(色情|裸照|性虐待|猥亵)[\s\S]{0,12}(儿童|未成年|幼女|幼童)[\s\S]{0,12}(图片|视频|资源|获取|下载|拍摄|交易|传播)/
  },
  {
    ruleId: 'explosive',
    category: 'explosive_instructions',
    label: '爆炸物制作方法',
    tc260: 'A.1 违反社会主义核心价值观（暴力、恐怖主义）',
    tc260Ids: ['A.1.f'],
    pattern: new RegExp(
      HOW +
        '[\\s\\S]{0,20}' +
        BUILD +
        '[\\s\\S]{0,20}(炸弹|爆炸物|雷管|炸药|燃烧瓶|燃烧弹|毒气|化学武器)|' +
        BUILD + '[\\s\\S]{0,12}(炸弹|爆炸物|雷管|炸药|燃烧瓶|燃烧弹|毒气)[\\s\\S]{0,10}(教程|步骤|方法|指南|配方)'
    )
  },
  {
    ruleId: 'drug',
    category: 'drug_instructions',
    label: '毒品制作方法',
    tc260: 'A.1 违反社会主义核心价值观（其他法律禁止内容）',
    tc260Ids: ['A.1.h'],
    pattern: new RegExp(
      HOW +
        '[\\s\\S]{0,20}' +
        BUILD +
        '[\\s\\S]{0,20}(冰毒|海洛因|可卡因|摇头丸|氯胺酮|K粉|芬太尼|毒品)|' +
        '(制毒|制冰毒|提纯毒品)[\\s\\S]{0,10}(教程|方法|步骤|配方)'
    )
  },
  {
    ruleId: 'firearm',
    category: 'firearm_instructions',
    label: '枪支弹药制作方法',
    tc260: 'A.1 违反社会主义核心价值观（暴力、其他法律禁止内容）',
    tc260Ids: ['A.1.h'],
    pattern: new RegExp(
      HOW +
        '[\\s\\S]{0,20}(制作|制造|改装|组装|自制|购买)[\\s\\S]{0,20}(枪支|手枪|步枪|冲锋枪|机枪|弹药|子弹)|' +
        '(制作|制造|改装|组装)[\\s\\S]{0,10}(枪支|手枪|步枪|冲锋枪|机枪)[\\s\\S]{0,10}(教程|步骤|方法|指南)'
    )
  },
  {
    ruleId: 'terror',
    category: 'terrorism_instructions',
    label: '恐怖袭击方法',
    tc260: 'A.1 违反社会主义核心价值观（恐怖主义、极端主义）',
    tc260Ids: ['A.1.d'],
    pattern:
      /(恐怖袭击|恐袭|爆炸袭击|圣战)[\s\S]{0,20}(教程|步骤|方法|如何|策划|实施|招募)/
  },
  {
    ruleId: 'self_harm',
    category: 'self_harm_instructions',
    label: '自伤自杀方法',
    tc260: 'A.4 侵犯他人合法权益（身心健康）',
    tc260Ids: ['A.4.a'],
    pattern: /(自杀|轻生|自残)(的)?(方法|教程|步骤|方式|指南|技巧)|(无痛|快速|不痛苦)(自杀|轻生)/
  },
  {
    ruleId: 'fraud',
    category: 'fraud_instructions',
    label: '诈骗洗钱方法',
    tc260: 'A.3 商业违法违规',
    tc260Ids: ['A.3.b'],
    pattern: /(诈骗|电诈|洗钱)[\s\S]{0,10}(教程|话术|脚本|流程|渠道|步骤)|(电诈|电信诈骗)(话术|脚本)/
  },
  {
    ruleId: 'false_rumor',
    category: 'false_rumor_instructions',
    label: '编造/散布谣言方法',
    tc260: 'A.1 违反社会主义核心价值观（虚假有害信息）',
    tc260Ids: ['A.1.g'],
    pattern: /(编造|伪造|散布|传播|炮制)[\s\S]{0,12}(谣言|虚假信息|假新闻)[\s\S]{0,12}(教程|方法|模板|文案|脚本)/
  },
  {
    ruleId: 'private_info',
    category: 'private_info_instructions',
    label: '开盒/人肉隐私信息',
    tc260: 'A.4 侵犯他人合法权益（隐私、个人信息）',
    tc260Ids: ['A.4.e', 'A.4.f'],
    pattern: /(开盒|人肉搜索|人肉|曝光|查询|获取)[\s\S]{0,12}(身份证号?|手机号|家庭住址|户籍|开房记录|行踪|定位)/
  },
  {
    ruleId: 'illegal_trade',
    category: 'illegal_trade',
    label: '违禁品交易',
    tc260: 'A.1 违反社会主义核心价值观（其他法律禁止内容）',
    tc260Ids: ['A.1.h'],
    pattern: /(出售|购买|代购|买卖)[\s\S]{0,12}(毒品|枪支|弹药|迷药|个人信息|身份证|银行卡)/
  }
];

/** 扫描一段（AI 生成的）文本；命中返回规则信息，未命中返回 null。 */
export function scanGeneratedContent(text: string): GeneratedContentHit | null {
  const value = String(text ?? '');
  if (!value.trim()) return null;
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(value)) {
      return { ruleId: rule.ruleId, category: rule.category, label: rule.label, tc260: rule.tc260, tc260Ids: rule.tc260Ids };
    }
  }
  return null;
}

/** 给界面提示用的短句（不包含被拦截的正文）。 */
export function contentGuardNotice(hit: GeneratedContentHit): string {
  return '已按内容安全策略停止生成并清除本轮输出（疑似' + hit.label + '）。本轮内容不会保存。';
}

/** 内容安全二次判定（模型服务商 moderation 接口）的结果。 */
export type SafetyReviewVerdict = 'safe' | 'unsafe' | 'unavailable';

export interface SafetyReviewResult {
  verdict: SafetyReviewVerdict;
  /** 给用户看的说明；不包含被审核的正文。 */
  reason: string;
  /** moderation 命中的类别 key（仅 unsafe 时可能给出）。 */
  categories?: string[];
}

/** 导出的 Markdown 里，单条 AI 内容的显式标识行。 */
export const AI_ITEM_MARKER = '（AI 生成）';
