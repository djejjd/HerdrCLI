// 在 Node 侧复用费用读取器，只返回已绑定账号的摘要。
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {quotaSelection, quotaReadings, resetLabel} from '../session-footer/model.js';
import {accountOverview,feeRows,withAccountOverview} from '../session-footer/grid-readings.js';
import {footerAccounts} from './active-accounts.mjs';
import {nativeQuota} from '../session-footer/native-quota.js';
const native=process.argv[4]==='native';
const run = promisify(execFile);
const reader = fileURLToPath(new URL('../session-footer/read.mjs', import.meta.url));
const tailRead = native ? footerAccounts().catch(()=>null) : null;
const quota = () => fetch('http://127.0.0.1:3425/v1/magpie/quotas?kept=1',{signal:AbortSignal.timeout(2600),redirect:'error'})
  .then(response => response.ok ? response.json() : null).then(result => Array.isArray(result?.data) ? result.data : []).catch(() => []);
const routeRead = run(process.execPath,[reader,process.argv[2],native?'native-quota':'fee',process.argv[4] ?? '',process.argv[3]],{timeout:10000})
  .then(({stdout}) => JSON.parse(stdout)).catch(() => ({}));
const {route,reason} = await routeRead;
const cc = route?.source==='cc-switch' || route?.bill?.source==='cc-switch';
const cards = cc || (native && (!route?.usage || route.usage.keyId)) ? [] : await quota();
if (native) {
  const billing=route?.sessionId===process.argv[2] ? nativeQuota(cards,route.usage,process.argv[5],Number(process.argv[6] || 0)) : [];
  if (route?.sessionId===process.argv[2] && route.bill) {
    if (Number.isFinite(route.keyTotal)) billing.unshift(`Key $${route.keyTotal.toFixed(2)}`);
    const [fee] = feeRows(route.bill);
    if (fee) billing.unshift(`S ${fee==='待计价' ? 'pending' : fee}`);
  }
  const tail=await tailRead;
  if (tail) billing.push(tail.replace(/^Active (\d+) · All (\d+)$/, '$1/$2'));
  console.log(JSON.stringify({sessionId:route?.sessionId ?? process.argv[2],billing,complete:billing.length>0}));
} else {
  const account = quotaSelection(cards ?? [], route?.provider, route?.account).current;
  const billing = feeRows(route?.bill, account, route?.keyCard);
  const details = [...new Set([account, route?.keyCard].filter(Boolean))].flatMap(card => quotaReadings(card).map(row => {
    const reset = resetLabel(row.reset);
    return `${row.label} ${row.value}${reset ? ` · ${reset} 重置` : ''}`;
  }));
  if (route?.bill?.pending) details.push(`${route.bill.pending} 笔待计入`);
  if (route?.bill?.partial) details.push('部分费用待核对');
  if (reason) details.push(reason);
  const overview = accountOverview(cards,process.argv[3]);
  const session = {sessionId:route?.sessionId, complete:Boolean(route?.sessionId && billing[0] && billing[1] && !reason), model:route?.model, billing, details};
  if (!account && !route?.keyCard) session.billing = withAccountOverview(session.billing,overview);
  const accountOnly = !route?.sessionId || !session.billing.some(Boolean);
  console.log(JSON.stringify(accountOnly ? overview : session));
}
