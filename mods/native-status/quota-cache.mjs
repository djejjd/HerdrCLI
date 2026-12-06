// 长驻宿主在渲染时同步发现模型变化，丢弃上一模型的在途读取。
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const reader=fileURLToPath(new URL('../pane-grid/read.mjs',import.meta.url));
export function quotaCache(program,refresh=()=>{},execute=execFile) {
  const entries=new Map();
  return function billing(id,model,identity=model) {
    if (!id) return [];
    let entry=entries.get(id);
    if (!entry || entry.identity!==identity) {
      entry={identity,since:entry?Date.now():0,rows:[],next:0};
      entries.set(id,entry);
      if (entries.size>64) entries.delete(entries.keys().next().value);
    }
    if (!model) return [];
    if (!entry.busy && Date.now()>=entry.next) {
      entry.busy=true;
      execute(process.execPath,[reader,id,program,'native',model,String(entry.since)],{timeout:12000},(error,out)=>{
        if (entries.get(id)!==entry) return;
        let rows=[];
        try {
          const result=!error && JSON.parse(out);
          if (result?.sessionId===id && Array.isArray(result.billing)) rows=result.billing;
        } catch { /* 下一轮重读。 */ }
        entry.rows=rows;
        entry.busy=false;
        entry.next=Date.now()+2000;
        refresh();
      });
    }
    return entry.rows;
  };
}
