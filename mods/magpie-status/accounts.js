// 按来源、provider 与账户身份归组，重复展示的会话只计一次。
export function accountGroups(cards,routes) {
  const groups=new Map();
  const key=(provider,kind,user,source='magpie')=>JSON.stringify([source,provider,kind,user??'']);
  for (const card of cards) {
    const id=key(card.provider,card.kind,card.user,card.source);
    if (!groups.has(id)) groups.set(id,{card,sessions:new Set()});
  }
  for (const {sessionId,usage} of routes) {
    if (!sessionId || !usage) continue;
    const id=usage.source==='cc-switch' ? key(usage.provider,'balance',null,'cc-switch') :
      usage.keyId && usage.verifiedKey ? key(usage.provider,'balance') :
      !usage.keyId && usage.account ? key(usage.provider,'subscription',usage.account) : null;
    groups.get(id)?.sessions.add(sessionId);
  }
  return [...groups.values()].map(({card,sessions})=>({card,count:sessions.size}));
}

export function accountTail(cards,routes) {
  const groups=accountGroups(cards,routes??[]);
  const active=routes ? groups.filter(group=>group.count).length : '…';
  return 'Active '+active+' · All '+groups.length;
}
