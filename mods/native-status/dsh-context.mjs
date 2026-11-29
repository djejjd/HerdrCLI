import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const profile=join(process.env.DSH_HOME||join(homedir(),'.dsh'),'profiles','dsh-tui','node_modules','@deepseek-harness-tui','dsh-tui');
const {getRegisteredTuiChannel}=await import(pathToFileURL(join(profile,'lib/types/adapter/channel/host-registry.js')));
const {channelContextOccupancy}=await import(pathToFileURL(join(profile,'lib/types/screens/StatusMetrics.js')));
export const name='herdr-session-layout';
export const inject=['tuiStatus'];
export function apply(ctx){
  const displayed=new Map();
  function show(key,text){
    if(displayed.get(key)===text)return;
    displayed.set(key,text);
    ctx.tuiStatus.setField(key,text,{slot:'left-tail',maxCells:32});
  }
  function refresh(){
    const channel=getRegisteredTuiChannel(ctx);
    const cwd=channel?.workingDirectory || channel?.displayCwd || channel?.cwd;
    const home=homedir();
    show('herdr-path',cwd?.startsWith(home+'/') ? '~'+cwd.slice(home.length) : cwd);
    const usage=channel && channelContextOccupancy(channel);
    const percent=usage?.contextWindow>0 ? 100*usage.usedTokens/usage.contextWindow : NaN;
    show('herdr-context',Number.isFinite(percent) ? `上下文已用 ${Number(percent.toFixed(percent<10?1:0))}%` : undefined);
  }
  const timer=setInterval(refresh,500);timer.unref();refresh();
  ctx.on('dispose',()=>clearInterval(timer));
}
