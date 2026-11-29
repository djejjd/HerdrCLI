// 把会话上下文统一换算为已用百分比。
export function contextUsed(context) {
  for (const [key, invert] of [['used_percentage', false], ['remaining_percentage', true]]) {
    const value = context?.[key];
    if (Number.isFinite(value) && value >= 0 && value <= 100) return Math.round(invert ? 100 - value : value);
  }
  return null;
}
