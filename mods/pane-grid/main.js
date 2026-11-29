// 每个窗格维护独立的读数，前台进程变化时丢弃旧请求。
import {retryDelay,nextReading} from './refresh.js';
import {contextUsed} from './context.js';
import {View,div} from 'gpui-kit';
import {h_flex,v_flex,Popover} from 'gpui-base';
import {panes,props,terminals,exec,appHome,checking,theme} from 'herdr';

const names = {codex:'Codex',claude:'Claude',pi:'Pi',omp:'OMP','dsh-tui':'dsh-tui'};
function source() {
  const pane = panes().find(item => item.pane === props().pane);
  const term = terminals().find(item => item.address === pane?.terminal);
  const name = names[term?.foreground?.name] ?? names[pane?.program?.key];
  const key = JSON.stringify([term?.address,term?.created_ms,term?.foreground?.pid,term?.labels?.['workbench.footer.binding'],term?.report?.session_id]);
  return {pane,term,name,key};
}

export default class PaneGrid extends View {
  init(_props,cx) {
    this.width = 800;
    if (!checking()) {
      this.refresh(cx);
      this.timer = cx.timer.every(1000, ctx => this.refresh(ctx));
    }
  }
  close() { this.closed = true; this.timer?.cancel(); }
  refresh(cx) {
    const {pane,term,name,key} = source();
    const activity = JSON.stringify([pane?.status,term?.turn]);
    if (!name || !term || this.busy || (key === this.lastKey && activity === this.activity && Date.now() < this.next)) return;
    if (this.lastKey !== key) this.failures = 0;
    this.lastKey = key;
    this.activity = activity;
    this.busy = true;
    cx.spawn(async ctx => {
      try {
        const result = await exec('node',[appHome()+'/mods/pane-grid/read.mjs',term.address,name.toLowerCase()],{timeout:16000});
        if (this.closed || source().key !== key) return;
        const incoming = result.code === 0 ? JSON.parse(result.stdout) : null;
        this.failures = incoming?.complete ? 0 : this.failures + 1;
        const reading = nextReading(this.data?.key === key ? this.data : null,incoming);
        if (reading?.scope === 'accounts') this.accounts = reading;
        const fallback = this.accounts ?? {billing:['账户额度暂不可用',''],details:['后台会自动重试']};
        const data = {...(reading ?? fallback),key};
        if (JSON.stringify(data) !== JSON.stringify(this.data)) { this.data = data; ctx.notify(); }
      } catch {
        this.failures++;
        if (!this.closed && source().key === key && !this.data) {
          this.data = {key,billing:['账户额度暂不可用',''],details:['后台会自动重试']};
          ctx.notify();
        }
      }
      finally { this.busy = false; this.next = Date.now() + retryDelay(this.failures); }
    });
  }
  render() {
    const {pane,term,name,key} = source();
    if (!name) return div();
    const t = theme(), data = this.data?.key === key ? this.data : {};
    const context = term?.report?.context_window ?? {};
    const pct = contextUsed(context);
    const blocks = pct === null ? '' : '■'.repeat(Math.round(pct/10))+'□'.repeat(10-Math.round(pct/10));
    const report = term?.report ?? {};
    const status = {Claude:report.permission_mode,Pi:report.thinking_level,OMP:report.mode,'dsh-tui':report.activity,Codex:report.effort}[name];
    const cell = (a,b) => v_flex().h_full().min_w(0).px(7).justify_center().border_l(1).border_color(t.border)
      .child(div().truncate().child(a)).child(div().truncate().text_color(t.muted).child(b));
    const fee = data.billing?.some(Boolean) ? data.billing : [pane.status === 'working' ? '查询账户额度' : '', ''];
    const trigger = cell(...fee).min_w(this.width>=640 ? 132 : 82).id('fees').cursor_pointer().text_right();
    const detail = v_flex().p(10).gap(4).child(fee.join('  '));
    for (const line of data.details ?? []) detail.child(div().child(line));
    const cwd = pane.cwd ?? '';
    return h_flex().size_full().bg(t.chrome).text_color(t.foreground).text_size(12).border_t(1).border_color(t.border)
      .on_size_change((size,cx)=>{if(this.width!==size.width){this.width=size.width;cx.notify();}})
      .child(cell(name,data.model ?? report.model ?? '—').flex_1())
      .child(cell(this.width<640 ? cwd.split('/').filter(Boolean).pop() ?? cwd : cwd,status ?? pane.status ?? '').flex_1().tooltip(cwd))
      .child(Popover.new('fee-detail').anchor('bottom_right').trigger(trigger).content(detail))
      .child(cell(`上下文已用 ${pct === null ? '—' : pct+'%'}`,this.width>=480 ? blocks : '').text_right().flex_none());
  }
}
