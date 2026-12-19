import {db,error,json,isAppDatabaseError} from '@appdeploy/sdk';
import type {RouterContext} from '@appdeploy/sdk';

const table='calmark_encrypted_vault_v1';
const max=960000,chunkSize=96000,slots=10;
const hex=(v:ArrayBuffer)=>Array.from(new Uint8Array(v),x=>x.toString(16).padStart(2,'0')).join('');
const hash=async(s:string)=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
type Manifest={revision:number;digest:string;length:number;updatedAt:string;ownerId:string};
type Chunk={revision:number;data:string;ownerId:string};
const prefix=(ctx:RouterContext)=>ctx.user!.userId;
const manifestKey=(id:string)=>id+'-manifest';
const keys=(id:string)=>Array.from({length:slots},(_,i)=>id+'-chunk-'+i);
async function meta(id:string,target=table){
  const [m]=await db.get<Manifest>(target,[manifestKey(id)],{consistent:true});
  if(m&&(m.ownerId!==id||!Number.isSafeInteger(m.revision)||m.revision<1||!Number.isSafeInteger(m.length)||m.length<0||m.length>max||typeof m.digest!=='string'))throw Error('Vault manifest invalid');
  return m;
}
const view=(m:Manifest|null)=>({exists:!!m?.length,revision:m?.revision??0,digest:m?.digest??'',length:m?.length??0,updatedAt:m?.updatedAt??null,encryptedOnly:true});
function validCipher(s:unknown):s is string{
  if(typeof s!=='string'||s.length<64||s.length>max||s.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))return false;
  const h=atob(s.slice(0,8));
  return h.charCodeAt(0)===70&&h.charCodeAt(1)===70&&h.charCodeAt(2)===67&&h.charCodeAt(3)===1;
}
async function readCipher(id:string,m:Manifest,target=table){
  const chunks=await db.get<Chunk>(target,keys(id),{consistent:true});
  if(chunks.some(c=>!c||c.ownerId!==id||c.revision!==m.revision||typeof c.data!=='string'||c.data.length>chunkSize))throw Error('Vault chunks changed');
  const data=chunks.map(c=>c!.data).join('');
  if(data.length!==m.length||await hash(data)!==m.digest||!validCipher(data))throw Error('Vault integrity check failed');
  return data;
}
export async function vaultMeta(ctx:RouterContext){return json(view(await meta(prefix(ctx))));}
export async function vaultRead(ctx:RouterContext){
  const id=prefix(ctx),m=await meta(id);
  if(!m?.length)return error('אין גיבוי שמור',404);
  const ciphertext=await readCipher(id,m);
  return json({...view(m),ciphertext});
}
async function commit(id:string,previous:Manifest|null,data:string,digest:string,target=table){
  const revision=(previous?.revision??0)+1;
  const m={ownerId:id,revision,length:data.length,digest,updatedAt:new Date().toISOString()};
  const pieces=keys(id).map((key,i)=>({id:key,record:{ownerId:id,revision,data:data.slice(i*chunkSize,(i+1)*chunkSize)}}));
  const manifest=previous?db.tx.update(target,[{id:manifestKey(id),record:m,if:{revision:previous.revision,ownerId:id}}],{patch:true}):db.tx.add(target,[{id:manifestKey(id),...m}]);
  try{await db.transact([manifest,...pieces.map(p=>db.tx.update(target,[p]))]);}
  catch(e){
    if(!isAppDatabaseError(e))throw e;
    if(['AppDatabaseConflict','AppDatabaseConditionFailed','AppDatabaseDuplicateId','AppDatabaseUnknownOutcome'].includes(e.code)){
      const saved=await meta(id,target);
      if(saved?.revision===revision&&saved.digest===digest&&saved.length===data.length)return saved;
      return null;
    }
    throw e;
  }
  return m;
}
export async function vaultSave(ctx:RouterContext){
  const b=ctx.body as {ciphertext?:unknown;expectedRevision?:unknown;confirmed?:unknown}|null;
  if(!b||Object.keys(b).length!==3||b.confirmed!==true||!Number.isSafeInteger(b.expectedRevision)||!validCipher(b.ciphertext))return error('גיבוי מוצפן או אישור לא תקינים',400);
  const id=prefix(ctx),digest=await hash(b.ciphertext),previous=await meta(id);
  if(previous?.digest===digest&&previous.length===b.ciphertext.length){await readCipher(id,previous);return json(view(previous));}
  if((previous?.revision??0)!==b.expectedRevision)return error('גרסת המאגר השתנתה. רענן מצב לפני שמירה.',409);
  const saved=await commit(id,previous,b.ciphertext,digest);
  if(!saved)return json({error:'השמירה לא אומתה. בדוק את מצב המאגר לפני ניסיון נוסף.',code:'FF_OUTCOME_UNKNOWN'},409);
  await readCipher(id,saved);
  return json(view(saved));
}
export async function vaultClear(ctx:RouterContext){
  const b=ctx.body as {expectedRevision?:unknown;confirmed?:unknown}|null;
  if(!b||Object.keys(b).length!==2||b.confirmed!==true||!Number.isSafeInteger(b.expectedRevision))return error('נדרש אישור מחיקה',400);
  const id=prefix(ctx),previous=await meta(id);
  if((previous?.revision??0)!==b.expectedRevision)return error('גרסת המאגר השתנתה',409);
  if(!previous?.length)return json(view(previous));
  const saved=await commit(id,previous,'','');
  if(!saved)return json({error:'המחיקה לא אומתה. רענן מצב.',code:'FF_OUTCOME_UNKNOWN'},409);
  return json(view(saved));
}

