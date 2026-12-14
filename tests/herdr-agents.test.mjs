import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createTasks, definitions} from '../mods/herdr-agents/tasks.mjs';

const contract = {id:'probe',name:'测试助手',request:'核对耗时',goal:'测量基线',scope:'只读',cwd:process.cwd(),
  sandbox:'read-only',model:'test',acceptance:'返回实测结果',lifetime:'temporary',endCondition:'父方复核后结束'};
function fixture() {
  const calls=[];
  const host={
    launch:async()=>{calls.push('launch');return {address:'t2',parent:'t1',state:'live'}},
    observe:async()=>({state:'live',status:'working',agent:'codex'}),
    send:async()=>{calls.push('send');return {turn:1}},
    interrupt:async()=>({confirmed:false})
  };
  const tasks=createTasks(new DatabaseSync(':memory:'),host);
  return {tasks,host,calls};
}
test('六项工具与启动约束',async()=>{
  const {tasks,calls}=fixture();
  assert.equal(definitions.length,6);
  for(const field of ['scope','lifetime','endCondition']){
    await assert.rejects(tasks.call('t1','dispatch',{...contract,[field]:''}));
  }
  assert.equal(calls.length,0);
});
test('启动重试、终端身份和中断确认',async()=>{
  const {tasks,calls}=fixture();
  await tasks.call('t1','dispatch',contract);
  await tasks.call('t1','dispatch',contract);
  assert.deepEqual(calls,['launch']);
  await assert.rejects(tasks.call('t3','message',{id:'probe',round:1,mode:'append',text:'hi'}));
  await assert.rejects(tasks.call('t1','message',{id:'probe',round:1,mode:'interrupt',text:'hi'}));
  assert.deepEqual(calls,['launch']);
});
test('通知失败仍可取件，返修隔离旧轮次',async()=>{
  const {tasks,host}=fixture();
  await tasks.call('t1','dispatch',contract);
  host.send=async()=>{throw Error('transport')};
  const report={id:'probe',round:1,kind:'review',summary:'ok',evidence:'fixture exit=0',ruling:'无',next:'无'};
  const saved=await tasks.call('t2','report',report);
  assert.equal(saved.notification,'unconfirmed');
  const status=await tasks.call('t1','status',{id:'probe'});
  assert.equal(status.delivery.summary,'ok');
  host.send=async()=>({turn:2});
  await tasks.call('t1','decide',{id:'probe',round:1,decision:'revise',text:'补实测'});
  await assert.rejects(tasks.call('t2','report',report));
});
test('启动失败保留阶段，重复请求不盲目再启动',async()=>{
  const {tasks,host,calls}=fixture();
  host.launch=async()=>{calls.push('attempt');throw Error('timeout')};
  await tasks.call('t1','dispatch',contract);
  const result=await tasks.call('t1','dispatch',contract);
  assert.equal(result.state,'launch-unconfirmed');
  assert.deepEqual(calls,['attempt']);
});

test('权限提醒按一段连续等待去重，解除后可再提醒',async()=>{
  const {tasks,calls}=fixture();
  await tasks.call('t1','dispatch',contract);
  for(const kind of ['permission','permission',null,'attention']){
    await tasks.attention('t1','t2',kind);
  }
  assert.deepEqual(calls,['launch','send','send']);
  const task=await tasks.call('t1','status',{id:'probe'});
  assert.equal(task.attention,'attention');
  await tasks.attention('t3','t2','permission');
  assert.deepEqual(calls,['launch','send','send']);
});

import {attentionChanges} from '../mods/herdr-agents/core.mjs';
test('实际 OSC 分类优先于标题，普通提问保持待回应',()=>{
  const packet=kind=>({params:{terminal:'t2',data:{status:{state:'blocked',kind}}}});
  assert.deepEqual(attentionChanges(packet('permission')),[['t2','permission']]);
  assert.deepEqual(attentionChanges(packet('reply')),[['t2','attention']]);
});

