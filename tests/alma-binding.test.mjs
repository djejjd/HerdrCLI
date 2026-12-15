// 验证真实前台会话和 Alma 的绑定契约，不依赖真实用户消息。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syncAlma} from '../mods/agents-order/alma-binding.mjs';
const id='01234567-1234-1234-1234-012345678901';
const other='12345678-1234-1234-1234-012345678901';
const terminal={address:'t1',created_ms:5,state:'live',foreground:{name:'codex',pid:42},labels:{}};
function fixture({current=terminal,probe=()=>id,write=()=>{}}={}) {
  return {read:()=>current,probe,write};
}
test('新建、恢复或纠正同目录错绑时只写指定终端',()=>{
  for(const old of [undefined,`codex:id:${other}`]){
    const current={...terminal,labels:{'alma.session':old}};
    const calls=[];
    assert.equal(syncAlma(current,id,fixture({current,write:(...args)=>calls.push(args)})),'bound');
    assert.deepEqual(calls,[['t1',`alma.session=codex:id:${id}`,'alma.session.by=codex-3']]);
  }
});
test('不抢占切换后的终端、并发更新、子任务或其他类型标签',()=>{
  for(const change of [{state:'dead'},{created_ms:6},{foreground:{name:'codex',pid:43}},{foreground:{name:'pi',pid:42}},{labels:{'alma.session':'pi:id:1'}},{labels:{'alma.session':`codex:id:${other}`}}]){
    assert.equal(syncAlma(terminal,id,fixture({current:{...terminal,...change},write:assert.fail})),'changed');
  }
  for(const candidate of [null,other,'invalid'])assert.equal(syncAlma(terminal,id,fixture({probe:()=>candidate,write:assert.fail})),'unverified');
});
test('同一会话重复提交幂等，外部提供商标签不改',()=>{
  for(const [value,expected] of [[`codex:id:${id}`,'bound'],['claude:id:old','foreign']]){
    const current={...terminal,labels:{'alma.session':value,'alma.session.by':'codex-3'}};
    assert.equal(syncAlma(current,id,fixture({current,write:assert.fail})),expected);
  }
});
test('失败明确区分身份查询、重新读取、写入',()=>{
  for(const phase of ['probe','read','write'])assert.equal(syncAlma(terminal,id,{...fixture(),[phase]:()=>{throw Error('sensitive')}}),`failed-${phase}`);
});
test('/new 保留旧主线程时只验证事件所属线程，拒绝未打开或子任务线程',async()=>{
  const {primarySession}=await import('../mods/agents-order/alma-binding.mjs');
  const home=process.env.CODEX_HOME || (await import('node:os')).homedir()+'/.codex';
  const files=[other,id].map(key=>`n${home}/sessions/2026/rollout-test-${key}.jsonl`).join('\n');
  const run=(program,args)=>{
    if(program.endsWith('lsof'))return files;
    assert.ok(!args.at(-1).includes(other));
    return id;
  };
  assert.equal(primarySession(42,id,run),id);
  assert.equal(primarySession(42,id.replace('0123','9999'),run),null);
  assert.equal(primarySession(42,id,program=>program.endsWith('lsof')?files:''),null);
  assert.equal(syncAlma(terminal,id,fixture({probe:(pid,key)=>primarySession(pid,key,run)})),'bound');
});

test('Hook 切换时同时更新两个标签，迟到的旧事件不能覆盖新会话',async()=>{
  const {syncEvent}=await import('../mods/agents-order/session-hook.mjs');
  let current=terminal;
  const writes=[];
  const apply=(key,entered)=>syncEvent(current,{hook_event_name:'UserPromptSubmit',session_id:key},42,10,{
    entered,probe:(_,candidate)=>candidate,read:()=>current,write:(_, ...labels)=>{
      writes.push(labels);
      current={...current,labels:{...current.labels}};
      for(const pair of labels){const i=pair.indexOf('=');current.labels[pair.slice(0,i)]=pair.slice(i+1);}
    },
  });
  assert.equal(apply(id,100),'bound');
  assert.equal(apply(other,200),'bound');
  assert.equal(apply(id,150),'changed');
  assert.equal(writes.length,2);
  assert.equal(current.labels['alma.session'],`codex:id:${other}`);
  assert.equal(JSON.parse(current.labels['workbench.footer.binding']).sessionId,other);
});
test('复核时会话或 footer 已变化，不能再用旧快照写任一标签',async()=>{
  const {syncEvent}=await import('../mods/agents-order/session-hook.mjs');
  for(const labels of [{'alma.session':`codex:id:${other}`},{'workbench.footer.binding':'changed'}]){
    const io=fixture({current:{...terminal,labels},write:assert.fail});
    assert.equal(syncEvent(terminal,{hook_event_name:'SessionStart',session_id:id},42,10,{...io,entered:10}),'changed');
  }
});

test('同会话确认推进时间，过期事件与重复事件均不能倒退',async()=>{
  const {syncEvent}=await import('../mods/agents-order/session-hook.mjs');
  const current={...terminal,labels:{}};
  const apply=(key,entered)=>syncEvent(current,{hook_event_name:'UserPromptSubmit',session_id:key},42,10,{
    entered,probe:(_,candidate)=>candidate,read:()=>current,write:(_, ...labels)=>{
      for(const pair of labels){const i=pair.indexOf('=');current.labels[pair.slice(0,i)]=pair.slice(i+1);}
    },
  });
  apply(other,200);apply(other,400);apply(other,300);
  assert.equal(apply(id,350),'changed');
  assert.equal(JSON.parse(current.labels['workbench.footer.binding']).entered,400);
});
test('跨进程保护读写，失败和正常退出后均释放锁',async t=>{
  const {withBindingLock}=await import('../mods/agents-order/session-hook.mjs');
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {spawnSync}=await import('node:child_process');
  const dir=mkdtempSync(tmpdir()+'/herdr-hook-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=dir+'/guard.sqlite';
  const url=new URL('../mods/agents-order/session-hook.mjs',import.meta.url).href;
  const child=()=>spawnSync(process.execPath,['--input-type=module','-e',`
    import {withBindingLock} from ${JSON.stringify(url)};
    try {withBindingLock(${JSON.stringify(path)},()=>{},30)}
    catch(e){process.exitCode=e.errcode===5?7:1}
  `],{timeout:3000}).status;
  assert.throws(()=>withBindingLock(path,()=>{assert.equal(child(),7);throw Error('interrupted')}),/interrupted/);
  assert.equal(child(),0);
  assert.equal(child(),0);
});
