// 用临时账本验证双来源选择、会话隔离和费用渲染。
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ccFees} from '../mods/session-footer/cc-switch.mjs';
import {familyCost} from '../mods/session-footer/fee.js';
import {feeRows} from '../mods/session-footer/grid-readings.js';

const csv='session,status,cost_usd,time,request_id\nroot,200,4,1970-01-01T00:00:10Z,a\nchild,200,2,1970-01-01T00:00:20Z,b';
const children=[{id:'child',name:'子任务'},{id:'child'}];
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'herdr-fees-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const db=join(dir,'test.db');
  execFileSync('sqlite3',[db,`CREATE TABLE proxy_request_logs(session_id,app_type,status_code,total_cost_usd,created_at,data_source);
    INSERT INTO proxy_request_logs VALUES ('root','codex',200,'1.23',11,'codex_session'),
    ('root','codex',200,'0.01',12,'codex_session'),('root','codex',500,'99',30,'proxy'),
    ('root','claude',200,'99',30,'proxy'),('other','codex',200,'99',30,'proxy'),
    ('child','codex',200,'0',5,'proxy'),('bad','codex',200,'oops',1,'proxy');`]);
  return db;
}

test('无 Magpie 时直接展示 CC 费用，保留真实零值和两位小数',async t=>{
  const cc=await ccFees({sessionId:'root',program:'codex'},children,fixture(t));
  const bill=familyCost('','root',children,null,'codex',cc);
  assert.deepEqual(feeRows(bill),['$1.24','']);
  assert.equal(bill.children.length,1);
  assert.equal(bill.children[0].amount,0);
  assert.equal(cc.has('other'),false);
});
test('每个会话独立选择更新的整本账单，重合请求不累加',async t=>{
  const cc=await ccFees({sessionId:'root',program:'codex'},children,fixture(t));
  const bill=familyCost(csv,'root',children,null,'codex',cc);
  assert.equal(bill.amount,3.24);
  assert.equal(bill.main.amount,1.24);
  assert.equal(bill.children[0].amount,2);
});
test('无效金额待计价，库缺失可回退 Magpie',async t=>{
  const db=fixture(t);
  const cc=await ccFees({sessionId:'bad',program:'codex'},[],db);
  assert.equal(familyCost('','bad',[],null,'codex',cc).pending,1);
  const missing=await ccFees({sessionId:'root',program:'codex'},[],db+'.missing');
  assert.equal(familyCost(csv,'root',children,null,'codex',missing).amount,6);
});

test('主会话来源决定能否沿用 Magpie 余额，同秒保留 Magpie',async t=>{
  const cc=await ccFees({sessionId:'root',program:'codex'},children,fixture(t));
  assert.equal(familyCost(csv,'root',children,null,'codex',cc).source,'cc-switch');
  const tie=csv.replace('00:00:10Z','00:00:12Z');
  const bill=familyCost(tie,'root',children,null,'codex',cc);
  assert.equal(bill.source,'magpie');
  assert.equal(bill.amount,6);
});

// 运行真实的两级 Node 读取器，隔离本机账号和账单。
test('原生栏按会话显示费用，Magpie 仍保留绑定额度，切换后不沿用旧余额',async t=>{
  const {mkdirSync,writeFileSync,copyFileSync}=await import('node:fs');
  const db=fixture(t), home=join(db,'..');
  const id='11111111-1111-4111-8111-111111111111';
  mkdirSync(join(home,'.cc-switch'));
  mkdirSync(join(home,'.codex'));
  execFileSync('sqlite3',[join(home,'.codex','state_5.sqlite'),
    'CREATE TABLE thread_spawn_edges(parent_thread_id,child_thread_id); CREATE TABLE threads(id,agent_path);']);
  writeFileSync(join(home,'hc'),`#!/bin/sh\necho '{"terminals":[]}'`,{mode:0o700});
  writeFileSync(join(home,'magpie'),`#!/bin/sh
echo 'session,status,cost_usd,time,request_id,model,provider,provider_account'
echo '${id},200,4,1970-01-01T00:00:10Z,a,m,demo,user'`,{mode:0o700});
  const mock=join(home,'mock.mjs');
  writeFileSync(mock,`globalThis.fetch=async()=>({ok:true,json:async()=>({data:[{kind:'subscription',user:'user',provider:'demo',windows:[{name:'5 hours',remaining:24}]}]})});`);
  const env={...process.env,HOME:home,TMPDIR:home,PATH:`${home}:/usr/bin:/bin`,NODE_OPTIONS:`--import=${mock}`};
  const read=session=>JSON.parse(execFileSync(process.execPath,['mods/pane-grid/read.mjs',session,'codex','native','m'],{env})).billing;
  const account=()=>JSON.parse(execFileSync(process.execPath,['mods/session-footer/read.mjs',id,'active-account','native','codex'],{env})).route.usage;
  assert.equal(account().provider,'demo');
  assert.deepEqual(read(id).slice(0,3),['S $4.00','demo','5h 24%']);
  execFileSync('sqlite3',[db,`UPDATE proxy_request_logs SET session_id='${id}' WHERE session_id='root';`]);
  copyFileSync(db,join(home,'.cc-switch','cc-switch.db'));
  assert.equal(account(),null);
  assert.equal(read(id)[0],'S $1.24');
  assert.ok(!read(id).includes('demo'));
  assert.ok(!read(id.replace(/^1/,'2')).some(row=>row.startsWith('S ')));
});

