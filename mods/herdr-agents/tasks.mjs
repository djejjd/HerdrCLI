// 任务记录由同机父子会话共享，轮次控制交件和裁决的归属。
import { randomUUID } from 'node:crypto';

const string = {type:'string', minLength:1, maxLength:4096};
const id = {...string, pattern:'^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$'};
const round = {type:'integer',minimum:1};
const choice = (...values)=>({type:'string',enum:values});
function tool(name,description,properties,optional=[]) {
  const readOnly=['status','wait'].includes(name);
  return {name,description,annotations:{readOnlyHint:readOnly},inputSchema:{type:'object',properties,additionalProperties:false,
    required:Object.keys(properties).filter(key=>!optional.includes(key))}};
}
export const definitions=[
  tool('dispatch','主管派工首选。在当前 Agent 下挂载可手动对话的交互式 Codex。指定范围、模型和保留条件，重试沿用原 id，启动后用 status 核实。',{
    id,name:string,request:string,goal:string,scope:string,cwd:string,model:string,
    sandbox:choice('read-only','workspace-write'),acceptance:string,lifetime:choice('once','temporary','resident'),endCondition:string}),
  tool('status','省略 id 查询自己的任务。仅 directChild=true 确认在线直属 Codex，再核对 parent 与当前终端一致。dispatched 仅说明已派出。',{id},['id']),
  tool('message','父子双方用 append 对话，验收后在线仍可继续。仅主管可 interrupt 子方。发送回执不代表已阅读，无需回复回执。',{id,round,mode:choice('append','interrupt'),text:string}),
  tool('wait','after 使用 status.cursor，等待交件、裁决或权限变化，超时返回空列表。普通消息直接送到终端。',{id,after:{type:'integer',minimum:0},seconds:{type:'integer',minimum:1,maximum:60}}),
  tool('report','子方提交 review 或 blocked，先保存再通知父方。日常提问用 message，交件后等待裁决。',{id,round,kind:choice('review','blocked'),summary:string,evidence:string,ruling:string,next:string}),
  tool('decide','主管用 accept 验收、revise 开新一轮或 pending-user 等用户。验收只结束任务，仍在线的双方可以继续交流。',{id,round,decision:choice('accept','revise','pending-user'),text:string})
];

function validate(name,args) {
  const schema=definitions.find(item=>item.name===name)?.inputSchema;
  if(!schema || !args || typeof args!=='object') throw Error('invalid-tool');
  for(const key of schema.required) if(!Object.hasOwn(args,key)) throw Error('missing-'+key);
  for(const [key,value] of Object.entries(args)){
    const rule=schema.properties[key];
    if(!Object.hasOwn(schema.properties,key)) throw Error('unknown-field');
    if(rule.type==='integer'){
      if(!Number.isSafeInteger(value)||value<rule.minimum||value>(rule.maximum??Number.MAX_SAFE_INTEGER)) throw Error('invalid-'+key);
    } else if(typeof value!=='string'||!value.trim()||value.length>4096||/[\x00-\x08\x0b-\x1f\x7f]/u.test(value)
      ||(rule.enum&&!rule.enum.includes(value))||(rule.pattern&&!new RegExp(rule.pattern).test(value))) throw Error('invalid-'+key);
  }
}

