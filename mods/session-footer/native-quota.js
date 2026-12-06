// 原生状态栏只使用当前会话最近成功请求的账户证据。
import {quotaReadings} from './model.js';

export function nativeQuota(cards,usage,selection,since=0) {
  if (!usage?.provider || !selection || usage.time<since) return [];
  const normalize=value=>String(value??'').toLowerCase().replaceAll('_','-').replace(/^magpie\//,'');
  const active=normalize(selection);
  const requested=normalize(usage.model);
  const qualified=active.includes('/');
  if (active!==requested && active!==normalize(usage.provider)+'/'+requested &&
      (qualified || active!==requested.split('/').at(-1))) return [];
  const candidates=cards.filter(card=>!card.error && card.provider===usage.provider);
  const matches=usage.keyId
    ? candidates.filter(card=>usage.verifiedKey && card.kind==='balance' && !card.user)
    : candidates.filter(card=>usage.account && card.user===usage.account && card.kind==='subscription');
  if (matches.length!==1) return [];
  const readings=quotaReadings(matches[0]);
  if (usage.keyId) {
    const value=readings.find(row=>row.label==='余额')?.value;
    if (!value) return [];
    const usd=/^\$([+-]?\d+(?:\.\d+)?)$/.exec(value);
    return [usage.provider,usd?'$'+Number(usd[1]).toFixed(2):value];
  }
  const windows=['5h','周'].flatMap(label=>{
    const row=readings.find(item=>item.label===label);
    return row ? [(label==='周'?'7d':'5h')+' '+row.value] : [];
  });
  return windows.length ? [usage.provider,...windows] : [];
}
