import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, openOverlay, closeOverlay, layout } from "herdr";

import {find,narrow,toggleSidebar} from './sidebar-toggle.js';

export default class WorkspaceChrome extends View {
  button(id, label, action) {
    const t = theme();
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).active(s => s.bg(t.selected))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
  }
  render() {
    const t = theme();
    const collapsed = narrow();
    if (props()?.settingsMenu) {
      const entry = (id,label,action) => div().id(id).h(28).px(8).rounded(4).flex().items_center()
        .cursor_pointer().hover(el => el.bg(t.hover)).on_click(() => { closeOverlay(props().overlay); action(); }).child(label);
      return v_flex().size_full().p(4).bg(t.chrome).text_color(t.foreground)
        .child(entry('usage-accounts','Usage',() => openOverlay({mod:'magpie-status',kind:'popup',width:360,height:300,props:{accounts:true}})))
        .child(entry('app-settings','应用设置',() => run('app.settings')))
        .child(entry('add-machine','添加机器',() => run('mod.open',{name:'machine-add'})));
    }
    if (props()?.footer) {
      const row = (id, icon, label, dim, action) => h_flex().id(id).h(28).px(8).gap(9).items_center().rounded(8)
        .when(collapsed, el => el.relative().w(32).px(0).justify_center().tooltip(label))
        .text_color(dim ? t.dim : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).active(s => s.bg(t.selected)).cursor_pointer()
        .on_click(action).child(svg(`mods/agents-order-chrome/${icon}.svg`).size(14))
        .when(!collapsed, el => el.child(label));
      const ready = div().size(6).rounded_full().bg(t.accent);
      if (find(layout(),'agents')?.content?.props?.tree) {
        const count = shared('sidebar.attentionCount');
        const label = Number.isInteger(count) ? String(count) : '—';
        return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(collapsed ? 0 : 8).pt(4)
          .when(collapsed,el => el.items_center()).text_size(13)
          .child(h_flex().h(28).px(collapsed ? 0 : 8).gap(collapsed ? 3 : 9).items_center()
            .text_color(count > 0 ? t.foreground : t.dim).tooltip('待你处理 ' + label)
            .child(svg('mods/agents-order-chrome/clock.svg').size(14))
            .when(!collapsed,el => el.child('待你处理')).child(label))
          .child(row('settings','settings','设置',false,() => openOverlay({mod:'agents-order-chrome',kind:'popup',width:152,height:98,props:{settingsMenu:true}}))
            .when(Boolean(updates().app.ready),el => el.child(collapsed ? ready.absolute().top(5).right(6) : ready)));
      }
      return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(4).pb(8).text_size(13)
        .when(collapsed, el => el.px(0).items_center())
        .child(row("settings", "settings", "Settings", false, () => run("app.settings"))
          .when(Boolean(updates().app.ready), el => el.child(collapsed ? ready.absolute().top(5).right(6) : ready)))
        .child(row("machine", "plus", "Add machine", true, () => run("mod.open", { name: "machine-add" })));
    }
    return h_flex().size_full().bg(t.chrome).pl(collapsed ? 6 : 14).pr(10).gap(4).items_center().text_size(13.5)
      .when(window()?.platform === "macos" && !window()?.fullscreen && !collapsed, el => el.pl(76))
      .when(!collapsed, el => el.child(h_flex().flex_1().gap(8).items_center().child(image("frame/welcome/herdr.png").size(20).rounded(5)).child(div().font_semibold().text_color(t.foreground).child("Herdr"))))
      .when(!collapsed, el => el.child(this.button("search", svg("mods/agents-order-chrome/search.svg").size(15), () => run("mod.open", { name: "picker" }))))
      // On the macOS rail the traffic lights fill the row; the agents list's » unfolds it.
      .when(!(collapsed && window()?.platform === "macos"), el => el.child(this.button("sidebar-toggle", svg("mods/agents-order-chrome/sidebar.svg").size(15), toggleSidebar)));
  }
}
