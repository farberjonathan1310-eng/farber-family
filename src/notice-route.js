export function hasNoticeRoute(href){
  try{const u=new URL(href);return u.searchParams.get('ff_notice')==='1'||u.hash==='#ff-notifications';}catch{return false;}
}
export function cleanNoticeRoute(href){
  const u=new URL(href);u.searchParams.delete('ff_notice');
  if(u.hash==='#ff-notifications')u.hash='';
  return u.pathname+u.search+u.hash;
}
export function recentUnreadPersonal(messages,readKeys,handled,now){
  if(!Array.isArray(messages)||!Array.isArray(readKeys))return null;
  return messages.filter(m=>{
    const at=Date.parse(m?.personalPushAt||''),end=Date.parse(m?.endAt||'');
    const key='message:'+m?.id+':'+m?.version;
    return typeof m?.id==='string'&&typeof m?.version==='string'&&Number.isFinite(at)&&at<=now&&now-at<=180000&&end>now&&!readKeys.includes(key)&&!handled.includes(key);
  }).sort((a,b)=>Date.parse(b.personalPushAt)-Date.parse(a.personalPushAt))[0]||null;
}
