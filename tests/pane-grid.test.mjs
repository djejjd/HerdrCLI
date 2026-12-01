import test from 'node:test';
import assert from 'node:assert/strict';
import { feeRows } from '../mods/session-footer/grid-readings.js';

import { contextUsed } from '../mods/pane-grid/context.js';

test('订阅读数保留金额、余额、两个剩余窗口及零值', () => {
  const card = {kind:'subscription', windows:[{name:'7 days',remaining:46},{name:'5 hours',remaining:0}]};
  assert.deepEqual(feeRows({amount:0,partial:true},card,{balance:'$8.20'}), ['≥$0.00 · 余 $8.20','5h 余 0% · 周余 46%']);
  assert.deepEqual(feeRows(null,card), ['订阅已含','5h 余 0% · 周余 46%']);
  assert.deepEqual(feeRows(null,{windows:card.windows}),['','5h 余 0% · 周余 46%']);
  assert.deepEqual(feeRows(null,null,{balance:0}), ['','余 0']);
});
test('上下文已用优先，剩余可换算，未知保留空值', () => {
  assert.equal(contextUsed({used_percentage:0}),0);
  assert.equal(contextUsed({remaining_percentage:0}),100);
  assert.equal(contextUsed({remaining_percentage:60}),40);
  assert.equal(contextUsed({used_percentage:120}),null);
});

test('daemon 客户端只使用输入区下方、目录一致的原生具名状态行',async()=>{
  const {footerThreadName}=await import('../mods/session-footer/client-thread.js');
  const footer='  GPT-6 · high · ~/Code/demo · 我的任务';
  assert.equal(footerThreadName(`${footer}\n› 输入\n`, '/home/me/Code/demo','/home/me'),null);
  assert.equal(footerThreadName(`› 输入\n${footer}\n  ? for shortcuts`, '/home/me/Code/demo','/home/me'),'我的任务');
  assert.equal(footerThreadName(`› 输入\n${footer}`, '/other','/home/me'),null);
});

test('重试退避有上限，同会话读取失败保留可信金额，新会话隔离',async()=>{
  const {retryDelay, nextReading}=await import('../mods/pane-grid/refresh.js');
  assert.deepEqual([0,1,2,4,99].map(retryDelay),[15000,1000,2000,8000,15000]);
  const good={sessionId:'a',billing:['$2.00','余 $8'],complete:true};
  assert.equal(nextReading(good,{sessionId:'a',billing:['—',''],complete:false}),good);
  assert.notEqual(nextReading(good,{sessionId:'b',billing:['—',''],complete:false}),good);
  assert.equal(nextReading(good,null),null);
});

test('无会话时按来源展示账户余额及订阅，不串入会话费用',async()=>{
  const {accountOverview}=await import('../mods/session-footer/grid-readings.js');
  const cards=[{kind:'balance',provider:'codex-20x',balance:'$8'},{kind:'subscription',provider:'codex',windows:[{name:'5 hours',remaining:0},{name:'7 days',remaining:76}]}];
  const overview=accountOverview(cards,'codex');
  assert.deepEqual(overview.billing,['codex-20x 余 $8','codex 5h 余 0% · 周余 76%']);
  const {nextReading}=await import('../mods/pane-grid/refresh.js');
  assert.equal(nextReading({sessionId:'old',complete:true},overview),overview);
});

test('会话费用按累计值统一显示两位小数',()=>{
  assert.equal(feeRows({amount:0.0007769999999999999},null)[0],'$0.00');
  assert.equal(feeRows({amount:0.009891},null)[0],'$0.01');
  assert.equal(feeRows({amount:1},null)[0],'$1.00');
  assert.equal(feeRows({amount:0.001374},null)[0],'$0.00');
});

test('会话金额已到但账户未绑定时保留带来源读数',async()=>{
  const {withAccountOverview}=await import('../mods/session-footer/grid-readings.js');
  assert.deepEqual(withAccountOverview(['$0.001374',''],{billing:['key 余 $3','codex 5h 余 80%']}),['$0.001374','key 余 $3 · codex 5h 余 80%']);
});

test('Pi 和 Claude 原生状态行只引用当前路由唯一匹配的额度', async () => {
  const {fallbackOverview} = await import('../mods/session-footer/grid-readings.js');
  const cards = [{provider:'minimax-code',balance:123},
    {provider:'codex',windows:[{name:'5 hours',remaining:94}]}];
  for (const program of ['pi','claude']) {
    const read = (route, all = cards) => fallbackOverview(all, program, 'native', route);
    const route = {sessionId:'s',provider:'openai'};
    assert.deepEqual(read(route).billing, ['codex 5h 余 94%', '']);
    assert.equal(read(null), null);
    assert.equal(read({...route, account:'other'}), null);
    assert.equal(read(route, [...cards, cards[1]]), null);
    assert.deepEqual(read({...route,provider:'minimax-code'}).billing,['minimax-code 余 123','']);
  }
  assert.deepEqual(fallbackOverview(cards,'codex','native',null).billing,
    ['minimax-code 余 123','codex 5h 余 94%']);
});
