/**
 * 题录责任者（Zotero / CSL 风格）。
 *
 * 一条题录不再只有一个 `author` 字符串，而是「角色 + 人名」的多值列表：
 * 作者、编辑、译者、贡献者、审稿人各自成组。引用样式按角色取
 * `author` / `editor` / `translator` 等 CSL 变量，参考文献表与正文引文
 * 才能按 Zotero 的方式正确渲染（例如「曹卫东译」只在有译者时出现）。
 *
 * 存储上 documents 仍保留 `author` 文本列做列表展示、搜索与查重的去规范化副
 * 本（由作者角色拼接），真源是 `creators_json`；旧库没有 creators 时按
 * `author` 文本回填，见 parseAuthorTextToCreators。
 */

/** 责任者角色；顺序即界面下拉顺序。 */
export type CreatorRole = 'author' | 'editor' | 'contributor' | 'reviewer' | 'translator';

export const CREATOR_ROLES: readonly CreatorRole[] = [
  'author',
  'editor',
  'contributor',
  'reviewer',
  'translator'
];

/** 角色中文名（界面直接使用，避免各处自造文案）。 */
export const CREATOR_ROLE_LABELS: Record<CreatorRole, string> = {
  author: '作者',
  editor: '编辑',
  contributor: '贡献者',
  reviewer: '审稿人',
  translator: '译者'
};

export interface DocumentCreator {
  /** 姓（西文 family）；中文名可放姓氏或全名。 */
  family: string;
  /** 名（西文 given）；中文名可留空。 */
  given?: string;
  /** 机构/团体名：有值时整条按字面名渲染，忽略 family/given。 */
  literal?: string;
  role: CreatorRole;
}

/** 角色是否为 CSL 可用的姓名变量名（供核心映射使用）。 */
export function creatorRoleToCslVariable(role: CreatorRole): 'author' | 'editor' | 'translator' | 'contributor' | 'reviewed-author' {
  switch (role) {
    case 'editor':
      return 'editor';
    case 'translator':
      return 'translator';
    case 'contributor':
      return 'contributor';
    case 'reviewer':
      return 'reviewed-author';
    default:
      return 'author';
  }
}

function isCjk(value: string): boolean {
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(value);
}

/** 一条责任者的展示名：机构名原样；中文「姓+名」；西文「名 姓」。 */
export function creatorDisplayName(creator: DocumentCreator): string {
  const literal = (creator.literal ?? '').trim();
  if (literal) return literal;
  const family = (creator.family ?? '').trim();
  const given = (creator.given ?? '').trim();
  if (!given) return family;
  if (!family) return given;
  return isCjk(family) || isCjk(given) ? `${family}${given}` : `${given} ${family}`;
}

/** 作者角色的展示文本（写回 documents.author；用顿号分隔，与旧格式一致）。 */
export function creatorsToAuthorText(creators: readonly DocumentCreator[]): string {
  return creators
    .filter((creator) => creator.role === 'author')
    .map(creatorDisplayName)
    .filter(Boolean)
    .join('、')
    .slice(0, 400);
}

/**
 * 旧版 `author` 文本 → 责任者列表（迁移与手工编辑 author 时使用）。
 *
 * 旧格式是「A、B」「A; B」「A, B」混用的自由文本，无法可靠拆成姓/名，
 * 因此整条按字面名保存：中文放 family（渲染与「张三」一致），含空格的西文
 * 名字整条作为 literal（避免把「Max Weber」拆成姓 Max / 名 Weber）。
 *
 * 系统不做任何基于内置表的姓名拆分：复姓（欧阳、司马…）与西文作者一样，
 * 由用户在「姓」「名」两个输入框里分别填写，排序与缩写都按用户填写的姓/名。
 */
export function parseAuthorTextToCreators(raw: string): DocumentCreator[] {
  const text = (raw ?? '').trim();
  if (!text) return [];
  const parts = text
    .split(/[;；、]/)
    .flatMap((part) => (isCjk(part) ? [part] : part.split(/\s*[,，]\s*/)))
    .map((part) => part.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const creators: DocumentCreator[] = [];
  for (const part of parts) {
    if (seen.has(part)) continue;
    seen.add(part);
    creators.push(
      /\s/.test(part)
        ? { literal: part, family: part, role: 'author' }
        : { family: part, role: 'author' }
    );
  }
  return creators;
}

/** 解析 Zotero creatorType 到本地角色；未识别的角色归入贡献者，不丢人。 */
export function creatorRoleOfZoteroType(type: string): CreatorRole {
  switch ((type ?? '').trim()) {
    case 'author':
    case 'bookAuthor':
      return 'author';
    case 'editor':
    case 'seriesEditor':
    case 'editorialDirector':
      return 'editor';
    case 'translator':
      return 'translator';
    case 'reviewedAuthor':
      return 'reviewer';
    default:
      return 'contributor';
  }
}

/**
 * 校验并规范化外部输入的责任者列表（服务端与界面共用）。
 *
 * - 只保留数组里合法的对象；family/literal 至少一个非空。
 * - 字符串裁剪到合理长度；角色不在枚举里按作者处理。
 * - 完全重复的条目去重（同一个角色同名只留一条）。
 */
export function normalizeCreators(value: unknown): DocumentCreator[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const creators: DocumentCreator[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const roleRaw = typeof record.role === 'string' ? record.role.trim() : '';
    const role = (CREATOR_ROLES as readonly string[]).includes(roleRaw)
      ? (roleRaw as CreatorRole)
      : 'author';
    const family = typeof record.family === 'string' ? record.family.trim().slice(0, 160) : '';
    const given = typeof record.given === 'string' ? record.given.trim().slice(0, 160) : '';
    const literal = typeof record.literal === 'string' ? record.literal.trim().slice(0, 240) : '';
    if (!family && !literal) continue;
    const key = `${role}\u0000${literal || `${family}\u0001${given}`}`;
    if (seen.has(key)) continue;
    seen.add(key);
    creators.push({
      family: family || literal,
      ...(given ? { given } : {}),
      ...(literal ? { literal } : {}),
      role
    });
  }
  return creators;
}

/** 读取库里的 creators_json；空/损坏时按旧 author 文本回填。 */
export function parseCreatorsJson(raw: string | undefined | null, fallbackAuthor = ''): DocumentCreator[] {
  const text = (raw ?? '').trim();
  if (text) {
    try {
      const parsed = JSON.parse(text) as unknown;
      const creators = normalizeCreators(parsed);
      if (creators.length > 0) return creators;
    } catch {
      // 坏数据按旧字段回填，不能因为一条脏 JSON 丢掉整份题录。
    }
  }
  return parseAuthorTextToCreators(fallbackAuthor);
}
