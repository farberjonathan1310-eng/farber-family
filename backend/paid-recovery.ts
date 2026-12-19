import {db,storage,json,requireAuth} from '@appdeploy/sdk';
import type {RouterRoutes} from '@appdeploy/sdk';
import {paidTable,paidReleaseApproved,paidTermsVersion,actualReference,accountingApproved,firstPaidPilotStage,paidPilotCapacity} from './paid-release';
import {documentsApproved} from './app-consent-rules.js';
import {approvedPaidParticipant} from './paid-continuation.js';
import {onboardingComplete} from './onboarding';
import {hasCurrentPaidConsent} from './app-consent';
import {firstPaymentRecordChecks,exactArchiveRows,firstPaymentRulesProof} from './first-payment-rules.js';
import {requireCurrentOwner} from './pilot-access';
import {paidBackupCollections} from './paid-backup';
import {loadPaidBackupKey,paidBackupKeyStatus,writeEncryptedBackup,readEncryptedBackup,verifyEncryptedBackupFixture,encryptedBackupFixtureProof} from './paid-backup-crypto';
import {paidWriteState,fenceMatches} from './paid-write-fence';

const control='qa_ff_recovery_control_v1',proofKey='all-collections-v1';
const privateRoot='private-paid-recovery-v1/';
const retryableBackupFailures=new Set([
  'BACKUP_ACTIVITY_CHANGED','BACKUP_SOURCE_CHANGED_OR_HASH_MISMATCH','BACKUP_SOURCE_CHANGED',
  'BACKUP_WRITE_FAILED','BACKUP_READBACK_FAILED',
]);
const dayKey=(now:number)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function canonical(v:unknown):string{
  if(v===null||typeof v!=='object')return JSON.stringify(v)??'null';
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  const o=v as Record<string,unknown>;return '{'+Object.keys(o).filter(k=>o[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+canonical(o[k])).join(',')+'}';
}
async function digest(content:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content)))).map(n=>n.toString(16).padStart(2,'0')).join('');}
async function writeVerified(path:string,content:string){
  if(new TextEncoder().encode(content).length>900000)throw Error('BACKUP_PAGE_TOO_LARGE');
  if(!(await storage.write([{path,content,contentType:'application/json'}]))[0])throw Error('BACKUP_WRITE_FAILED');
  if((await storage.read([path]))[0]?.content!==content)throw Error('BACKUP_READBACK_FAILED');
}
type Row={key:string;record:Record<string,unknown>};
type Envelope={schema:number;collection:string;rows:Row[]};
function envelope(collection:string,rows:Row[]):Envelope{return {schema:1,collection,rows:[...rows].sort((a,b)=>a.key.localeCompare(b.key))};}
async function sourcePage(collection:string,cursor?:string){
  const page=await db.list(paidTable(collection),{limit:2,nextToken:cursor||undefined,appdeploy_system_id:true});
  const ids=page.items.map(x=>x.__appdeploy_ddb_id);
  if(ids.some(x=>typeof x!=='string'||!x)||new Set(ids).size!==ids.length)throw Error('BACKUP_INVALID_KEYS');
  const records=ids.length?await db.get<Record<string,unknown>>(paidTable(collection),ids,{consistent:true}):[];
  if(records.some(x=>x===null))throw Error('BACKUP_SOURCE_CHANGED');
  return {body:canonical(envelope(collection,ids.map((key,i)=>({key,record:records[i]!})))),count:ids.length,next:page.nextToken||null};
}
async function restoreSandbox(run:string,items:Envelope[]){
  const table='qa_ff_recovery_restore_sandbox_v1';
  const rows=items.flatMap(e=>e.rows.map(r=>({id:run+':'+e.collection+':'+r.key,collection:e.collection,sourceKey:r.key,record:r.record})));
  const ids=rows.map(r=>r.id);
  if(new Set(ids).size!==ids.length)throw Error('RESTORE_DUPLICATE_KEYS');
  try{
    if(rows.length&&(await db.tx.add(table,rows)).some(x=>!x))throw Error('RESTORE_WRITE_FAILED');
    const found=ids.length?await db.get<Record<string,unknown>>(table,ids,{consistent:true}):[];
    for(let i=0;i<rows.length;i++){
      const r=found[i],expected=rows[i];
      if(!r||r.collection!==expected.collection||r.sourceKey!==expected.sourceKey||canonical(r.record)!==canonical(expected.record))throw Error('RESTORE_COMPARE_FAILED');
    }
  }finally{
    if(ids.length){if((await db.delete(table,ids)).some(x=>!x)||(await db.get(table,ids,{consistent:true})).some(Boolean))throw Error('RESTORE_CLEANUP_FAILED');}
  }
  return rows.length;
}
export async function verifyAllRecoveryCollections(){
  const [old]=await db.get<{status:string}>(control,[proofKey],{consistent:true});if(old?.status==='passed')return;
  const run=crypto.randomUUID(),path='private-qa-paid-backups/full-'+run+'.json';
  const samples:Record<string,Record<string,unknown>>={memberships:{tier:'PLUS',quota:3,used:1,paidTotal:270},test_flex_accounts:{size:10,remaining:8,price:900,goal:'2027-03-02'},test_billing_entries:{amount:270,outcome:'approved'},test_consent_receipts:{terms:true,privacy:true},redemption_receipts:{remaining:2},test_billing_receipts:{reference:'QA-ONLY',amountAgorot:27000}};
  const items=paidBackupCollections.map(name=>envelope(name,[{key:'fixture',record:{mode:'paid',collection:name,...samples[name]}}]));
  const content=canonical({schema:1,scope:'synthetic',items}),hash=await digest(content);
  let count=0;
  try{
    await writeVerified(path,content);
    const saved=(await storage.read([path]))[0]?.content;
    if(!saved||await digest(saved)!==hash)throw Error('BACKUP_HASH_FAILED');
    const parsed=JSON.parse(saved) as {items:Envelope[]};
    if(parsed.items.length!==paidBackupCollections.length||parsed.items.some((e,i)=>e.collection!==paidBackupCollections[i]))throw Error('BACKUP_COLLECTION_COVERAGE_FAILED');
    count=await restoreSandbox(run,parsed.items);
    if(count!==paidBackupCollections.length)throw Error('BACKUP_RESTORE_COUNT_FAILED');
  }finally{
    if(!(await storage.delete([path]))[0]||(await storage.read([path]))[0]?.content!=null)throw Error('BACKUP_QA_CLEANUP_FAILED');
  }
  const [ok]=await db.tx.add(control,[{id:proofKey,status:'passed',scope:'synthetic',collections:paidBackupCollections.length,restored:count,hash,verifiedAt:new Date().toISOString(),productionChanged:false}]);
  if(!ok&&(await db.get<{status:string}>(control,[proofKey],{consistent:true}))[0]?.status!=='passed')throw Error('BACKUP_PROOF_FAILED');
}

