// 从当前终端已核验的会话查询 Magpie 路由，同时读取天生不触发厂商请求的缓存额度。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdir, open, readFile } from 'node:fs/promises';
import {createHash} from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { boundSession, codexSessionQuery, modelRoute } from './model.js';

import { footerThreadName } from './client-thread.js';
import {ccFees,ccUsage,ccAccount,ccCards} from './cc-switch.mjs';
import { magpieTotal, familyCost, latestBillingKey, latestBillingUsage } from './fee.js';

async function matchesKey(usage) {
  if (!usage?.id) return false;
  try {
    const config=JSON.parse(await readFile(join(homedir(),'.config/magpie/providers.json'),'utf8'));
    const provider=config.providers.find(item=>item.id===usage.provider);
    return typeof provider?.key==='string' && createHash('sha256').update(provider.key).digest('hex').slice(0,10)===usage.id;
  } catch {return false;}
}

async function keyBalance(csv,session,responseIds,program) {
  const usage=latestBillingKey(csv,session,responseIds,program);
  if (!usage) return null;
  try {
    if (!await matchesKey(usage)) return null;
    const quota=await get('quotas?kept=1');
    const matches=quota.data.filter(card=>card.kind==='balance' && card.provider===usage.provider && !card.user && !card.error && card.balance!=null);
    return matches.length===1 ? {balance:matches[0].balance,kind:'balance'} : null;
  } catch {return null;}
}

const execute = promisify(execFile);

const address = process.argv[2];
const base = new URL('http://127.0.0.1:3425/v1/magpie/');
async function get(path) {
  const response = await fetch(new URL(path, base), {signal:AbortSignal.timeout(2600), redirect:'error'});
  if (!response.ok) throw new Error('Magpie unavailable');
  return response.json();
}

async function ompModel(id) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  const root = join(homedir(), '.omp', 'agent', 'sessions');
  const files = await readdir(root, {recursive:true});
  const match = files.filter(file => file.endsWith('_' + id + '.jsonl'));
  if (match.length !== 1) return null;
  const file = await open(join(root, match[0]));
  try {
    const size = (await file.stat()).size;
    const buffer = Buffer.alloc(Math.min(size, 8 * 1024 * 1024));
    const {bytesRead} = await file.read(buffer, 0, buffer.length, size - buffer.length);
    const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
    for (const line of lines.reverse()) {
      if (!line.startsWith('{"type":"model_change"')) continue;
      try {
        const record = JSON.parse(line);
        if (record.type === 'model_change' && typeof record.model === 'string'
          && record.role !== 'small' && record.role !== 'smol') return record.model;
      } catch { /* 尾部可能仍在写入。 */ }
    }
    return null;
  } finally { await file.close(); }
}

async function codexIdentity() {
  const terminal = JSON.parse((await execute('hc', ['get', address], {timeout:1800})).stdout);
  if (terminal.state !== 'live' || terminal.foreground?.name !== 'codex') return null;
  const pid = terminal.foreground.pid;
  const start = await execute('ps', ['-p', String(pid), '-o', 'lstart='], {timeout:1000});
  const started = Math.floor(Date.parse(start.stdout.trim()) / 1000);
  const current = boundSession(terminal,started);
  if (current && JSON.parse(terminal.labels['workbench.footer.binding']).source==='hook') return {sessionId:current,program:'codex'};
  const root = join(homedir(), '.codex');
  const state = pathToFileURL(join(root, 'state_5.sqlite')).href.replaceAll("'", "''");
  const sql = "ATTACH DATABASE '" + state + "?mode=ro' AS state; " + codexSessionQuery(pid, started);
  const {stdout} = await execute('sqlite3', ['-readonly', '-json', join(root, 'logs_2.sqlite'), sql], {timeout:1500});
  const records = JSON.parse(stdout || '[]');
  if (records.length === 1) return {...records[0],program:'codex'};
  if (records.length === 0) {
    const screen = await execute('hc',['read',address],{timeout:1200,maxBuffer:512*1024});
    const cwd = terminal.foreground.cwd;
    const name = footerThreadName(screen.stdout,cwd,homedir());
    if (name) {
      const quote = text => "'"+text.replaceAll("'","''")+"'";
      const sql = `SELECT id AS sessionId,model FROM threads WHERE cwd=${quote(cwd)} AND name=${quote(name)} AND (thread_source='user' OR (thread_source IS NULL AND source='cli')) LIMIT 2`;
      const result = await execute('sqlite3',['-readonly','-json',join(root,'state_5.sqlite'),sql],{timeout:1000});
      const matches = JSON.parse(result.stdout || '[]');
      if (matches.length === 1) return {...matches[0],program:'codex'};
    }
  }
  const sessionId = records.length === 0 && boundSession(terminal, started);
  return sessionId ? {sessionId,program:'codex'} : null;
}

