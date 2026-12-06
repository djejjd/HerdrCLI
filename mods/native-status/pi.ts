// Pi 原生 footer 直接使用当前会话的上下文与模型快照。

import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {visibleWidth,truncateToWidth} from '@earendil-works/pi-tui';
// 依据当前分支的压缩事件补充状态；取得精确比例后交回通用格式化器。
export function piContextFields(percent, manager, rows) {
  if (Number.isFinite(percent)) return rows;
  return manager.getBranch().some(entry => entry.type === 'compaction')
    ? ['ctx compacted', ...rows] : rows;
}

export default function activate(pi) {
  pi.on('session_start',async (_event,ctx)=>{
    const {compactLine}=await import(pathToFileURL(join(homedir(),'.config/herdr-app/mods/native-status/line.mjs')).href);
    const {quotaCache}=await import(pathToFileURL(join(homedir(),'.config/herdr-app/mods/native-status/quota-cache.mjs')).href);
    ctx.ui.setFooter((tui,theme)=>{
      let closed=false;
      const billing=quotaCache('pi',()=>{if(!closed)tui.requestRender();});
      const timer=setInterval(()=>tui.requestRender(),2000);
      return {invalidate(){},dispose(){closed=true;clearInterval(timer);},render(width){
        const rows=billing(ctx.sessionManager.getSessionId(),ctx.model?.id,JSON.stringify([ctx.model?.provider,ctx.model?.id]));
        const pct=ctx.getContextUsage()?.percent;
        const text=compactLine({model:ctx.model?.name??ctx.model?.id,mode:ctx.thinkingLevel,cwd:ctx.cwd,percent:pct},piContextFields(pct, ctx.sessionManager, rows),width,visibleWidth);
        return [truncateToWidth(theme.fg('muted',text),width)];
      }};
    });
  });
}
