// 正常每十五秒读取，短暂失败后从一秒开始退避。
export function retryDelay(failures) {
  return failures ? Math.min(15000,1000 * 2 ** Math.min(4,failures-1)) : 15000;
}

// 只有重新确认会话身份时才能复用之前的金额。
export function nextReading(previous, incoming) {
  if (incoming?.scope === 'accounts') return incoming;
  if (!incoming?.sessionId) return null;
  if (!incoming.complete && previous?.complete && previous.sessionId === incoming.sessionId) return previous;
  return incoming;
}
