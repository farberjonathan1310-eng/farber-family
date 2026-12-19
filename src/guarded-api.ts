import {api as sdkApi,auth} from '@appdeploy/client';
import {createWriteSafety,receiptTarget,responseKnown,RECOVERY_KEY} from './write-safety.js';
// The durable journal belongs to the signed-in user, not to the device: another
// account on the same phone is not blocked by it, and it is kept until its owner returns.
let userId:string|null=null;
const scopedKey=(id:string|null)=>RECOVERY_KEY+':'+(id||'signed-out');
// Each user's journal lives under its own key; the write gate picks the store of the user who started the write.
const storageFor=(scope:string|null)=>{const map=(k:string)=>k===RECOVERY_KEY?scopedKey(scope):k;return {getItem:(k:string)=>window.localStorage.getItem(map(k)),setItem:(k:string,v:string)=>window.localStorage.setItem(map(k),v),removeItem:(k:string)=>window.localStorage.removeItem(map(k))};};
const legacyStorage={getItem:(k:string)=>window.sessionStorage.getItem(k),setItem:(k:string,v:string)=>window.sessionStorage.setItem(k,v),removeItem:(k:string)=>window.sessionStorage.removeItem(k)};
// Web Locks serializes tabs per user where supported (older Safari falls back to the durable journal).
const lock=async<T>(fn:()=>Promise<T>,scope:string|null):Promise<T>=>navigator.locks?await navigator.locks.request('ff-write-gate-v3:'+(scope||'signed-out'),{ifAvailable:true},async held=>{if(!held)throw Error('FF_WRITE_ALREADY_IN_FLIGHT');return fn();}):fn();
export const writeSafety=createWriteSafety({online:()=>navigator.onLine,storageFor,legacyStorage,lock,onChange:()=>window.dispatchEvent(new Event('ff-write-safety'))});
// A journal written before the user was known (3.2 unscoped key, or a legacy marker
// migrated at start-up) is handed to the first signed-in user. Never silently deleted.
function adopt(from:string){
  try{
    const value=window.localStorage.getItem(from);if(value===null)return;
    const to=scopedKey(userId);
    if(window.localStorage.getItem(to)===null)window.localStorage.setItem(to,value);
    if(window.localStorage.getItem(to)!==null)window.localStorage.removeItem(from);
  }catch{/* storage unavailable: the gate reports it */}
}
async function currentUser(){
  let id:string|null=null;
  try{id=(await auth.getUser())?.userId||null;}catch{id=userId;}
  if(id!==userId){userId=id;if(id){adopt(RECOVERY_KEY);adopt(scopedKey(null));}writeSafety.setScope(id);writeSafety.connectionChanged();}
  return id;
}
void currentUser();
window.addEventListener('storage',e=>{if(e.key===null||e.key.startsWith(RECOVERY_KEY))writeSafety.connectionChanged();});
export const verifyPendingWrite=()=>writeSafety.reconcile(sdkApi.get.bind(sdkApi));
export const releasePendingWrite=()=>writeSafety.release();
export const api={get:sdkApi.get.bind(sdkApi) as typeof sdkApi.get,post:(async(...args:Parameters<typeof sdkApi.post>)=>{await currentUser();const target=receiptTarget(args[0],args[1]);return writeSafety.write(()=>sdkApi.post(...args),target,r=>responseKnown(target,r));}) as typeof sdkApi.post};
