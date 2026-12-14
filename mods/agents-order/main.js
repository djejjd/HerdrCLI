import {showFooter, statusText} from './sidebar-policy.js';
import {attentionItems} from './todo.js';
import {navigate,workspaceState} from './navigation.js';
import {find,narrow,toggleSidebar} from "./sidebar-toggle.js";
import {visibleChildren} from './sidebar-policy.js';
import { childRows, childReadTargets, updateChildPackets, childPacketFor } from './harness-kids.js';
import { sidebarIndex, sidebarAgents, needsSinglePane } from "./unified-sidebar-index.js";
import { sidebarRows } from "./tree-view.js";

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, InputState, Input } from "gpui-base";
import { machines, agents, terminals, panes, focused, spaces, run, hc, theme, settings, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window as herdrWindow, layout, checking, home, appHome, readTextFile, exec, notify } from "herdr";
import { completionIcon } from './completion-read.js';
import { showGrip, orderedGroup, orderedBySpace, reorderGroup, dragDecision, releaseTime, dropIndex, rowCenters, projectedPositions, persistOrder } from "./order.js";
import { groupRowItems, rowHint, TodoStore, navigationPlan, preserveSelection, applyModeAction } from "./todo.js";
import { hintView, modeHeader, todoBody, todoRefreshIcon, statusIcon } from "./todo-view.js";
import { displayName, validateName, validateEdit, tabSyncPlan, commitName, focusIfOpen, autoNameCandidate, shouldAutoName } from "./names.js";

const TAB_ECHOES = "agents.rename.pendingTabEchoes";
// 展开态绘制、拖动浮层和命中计算共用尺寸。
const ROW_HEIGHT = 32, ROW_GAP = 8, CHILD_HEIGHT = 32;
const warnTabSync = () => notify({title:"任务名已保存", body:"标签页名称未同步", level:"warning"});

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

