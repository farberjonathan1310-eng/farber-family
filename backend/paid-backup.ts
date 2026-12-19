import {db,storage,error,json} from '@appdeploy/sdk';
import type {RouterContext} from '@appdeploy/sdk';
import {paidTable,paidReleaseApproved} from './paid-release';
import {loadPaidBackupKey,paidBackupKeyReady,writeEncryptedBackup} from './paid-backup-crypto';

// Deliberately distinct from both TEST backup storage and synthetic QA.
export const paidBackupCollections=['memberships','test_business_drafts','test_referral_wallets','test_absences','test_billing_receipts','test_pilot_participants','test_pilot_control','test_referral_awards','test_referral_codes','test_customer_profiles','test_consent_receipts','test_billing_entries','test_billing_requests','test_customer_requests','test_billing_failures','test_billing_schedule','test_billing_clock','test_pilot_seats','redemption_receipts','policy_receipts','test_flex_accounts','test_flex_receipts','test_flex_control','test_flex_notice_preferences','test_flex_notices','test_fixed_requests','test_appointment_changes','test_appointment_index','test_notice_reads'];
const names=paidBackupCollections;
export async function paidBackupPlan(){
  return json({mode:'paid',released:paidReleaseApproved(),collections:names.length,backupExecuted:false,consistentSnapshot:false,privateStorage:true,encryptionRequired:true,encryptionConfigured:await paidBackupKeyReady(),restoreVerified:false,syntheticProof:await readRestoreProof()});
}
type RestoreProof={scope:string;passed:boolean;count:number;verifiedAt:string;productionChanged:boolean};
const proofTable='qa_ff_paid_backup_proof';
async function readRestoreProof(){
  const [p]=await db.get<RestoreProof>(proofTable,['v1'],{consistent:true});
  return p?.scope==='synthetic-paid-backup'&&p.passed===true&&p.count===1&&p.productionChanged===false&&Number.isFinite(Date.parse(p.verifiedAt))?p:null;
}
// Test the backup serialization, storage roundtrip and restored record in a distinct QA namespace.
export async function verifyPaidBackupFixture(){
  if(await readRestoreProof())return;
  const runId=crypto.randomUUID(),path='private-qa-paid-backups/'+runId+'.json',table='qa_ff_paid_restore_sandbox';
  const payload={mode:'paid',tier:'BASIC',quota:2,used:1,amountAgorot:18500,reference:'QA-PAID-BACKUP'};
  const content=JSON.stringify({schema:1,mode:'paid',collection:'memberships',items:[{id:'synthetic',...payload}]});
  try{
    const [ok]=await storage.write([{path,content,contentType:'application/json'}]);if(!ok)throw Error('Paid QA backup write failed');
    const [saved]=await storage.read([path]);if(saved?.content!==content)throw Error('Paid QA backup read mismatch');
    const parsed=JSON.parse(saved.content);
    const [created]=await db.tx.add(table,[{id:runId,payload:parsed.items[0]}]);if(!created)throw Error('Paid QA restore failed');
    const [restored]=await db.get<{payload:unknown}>(table,[runId],{consistent:true});
    const expected={id:'synthetic',...payload};
    const actual=restored?.payload;
    if(!actual||typeof actual!=='object'||Array.isArray(actual)||
       Object.keys(actual).length!==Object.keys(expected).length||
       Object.entries(expected).some(([key,value])=>(actual as Record<string,unknown>)[key]!==value))
      throw Error('Paid QA restored record mismatch');
  }finally{
    const results=await Promise.allSettled([
      (async()=>{const [ok]=await db.delete(table,[runId]);if(!ok||(await db.get(table,[runId],{consistent:true}))[0])throw Error('Paid QA restore cleanup failed');})(),
      (async()=>{const [ok]=await storage.delete([path]);if(!ok||(await storage.read([path]))[0]?.content!=null)throw Error('Paid QA backup cleanup failed');})()
    ]);
    if(results.some(r=>r.status==='rejected'))throw Error('Paid QA backup cleanup not verified');
  }
  const row={id:'v1',scope:'synthetic-paid-backup',passed:true,count:1,verifiedAt:new Date().toISOString(),productionChanged:false};
  const [created]=await db.tx.add(proofTable,[row]);
  if(!created&&!await readRestoreProof())throw Error('Paid QA proof not recorded');
}


