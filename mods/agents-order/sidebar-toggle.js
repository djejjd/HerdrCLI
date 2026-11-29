import {layout, run, shared, setShared, window as herdrWindow} from "herdr";
import {sidebarLayout} from "./sidebar-layout.js";

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
export const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
export function toggleSidebar() {
  const tree = layout();
  const bar = find(tree,'sidebar');
  if (find(tree,'brand')?.content?.props?.widthPolicy && bar) {
    const width = bar.size?.px ?? 268;
    if (width >= 160) setShared('sidebar.width',width);
    const rail = herdrWindow()?.platform === 'macos' ? 76 : 44;
    run('layout.set',{layout:sidebarLayout(tree,rail,shared('sidebar.width'))});
    return;
  }
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : herdrWindow()?.platform === "macos" ? 76 : 44 });
}