type BackupEvidence={
  phase:string;day:string;run:string;manifestHash:string;restored:number;
  counts:Record<string,number>;encryption:string;epoch?:number;
};
const lastBackup=async()=>(await db.get<BackupEvidence>(control,['last-success'],{consistent:true}))[0];
type Checkpoint={day:string;run:string;phase:'capture'|'compare'|'complete'|'failed';index:number;page:number;cursor:string|null;counts:Record<string,number>;pages:Record<string,number>;revision:number;startedAt:string;verifiedAt?:string;failure?:string;manifestHash?:string;epoch:number;captureHash:string;compareHash:string;restored:number;attempt:number;approvedPayments?:number};
async function checkpoint(){return (await db.get<Checkpoint>(control,['daily'],{consistent:true}))[0];}
async function save(old:Checkpoint|null,next:Checkpoint){
  const write=old?db.tx.update(control,[{id:'daily',record:next,if:{revision:old.revision}}],{patch:true}):db.tx.add(control,[{id:'daily',...next}]);
  if(next.phase==='complete'||next.phase==='failed'){
    const summary={day:next.day,run:next.run,phase:next.phase,counts:next.counts,epoch:next.epoch,restored:next.restored,verifiedAt:next.verifiedAt||null,failure:next.failure||null,manifestHash:next.manifestHash||null,encryption:next.phase==='complete'?'AES-256-GCM-v1':null,recordedAt:new Date().toISOString(),attempt:next.attempt};
    await db.transact([write,db.tx.add(control,[{id:'result:'+next.run,...summary}]),...(next.phase==='complete'?[db.tx.update(control,[{id:'last-success',record:summary}])]:[])]);
  }else if(!(await write)[0])throw Error('BACKUP_CHECKPOINT_CONFLICT');
}
const pagePath=(s:Checkpoint)=>privateRoot+s.day+'/'+s.run+'/'+paidBackupCollections[s.index]+'/'+s.page+'.json';
export async function paidDailyRecoveryCycle(){
  await verifyAllRecoveryCollections();
  await verifyEncryptedBackupFixture();
  const rules=recoveryManifestProof();if(rules.passed!==rules.total)throw Error('RECOVERY_MANIFEST_RULES_FAILED');
  if(!paidReleaseApproved())return {statusCode:200,scope:'synthetic',productionBackup:false};
  const backupKey=await loadPaidBackupKey();
  const archive=await archiveState();if(archive?.phase==='checking'){await advanceArchiveVerification(backupKey);return {statusCode:200,scope:'archived-backup-verification'};}
  const today=dayKey(Date.now());let old=await checkpoint();
  const guard=await paidWriteState();
  if(guard.active>0)return {statusCode:200,phase:'waiting-for-quiet-window'};
  if(old?.day===today&&old.phase==='complete'&&fenceMatches(old.epoch,guard)){
    const {m}=await manifestFor(backupKey,old.day,old.run,old.manifestHash||'');
    if(m.approvedPayments!==undefined)return {statusCode:200,phase:'complete'};
  }
  const retryingSameGeneration=old?.day===today&&old.phase==='failed'&&old.epoch===guard.epoch;
  if(old?.day===today&&old.phase==='failed'&&(!retryableBackupFailures.has(old.failure||'')||(retryingSameGeneration&&(old.attempt||1)>=3))){
    return {statusCode:200,phase:'failed'};
  }
  if(old&&old.day!==today&&!['complete','failed'].includes(old.phase)){
    await save(old,{...old,phase:'failed',failure:'INCOMPLETE_BEFORE_DAY_END',revision:old.revision+1});old=await checkpoint();
  }
  if(!old||old.day!==today||old.phase==='failed'||old.phase==='complete'){
    const participants=await db.list(paidTable('test_pilot_participants'),{limit:1});
    if(!participants.items.length)return {statusCode:200,phase:'waiting-for-first-participant'};
    const previous=await lastBackup();
    if(previous)await manifestFor(backupKey,previous.day,previous.run,previous.manifestHash);
    const s:Checkpoint={day:today,run:crypto.randomUUID(),phase:'capture',index:0,page:0,cursor:null,counts:{},pages:{},revision:(old?.revision??-1)+1,startedAt:new Date().toISOString(),epoch:guard.epoch,captureHash:'',compareHash:'',restored:0,approvedPayments:0,attempt:retryingSameGeneration?(old!.attempt||1)+1:1};
    await save(old,s);old=s;
  }
  const start=Date.now();
  for(let n=0;n<6&&Date.now()-start<16000;n++){
    const s=old!;if(s.phase!=='capture'&&s.phase!=='compare')break;
    try{
      if(!fenceMatches(s.epoch,await paidWriteState()))throw Error('BACKUP_ACTIVITY_CHANGED');
      const name=paidBackupCollections[s.index],p=await sourcePage(name,s.cursor||undefined),path=pagePath(s),hash=await digest(p.body);
      const next:Checkpoint={...s,counts:{...s.counts},pages:{...s.pages},revision:s.revision+1};
      if(s.phase==='capture'){
        await writeEncryptedBackup(backupKey,path,p.body);await writeEncryptedBackup(backupKey,path+'.sha256',hash);
        next.counts[name]=(s.counts[name]||0)+p.count;next.pages[name]=s.page+1;
        next.captureHash=await digest(s.captureHash+':'+name+':'+s.page+':'+hash);
      }else{
        const [stored,checksum]=await readEncryptedBackup(backupKey,[path,path+'.sha256']);
        if(stored?.content!==p.body||checksum?.content!==hash||await digest(stored.content)!==hash||(!p.next&&s.page+1!==s.pages[name])||(p.next&&s.page+1>=s.pages[name]))throw Error('BACKUP_SOURCE_CHANGED_OR_HASH_MISMATCH');
        const verifiedPage=JSON.parse(stored.content) as Envelope;
        if(name==='test_billing_entries'){
          next.approvedPayments=(s.approvedPayments||0)+verifiedPage.rows.filter(({record})=>
            record.mode==='paid'&&record.outcome==='approved'&&!!record.manualPayment).length;
        }
        const restored=await restoreSandbox(crypto.randomUUID(),[verifiedPage]);
        if(restored!==p.count)throw Error('BACKUP_RESTORE_COUNT_FAILED');
        next.restored=(s.restored||0)+restored;
        next.compareHash=await digest(s.compareHash+':'+name+':'+s.page+':'+hash);
      }
      if(!fenceMatches(s.epoch,await paidWriteState()))throw Error('BACKUP_ACTIVITY_CHANGED');
      if(p.next){next.page++;next.cursor=p.next;}
      else{next.index++;next.page=0;next.cursor=null;}
      if(next.index===paidBackupCollections.length){
        if(s.phase==='capture'){next.phase='compare';next.index=0;}
        else{
          const total=Object.values(next.counts).reduce((n,x)=>n+x,0);
          if(next.captureHash!==next.compareHash||next.restored!==total||Object.keys(next.counts).length!==paidBackupCollections.length)throw Error('BACKUP_MANIFEST_COUNT_MISMATCH');
          if(!fenceMatches(s.epoch,await paidWriteState()))throw Error('BACKUP_ACTIVITY_CHANGED');
          const manifest=canonical({schema:2,scope:'paid',day:s.day,run:s.run,collections:next.counts,pages:next.pages,startedAt:s.startedAt,verifiedAt:new Date().toISOString(),pageHashChain:next.captureHash,restored:next.restored,approvedPayments:next.approvedPayments||0,epoch:s.epoch,method:'two matching scans, write generation fence and per-page isolated restore',atomicSnapshot:false});
          const manifestHash=await digest(manifest);await writeEncryptedBackup(backupKey,privateRoot+s.day+'/'+s.run+'/manifest.json',manifest);await writeEncryptedBackup(backupKey,privateRoot+s.day+'/'+s.run+'/manifest.sha256',manifestHash);
          next.phase='complete';next.verifiedAt=new Date().toISOString();next.manifestHash=manifestHash;
        }
      }
      await save(s,next);old=next;
    }catch(e){
      const message=e instanceof Error?e.message:'BACKUP_FAILED';
      await save(s,{...s,phase:'failed',failure:/^BACKUP_[A-Z_]+$/.test(message)?message:'BACKUP_OPERATION_FAILED',revision:s.revision+1});
      if(retryableBackupFailures.has(message))return {statusCode:200,phase:'failed',reason:message};
      throw Error('PAID_DAILY_BACKUP_FAILED');
    }
  }
  return {statusCode:200,phase:old?.phase};
}