export async function verifyCurrentPaidBackupQA(){
  const proofTable='qa_ff_current_paid_acceptance',key='backup-current-v1';
  if((await db.get<{status:string}>(proofTable,[key],{consistent:true}))[0]?.status==='passed')return;
  const run=crypto.randomUUID(),path='private-qa-paid-backups/current-'+run+'.json',table='qa_ff_paid_current_restore_sandbox';
  const items=[
    {id:run+'-member',collection:'memberships',payload:{mode:'paid',tier:'PLUS',quota:3,used:1,paidTotal:270}},
    {id:run+'-flex',collection:'test_flex_accounts',payload:{mode:'paid',size:10,price:900,goal:'2027-03-02',remaining:8}},
    {id:run+'-receipt',collection:'test_billing_receipts',payload:{mode:'paid',reference:'QA-SYNTHETIC',amountAgorot:27000}},
    {id:run+'-consent',collection:'test_consent_receipts',payload:{mode:'paid',terms:true,privacy:true,marketing:false}}
  ];
  const ids=items.map(x=>x.id),content=JSON.stringify({schema:1,mode:'paid',items});
  try{
    const [written]=await storage.write([{path,content,contentType:'application/json'}]);if(!written)throw Error('CURRENT_BACKUP_WRITE');
    const [saved]=await storage.read([path]);if(saved?.content!==content)throw Error('CURRENT_BACKUP_READ');
    const parsed=JSON.parse(saved.content) as {items:typeof items};
    if((await db.tx.add(table,parsed.items)).some(x=>!x))throw Error('CURRENT_BACKUP_RESTORE_WRITE');
    const rows=await db.get<{collection:string;payload:Record<string,unknown>}>(table,ids,{consistent:true});
    for(let i=0;i<items.length;i++){
      const expected=items[i],row=rows[i],payload=expected.payload as Record<string,unknown>;
      if(!row||row.collection!==expected.collection||Object.keys(row.payload).length!==Object.keys(payload).length||Object.keys(payload).some(k=>row.payload[k]!==payload[k]))throw Error('CURRENT_BACKUP_RESTORE_COMPARE');
    }
  }finally{
    const cleanup=await Promise.allSettled([db.delete(table,ids),storage.delete([path])]);
    if(cleanup.some(x=>x.status!=='fulfilled'))throw Error('CURRENT_BACKUP_CLEANUP');
    if((await db.get(table,ids,{consistent:true})).some(Boolean)||(await storage.read([path]))[0]?.content!=null)throw Error('CURRENT_BACKUP_CLEANUP_VERIFY');
  }
  const [ok]=await db.tx.add(proofTable,[{id:key,status:'passed',verifiedAt:new Date().toISOString(),checks:['private storage roundtrip','four synthetic record types restored and compared','temporary record and file cleanup verified'],productionChanged:false}]);
  if(!ok&&(await db.get<{status:string}>(proofTable,[key],{consistent:true}))[0]?.status!=='passed')throw Error('CURRENT_BACKUP_PROOF');
}

export async function paidBackupPage(ctx:RouterContext){
  if(!paidReleaseApproved())return error('שער השחרור נעול',403);
  const b=ctx.body as {collection?:string;cursor?:string}|null;
  if(!b||!names.includes(b.collection||'')||(b.cursor!==undefined&&(typeof b.cursor!=='string'||b.cursor.length>4000)))return error('בקשת גיבוי לא תקינה',400);
  let key:CryptoKey;
  try{key=await loadPaidBackupKey();}catch{return error('נדרש מפתח הצפנה מאובטח לגיבוי',503);}
  const collection=b.collection!;
  const page=await db.list(paidTable(collection),{limit:2,nextToken:b.cursor||undefined,appdeploy_system_id:true});
  const id=crypto.randomUUID(),path='private-paid-pilot-v1-backups/'+collection+'/'+id+'.json';
  const content=JSON.stringify({schema:1,mode:'paid',collection,createdAt:new Date().toISOString(),items:page.items});
  if(new TextEncoder().encode(content).length>900000)return error('עמוד גיבוי גדול מדי',413);
  try{await writeEncryptedBackup(key,path,content);}
  catch(e){return e instanceof Error&&e.message==='BACKUP_ENCRYPTED_PAGE_TOO_LARGE'?error('עמוד גיבוי מוצפן גדול מדי',413):error('כתיבה או אימות גיבוי מוצפן נכשלו',503);}
  return json({id,mode:'paid',collection,count:page.items.length,verified:true,encrypted:true,nextToken:page.nextToken||null,consistentSnapshot:false,restoreVerified:false});
}
