// 五种输入区共用的单行字段顺序；所有颜色由终端主题提供。
import {homedir} from 'node:os';
// 只在可见元数据中匹配完整来源标识，订阅窗口保留自己的来源。
export function balanceLabels(rows, ...visible) {
  const normalize = text => text.toLowerCase().replaceAll('_','-');
  const sources = new Set(visible.filter(Boolean).flatMap(text => normalize(text).match(/[a-z0-9_.-]+/g) ?? []));
  return rows.map(row => row?.replace(/(^| · )([a-z0-9_.-]+) 余 (?=[^·])/gi,
    (original, prefix, name) => sources.has(normalize(name)) ? prefix + '余 ' : original));
}

export function line({model,mode,cwd,percent},billing=[]) {
  const home=homedir();
  const path=cwd===home?'~':cwd?.startsWith(home+'/')?'~'+cwd.slice(home.length):cwd;
  const context=Number.isFinite(percent)&&percent>=0&&percent<=100?`上下文已用 ${Math.round(percent)}%`:null;
  return [model,mode,path,context,...balanceLabels(billing,model,mode)].filter(Boolean).map(value=>String(value).replace(/[\x00-\x1f\x7f]/g,' ')).join(' · ');
}

// 宽度不足时先缩短目录和元数据，保留用量字段的数值与归属。
export function compactLine(state,billing,width,measure) {
  const full=line(state,billing);
  if(measure(full)<=width)return full;
  const cwd=state.cwd?.split('/').filter(Boolean).at(-1);
  const short=line({...state,cwd},billing).replace('上下文已用 ','上下文 ');
  if(measure(short)<=width)return short;
  const compact=line({...state,cwd,mode:null},billing).replace('上下文已用 ','上下文 ');
  if(measure(compact)<=width)return compact;
  const usage=line({percent:state.percent},billing).replace('上下文已用 ','上下文 ');
  if(measure(usage)<=width)return usage;
  const dense=usage.replaceAll(' · ','·').replaceAll('余 ','余');
  if(measure(dense)<=width)return dense;
  return dense.replace(/(\d) credits\b/g,'$1积分').replaceAll(' 余','余');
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
