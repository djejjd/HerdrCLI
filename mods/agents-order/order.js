// 同一 Space 的持久排序与拖动终态；不改终端或其他 Space 的位置。
const rank = value => /^(0|[1-9]\d*)$/.test(String(value ?? '')) ? Number(value) : Infinity;

export function orderedGroup(list, ranks) {
  return [...list].sort((a, b) => rank(ranks[a.address]) - rank(ranks[b.address]));
}

// 每个 Space 的置顶和普通行各自读取排序标签。
export function orderedBySpace(list, spaceIds, ranks, previews = new Map()) {
  const known = new Set(spaceIds);
  const section = pinned => spaceIds.flatMap(space => {
    const group = orderedGroup(list.filter(a => Boolean(a.pinned) === pinned && a.space === space), ranks);
    const preview = previews.get(space);
    if (preview && Boolean(preview.pinned) === pinned) {
      const positions = new Map(preview.ids.map((id, i) => [id, i]));
      group.sort((a, b) => (positions.get(a.address) ?? Infinity) - (positions.get(b.address) ?? Infinity));
    }
    return group;
  });
  return [...section(true), ...section(false), ...list.filter(a => !known.has(a.space))];
}

export function reorderGroup(list, address, target) {
  const source = list.find(a => a.address === address);
  if (!source || list.some(a => Boolean(a.pinned) !== Boolean(source.pinned) || a.space !== source.space)) return null;
  const ids = list.map(a => a.address).filter(id => id !== address);
  ids.splice(Math.max(0, Math.min(target, ids.length)), 0, address);
  return ids;
}

export function dragDecision({ dy, origin, target, valid }, threshold = 4) {
  if (Math.abs(dy) <= threshold) return 'focus';
  if (!valid) return 'cancel';
  return origin === target ? 'noop' : 'reorder';
}

// 普通 mouseup 不得刷新抑制点击的时戳。
export function releaseTime(drag, previous, now) {
  return drag ? now : previous;
}

// 拖动命中使用渲染器传入的主行步长和子行高度。
export function rowCenters(origin, originCenter, children, stride = 30, childHeight = 26) {
  const centers = new Array(children.length);
  centers[origin] = originCenter;
  for (let i = origin + 1; i < centers.length; i++)
    centers[i] = centers[i - 1] + stride + children[i - 1] * childHeight;
  for (let i = origin - 1; i >= 0; i--)
    centers[i] = centers[i + 1] - stride - children[i] * childHeight;
  return centers;
}

export function dropIndex(y, centers) {
  let low = 0;
  let high = Math.max(0, centers.length - 1);
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const boundary = (centers[middle] + centers[middle + 1]) / 2;
    if (y < boundary) high = middle;
    else low = middle + 1;
  }
  return low;
}

// 预览只计算主行与展开子行的块顶点；不触碰 Space、pane 或 core 顺序。
export function projectedPositions(members, address, target, heights) {
  const ids = [true,false].flatMap(pinned => {
    const rows = members.filter(a => Boolean(a.pinned) === pinned);
    return reorderGroup(rows,address,target) ?? rows.map(a => a.address);
  });
  const positions = new Map();
  let top = 0;
  for (const id of ids) {
    positions.set(id, top);
    top += heights[id];
  }
  return positions;
}

export async function persistOrder(ids, previous, label) {
  const written = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    try {
      await label(id, String(i));
      written.push(id);
    } catch {
      const rollbackFailed = [];
      for (const earlier of written.reverse()) {
        try { await label(earlier, previous[earlier] ?? ''); }
        catch { rollbackFailed.push(earlier); }
      }
      return { ok: false, failedAt: id, rollbackFailed };
    }
  }
  return { ok: true };
}

// 手柄占用工具图标的固定位置，避免悬停改变标题可用宽度。
export function showGrip(agent, memberCount, hoveredHandle) {
  return memberCount > 1 && hoveredHandle === agent.address;
}
