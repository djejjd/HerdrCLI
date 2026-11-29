// Kimi 的状态命令有 300ms 限时，优先渲染原生会话，额度只读本地缓存接口。
import {sessionBill} from './kimi-billing.mjs';
import {pathToFileURL} from 'node:url';
import {compactLine,terminalWidth} from './line.mjs';
import {accountOverview} from '../session-footer/grid-readings.js';
export function kimiLine(state,rows,width=160) {
  const ratio=state.contextUsage;
  return compactLine({model:state.model,mode:state.planMode?'Plan':state.permissionMode,cwd:state.cwd,
    percent:Number.isFinite(ratio)&&ratio>=0&&ratio<=1?ratio*100:null},rows,width,terminalWidth);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  let input='';for await(const chunk of process.stdin)input+=chunk;
  const state=JSON.parse(input);
  let rows=await sessionBill(state.sessionId).catch(()=>null);
  try {
    const response=!rows && await fetch('http://127.0.0.1:3425/v1/magpie/quotas?kept=1',{signal:AbortSignal.timeout(90),redirect:'error'});
    if(response.ok)rows=accountOverview((await response.json()).data,'kimi')?.billing??[];
  } catch { /* 下一次原生刷新重试。 */ }
  console.log(kimiLine(state,rows??[],Number(state.columns)||Number(process.env.COLUMNS)||100));
}
