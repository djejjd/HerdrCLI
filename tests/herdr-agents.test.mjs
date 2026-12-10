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
