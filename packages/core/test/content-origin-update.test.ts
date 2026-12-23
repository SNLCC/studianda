import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';

/** 用户把 AI 生成内容手动粘贴为笔记/批注后，可以补标/取消「AI 生成」来源。 */

const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-origin-update-'));
const store = new Store(dataDir);

afterAll(() => {
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('笔记/批注的 AI 来源补标', () => {
  it('笔记可以先按用户内容创建、补标为 AI；标记后不可取消', () => {
    const note = store.createNote({ documentId: '', page: 0, content: '从回答粘贴的一段话' });
    expect(note.origin).toBe('user');
    expect(store.updateNote(note.id, { origin: 'ai' })?.origin).toBe('ai');
    // 已标记的 AI 来源不能被改回 user（避免一键去标识）。
    expect(store.updateNote(note.id, { origin: 'user' })?.origin).toBe('ai');
  });

  it('批注同样只能补标，不能取消 AI 标记', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 400]);
    const file = path.join(dataDir, 'origin.pdf');
    writeFileSync(file, await pdf.save());
    const document = await store.importDocument(file, '来源测试.pdf', true);
    const annotation = store.createAnnotation({
      documentId: document.id,
      page: 1,
      content: '从回答粘贴的批注'
    });
    expect(annotation.origin).toBe('user');
    expect(store.updateAnnotation(annotation.id, { origin: 'ai' })?.origin).toBe('ai');
    expect(store.updateAnnotation(annotation.id, { origin: 'user' })?.origin).toBe('ai');
  });
});
