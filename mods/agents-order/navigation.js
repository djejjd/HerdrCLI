// 工具栏和项目树共用工作区选择规则。保留空机器选择，避免新建时落到本机。
import {machineAction,machineNames,machineProjects} from './unified-sidebar-index.js';

export function workspaceState(view,spaces,machines) {
  const active = spaces.find(s=>s.active);
  const name = view.selectedMachine === undefined ? active?.machine ?? null : view.selectedMachine;
  const options = machineNames(spaces,machines.map(m=>m.name));
  return {name,options,action:machineAction(name,machines)};
}

// 只按稳定 ID 选择 Space。宿主保留该 Space 的活动 tab 和 pane。
export function navigate(view,request,{spaces,run,cx}) {
  if (request.attention) return view.showItems(undefined,cx);
  const machine = Object.hasOwn(request,'machine');
  const target = machine ? machineProjects(spaces,request.machine,view.spacePins)
    : spaces.filter(s=>s.id===request.space);
  const space = (machine && target.find(s=>s.id===view.lastProjects?.get(request.machine))) || target[0];
  if (!space && !machine) return;
  const previous = spaces.find(s=>s.active);
  view.lastProjects ??= new Map();
  if (previous) view.lastProjects.set(previous.machine ?? null,previous.id);
  view.mode='agents';
  if (!space) {
    view.selectedMachine=request.machine;
    run('layout.hide',{id:'work'});
    return;
  }
  if (view.selectedMachine !== undefined) run('layout.show',{id:'work'});
  view.selectedMachine=undefined;
  const key=JSON.stringify(['space',space.id]);
  if (view.folds.has(key)) view.toggle(key,cx);
  run('space.select',{id:space.id});
}
