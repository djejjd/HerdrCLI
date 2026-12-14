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

test('树中子行对齐父图标中心，嵌套连接线保留，独立列表不变', () => {
  const method = source('main').match(/  subRow\([\s\S]*?\n  }/)[0];
  for (const tree of [true,false]) {
    const view = runInNewContext(`({${method}})`, {div:element,h_flex:element,
      kidStatus:()=>null, icon:element, props:()=>({tree})});
    view.hint = element;
    const row = view.subRow({},{t:{address:'t2'},lines:['│','└']},'t1');
    assert.equal(row.styles.pl, tree ? 17 : 39);
    assert.deepEqual(row.styles.children.map(line => line.styles.w + line.styles.mr), [13,13]);
  }
});

test('分支可换行，悬停显示无零宽字符的完整原名', () => {
  const expression = source('tree-view').match(/\.when\(open && s.active && s.branch, el => el.child\(([\s\S]*?)\)\)\n/)[1];
  const branch = 'feature/agent-sidebar-long-branch-display-verification';
  const {styles} = runInNewContext(expression,{div:element,s:{branch},t:{}});
  assert.equal(styles.child,branch.replace(/([/-])/g,'$1\u200b'));
  assert.equal(styles.tooltip,branch);
});
