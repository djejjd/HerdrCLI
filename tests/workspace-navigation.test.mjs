import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {navigate, workspaceState} from '../mods/agents-order/navigation.js';

const spaces=[{id:'one',name:'api',active:true},{id:'two',name:'api',machine:'dev'}];
function fixture(){
  const calls=[];
  const view={folds:new Set(['["space","two"]']),spacePins:new Set(),
    toggle(key){this.folds.delete(key)},showItems(address){calls.push(['todo',address])}};
  return {view,calls,go:request=>navigate(view,request,{spaces,run:(...args)=>calls.push(args)})};
}
test('选择同名项目按 ID 展开，交由宿主恢复上次标签，不创建新终端',()=>{
  const {view,calls,go}=fixture();go({space:'two'});
  assert.equal(view.folds.size,0);
  assert.deepEqual(calls,[['space.select',{id:'two'}]]);
  go({space:'gone'});assert.equal(calls.length,1);
});
test('切换机器后记住上一个项目，无工作区时仍可返回',()=>{
  const {view,calls,go}=fixture();go({machine:'empty'});
  assert.deepEqual(calls,[['layout.hide',{id:'work'}]]);
  assert.equal(workspaceState(view,spaces,[]).name,'empty');
  go({machine:null});assert.deepEqual(calls.slice(-2),[['layout.show',{id:'work'}],['space.select',{id:'one'}]]);
});
test('待办入口不切换工作区，切换工作区时退出待办',()=>{
  const {view,calls,go}=fixture();go({attention:true});assert.deepEqual(calls,[['todo',undefined]]);
  view.mode='todo';go({space:'one'});assert.equal(view.mode,'agents');
});

// 运行真实工具栏入口与回调，宿主只替代元素构造、浮层和共享状态。
function toolbar(count){
  const source=readFileSync(new URL('../mods/agents-order-chrome/main.js',import.meta.url),'utf8');
  const controls=new Map(),state=new Map([['sidebar.attentionCount',count]]);
  let props={};
  function element(){
    const node=new Proxy({}, {get:(_,key)=>(value,callback)=>{
      if(key==='id') controls.set(value,node);
      if(key==='when' && value) callback(node);
      if(key==='on_click') controls.set(node,value);
      return node;
    }});
    return node;
  }
  const Chrome=runInNewContext(source.replace(/^import .*$/gm,'').replace('export default class','class')+'\nWorkspaceChrome',{
    View:class{},div:element,svg:element,h_flex:element,v_flex:element,theme:()=>({}),window:()=>({}),
    narrow:()=>false,updates:()=>({app:{}}),toggleSidebar(){},spaces:()=>spaces,props:()=>props,
    shared:key=>state.get(key),setShared:(key,value)=>state.set(key,value),
    closeOverlay(){props={}},openOverlay(spec){props=spec.props},
  });
  const render=()=>{controls.clear(); new Chrome().render()};
  render();
  return {controls,click(id){controls.get(controls.get(id))();render()},request:()=>state.get('sidebar.navigation')};
}
test('本机菜单选择工作区发出准确 ID，重复点击产生新请求',()=>{
  const bar=toolbar(0);
  assert.equal(bar.controls.has('pending'),false);
  for(const seq of [1,2]){
    for(const id of ['machine-picker','choose-space','space-two'])bar.click(id);
    assert.equal(bar.request().space,'two');assert.equal(bar.request().seq,seq);
  }
});
test('机器菜单保留设置和工作区，移除 Usage',()=>{
  const bar=toolbar(0);bar.click('machine-picker');
  assert.ok(bar.controls.has('choose-space') && bar.controls.has('app-settings'));
  assert.equal(bar.controls.has('usage-accounts'),false);
});
test('时钟仅在有待办时可点击',()=>{
  assert.equal(toolbar(null).controls.has('pending'),false);
  const bar=toolbar(2);bar.click('pending');assert.equal(bar.request().attention,true);
});
