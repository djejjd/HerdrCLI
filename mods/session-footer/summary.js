import {quotaReadings} from './model.js';

// 只在主栏保留金额和额度窗口，完整口径供弹层使用。
export function summary(bill,card,loading=false) {
  const readings=card ? quotaReadings(card) : [];
  const balance=readings.find(row=>row.label==='余额');
  const subscription=card?.kind==='subscription';
  const amount=Number.isFinite(bill?.amount) ? '$'+bill.amount.toFixed(2) : '';
  const fee=amount && (bill.pending || bill.partial) ? '≥'+amount : amount;
  const windows=['5h','周'].map(label=>readings.find(row=>row.label===label)).filter(Boolean);
  if (!windows.length && subscription && readings.length) windows.push(readings[0]);
  const parts=subscription ? windows.map(row=>row.label+' '+row.value)
    : [fee,balance && '余 '+balance.value].filter(Boolean);
  const status=bill?.pending ? '待计价' : loading ? '…' : bill ? '暂无账单' : '待关联';
  return {fee:fee || (subscription?'订阅已包含':bill?.pending?'待计价':'暂无费用记录'),
    line:parts.join('　') || status,parts,readings,subscription};
}