const TODO_SELECT_KEY = "agents-order.todo.selected";
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.taskRecord) {
      const record = props().taskRecord;
      this.recordText = record.summary ?? '正在读取执行记录';
      if (record.address) cx.spawn(async cx => {
        try {
          const result = await exec('node',[appHome()+'/mods/agents-order/task-history.mjs','read',record.address],{timeout:4000});
          this.recordText = result.code === 0 ? JSON.parse(result.stdout) || '暂无执行输出' : '执行记录读取失败';
        } catch {this.recordText='执行记录读取失败';}
        if (!this.closed) cx.notify();
      });
      return;
    }
    if (props()?.rowMenu) return;
    this.closed = false;
    if (props()?.rename) {
      this.handle = cx.focus_handle();
      this.handle.focus();
      this.renameBusy = false;
      this.renameError = "";
      this.renameClearConfirm = false;
      this.initRename(cx);
      return;
    }
    this.folded = new Set();
    try { this.spacePins = new Set(JSON.parse(localStorage.getItem("sidebar.spacePins") ?? "[]")); }
    catch { this.spacePins = new Set(); }
    this.configuredMachines = [];
    // shared 会跨进程重启保留，初始化时跳过旧请求。
    this.navigationSeq = shared('sidebar.navigation')?.seq;
    if (props()?.tree && !checking()) {
      this.refreshChildRows(cx);
      this.childTimer = cx.timer.every(10000, cx => this.refreshChildRows(cx));
      this.refreshSidebarMachines(cx);
      this.machineTimer = cx.timer.every(15000, cx => this.refreshSidebarMachines(cx));
    }
    try { this.folds = new Set(JSON.parse(localStorage.getItem("sidebar.tree.folds") ?? "[]")); }
    catch { this.folds = new Set(); }
    this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    this.drag = null;
    this.dragTimer = null;
    this.busy = new Set();
    this.previews = new Map();
    this.error = "";
    this.focusHandle = cx.focus_handle();
    this.mode = props()?.todoMode === "todo" ? "todo" : "agents";
    this.todo = new TodoStore({ read: async () => readTextFile(this.todoPath()) });
    this.todoState = this.todo.state;
    this.todoSelected = localStorage.getItem(TODO_SELECT_KEY);
    this.todoFailure = null;
    this.todoReading = false;
    this.todoClickSeq = 0;
    this.todoNavTimer = null;
    this.todoVerified = {};
    this.todoScroll = ScrollHandle.new();
    this.autoNamePending = new Set();
    this.autoNameTries = new Map();
    if (!checking()) {
      this.todoTimer = cx.timer.every(2000, (cx) => this.refreshTodo(cx));
      this.refreshTodo(cx);
    }
  }

  // macOS 的系统偏好在窗口重新激活时刷新；查询失败时使用静态反馈。
  syncMotionPreference(cx) {
    const active = globalThis.window?.is_window_active?.() ?? true;
    if (active === this.motionActive) return;
    this.motionActive = active;
    if (!active) return;
    const request = this.motionRequest = (this.motionRequest ?? 0) + 1;
    cx.spawn(async () => {
      let enabled = false;
      try {
        const result = await exec('/usr/bin/osascript', ['-l','JavaScript','-e',
          'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion'], {timeout:3000});
        enabled = result.code === 0 && result.stdout.trim() === 'false';
      } catch { /* 无法读取系统偏好时保留静态提示。 */ }
      if (!this.closed && request === this.motionRequest && shared('agents-order.motion') !== enabled)
        setShared('agents-order.motion', enabled);
    });
  }

  focusSession(pane) {
    run('pane.focus', {pane});
    if (props()?.tree && needsSinglePane(panes(),pane)) run('pane.zoom',{pane});
  }

  refreshChildRows(cx) {
    if (this.childBusy) return;
    const requested = childReadTargets(terminals());
    if (!requested.length) { this.childPackets = new Map(); return; }
    const pids = [...new Set(requested.map(term => String(term.foreground.pid)))];
    this.childBusy = true;
    cx.spawn(async cx => {
      let result;
      try {
        result = await exec('python3',[appHome()+'/mods/agents-order/codex-children.py',...pids],{timeout:8000});
      } catch { /* 用固定阶段报告子进程失败。 */ }
      finally {
        this.childBusy = false;
        if (!this.closed) {
          this.childPackets = updateChildPackets(this.childPackets,requested,terminals(),result);
          cx.notify();
        }
      }
    });
  }

  refreshSidebarMachines(cx) {
    if (this.readingMachines) return;
    this.readingMachines = true;
    cx.spawn(async cx => {
      try {
        const response = await hc(["machine","ls","--json"]);
        if (!this.closed && response.code === 0) {
          this.configuredMachines = (JSON.parse(response.stdout).machines ?? []).filter(m => !m.temporary && m.name);
          const remote = this.configuredMachines.length > 0;
          if (Boolean(shared("sidebar.hasRemoteMachines")) !== remote) setShared("sidebar.hasRemoteMachines", remote);
          cx.notify();
        }
      } catch { /* 保留上次已知机器，宿主仍提供在线布局。 */ }
      finally { this.readingMachines = false; }
    });
  }

  toggle(key,cx) {
    if (this.folds.has(key)) this.folds.delete(key); else this.folds.add(key);
    localStorage.setItem("sidebar.tree.folds", JSON.stringify([...this.folds]));
    cx.notify();
  }

  todoPath() {
    const fixture = props()?.todoFixture;
    if (typeof fixture === "string" && (fixture.startsWith("/tmp/") || fixture.startsWith("/private/tmp/"))) return fixture;
    return `${home()}/ai/collab/pending.md`;
  }

  showItems(address, cx) {
    this.detailAddress = address;
    applyModeAction(this, "todo", cx);
  }

  resolvedHint(agent) {
    const items = this.rowItems.byAddress.get(agent.address) ?? [];
    const hint = rowHint(agent, items);
    if (hint.icon === 'idle') hint.icon = this.completionIcons?.get(agent.address) ?? 'idle';
    return {hint, count:items.length};
  }

  hint(agent) {
    const {hint, count} = this.resolvedHint(agent);
    return hintView(theme(), hint, count,
      { id:agent.address, show:cx => this.showItems(agent.address, cx) });
  }

  refreshTodo(cx) {
    if (this.closed || this.todoReading) return;
    this.todoReading = true;
    const pending = this.todo.refresh();
    cx.spawn(async (cx) => {
      try { await pending; } catch { /* TodoStore 已把读取失败落成 error/stale。 */ }
      this.todoReading = false;
      if (this.closed) return;
      this.todoState = this.todo.state;
      this.todoSelected = preserveSelection(this.todoSelected, this.todoState.items);
      if (this.todoSelected) localStorage.setItem(TODO_SELECT_KEY, this.todoSelected);
      else localStorage.removeItem(TODO_SELECT_KEY);
      cx.notify();
    });
  }

  verifyTodoSource(item) {
    if (!item?.source?.sessionId) return Promise.resolve({ ok: false, reason: "unverified" });
    return exec("node", [appHome() + "/mods/agents-order/session.mjs", "verify", item.source.terminal, item.source.sessionId], { timeout: 5000 })
      .then((r) => {
        try { return JSON.parse(r.stdout); } catch { return { ok: false, reason: "verify-output" }; }
      })
      .catch(() => ({ ok: false, reason: "verify-timeout" }));
  }

  navReason(reason) {
    return {
      source_closed: "来源终端已关闭，事项保留",
      source_changed: "来源身份已变化，事项保留",
      session_changed: "来源会话已变化，事项保留",
      session_unverified: "无法核验来源会话，事项保留",
      source_missing: "来源未记录，无法精确打开",
      unresolvable: "冲突/只读事项，无法打开",
    }[reason] ?? `无法打开：${reason ?? "未知原因"}`;
  }

  openTodo(item, cx) {
    if (this.drag) return;
    this.todoSelected = item.id;
    this.todoFailure = null;
    if (item.conflict || item.legacy || item.versionError) {
      this.todoFailure = { id: item.id, reason: item.conflict ? "冲突记录，需监督方修正" : "缺少稳定 ID/版本，无法跳转" };
      cx.notify();
      return;
    }
    if (!item.source?.sessionId) {
      this.todoFailure = { id: item.id, reason: this.navReason("session_unverified") };
      cx.notify();
      return;
    }
    const seq = ++this.todoClickSeq;
    const rev = item.rev;
    cx.notify();
    cx.spawn(async (cx) => {
      const identity = await this.verifyTodoSource(item);
      if (this.closed || seq !== this.todoClickSeq) return;
      const current = (this.todoState.items ?? []).find(i => i.id === item.id);
      if (!current || current.rev !== rev) {
        this.todoFailure = { id: item.id, reason: "事项已变化，请重试" };
        cx.notify();
        return;
      }
      if (!identity.ok) {
        this.todoFailure = { id: item.id, reason: this.navReason(identity.reason) };
        cx.notify();
        return;
      }
      const plan = navigationPlan(current, { terminals: terminals(), panes: panes(), spaces: spaces(), focused: focused() }, identity);
      if (!plan.ok) {
        this.todoFailure = { id: item.id, reason: this.navReason(plan.reason) };
        cx.notify();
        return;
      }
      this.todoVerified[current.source.terminal] = identity.sessionId;
      try {
        for (const step of plan.steps) run(step.name, step.args);
        this.todoFailure = null;
      } catch {
        this.todoFailure = { id: item.id, reason: "导航命令失败，事项保留" };
      }
      cx.notify();
      if (plan.kind !== "pane") this.watchTodoNavigation(current, seq, cx);
    });
  }

  watchTodoNavigation(item, seq, cx) {
    this.todoNavTimer?.cancel();
    let ticks = 0;
    this.todoNavTimer = cx.timer.every(200, (cx) => {
      if (this.closed || seq !== this.todoClickSeq) {
        this.todoNavTimer?.cancel();
        this.todoNavTimer = null;
        return;
      }
      ticks += 1;
      const f = focused();
      const terminal = item.source.terminal;
      const ok = f?.shown === terminal || f?.terminal === terminal || panes().some(p => p.terminal === terminal);
      if (ok) {
        this.todoNavTimer?.cancel();
        this.todoNavTimer = null;
        this.todoFailure = null;
        cx.notify();
        return;
      }
      if (ticks >= 10) {
        this.todoNavTimer?.cancel();
        this.todoNavTimer = null;
        this.todoFailure = { id: item.id, reason: "导航未确认：目标未出现" };
        cx.notify();
      }
    });
  }

  // 整行接收点击，两个窄栏视图共用同一展开入口。
  expandSidebarRow(t) {
    return h_flex().id("collapse").w_full().h(28).flex_none().items_center().justify_center()
      .text_size(13).text_color(t.dim).cursor_pointer().tooltip("展开侧边栏")
      .hover(el => el.bg(t.hover).text_color(t.foreground)).on_click(toggleSidebar).child("»");
  }

  todoShell(t) {
    const selectedItems = this.detailAddress === null ? this.rowItems.unlinked
      : this.detailAddress ? this.rowItems.byAddress.get(this.detailAddress) ?? [] : this.pendingItems;
    return v_flex().relative().track_focus(this.focusHandle).size_full().min_h(0)
      .bg(t.chrome).text_size(13)
      .child(modeHeader(t, cx => applyModeAction(this, "agents", cx), todoRefreshIcon(t, cx => this.refreshTodo(cx))))
      .when(this.error, (el) => el.child(div().px(12).py(4).text_size(11).text_color(t.blocked).child(this.error)))
      .child(todoBody(t, { ...this.todoState, items:selectedItems }, this.todoSelected, this.todoFailure,
        (item, cx) => this.openTodo(item, cx), this.todoScroll))
      .when(narrow(), el => el.child(this.expandSidebarRow(t)));
  }

  writeLabel(address, values) {
    return hc(["label", address, ...Object.entries(values).map(([k, v]) => `${k}=${v}`)])
      .then(r => { if (r.code !== 0) throw new Error("label write failed"); return r; });
  }

  // 现有 live Agent 的标题清洗；人工名/未知标题不写，失败最多重试两次。
  scanAutoNames(all, cx) {
    if (checking() || this.closed) return;
    for (const a of agents()) {
      if (this.autoNamePending.has(a.address)) continue;
      const tries = this.autoNameTries.get(a.address) ?? 0;
      if (tries >= 2) continue;
      const term = all.find(t => t.address === a.address);
      if (!term || term.state !== "live") continue;
      const candidate = autoNameCandidate({
        labels: term.labels ?? {}, title: a.title, program: a.program?.name,
        cwd: term.cwd, address: a.address,
      });
      if (!candidate) continue;
      this.autoNamePending.add(a.address);
      cx.spawn(async (cx) => {
        try {
          const current = terminals().find(t => t.address === a.address);
          if (!current || !shouldAutoName(current.labels ?? {})) return;
          await this.writeLabel(a.address, { "workbench.name": candidate.name, "workbench.name.source": "auto" });
        } catch {
          this.autoNameTries.set(a.address, (this.autoNameTries.get(a.address) ?? 0) + 1);
        } finally {
          this.autoNamePending.delete(a.address);
          if (!this.closed) cx.notify();
        }
      });
    }
  }

  initRename(cx) {
    const name = props().name ?? "";
    this.input = InputState.new({ value: name });
    if (name) this.input.set_selected_range({ start: 0, end: name.length });
    this.inputFocused = true;
    this.input.on("change", (_e, cx) => { this.renameError = ""; this.renameClearConfirm = false; cx.notify(); });
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.saveName(cx));
    this.input.focus();
    this.renameFocusTimer = cx.timer.after(600, () => {
      focusIfOpen(this.closed, () => this.input.focus());
    });
  }

  saveName(cx) {
    if (this.renameBusy) return;
    const p = props(), name = this.input.value().trim();
    if (!name && !this.renameClearConfirm) {
      this.renameClearConfirm = true;
      this.renameError = "";
      cx.notify();
      return;
    }
    if (name) {
      const error = validateEdit(p.name ?? "", name, p.siblings ?? []);
      if (error) { this.renameError = error; cx.notify(); return; }
    }
    this.renameBusy = true;
    this.renameError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const result = await commitName({
        address: p.address,
        name,
        currentName: p.name ?? "",
        source: "manual",
        label: (address, values) => this.writeLabel(address, values),
      });
      this.renameBusy = false;
      if (this.closed) return;
      if (!result.ok) {
        this.renameError = result.error;
        cx.notify();
        return;
      }
      try {
        const plan = tabSyncPlan(panes(), agents().find(a => a.address === p.address), name);
        if (plan) {
          run("tab.rename", plan);
          // 回显交给常驻侧栏核对，弹窗只等待任务名写入。
          setShared(TAB_ECHOES, { ...shared(TAB_ECHOES), [plan.id]: {name, at:Date.now()} });
        }
      } catch { warnTabSync(); }
      closeOverlay(p.overlay);
    });
  }

  checkTabEchoes(cx) {
    const pending = shared(TAB_ECHOES);
    if (!pending || this.tabEchoTimer) return;
    const tabs = spaces().flatMap(s => s.tabs ?? []);
    const remaining = {};
    let changed = false;
    let failed = false;
    const now = Date.now();
    for (const [id, entry] of Object.entries(pending)) {
      if (tabs.some(tab => tab.id === id && tab.name === entry.name)) changed = true;
      else if (now - entry.at >= 640) {
        changed = true;
        failed = true;
      } else remaining[id] = entry;
    }
    if (Object.keys(remaining).length) {
      this.tabEchoTimer = cx.timer.after(80, cx => {
        this.tabEchoTimer = null;
        cx.notify();
      });
    }
    if (changed) setShared(TAB_ECHOES, Object.keys(remaining).length ? remaining : null);
    if (failed) warnTabSync();
  }

  openRowMenu(address) {
    openOverlay({ mod: "agents-order", kind: "popup", width: 182, props: { rowMenu: address } });
  }

  rowMenu(t, address) {
    const agent = sidebarAgents(agents(), terminals(), panes(), spaces(), true).find(a => a.address === address);
    const item = (glyph,label, action) => h_flex().id(label).px(9).gap(9).h(32).rounded(6).items_center().text_size(13).cursor_pointer()
      .hover(el => el.bg(t.hover)).on_click(() => { closeOverlay(props().overlay); action(); })
      .child(svg(`mods/workspace-chrome/${glyph}.svg`).size(14).text_color(t.muted)).child(label);
    return v_flex().p(5).bg(t.popover).text_color(t.foreground)
      .child(item('square-pen',"重命名", () => this.renameByAddress(address)))
      .when(Boolean(agent), el => el.child(item(agent?.pinned?'pin-off':'pin',agent?.pinned ? "取消置顶" : "置顶",
        () => run("terminal.pin", { terminal: address, pinned: !agent.pinned }))));
  }

  renameByAddress(address) {
    const all = terminals();
    const info = agents().find(a => a.address === address);
    const term = all.find(t => t.address === address);
    const stored = displayName(term?.labels ?? {}, "");
    const fallback = term?.name || term?.template || term?.program?.name || term?.address || "";
    const name = stored || fallback;
    const parentSpace = term?.parent ? agents().find(a => a.address === term.parent)?.space : null;
    const space = info?.space || term?.labels?.["herdr.space"] || parentSpace;
    const storedNames = new Map(all.map(t => [t.address, displayName(t.labels ?? {}, "")]));
    const siblings = [
      ...agents().filter(a => a.address !== address && (!space || a.space === space))
        .map(a => storedNames.get(a.address) || a.name || a.program?.name || ""),
      ...all.filter(t => t.address !== address && t.parent && (!space || agents().find(a => a.address === t.parent)?.space === space))
        .map(t => storedNames.get(t.address) || t.name || t.program?.name || ""),
    ].filter(Boolean);
    openOverlay({ mod: "agents-order", kind: "dialog", width: 390, props: { rename: true, address, name, siblings } });
  }

  renameView() {
    const t = theme(), p = props(), busy = this.renameBusy;
    const button = (id, text, primary, action) => h_flex().id(id).h(28).px(10).items_center().rounded(6)
      .border_1().border_color(primary ? t.accent : t.input).bg(primary ? t.accent : t.raised)
      .text_color(primary ? t.accent_foreground : t.foreground).text_size(13).font_medium().cursor_pointer()
      .hover(s => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("rename-dialog").w_full().bg(t.popover).text_color(t.foreground)
      .track_focus(this.handle)
      .child(v_flex().p(17)
        .child(h_flex().items_center().pb(12)
          .child(div().flex_1().text_size(15).font_semibold().child("修改任务名"))
          .child(button('close-name',svg('mods/workspace-chrome/x.svg').size(13),false,()=>closeOverlay(p.overlay))))
        .child(Input.new(this.input).h(36).px(10).rounded(6).text_size(13)
          .border_1().border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground))
        .child(div().pt(6).h(16).text_size(10.5).text_color(this.renameError ? t.blocked : t.dim)
          .child(this.renameError || (this.renameClearConfirm ? "再次点击“确认清空”将移除任务名" : "")))
        .child(h_flex().pt(6).gap(6).items_center().justify_end()
          .child(button("cancel-name", "取消", false, () => closeOverlay(p.overlay)))
          .child(busy ? button("save-name", "保存中…", true, () => {}) : button("save-name", this.renameClearConfirm ? "确认清空" : "保存", true, (_e, cx) => this.saveName(cx)))));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  // 排序标签保存在 core；本地预览只覆盖标签异步回显的短暂窗口。
  grouped(list, all) {
    const ranks = Object.fromEntries(all.map(t => [t.address, t.labels?.["workbench.order"]]));
    return orderedBySpace(list, spaces().map(space => space.id), ranks, this.previews);
  }

  reconcile(list, all) {
    if (!this.previews.size) return;
    const ranks = Object.fromEntries(all.map(t => [t.address, t.labels?.["workbench.order"]]));
    for (const [space, preview] of this.previews) {
      const actual = orderedGroup(list.filter(a => a.space === space && Boolean(a.pinned) === preview.pinned), ranks);
      const same = actual.length === preview.ids.length && actual.every((a, i) => a.address === preview.ids[i]);
      if (same || (!this.busy.has(space) && Date.now() - preview.at > 2000)) this.previews.delete(space);
    }
  }

  beginDrag(a, members, index, geometry, e, cx) {
    if (this.busy.has(a.space) || members.length < 2) return;
    this.focusHandle.focus();
    const zoom = Number(settings().zoom) || 1;
    const grabOffset = (e.local_position?.y ?? ROW_HEIGHT / 2 * zoom) / zoom;
    const center = e.position.y / zoom - grabOffset + ROW_HEIGHT / 2;
    const children = members.map(geometry.childCount);
    const centers = rowCenters(index, center, children, geometry.stride, geometry.childHeight);
    const top = centers[0] - ROW_HEIGHT / 2;
    const bottom = top + children.reduce((height,n) => height + geometry.stride + n * geometry.childHeight, 0);
    this.drag = { address: a.address, pane: a.pane, space: a.space, members, origin: index,
      target: index, start: e.position.y, y: e.position.y, valid: true,
      zoom, grabOffset, pinned: Boolean(a.pinned),
      top, bottom, centers };
    this.dragTimer?.cancel();
    this.watchTouchLift(this.drag, cx);
    this.dragTimer = cx.timer.every(128, cx => {
      if (globalThis.window?.is_window_active?.() === false) this.cancelDrag(cx);
    });
    cx.notify();
  }

  // 子进程只返回离手标记；鼠标释放、超时或设备不可用时走宿主原有收尾。
  watchTouchLift(drag, cx) {
    cx.spawn(async cx => {
      try {
        const reply = await exec(appHome() + "/mods/agents-order/touch-lift", [], {timeout:30000});
        const stage = reply.code === 0 ? reply.stdout.trim().split("\n").pop() : "device-error";
        if (stage === "lift") this.touchLifted(drag, cx);
        localStorage.setItem("lastLiftStage", ["lift","no-contact","released-by-system"].includes(stage) ? stage : "device-error");
      } catch { localStorage.setItem("lastLiftStage", "device-error"); }
    });
  }

  touchLifted(drag, cx) {
    if (this.drag !== drag || Math.abs(drag.y - drag.start) <= 4) return;
    drag.lifted = true;
    cx.notify();
  }

  followPointer(e, cx) {
    if (e.bounds) this.rootBounds = e.bounds;
    if (!this.drag) return;
    const b = this.rootBounds;
    const {x,y} = e.position;
    if (b && (x < b.x || x >= b.x + b.width || y < b.y || y >= b.y + b.height)) {
      this.cancelDrag(cx);
      return;
    }
    this.moveDrag(y, cx);
  }

  moveDrag(y, cx) {
    if (!this.drag) return;
    const target = dropIndex(y / this.drag.zoom - this.drag.grabOffset + ROW_HEIGHT / 2, this.drag.centers);
    if (this.drag.y === y && this.drag.target === target) return;
    if (this.drag.lifted) {
      this.drag.lifted = false;
      this.watchTouchLift(this.drag, cx);
    }
    this.drag.y = y;
    this.drag.target = target;
    cx.notify();
  }

  cancelDrag(cx) {
    this.dragTimer?.cancel();
    this.dragTimer = null;
    this.drag = null;
    cx.notify();
  }

  // 松手后留在手柄上时隐藏提示，离开手柄后恢复。
  hoverGrip(address, over, cx) {
    if (over) this.hoveredHandle = address;
    else {
      if (this.hoveredHandle === address) this.hoveredHandle = null;
      if (this.suppressedGrip === address) this.suppressedGrip = null;
    }
    cx.notify();
  }

  finishDrag(cx, event) {
    const d = this.drag;
    if (!d) return;
    const point = event.position;
    const bounds = this.rootBounds;
    if (bounds && (point.x < bounds.x || point.x >= bounds.x + bounds.width || point.y < bounds.y || point.y >= bounds.y + bounds.height)) {
      this.cancelDrag(cx);
      return;
    }
    this.moveDrag(point.y, cx);
    this.cancelDrag(cx);
    this.lastDragEnd = releaseTime(d, this.lastDragEnd ?? 0, Date.now());
    const rows = sidebarAgents(agents(), terminals(), panes(), spaces(), Boolean(props()?.tree));
    const current = new Map(rows.map(a => [a.address, a]));
    const y = point.y / d.zoom;
    d.valid = y >= d.top && y < d.bottom && d.members.every(a => {
      const live = current.get(a.address);
      return live && live.space === d.space && Boolean(live.pinned) === d.pinned;
    });
    const outcome = dragDecision({ dy: d.y - d.start, origin: d.origin, target: d.target, valid: d.valid });
    if (outcome === "focus") { if (d.valid) this.focusSession(d.pane); return; }
    if (outcome !== "reorder") return;
    const ids = reorderGroup(d.members, d.address, d.target);
    if (ids) {
      this.suppressedGrip = d.address;
      this.landingTimer?.cancel();
      this.landing = {address:d.address, space:d.space};
      this.landingTimer = cx.timer.after(800, cx => {
        this.landing = null;
        this.landingTimer = null;
        cx.notify();
      });
      this.saveDrag(d.space, ids, cx, d.pinned);
    }
  }

  // 逐个写入顺序；中途失败则回滚已写标签，失败阶段只记录终端地址。
  saveDrag(space, ids, cx, pinned) {
    const previous = Object.fromEntries(terminals().map(t => [t.address, t.labels?.["workbench.order"] ?? ""]));
    this.previews.set(space, { ids, pinned, at: Date.now() });
    this.busy.add(space);
    cx.spawn(async cx => {
      try {
        const result = await persistOrder(ids, previous, async (id, rank) => {
          const reply = await hc(["label", id, `workbench.order=${rank}`]);
          if (reply.code !== 0) throw new Error("label write failed");
        });
        if (!result.ok) {
          if (this.landing?.space === space) this.landing = null;
          this.previews.delete(space);
          this.error = result.rollbackFailed.length
            ? `排序在 ${result.failedAt} 写入失败，${result.rollbackFailed.length} 条回滚也失败；请检查标签`
            : `排序在 ${result.failedAt} 写入失败，已还原；请重试`;
        } else this.error = "";
      } finally {
        this.busy.delete(space);
        cx.notify();
      }
    });
    cx.notify();
  }

  close() {
    this.landingTimer?.cancel();
    this.readTimer?.cancel();
    this.readStates?.clear();
    this.spaceDrag = null;
    this.closed = true;
    this.machineTimer?.cancel();
    this.childTimer?.cancel();
    this.renameFocusTimer?.cancel();
    this.tabEchoTimer?.cancel();
    this.dragTimer?.cancel();
    this.dragTimer = null;
    this.todoTimer?.cancel();
    this.todoNavTimer?.cancel();
    this.todoNavTimer = null;
    this.todo?.close();
    try { this.todoScroll?.release(); } catch { /* 已释放 */ }
    this.drag = null;
    this.previews?.clear();
  }
  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(17)
      .pr(4)
      .rounded(8)
      .h(CHILD_HEIGHT)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("right", (_e,cx) => { cx.stop_propagation(); this.openRowMenu(k.address); })
      .on_click(() => {
        if (k.labels?.['workbench.child.kind']==='task') return this.openTaskRecord({address:k.address,name:this.nameById.get(k.address)});
        const pane = panes().find(item=>item.terminal===k.address);
        if (pane) return this.focusSession(pane.pane);
        if (k.labels?.['workbench.child.kind']==='chat') return run('terminal.keep',{terminal:k.address,place:'tab'});
        this.peek(k.address);
      })
      .children(s.lines.map(l => div().self_start().mt(-ROW_GAP).w(9).h(CHILD_HEIGHT / 2 + ROW_GAP).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().tooltip(this.nameById?.get(k.address) || k.name || k.template || k.program?.name || k.address)
        .text_color(on ? t.foreground : t.muted)
        .child(this.nameById?.get(k.address) || k.name || k.template || k.program?.name || k.address))
      .child(this.hint({ ...k, status:st }));
  }

  updateCompletion(list, cx, now) {
    const focus = focused();
    const active = herdrWindow()?.active && (focus?.shown ?? focus?.terminal);
    const next = new Map();
    let earliest = Infinity;
    this.completionIcons = new Map();
    for (const agent of list) {
      const term = this.localAgentTerms.get(agent.address);
      const key = JSON.stringify([agent.address,term?.created_ms,term?.foreground?.pid]);
      const state = this.readStates?.get(key) ?? {};
      const packet = term && childPacketFor(term,this.childPackets,false);
      const icon = completionIcon(state, {
        status:agent.status, packet, now, focused:active === agent.address,
        otherSessionFocused:Boolean(active) && active !== agent.address,
      });
      next.set(key,state);
      this.completionIcons.set(agent.address,icon);
      earliest = Math.min(earliest,state.deadline ?? Infinity);
    }
    this.readStates = next;
    if (this.readDeadline === earliest) return;
    this.readTimer?.cancel();
    this.readDeadline = earliest;
    this.readTimer = Number.isFinite(earliest) ? cx.timer.after(Math.max(1,earliest-now), cx => cx.notify()) : null;
  }

  openTaskRecord(record) {
    openOverlay({mod:'agents-order',kind:'dialog',width:580,height:420,props:{taskRecord:record}});
  }

  render(cx) {
    const t = theme();
    if (props()?.tree && !checking()) this.syncMotionPreference(cx);
    if (props()?.taskRecord) return v_flex().size_full().p(12).gap(8).overflow_y_scrollbar().child(div().font_semibold().child(props().taskRecord.name || '执行记录')).child(div().child(this.recordText));
    if (props()?.rowMenu) return this.rowMenu(t, props().rowMenu);
    if (props()?.rename) return this.renameView();
    this.checkTabEchoes(cx);
    const collapsed = narrow();
    const all = terminals();
    const liveAgents = agents();
    if (props()?.tree && !checking() && find(layout(), "status")) {
      const focus = focused();
      const address = focus?.shown ?? focus?.terminal;
      const visible = showFooter(address, liveAgents, all.find(term => term.address === address)?.foreground?.name);
      if (this.footerVisible !== visible) {
        this.footerVisible = visible;
        run(visible ? 'layout.show' : 'layout.hide', {id:'status'});
      }
    }
    let list = sidebarAgents(liveAgents, all, panes(), spaces(), Boolean(props()?.tree));
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    this.nameById = new Map(all.map(t => [t.address, displayName(t.labels ?? {}, "")]));
    if (!checking()) this.scanAutoNames(all, cx);
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    const projects = spaces();
    const machine = workspaceState(this,projects,[...machines(),...this.configuredMachines]);
    this.pendingItems = attentionItems(this.todoState.items??[],projects.map(s=>s.id),all);
    if (props()?.tree && !checking()) {
      const request=shared('sidebar.navigation');
      if (request && request.seq!==this.navigationSeq) {
        this.navigationSeq=request.seq;
        navigate(this,request,{spaces:projects,run,cx});
        cx.notify();
      }
      if (this.machineSnapshot!==JSON.stringify(machine)) {
        this.machineSnapshot=JSON.stringify(machine);
        setShared('sidebar.machineState',machine);
      }
      const count = this.todoState.kind === 'ready' ? this.pendingItems.length : null;
      if (shared('sidebar.attentionCount') !== count) setShared('sidebar.attentionCount',count);
    }
    this.rowItems = groupRowItems(this.todoState.items ?? [], new Set([...list.map(a => a.address), ...nested]), this.todoVerified);
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    this.reconcile(list, all);
    list = this.grouped(list, all);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));
    this.localAgentTerms = new Map(all.map(t => [t.address,t]));
    this.updateCompletion(list, cx, now);
    if (this.mode === "todo") return this.todoShell(t);
    const virtual = new Map();
    if (!collapsed) for (const term of all) {
      const packet = childPacketFor(term,this.childPackets);
      virtual.set(term.address,visibleChildren(childRows(packet,term.foreground?.pid),term.labels?.['workbench.received.v1'],term,packet).filter(child => child.state !== 'completed'));
    }
    const virtualRow = (kid, index, siblings) => {
      const names = {working:'运行中',permission:'待授权',reply:'待回应',review:'待审核',idle:'空闲',blocked:'阻塞',unknown:'状态未知',completed:'本轮已完成'};
      return h_flex().relative().pl(38).pr(4).h(CHILD_HEIGHT).flex_none().gap(5).items_center().tooltip(names[kid.state])
        .when(Boolean(kid.id),el=>el.id('internal-'+kid.id).cursor_pointer().on_click(()=>this.openTaskRecord({name:kid.name,summary:['Codex 内部任务',names[kid.state],kid.model,...(kid.events ?? [])].filter(Boolean).join('\n')})))
        .child(div().absolute().left(17).top(index === 0 ? -ROW_GAP : 0).bottom(index === siblings.length - 1 ? CHILD_HEIGHT / 2 : 0).w(1).bg(t.border))
        .child(div().absolute().left(17).top(CHILD_HEIGHT / 2).w(14).h(1).bg(t.border))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child([kid.name,kid.model].filter(Boolean).join(' · ')))
        .child(['unknown','blocked'].includes(kid.state) ? h_flex().size(20).items_center().justify_center().child(kid.state === 'unknown' ? div().w(8).h(1).bg(t.muted) : statusIcon('blocked',t)) : hintView(t,{icon:kid.state},0,{},true));
    };
    const geometry = {
      stride: ROW_HEIGHT + ROW_GAP, childHeight: CHILD_HEIGHT,
      childCount: a => this.folded.has(a.address) ? 0 : this.tree(all, a.address).length + (virtual.get(a.address)?.length ?? 0),
    };
    const withKids = (a, i, members) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs, members);
      const children = this.folded.has(a.address) ? [r] : [r, ...subs.map(s => this.subRow(t, s, shown)), ...(virtual.get(a.address) ?? []).map(virtualRow)];
      return children;
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }


    const row = (a, i, subs = [], members = []) => {
      const pic = icon(a.program, 16, a.program?.key === "shell" ? t.muted : t.foreground);
      const more = detail.get(a.address);
      if (collapsed) {
        const {hint, count} = this.resolvedHint(a);
        const name = this.nameById.get(a.address) || more || a.program?.name || a.address;
        const tooltip = [a.space_name || a.space, name, statusText(hint.icon)].filter(Boolean).join(' / ');
        return h_flex().relative().tooltip(tooltip).cursor_pointer()
          .when(a.focused, el => el.child(div().absolute().left(0).top(4).w(2).h(18).bg(t.accent)))
          .id(`ag-${a.address}`)
          .h(26)
          .px(8)
          .flex_none()
          .items_center()
          .gap(4)
          .hover((s) => s.bg(t.hover))
          .on_click(() => this.focusSession(a.pane))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(hintView(t, hint, count, {rowTooltip:true}, true)));
      }
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .w(24).h(24).flex().items_center().justify_center()
        .opacity(isPinned || this.hovered === a.address ? 1 : 0)
        .when(shared('agents-order.motion') === true, el => el.transition('opacity',{duration:130,easing:'ease-out'}))
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(isPinned ? t.accent : t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg("mods/workspace-chrome/pin.svg").size(13));
      const storedName = this.nameById?.get(a.address) || "";
      const fallbackName = more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const name = storedName || fallbackName;
      const singleName = storedName || (more && more !== a.address ? more : '') || a.program?.name || name;
      return h_flex()
        .id(`ag-${a.address}`)
        .pl(8).pr(4)
        .h(ROW_HEIGHT)
        .mb(ROW_GAP)
        .relative()
        .child(div().absolute().left(-9).top(16)
          .w(9).h(1).bg(t.border))
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(4)
        .when(a.focused, (el) => el.bg(t.selected).child(div().absolute().left(0).top(7).w(2).h(18).bg(t.accent)))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("right", (_e,cx) => { cx.stop_propagation(); this.openRowMenu(a.address); })
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .when(this.drag?.address === a.address && !this.drag.lifted, el => el.opacity(0.35))
        .when(this.landing?.address === a.address || (this.drag?.lifted && this.drag.address === a.address && this.drag.origin !== this.drag.target), el => el
          .child(div().absolute().left(0).top(3).bottom(3).w(3).bg(t.accent)))
        .on_click(() => { if (Date.now() - (this.lastDragEnd ?? 0) > 300) this.focusSession(a.pane); })
        .child(h_flex().id("handle-" + a.address).w(17).h_full().flex_none().items_center().justify_center()
          .when(members.length > 1, slot => slot.cursor_grab()
            .when(!this.drag && this.suppressedGrip !== a.address, grip => grip.tooltip("按住拖动排序"))
            .on_hover((over,cx) => this.hoverGrip(a.address, over, cx))
            .on_mouse_down("left",(e,cx) => { cx.stop_propagation(); this.beginDrag(a,members,i,geometry,e,cx); }))
          .child(showGrip(a, members.length, this.hoveredHandle)
            ? svg("mods/agents-order/grip.svg").size(13).text_color(t.dim)
            : pic ?? div()))
        .child(h_flex().flex_1().min_w(0).gap(4).items_center()
          .child(div().min_w(0).truncate().when(a.focused,el=>el.font_semibold())
            .text_color(!a.focused && a.program?.agent===false?t.muted:t.foreground)
            .tooltip([singleName, a.program?.name, a.address].filter(Boolean).join(' · ')).child(singleName)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(isPinned || this.hovered===a.address,el=>el.child(pin))
        .when(a.program?.agent !== false, el => el.child(this.hint(a)));
    };

    const groupRows = g => {
      const heights = Object.fromEntries(g.members.map(a => [
        a.address, geometry.stride + geometry.childCount(a) * geometry.childHeight,
      ]));
      const drag = this.drag?.space === g.members[0]?.space ? this.drag : null;
      const pinnedRows = g.members.filter(a => a.pinned);
      const ordinary = g.members.filter(a => !a.pinned);
      const indices = new Map([pinnedRows,ordinary].flatMap(rows => rows.map((a,i) => [a.address,i])));
      const positions = projectedPositions(g.members, drag?.address, drag?.target, heights);
      // 拖动行的块顶点跟随指针，松手后从最后一帧过渡到实际落点。
      const heldTop = drag && projectedPositions(g.members, null, null, heights).get(drag.address)
        + (drag.y - drag.start) / drag.zoom;
      let total = 0;
      for (const height of Object.values(heights)) total += height;
      return [v_flex().relative().w_full().h(total)
        .children(g.members.map(a => v_flex().id(`agent-block-${a.address}`)
          .absolute().left(0).right(0).top(drag?.address === a.address && !drag.lifted ? heldTop : positions.get(a.address)).h(heights[a.address])
          .when(drag && drag.address !== a.address && shared("agents-order.motion") === true,
            el => el.transition("top", {duration:80,easing:"ease-out"}))
          .children(withKids(a, indices.get(a.address) ?? 0, a.pinned ? pinnedRows : ordinary))))
        .when(drag && !drag.lifted && drag.origin !== drag.target, el => el.child(div().absolute().left(0).right(0)
          .top(positions.get(drag.address) - 1).h(2).bg(t.accent)))];
    };
    const tree = sidebarIndex(projects,list,this.rowItems.byAddress,a => this.tree(all,a.address).map(k => k.t));
    const projectAgents = members => groupRows({members});
    const rows = collapsed ? list.flatMap(withKids)
      : sidebarRows(t,projects,machine,tree,this,projectAgents);

    return v_flex()
      .relative()
      .track_focus(this.focusHandle)
      .on_mouse_down("left", (e) => { if (e.bounds) this.rootBounds = e.bounds; })
      .on_window_mouse_move((e, cx) => this.followPointer(e, cx))
      .on_hover((over,cx) => { if (!over && this.spaceDrag) { this.spaceDrag = null; cx.notify(); } })
      .on_mouse_up("left", (e, cx) => {
        if (this.spaceDrag) { this.spaceDrag = null; cx.notify(); }
        this.finishDrag(cx, e);
      })
      .on_mouse_down_out((_e, cx) => { if (this.drag) this.cancelDrag(cx); })
      .on_key_down((e, cx) => { if (e.key === "escape") { this.spaceDrag = null; this.cancelDrag(cx); } })
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(13)
      .when(this.error, el => el.child(div().px(12).py(4).text_size(11).text_color(t.blocked).child(this.error)))
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(!collapsed && (this.todoState.errors?.length ||
          ["error","stale","missing"].includes(this.todoState.kind)), el => el.child(
        div().id("unlinked-items").px(16).py(4).text_size(12).text_color(t.muted).cursor_pointer()
          .on_click((_e,cx) => this.showItems(null,cx))
          .child("事项读取异常")))
      .when(collapsed, el => el.child(this.expandSidebarRow(t)))
      .when(this.drag && !this.drag.lifted, el => el.child(div().id("drag-layer").absolute().inset(0).w_full().h_full()
        .on_mouse_up("left", (e, cx) => this.finishDrag(cx, e))
        .on_click((_e, cx) => cx.stop_propagation())
        .child(h_flex().absolute().left(8).right(8)
          .top((this.drag.y - (this.rootBounds?.y ?? 0)) / this.drag.zoom - this.drag.grabOffset).h(ROW_HEIGHT).px(8).gap(9)
          .items_center().rounded(8).bg(t.raised).border_1().border_color(t.accent).shadow_2xl()
          .child(svg("mods/agents-order/grip.svg").size(13).text_color(t.accent))
          .child(div().truncate().text_color(t.foreground).child(detail.get(this.drag.address) ?? "Agent")))));
  }
}
