import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeQuota} from '../mods/session-footer/native-quota.js';
import {compactLine,terminalWidth} from '../mods/native-status/line.mjs';
const cards=[{provider:'codex',user:'account-A',kind:'subscription',windows:[{name:'5 hours',remaining:24},{name:'7 days',remaining:72}]},{provider:'codex-20x',kind:'balance',balance:'$147.01'}];
const usage={provider:'codex',account:'account-A',model:'gpt-6.2',time:100};
test('只展示当前请求核实的订阅或 Key，切换中隐藏',()=>{
  assert.deepEqual(nativeQuota(cards,usage,'codex/gpt-6.2'),['codex','5h 24%','7d 72%']);
  assert.deepEqual(nativeQuota(cards,usage,'codex-20x/gpt-6.2'),[]);
  assert.deepEqual(nativeQuota(cards,usage,'codex/gpt-6.2',101),[]);
  assert.deepEqual(nativeQuota(cards,{...usage,account:null},'codex/gpt-6.2'),[]);
  const key={...usage,provider:'codex-20x',keyId:'1234567890',verifiedKey:true};
  assert.deepEqual(nativeQuota(cards,key,'codex-20x/gpt-6.2'),['codex-20x','$147.01']);
  assert.deepEqual(nativeQuota(cards,{...key,verifiedKey:false},'codex-20x/gpt-6.2'),[]);
});
test('宽窄状态行都保留目录、上下文、账户及单位',()=>{
  const state={model:'GPT-6.2',mode:'medium',cwd:'/some/very/long/worktree/HerdrCLI',percent:38};
  const rows=['codex-20x','$147.01'];
  const text='GPT-6.2 med · HerdrCLI · ctx 38% · codex-20x · $147.01';
  assert.equal(compactLine(state,rows,text.length,terminalWidth),text);
});

test('切换时立即清除旧额度，迟到回执与读取错误都不能恢复旧余额',async()=>{
  const {quotaCache}=await import('../mods/native-status/quota-cache.mjs');
  const pending=[];
  const read=quotaCache('codex',()=>{},(file,_args,_opts,done)=>{assert.equal(file,'node');pending.push(done);});
  const reply=(index,rows)=>pending[index](null,JSON.stringify({sessionId:'t',billing:rows}));
  assert.deepEqual(read('t','model-A'),[]);
  reply(0,['codex','5h 24%']);
  assert.deepEqual(read('t','model-A'),['codex','5h 24%']);
  assert.deepEqual(read('t','model-B'),[]);
  assert.deepEqual(read('t','model-C'),[]);
  reply(1,['old','$10.00']);
  assert.deepEqual(read('t','model-C'),[]);
  pending[2](new Error('read failed'),'');
  assert.deepEqual(read('t','model-C'),[]);
});
