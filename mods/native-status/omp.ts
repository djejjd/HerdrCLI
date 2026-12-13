import {fitQuota} from './line.mjs';
// OMP 原生 footer 提供模型、目录和上下文；扩展只追加当前账户。
import {quotaCache} from './quota-cache.mjs';
export default function activate(api) {
  let stop=()=>{};
  api.on('session_shutdown',()=>stop());
  api.on('session_start',(_event,ctx)=>{
    stop();
    const billing=quotaCache('omp');
    let previous;
    const refresh=()=>{
      const model=ctx.model;
      const rows=billing(ctx.sessionManager.getSessionId(),model?.id,JSON.stringify([model?.provider,model?.id]));
      const next=fitQuota(rows,process.stdout.columns).join(' · ');
      if (next===previous) return;
      previous=next;
      ctx.ui.setStatus('herdr-billing',next || undefined);
    };
    const timer=setInterval(refresh,500);
    stop=()=>{clearInterval(timer);ctx.ui.setStatus('herdr-billing',undefined);};
    refresh();
  });
}
