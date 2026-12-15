// 只同步本地前台 Codex 的主会话，避免同目录、多任务或复用终端时串线。
import {execFileSync} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {primaryThreadQuery} from './identity.js';

// 仅查询文件名和线程类型，单个候选也必须确认是用户主线程。
export function primarySession(pid,expected,run=execFileSync) {
  const opts={encoding:'utf8',timeout:1500,stdio:['ignore','pipe','ignore']};
  const files=run('/usr/sbin/lsof',['-nP','-Fn','-p',String(pid)],opts);
  const home=process.env.CODEX_HOME || join(homedir(),'.codex');
  const ids=new Set();
  for (const file of files.split('\n')) {
    if(!file.startsWith('n'+join(home,'sessions')+'/')) continue;
    const id=file.match(/\/rollout-.*-([a-f0-9-]{36})\.jsonl$/i)?.[1];
    if(id) ids.add(id);
  }
  // /new 后进程可能仍持有旧主线程，只核验当前事件所指的会话。
  if(!ids.has(expected)) return null;
  return run('/usr/bin/sqlite3',['-readonly',join(home,'state_5.sqlite'),primaryThreadQuery([expected])],opts).trim() || null;
}

// 事件和进程必须相符。读取身份期间终端或标签有变化则让下一次事件处理。
export function syncAlma(terminal,id,{probe=primarySession,read,write,footer}) {
  const {address,foreground,labels={}}=terminal;
  const previous=labels['alma.session'];
  const foreign=previous && !previous.startsWith('codex:id:');
  if(foreign && !footer) return 'foreign';
  if(!/^t[a-z0-9]+$/.test(address) || terminal.state!=='live' || foreground?.name!=='codex'
    || !Number.isSafeInteger(foreground.pid) || foreground.pid<=0 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return 'unverified';
  const value='codex:id:'+id;
  let phase='probe';
  try {
    if(probe(foreground.pid,id)!==id) return 'unverified';
    const updates=[];
    if(!foreign && (previous!==value || labels['alma.session.by']!=='codex-3'))
      updates.push('alma.session='+value,'alma.session.by=codex-3');
    if(footer && labels['workbench.footer.binding']!==footer) updates.push('workbench.footer.binding='+footer);
    if(!updates.length) return foreign?'foreign':'bound';
    phase='read';
    const now=read(address);
    if(now.address!==address || now.created_ms!==terminal.created_ms || now.state!=='live'
      || now.foreground?.name!=='codex' || now.foreground.pid!==foreground.pid
      || now.labels?.['workbench.footer.binding']!==labels['workbench.footer.binding']
      || now.labels?.['alma.session']!==previous || now.labels?.['alma.session.by']!==labels['alma.session.by']) return 'changed';
    phase='write';
    write(address,...updates);
    return foreign?'foreign':'bound';
  } catch {return 'failed-'+phase;}
}
