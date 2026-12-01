// 账单与订阅额度分别读取，保留真实零值。
import {quotaReadings, quotaSelection} from './model.js';

export function feeRows(bill, account, keyCard) {
  const readings = quotaReadings(account ?? {});
  const balance = [...quotaReadings(keyCard ?? {}), ...readings].find(row => row.label === '余额');
  const windows = ['5h', '周'].map(label => readings.find(row => row.label === label)).filter(Boolean);
  const remaining = balance ? `余 ${balance.value}` : '';
  let amount = account?.kind === 'subscription' ? '订阅已含' : '';
  if (Number.isFinite(bill?.amount)) amount = `${bill.partial || bill.pending ? '≥' : ''}$${bill.amount.toFixed(2)}`;
  else if (bill?.pending) amount = '待计价';
  if (!windows.length) return [amount, remaining];
  return [[amount, remaining].filter(Boolean).join(' · '), windows.map(row => `${row.label}余 ${row.value}`.replace('5h余', '5h 余')).join(' · ')];
}

// 未核实会话账号时仅展示带来源的本机账户概览，不合计不同提供商。
export function accountOverview(cards, program) {
  const ordered = [...cards].filter(card => card.provider && !card.error);
  const preferred = program === 'dsh-tui' ? 'deepseek' : program;
  const rank = card => preferred && card.provider.startsWith(preferred) ? 0 : 1;
  ordered.sort((a,b) => rank(a)-rank(b));
  const balances = [], windows = [];
  for (const card of ordered) {
    const readings = quotaReadings(card);
    const balance = readings.find(row => row.label === '余额');
    if (balance) balances.push(`${card.provider} 余 ${balance.value}`);
    const rows = readings.filter(row => row !== balance);
    const standard = rows.filter(row => ['5h','周'].includes(row.label));
    const quota = (standard.length ? standard : rows.slice(0,1)).map(row => `${row.label === '周' ? '周余' : row.label+' 余'} ${row.value}`);
    if (quota.length) windows.push(`${card.provider} ${quota.join(' · ')}`);
  }
  const details = [...balances,...windows];
  if (!details.length) return null;
  return {scope:'accounts',billing:[balances[0] ?? windows[0], balances.length ? windows[0] ?? '' : ''],details,complete:false};
}

// 会话尚无匹配的余量时，账户参考读数保留各自来源。
export function withAccountOverview(billing, overview) {
  if (!billing[0] || billing[1] || !overview) return billing;
  return [billing[0], overview.billing.filter(Boolean).join(' · ')];
}

// Pi 与 Claude 的原生输入框只引用当前会话路由能唯一定位的额度卡。
export function fallbackOverview(cards, program, mode, route) {
  if (mode !== 'native' || !['pi', 'claude'].includes(program)) return accountOverview(cards, program);
  if (!route?.sessionId) return null;
  const {current, reference} = quotaSelection(cards, route.provider, route.account);
  const card = current ?? reference;
  return card ? accountOverview([card], program) : null;
}
