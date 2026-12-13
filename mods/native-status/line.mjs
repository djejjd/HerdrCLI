// 五种输入区共用的单行字段顺序；所有颜色由终端主题提供。
import {homedir} from 'node:os';
export function line({model,mode,cwd,percent},billing=[]) {
  const home=homedir();
  const path=cwd===home?'~':cwd?.startsWith(home+'/')?'~'+cwd.slice(home.length):cwd;
  const compacted=billing[0]==='ctx compacted';
  const context=Number.isFinite(percent)&&percent>=0&&percent<=100 ? `ctx ${Math.round(percent)}%` : compacted?'ctx compacted':'ctx --';
  return [[model,mode].filter(Boolean).join(' '),path,context,...(compacted?billing.slice(1):billing)]
    .filter(Boolean).join(' · ').replace(/[\x00-\x1f\x7f]/g,' ');
}

// 窄窗按剩余比例选择窗口，保留同一账单中的来源字段。
export function fitQuota(rows,width) {
  if (!(width<80)) return rows;
  const window=/^(?:5h|7d) (\d+)%/;
  const windows=rows.filter(row=>window.test(row));
  if (windows.length<2) return rows;
  const tightest=windows.reduce((a,b)=>Number(b.match(window)[1])<Number(a.match(window)[1])?b:a);
  return rows.filter(row=>!window.test(row) || row===tightest);
}

// 依次缩短目录、推理档位和分隔符；由宿主裁切极窄终端。
export function compactLine(state,billing,width,measure) {
  billing=fitQuota(billing,width);
  const full=line(state,billing);
  if(measure(full)<=width)return full;
  const cwd=state.cwd?.split('/').filter(Boolean).at(-1) || state.cwd;
  const short=line({...state,cwd},billing);
  if(measure(short)<=width)return short;
  const compact=line({...state,cwd,mode:state.mode==='medium'?'med':state.mode},billing);
  return measure(compact)<=width ? compact : compact.replaceAll(' · ','·');
}

// Claude 的 COLUMNS 以终端格计量，组合附标不独占宽度。
export function terminalWidth(text) {
  return Array.from(text).reduce((width,char)=>width+(/\p{M}/u.test(char)?0:/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\uFF01-\uFF60]/u.test(char)?2:1),0);
}

// 路由组的显示名可能是一整段说明，状态栏使用可选择的模型 ID。
export function claudeModelLabel(model) {
  if (model?.id?.startsWith('group/')) return model.id;
  return model?.display_name || model?.id;
}
