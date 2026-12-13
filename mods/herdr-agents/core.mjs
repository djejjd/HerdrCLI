// 仅启动交互式 Codex；所有 hc 调用保留参数边界，终端正文不进入错误输出。
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {watch,realpathSync} from 'node:fs';
import {isAbsolute,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const execute=promisify(execFile);
const server=fileURLToPath(new URL('./server.mjs',import.meta.url));

async function hc(argv){
  const {stdout}=await execute('hc',argv,{timeout:90000,maxBuffer:8*1024*1024}).catch(()=>{throw Error('hc-unconfirmed')});
  try{return JSON.parse(stdout)}catch{throw Error('invalid-core-response')}
}

// 在订阅就绪后读取游标，避免查询与订阅之间丢失提交。
export function waitForEvents(dir,read,seconds,signal){
  return new Promise((resolve,reject)=>{
    const watcher=watch(dir,check);
    const timer=setTimeout(()=>finish([]),seconds*1000);
    function finish(rows,error){
      clearTimeout(timer);
      watcher.close();
      signal?.removeEventListener('abort',cancel);
      if(error) reject(error);else resolve(rows);
    }
    function check(){
      try{const rows=read();if(rows.length) finish(rows)}catch{finish(null,Error('event-read'))}
    }
    function cancel(){finish(null,Error('cancelled'))}
    watcher.once('error',()=>finish(null,Error('event-watch')));
    signal?.addEventListener('abort',cancel,{once:true});
    if(signal?.aborted) cancel();else check();
  });
}

// 子终端使用独立进程，避免复用其他会话的 MCP 身份。
export function launchArgs(parent,a,nonce,dir,{cwd,supervisorFirst=false}){
  const key='mcp_servers.herdr_agents.';
  const args=['run','--json','--bg','--parent',parent,'--cwd',cwd,'--name','ha-'+nonce.slice(0,16),'--label','workbench.name='+a.name];
  if(a.lifetime==='resident') args.push('--outlive-parent');
  args.push('--','/usr/bin/env','codex','--no-daemon','-s',a.sandbox);
  if(a.model!=='inherit') args.push('-m',a.model);
  // 子方只能免确认提交和对话。授权不延伸至 Shell 或其他 MCP。
  if(supervisorFirst){
    for(const tool of ['message','report']) args.push('-c',`${key}tools.${tool}.approval_mode="approve"`);
  }
  args.push('-c',key+'command='+JSON.stringify(process.execPath),
    '-c',key+'args='+JSON.stringify([server,'--store',dir,'--root',cwd]),'-c',key+'env_vars=["HC_TERMINAL_ID"]',
    '任务 '+a.id+' 已派给你。启动时优先使用 herdr_agents 提供的任务说明；若任务说明尚未到达，再用 status 读取。交件或阻塞时使用 report，等待父方裁决。');
  return args;
}

export function core(dir,root,supervisorFirst=false){
  async function observe(address){
    const t=await hc(['get',address,'--json']);
    return {address:t.address,parent:t.parent,state:t.state,status:t.status?.state??null,app:t.status?.app??null,
      turn:t.turn,updated:t.status_ms,firstMessage:t.first_message?.sent??null};
  }
  async function codex(address){
    const t=await observe(address);
    if(t.address!==address||t.state!=='live'||t.app!=='codex') throw Error('codex-unconfirmed');
    return t;
  }
  return {
    observe,
    wait:(read,seconds,signal)=>waitForEvents(dir,read,seconds,signal),
    async launch(parent,a,nonce){
      const cwd=realpathSync(a.cwd);
      const sub=relative(realpathSync(root),cwd);
      if(!isAbsolute(a.cwd)||isAbsolute(sub)||sub==='..'||sub.startsWith('..'+sep)) throw Error('workspace-scope');
      if(!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(a.model)) throw Error('invalid-model');
      return hc(launchArgs(parent,a,nonce,dir,{cwd,supervisorFirst}));
    },
    async send(address,text){
      await codex(address);
      const result=await hc(['send','--json','--',address,'Herdr 协作消息\n'+text]);
      return {turn:result.turn??null,started:result.started??null};
    },
    async interrupt(address){
      await codex(address);
      const result=await hc(['interrupt','--json',address]);
      const observed=await observe(address);
      return {confirmed:observed.app==='codex'&&observed.state==='live'&&observed.status==='idle'&&
        result.outcome==='stopped'};
    }
  };
}

// 解析真实 core 快照及增量；只转发终端 ID 和待处理类别。
export function attentionChanges(message){
  function classify(address,data){
    if(!/^t[a-z0-9]+$/.test(address)||!data)return [];
    if(data.state==='finished')return [[address,null]];
    if(!Object.hasOwn(data,'status'))return [];
    if(data.status?.state!=='blocked')return [[address,null]];
    const explicit=/^(permission required|approval required|awaiting approval|待权限|请求权限)(?:$|[\s|｜:：])/iu;
    const permission=data.status.kind==='permission'||(!data.status.kind&&explicit.test(data.title??''));
    return [[address,permission?'permission':'attention']];
  }
  if(Array.isArray(message.terminals))return message.terminals.flatMap(t=>classify(t.address,t));
  const event=message.params;
  return event?classify(event.terminal,event.data):[];
}
