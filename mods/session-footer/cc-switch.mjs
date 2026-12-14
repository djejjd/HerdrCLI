// 会话账单只读本地请求统计。Key 累计仅向双重核实的当前站点查询。
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,open,unlink,stat,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {execFile,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import {join} from 'node:path';

const database = join(homedir(), '.cc-switch', 'cc-switch.db');
const valid = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(value);

// 查询通过标准输入传递，避免将会话标识放进命令行。
function query(db, sql) {
  return new Promise((resolve,reject) => {
    const child = execFile('sqlite3',['-readonly','-json',db],{timeout:1500,maxBuffer:4*1024*1024},
      (error,stdout) => error ? reject(error) : resolve(stdout));
    child.stdin.on('error',reject);
    child.stdin.end(sql);
  });
}

// 按会话返回金额、待计价数与最后请求时间。现有子会话解析器仅返回 Codex。
export async function ccFees({sessionId,program}, children, db=database) {
  const app = program === 'dsh-tui' ? 'dsh' : program;
  if (!valid(sessionId) || !valid(app)) return new Map();
  const ids = [...new Set(children.map(child=>child.id).filter(id=>valid(id) && id!==sessionId))];
  const childFilter = ids.length ? ` OR (app_type='codex' AND session_id IN ('${ids.join("','")}'))` : '';
  const sql = `SELECT session_id,total_cost_usd,created_at FROM proxy_request_logs
    WHERE status_code BETWEEN 200 AND 299 AND ((app_type='${app}' AND session_id='${sessionId}')${childFilter});`;
  try {
    const groups = new Map();
    for (const row of JSON.parse((await query(db,sql)) || '[]')) {
      const group = groups.get(row.session_id) ?? {amount:null,pending:0,time:0};
      const raw = String(row.total_cost_usd ?? '').trim();
      if (raw && Number.isFinite(Number(raw)) && Number(raw)>=0) group.amount=(group.amount ?? 0)+Number(raw);
      else group.pending++;
      group.time=Math.max(group.time,Number(row.created_at)*1000 || 0);
      groups.set(row.session_id,group);
    }
    return groups;
  } catch { return new Map(); }
}

// 只接受当前供应商节中的简单字符串，配置不明确时跳过网络查询。
function activeProvider(text) {
  const name = text.match(/^model_provider\s*=\s*"([\w-]+)"/m)?.[1];
  if (!name) return null;
  const section = text.split(`[model_providers.${name}]`);
  if (section.length !== 2) return null;
  const body = section[1].split(/\n\s*\[/)[0];
  const base = body.match(/^\s*base_url\s*=\s*"([^"\s]+)"/m)?.[1];
  if (!base) return null;
  const url = new URL(base);
  if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash ||
      !/^\/(v1\/?)?$/.test(url.pathname)) return null;
  return {origin:url.origin,key:body.match(/^\s*experimental_bearer_token\s*=\s*"([^"\s]+)"/m)?.[1]};
}

async function currentKey() {
  const [config,rows] = await Promise.all([
    readFile(join(homedir(),'.codex','config.toml'),'utf8'),
    query(database,`SELECT settings_config FROM providers WHERE app_type='codex' AND is_current=1 LIMIT 2;`)
  ]);
  const providers = JSON.parse(rows || '[]');
  if (providers.length!==1) return null;
  const settings = JSON.parse(providers[0].settings_config);
  const active = activeProvider(config);
  if (!active?.key || active.key!==settings.auth?.OPENAI_API_KEY ||
      active.origin!==activeProvider(settings.config)?.origin) return null;
  const id = createHash('sha256').update(active.origin+'\0'+active.key).digest('hex');
  return {...active,id};
}

// 只认美元实际消费，失败也短暂缓存，避免每次刷新都请求中转站。
async function requestTotal({origin,key}) {
  try {
    const options={
      headers:{Authorization:`Bearer ${key}`},redirect:'error',signal:AbortSignal.timeout(25000)
    };
    const request=()=>fetch(origin+'/v1/usage',options);
    const response=await request().catch(error=>{
      if (error.cause?.code!=='UND_ERR_CONNECT_TIMEOUT' || options.signal.aborted) throw error;
      return request();
    });
    if (!response.ok) return null;
    const data = await response.json();
    return ccReadings(data);
  } catch { return null; }
}

// 失败后只沿用同一 Key 的累计消费，不延长成功时间，也不复用余额和窗口。
async function cachedAmount(file) {
  try {
    const {time,amount,last}=JSON.parse(await readFile(file,'utf8'));
    const age=Date.now()-time;
    if (age<0 || !Number.isFinite(age)) return {};
    const prior=amount===null ? last : {time,value:amount?.amount};
    const valid=Number.isFinite(prior?.value) && prior.value>=0 &&
      Date.now()>=prior.time && Date.now()-prior.time<300000;
    const fallback=valid ? {amount:prior.value,balance:null,windows:[]} : null;
    if (amount===null && age<10000) return {hit:fallback};
    if (age<60000 && Array.isArray(amount?.windows)) return {hit:amount};
    return {last:valid ? prior : null,fallback};
  } catch { return {}; }
}

