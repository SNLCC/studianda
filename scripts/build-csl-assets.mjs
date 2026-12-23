/**
 * 把 vendor 的 CSL locale（XML）生成为 TS 字符串常量。
 * 本项目不内置引用样式；样式由用户导入，样式相关的 CSL_STYLES 保持为空。
 *
 * 为什么需要生成：core 用 esbuild 打包成单文件，XML 资源不能直接 import；
 * 生成成 TS 常量后，构建与 vitest 都只依赖普通 TS 模块。
 *
 * 用法：node scripts/build-csl-assets.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const assetsDir = path.join(root, 'packages', 'core', 'src', 'citation', 'assets');
const outFile = path.join(root, 'packages', 'core', 'src', 'citation', 'assets.generated.ts');
const manifest = JSON.parse(readFileSync(path.join(assetsDir, 'MANIFEST.json'), 'utf8'));
if (manifest.cslProject?.url !== 'https://citationstyles.org/' || !manifest.cslProject?.name) {
  throw new Error('[csl-assets] MANIFEST 缺少 CSL 项目署名/链接（上游 CC-BY-SA 归属要求）');
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const readAsset = (file) => {
  const bytes = readFileSync(path.join(assetsDir, file));
  return { xml: bytes.toString('utf8'), sha256: sha256(bytes) };
};

const styles = (manifest.styles ?? []).map((style) => {
  if (!Array.isArray(style.authors) || !Array.isArray(style.contributors)) {
    throw new Error(`[csl-assets] ${style.file} 必须分别记录 authors 与 contributors`);
  }
  const asset = readAsset(style.file);
  if (asset.sha256 !== style.sha256) {
    throw new Error(`[csl-assets] ${style.file} 的 sha256 与 MANIFEST 不一致：${asset.sha256}`);
  }
  return {
    id: style.id,
    title: style.title,
    citationFormat: style.citationFormat,
    noteStyle: style.noteStyle === true,
    defaultLocale: style.defaultLocale,
    source: style.source,
    repository: style.repository,
    commit: style.commit,
    upstreamPath: style.upstreamPath,
    upstreamUpdated: style.upstreamUpdated,
    modified: style.modified === true,
    authors: style.authors,
    contributors: style.contributors ?? [],
    sha256: asset.sha256,
    xml: asset.xml
  };
});

const locales = manifest.locales.map((locale) => {
  if (!Array.isArray(locale.translators) || locale.translators.length === 0) {
    throw new Error(`[csl-assets] ${locale.file} 缺少 translators 署名`);
  }
  const asset = readAsset(locale.file);
  if (asset.sha256 !== locale.sha256) {
    throw new Error(`[csl-assets] ${locale.file} 的 sha256 与 MANIFEST 不一致：${asset.sha256}`);
  }
  return {
    lang: locale.lang,
    source: locale.source,
    repository: locale.repository,
    commit: locale.commit,
    upstreamPath: locale.upstreamPath,
    upstreamUpdated: locale.upstreamUpdated,
    modified: locale.modified === true,
    translators: locale.translators ?? [],
    sha256: asset.sha256,
    xml: asset.xml
  };
});

const lines = [
  '// 本文件由 scripts/build-csl-assets.mjs 生成，勿手改。',
  '// 仅含 CSL locale；不内置引用样式。来源与许可见 assets/MANIFEST.json 与 legal/csl/README.md（CC-BY-SA 3.0）。',
  '',
  "export const CSL_STYLES = {",
  ...styles.map(
    (style) =>
      `  ${JSON.stringify(style.id)}: {\n` +
      `    title: ${JSON.stringify(style.title)},\n` +
      `    citationFormat: ${JSON.stringify(style.citationFormat)},\n` +
      `    noteStyle: ${style.noteStyle},\n` +
      `    defaultLocale: ${JSON.stringify(style.defaultLocale)},\n` +
      `    source: ${JSON.stringify(style.source)},\n` +
      `    repository: ${JSON.stringify(style.repository)},\n` +
      `    commit: ${JSON.stringify(style.commit)},\n` +
      `    upstreamPath: ${JSON.stringify(style.upstreamPath)},\n` +
      `    upstreamUpdated: ${JSON.stringify(style.upstreamUpdated)},\n` +
      `    modified: ${style.modified},\n` +
      `    authors: ${JSON.stringify(style.authors)},\n` +
      `    contributors: ${JSON.stringify(style.contributors)},\n` +
      `    sha256: ${JSON.stringify(style.sha256)},\n` +
      `    xml: ${JSON.stringify(style.xml)}\n` +
      `  },`
  ),
  '} as const;',
  '',
  'export const CSL_LOCALES = {',
  ...locales.map(
    (locale) =>
      `  ${JSON.stringify(locale.lang)}: {\n` +
      `    source: ${JSON.stringify(locale.source)},\n` +
      `    repository: ${JSON.stringify(locale.repository)},\n` +
      `    commit: ${JSON.stringify(locale.commit)},\n` +
      `    upstreamPath: ${JSON.stringify(locale.upstreamPath)},\n` +
      `    upstreamUpdated: ${JSON.stringify(locale.upstreamUpdated)},\n` +
      `    modified: ${locale.modified},\n` +
      `    translators: ${JSON.stringify(locale.translators)},\n` +
      `    sha256: ${JSON.stringify(locale.sha256)},\n` +
      `    xml: ${JSON.stringify(locale.xml)}\n` +
      `  },`
  ),
  '} as const;',
  ''
];

writeFileSync(outFile, lines.join('\n'), 'utf8');
console.log(
  `[csl-assets] 生成 ${path.relative(root, outFile)}：styles=${styles.length} locales=${locales.length}`
);