// Isolated synthetic near-capacity fixture. Does not read or modify any owner's vault.
const fixtureTable='qa_ff_calmark_vault_sandbox_v1',proofTable='qa_ff_calmark_vault_proof';
type Proof={scope:string;passed:boolean;checks:number;encodedLength:number;verifiedAt:string;productionChanged:boolean};
export async function vaultFixtureProof(){
  const [p]=await db.get<Proof>(proofTable,['v1'],{consistent:true});
  return p?.scope==='isolated-calmark-vault'&&p.passed===true&&p.checks===5&&p.encodedLength===932000&&p.productionChanged===false&&Number.isFinite(Date.parse(p.verifiedAt))?p:null;
}
export async function verifyVaultFixture(){
  if(await vaultFixtureProof())return;
  // Fixed synthetic ID ensures interrupted runs can be cleaned on the next scheduled run.
  const id='fixture-v1',allKeys=[manifestKey(id),...keys(id)];
  let checks=0;
  try{
    // Valid envelope format with synthetic bytes; tests persistence, not password cryptography.
    const data='RkZDAQAA'+'A'.repeat(932000-8);
    if(!validCipher(data)||validCipher('not-a-vault'))throw Error('Fixture envelope invalid');
    checks++;
    const digest=await hash(data);
    const previous=await meta(id,fixtureTable);
    const saved=await commit(id,previous,data,digest,fixtureTable);
    if(!saved||await readCipher(id,saved,fixtureTable)!==data)throw Error('Fixture large readback failed');
    checks++;
    const stale=await commit(id,saved,'','',fixtureTable);
    if(!stale||stale.length!==0||stale.revision!==saved.revision+1)throw Error('Fixture clear failed');
    const denied=await commit(id,saved,data,digest,fixtureTable);
    if(denied!==null)throw Error('Stale revision accepted');
    checks++;
    const cleared=await meta(id,fixtureTable);
    const chunks=await db.get<Chunk>(fixtureTable,keys(id),{consistent:true});
    if(!cleared||cleared.length!==0||cleared.digest!==''||chunks.some(c=>!c||c.data!==''||c.revision!==cleared.revision))throw Error('Fixture clear not verified');
    checks++;
  }finally{
    const deleted=await db.delete(fixtureTable,allKeys);
    if(deleted.some(x=>!x)||(await db.get(fixtureTable,allKeys,{consistent:true})).some(Boolean))throw Error('Fixture cleanup not verified');
  }
  checks++;
  const [created]=await db.tx.add(proofTable,[{id:'v1',scope:'isolated-calmark-vault',passed:true,checks,encodedLength:932000,verifiedAt:new Date().toISOString(),productionChanged:false}]);
  if(!created&&!await vaultFixtureProof())throw Error('Fixture proof not saved');
}