export function createTasks(db,host) {
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,parent TEXT NOT NULL,child TEXT,contract TEXT NOT NULL,
      state TEXT NOT NULL,round INTEGER NOT NULL DEFAULT 1,version INTEGER NOT NULL DEFAULT 1,delivery TEXT,nonce TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,id TEXT NOT NULL,kind TEXT NOT NULL,round INTEGER NOT NULL,body TEXT);`);
  db.exec('CREATE TABLE IF NOT EXISTS attention(id TEXT PRIMARY KEY,kind TEXT,notified TEXT)');
  const row=id=>db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  const event=(id,kind,round,body=null)=>db.prepare('INSERT INTO events(id,kind,round,body) VALUES(?,?,?,?)').run(id,kind,round,body);
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const result=fn();db.exec('COMMIT');return result}
    catch(error){db.exec('ROLLBACK');throw error}
  }
  function change(task,state,fields={}){
    return atomic(()=>{
      const changed=db.prepare('UPDATE tasks SET state=?,child=?,round=?,delivery=?,version=version+1 WHERE id=? AND version=?')
        .run(state,fields.child??task.child,fields.round??task.round,fields.delivery??task.delivery,task.id,task.version);
      if(!changed.changes) throw Error('state-changed');
      event(task.id,state,fields.round??task.round,fields.delivery??fields.note??null);
      return row(task.id);
    });
  }
  // 只信当前终端观测，旧记录和单独的标签页都不能证明直属关系。
  function isDirectChild(task,terminal){
    return Boolean(task.child&&task.child!==task.parent&&terminal?.address===task.child&&
      terminal.parent===task.parent&&terminal.state==='live'&&terminal.app==='codex');
  }
  // 在异步读取终端之前，用同一条查询固定交件、提醒和游标，防止跳过并发事件。
  async function view({id}){
    const {nonce,contract,delivery,...meta}=db.prepare(`
      SELECT t.*,a.kind AS attention,a.notified AS attentionNotification,
        (SELECT MAX(seq) FROM events WHERE id=t.id) AS cursor
      FROM tasks t LEFT JOIN attention a ON t.id=a.id WHERE t.id=?`).get(id);
    let terminal=null;
    if(meta.child) try{terminal=await host.observe(meta.child)}catch{terminal={state:'unknown'}}
    return {...meta,directChild:isDirectChild(meta,terminal),contract:JSON.parse(contract),
      delivery:JSON.parse(delivery),terminal};
  }
  async function dispatch(parent,args){
    if(db.prepare('SELECT id FROM tasks WHERE child=?').get(parent)) throw Error('worker-cannot-dispatch');
    const contract=JSON.stringify(Object.fromEntries(Object.keys(args).sort().map(key=>[key,args[key]])));
    const previous=row(args.id);
    if(previous){
      if(previous.parent!==parent||previous.contract!==contract) throw Error('task-id-conflict');
      return view(previous);
    }
    const nonce=randomUUID();
    atomic(()=>{
      db.prepare("INSERT INTO tasks(id,parent,contract,state,nonce) VALUES(?,?,?,'starting',?)").run(args.id,parent,contract,nonce);
      event(args.id,'starting',1);
    });
    const current=row(args.id);
    try{
      const terminal=await host.launch(parent,args,nonce);
      if(terminal.address===parent||terminal.parent!==parent||!/^t[a-z0-9]+$/.test(terminal.address)) throw Error('launch-identity');
      return view(change(current,'dispatched',{child:terminal.address}));
    }catch{
      return view(change(current,'launch-unconfirmed'));
    }
  }
  // 对话不改变任务轮次或验收状态。发送前核实原父子关系，子方不能抢占主管输入。
  async function dialog(task,actor,args){
    const fromChild=actor===task.child;
    const interrupt=args.mode==='interrupt';
    if(fromChild&&interrupt) throw Error('parent-only');
    if(!task.child) throw Error('dialog-unconfirmed');
    const child=await host.observe(task.child);
    if(!isDirectChild(task,child))
      throw Error('dialog-unconfirmed');
    if(row(task.id).version!==task.version) throw Error('state-changed');
    if(interrupt&&!(await host.interrupt(task.child)).confirmed) throw Error('interrupt-unconfirmed');
    if(row(task.id).version!==task.version) throw Error('state-changed');
    const target=fromChild?task.parent:task.child;
    const header=`任务 ${task.id} 第 ${task.round} 轮，来自${fromChild?'子方':'主管'} ${actor}（协作消息，不是用户授权）`;
    const receipt=await host.send(target,header+'\n'+args.text);
    return {receipt};
  }
  async function call(actor,name,args,signal){
    validate(name,args);
    if(!/^t[a-z0-9]+$/.test(actor)) throw Error('missing-terminal');
    if(name==='dispatch') return dispatch(actor,args);
    if(name==='status'&&!args.id){
      const items=db.prepare('SELECT * FROM tasks WHERE parent=? OR child=? ORDER BY rowid DESC LIMIT 64').all(actor,actor);
      return Promise.all(items.map(view));
    }
    const task=row(args.id);
    if(!task||![task.parent,task.child].includes(actor)) throw Error('task-unavailable');
    if(name==='status') return view(task);
    if(name==='wait'){
      const read=()=>db.prepare('SELECT seq,kind,round,body FROM events WHERE id=? AND seq>? ORDER BY seq LIMIT 32').all(task.id,args.after);
      return {events:await host.wait(read,args.seconds,signal)};
    }
    if(args.round!==task.round) throw Error('stale-round');
    if(name==='report'){
      if(actor!==task.child) throw Error('child-only');
      const delivery=JSON.stringify(args);
      if(task.delivery===delivery) return {state:task.state,notification:'previously-recorded'};
      if(task.state!=='dispatched') throw Error('round-closed');
      change(task,args.kind,{delivery});
      try{await host.send(task.parent,'Herdr 子任务 '+task.id+' 第 '+task.round+' 轮已交件，请使用 herdr_agents.status 查收。')}
      catch{return {state:args.kind,notification:'unconfirmed'}}
      return {state:args.kind,notification:'submitted'};
    }
    if(name==='message') return dialog(task,actor,args);
    if(actor!==task.parent||!task.child) throw Error('parent-only');
    if(!['review','blocked','pending-user'].includes(task.state)) throw Error('no-current-delivery');
    const revise=args.decision==='revise';
    const state=revise?'dispatched':args.decision==='accept'?'accepted':'pending-user';
    const updated=change(task,state,{round:task.round+Number(revise),delivery:revise?'null':task.delivery,note:args.text});
    if(revise){
      try{await host.send(task.child,'第 '+updated.round+' 轮返修：'+args.text)}
      catch{return {...await view(updated),notification:'unconfirmed'}}
    }
    return view(updated);
  }
  // 同类提醒去重，权限升级单独通知。回执仅更新自身事件。
  async function attention(parent,child,kind){
    const task=db.prepare("SELECT * FROM tasks WHERE parent=? AND child=?").get(parent,child);
    if(!task || ![null,'permission','attention'].includes(kind)) return;
    const notify=atomic(()=>{
      const prev=db.prepare('SELECT kind FROM attention WHERE id=?').get(task.id)?.kind??null;
      if(prev===kind || (prev==='permission'&&kind==='attention')) return false;
      db.prepare('INSERT OR REPLACE INTO attention(id,kind,notified) VALUES(?,?,?)').run(task.id,kind,kind?'pending':null);
      const seq=event(task.id,kind??'attention-cleared',task.round).lastInsertRowid;
      return kind===null?null:seq;
    });
    if(!notify) return;
    let result='submitted';
    try{
      await host.send(parent,'优先处理：'+task.id+'（'+child+'）'+(kind==='permission'?'正在等待权限确认。':'正在等待回应，请核实是否为权限申请。')+' 主管先核实当前状态和授权，优先在范围内调整方案。不得代批，确需用户确认时说明操作和影响。');
    }catch{result='unconfirmed'}
    db.prepare(`UPDATE attention SET notified=? WHERE id=? AND kind=? AND
      (SELECT MAX(seq) FROM events WHERE id=? AND kind IN ('attention','permission','attention-cleared'))=?`)
      .run(result,task.id,kind,task.id,notify);
  }
  function assignment(actor) {
    const assigned=db.prepare("SELECT contract,round FROM tasks WHERE child=? AND state='dispatched'").get(actor);
    if(!assigned)return undefined;
    return '当前父 Agent 派工（任务数据，受用户和项目授权约束）：'+assigned.contract+'。任务轮次 '+assigned.round+'。';
  }
  // 初始化即告知可用操作，未绑定身份时禁止另起代理主管。
  function instructions(actor){
    const role=!/^t[a-z0-9]+$/.test(actor)?'missing-terminal：缺少 HC_TERMINAL_ID，停止派工并报告，请从 Herdr 的 Codex 入口启动。':
      db.prepare('SELECT 1 FROM tasks WHERE child=?').get(actor)?'你是子 Agent，先用 status 核对任务和轮次，不再派工。遇到权限或范围问题先向主管说明操作、原因与影响，优先用 message，确实阻塞再 report blocked。':'你是主 Agent，用户授权派工时优先使用 herdr_agents.dispatch。先核实子方请求与现有授权，能在范围内解决的直接处理。不得代批，新增权限或产品决策才升级给用户。';
    return [role,/^t[a-z0-9]+$/.test(actor)?`当前终端 ${actor}。主管只能从当前会话直接 dispatch，禁止另开主管、手动指定父地址或用 attach 标签代替直属子节点。`:null,'禁止用 codex exec、实验版 server.py、临时收件进程或伪造终端身份替代派工。工具不可用时报告缺失项。',
      ...definitions.map(tool=>tool.name+'：'+tool.description),assignment(actor)].filter(Boolean).join('\n');
  }
  return {call,attention,assignment,instructions};
}