// 同一用户的终端共享短时结果。锁持有者退出后由下一次刷新恢复。
async function sharedTotal(target,worker=false) {
  const dir = join(tmpdir(),'herdr-key-usage-'+process.getuid());
  await mkdir(dir,{recursive:true,mode:0o700});
  const info = await lstat(dir);
  if (!info.isDirectory() || info.uid!==process.getuid() || (info.mode & 0o077)) return null;
  const file = join(dir,'v3-'+target.id), lock = file+'.lock';
  const cached = await cachedAmount(file);
  if (cached.hit!==undefined) return cached.hit;
  if (!worker) return refreshUsage(file,lock,cached);
  const handle=await open(lock,'wx',0o600);
  try {
    const recent = await cachedAmount(file);
    if (recent.hit!==undefined) return recent.hit;
    const amount = await requestTotal(target);
    await writeFile(file,JSON.stringify({time:Date.now(),amount,last:amount ? undefined : recent.last}),{mode:0o600});
    return amount ?? (await cachedAmount(file)).hit ?? null;
  } finally {
    await handle.close().catch(()=>{});
    await unlink(lock).catch(()=>{});
  }
}

// 锁由一次性子进程持有。前台最多等约一秒，慢响应留给下一轮读取。
async function refreshUsage(file,lock,cached) {
  const info=await stat(lock).catch(()=>null);
  if (info && Date.now()-info.mtimeMs>35000) await unlink(lock).catch(()=>{});
  if (!info) {
    const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'refresh'],
      {detached:true,stdio:'ignore'});
    child.on('error',()=>{});
    child.unref();
  }
  for (let i=0;i<20;i++) {
    await delay(50);
    const value=await cachedAmount(file);
    if (value.hit!==undefined) return value.hit;
  }
  return cached.fallback ?? null;
}

// 后台自行复核配置，参数中不传递凭据或站点。锁竞争失败直接退出。
if (process.argv[1]===fileURLToPath(import.meta.url) && process.argv[2]==='refresh') {
  try {
    const target=await currentKey();
    if (target) await sharedTotal(target,true);
  } catch (error) { if (error.code!=='EEXIST') process.exitCode=1; }
}

// 请求期间发生切换时丢弃旧结果。
export async function ccUsage() {
  try {
    const target=await currentKey();
    if (!target) return null;
    const data=await sharedTotal(target);
    return (await currentKey())?.id===target.id ? data : null;
  } catch { return null; }
}

// 仅显示接口明确提供的币种、余额与窗口，不把日限额换算成 5h。
export function ccReadings(data){
  const usd=data?.unit==='USD';
  const amount=data?.usage?.total?.actual_cost;
  const windows=(Array.isArray(data?.windows)?data.windows:[]).flatMap(({name,remaining,resetsAt})=>
    ['5 hours','7 days'].includes(name) && Number.isFinite(remaining) && remaining>=0 && remaining<=100
      ? [{name,remaining,resetsAt:Number.isFinite(Date.parse(resetsAt))?resetsAt:null}] : []);
  return {amount:usd && Number.isFinite(amount) && amount>=0 ? amount:null,
    balance:usd && Number.isFinite(data.remaining) && data.remaining>=0 ? data.remaining:null,windows};
}

// 只返回匿名分组标识和应用名。配置选中不等于某个历史会话确实使用过它。
const groupId=(app,id)=>createHash('sha256').update(`${app}\0${id}`).digest('hex').slice(0,24);
export async function ccCards(db=database){
  const rows=JSON.parse(await query(db,`SELECT id,app_type,is_current FROM providers
    WHERE app_type IN ('codex','claude','dsh','kimi','omp','pi','opencode') ORDER BY app_type,id;`) || '[]');
  const counts=new Map();
  return rows.map(({id,app_type:app,is_current})=>{
    const n=(counts.get(app)??0)+1;
    counts.set(app,n);
    return {source:'cc-switch',provider:groupId(app,id),kind:'balance',app,current:!!is_current,
      alias:`${app} #${n}${is_current?' · Current':''}`};
  });
}

// 代理记录可以精确关联；导入的会话日志只证明计费来源。
export async function ccAccount(identity,db=database){
  const app=identity.program==='dsh-tui'?'dsh':identity.program;
  if (!valid(app) || !valid(identity.sessionId)) return null;
  const sql=`SELECT provider_id,data_source FROM proxy_request_logs WHERE app_type='${app}'
    AND session_id='${identity.sessionId}' AND status_code BETWEEN 200 AND 299 ORDER BY created_at DESC,rowid DESC LIMIT 1;`;
  const [row]=JSON.parse(await query(db,sql) || '[]');
  return row?.data_source==='proxy' && row.provider_id ? {source:'cc-switch',provider:groupId(app,row.provider_id)} : null;
}
