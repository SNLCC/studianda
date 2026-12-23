// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  USAGE_NOTICE_EFFECTIVE_DATE,
  USAGE_NOTICE_FIRST_RUN_POINTS,
  USAGE_NOTICE_SECTIONS,
  USAGE_NOTICE_VERSION,
  UsageNoticeDialog
} from '../src/usage-notice.js';

afterEach(cleanup);

describe('应用内使用须知（合规补全）', () => {
  it('首启要点含 AI 标识与标识管理底线，且版本已更新', () => {
    expect(USAGE_NOTICE_VERSION).toBe('v2.26');
    expect(USAGE_NOTICE_EFFECTIVE_DATE).toBe('2026-12-22');
    expect(USAGE_NOTICE_FIRST_RUN_POINTS).toHaveLength(5);
    expect(USAGE_NOTICE_FIRST_RUN_POINTS.join('\n')).toContain('不得恶意删除、篡改、伪造或隐匿已有标识');
    expect(USAGE_NOTICE_FIRST_RUN_POINTS.join('\n')).toContain('项目自定义格式');
  });

  it('应用内可见三方角色表、逐功能数据流默认状态（含 MCP）、密钥与未签名/出境风险', () => {
    render(
      <UsageNoticeDialog
        adapter={{
          openExternal: vi.fn().mockResolvedValue({ ok: true }),
          openUsageNotice: vi.fn().mockResolvedValue({ ok: false })
        }}
        onClose={vi.fn()}
      />
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelectorAll('table.kr-usage-notice__table')).toHaveLength(2);
    const text = dialog.textContent ?? '';
    expect(text).toContain('三方角色、密钥与数据存放');
    expect(text).toContain('模型服务提供方（可选）');
    expect(text).toContain('userData/secrets.json');
    expect(text).toContain('safeStorage');
    expect(text).toContain('逐功能数据流向、默认状态与第三方连接');
    expect(text).toContain('其他 AI 应用（MCP）（可选）');
    expect(text).toContain('默认未启用；需主动配置并授权');
    expect(text).toContain('数据出境');
    expect(text).toContain('安装包未做代码签名');
  });

  it('应用内集中说明标识方法与样式、字段自定义语义、底线与三种缩略图语义', () => {
    const ai = USAGE_NOTICE_SECTIONS.find((section) => section.title.startsWith('7.'));
    expect(ai).toBeTruthy();
    const text = [ai!.title, ...ai!.paragraphs, ...ai!.bullets].join('\n');
    expect(text).toContain('标识管理底线');
    expect(text).toContain('不得恶意删除、篡改、伪造、隐匿');
    expect(text).toContain('ProduceID/PropagateID 是本次导出记录编号');
    expect(text).toContain('不是内容级唯一编号或上游生成任务编号');
    expect(text).toContain('Level:"ai-generated"');
    expect(text).toContain('Level:"possible"');
    expect(text).toContain('缩略图语义（严格区分三种）');
    expect(text).toContain('PDF 页导航缩略图');
    expect(text).toContain('会话附件缩略图');
    expect(text).toContain('max(11px, 6cqw)');
    expect(text).not.toContain('应用不生成任何压缩预览或缩略图');
  });
});