test('只读查询可识别，有副作用的工具保持写操作标记',()=>{
  for(const definition of definitions){
    const readOnly=['status','wait'].includes(definition.name);
    assert.equal(definition.annotations.readOnlyHint,readOnly);
  }
});

test('子会话初始化可取得自己的派工，其他终端看不到',async()=>{
  const {tasks}=fixture();
  await tasks.call('t1','dispatch',contract);
  assert.ok(tasks.assignment('t2').includes(contract.acceptance));
  assert.equal(tasks.assignment('t3'),undefined);
});

test('主管和子方都能发现六项工具，缺身份时明确禁止替代派工',async()=>{
  const {tasks}=fixture();
  await tasks.call('t1','dispatch',contract);
  for(const actor of ['t1','t2','']){
    const text=tasks.instructions(actor);
    for(const {name} of definitions) assert.ok(text.includes(name));
    assert.match(text,/禁止.*codex exec/);
    assert.equal(text.includes(contract.acceptance),actor==='t2');
  }
  assert.match(tasks.instructions(''),/missing-terminal/);
  await assert.rejects(tasks.call('','status',{}),/missing-terminal/);
});

test('双向对话保留已验收轮次，拒绝子方中断、错挂和离线终端',async()=>{
  const {tasks,host}=fixture(),sent=[];
  host.observe=async address=>({address,parent:address==='t2'?'t1':null,state:'live',app:'codex'});
  host.send=async(target,text)=>sent.push({target,text});
  await tasks.call('t1','dispatch',contract);
  const args={id:'probe',round:1,mode:'append',text:'补充说明'};
  const chat=(actor,opts)=>tasks.call(actor,'message',{...args,...opts});
  await chat('t2');
  assert.equal(sent[0].target,'t1');
  assert.match(sent[0].text,/t2/);
  await assert.rejects(chat('t2',{mode:'interrupt'}),/parent-only/);
  await tasks.call('t2','report',{id:'probe',round:1,kind:'review',summary:'ok',evidence:'fixture',ruling:'无',next:'无'});
  await tasks.call('t1','decide',{id:'probe',round:1,decision:'accept',text:'通过'});
  await chat('t1');await chat('t2');
  assert.deepEqual(sent.slice(-2).map(x=>x.target),['t2','t1']);
  assert.equal((await tasks.call('t1','status',{id:'probe'})).state,'accepted');
  await assert.rejects(chat('t2',{round:2}),/stale-round/);
  for(const change of [{parent:'t3'},{state:'finished'},{app:'python'}]){
    host.observe=async()=>({address:'t2',parent:'t1',state:'live',app:'codex',...change});
    await assert.rejects(chat('t1'),/dialog-unconfirmed/);
  }
  assert.equal(sent.length,4);
});

import {launchArgs} from '../mods/herdr-agents/core.mjs';
test('子会话固定父终端、独立交互进程和同一任务库',()=>{
  const argv=launchArgs('t1',contract,'1234','/tmp/test store',{cwd:contract.cwd});
  assert.equal(argv[argv.indexOf('--parent')+1],'t1');
  assert.ok(argv.includes('--no-daemon'));
  assert.ok(!argv.includes('exec'));
  assert.ok(argv.some(v=>v.includes('/tmp/test store')));
  assert.ok(argv.some(v=>v.includes('HC_TERMINAL_ID')));
});

test('派工只认调用者本人，拒绝代理父地址，状态按真实直属关系更新',async()=>{
  const {tasks,host,calls}=fixture();
  assert.match(tasks.instructions('t46'),/当前终端 t46/);
  assert.match(tasks.instructions('t46'),/禁止.*另开主管/);
  await assert.rejects(tasks.call('t46','dispatch',{...contract,parent:'t1'}),/unknown-field/);
  assert.equal(calls.length,0);
  host.launch=async parent=>({address:'t2',parent});
  let parent='t1';
  host.observe=async address=>({address,parent,app:'codex',state:'live'});
  const result=await tasks.call('t46','dispatch',contract);
  assert.equal(result.parent,'t46');
  assert.equal(result.directChild,false);
  parent='t46';
  assert.equal((await tasks.call('t46','status',{id:'probe'})).directChild,true);
  host.observe=async()=>{throw Error('unknown')};
  assert.equal((await tasks.call('t46','status',{id:'probe'})).directChild,false);
});

