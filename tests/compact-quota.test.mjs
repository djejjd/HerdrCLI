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

test('状态行按活跃终端计数，去重已绑定会话，保留未绑定终端',async()=>{
  const {agentTail}=await import('../mods/pane-grid/active-accounts.mjs');
  const rows=['working','working','working','working','idle','idle','done'].map((status,i)=>({
    address:`t${i}`,state:'live',agent:i<5?'codex':'dsh-tui',status}));
  rows[0].sessionId='same';
  rows.push({...rows[0],address:'t8',status:'idle'},{...rows[1],state:'finished',address:'t10'},
    {...rows[1],agent:'zsh',address:'t11'},rows[3]);
  assert.equal(agentTail(rows),'Active 4 · All 7');
  assert.equal(agentTail([]),'Active 0 · All 0');
  assert.equal(agentTail(null),null);
});

test('Usage 区分同名来源，未核实的 CC 会话不归给当前供应商',()=>{
  const cc={provider:'a',source:'cc-switch',kind:'balance'};
  const cards=[cc,{...cc,source:'magpie'}];
  const routes=[{sessionId:'1',usage:{source:'cc-switch',provider:'a'}},{sessionId:'2',usage:{source:'cc-switch'}}];
  assert.deepEqual(accountGroups(cards,routes).map(g=>g.count),[1,0]);
});

test('Magpie 按已验证 Key 跨会话去重，仅汇总成功账单',async()=>{
  const {magpieTotal}=await import('../mods/session-footer/fee.js');
  const csv='provider_key_id,status,cost_usd,request_id,session\na,200,2,x,1\na,200,2,x,1\na,200,3,y,2\nb,200,4,z,1\na,500,7,w,2';
  assert.equal(magpieTotal(csv,{keyId:'a',verifiedKey:true}),5);
  assert.equal(magpieTotal(csv,{keyId:'a',verifiedKey:false}),null);
});

test('并发刷新共享计数快照，列表读取失败不显示零',async t=>{
  const {footerAccounts}=await import('../mods/pane-grid/active-accounts.mjs');
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const dir=await mkdtemp(tmpdir()+'/agent-count-');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let calls=0;
  const scan=async()=>{calls++;return 'Active 4 · All 7';};
  assert.deepEqual(await Promise.all([footerAccounts(dir,scan),footerAccounts(dir,scan)]),['Active 4 · All 7','Active 4 · All 7']);
  assert.equal(calls,1);
  await assert.rejects(footerAccounts(dir+'/failed',async()=>{throw Error('offline');}));
});
