import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { orderedGroup, orderedBySpace, reorderGroup, dragDecision, releaseTime, dropIndex, rowCenters, projectedPositions, persistOrder } from '../mods/agents-order/order.js';

const group = [
  { address: 'a', space: 'one', pinned: false },
  { address: 'b', space: 'one', pinned: false },
  { address: 'c', space: 'one', pinned: false },
];

test('单行和多行会话均从右键菜单改名，左侧仅可排序时绑定拖动',async()=>{
  const {showGrip}=await import('../mods/agents-order/order.js');
  const source=readFileSync(new URL('../mods/agents-order/main.js',import.meta.url),'utf8');
  const row=source.match(/const row = \(a, i, subs[^]*?\n    \};/)[0];
  const menu=source.slice(source.indexOf('  openRowMenu(address) {'),source.indexOf('  renameByAddress(address) {'));
  for(const pinned of [true,false]) for(const count of [1,2]){
    const a={address:'a',pinned}, events=new Map(), ids=[], overlays=[];
    function element(){
      let id;
      const node=new Proxy({}, {get:(_,key)=>(value,fn)=>{
        if(key==='id') ids.push(id=value);
        if(key==='when' && value) fn(node);
        if(key==='on_mouse_down') events.set(id+value,fn);
        if(key==='on_click') events.set(id,value);
        return node;
      }});
      return node;
    }
    const view=runInNewContext(`new class {${menu}\nrender(){${row}\nreturn row(a,0,[],members)}}`,{
      a,members:group.slice(0,count),showGrip,h_flex:element,v_flex:element,div:element,svg:element,icon:element,
      detail:new Map(),collapsed:false,t:{},shared:()=>false,label:()=>a.address,ROW_HEIGHT:32,ROW_GAP:8,geometry:{},
      sidebarAgents:()=>[a],agents(){},terminals(){},panes(){},spaces(){},props:()=>({}),closeOverlay(){},openOverlay:o=>overlays.push(o),
    });
    Object.assign(view,{hovered:'a',hoveredHandle:'a',hint:element,renameByAddress:id=>overlays.push(id),beginDrag:agent=>overlays.push(agent.address)});
    view.render();
    assert.ok(!ids.includes('rename-a'));
    assert.equal(events.has('handle-aleft'),count>1);
    const cx={stop_propagation(){}};
    events.get('ag-aright')({},cx);
    view.rowMenu({},overlays.pop().props.rowMenu);
    events.get('重命名')();
    assert.equal(overlays.pop(),'a');
    if(count>1){events.get('handle-aleft')({},cx);assert.equal(overlays.pop(),'a');}
  }
});

test('saved ranks survive status changes; unranked agents keep their model order', () => {
  const changed = [{ ...group[0], status: 'blocked' }, { ...group[1], status: 'idle' }, group[2]];
  assert.deepEqual(orderedGroup(changed, { a: '1', b: '0' }).map(a => a.address), ['b', 'a', 'c']);
  assert.deepEqual(orderedGroup(changed, { a: 'bad', b: '0' }).map(a => a.address), ['b', 'a', 'c']);
});

test('saved ranks never mix Spaces or pin groups', () => {
  const list = [
    { address: 'pin-a', space: 'one', pinned: true },
    { address: 'a', space: 'one' },
    { address: 'b', space: 'one' },
    { address: 'pin-b', space: 'two', pinned: true },
    { address: 'c', space: 'two' },
  ];
  const ranks = { 'pin-a': '9', a: '2', b: '0', 'pin-b': '0', c: '1' };
  assert.deepEqual(orderedBySpace(list, ['one', 'two'], ranks).map(a => a.address),
    ['pin-a', 'pin-b', 'b', 'a', 'c']);
});

