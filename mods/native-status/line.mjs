// 五种输入区共用的单行字段顺序；所有颜色由终端主题提供。
import {homedir} from 'node:os';
export function line({model,mode,cwd,percent},billing=[]) {
  const home=homedir();
  const path=cwd===home?'~':cwd?.startsWith(home+'/')?'~'+cwd.slice(home.length):cwd;
  const context=Number.isFinite(percent)&&percent>=0&&percent<=100?`上下文已用 ${Math.round(percent)}%`:null;
  return [model,mode,path,context,...billing].filter(Boolean).map(value=>String(value).replace(/[\x00-\x1f\x7f]/g,' ')).join(' · ');
}