type ArchiveManifest={schema:number;scope:string;day:string;run:string;collections:Record<string,number>;pages:Record<string,number>;pageHashChain:string;restored:number;atomicSnapshot:boolean;epoch?:number;approvedPayments?:number};
type ArchiveJob={day:string;run:string;manifestHash:string;phase:'checking'|'passed'|'failed';index:number;page:number;count:number;collectionCount:number;chain:string;revision:number;verifiedAt?:string;failure?:string};
const archiveDay=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const archiveRun=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
function validManifest(m:ArchiveManifest){
 return m?.schema===2&&m.scope==='paid'&&archiveDay(m.day)&&archiveRun(m.run)&&m.atomicSnapshot===false&&(m.epoch===undefined||(Number.isSafeInteger(m.epoch)&&m.epoch>=0))&&(m.approvedPayments===undefined||(Number.isSafeInteger(m.approvedPayments)&&m.approvedPayments>=0&&m.approvedPayments<=m.collections?.test_billing_entries))&&typeof m.pageHashChain==='string'&&/^[a-f0-9]{64}$/.test(m.pageHashChain)&&Object.keys(m.collections||{}).length===paidBackupCollections.length&&Object.keys(m.pages||{}).length===paidBackupCollections.length&&paidBackupCollections.every(n=>Number.isSafeInteger(m.collections[n])&&m.collections[n]>=0&&Number.isSafeInteger(m.pages[n])&&m.pages[n]>=1)&&Number.isSafeInteger(m.restored)&&m.restored>=0&&m.restored===Object.values(m.collections).reduce((a,b)=>a+b,0);
}
async function manifestFor(backupKey:CryptoKey,day:string,run:string,expected:string){
 if(!archiveDay(day)||!archiveRun(run)||!/^[a-f0-9]{64}$/.test(expected))throw Error('ARCHIVE_REFERENCE_INVALID');
 const prefix=privateRoot+day+'/'+run+'/',[raw,checksum]=await readEncryptedBackup(backupKey,[prefix+'manifest.json',prefix+'manifest.sha256']);
 if(!raw?.content||checksum?.content!==expected||await digest(raw.content)!==expected)throw Error('ARCHIVE_MANIFEST_HASH_FAILED');
 const m=JSON.parse(raw.content) as ArchiveManifest;
 if(!validManifest(m)||m.day!==day||m.run!==run)throw Error('ARCHIVE_MANIFEST_INVALID');
 return {m,prefix};
}
async function archiveState(){return (await db.get<ArchiveJob>(control,['archive-verify'],{consistent:true}))[0];}
async function beginArchiveVerification(){
 const [last]=await db.get<{phase:string;day:string;run:string;manifestHash:string}>(control,['last-success'],{consistent:true});
 if(last?.phase!=='complete')return null;
 const backupKey=await loadPaidBackupKey();
 await manifestFor(backupKey,last.day,last.run,last.manifestHash);
 const old=await archiveState();
 if(old?.phase==='checking')return old;
 const next:ArchiveJob={day:last.day,run:last.run,manifestHash:last.manifestHash,phase:'checking',index:0,page:0,count:0,collectionCount:0,chain:'',revision:(old?.revision??-1)+1};
 const ok=old?(await db.tx.update(control,[{id:'archive-verify',record:{...next,verifiedAt:undefined,failure:undefined},if:{revision:old.revision}}],{patch:true}))[0]:(await db.tx.add(control,[{id:'archive-verify',...next}]))[0];
 if(!ok)throw Error('ARCHIVE_START_CONFLICT');
 return next;
}
async function advanceArchiveVerification(backupKey:CryptoKey){
 let job=await archiveState();if(job?.phase!=='checking')return;
 const start=Date.now();
 for(let i=0;i<3&&Date.now()-start<9000&&job.phase==='checking';i++){
  const old=job;let next:ArchiveJob={...old,revision:old.revision+1};
  try{
   const {m,prefix}=await manifestFor(backupKey,old.day,old.run,old.manifestHash),name=paidBackupCollections[old.index];
   if(!name||old.page>=m.pages[name])throw Error('ARCHIVE_PAGE_INVALID');
   const path=prefix+name+'/'+old.page+'.json',[raw,checksum]=await readEncryptedBackup(backupKey,[path,path+'.sha256']);
   if(!raw?.content||!checksum?.content||await digest(raw.content)!==checksum.content)throw Error('ARCHIVE_PAGE_HASH_FAILED');
   const e=JSON.parse(raw.content) as Envelope;
   if(e.schema!==1||e.collection!==name||!Array.isArray(e.rows)||e.rows.length>2||e.rows.some(r=>typeof r.key!=='string'||!r.key||!r.record||typeof r.record!=='object'||Array.isArray(r.record)))throw Error('ARCHIVE_PAGE_INVALID');
   const n=await restoreSandbox(crypto.randomUUID(),[e]);
   if(n!==e.rows.length)throw Error('ARCHIVE_RESTORE_COUNT_FAILED');
   next.count+=n;next.collectionCount+=n;next.chain=await digest(old.chain+':'+name+':'+old.page+':'+checksum.content);
   next.page++;
   if(next.page===m.pages[name]){
    if(next.collectionCount!==m.collections[name])throw Error('ARCHIVE_COLLECTION_COUNT_FAILED');
    next.index++;next.page=0;next.collectionCount=0;
   }
   if(next.index===paidBackupCollections.length){
    if(next.count!==m.restored||next.chain!==m.pageHashChain)throw Error('ARCHIVE_MANIFEST_RECONCILIATION_FAILED');
    next.phase='passed';next.verifiedAt=new Date().toISOString();
   }
  }catch(e){next={...old,revision:old.revision+1,phase:'failed',failure:e instanceof Error&&/^ARCHIVE_[A-Z_]+$/.test(e.message)?e.message:'ARCHIVE_RESTORE_FAILED'};}
  if(!(await db.tx.update(control,[{id:'archive-verify',record:next,if:{revision:old.revision}}],{patch:true}))[0])return;
  job=next;
 }
}
export function recoveryManifestProof(){
 const collections=Object.fromEntries(paidBackupCollections.map(n=>[n,1])),pages={...collections};
 const m={schema:2,scope:'paid',day:'2027-01-01',run:'00000000-0000-4000-8000-000000009999',collections,pages,pageHashChain:'a'.repeat(64),restored:paidBackupCollections.length,atomicSnapshot:false};
 const c=[validManifest(m),!validManifest({...m,restored:0}),!validManifest({...m,atomicSnapshot:true}),!validManifest({...m,scope:'test'}),(!validManifest({...m,pageHashChain:'bad'})&&!validManifest({...m,pageHashChain:['a'.repeat(64)]} as unknown as ArchiveManifest)),!validManifest({...m,pages:{...pages,memberships:0}}),!validManifest({...m,collections:{...collections,memberships:-1}}),!validManifest({...m,collections:{...collections,extra:1}}),!validManifest({...m,day:'2027-02-30'}),!validManifest({...m,run:'-'.repeat(36)}),!validManifest({...m,restored:Number.MAX_SAFE_INTEGER+1,collections:{...collections,memberships:Number.MAX_SAFE_INTEGER}}),!validManifest({...m,restored:1.5})];
 return {passed:c.filter(Boolean).length,total:c.length,scope:'recovery-manifest-rules',productionChanged:false};
}

