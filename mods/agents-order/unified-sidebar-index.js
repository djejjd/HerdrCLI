// 机器用宿主名、项目用 Space ID，显示名相同不会串组。
export function machineNames(spaces, configured) {
  const remote = [...new Set([...spaces.map(s => s.machine), ...configured].filter(Boolean))];
  return remote.length ? [null, ...remote] : [];
}

export function sidebarIndex(spaces, agents, items, children = () => []) {
  const members = new Map(spaces.map(s => [s.id, []]));
  const perSpace = new Map(), pending = new Map(), seen = new Set();
  for (const agent of agents) {
    members.get(agent.space)?.push(agent);
    for (const a of [agent, ...children(agent)]) {
      if (seen.has(a.address)) continue;
      seen.add(a.address);
      const count = (items.get(a.address) ?? []).filter(item => item.displayState !== 'operation').length;
      perSpace.set(agent.space,(perSpace.get(agent.space) ?? 0) + (count || Number(a.status === 'blocked')));
    }
  }
  for (const s of spaces) {
    const key = s.machine ?? null;
    pending.set(key,(pending.get(key) ?? 0) + (perSpace.get(s.id) ?? 0));
  }
  return { members, perSpace, pending };
}

// 根据目标组的上、下半区计算移除源项后的插入位置，拒绝跨机或空操作。
export function spaceMove(spaces, sourceId, targetId, after) {
  const source = spaces.find(s => s.id === sourceId);
  const target = spaces.find(s => s.id === targetId);
  if (!source || !target || source === target || (source.machine ?? null) !== (target.machine ?? null)) return null;
  const siblings = spaces.filter(s => (s.machine ?? null) === (source.machine ?? null));
  const from = siblings.indexOf(source);
  const to = siblings.filter(s => s !== source).indexOf(target) + Number(after);
  return from === to ? null : { id:source.id, index:to + 1 };
}

// 补入未上报状态、但前台进程确认为 OpenCode 的可见终端。
export function sidebarAgents(reported, terminals, panes, spaces, includeShell = false) {
  const seen = new Set(reported.map(agent => agent.address));
  const candidates = terminals.filter(term => term.state === 'live' && !seen.has(term.address)
    && (includeShell || /^opencode(?:\.exe)?$/i.test(term.foreground?.name ?? '')));
  if (!candidates.length) return reported;
  const rows = [...reported];
  for (const term of candidates) {
    const pane = panes.find(item => item.terminal === term.address);
    if (!pane) continue;
    const space = spaces.find(item => item.tabs.some(tab => tab.id === pane.tab));
    if (!space) continue;
    const index = space.tabs.findIndex(tab => tab.id === pane.tab);
    rows.push({address:term.address, pane:pane.pane, tab:pane.tab, space:space.id,
      space_name:space.name, tab_index:index, tab_name:space.tabs[index].name,
      status:'unknown', title:pane.title ?? '', focused:pane.focused, pinned:Boolean(term.pinned || term.labels?.["herdr.pinned"]),
      seq:0, program:!/^opencode(?:\.exe)?$/i.test(term.foreground?.name ?? '') ? {key:'shell',name:'Shell',icon:'mods/workspace-chrome/terminal.svg',tint:true,agent:false} : {key:'opencode',name:'OpenCode',icon:'icons/opencode.svg',tint:true,agent:true}});
  }
  return rows;
}

export function machineAction(name, machines) {
  if (!name) return '+';
  const state = machines.find(machine => machine.name === name && machine.state)?.state;
  if (state === 'needs_login') return '需登录';
  const ready = machines.some(machine => machine.name === name && machine.layout === 'ready');
  return (state ? state === 'connected' : ready) ? '+' : '重连';
}

// 项目在当前机器下直接成为树的第一层。
export function machineProjects(spaces, machine, pins) {
  const projects = spaces.filter(space => (space.machine ?? null) === machine);
  if (pins?.size) projects.sort((a,b) => Number(pins.has(b.id)) - Number(pins.has(a.id)));
  return projects;
}

// 仅在目标所在标签存在多个窗格时放大，避免重复点击解除放大。
export function needsSinglePane(snapshot, id) {
  const target = snapshot.find(pane => pane.pane === id);
  return Boolean(target && !target.zoomed && snapshot.some(pane => pane.tab === target.tab && pane.pane !== id));
}

// 在目标 Space 创建终端并将焦点交给新标签。
export function terminalAction(space) {
  return {space:space.id, focus:true};
}
