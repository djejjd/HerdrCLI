// 通过 stdio 提供本机父子任务接口，每个调用的身份来自启动终端。
import {createInterface} from 'node:readline';
import {mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {core} from './core.mjs';
import {createTasks,definitions} from './tasks.mjs';
const {values}=parseArgs({options:{store:{type:'string'},root:{type:'string'},'supervisor-first':{type:'boolean'}}});
const dir=values.store??join(homedir(),'.local','state','herdr-agents');
process.umask(0o077);
mkdirSync(dir,{recursive:true,mode:0o700});
const db=new DatabaseSync(join(dir,'tasks.sqlite'));
const tasks=createTasks(db,core(dir,values.root??process.cwd(),values['supervisor-first']));
const actor=process.env.HC_TERMINAL_ID;
const pending=new Map();
const reply=(id,fields)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...fields})+'\n');
async function handle(line){
  let req;
  try{req=JSON.parse(line)}catch{return reply(null,{error:{code:-32700,message:'Invalid JSON'}})}
  if(!req||typeof req!=='object')return reply(null,{error:{code:-32600,message:'Invalid request'}});
  if(req.method==='notifications/cancelled'){pending.get(req.params?.requestId)?.abort();return}
  if(req.id==null)return;
  const ctrl=new AbortController();
  pending.set(req.id,ctrl);
  try{
    let result;
    switch(req.method){
      case 'initialize':result={protocolVersion:req.params?.protocolVersion??'2025-03-26',capabilities:{tools:{}},instructions:tasks.instructions(actor??''),serverInfo:{name:'herdr_agents',version:'0.1.0'}};break;
      case 'ping':result={};break;
      case 'tools/list':result={tools:definitions};break;
      case 'tools/call':{
        try{
          const value=await tasks.call(actor,req.params?.name,req.params?.arguments??{},ctrl.signal);
          result={content:[{type:'text',text:JSON.stringify(value)}]};
        }catch(e){result={isError:true,content:[{type:'text',text:/^[a-z][a-z-]{0,63}$/.test(e.message)?e.message:'task-operation-failed'}]}}
        break;
      }
      default:return reply(req.id,{error:{code:-32601,message:'Unknown method'}});
    }
    reply(req.id,{result});
  }finally{pending.delete(req.id)}
}
const lines=createInterface({input:process.stdin});
lines.on('line',line=>void handle(line));
lines.on('close',()=>{for(const ctrl of pending.values())ctrl.abort()});

// 父端订阅子终端状态。断线后重订阅并接收初始快照，stdio 结束时释放资源。
async function monitorChildren(){
  if(!/^t[a-z0-9]+$/.test(actor??''))return;
  const {spawn}=await import('node:child_process');
  const {attentionChanges}=await import('./core.mjs');
  let stream,timer,closed=false;
  function connect(){
    if(closed)return;
    stream=spawn('hc',['events','--children-of',actor,'--json'],{stdio:['ignore','pipe','ignore']});
    const reader=createInterface({input:stream.stdout});
    reader.on('line',line=>{
      let message;
      try{message=JSON.parse(line)}catch{return}
      for(const [child,kind] of attentionChanges(message)){
        tasks.attention(actor,child,kind).catch(()=>{});
      }
    });
    stream.on('error',()=>{});
    stream.once('close',()=>{reader.close();if(!closed)timer=setTimeout(connect,2000)});
  }
  lines.once('close',()=>{closed=true;clearTimeout(timer);stream?.kill()});
  if(!lines.closed)connect();
}
void monitorChildren();
