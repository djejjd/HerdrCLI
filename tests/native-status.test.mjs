import test from 'node:test';
import assert from 'node:assert/strict';
import {line} from '../mods/native-status/line.mjs';
test('同底色单行、目录紧接上下文，保留真实零值',()=>assert.equal(line({model:'Astra',mode:'low',cwd:'/tmp/demo',percent:0},['$0.00','余 $8']),'Astra · low · /tmp/demo · 上下文已用 0% · $0.00 · 余 $8'));

test('窄窗保留上下文、余额及订阅窗口',async()=>{
  const {compactLine}=await import('../mods/native-status/line.mjs');
  const text=compactLine({model:'GPT-6.2 Astra',mode:'codex high',cwd:'/some/long/worktree/demo',percent:17},['codex-20x 余 $40','codex 5h 余 80% · 周余 60%'],60,s=>Array.from(s).length);
  for(const part of ['17%','$40','80%','60%'])assert.ok(text.includes(part));
  assert.ok(text.length<=60);
});

test('Claude 按终端列数计入中文宽度',async()=>{
  const {terminalWidth}=await import('../mods/native-status/line.mjs');
  assert.equal(terminalWidth('上下文 42%'),10);
  assert.equal(terminalWidth('e\u0301'),1);
});

test('Kimi 原生上下文比例和 Plan 模式进入主行',async()=>{
  const {kimiLine}=await import('../mods/native-status/kimi.mjs');
  assert.equal(kimiLine({model:'Kimi',planMode:true,cwd:'/tmp/demo',contextUsage:0.42},[]),'Kimi · Plan · /tmp/demo · 上下文已用 42%');
});

test('Kimi 仅接受同一会话的未过期缓存金额',async()=>{
  const {cachedBill}=await import('../mods/native-status/kimi-billing.mjs');
  const data={id:'a',at:1000,rows:['$1','余 $8']};
  assert.deepEqual(cachedBill(data,'a',1100),data.rows);
  assert.equal(cachedBill(data,'b',1100),null);
  assert.equal(cachedBill(data,'a',40000),null);
});

test('72 列保留两个账户的单位与完整周余量',async()=>{
  const {compactLine,terminalWidth}=await import('../mods/native-status/line.mjs');
  const text=compactLine({percent:0},['minimax-code 余 4921.38 credits','codex 5h 余 100% · 周余 84%'],72,terminalWidth);
  assert.ok(terminalWidth(text)<=72);
  for(const field of ['minimax-code','4921.38','credits','codex','100%','84%'])assert.ok(text.includes(field));
});

test('Claude 路由组显示可辨识的模型 ID',async()=>{
  const {claudeModelLabel}=await import('../mods/native-status/line.mjs');
  assert.equal(claudeModelLabel({id:'group/smart-split',display_name:'路由说明 · routing group'}),'group/smart-split');
  assert.equal(claudeModelLabel({id:'claude-opus',display_name:'Opus'}),'Opus');
});

test('Kimi 仅接收本会话已核实的响应账单',async()=>{
  const {familyCost}=await import('../mods/session-footer/fee.js');
  const csv='session,agent,response_id,status,cost_usd\n,kimi,match,200,0.01\n,kimi,other,200,3\nelse,kimi,match,200,5';
  assert.equal(familyCost(csv,'my-session',[],new Set(['match'])).amount,0.01);
});

test('DSH 只关联当前响应和 DSH 来源的成功账单',async()=>{
  const {familyCost}=await import('../mods/session-footer/fee.js');
  const csv='session,agent,response_id,status,cost_usd\n,dsh,match,200,0.001906\n,kimi,match,200,7\nother,dsh,match,200,3\n,dsh,unknown,200,4';
  assert.equal(familyCost(csv,'current',[],new Set(['match']),'dsh-tui').amount,0.001906);
});

test('余额去重以当前可见的完整来源为准',async()=>{
  const {compactLine}=await import('../mods/native-status/line.mjs');
  const rows=['codex-20x 余 $3','codex 5h 余 99%'];
  const state={model:'Astra · codex_20x',mode:'magpie low'};
  assert.equal(line(state,rows),'Astra · codex_20x · magpie low · 余 $3 · codex 5h 余 99%');
  assert.match(compactLine(state,rows,22,s=>s.length),/codex-20x/);
  assert.match(line({model:'codex_20x_other'},rows),/codex-20x 余/);
});
