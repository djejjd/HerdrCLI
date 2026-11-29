// Codex 每秒读取原生状态快照；后台核账不阻塞资源读取。
import {createInterface} from 'node:readline';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {compactLine,terminalWidth} from './line.mjs';
const reader=fileURLToPath(new URL('../pane-grid/read.mjs',import.meta.url));
const uri='ui://herdr-status/footer';
const cache=new Map();
function billing(id) {
  if (!id) return [];
  let entry=cache.get(id);
  if (!entry) {entry={rows:[],next:0};cache.set(id,entry);}
  if (!entry.busy && Date.now()>=entry.next) {
    entry.busy=true;
    execFile(process.execPath,[reader,id,'codex','native'],{timeout:12000},(error,stdout)=>{
      let complete=false;
      try {if (!error) {const data=JSON.parse(stdout);if(data?.billing?.some(Boolean)) entry.rows=data.billing;complete=data?.complete;}} catch {}
      entry.busy=false;entry.next=Date.now()+(complete?10000:1500);
      if(cache.size>64) cache.delete(cache.keys().next().value);
    });
  }
  return entry.rows;
}
function respond(method,p={}) {
  switch(method) {
    case 'initialize':return {protocolVersion:p.protocolVersion??'2025-06-18',capabilities:{resources:{},tools:{}},serverInfo:{name:'herdr-status',version:'1'}};
    case 'ping':return {};
    case 'tools/list':return {tools:[{name:'statusline',description:'当前会话状态',inputSchema:{type:'object',properties:{}},_meta:{'openai/ui':{entrypoints:[{type:'statusline',resourceUri:uri}]}}}]};
    case 'tools/call':return {content:[{type:'text',text:uri}]};
    case 'resources/list':return {resources:[{uri,name:'footer',mimeType:'application/json'}]};
    case 'resources/templates/list':return {resourceTemplates:[]};
    case 'resources/read':{
      if(p.uri!==uri)throw Error();
      const state=p._meta?.['com.openai/codex-statusline-state']??{};
      const thread=state.thread??{};
      const model=thread.model??{};
      const text=compactLine({model:model.display_name,mode:[model.provider,model.reasoning_level].filter(Boolean).join(' '),cwd:thread.workspace?.cwd,percent:thread.usage?.context?.used_percentage},billing(thread.id),state.herdr_columns??Infinity,terminalWidth);
      return {contents:[{uri,mimeType:'application/json',text:JSON.stringify({type:'text',children:[text]})}]};
    }
    default:throw Error();
  }
}
for await(const raw of createInterface({input:process.stdin})) {
  let request;
  try {request=JSON.parse(raw);if(request.id==null)continue;console.log(JSON.stringify({jsonrpc:'2.0',id:request.id,result:respond(request.method,request.params)}));}
  catch {console.log(JSON.stringify({jsonrpc:'2.0',id:request?.id??null,error:{code:-32602,message:'Invalid request'}}));}
}
