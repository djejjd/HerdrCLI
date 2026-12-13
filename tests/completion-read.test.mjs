import test from 'node:test';
import assert from 'node:assert/strict';
import {completionIcon} from '../mods/agents-order/completion-read.js';

test('没有状态包时 working 转 idle 会清除旧运行提示', () => {
  const state = {};
  assert.equal(completionIcon(state, {status:'working', now:1, focused:false}), 'working');
  assert.equal(completionIcon(state, {status:'idle', now:2, focused:false}), 'idle');
});

test('完成提示仍可在 idle 后保留给用户阅读', () => {
  const state = {};
  completionIcon(state, {status:'working', now:1, focused:false});
  assert.equal(completionIcon(state, {status:'done', now:2, focused:true}), 'completed');
  assert.equal(completionIcon(state, {status:'idle', now:3, focused:true}), 'completed');
});

test('后台未读保留，首次查看满五秒才结束', () => {
  const state = {};
  const render = (now, focused) => completionIcon(state, {status:'done', now, focused});
  assert.equal(render(0, false), 'completed');
  assert.equal(render(90000, false), 'completed');
  assert.equal(state.deadline, null);
  assert.equal(render(91000, true), 'completed');
  assert.equal(render(95999, true), 'completed');
  assert.equal(render(96000, true), 'idle');
  assert.equal(state.deadline, null);
});

test('已查看后切到其他会话立即结束，下一轮重新提示', () => {
  const state = {};
  const render = (now, focused, otherSessionFocused, status = 'done') =>
    completionIcon(state, {status, now, focused, otherSessionFocused});
  assert.equal(render(0, true, false), 'completed');
  assert.equal(render(10, false, false), 'completed'); // 窗口暂时失焦
  assert.equal(render(20, false, true), 'idle');
  assert.equal(state.deadline, null);
  assert.equal(render(21, true, false), 'idle');
  assert.equal(render(30, false, true, 'working'), 'working');
  assert.equal(render(40, false, true), 'completed');
});
