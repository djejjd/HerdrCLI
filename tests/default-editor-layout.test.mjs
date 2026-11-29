// 默认工作区通过侧栏切换终端，编辑器只承载当前标签。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const layout = JSON.parse(readFileSync(new URL('../layouts/agents-order.json', import.meta.url), 'utf8'));

function descendants(node) {
  return [node, ...(node.children ?? []).flatMap(descendants)];
}

test('默认主编辑区只显示当前 tab，禁止额外挂载标签栏', () => {
  const work = descendants(layout).find(node => node.id === 'work');
  assert.ok(work, '缺少工作区');
  const blocks = descendants(work);
  assert.deepEqual(blocks.filter(node => node.content?.tab !== undefined)
    .map(node => node.content.tab), ['active']);
  const tabBars = blocks.filter(node => node.id === 'tabs' || /(?:^|-)tabs$/.test(node.content?.mod ?? ''));
  assert.deepEqual(tabBars.map(node => node.id), [], '工作区出现了额外的标签栏');
});
