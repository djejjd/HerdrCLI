// 所有原生状态栏共享短时统计，只在独立后台进程扫描活跃终端。
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,writeFile,rename,open,unlink,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {accountTail} from '../magpie-status/accounts.js';

const run=promisify(execFile);
const root=join(tmpdir(),'herdr-accounts-'+process.getuid());
const snapshot=join(root,'accounts.json'),lock=join(root,'scan.lock');
const script=fileURLToPath(import.meta.url);
const reader=fileURLToPath(new URL('../session-footer/read.mjs',import.meta.url));

async function scan(){
  const {stdout}=await run('hc',['ls','--json'],{timeout:3000});
  const queue=JSON.parse(stdout).terminals.filter(t=>t.state==='live' && t.agent && /^t[a-z0-9]+$/i.test(t.address));
  const routes=[];
  async function worker(){
    while(queue.length){
      const {address}=queue.shift();
      const {stdout}=await run(process.execPath,[reader,address,'active-account'],{timeout:14000});
      const route=JSON.parse(stdout).route;
      if(route?.usage)routes.push(route);
    }
  }
  await Promise.all([worker(),worker()]);
  // 只保存汇总匹配所需字段，省略原始路由与凭据信息。
  const entries=routes.map(({sessionId,usage})=>({sessionId,usage:{provider:usage.provider,account:usage.account,keyId:!!usage.keyId,verifiedKey:usage.verifiedKey}}));
  await writeFile(snapshot+'.tmp',JSON.stringify({time:Date.now(),entries}),{mode:0o600});
  await rename(snapshot+'.tmp',snapshot);
}

export async function footerAccounts(cards){
  await mkdir(root,{recursive:true,mode:0o700});
  let cache;
  try{cache=JSON.parse(await readFile(snapshot,'utf8'));}catch{}
  const age=Date.now()-(cache?.time??0);
  if(age>30000){
    try{
      const handle=await open(lock,'wx',0o600);await handle.close();
      const child=spawn(process.execPath,[script],{detached:true,stdio:'ignore'});
      child.once('error',()=>unlink(lock).catch(()=>{}));child.unref();
    }catch(error){
      if(error.code==='EEXIST' && Date.now()-(await stat(lock).catch(()=>({mtimeMs:Date.now()}))).mtimeMs>180000)await unlink(lock).catch(()=>{});
    }
  }
  return accountTail(cards,age<90000?cache?.entries:null);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await scan();}finally{await unlink(lock).catch(()=>{});}
}
