import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

// Pi 的终端渲染包由宿主提供；这里仅隔离模块加载，直接验证上下文字段。
registerHooks({resolve(specifier,context,next){
  if(specifier==='@earendil-works/pi-tui')return {shortCircuit:true,url:'data:text/javascript,export const visibleWidth=()=>0,truncateToWidth=x=>x'};
  return next(specifier,context);
}});
const {piContextFields}=await import('../mods/native-status/pi.ts');
test('Pi 仅在当前分支已有压缩且读数缺失时显示压缩事实',()=>{
  const rows=['$0.01'];
  const manager={getBranch:()=>[{type:'compaction'}]};
  assert.deepEqual(piContextFields(null,manager,rows),['ctx compacted',...rows]);
  assert.equal(piContextFields(0,manager,rows),rows);
  assert.equal(piContextFields(2,manager,rows),rows);
  assert.equal(piContextFields(undefined,{getBranch:()=>[]},rows),rows);
});
