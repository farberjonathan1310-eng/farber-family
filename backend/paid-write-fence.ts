import {db} from '@appdeploy/sdk';
const table='paid_recovery_write_guard_v1',key='global';
type Guard={revision:number;epoch:number;active:Record<string,number>};
const empty=():Guard=>({revision:-1,epoch:0,active:{}});
async function current(){
  const [row]=await db.get<Guard>(table,[key],{consistent:true});
  if(!row)return empty();
  if(!Number.isSafeInteger(row.revision)||!Number.isSafeInteger(row.epoch)||!row.active||typeof row.active!=='object'||Array.isArray(row.active)||Object.values(row.active).some(x=>!Number.isFinite(x)))throw Error('INVALID_BACKUP_WRITE_GUARD');
  return row;
}
async function change(fn:(row:Guard)=>Guard){
  for(let i=0;i<5;i++){
    const old=await current(),next=fn(old);
    const record={...next,revision:old.revision+1,epoch:old.epoch+1};
    if(old.revision<0){if((await db.tx.add(table,[{id:key,...record}]))[0])return;}
    else if((await db.tx.update(table,[{id:key,record,if:{revision:old.revision}}],{patch:true}))[0])return;
  }
  throw Error('BACKUP_WRITE_GUARD_CONFLICT');
}
export async function paidWriteState(){
  const s=await current(),now=Date.now();
  // SDK backend invocations have a 30-second ceiling; retain abandoned claims for 2 minutes.
  return {epoch:s.epoch,active:Object.values(s.active).filter(t=>t>now).length};
}
export async function withPaidMutation<T>(work:()=>Promise<T>):Promise<T>{
  const token=crypto.randomUUID();
  await change(s=>({ ...s,active:{...Object.fromEntries(Object.entries(s.active).filter(([,expiry])=>expiry>Date.now())),[token]:Date.now()+120000}}));
  try{return await work();}
  finally{
    // Never turn an already committed payment into a reported failure just because guard cleanup failed.
    // An abandoned claim remains active until its safe expiry, and the epoch has already advanced.
    try{await change(s=>{const active={...s.active};delete active[token];return {...s,active};});}
    catch{console.warn('PAID_RECOVERY_WRITE_GUARD_CLEANUP_PENDING');}
  }
}
export function fenceMatches(saved:number,actual:{epoch:number;active:number}){
  return Number.isSafeInteger(saved)&&saved===actual.epoch&&actual.active===0;
}
