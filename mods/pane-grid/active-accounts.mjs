// 状态栏统计本机 Agent，账单来源与账户卡数量不参与计数。
import {mkdir,lstat,open,readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {boundSession} from '../session-footer/model.js';
const run=promisify(execFile);
const live=t=>t?.state==='live' && /^t[a-z0-9]+$/i.test(t.address) &&
  /^(codex|claude|claude-code|dsh-tui|kimi|kimi-code|omp|pi|opencode)$/i.test(t.agent);

export function agentTail(terminals){
  if (!Array.isArray(terminals)) return null;
  const sessions=new Map();
  for (const t of terminals.filter(live)) {
    const key=t.sessionId ? `${t.agent}:${t.sessionId}` : t.address;
    sessions.set(key,sessions.get(key) || t.status==='working');
  }
  return `Active ${[...sessions.values()].filter(Boolean).length} · All ${sessions.size}`;
}

// 不要求账单存在。旧绑定必须同时匹配终端、PID、创建时间和进程启动时间。
async function identify(t){
  try {
    const {stdout}=await run('hc',['get',t.address],{timeout:800});
    const item=JSON.parse(stdout);
    if (item.address!==t.address || item.state!=='live') return null;
    const pid=item.foreground?.pid;
    if (!Number.isSafeInteger(pid) || !item.labels?.['workbench.footer.binding']) return t;
    const start=await run('ps',['-p',String(pid),'-o','lstart='],{timeout:500});
    return {...t,sessionId:boundSession(item,Math.floor(Date.parse(start.stdout.trim())/1000))};
  } catch { return t; }
}

async function scan(){
  const {stdout}=await run('hc',['ls','--json'],{timeout:1500});
  const queue=JSON.parse(stdout).terminals.filter(live);
  const rows=[];
  async function worker(){while(queue.length) rows.push(await identify(queue.shift()));}
  await Promise.all(Array.from({length:4},worker));
  return agentTail(rows);
}

// 共享一轮计数，快照只含时间和两个整数，不保存终端或账户数据。
const cacheDir=join(tmpdir(),`herdr-agent-count-${process.getuid()}`);
async function readCount(path){
  try {
    const {time,text}=JSON.parse(await readFile(path,'utf8'));
    const age=Date.now()-time;
    if (age>=0 && age<3000 && /^Active \d+ · All \d+$/.test(text)) return text;
  } catch { /* 首次运行或上次扫描未完成。 */ }
  return null;
}

export async function footerAccounts(dir=cacheDir,read=scan){
  await mkdir(dir,{recursive:true,mode:0o700});
  const info=await lstat(dir);
  if (!info.isDirectory() || info.uid!==process.getuid() || (info.mode&0o077)) return read();
  const file=join(dir,'count.json'),lock=join(dir,'lock');
  const current=await readCount(file);
  if (current) return current;
  let handle;
  try { handle=await open(lock,'wx',0o600); }
  catch(error){
    if (error.code!=='EEXIST') return read();
    const stat=await lstat(lock).catch(()=>null);
    if (stat && Date.now()-stat.mtimeMs>15000) await unlink(lock).catch(()=>{});
    for (let i=0;i<20;i++) {
      await delay(50);
      const text=await readCount(file);
      if (text) return text;
    }
    return null;
  }
  try {
    const cached=await readCount(file);
    if (cached) return cached;
    const text=await read();
    await writeFile(file+'.tmp',JSON.stringify({time:Date.now(),text}),{mode:0o600});
    await rename(file+'.tmp',file);
    return text;
  } finally {
    await handle.close().catch(()=>{});
    await unlink(lock).catch(()=>{});
  }
}
