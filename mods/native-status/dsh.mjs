import {fitQuota} from './line.mjs';
import {quotaCache} from './quota-cache.mjs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const profile=join(process.env.DSH_HOME||join(homedir(),'.dsh'),'profiles','dsh-tui','node_modules','@deepseek-harness-tui','dsh-tui');
const {getRegisteredTuiChannel}=await import(pathToFileURL(join(profile,'lib/types/adapter/channel/host-registry.js')));

export const name='herdr-status';
export const inject=['tuiStatus'];
export function apply(ctx){
  const billing=quotaCache('dsh-tui');
  let previous;
  const refresh=()=>{
    const channel=getRegisteredTuiChannel(ctx);
    const id=channel?.sessionRef?.sessionId?.replace(/^session-/,'');
    const parts=fitQuota(billing(id,channel?.model),process.stdout.columns);
    const text=parts.join(' · ');
    if (text===previous) return;
    previous=text;
    for(let i=0;i<4;i++)ctx.tuiStatus.setField('herdr-fee-'+i,parts[i],{slot:'left-tail',maxCells:32});
  };
  const timer=setInterval(refresh,500);timer.unref();refresh();
  ctx.on('dispose',()=>clearInterval(timer));
}