// 两个独立读取进程共享一次查询。模拟切换、失配、失败和过期刷新。
test('Key 金额按当前配置隔离，跨进程共享 60 秒，失败保留 Session',async t=>{
  const {mkdirSync,writeFileSync,readFileSync}=await import('node:fs');
  const {promisify}=await import('node:util');
  const {execFile}=await import('node:child_process');
  const home=mkdtempSync(join(tmpdir(),'herdr-usage-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  for (const dir of ['.cc-switch','.codex']) mkdirSync(join(home,dir));
  const id='22222222-2222-4222-8222-222222222222';
  const db=join(home,'.cc-switch','cc-switch.db');
  const sql=text=>execFileSync('sqlite3',[db,text]);
  sql(`CREATE TABLE providers(app_type,is_current,settings_config);
    CREATE TABLE proxy_request_logs(session_id,app_type,status_code,total_cost_usd,created_at);
    INSERT INTO proxy_request_logs VALUES ('${id}','codex',200,'1.25',100);`);
  execFileSync('sqlite3',[join(home,'.codex','state_5.sqlite'),
    'CREATE TABLE thread_spawn_edges(parent_thread_id,child_thread_id); CREATE TABLE threads(id,agent_path);']);
  // 子任务有独立账单，不能计入原生栏的当前会话。
  sql(`INSERT INTO proxy_request_logs VALUES ('child','codex',200,'0.74',100);`);
  execFileSync('sqlite3',[join(home,'.codex','state_5.sqlite'),
    `INSERT INTO thread_spawn_edges VALUES ('${id}','child');`]);
  const config='model_provider = "demo"\n[model_providers.demo]\nbase_url = "https://example.invalid/v1"\n';
  function select(key,active=key){
    const settings=JSON.stringify({config,auth:{OPENAI_API_KEY:key}});
    sql(`DELETE FROM providers; INSERT INTO providers VALUES ('codex',1,'${settings}');`);
    writeFileSync(join(home,'.codex','config.toml'),config+`experimental_bearer_token = "${active}"\n`);
  }
  writeFileSync(join(home,'hc'),`#!/bin/sh\necho '{"terminals":[]}'`,{mode:0o700});
  const mock=join(home,'mock.mjs');
  writeFileSync(mock,`import {appendFileSync} from 'node:fs';
    const now=Date.now; Date.now=()=>now()+Number(process.env.OFFSET);
    globalThis.fetch=async(url,opt)=>{
      if(String(url)!=='https://example.invalid/v1/usage') return {ok:false};
      appendFileSync(process.env.HOME+'/calls','x');
      if(opt.redirect!=='error'||!opt.signal) throw Error();
      if(process.env.MODE==='switch') (await import('node:fs')).writeFileSync(process.env.HOME+'/.codex/config.toml','');
      if(process.env.MODE==='retry' && !globalThis.retried) {globalThis.retried=true; throw Error('timeout',{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});}
      if(process.env.MODE==='offline') throw Error();
      const {setTimeout:delay}=await import('node:timers/promises');
      await delay(process.env.MODE==='slow'?4500:100,null,{signal:opt.signal});
      const key=new Headers(opt.headers).get('authorization');
      if(key==='Bearer failed') throw Error();
      return {ok:true,json:async()=>({unit:'USD',remaining:99.99,usage:{total:{cost:90,actual_cost:key==='Bearer first'?4.567:0}}})};
    };`);
  const read=async(offset=0,MODE='')=>{
    const env={MODE,HOME:home,TMPDIR:home,PATH:`${home}:/usr/bin:/bin`,NODE_OPTIONS:`--import=${mock}`,OFFSET:String(offset)};
    const {stdout}=await promisify(execFile)(process.execPath,['mods/pane-grid/read.mjs',id,'codex','native','m'],{env});
    return JSON.parse(stdout).billing;
  };
  const calls=()=>readFileSync(join(home,'calls'),'utf8').length;
  select('first');
  const expected=['S $1.25','Key $4.57','0/0'];
  assert.deepEqual(await Promise.all([read(),read()]),[expected,expected]);
  assert.deepEqual(await read(),expected);
  assert.equal(calls(),1);
  assert.deepEqual(await read(61000),expected);
  assert.equal(calls(),2);
  select('second','first');
  assert.deepEqual(await read(),['S $1.25','0/0']);
  assert.equal(calls(),2);
  select('second');
  assert.deepEqual(await read(),['S $1.25','Key $0.00','0/0']);
  select('failed');
  assert.deepEqual(await read(),['S $1.25','0/0']);
  assert.deepEqual(await read(),['S $1.25','0/0']);
  assert.equal(calls(),4);
  assert.deepEqual(await read(11000),['S $1.25','0/0']);
  assert.equal(calls(),5);
  select('first');
  assert.deepEqual(await read(125000,'offline'),expected);
  assert.deepEqual(await read(126000,'offline'),expected);
  assert.equal(calls(),6);
  assert.deepEqual(await read(400000,'offline'),['S $1.25','0/0']);
  sql('DELETE FROM proxy_request_logs');
  select('slow');
  const start=Date.now();
  assert.deepEqual(await read(0,'slow'),['0/0']);
  assert.ok(Date.now()-start<3500);
  await new Promise(resolve=>setTimeout(resolve,4600));
  assert.deepEqual(await read(),['Key $0.00','0/0']);
  select('retry');
  assert.deepEqual(await read(0,'retry'),['Key $0.00','0/0']);
  select('inflight');
  assert.deepEqual(await read(0,'switch'),['0/0']);
  select('new','slow');
  assert.deepEqual(await read(),['0/0']);
});

test('CC Switch 查询只提取美元余额和真实窗口，供应商分组不暴露标识',async t=>{
  const {ccCards,ccReadings}=await import('../mods/session-footer/cc-switch.mjs');
  const db=fixture(t);
  execFileSync('sqlite3',[db,`CREATE TABLE providers(id,app_type,is_current);
    INSERT INTO providers VALUES ('private','codex',1),('other','codex',0);`]);
  const cards=await ccCards(db);
  assert.equal(cards.length,2);
  assert.equal(cards.filter(c=>c.current).length,1);
  assert.ok(!JSON.stringify(cards).includes('private'));
  const data={unit:'USD',remaining:0,usage:{total:{actual_cost:4.5}},subscription:{daily_limit:10}};
  assert.deepEqual(ccReadings(data),{amount:4.5,balance:0,windows:[]});
  assert.equal(ccReadings({...data,unit:'CNY'}).balance,null);
});

test('CC 代理精确绑定，导入账单不能推断历史供应商',async t=>{
  const {ccAccount,ccCards}=await import('../mods/session-footer/cc-switch.mjs');
  const db=fixture(t);
  execFileSync('sqlite3',[db,`CREATE TABLE providers(id,app_type,is_current);
    INSERT INTO providers VALUES ('private','codex',1);
    ALTER TABLE proxy_request_logs ADD COLUMN provider_id TEXT DEFAULT 'private';`]);
  const [card]=await ccCards(db);
  assert.equal(await ccAccount({sessionId:'root',program:'codex'},db),null);
  assert.deepEqual(await ccAccount({sessionId:'child',program:'codex'},db),{source:'cc-switch',provider:card.provider});
});
