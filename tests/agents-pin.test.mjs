// 记录行渲染器实际生成的图钉样式，并执行其悬停回调。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../mods/agents-order/main.js', import.meta.url), 'utf8');
const expression = source.match(/const pin = (div\(\)[\s\S]*?\.child\(svg\([^\n]+);/)[1];
const t = {accent:'accent', dim:'dim', hover:'hover', foreground:'foreground'};
for (const isPinned of [false, true]) {
  test(`图钉在行内外与按钮悬停时的样式 pinned=${isPinned}`, () => {
    for (const hovered of [null, 't1']) {
      const styles = {};
      let onHover;
      function element(target) {
        const node = new Proxy({}, {get: (_, key) => value => {
          if (key === 'hover') onHover = value;
          else target[key] = value;
          return node;
        }});
        return node;
      }
      runInNewContext(expression, {a:{address:'t1'}, t, isPinned, hovered,
        div:() => element(styles), svg:() => element({}), shared:() => false});
      assert.equal(styles.opacity, Number(isPinned || hovered === 't1'));
      assert.equal(styles.text_color, isPinned ? t.accent : t.dim);
      const hoverStyles = {...styles};
      onHover(element(hoverStyles));
      assert.equal(hoverStyles.bg, t.hover);
      assert.equal(hoverStyles.text_color, styles.text_color);
      assert.equal(hoverStyles.tooltip, undefined);
    }
  });
}
