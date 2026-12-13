// 逐条解析 Magpie CSV，支持引号、嵌入换行及双引号转义。
function* csvRecords(text) {
  let fields = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && c === ',') { fields.push(field); field = ''; }
    else if (!quoted && c === '\n') { yield [...fields, field.trimEnd()]; fields = []; field = ''; }
    else field += c;
  }
  if (!quoted && (fields.length || field)) yield [...fields,field];
}

// 只累计同一会话、同一实际模型的成功请求。缺失金额时省略整项。
export function sessionCost(text, session, model) {
  if (!session || !model) return null;
  const records = csvRecords(text);
  const header = records.next().value ?? [];
  const index = Object.fromEntries(header.map((name,i) => [name,i]));
  let sum = 0, count = 0;
  for (const row of records) {
    if (row[index.session] !== session || (row[index.served_model] || row[index.model]) !== model) continue;
    if (!/^2\d\d$/.test(row[index.status])) continue;
    const amount = row[index.cost_usd];
    if (!amount?.trim() || !Number.isFinite(Number(amount)) || Number(amount) < 0) return null;
    sum += Number(amount); count++;
  }
  return count ? sum : null;
}

export function showFooter(address, agents, program) {
  return !!address && (agents.some(agent => agent.address === address) || /^(codex|claude|omp|opencode|dsh-tui)$/i.test(program ?? ''));
}

function billingSession(row,index,root,responseIds,program) {
  if (row[index.session]) return row[index.session];
  if (row[index.agent] === (program === 'dsh-tui' ? 'dsh' : 'kimi') && responseIds?.has(row[index.response_id])) return root;
  return null;
}

export function familyCost(text,root,children,responseIds,program,local=new Map()) {
  const groups = new Map([[root,{name:'主对话',amount:null,pending:0}]]);
  for (const {id,name} of children) if (id && !groups.has(id)) groups.set(id,{name,amount:null,pending:0});
  const records = csvRecords(text);
  const header = records.next().value ?? [];
  const index = Object.fromEntries(header.map((name,position) => [name,position]));
  const requests = new Map(), latest = new Map();
  for (const row of records) {
    const session = billingSession(row,index,root,responseIds,program);
    if (!groups.has(session) || !/^2\d\d$/.test(row[index.status])) continue;
    latest.set(session,Math.max(latest.get(session) ?? 0,Date.parse(row[index.time]) || 0));
    const raw = row[index.cost_usd]?.trim();
    const amount = raw && Number.isFinite(Number(raw)) && Number(raw)>=0 ? Number(raw) : null;
    const key = row[index.request_id] || row[index.response_id] || Symbol();
    const prior = requests.get(key);
    requests.set(key,{session:prior?.session === root ? root : session,amount:amount ?? prior?.amount ?? null});
  }

  for (const {session,amount} of requests.values()) {
    const group = groups.get(session);
    if (amount === null) { group.pending++; }
    else { group.amount = (group.amount ?? 0) + amount; }
  }
  // 每个会话只使用最新的整份账单，同一秒优先保留 Magpie 原始请求记录。
  let source = latest.has(root) ? 'magpie' : null;
  let total = null, pending = 0;
  for (const [id,group] of groups) {
    const entry = local.get(id);
    if (entry && (!latest.has(id) || entry.time > latest.get(id))) {
      if (id === root) source = 'cc-switch';
      group.amount = entry.amount;
      group.pending = entry.pending;
    }
    pending += group.pending;
    if (group.amount !== null) total = (total ?? 0) + group.amount;
  }
  return {source,amount:total,pending,main:groups.get(root),children:[...groups.values()].slice(1)};
}

export function latestBillingUsage(text,session,responseIds,program) {
  const records=csvRecords(text);
  const header=records.next().value ?? [];
  const index=Object.fromEntries(header.map((field,position)=>[field,position]));
  let latest=-Infinity, result=null;
  for (const row of records) {
    if (billingSession(row,index,session,responseIds,program)!==session || !/^2\d\d$/.test(row[index.status])) continue;
    const time=Date.parse(row[index.time]);
    if (!Number.isFinite(time) || time<latest) continue;
    latest=time;
    const id=row[index.provider_key_id];
    result={time, provider:row[index.provider], model:row[index.requested_model] || row[index.model],
      account:row[index.provider_account], keyId:id};
  }
  return result;
}

export function latestBillingKey(text,session,responseIds,program) {
  const usage=latestBillingUsage(text,session,responseIds,program);
  return /^[a-f0-9]{10}$/i.test(usage?.keyId ?? '') ? {provider:usage.provider,id:usage.keyId} : null;
}

// 只合计同一已核实 Key 的成功记录。缺少金额时不声称有完整累计。
export function magpieTotal(text,usage){
  if (!usage?.verifiedKey || !usage.keyId) return null;
  const records=csvRecords(text);
  const index=Object.fromEntries((records.next().value??[]).map((field,i)=>[field,i]));
  const amounts=new Map();
  for (const row of records) {
    if (row[index.provider_key_id]!==usage.keyId || !/^2\d\d$/.test(row[index.status])) continue;
    const raw=row[index.cost_usd]?.trim();
    if (!raw || !Number.isFinite(Number(raw)) || Number(raw)<0) return null;
    amounts.set(row[index.request_id] || row[index.response_id] || Symbol(),Number(raw));
  }
  return amounts.size ? [...amounts.values()].reduce((sum,value)=>sum+value,0) : null;
}
