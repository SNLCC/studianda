import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  WORD_ADDIN_CONSENT_FILE,
  readWordAddinConsent,
  removeOwnWordAddinTemplate,
  wordAddinConsentPath,
  wordAddinTargetPath,
  wordAddinWatchDelay,
  writeWordAddinConsent
} from '../../../apps/desktop/src/main/word-addin.js';

const roots: string[] = [];
function tempRoot(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'studianda-word-addin-'));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Word 集成的显式同意记录', () => {
  it('默认不启用；只有写入 enabled:true 才视为同意', () => {
    const appData = tempRoot();
    expect(readWordAddinConsent(appData)).toBe(false);
    writeWordAddinConsent(appData, true);
    expect(readWordAddinConsent(appData)).toBe(true);
    expect(path.basename(wordAddinConsentPath(appData))).toBe(WORD_ADDIN_CONSENT_FILE);
    expect(JSON.parse(readFileSync(wordAddinConsentPath(appData), 'utf8'))).toMatchObject({ enabled: true });
    writeWordAddinConsent(appData, false);
    expect(readWordAddinConsent(appData)).toBe(false);
  });

  it('缺失、损坏或非布尔 true 的记录都按未同意处理', () => {
    const appData = tempRoot();
    const consent = wordAddinConsentPath(appData);
    mkdirSync(path.dirname(consent), { recursive: true });
    writeFileSync(consent, '{bad json');
    expect(readWordAddinConsent(appData)).toBe(false);
    writeFileSync(consent, JSON.stringify({ enabled: 'true' }));
    expect(readWordAddinConsent(appData)).toBe(false);
    writeFileSync(consent, JSON.stringify({ enabled: 1 }));
    expect(readWordAddinConsent(appData)).toBe(false);
  });
});

describe('Word 请求轮询的自适应间隔', () => {
  it('有待处理请求时保持 500ms；连续空轮询逐步放慢并封顶 2000ms', () => {
    expect(wordAddinWatchDelay(true, 0)).toBe(500);
    expect(wordAddinWatchDelay(true, 99)).toBe(500);
    expect(wordAddinWatchDelay(false, 0)).toBe(800);
    expect(wordAddinWatchDelay(false, 1)).toBe(800);
    expect(wordAddinWatchDelay(false, 2)).toBe(1200);
    expect(wordAddinWatchDelay(false, 4)).toBe(1200);
    expect(wordAddinWatchDelay(false, 5)).toBe(2000);
    expect(wordAddinWatchDelay(false, 100)).toBe(2000);
    // 非法/负计数不放大间隔，按首档处理。
    expect(wordAddinWatchDelay(false, -3)).toBe(800);
  });
});

describe('只移除本应用安装的 Word 模板', () => {
  const identity = 'customUI/studianada-addin.xml';

  it('与随包模板一致或带本插件身份部件时移除，并清理 marker', () => {
    const appData = tempRoot();
    const target = wordAddinTargetPath(appData);
    const marker = path.join(appData, 'Studianda', 'word-addin-installed.json');
    mkdirSync(path.dirname(target), { recursive: true });
    mkdirSync(path.dirname(marker), { recursive: true });
    writeFileSync(target, Buffer.from('zip-bytes-' + identity));
    writeFileSync(marker, '{}');
    expect(removeOwnWordAddinTemplate({
      targetPath: target,
      markerPath: marker,
      platform: 'win32'
    })).toBe('removed');
    expect(existsSync(target)).toBe(false);
    expect(existsSync(marker)).toBe(false);
  });

  it('同名第三方模板保持原样', () => {
    const appData = tempRoot();
    const target = wordAddinTargetPath(appData);
    const source = path.join(appData, 'bundled.dotm');
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, 'someone-elses-template');
    writeFileSync(source, 'our-template-bytes');
    expect(removeOwnWordAddinTemplate({ targetPath: target, sourcePath: source, platform: 'win32' })).toBe('skipped-foreign');
    expect(readFileSync(target, 'utf8')).toBe('someone-elses-template');
  });

  it('marker 记录的哈希与现有文件一致时也认定为自己安装的模板', () => {
    const appData = tempRoot();
    const target = wordAddinTargetPath(appData);
    const marker = path.join(appData, 'Studianda', 'word-addin-installed.json');
    mkdirSync(path.dirname(target), { recursive: true });
    mkdirSync(path.dirname(marker), { recursive: true });
    const bytes = Buffer.from('older-version-without-identity-part');
    writeFileSync(target, bytes);
    writeFileSync(marker, JSON.stringify({ sha256: createHash('sha256').update(bytes).digest('hex') }));
    expect(removeOwnWordAddinTemplate({ targetPath: target, markerPath: marker, platform: 'win32' })).toBe('removed');
    expect(existsSync(target)).toBe(false);
  });

  it('非 Windows 不删除文件', () => {
    const appData = tempRoot();
    const target = wordAddinTargetPath(appData);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, identity);
    expect(removeOwnWordAddinTemplate({ targetPath: target, platform: 'darwin' })).toBe('skipped-unsupported-platform');
    expect(existsSync(target)).toBe(true);
  });
});