async function verifiedIdentity() {
  const native = await codexIdentity().catch(() => null);
  if (native) return native;
  const script = fileURLToPath(new URL('../agents-order/session.mjs', import.meta.url));
  const result = await execute(process.execPath, [script, 'verify', address], {timeout:4000});
  const identity = JSON.parse(result.stdout);
  return identity.ok ? identity : null;
}

async function kimiResponses(id) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  const root = join(homedir(), '.kimi-code', 'sessions');
  const matches = [];
  for (const workspace of await readdir(root,{withFileTypes:true})) {
    if (!workspace.isDirectory()) continue;
    const file = join(root,workspace.name,'session_'+id,'agents','main','wire.jsonl');
    try { matches.push(await open(file)); } catch { /* 其它工作区没有该会话。 */ }
  }
  const ids = new Set();
  try {
    if (matches.length !== 1) return null;
    for await (const line of matches[0].readLines()) {
      try {
        const record = JSON.parse(line);
        if (record.type === 'context.append_loop_event' && typeof record.event?.messageId === 'string') ids.add(record.event.messageId);
      } catch { /* 最后一条可能尚未写完。 */ }
    }
    return ids;
  } finally { await Promise.all(matches.map(file=>file.close())); }
}

// DSH 0.20.1 的原生账单身份来自当前会话压缩事件流中的响应 ID。
async function dshResponses(id) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  const root = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sessions');
  const matches = [];
  for (const workspace of await readdir(root,{withFileTypes:true})) {
    if (!workspace.isDirectory()) continue;
    const dir=join(root,workspace.name);
    for(const name of [id,'session-'+id]) {
      const path=join(dir,name,'session.v3.jsonl.zstd');
      try {const file=await open(path);await file.close();matches.push(path);}catch{}
    }
  }
  if(matches.length!==1)return null;
  const {stdout}=await execute('zstd',['-qdc',matches[0]],{maxBuffer:32*1024*1024,timeout:2500});
  const ids=new Set();
  for(const line of stdout.split('\n')) {
    try{const entry=JSON.parse(line);const response=entry.data?.message?.source?.replayState?.response?.responseId;
      if(entry.type==='assistant/message'&&typeof response==='string')ids.add(response);
    }catch{}
  }
  return ids;
}

