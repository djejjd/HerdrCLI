// Kimi 的渲染限时 300ms，按原生会话 ID 隔离后台核账与读取。
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,open,readFile,rename,stat,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=join(tmpdir(),`herdr-kimi-quota-v2-${process.getuid()}`);
const valid=id=>typeof id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
export function cachedBill(data,id,now) {
  return data?.id===id && now>=data.at && now-data.at<30000 && Array.isArray(data.rows) ? data.rows : null;
}
export async function sessionBill(id,model) {
  if(typeof id==='string') id=id.replace(/^session_/,'');
  if(!valid(id)||!model)return null;
  await mkdir(root,{recursive:true,mode:0o700});
  const file=join(root,id), lock=file+'.lock';
  let data;try{data=JSON.parse(await readFile(file,'utf8'));}catch{}
  const now=Date.now();
  if(data?.model!==model || now-data.at>(data.rows?.length?10000:2000)) {
    try {
      const handle=await open(lock,'wx',0o600);await handle.close();
      const child=spawn(process.execPath,[fileURLToPath(import.meta.url),id,model,String(data && data.model!==model ? now : data?.since??0)],{detached:true,stdio:'ignore'});
      child.once('error',()=>unlink(lock).catch(()=>{}));child.unref();
    } catch(error) {
      if(error.code==='EEXIST' && now-(await stat(lock).catch(()=>({mtimeMs:now}))).mtimeMs>30000)await unlink(lock).catch(()=>{});
    }
  }
  return data?.model===model ? cachedBill(data,id,now) : null;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href && valid(process.argv[2])) {
  const id=process.argv[2],file=join(root,id);
  try {
    const reader=fileURLToPath(new URL('../pane-grid/read.mjs',import.meta.url));
    const {stdout}=await promisify(execFile)(process.execPath,[reader,id,'kimi','native',process.argv[3],process.argv[4]],{timeout:12000});
    const result=JSON.parse(stdout);
    const rows=result?.sessionId===id && result.billing?.some(Boolean)?result.billing:null;
    await writeFile(file+'.tmp',JSON.stringify({id,model:process.argv[3],since:Number(process.argv[4]),at:Date.now(),rows}),{mode:0o600});await rename(file+'.tmp',file);
  } finally {await unlink(file+'.lock').catch(()=>{});}
}
