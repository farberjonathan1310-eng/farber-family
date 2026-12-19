// Mutation journal. Never auto-replay an uncertain write.
// - Financial writes with a server receipt route (payment, redeem, restore, FLEX)
//   keep a durable journal in storage until a matching receipt is found or the
//   user explicitly releases it after checking balance/history.
// - Other writes (profile, preferences, notices, feedback, requests) are only
//   blocked in memory until the page is refreshed.
export const RECOVERY_KEY='ff-write-recovery-v3';
export const LEGACY_KEY='ff-write-recovery-v2';
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ambiguous=/לא אומת|טרם אומת|לברר|could not verify|not (?:yet )?verified|unverified|not confirmed|could not confirm|unknown outcome|unresolved|review required/i;
export function definiteRejection(error,target=null){
 const status=error?.response?.status,d=error?.response?.data;
 if(!Number.isInteger(status)||status<400||status>499||[408,429].includes(status))return false;
 if(d?.code==='FF_OUTCOME_UNKNOWN')return false;
 if(d?.code==='FF_NOT_APPLIED')return true;
 // The server answered and refused. Without a code, only explicit "unverified" wording is in doubt.
 const message=[d?.error,d?.message,typeof d==='string'?d:''].filter(x=>typeof x==='string').join(' ');
 if(ambiguous.test(message))return false;
 // Financial writes (payment, redeem, restore, FLEX, refund): an uncoded refusal is trusted only
 // for standard pre-flight statuses. An uncoded 409 keeps the journal (receipt check / release).
 if(target)return [400,401,403,404,405,422].includes(status);
 return true;
}
// Only allowlisted, existing receipt routes; no body, names, payment details or tokens persisted.
export function receiptTarget(path,body){
 // Refund decisions are keyed by the refund request ID in the path. There is no receipt
 // route, so an unknown outcome is resolved by checking history and releasing manually.
 const refund=/^\/api\/admin\/paid-pilot\/refund\/([0-9a-f-]{36})$/i.exec(path||'');
 if(refund&&uuid.test(refund[1]))return {path:null,params:{requestId:refund[1]},mode:'paid',kind:'refund'};
 const requestId=body?.requestId;if(typeof requestId!=='string'||!uuid.test(requestId))return null;
 if(path==='/api/flex/cancel'||path==='/api/paid-pilot/flex/cancel')return {path:path+'-receipt',params:{requestId},mode:path.includes('/paid-pilot/')?'paid':'test',kind:'flex'};
 let m=/^\/api\/admin\/paid-pilot\/([^/]+)\/(payment|redeem|restore)$/.exec(path);
 if(m&&uuid.test(m[1]))return {path:m[2]==='payment'?`/api/admin/paid-pilot/${m[1]}/receipt`:`/api/admin/paid-pilot/${m[1]}/service-receipt`,params:{requestId,...(m[2]==='payment'?{}:{kind:m[2]})},mode:'paid',kind:m[2]};
 m=/^\/api\/admin\/(paid-pilot\/)?flex\/([^/]+)$/.exec(path);
 if(m&&uuid.test(m[2]))return {path:path+'/receipt',params:{requestId},mode:m[1]?'paid':'test',kind:'flex'};
 m=/^\/api\/admin\/memberships\/([^/]+)\/(manual-payment|redeem)$/.exec(path);
 if(m&&uuid.test(m[1]))return {path:m[2]==='redeem'?`/api/admin/memberships/${m[1]}/redemption-receipt/${requestId}`:`/api/admin/memberships/${m[1]}/manual-receipt`,params:m[2]==='redeem'?{}:{requestId},mode:'test',kind:m[2]};
 return null;
}
export function receiptVerified(target,d){
 if(!target||!target.path||d?.verified!==true||d.mode!==target.mode)return false;
 const r=d.result;
 if(target.kind==='payment')return r?.id===target.params.requestId&&r.mode==='paid'&&r.externalPaymentRecorded===true;
 if(target.kind==='manual-payment')return r?.id===target.params.requestId&&r.manualTest===true&&r.mode==='test';
 if(target.kind==='flex')return r?.id===target.params.requestId&&r.mode===target.mode;
 if(target.mode==='test'&&target.kind==='redeem')return Number.isSafeInteger(d.remaining)&&d.remaining>=0;
 return r?.mode===target.mode&&Number.isSafeInteger(r.remaining)&&r.remaining>=0&&(target.kind==='restore'?['restored','restoreLimitReached','nothingToRestore'].includes(r.outcome)&&r.applied===(r.outcome==='restored'):r.outcome==='redeemed'&&r.applied===true);
}
export function responseKnown(target,result){
 const d=result?.data;
 if(d?.code==='FF_OUTCOME_UNKNOWN'||['unverified','unresolved','unknown'].includes(d?.outcome))return false;
 if(!target)return d!==undefined&&d!==null;
 if(!d||d.mode!==target.mode)return target.kind==='manual-payment'&&d?.manualTest===true&&d.outcome==='rejected';
 if(target.kind==='payment')return d.id===target.params.requestId&&d.externalPaymentRecorded===true;
 if(target.kind==='manual-payment')return d.manualTest===true&&(d.outcome==='rejected'||d.id===target.params.requestId);
 if(target.kind==='flex')return d.id===target.params.requestId;
 if(target.kind==='refund')return d.id===target.params.requestId&&d.executed===true;
 return Number.isSafeInteger(d.remaining)&&d.remaining>=0&&(target.kind==='restore'?['restored','restoreLimitReached','nothingToRestore'].includes(d.outcome)&&d.applied===(d.outcome==='restored'):d.outcome===undefined||(d.outcome==='blocked'&&d.applied===false));
}
// After an unknown outcome, the original request may still be running on the server.
// Manual release is allowed only once the browser has seen it end and this much time has passed.
export const RELEASE_DELAY_MS=120000;
export function createWriteSafety({online,storage,storageFor,onChange=()=>{},timeoutMs=25000,lock=async fn=>fn(),legacyStorage,now=Date.now}){
 // Everything about a write belongs to the signed-in user who started it (scope): the durable
 // journal (storageFor(scope)), the in-flight counters and the in-memory flags. Switching user
 // never blocks, unblocks or clears another user's state.
 const storeOf=storageFor||(()=>storage);
 let storageOK=true,scope=null;const scopes=new Map();
 const fresh=()=>({pending:0,lateInFlight:0,interrupted:false,uncertain:false,memoryUncertainAt:0});
 const S=(key=scope)=>{if(!scopes.has(key))scopes.set(key,fresh());return scopes.get(key);};
 function read(key=scope){try{return storeOf(key).getItem(RECOVERY_KEY);}catch{storageOK=false;return 'unreadable';}}
 // A readable durable journal for this user blocks every write; unreadable storage only blocks financial writes.
 const journalBlocks=()=>{const raw=read();return raw!==null&&raw!=='unreadable';};
 try{const st=storeOf(null);if(st.getItem(LEGACY_KEY)!==null||legacyStorage?.getItem(LEGACY_KEY)!=null){if(!st.getItem(RECOVERY_KEY))st.setItem(RECOVERY_KEY,'legacy-review');st.removeItem(LEGACY_KEY);legacyStorage?.removeItem(LEGACY_KEY);}}catch{storageOK=false;}
 function parse(raw){try{const d=JSON.parse(raw);return d?.version===3?d:null;}catch{return null;}}
 function releaseAt(raw=read()){const at=parse(raw)?.at,m=S().memoryUncertainAt;return Math.max(Number.isFinite(at)?at+RELEASE_DELAY_MS:0,m?m+RELEASE_DELAY_MS:0);}
 const state=()=>{const raw=read(),s=S();return {pending:s.pending,interrupted:s.interrupted,uncertain:s.uncertain,recovery:raw!==null&&raw!=='unreadable'&&!s.pending,storageOK,online:online(),canVerify:!!parse(raw)?.target?.path,lateInFlight:s.lateInFlight,releaseAt:releaseAt(raw)};};
 const emit=()=>onChange(state());
 // Clears the journal of the given user only, and only if it is still the expected entry.
 function clear(raw,key=scope){try{if(read(key)!==raw)return false;storeOf(key).removeItem(RECOVERY_KEY);return read(key)===null&&storageOK;}catch{storageOK=false;return false;}}
 function connectionChanged(){if(!online())for(const s of scopes.values())if(s.pending){s.interrupted=true;s.uncertain=true;s.memoryUncertainAt=s.memoryUncertainAt||now();}emit();}
 // Switch to another signed-in user (null = signed out).
 function setScope(key){if(key===scope)return;scope=key;emit();}
 async function reconcile(get){
  const key=scope;
  return lock(async()=>{
   if(!online()||S(key).pending||!storageOK)return false;
   const raw=read(key),target=parse(raw)?.target;if(!target)return false;
   // Re-derive allowlist from the receipt path shape, not arbitrary URLs from storage.
   if(!['/api/flex/cancel-receipt','/api/paid-pilot/flex/cancel-receipt'].includes(target.path)&&!/^\/api\/admin\/(?:paid-pilot\/(?:flex\/)?[0-9a-f-]+\/(?:receipt|service-receipt)|flex\/[0-9a-f-]+\/receipt|memberships\/[0-9a-f-]+\/(?:manual-receipt|redemption-receipt\/[0-9a-f-]+))$/i.test(target.path))return false;
   let timer;try{const result=await Promise.race([Promise.resolve(get(target.path,{params:target.params})),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('FF_RECEIPT_TIMEOUT')),Math.min(timeoutMs,12000));})]);if(!receiptVerified(target,result?.data)||!clear(raw,key))return false;Object.assign(S(key),{interrupted:false,uncertain:false,memoryUncertainAt:0});emit();return true;}catch{return false;}finally{clearTimeout(timer);}
  },key);
 }
 async function write(send,target=null,validate=()=>true){
  const key=scope,s=S(key);
  if(!online()){emit();throw Error('FF_WRITE_OFFLINE');}
  if(s.pending)throw Error('FF_WRITE_ALREADY_IN_FLIGHT');
  return lock(async()=>{
   if(!online())throw Error('FF_WRITE_OFFLINE');
   if(s.interrupted||s.uncertain||read(key)!==null&&read(key)!=='unreadable')throw Error('FF_WRITE_REQUIRES_REVIEW');
   if(target&&(!storageOK||read(key)!==null))throw Error('FF_WRITE_RECOVERY_STORAGE_UNAVAILABLE');
   if(s.pending)throw Error('FF_WRITE_ALREADY_IN_FLIGHT');
   s.pending++;const owned=target?JSON.stringify({version:3,token:globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`,at:now(),target}):null;
   if(owned){try{storeOf(key).setItem(RECOVERY_KEY,owned);if(read(key)!==owned)throw Error('journal conflict');}catch{storageOK=false;s.pending--;emit();throw Error('FF_WRITE_RECOVERY_STORAGE_UNAVAILABLE');}}
   let timer,known=false,timedOut=false;
   const sent=Promise.resolve().then(send);
   try{
    const result=await Promise.race([sent,new Promise((_,reject)=>{timer=setTimeout(()=>{timedOut=true;reject(Error('FF_WRITE_TIMEOUT'));},timeoutMs);})]);
    if(!validate(result))throw Error('FF_WRITE_UNVERIFIED_RESPONSE');
    known=true;return result;
   }catch(e){known=definiteRejection(e,target);throw e;}
   finally{
    clearTimeout(timer);s.pending--;
    // A timed-out request may still complete; this user's release stays refused until the browser sees it end.
    if(timedOut){s.lateInFlight++;sent.then(()=>{},()=>{}).finally(()=>{s.lateInFlight--;emit();});}
    // Success clears the journal of the user who started the write, even if another user is signed in now.
    const ok=known&&(!owned||clear(owned,key));
    Object.assign(s,{interrupted:!ok,uncertain:!ok,memoryUncertainAt:ok?0:now()});
    emit();
   }
  },key);
 }
 // Explicit user release after checking balance/history (or refreshing for non-financial writes).
 // Never replays anything; only lifts the block on this device for the signed-in user.
 function release(){
  const s=S();
  if(!online()||s.pending||s.lateInFlight>0)return false;
  const raw=read();
  if(now()<releaseAt(raw))return false;
  if(raw!==null&&raw!=='unreadable'&&!clear(raw))return false;
  Object.assign(s,{interrupted:false,uncertain:false,memoryUncertainAt:0});emit();return true;
 }
 return {state,connectionChanged,reconcile,write,release,setScope};
}
