// Kimi 的状态命令有 300ms 限时，优先渲染原生会话，额度只读本地缓存接口。
import {sessionBill} from './kimi-billing.mjs';
import {pathToFileURL} from 'node:url';
import {compactLine,terminalWidth} from './line.mjs';

export function kimiLine(state,rows,width=160) {
  const ratio=state.contextUsage;
  return compactLine({model:state.model,mode:state.planMode?'Plan':state.permissionMode,cwd:state.cwd,
    percent:Number.isFinite(ratio)&&ratio>=0&&ratio<=1?ratio*100:null},rows,width,terminalWidth);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  let input='';for await(const chunk of process.stdin)input+=chunk;
  const state=JSON.parse(input);
  const rows=await sessionBill(state.sessionId,state.model).catch(()=>null);
  console.log(kimiLine(state,rows??[],Number(state.columns)||Number(process.env.COLUMNS)||100));
}
