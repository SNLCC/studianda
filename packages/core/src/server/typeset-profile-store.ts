import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  TypesetProfile,
  TypesetProfileRecord,
  TypesetProfileSummary
} from '@studianda/shared';

/**
 * 排版规格库：存在 Core 数据目录的 `typeset-profiles.json`。
 *
 * 与 `typeset-presets.json`（只存 10 个标量参数）的区别：规格是完整排版要求
 * （页面/样式/页眉页脚/封面字段 + 证据），agent 可以生成、用户可以在 P1 里应用。
 * 同名保存 = 覆盖（与预设一致），避免列表里堆重复项。
 */

const PROFILES_FILE = 'typeset-profiles.json';
const MAX_PROFILES = 50;

interface ProfilesFile {
  profiles: TypesetProfileRecord[];
}

function profilesPath(dataDir: string): string {
  return resolve(dataDir, PROFILES_FILE);
}

function isRecord(value: unknown): value is TypesetProfileRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<TypesetProfileRecord>;
  return (
    typeof record.id === 'string' &&
    typeof record.name === 'string' &&
    typeof record.createdAt === 'string' &&
    typeof record.updatedAt === 'string' &&
    !!record.profile &&
    typeof record.profile === 'object'
  );
}

export function readTypesetProfiles(dataDir: string): TypesetProfileRecord[] {
  try {
    const raw = JSON.parse(readFileSync(profilesPath(dataDir), 'utf8')) as Partial<ProfilesFile>;
    if (!Array.isArray(raw.profiles)) return [];
    return raw.profiles.filter(isRecord);
  } catch {
    return [];
  }
}

function writeTypesetProfiles(dataDir: string, profiles: TypesetProfileRecord[]): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(
    profilesPath(dataDir),
    JSON.stringify({ profiles }, null, 2) + '\n',
    'utf8'
  );
}

export function summarizeTypesetProfile(record: TypesetProfileRecord): TypesetProfileSummary {
  const profile = record.profile;
  const sections = profile.sections ?? [];
  const hasHeaders = sections.some(
    (section) => Object.keys(section.header ?? {}).length > 0
  );
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    headingLevels: (profile.styles?.headings ?? []).map((heading) => heading.level),
    sourceFileNames: (profile.sources ?? []).map((source) => source.fileName),
    warningCount: (profile.warnings ?? []).length,
    hasPageSetup: Object.keys(profile.page ?? {}).length > 0,
    hasHeaders,
    hasPageNumbers: sections.some((section) => !!section.pageNumber),
    ...(profile.styles?.body?.font?.sizeHalfPt !== undefined
      ? { bodySizeHalfPt: profile.styles.body.font.sizeHalfPt }
      : {})
  };
}

export function listTypesetProfiles(dataDir: string): TypesetProfileSummary[] {
  return readTypesetProfiles(dataDir)
    .map(summarizeTypesetProfile)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function getTypesetProfileRecord(
  dataDir: string,
  id: string
): TypesetProfileRecord | undefined {
  return readTypesetProfiles(dataDir).find((record) => record.id === id);
}

export interface SaveTypesetProfileInput {
  name: string;
  profile: TypesetProfile;
}

/**
 * 保存规格：同名覆盖（保留原 id 与 createdAt），否则新增。
 * 超过上限时丢最早更新的一条（与预设的 `slice(-MAX)` 行为一致）。
 */
export function saveTypesetProfile(
  dataDir: string,
  input: SaveTypesetProfileInput
): TypesetProfileRecord {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('规格名称不能为空');
  const profiles = readTypesetProfiles(dataDir);
  const now = new Date().toISOString();
  const existing = profiles.find((record) => record.name === name);
  const saved: TypesetProfileRecord = existing
    ? { ...existing, name, profile: input.profile, updatedAt: now }
    : {
        id: randomUUID(),
        name,
        createdAt: now,
        updatedAt: now,
        profile: input.profile
      };
  const next = existing
    ? profiles.map((record) => (record.id === saved.id ? saved : record))
    : [...profiles, saved];
  next.sort((left, right) => left.updatedAt.localeCompare(right.updatedAt));
  writeTypesetProfiles(dataDir, next.slice(-MAX_PROFILES));
  return saved;
}

export interface UpdateTypesetProfileInput {
  name?: string;
  profile?: TypesetProfile;
}

export function updateTypesetProfileRecord(
  dataDir: string,
  id: string,
  input: UpdateTypesetProfileInput
): TypesetProfileRecord | undefined {
  const profiles = readTypesetProfiles(dataDir);
  const existing = profiles.find((record) => record.id === id);
  if (!existing) return undefined;
  const now = new Date().toISOString();
  const nextName = input.name?.trim().slice(0, 80);
  const updated: TypesetProfileRecord = {
    ...existing,
    ...(nextName ? { name: nextName } : {}),
    ...(input.profile ? { profile: input.profile } : {}),
    updatedAt: now
  };
  writeTypesetProfiles(
    dataDir,
    profiles.map((record) => (record.id === id ? updated : record))
  );
  return updated;
}

export function deleteTypesetProfile(dataDir: string, id: string): boolean {
  const profiles = readTypesetProfiles(dataDir);
  const next = profiles.filter((record) => record.id !== id);
  if (next.length === profiles.length) return false;
  writeTypesetProfiles(dataDir, next);
  return true;
}
