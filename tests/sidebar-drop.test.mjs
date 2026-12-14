// 通过真实松手入口验证混合侧栏排序，宿主只模拟快照和标签写入。
import test from 'node:test';
import assert from 'node:assert/strict';
import {register} from 'node:module';
const mock = `
export class View {}
export const div=0,image=0,svg=0,h_flex=0,v_flex=0,ScrollHandle=0,InputState=0,Input=0;
export const machines=0,focused=0,run=0,theme=0,settings=0,shared=0,setShared=0,setAgentOrder=0,openOverlay=0,closeOverlay=0,window=0,layout=0,checking=0,home=0,appHome=()=>"/fixture",readTextFile=0,exec=async()=>{throw Error("unavailable")},notify=0;
export const agents=()=>[{address:'a',space:'s'}],props=()=>({tree:true});
export const spaces=()=>[{id:'s',tabs:[{id:'tab'}]}],panes=()=>[{terminal:'b',tab:'tab'}];
export const terminals=()=>globalThis.dropTerminals;
export const hc=async ([,address,label])=>{terminals().find(t=>t.address===address).labels['workbench.order']=label.split('=')[1];return {code:0}};
`;
const url='data:text/javascript,'+encodeURIComponent(mock);
register('data:text/javascript,'+encodeURIComponent(`export function resolve(n,c,next){return ['herdr','gpui-base','gpui-kit'].includes(n)?{url:${JSON.stringify(url)},shortCircuit:true}:next(n,c)}`));
const {default:Agents}=await import('../mods/agents-order/main.js');

test('同组含 shell 时按松手位置写入标签，清除预览后仍保持顺序',async()=>{
  globalThis.dropTerminals=['a','b'].map(address=>({address,state:'live',labels:{}}));
  const members=['a','b'].map(address=>({address,space:'s'}));
  const view=new Agents();
  Object.assign(view,{busy:new Set(),previews:new Map(),drag:{space:'s',address:'a',members,pinned:false,top:0,bottom:80,origin:0,target:0,start:16,y:16,zoom:1,grabOffset:16,centers:[16,56]}});
  let saved;
  let expire;
  const cx={notify(){},spawn(fn){saved=fn(cx)},timer:{after(ms,fn){assert.equal(ms,800);expire=fn;return {cancel(){}}}}};
  let stage = "lift";
  globalThis.localStorage = {setItem(key,value){if(key==="lastLiftStage") stage=value;}};
  view.watchTouchLift(view.drag,cx);
  await saved;
  assert.equal(stage,"device-error");
  view.finishDrag(cx,{position:{x:10,y:50}});
  assert.equal(view.suppressedGrip, 'a');
  view.hoverGrip('a', true, cx);
  view.hoverGrip('b', false, cx);
  assert.equal(view.suppressedGrip, 'a');
  view.hoverGrip('a', false, cx);
  assert.equal(view.suppressedGrip, null);
  assert.deepEqual(view.landing, {address:'a', space:'s'});
  await saved;
  expire(cx);
  assert.equal(view.landing, null);
  view.previews.clear();
  assert.deepEqual(view.grouped(members,globalThis.dropTerminals).map(a=>a.address),['b','a']);
});

test('离手只吸附当前拖拽，续拖恢复浮动，旧回调不能影响下一次',()=>{
  const view=new Agents(), cx={notify(){}};
  const drag={address:'a',start:15,y:49,zoom:1,grabOffset:15,centers:[15,49],target:1};
  view.drag=drag;
  view.touchLifted({},cx);
  assert.ok(!drag.lifted);
  view.touchLifted(drag,cx);
  assert.equal(drag.lifted,true);
  view.moveDrag(49,cx);
  assert.equal(drag.lifted,true);
  view.watchTouchLift=()=>{};
  view.moveDrag(40,cx);
  assert.equal(drag.lifted,false);
  view.cancelDrag(cx);
  view.touchLifted(drag,cx);
  assert.equal(view.drag,null);
});
