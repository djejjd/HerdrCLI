// 展开时限制可拖动宽度，折叠时固定窄栏。
export function toggleWidth(current,saved,rail) {
  return current < 160 ? {min:240,px:Math.min(480,Math.max(240,saved || 268))} : {min:rail,px:rail};
}

// 同步调整整列约束，让相邻工作区取得释放的宽度。
export function sidebarLayout(tree, rail, saved) {
  const children = tree.children.map(node => {
    if (node.id !== 'sidebar') return node;
    const width = toggleWidth(node.size?.px ?? 268,saved,rail);
    const expanded = width.px !== rail;
    return {...node,min:width.min,max:expanded ? 480 : rail,size:{px:width.px},resizable:expanded};
  });
  return {...tree,children};
}
