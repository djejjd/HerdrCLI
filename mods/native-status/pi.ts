// Pi 原生 footer 直接使用当前会话的上下文与模型快照。
import {execFile} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {visibleWidth,truncateToWidth} from '@earendil-works/pi-tui';
// 依据当前分支的压缩事件补充状态；取得精确比例后交回通用格式化器。
export function piContextFields(percent, manager, rows) {
  if (Number.isFinite(percent)) return rows;
  return manager.getBranch().some(entry => entry.type === 'compaction')
    ? ['上下文已压缩', ...rows] : rows;
}

export default function activate(pi) {
  pi.on('session_start',async (_event,ctx)=>{
    const {compactLine}=await import(pathToFileURL(join(homedir(),'.config/herdr-app/mods/native-status/line.mjs')).href);
    ctx.ui.setFooter((tui,theme)=>{
      let rows=[], timer, pending=false, closed=false;
      return {invalidate(){},dispose(){closed=true;clearTimeout(timer);},render(width){
        if (!pending && !timer) {
          pending=true;
          execFile(process.execPath,[join(homedir(),'.config/herdr-app/mods/pane-grid/read.mjs'),ctx.sessionManager.getSessionId(),'pi','native'],{timeout:12000},(err,out)=>{
            if(closed)return;
            let complete=false;
            try {if(!err){const data=JSON.parse(out);rows=data?.billing??rows;complete=data?.complete;}} catch {}
            pending=false;
            timer=setTimeout(()=>{timer=undefined;tui.requestRender();},complete?10000:1500);
            tui.requestRender();
          });
        }
        const pct=ctx.getContextUsage()?.percent;
        const text=compactLine({model:ctx.model?.name??ctx.model?.id,mode:[ctx.model?.provider,ctx.thinkingLevel].filter(Boolean).join(' '),cwd:ctx.cwd,percent:pct},piContextFields(pct, ctx.sessionManager, rows),width,visibleWidth);
        return [truncateToWidth(theme.fg('muted',text),width)];
      }};
    });
  });
}