test('验收后仍把权限先报主管，去重并在解除或退出后清理',async()=>{
  const {tasks,host}=fixture(),notices=[];
  await tasks.call('t1','dispatch',contract);
  await tasks.call('t2','report',{id:'probe',round:1,kind:'review',summary:'ok',evidence:'fixture',ruling:'无',next:'无'});
  await tasks.call('t1','decide',{id:'probe',round:1,decision:'accept',text:'通过'});
  host.send=async(address,text)=>notices.push({address,text});
  const status=()=>tasks.call('t1','status',{id:'probe'});
  await tasks.attention('t1','t2','permission');
  await tasks.attention('t1','t2','permission');
  assert.equal(notices.length,1);
  assert.equal(notices[0].address,'t1');
  assert.match(notices[0].text,/不得代批/);
  assert.equal((await status()).attentionNotification,'submitted');
  host.send=async()=>{throw Error('offline')};
  await tasks.attention('t1','t2',null);
  await tasks.attention('t1','t2','permission');
  assert.equal((await status()).attentionNotification,'unconfirmed');
  for(const [child,kind] of attentionChanges({terminals:[{address:'t2',state:'finished'}]})){
    await tasks.attention('t1',child,kind);
  }
  assert.equal((await status()).attention,null);
  assert.equal((await status()).state,'accepted');
  assert.match(tasks.instructions('t2'),/先向主管/);
});

test('只有显式启用时才为子方的对话与交件预授权',()=>{
  const options={cwd:contract.cwd,supervisorFirst:true};
  const argv=launchArgs('t1',contract,'1234','/tmp/test',options);
  assert.deepEqual(argv.filter(v=>typeof v==='string'&&v.includes('approval_mode=')),[
    'mcp_servers.herdr_agents.tools.message.approval_mode="approve"',
    'mcp_servers.herdr_agents.tools.report.approval_mode="approve"']);
  assert.equal(argv[argv.indexOf('--cwd')+1],contract.cwd);
  assert.ok(!launchArgs('t1',contract,'1234','/tmp/test',{cwd:contract.cwd}).some(v=>String(v).includes('approval_mode=')));
});

test('状态观测期间的并发交件不会被游标跳过',async()=>{
  const {host,tasks}=fixture();
  host.wait=read=>read();
  await tasks.call('t1','dispatch',contract);
  const pending=tasks.call('t1','status',{id:'probe'});
  host.send=async()=>{throw Error('offline')};
  await tasks.call('t2','report',{id:'probe',round:1,kind:'review',summary:'ok',evidence:'fixture',ruling:'无',next:'无'});
  const state=await pending;
  assert.equal(state.state,'dispatched');
  const {events}=await tasks.call('t1','wait',{id:'probe',after:state.cursor,seconds:1});
  assert.deepEqual(events.map(e=>e.kind),['review']);
});

test('权限升级通知主管，上一段迟到的失败回执不能覆盖新结果',async()=>{
  const {host,tasks}=fixture();
  await tasks.call('t1','dispatch',contract);
  let rejectOld;
  host.send=()=>new Promise((_,reject)=>{rejectOld=reject});
  const previous=tasks.attention('t1','t2','attention');
  host.send=async()=>({started:true});
  await tasks.attention('t1','t2','permission');
  const status=()=>tasks.call('t1','status',{id:'probe'});
  assert.equal((await status()).attentionNotification,'submitted');
  await tasks.attention('t1','t2',null);
  await tasks.attention('t1','t2','attention');
  rejectOld(Error('late'));
  await previous;
  assert.equal((await status()).attentionNotification,'submitted');
});