async function status(){
  const [[proof],lastSuccess,daily]=await Promise.all([db.get(control,[proofKey],{consistent:true}),lastBackup(),checkpoint()]);
  const encryptionKeyStatus=await paidBackupKeyStatus();
  const encryptionConfigured=encryptionKeyStatus==='ready';
  let verifiedEpoch:number|undefined;
  let realRestoreVerified=false;
  let verifiedPayments=0;
  if(encryptionConfigured&&lastSuccess?.encryption==='AES-256-GCM-v1'&&lastSuccess.phase==='complete'){
    try{
      const {m}=await manifestFor(await loadPaidBackupKey(),lastSuccess.day,lastSuccess.run,lastSuccess.manifestHash);
      realRestoreVerified=m.restored>0&&m.restored===lastSuccess.restored&&canonical(m.collections)===canonical(lastSuccess.counts);
      verifiedEpoch=m.epoch;
      verifiedPayments=m.approvedPayments||0;
    }catch{ /* An unavailable or incompatible key cannot substantiate backup evidence. */ }
  }
  const currentDataVerified=paidReleaseApproved()&&realRestoreVerified&&verifiedEpoch!==undefined&&fenceMatches(verifiedEpoch,await paidWriteState());
  const firstPaymentCovered=currentDataVerified&&verifiedPayments>0&&!!lastSuccess?.counts.memberships&&!!lastSuccess.counts.test_billing_receipts;
  return json({mode:'recovery',released:paidReleaseApproved(),collections:paidBackupCollections.length,collectionNames:paidBackupCollections,syntheticProof:proof||null,daily,lastSuccess:lastSuccess||null,archive:await archiveState(),manifestRules:recoveryManifestProof(),atomicSnapshot:false,writeGenerationFence:true,realRestoreVerified,currentDataVerified,firstPaymentCovered,privateStorage:true,encryptionRequired:true,encryptionConfigured,encryptionKeyStatus,encryptionAlgorithm:'AES-256-GCM',encryptionFixture:await encryptedBackupFixtureProof()});
}

