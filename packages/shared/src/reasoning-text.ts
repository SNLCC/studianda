/**
 * 部分兼容协议/模型会把思考草稿混在 assistant 的 text 里（常见为 ...草稿... </think> 正文）。
 * 若末尾存在思考结束标记且其后有正文，只保留正文；没有结束标记则原样返回。
 */
export function stripReasoningDraft(text: string): string {
  const source = String(text ?? '');
  const lower = source.toLowerCase();
  let cut = -1;
  for (const marker of ['</think>', '</thinking>']) {
    const index = lower.lastIndexOf(marker);
    if (index >= 0) cut = Math.max(cut, index + marker.length);
  }
  if (cut >= 0) {
    const tail = source.slice(cut).trim();
    return tail || '';
  }
  // 标准 <think>...</think> 块在开头时也去掉；没有结束标记时保留原样，避免误删正文。
  return source.replace(/^\s*<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>\s*/i, '').trim();
}
