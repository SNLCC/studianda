/**
 * Phase 5.2：回答契约固定样例核验。
 *
 * 用法：node scripts/eval-answer-contract.mjs [--json] [--fixture <path>]
 * 不调用模型；默认输入 scripts/eval/fixtures/answer-contract.json（合成样例）。
 * 本地真实模型回归可把脱敏/授权的回答样本放在 dev-notes（gitignored）并用 --fixture 指向它；
 * 仓库内只保存合成 fixture，不把真实论文内容或密钥放进 scripts/eval/fixtures。
 * 有任一 case 与预期不符时退出码 1，可挂进 CI。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAnswerContract } from '../packages/shared/dist/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureArgIndex = process.argv.indexOf('--fixture');
const fixturePath = fixtureArgIndex >= 0 && process.argv[fixtureArgIndex + 1]
  ? path.resolve(process.argv[fixtureArgIndex + 1])
  : path.join(root, 'scripts/eval/fixtures/answer-contract.json');
const asJson = process.argv.includes('--json');

const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const cases = Array.isArray(fixture.cases) ? fixture.cases : [];
const rows = [];
let failures = 0;

for (const testCase of cases) {
  const input = {
    text: String(testCase.answer ?? ''),
    citations: testCase.citations ?? [],
    pageTexts: testCase.pageTexts ?? undefined,
    pageLines: testCase.pageLines ?? undefined,
    semanticSupport: testCase.semanticSupport === 'rules' ? 'rules' : 'off',
    requireAutoModeMarker: testCase.requireAutoModeMarker === true,
    ...(testCase.answerMode ? { answerMode: testCase.answerMode } : {}),
    ...(testCase.webPages ? { webPages: testCase.webPages } : {}),
    ...(testCase.weakPageRefs ? { weakPageRefs: testCase.weakPageRefs } : {}),
    ...(Array.isArray(testCase.readPages) ? { readPages: testCase.readPages } : {}),
    ...(testCase.pageDocumentId ? { pageDocumentId: testCase.pageDocumentId } : {})
  };
  const result = validateAnswerContract(input);
  const actualCodes = [...new Set(result.violations.map((violation) => violation.code))].sort();
  const expectedCodes = [...new Set(testCase.expect?.violations ?? [])].sort();
  const problems = [];
  if (JSON.stringify(actualCodes) !== JSON.stringify(expectedCodes)) {
    problems.push('违规码 expected=' + JSON.stringify(expectedCodes) + ' actual=' + JSON.stringify(actualCodes));
  }
  if (typeof testCase.expect?.citationCoverage === 'number') {
    const actual = Number(result.metrics.citationCoverage.toFixed(3));
    if (actual !== testCase.expect.citationCoverage) problems.push('citationCoverage expected=' + testCase.expect.citationCoverage + ' actual=' + actual);
  }
  if (typeof testCase.expect?.anchorResolveRate === 'number') {
    const actual = Number(result.metrics.anchorResolveRate.toFixed(3));
    if (actual !== testCase.expect.anchorResolveRate) problems.push('anchorResolveRate expected=' + testCase.expect.anchorResolveRate + ' actual=' + actual);
  }
  if (typeof testCase.expect?.lineHitRate === 'number') {
    const actual = Number(result.metrics.lineHitRate.toFixed(3));
    if (actual !== testCase.expect.lineHitRate) problems.push('lineHitRate expected=' + testCase.expect.lineHitRate + ' actual=' + actual);
  }
  if (typeof testCase.expect?.semanticSupportRate === 'number') {
    const actual = Number(result.metrics.semanticSupportRate.toFixed(3));
    if (actual !== testCase.expect.semanticSupportRate) problems.push('semanticSupportRate expected=' + testCase.expect.semanticSupportRate + ' actual=' + actual);
  }
  if (typeof testCase.expect?.autoMode === 'string' && result.autoMode?.mode !== testCase.expect.autoMode) {
    problems.push('autoMode expected=' + testCase.expect.autoMode + ' actual=' + JSON.stringify(result.autoMode));
  }
  for (const key of ['weakCitedSentences', 'weakPageCitations']) {
    if (typeof testCase.expect?.[key] === 'number' && result.metrics[key] !== testCase.expect[key]) {
      problems.push(key + ' expected=' + testCase.expect[key] + ' actual=' + result.metrics[key]);
    }
  }
  if (typeof testCase.expect?.weakCitationCoverage === 'number'
    && Number((result.metrics.weakCitationCoverage ?? 0).toFixed(3)) !== testCase.expect.weakCitationCoverage) {
    problems.push('weakCitationCoverage expected=' + testCase.expect.weakCitationCoverage + ' actual=' + Number((result.metrics.weakCitationCoverage ?? 0).toFixed(3)));
  }
  if (problems.length > 0) failures += 1;
  rows.push({
    name: testCase.name,
    ok: problems.length === 0,
    violations: actualCodes,
    metrics: result.metrics,
    problems
  });
}

const aggregate = rows.reduce((acc, row) => {
  acc.cases += 1;
  acc.passed += row.ok ? 1 : 0;
  acc.sourceSentences += row.metrics.sourceSentences;
  acc.citedSourceSentences += row.metrics.citedSourceSentences;
  acc.anchorCount += row.metrics.anchorCount;
  acc.resolvedAnchorCount += row.metrics.resolvedAnchorCount;
  acc.lineAnchors += row.metrics.lineAnchors;
  acc.lineHits += row.metrics.lineHits;
  acc.semanticChecked += row.metrics.semanticChecked;
  acc.semanticSupported += row.metrics.semanticSupported;
  acc.weakCitedSentences += row.metrics.weakCitedSentences ?? 0;
  acc.weakPageCitations += row.metrics.weakPageCitations ?? 0;
  return acc;
}, { cases: 0, passed: 0, sourceSentences: 0, citedSourceSentences: 0, anchorCount: 0, resolvedAnchorCount: 0, lineAnchors: 0, lineHits: 0, semanticChecked: 0, semanticSupported: 0, weakCitedSentences: 0, weakPageCitations: 0 });
const summary = {
  cases: aggregate.cases,
  passed: aggregate.passed,
  failed: failures,
  citationCoverage: aggregate.sourceSentences > 0 ? aggregate.citedSourceSentences / aggregate.sourceSentences : 1,
  anchorResolveRate: aggregate.anchorCount > 0 ? aggregate.resolvedAnchorCount / aggregate.anchorCount : 1,
  lineHitRate: aggregate.lineAnchors > 0 ? aggregate.lineHits / aggregate.lineAnchors : 1,
  semanticSupportRate: aggregate.semanticChecked > 0 ? aggregate.semanticSupported / aggregate.semanticChecked : 1,
  weakCitedSentences: aggregate.weakCitedSentences,
  weakPageCitations: aggregate.weakPageCitations
};

if (asJson) {
  console.log(JSON.stringify({ cases: rows, summary }, null, 2));
} else {
  console.log('[answer-contract] cases=' + summary.cases + ' passed=' + summary.passed + ' failed=' + summary.failed);
  console.log('[answer-contract] citationCoverage=' + summary.citationCoverage.toFixed(3) + ' anchorResolveRate=' + summary.anchorResolveRate.toFixed(3) + ' lineHitRate=' + summary.lineHitRate.toFixed(3) + ' semanticSupportRate=' + summary.semanticSupportRate.toFixed(3) + ' weakCited=' + summary.weakCitedSentences);
  for (const row of rows) {
    console.log('  ' + (row.ok ? 'PASS' : 'FAIL') + '  ' + row.name + (row.violations.length ? '  violations=' + row.violations.join(',') : ''));
    for (const problem of row.problems) console.log('        ' + problem);
  }
}

process.exitCode = failures > 0 ? 1 : 0;
