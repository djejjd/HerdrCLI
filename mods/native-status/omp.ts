// OMP 使用原生 status 段显示当前会话账单。切换会话即取消旧读取。
import {balanceLabels} from './line.mjs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

export default function activate(api) {
  let stop = () => {};
  api.on('session_shutdown', () => stop());
  api.on('session_start', (_event, ctx) => {
    stop();
    const id = ctx.sessionManager.getSessionId();
    const reader = join(homedir(), '.config/herdr-app/mods/pane-grid/read.mjs');
    let closed = false, timer, child;
    let previous = '';
    const refresh = () => {
      child = execFile('node', [reader, id, 'omp', 'native'], {timeout:12000}, (error, output) => {
        if (closed) return;
        let complete = false;
        try {
          if (!error) {
            const result = JSON.parse(output);
            const text = balanceLabels(result?.billing??[],ctx.model?.name??ctx.model?.id).filter(Boolean).join(' · ');
            if (text && text !== previous) {
              ctx.ui.setStatus('herdr-billing', text);
              previous = text;
            }
            complete = result?.complete;
          }
        } catch { /* 等待下一次本机读数。 */ }
        timer = setTimeout(refresh, complete ? 10000 : 2000);
      });
    };
    stop = () => {
      closed = true;
      clearTimeout(timer);
      child?.kill();
      ctx.ui.setStatus('herdr-billing', undefined);
    };
    refresh();
  });
}
