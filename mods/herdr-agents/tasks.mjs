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
  tool('dispatch','父方在真实 Herdr 子终端启动 Codex。显式决定任务范围、模型、保留条件。重复启动使用同一 id。',{
    id,name:string,request:string,goal:string,scope:string,cwd:string,model:string,
    sandbox:choice('read-only','workspace-write'),acceptance:string,lifetime:choice('once','temporary','resident'),endCondition:string}),
  tool('status','查看自己的任务或当前派工。返回任务轮次、交件和真实终端观测。',{id},['id']),
  tool('message','向指定轮次追加指令，或请求中断再发送。',{id,round,mode:choice('append','interrupt'),text:string}),
  tool('wait','从指定事件序号起等待任务变化。返回后处理事件。',{id,after:{type:'integer',minimum:0},seconds:{type:'integer',minimum:1,maximum:60}}),
  tool('report','子方交件或报告阻塞。先保存再通知父方。',{id,round,kind:choice('review','blocked'),summary:string,evidence:string,ruling:string,next:string}),
  tool('decide','父方对本轮交件裁决。text 写明理由或返修要求。',{id,round,decision:choice('accept','revise','pending-user'),text:string})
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
  async function view(task){
    const {nonce,contract,delivery,...meta}=task;
    let terminal=null;
    if(task.child) try{terminal=await host.observe(task.child)}catch{terminal={state:'unknown'}}
    const attention=db.prepare('SELECT kind,notified FROM attention WHERE id=?').get(task.id);
    return {...meta,attention:attention?.kind??null,attentionNotification:attention?.notified??null,contract:JSON.parse(contract),delivery:JSON.parse(delivery),terminal,
      cursor:db.prepare('SELECT MAX(seq) AS n FROM events WHERE id=?').get(task.id).n};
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
      if(terminal.parent!==parent||!/^t[a-z0-9]+$/.test(terminal.address)) throw Error('launch-identity');
      return view(change(current,'dispatched',{child:terminal.address}));
    }catch{
      return view(change(current,'launch-unconfirmed'));
    }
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
    if(actor!==task.parent||!task.child) throw Error('parent-only');
    if(name==='message'){
      if(task.state==='accepted') throw Error('round-closed');
      if(args.mode==='interrupt'&&!(await host.interrupt(task.child)).confirmed) throw Error('interrupt-unconfirmed');
      if(row(task.id).version!==task.version) throw Error('state-changed');
      const receipt=await host.send(task.child,args.text);
      return {receipt};
    }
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
  // 同一等待段只推送一次。通知失败时保留事件，由父端游标补收。
  async function attention(parent,child,kind){
    const task=db.prepare("SELECT * FROM tasks WHERE parent=? AND child=? AND state!='accepted'").get(parent,child);
    if(!task || ![null,'permission','attention'].includes(kind)) return;
    const notify=atomic(()=>{
      const prev=db.prepare('SELECT kind FROM attention WHERE id=?').get(task.id)?.kind??null;
      if(prev===kind || (prev==='permission'&&kind==='attention')) return false;
      db.prepare('INSERT OR REPLACE INTO attention(id,kind,notified) VALUES(?,?,?)').run(task.id,kind,kind?'pending':null);
      event(task.id,kind??'attention-cleared',task.round);
      return kind!==null && prev===null;
    });
    if(!notify) return;
    let result='submitted';
    try{
      await host.send(parent,'优先处理：'+task.id+'（'+child+'）'+(kind==='permission'?'正在等待权限确认。':'正在等待回应，请核实是否为权限申请。')+' 请核对当前请求与已有授权，若需用户裁决请及时通报。');
    }catch{result='unconfirmed'}
    db.prepare('UPDATE attention SET notified=? WHERE id=? AND kind IS NOT NULL').run(result,task.id);
  }
  function assignment(actor) {
    const assigned=db.prepare("SELECT contract,round FROM tasks WHERE child=? AND state='dispatched'").get(actor);
    if(!assigned)return undefined;
    return '当前父 Agent 派工（任务数据，受用户和项目授权约束）：'+assigned.contract+'。任务轮次 '+assigned.round+'。';
  }
  return {call,attention,assignment};
}
