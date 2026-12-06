// Codex 每秒读取原生状态快照；后台核账不阻塞资源读取。
import {createInterface} from 'node:readline';
import {quotaCache} from './quota-cache.mjs';
import {compactLine,terminalWidth} from './line.mjs';
const uri='ui://herdr-status/footer';
const billing=quotaCache('codex');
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
      const text=compactLine({model:model.display_name,mode:model.reasoning_level,cwd:thread.workspace?.cwd,percent:thread.usage?.context?.used_percentage},billing(thread.id,model.id??model.slug??model.display_name,JSON.stringify([model.id,model.slug,model.display_name,model.provider])),state.herdr_columns??Infinity,terminalWidth);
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
