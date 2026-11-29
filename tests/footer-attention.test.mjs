import test from 'node:test';
import assert from 'node:assert/strict';
import {attentionCount} from '../mods/agents-order/todo.js';

test('当前窗口按事项去重并保留同一终端的两件待办', () => {
  const base = {id:'one', displayState:'needs_user', source:{space:'here'}};
  const count = attentionCount([base,base,{...base,id:'two',displayState:'review'},
    {...base,id:'else',source:{space:'else'}},{...base,id:'working',displayState:'operation'}], ['here'], []);
  assert.equal(count,2);
  assert.equal(attentionCount([],['here'],[]),0);
});
