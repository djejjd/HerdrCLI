// 只识别 Codex 输入区下方的原生状态行，要求目录完全相符。
export function footerThreadName(screen, cwd, home) {
  if (!cwd || !home) return null;
  const dirs = [cwd, cwd === home ? '~' : cwd.startsWith(home+'/') ? '~'+cwd.slice(home.length) : cwd];
  const lines = screen.trimEnd().split('\n').slice(-12);
  const prompt = lines.findLastIndex(line => /^\s*›(?:\s|$)/u.test(line));
  if (prompt < 0) return null;
  const fields = lines.slice(prompt+1).find(line => line.trim())?.trim().split(' · ') ?? [];
  const name = fields.at(-1);
  return fields.length >= 3 && dirs.includes(fields.at(-2)) && name?.length <= 200 ? name : null;
}
