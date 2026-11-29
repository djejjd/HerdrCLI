// Pi 原生 footer 直接使用当前会话的上下文与模型快照。
import {execFile} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {truncateToWidth} from '@earendil-works/pi-tui';
export default function activate(pi) {
  pi.on('session_start',(_event,ctx)=>{
    ctx.ui.setFooter((tui,theme)=>{
      let rows=[], next=0, pending=false, closed=false;
      return {invalidate(){},dispose(){closed=true;},render(width){
        if (!pending && Date.now()>=next) {
          pending=true;
          execFile(process.execPath,[join(homedir(),'.config/herdr-app/mods/pane-grid/read.mjs'),ctx.sessionManager.getSessionId(),'pi','native'],{timeout:12000},(err,out)=>{
            if(closed)return;
            try {if(!err)rows=JSON.parse(out)?.billing??rows;} catch {}
            next=Date.now()+(rows.length?10000:1500);pending=false;tui.requestRender();
          });
        }
        const pct=ctx.getContextUsage()?.percent;
        const cwd=ctx.cwd.startsWith(homedir()+'/')?'~'+ctx.cwd.slice(homedir().length):ctx.cwd;
        const text=[ctx.model?.name??ctx.model?.id,[ctx.model?.provider,ctx.thinkingLevel].filter(Boolean).join(' '),cwd,Number.isFinite(pct)?`上下文已用 ${Math.round(pct)}%`:null,...rows].filter(Boolean).join(' · ');
        return [truncateToWidth(theme.fg('muted',text),width)];
      }};
    });
  });
}
