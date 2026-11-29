import {balanceLabels} from './line.mjs';
import {execFile} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const profile=join(process.env.DSH_HOME||join(homedir(),'.dsh'),'profiles','dsh-tui','node_modules','@deepseek-harness-tui','dsh-tui');
const {getRegisteredTuiChannel}=await import(pathToFileURL(join(profile,'lib/types/adapter/channel/host-registry.js')));
const reader=join(homedir(),'.config/herdr-app/mods/pane-grid/read.mjs');
export const name='herdr-status';
export const inject=['tuiStatus'];
export function apply(ctx){
  let lastId, previous, child, next=0;
  const refresh=()=>{
    const channel=getRegisteredTuiChannel(ctx);
    const id=channel?.sessionRef?.sessionId?.replace(/^session-/,'');
    if(lastId!==id){lastId=id;previous=undefined;next=0;for(let i=0;i<4;i++)ctx.tuiStatus.setField('herdr-fee-'+i,undefined);}
    if(!id||child||Date.now()<next)return;
    child=execFile(process.execPath,[reader,id,'dsh-tui','native'],{timeout:12000},(error,out)=>{
      child=undefined;
      if(id!==lastId)return;
      next=Date.now()+2000;
      try{const result=JSON.parse(out);const parts=balanceLabels(result?.billing??[],channel.model).filter(Boolean);const text=parts.join(' · ');
        if(!error&&text&&text!==previous){for(let i=0;i<4;i++)ctx.tuiStatus.setField('herdr-fee-'+i,parts[i],{slot:'left-tail',maxCells:32});previous=text;}
        if(result?.complete)next=Date.now()+10000;
      }catch{}
    });
  };
  const timer=setInterval(refresh,500);timer.unref();refresh();
  ctx.on('dispose',()=>{clearInterval(timer);lastId=undefined;child?.kill();});
}
