// 单行工具栏保留窗口拖动区。工作区和机器选择交由项目树统一处理。
import {View,div,svg} from 'gpui-kit';
import {h_flex,v_flex} from 'gpui-base';
import {theme,run,props,window,spaces,shared,setShared,updates,openOverlay,closeOverlay} from 'herdr';
import {narrow,toggleSidebar} from './sidebar-toggle.js';

const icon = name => svg(`mods/workspace-chrome/${name}.svg`).size(14).flex_none();
const request = target => setShared('sidebar.navigation',{...target,seq:(shared('sidebar.navigation')?.seq ?? 0)+1});
const machineLabel = name => name || '本机';

function entry(id,glyph,label,action,current=false) {
  const t=theme();
  return h_flex().id(id).h(32).flex_none().px(9).gap(9).rounded(6).items_center()
    .cursor_pointer().hover(el=>el.bg(t.hover)).on_click(()=>{closeOverlay(props().overlay);action();})
    .child(icon(glyph).text_color(current?t.accent:t.muted))
    .child(div().flex_1().min_w(0).truncate().child(label))
    .when(current,el=>el.child(icon('check').text_color(t.accent)));
}

function menu(t,state) {
  const picker=props().workspaces;
  const rows=v_flex().w_full().p(5).bg(t.popover).text_color(t.foreground).text_size(13);
  if (picker) {
    const list=spaces();
    return rows.max_h(380).overflow_y_scrollbar()
      .child(div().px(9).py(8).font_semibold().child('切换工作区'))
      .when(!list.length,el=>el.child(div().p(9).text_color(t.muted).child('暂无工作区')))
      .children(list.map(s=>entry('space-'+s.id,'folder',s.name+(s.machine?' · '+s.machine:''),
        ()=>request({space:s.id}),s.active)));
  }
  return rows.max_h(400).overflow_y_scrollbar()
    .child(entry('choose-space','folder','切换工作区',()=>openOverlay({mod:'agents-order-chrome',kind:'dialog',width:340,props:{workspaces:true}})))
    .children((state.options??[]).map((name,i)=>entry('machine-'+i,'monitor',machineLabel(name),()=>request({machine:name}),name===state.name)))
    .child(entry('app-settings','settings','应用设置',()=>run('app.settings')))
    .child(entry('add-machine','plus','添加机器',()=>run('mod.open',{name:'machine-add'})));
}

export default class WorkspaceChrome extends View {
  button(id,label,action) {
    const t=theme();
    return h_flex().id(id).h(26).px(5).gap(3).flex_none().items_center().justify_center().rounded(6)
      .text_color(t.muted).cursor_pointer().hover(s=>s.bg(t.hover).text_color(t.foreground)).active(s=>s.bg(t.selected))
      .on_mouse_down('left',(_e,cx)=>cx.stop_propagation()).on_click(action).child(label);
  }

  render() {
    const t=theme(), state=shared('sidebar.machineState')??{name:null,action:'+'};
    if (props()?.settingsMenu || props()?.workspaces) return menu(t,state);
    const rail=narrow(), lights=window()?.platform==='macos' && !window()?.fullscreen;
    const bar=h_flex().size_full().bg(t.chrome).items_center().text_size(13);
    const toggle=this.button('sidebar-toggle',icon('sidebar'),toggleSidebar).tooltip('切换侧栏');
    if (rail) return bar.justify_center().when(!lights,el=>el.child(toggle));
    const count=shared('sidebar.attentionCount');
    const add=state.action==='+';
    const label=machineLabel(state.name);
    return bar.pl(lights?76:12).pr(6)
      .child(this.button('machine-picker',div().min_w(0).truncate().child(label),()=>
        openOverlay({mod:'agents-order-chrome',kind:'popup',width:192,height:Math.min(400,10+32*(3+(state.options?.length??0))),props:{settingsMenu:true}}))
        .flex_shrink_1().min_w(0).max_w(126).justify_start().tooltip(label+' · 工作区与设置')
        .child(icon('chevron-down').size(11))
        .when(Boolean(updates().app.ready),el=>el.child(div().size(5).rounded_full().bg(t.accent))))
      .child(div().flex_1().min_w(0))
      .when(Number.isInteger(count)&&count>0,el=>el.child(this.button('pending',icon('clock'),()=>request({attention:true}))
        .text_size(11).text_color(t.working).child(count>99?'99+':String(count)).tooltip('待你处理 '+count)))
      .child(this.button('search',icon('search'),()=>run('mod.open',{name:'picker'})).tooltip('搜索会话'))
      .child(this.button('machine-action',icon(add?'plus':'settings'),()=>add?run('space.new',{machine:state.name??''}):run('app.settings',{section:'machines'}))
        .tooltip(add?'新建工作区':state.action))
      .child(toggle);
  }
}
