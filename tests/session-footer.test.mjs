import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionCost, showFooter } from '../mods/session-footer/fee.js';
const rows='session,served_model,model,cost_usd,status\na,gpt,gpt,0.12,200\nb,gpt,gpt,9,200\na,other,gpt,7,200\na,gpt,gpt,0.18,200\n';
test('按会话与实际模型汇总费用',()=>assert.equal(sessionCost(rows,'a','gpt'),0.30));
test('缺失费用或归属时省略金额',()=>{assert.equal(sessionCost(rows,'unknown','gpt'),null); assert.equal(sessionCost(rows+'a,gpt,gpt,,200\n','a','gpt'),null);});
test('切回 Shell 收起底栏',()=>{assert.equal(showFooter('t2',[{address:'t1'}],'zsh'),false); assert.equal(showFooter('t1',[{address:'t1'}],'codex'),true);});

test('余额和窗口同时存在优先显示余额，否则显示额度',async()=>{
  const {footerReadings}=await import('../mods/session-footer/model.js');
  const windows=[{name:'5 hours',remaining:57}];
  assert.deepEqual(footerReadings({windows,balance:0}).map(r=>r.label),['余额']);
  assert.deepEqual(footerReadings({windows}).map(r=>r.label),['额度 5h']);
  assert.deepEqual(footerReadings({}),[]);
});

import {summary} from '../mods/session-footer/summary.js';

test('Key 金额与余额独立显示，保留零值',()=>{
  assert.equal(summary({amount:0},{kind:'balance',balance:'¥0'}).line,'$0.00　余 ¥0');
  assert.equal(summary({amount:0.42,partial:true},null).line,'≥$0.42');
});
test('订阅固定先短窗口再周窗口',()=>{
  const card={kind:'subscription',windows:[{name:'7 days',remaining:0},{name:'5 hours',remaining:72}]};
  assert.equal(summary({amount:8},card).line,'5h 72%　周 0%');
});
test('切换后按当前终端状态显示占位',()=>{
  assert.equal(summary(null,null,true).line,'…');
  assert.equal(summary(null,null,false).line,'待关联');
});

test('主会话迟到的账单不会覆盖已选中的子 Agent',async()=>{
  const {readFile}=await import('node:fs/promises');
  const model=await import('../mods/session-footer/model.js');
  const source=await readFile(new URL('../mods/session-footer/main.js',import.meta.url),'utf8');
  const body=source.replace(/^import .*;$/gm,'').replace('export default class Footer','return class Footer');
  const terms=['t1','t2'].map((address,i)=>({address,created_ms:i,foreground:{pid:i+1},labels:i?{'workbench.child.kind':'worker'}:{}}));
  let selected='t1';
  const requests=new Map(),jobs=[];
  const ui=()=>new Proxy({}, {get:()=>()=>ui()});
  const bindings={...model,summary,View:class {},focused:()=>({shown:selected}),terminals:()=>terms,
    props:()=>({}),theme:()=>({}),checking:()=>true,appHome:()=>'',div:ui,h_flex:ui,
    Popover:{new:ui},localStorage:{getItem:()=>null,setItem(){}},
    exec:(_cmd,args)=>new Promise(resolve=>requests.set(args[1],resolve))};
  const Footer=Function(...Object.keys(bindings),body)(...Object.values(bindings));
  const footer=new Footer(),cx={focus_handle:ui,spawn:job=>jobs.push(job({notify(){}}))};
  footer.init({},cx);
  let visible;
  footer.detail=data=>{visible=data.line;return ui();};
  const key=term=>JSON.stringify([term.address,model.modelReadingKey(term),term.created_ms,'']);
  const finish=(address,amount)=>requests.get(address)({code:0,stdout:JSON.stringify({route:{sessionId:address,bill:{amount}}})});
  footer.load(cx,'t1',key(terms[0]),15000);
  selected='t2';footer.load(cx,'t2',key(terms[1]),15000);
  footer.render();assert.equal(visible,'…');
  finish('t2',2);await jobs[1];
  finish('t1',1);await jobs[0];
  footer.render();assert.equal(visible,'$2.00');
  selected='t1';footer.render();assert.equal(visible,'$1.00');
});

test('两个打开的 rollout 只接受唯一的用户主会话',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {primaryThreadQuery}=await import('../mods/agents-order/identity.js');
  const ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
  const setup=`create table threads(id,thread_source,source); insert into threads values('${ids[0]}','user','cli'),('${ids[1]}','worker','other');`;
  const run=extra=>execFileSync('sqlite3',[':memory:',setup+extra+primaryThreadQuery(ids)],{encoding:'utf8'}).trim();
  assert.equal(run(''),ids[0]);
  assert.equal(run("update threads set thread_source='user';"),'');
});