test('置顶行独立排序、预览和重载，禁止跨 Space 和跨组',()=>{
  const pins=['p','q'].map(address=>({address,space:'one',pinned:true}));
  const list=[...pins,...group];
  assert.deepEqual(reorderGroup(pins,'p',1),['q','p']);
  assert.equal(reorderGroup(list,'p',1),null);
  assert.equal(reorderGroup([pins[0],{...pins[1],space:'two'}],'p',1),null);
  const ranks={p:'1',q:'0',b:'0',a:'1'};
  assert.deepEqual(orderedBySpace(list,['one'],ranks).map(a=>a.address),['q','p','b','a','c']);
  assert.deepEqual(orderedBySpace(list,['one'],ranks,new Map([['one',{pinned:true,ids:['p','q']}]] )).map(a=>a.address),['p','q','b','a','c']);
  assert.deepEqual([...projectedPositions(list,'p',1,{p:40,q:72,a:40,b:40,c:40})],[['q',0],['p',72],['a',112],['b',152],['c',192]]);
});
test('drag changes only agents in its own space and pin group', () => {
  assert.deepEqual(reorderGroup(group, 'a', 2), ['b', 'c', 'a']);
  assert.equal(reorderGroup([...group, { address: 'other', space: 'two' }], 'a', 2), null);
  assert.equal(reorderGroup([...group.slice(0, 1), { ...group[1], pinned: true }], 'a', 1), null);
  assert.equal(reorderGroup(group, 'missing', 1), null);
});

test('置顶拖动从按下到松手只保存组内目标，跨组、跨工作区和中途取消置顶均不写入',()=>{
  const source=readFileSync(new URL('../mods/agents-order/main.js',import.meta.url),'utf8');
  const methods=['beginDrag','moveDrag','finishDrag'].map(name=>source.match(new RegExp(`  ${name}\\([^]*?\\n  }`))[0]);
  const members=['p','q'].map(address=>({address,space:'one',pinned:true}));
  const cx={timer:{every(){},after(){}},notify(){}};
  function release(y,live=members){
    const view=runInNewContext(`new class {${methods.join('\n')}}`,{
      settings:()=>({zoom:2}),ROW_HEIGHT:32,rowCenters,dropIndex,releaseTime,dragDecision,reorderGroup,
      sidebarAgents:()=>live,agents(){},terminals(){},panes(){},spaces(){},props(){},
    });
    const writes=[];
    Object.assign(view,{busy:new Set(),focusHandle:{focus(){}},watchTouchLift(){},cancelDrag(){this.drag=null},saveDrag:(...args)=>writes.push(args)});
    view.beginDrag(members[0],members,0,{stride:40,childHeight:32,childCount:()=>0},{position:{y:232},local_position:{y:32}},cx);
    view.finishDrag(cx,{position:{x:50,y}});
    return writes;
  }
  assert.deepEqual(release(312),[['one',['q','p'],cx,true]]);
  assert.deepEqual(release(360),[]);
  assert.deepEqual(release(600),[]);
  assert.deepEqual(release(312,[members[0],{...members[1],pinned:false}]),[]);
});
test('short press focuses; canceled or unchanged drag never writes order', () => {
  assert.equal(dragDecision({ dy: 4, origin: 0, target: 1, valid: true }), 'focus');
  assert.equal(dragDecision({ dy: 31, origin: 0, target: 1, valid: true }), 'reorder');
  assert.equal(dragDecision({ dy: 31, origin: 0, target: 1, valid: false }), 'cancel');
  assert.equal(dragDecision({ dy: 31, origin: 0, target: 0, valid: true }), 'noop');
});

test('ordinary mouse release cannot suppress the next quick Agent click', () => {
  const initial = 0;
  assert.equal(1100 - releaseTime(null, initial, 1000) > 300, true);
  assert.equal(1100 - releaseTime({ address: 'a' }, initial, 1000) > 300, false);
});

test('expanded children shift subsequent row centers, not the origin row', () => {
  assert.deepEqual(rowCenters(1, 71, [1, 1, 0]), [15, 71, 127]);
  assert.deepEqual(rowCenters(0, 15, [2, 0]), [15, 97]);
});

test('drop uses actual row centers, including room taken by expanded child rows', () => {
  assert.equal(dropIndex(72, [15, 71, 127]), 1);
  assert.equal(dropIndex(104, [15, 71, 127]), 2);
  assert.equal(dropIndex(-100, [15, 71, 127]), 0);
  assert.equal(dropIndex(1000, [15, 71, 127]), 2);
});

test('drag preview makes room for a whole agent block, including expanded children', () => {
  const offsets = projectedPositions(group, 'a', 2, { a: 30, b: 56, c: 30 });
  assert.deepEqual(Object.fromEntries(offsets), { b: 0, c: 56, a: 86 });
});

