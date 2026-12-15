import {syncAlma} from './alma-binding.mjs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

let stage='entry';
function diagnostic() {
  try {writeFileSync(join(homedir(),'.codex','herdr-binding-stage.json'),JSON.stringify({stage,time:Date.now()}),{mode:0o600});} catch {}
}

export function eventBinding(event,terminal,owner,started) {
  if (!['SessionStart','UserPromptSubmit'].includes(event.hook_event_name) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(event.session_id)) return null;
  if (terminal.state!=='live' || terminal.foreground?.name!=='codex' || owner!==terminal.foreground.pid || !Number.isSafeInteger(started)) return null;
  return {address:terminal.address,created_ms:terminal.created_ms,pid:owner,started,sessionId:event.session_id,source:'hook'};
}

function command(program,args) {
  return execFileSync(program==='hc'?join(homedir(),'.local/bin/hc'):program,args,{encoding:'utf8',env:{...process.env,LC_ALL:'C'},timeout:1500,stdio:['ignore','pipe','ignore']});
}

function codexAncestor() {
  let pid=process.ppid;
  for (let depth=0;depth<12 && pid>1;depth++) {
    const match=command('/bin/ps',['-p',String(pid),'-o','ppid=,comm=']).trim().match(/^(\d+)\s+(.+)$/);
    if (!match) break;
    if (match[2].split('/').at(-1)==='codex') return pid;
    pid=Number(match[1]);
  }
  return null;
}

// 用钩子进程开始时间区分同一终端的并发事件，不按文件修改时间猜会话。
export function syncEvent(terminal,event,owner,started,io) {
  const binding=eventBinding(event,terminal,owner,started);
  if(!binding) return 'unverified';
  const entered=io.entered ?? performance.timeOrigin;
  let previous;
  try { previous=JSON.parse(terminal.labels?.['workbench.footer.binding'] ?? 'null'); } catch {}
  const sameOwner=previous?.pid===owner && previous.started===started && previous.created_ms===terminal.created_ms;
  if(sameOwner && previous.entered>=entered && previous.sessionId!==binding.sessionId) return 'changed';
  binding.entered=sameOwner && Number.isFinite(previous.entered) ? Math.max(previous.entered,entered) : entered;
  return syncAlma(terminal,event.session_id,{...io,footer:JSON.stringify(binding)});
}

// 用独立的空 SQLite 文件做进程锁。连接关闭或进程退出均释放，不锁 Codex 的数据库。
export function withBindingLock(path,action,timeout=4000) {
  const {DatabaseSync}=process.getBuiltinModule('node:sqlite');
  const db=new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout=${timeout}; BEGIN IMMEDIATE`);
    return action();
  } finally { db.close(); }
}

async function run() {
  const address=process.env.HC_TERMINAL_ID;
  stage='terminal-environment';
  let input='';
  for await (const chunk of process.stdin) { input+=chunk; if(input.length>1048576) return; }
  const event=JSON.parse(input);
  stage='owner';
  const owner=codexAncestor();
  if (!owner || (process.env.CODEX_THREAD_ID && process.env.CODEX_THREAD_ID!==event.session_id)) return;
  stage='binding-lock';
  withBindingLock(join(homedir(),'.codex','herdr-binding-lock.sqlite'),()=>{
    stage='terminal-read';
    const addresses=/^t[a-z0-9]+$/.test(address ?? '') ? [address] : JSON.parse(command('hc',['ls','--json'])).terminals.filter(item=>item.state==='live' && /^t[a-z0-9]+$/.test(item.address)).map(item=>item.address);
    const matches=addresses.map(id=>JSON.parse(command('hc',['get',id]))).filter(item=>item.foreground?.pid===owner);
    if(matches.length!==1) return;
    const terminal=matches[0];
    if (!['SessionStart','UserPromptSubmit'].includes(event.hook_event_name)) {stage='unsupported-event';return;}
    stage='alma-probe';
    const started=Math.floor(Date.parse(command('/bin/ps',['-p',String(owner),'-o','lstart=']).trim())/1000);
    const result=syncEvent(terminal,event,owner,started,{
      read:id=>JSON.parse(command('hc',['get',id])),
      write:(id,...labels)=>command('hc',['label',id,...labels]),
    });
    stage=result==='bound'?'bound':'alma-'+result;
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await run().catch(()=>{}).finally(diagnostic);
