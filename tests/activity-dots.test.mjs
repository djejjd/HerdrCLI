import test from 'node:test';
import assert from 'node:assert/strict';
import { activityDots } from '../mods/agents-order/activity-dots.js';

test('八帧共用八个固定点位，每次顺时针点亮连续三点', () => {
  assert.deepEqual(activityDots.map(({x,y}) => [x,y]), [[0,0],[5,0],[10,0],[10,5],[10,10],[5,10],[0,10],[0,5]]);
  for (const {frames, dimFrames} of activityDots) {
    assert.deepEqual(dimFrames, frames.map(frame => frame === "•" ? " " : "•"));
  }
  for (let step = 0; step < 8; step++) {
    const lit = activityDots.flatMap(({frames}, i) => frames[step] === '•' ? [i] : []);
    assert.deepEqual(lit, [step,(step+7)%8,(step+6)%8].sort((a,b) => a-b));
  }
});