test('failed label write restores earlier writes and identifies the failure stage', async () => {
  const labels = new Map([['a', '2'], ['b', '0'], ['c', '1']]);
  const writes = [];
  const result = await persistOrder(['c', 'a', 'b'], Object.fromEntries(labels), async (id, rank) => {
    writes.push([id, rank]);
    if (id === 'a' && rank === '1') throw new Error('offline');
    labels.set(id, rank);
  });
  assert.deepEqual(result, { ok: false, failedAt: 'a', rollbackFailed: [] });
  assert.deepEqual([...labels], [['a', '2'], ['b', '0'], ['c', '1']]);
  assert.deepEqual(writes, [['c', '0'], ['a', '1'], ['c', '1']]);
});

test('rollback failure remains visible instead of claiming restored order', async () => {
  const result = await persistOrder(['a', 'b'], { a: '1', b: '0' }, async (id, rank) => {
    if ((id === 'b' && rank === '1') || (id === 'a' && rank === '1')) throw new Error('offline');
  });
  assert.deepEqual(result, { ok: false, failedAt: 'b', rollbackFailed: ['a'] });
});

test('统一树的拖动命中与包含间距、虚拟子行的实际块高度一致', () => {
  assert.deepEqual(rowCenters(1, 101, [2, 0, 1], 34), [15, 101, 135]);
});

test('底栏显隐规则与独立侧栏运行时一致', async () => {
  const sidebar = await import('../mods/agents-order/sidebar-policy.js');
  const footer = await import('../mods/session-footer/fee.js');
  for (const address of [null, 't1', 't2']) {
    for (const program of [null, 'CODEX', 'claude', 'omp', 'opencode', 'dsh-tui', 'zsh']) {
      const inputs = [address, [{address:'t2'}], program];
      assert.equal(sidebar.showFooter(...inputs), footer.showFooter(...inputs));
    }
  }
});

test('长列表跨越和反向查找遵循相邻行中点，比较次数按对数增长', () => {
  const centers = Array.from({length:8192}, (_, index) => index * 34 + 15);
  let reads = 0;
  const counted = new Proxy(centers, {get(target, key) {
    if (/^\d+$/.test(String(key))) reads++;
    return target[key];
  }});
  for (const index of [8190, 120, 4000, 3]) {
    assert.equal(dropIndex(centers[index] + 17, counted), index + 1);
    assert.equal(dropIndex(centers[index] + 16.99, counted), index);
  }
  assert.ok(reads <= 8 * 28, `坐标读取 ${reads} 次`);
});

test('宽松树中含子行的上下拖动命中与实际行中心一致', () => {
  assert.deepEqual(rowCenters(1,120,[2,1,0],40,32),[16,120,192]);
  assert.deepEqual(rowCenters(0,16,[0,0],40,32),[16,56]);
});

test('只有同组让位行使用 80ms 位移动画，松手行立即对齐', () => {
  const source = readFileSync(new URL('../mods/agents-order/main.js', import.meta.url), 'utf8');
  const renderer = source.match(/const groupRows = g => \{[\s\S]*?\n    \};/)[0];
  function transitions(drag, motion, landing = null) {
    const recorded = [];
    const v_flex = () => {
      let id;
      const node = new Proxy({}, { get: (_, key) => (...args) => {
        if (key === 'id') id = args[0];
        if (key === 'when' && args[0]) args[1](node);
        if (key === 'transition') recorded.push([id, args[0], args[1].duration, args[1].easing]);
        return node;
      }});
      return node;
    };
    runInNewContext(renderer + '\ngroupRows({members})', {
      drag, landing, members: group, v_flex, div:v_flex, t:{accent:"accent"}, projectedPositions,
      geometry: {stride: 40, childHeight: 32, childCount: () => 0}, shared: () => motion, withKids: () => [],
    });
    return recorded;
  }
  const drag = {space: 'one', address: 'a', target: 2};
  assert.deepEqual(transitions(drag, true), [
    ['agent-block-b', 'top', 80, 'ease-out'], ['agent-block-c', 'top', 80, 'ease-out'],
  ]);
  assert.deepEqual(transitions(null, true, {address:'a'}), []);
  assert.deepEqual(transitions(null, true), []);
  assert.deepEqual(transitions({...drag, space: 'other'}, true), []);
  assert.deepEqual(transitions(drag, false), []);
});