/** Owner-only, read-only evidence. Never writes a receipt or starts a backup. */
async function firstPaymentAcceptance(){
 const ruleProof=firstPaymentRulesProof();if(ruleProof.passed!==ruleProof.total)throw Error('FIRST_PAYMENT_RULES_FAILED');
 const released=paidReleaseApproved(),encryptionConfigured=(await paidBackupKeyStatus())==='ready';
 const [[synthetic],fixture,daily]=await Promise.all([db.get<any>(control,[proofKey],{consistent:true}),encryptedBackupFixtureProof(),checkpoint()]);
 const preflight=documentsApproved&&accountingApproved&&firstPaidPilotStage&&paidPilotCapacity===1&&encryptionConfigured&&synthetic?.status==='passed'&&synthetic.scope==='synthetic'&&synthetic.collections===29&&synthetic.restored===29&&synthetic.productionChanged===false&&!!fixture&&recoveryManifestProof().passed===recoveryManifestProof().total;
 const base={mode:'first-payment-acceptance',ruleProof,released,preflight,firstPaidPilotStage,capacity:paidPilotCapacity,encryptionConfigured,collections:paidBackupCollections.length,actualExternalFundsVerified:false,customerScreenVerified:false,readOnly:true};
 const progress={phase:daily?.phase||'pending',index:daily?.index??0,collections:paidBackupCollections.length,reason:daily?.failure||null};
 const out=(state:string,reason:string,recorded=false,extra:Record<string,unknown>={})=>json({...base,state,reason,recorded,exactBackupCovered:false,realRestoreVerified:false,currentDataVerified:false,firstPaymentCovered:false,backupProgress:progress,...extra});
 // Never access the paid namespace or paid archive until the explicit release gate opens.
 if(!released)return out('locked',preflight?'awaiting-explicit-owner-release':'preflight-incomplete');
 if(!firstPaidPilotStage||paidPilotCapacity!==1)return out('review','outside-single-basic-stage');
 const guard=await paidWriteState();if(guard.active!==0)return out('pending','write-in-progress');
 const [seats]=await db.get<{ends:Record<string,string>}>(paidTable('test_pilot_seats'),['active'],{consistent:true});
 const ids=Object.keys(seats?.ends||{});
 if(!ids.length)return out('pending','awaiting-participant');
 if(ids.length!==1||!archiveRun(ids[0]))return out('review','participant-roster-mismatch');
 const id=ids[0],read=async(name:string,key:string)=>(await db.get<any>(paidTable(name),[key],{consistent:true}))[0];
 const [participant,member,profile,testSeat,testProfile,ledgerPage]=await Promise.all([
  read('test_pilot_participants',id),read('memberships',id),read('test_customer_profiles',id),
  db.get('test_pilot_participants',[id],{consistent:true}),db.get('test_customer_profiles',[id],{consistent:true}),
  db.list<any>(paidTable('test_billing_entries'),{limit:2})
 ]);
 if(!participant||participant.age!=='adult'||!approvedPaidParticipant(participant,paidTermsVersion,Date.now())||seats!.ends[id]!==participant.endAt||testSeat[0]||testProfile[0])return out('review','participant-not-verified');
 if(!onboardingComplete(profile,'paid')||!await hasCurrentPaidConsent(id))return out('pending','awaiting-profile-and-consent');
 if(!member&&!ledgerPage.items.length)return out('pending','awaiting-first-external-payment');
 if(!member||!archiveRun(member.cycleId))return out('review','membership-or-receipt-unresolved');
 const entryKey=id+':1',receiptKey=id+':'+member.cycleId;
 const [entry,receipt]=await Promise.all([read('test_billing_entries',entryKey),read('test_billing_receipts',receiptKey)]);
 if(!entry||!actualReference(entry.manualPayment?.reference))return out('review','ledger-reference-unresolved');
 const referenceKey='manual-test:'+entry.manualPayment.reference.toUpperCase();
 const referenceReceipt=await read('test_billing_receipts',referenceKey);
 const listed=ledgerPage.items[0];
 const checked=firstPaymentRecordChecks({id,member,entry,receipt,referenceReceipt,referenceValid:true,ledger:{complete:!ledgerPage.nextToken,count:ledgerPage.items.length,memberId:listed?.memberId,seq:listed?.seq,reference:listed?.manualPayment?.reference}});
 if(!fenceMatches(guard.epoch,await paidWriteState()))return out('pending','write-generation-changed');
 if(!checked.passed)return out('review','payment-records-not-reconciled',false,{recordChecks:checked.checks});
 const info={amountAgorot:18500,remainingEntitlement:checked.remaining,recordChecks:checked.checks};
 const last=await lastBackup();
 if(!encryptionConfigured||last?.phase!=='complete'||last.encryption!=='AES-256-GCM-v1')return out('recorded','awaiting-encrypted-backup',true,info);
 try{
  const key=await loadPaidBackupKey(),{m,prefix}=await manifestFor(key,last.day,last.run,last.manifestHash);
  const verified=m.restored>0&&m.restored===last.restored&&canonical(m.collections)===canonical(last.counts);
  const current=verified&&m.epoch===guard.epoch&&fenceMatches(guard.epoch,await paidWriteState());
  const aggregate=current&&(m.approvedPayments||0)>0&&!!m.collections.memberships&&!!m.collections.test_billing_receipts;
  const state={...info,realRestoreVerified:verified,currentDataVerified:current,firstPaymentCovered:aggregate,backupDay:m.day,backupRun:m.run,backupRestored:m.restored};
  if(!aggregate)return out('recorded','awaiting-current-generation-backup',true,state);
  const expected=[{collection:'memberships',key:id,record:member},{collection:'test_billing_entries',key:entryKey,record:entry},{collection:'test_billing_receipts',key:receiptKey,record:receipt},{collection:'test_billing_receipts',key:referenceKey,record:referenceReceipt}];
  const names=[...new Set(expected.map(x=>x.collection))];
  // Single BASIC pilot should be tiny. Never run unbounded archive reads in an HTTP handler.
  const total=names.reduce((n,name)=>n+m.pages[name],0);
  if(total>12)return out('recorded','targeted-archive-review-required',true,state);
  const pages:Envelope[]=[];
  for(const name of names){
   for(let page=0;page<m.pages[name];page++){
    const path=prefix+name+'/'+page+'.json',[raw,checksum]=await readEncryptedBackup(key,[path,path+'.sha256']);
    if(!raw?.content||!checksum?.content||await digest(raw.content)!==checksum.content)throw Error('FIRST_PAYMENT_BACKUP_PAGE_HASH');
    const env=JSON.parse(raw.content) as Envelope;
    if(env.schema!==1||env.collection!==name||!Array.isArray(env.rows)||env.rows.length>2)throw Error('FIRST_PAYMENT_BACKUP_PAGE_INVALID');
    pages.push(env);
   }
  }
  const exact=exactArchiveRows(expected,pages,canonical)&&fenceMatches(guard.epoch,await paidWriteState());
  if(!exact)return out('recorded','specific-payment-backup-not-verified',true,state);
  return out('backup-covered','specific-payment-and-membership-covered',true,{...state,exactBackupCovered:true});
 }catch{return out('recorded','backup-evidence-unavailable',true,info);}
}

export const recoveryRoutes:RouterRoutes={
  'GET /api/admin/recovery/first-payment-acceptance':[requireAuth(),requireCurrentOwner,firstPaymentAcceptance],
  'GET /api/admin/recovery/status':[requireAuth(),requireCurrentOwner,status],
  'POST /api/admin/recovery/verify':[requireAuth(),requireCurrentOwner,async()=>{await verifyAllRecoveryCollections();return status();}],
  'POST /api/admin/recovery/archive-verify':[requireAuth(),requireCurrentOwner,async()=>{if(paidReleaseApproved())await beginArchiveVerification();return status();}]
};
