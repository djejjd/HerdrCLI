// 用轻量 GPUI 替身记录实际子行与分支行的布局属性。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = file => readFileSync(new URL(`../mods/agents-order/${file}.js`, import.meta.url), 'utf8');
function element() {
  const node = new Proxy({styles:{}}, {get(target, key) {
    if (key === 'styles') return target.styles;
    return (value, apply) => {
      if (key === 'when') return value ? apply(node) : node;
      target.styles[key] = value;
      return node;
    };
  }});
  return node;
}

test('树中子行对齐父图标中心，嵌套连接线保留', () => {
  const method = source('main').match(/  subRow\([\s\S]*?\n  }/)[0];
  {
    const view = runInNewContext(`({${method}})`, {div:element,h_flex:element,
      kidStatus:()=>null, icon:element, ROW_GAP:4, CHILD_HEIGHT:26});
    view.hint = element;
    const row = view.subRow({},{t:{address:'t2'},lines:['│','└']},'t1');
    assert.equal(row.styles.pl, 17);
    assert.equal(row.styles.pr, 4);
    assert.deepEqual(row.styles.children.map(line => line.styles.w + line.styles.mr), [13,13]);
  }
});

test('分支可随行宽伸展，悬停保留原名', () => {
  const branch = source('tree-view').split('.when(s.active && s.branch,')[1].split('.when(!open')[0];
  assert.match(branch, /\.flex_1\(\)/);
  assert.doesNotMatch(branch, /\.max_w\(/);
  assert.match(branch, /\.truncate\(\).*\.tooltip\(s.branch\).child\(s.branch\)/);
});

test('主行和内部任务的状态图标共用 4px 右边距', () => {
  const main = source('main');
  const padding = prefix => Number(main.split(prefix).at(-1).match(/\.pr\((\d+)\)/)[1]);
  assert.equal(padding('.id(`ag-${a.address}`)'), 4);
  assert.equal(padding('const virtualRow ='), 4);
});
