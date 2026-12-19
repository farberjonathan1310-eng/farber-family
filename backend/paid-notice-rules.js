export function personalMessageInput(raw){
  const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if(!raw||typeof raw.requestId!=='string'||typeof raw.customerId!=='string'||!uuid.test(raw.requestId)||!uuid.test(raw.customerId)||typeof raw.title!=='string'||typeof raw.message!=='string'||!raw.title.trim()||raw.title.trim().length>100||!raw.message.trim()||raw.message.trim().length>1000||typeof raw.push!=='boolean')return null;
  return {requestId:raw.requestId,customerId:raw.customerId,title:raw.title.trim(),message:raw.message.trim(),push:raw.push};
}
export function maySendPersonalPush(released,active,pref,requested){
  return released===true&&active===true&&pref?.mode==='paid'&&pref.enabled===true&&requested===true;
}
export function samePersonalRequest(old,input,actor){
  return old?.mode==='paid'&&old.kind==='message'&&old.audience==='individual'&&old.customerId===input.customerId&&old.title===input.title&&old.message===input.message&&old.pushRequested===input.push&&old.publishedBy===actor;
}
