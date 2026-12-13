import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeQuota} from '../mods/session-footer/native-quota.js';
import {compactLine,terminalWidth} from '../mods/native-status/line.mjs';
import {accountGroups} from '../mods/magpie-status/accounts.js';

const now=Date.UTC(2026,0,1);
const usage={provider:'p',account:'a',model:'m',time:now};
const card={provider:'p',user:'a',kind:'subscription'};
for (const [short,week,wide,narrow] of [
  [68,61,'5h 68% · 7d 61%','7d 61%'],
  [8,61,'5h 8% ↻42m · 7d 61%','5h 8% ↻42m'],
  [68,8,'5h 68% · 7d 8% ↻2d','7d 8% ↻2d'],
]) test('宽窄窗口 '+wide,()=>{
  const windows=[{name:'5 hours',remaining:short,resetsAt:new Date(now+42*60000).toISOString()},
    {name:'7 days',remaining:week,resetsAt:new Date(now+2*86400000).toISOString()}];
  const rows=nativeQuota([{...card,windows}],usage,'m',0,now);
  const state={model:'m',cwd:'repo',percent:42};
  assert.ok(compactLine(state,rows,120,terminalWidth).endsWith(wide));
  const small=compactLine(state,rows,46,terminalWidth);
  assert.ok(small.endsWith(narrow));
  assert.equal((small.match(/\b(?:5h|7d) /g)||[]).length,1);
});
test('活动账号按唯一身份归组，同一会话只计一次',()=>{
  const balance={kind:'balance',provider:'b'};
  const routes=[{sessionId:'s',usage},{sessionId:'s',usage},{sessionId:'t',usage},
    {sessionId:'x',usage:{provider:'b',keyId:'x',verifiedKey:false}}];
  assert.deepEqual(accountGroups([card,{...card},balance],routes).map(g=>g.count),[2,0]);
});

test('输入区汇总显示实际去重账户数，扫描未完成显示占位',async()=>{
  const {accountTail}=await import('../mods/magpie-status/accounts.js');
  assert.equal(accountTail([card,{kind:'balance',provider:'b'}],[{sessionId:'s',usage}]),'Active 1 · All 2');
  assert.equal(accountTail([card],null),'Active … · All 1');
});