async function readRoute() {
  const direct = process.argv[4] === 'native' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(address);
  if (!direct && !/^t[a-z0-9]+$/i.test(address ?? '')) return null;
  try {
    const identity = direct ? {sessionId:address,program:process.argv[5]} : await verifiedIdentity();
    if (!identity?.sessionId) return null;
    const resultRoute = direct || process.argv[3]==='active-account' ? null : await get('route?' + new URLSearchParams({session:identity.sessionId})).catch(() => null);
    const model = identity.program === 'omp' ? await ompModel(identity.sessionId).catch(() => null) : identity.model;
    const route = modelRoute(model, resultRoute?.route) ?? {};
    try {
      const {stdout} = await execute('magpie', ['usage','--csv','all'], {timeout:3500,maxBuffer:16*1024*1024}).catch(()=>({stdout:''}));
      const responseIds = identity.program === 'kimi' ? await kimiResponses(identity.sessionId) : identity.program === 'dsh-tui' ? await dshResponses(identity.sessionId) : null;
      const native = direct && process.argv[3]==='native-quota';
      let usage;
      if (process.argv[3]==='active-account' || native) {
        usage=latestBillingUsage(stdout,identity.sessionId,responseIds,identity.program);
        if (!native) {
          const local=(await ccFees(identity,[])).get(identity.sessionId);
          if (local && (!usage || local.time>usage.time)) {
            return {sessionId:identity.sessionId,source:'cc-switch',usage:await ccAccount(identity).catch(()=>null)};
          }
          if (usage) usage.verifiedKey=await matchesKey({id:usage.keyId,provider:usage.provider});
          return {sessionId:identity.sessionId,source:usage?'magpie':null,usage};
        }
      }
      let children = [], partial = false;
      // 原生栏只统计当前会话，跳过两种子任务查询。
      if (!native) try {
        const listing = await execute('hc',['ls','--all','--json','--label','workbench.child.owner='+identity.sessionId],{timeout:1800});
        const managed = JSON.parse(listing.stdout).terminals;
        const results = await Promise.allSettled(managed.slice(0,32).map(async item => {
          const {stdout} = await execute('hc',['get',item.address],{timeout:1800});
          const child = JSON.parse(stdout);
          if (child.labels?.['workbench.child.owner'] !== identity.sessionId) return null;
          const pid = child.foreground?.pid ?? child.pid;
          const started = Math.floor(child.created_ms / 1000);
          const sql = codexSessionQuery(pid,started).replace('LIMIT 2;',Number.isFinite(child.finished_ms) ? `AND l.ts <= ${Math.ceil(child.finished_ms/1000)} LIMIT 2;` : 'LIMIT 2;');
          const state = pathToFileURL(join(homedir(),'.codex','state_5.sqlite')).href.replaceAll("'","''");
          const lookup = await execute('sqlite3',['-readonly','-json',join(homedir(),'.codex','logs_2.sqlite'),`ATTACH DATABASE '${state}?mode=ro' AS state; ${sql}`],{timeout:1500});
          const rows = JSON.parse(lookup.stdout || '[]');
          if (rows.length !== 1) return null;
          return {id:rows[0].sessionId,name:child.labels['workbench.name']};
        }));
        children = results.flatMap(result => result.value ? [result.value] : []);
        partial = children.length !== managed.length;
      } catch { partial = true; }
      if (!native && identity.program === 'codex' && /^[a-f0-9-]{36}$/i.test(identity.sessionId)) {
        const query = `WITH RECURSIVE family(id) AS (SELECT '${identity.sessionId}' UNION SELECT child_thread_id FROM thread_spawn_edges JOIN family ON parent_thread_id=family.id) SELECT family.id,coalesce(agent_path,'子 Agent') AS name FROM family LEFT JOIN threads ON threads.id=family.id WHERE family.id<>'${identity.sessionId}'`;
        try {
          const result = await execute('sqlite3',['-readonly','-json',join(homedir(),'.codex','state_5.sqlite'),query],{timeout:1500});
          children.push(...JSON.parse(result.stdout || '[]'));
        } catch { partial = true; }
      }
      const local = await ccFees(identity,children);
      const bill = familyCost(stdout,identity.sessionId,children,responseIds,identity.program,local);
      // 原生栏只传汇总值，不把子任务名称和标识带到状态栏。
      if (native) {
        if (bill.source !== 'magpie') usage = null;
        if (usage?.keyId) usage.verifiedKey=await matchesKey({id:usage.keyId,provider:usage.provider});
        const cc = bill.source==='cc-switch' && identity.program==='codex' ? await ccUsage() : null;
        const keyTotal = cc?.amount ?? magpieTotal(stdout,usage);
        return {sessionId:identity.sessionId,source:bill.source,usage,keyTotal,cc,bill:{amount:bill.amount,pending:bill.pending,partial}};
      }
      if (!stdout && !local.size) return {...route,sessionId:identity.sessionId,bill:null};
      if (bill.source === 'cc-switch') {
        const cc=identity.program==='codex' ? await ccUsage() : null;
        const keyCard=Number.isFinite(cc?.balance) ? {kind:'balance',balance:'$'+cc.balance.toFixed(2)} : null;
        return {model:modelRoute(model)?.model,sessionId:identity.sessionId,keyCard,cc,bill:{...bill,partial}};
      }
      const keyCard = await keyBalance(stdout,identity.sessionId,responseIds,identity.program);
      return {...route,sessionId:identity.sessionId,keyCard,bill:{...bill,partial}};
    } catch { return {...route,sessionId:identity.sessionId,bill:null}; }
  } catch { return null; }
}

if (address==='quota' && process.argv[3]==='cc-accounts') {
  const cards=await ccCards().catch(()=>null);
  const current=cards?.find(card=>card.app==='codex' && card.current);
  const data=current && await ccUsage();
  if (data) {
    if (Number.isFinite(data.balance)) current.balance='$'+data.balance.toFixed(2);
    current.windows=data.windows;
    current.keyTotal=data.amount;
  }
  console.log(JSON.stringify({cards}));
} else {
  const route=address==='quota' ? null : await readRoute();
  const skip=['fee','native-quota','active-account'].includes(process.argv[3]) || route?.bill?.source==='cc-switch';
  const quota=skip ? null : await get('quotas?kept=1').catch(()=>null);
  const reason=route ? (route.bill ? null : '账单暂不可用') : '无法核实当前会话';
  console.log(JSON.stringify({cards:Array.isArray(quota?.data) ? quota.data : null,route,reason}));
}
