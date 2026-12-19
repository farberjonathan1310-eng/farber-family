import {db,secrets,storage} from '@appdeploy/sdk';
import {importBackupKey,sealBackup,openBackup} from './backup-crypto.js';

export async function loadPaidBackupKey(){
  try{return await importBackupKey(await secrets.readSecret('FARBER_PAID_BACKUP_KEY_V1'));}
  catch{throw Error('BACKUP_KEY_NOT_CONFIGURED');}
}
export async function paidBackupKeyStatus(){
  let raw: string;
  try {
    raw=await secrets.readSecret('FARBER_PAID_BACKUP_KEY_V1');
  } catch {
    return 'unavailable' as const;
  }
  if(typeof raw!=='string'||!/^[a-f0-9]{64}$/i.test(raw))return 'invalid-format' as const;
  try {
    await importBackupKey(raw);
    return 'ready' as const;
  } catch {
    return 'crypto-error' as const;
  }
}
export async function paidBackupKeyReady(){
  return (await paidBackupKeyStatus())==='ready';
}
export async function writeEncryptedBackup(key:CryptoKey,path:string,plain:string){
  const content=await sealBackup(key,path,plain);
  if(!(await storage.write([{path,content,contentType:'application/json'}]))[0])throw Error('BACKUP_WRITE_FAILED');
  const [saved]=await storage.read([path]);
  if(saved?.content!==content||await openBackup(key,path,saved.content)!==plain)throw Error('BACKUP_READBACK_FAILED');
}
export async function readEncryptedBackup(key:CryptoKey,paths:string[]){
  const items=await storage.read(paths);
  if(items.length!==paths.length)throw Error('BACKUP_READBACK_FAILED');
  return Promise.all(paths.map(async(path,i)=>{
    const item=items[i];
    if(!item||item.path!==path)throw Error('BACKUP_READBACK_FAILED');
    return {path,content:item.content==null?null:await openBackup(key,path,item.content)};
  }));
}

type EncryptedFixtureProof={schema:number;scope:string;status:string;checks:number;algorithm:string;verifiedAt:string;productionChanged:boolean};
export async function encryptedBackupFixtureProof(){
  const [p]=await db.get<EncryptedFixtureProof>('qa_ff_encrypted_backup_proof_v1',['v1'],{consistent:true});
  return p?.schema===1&&p.scope==='synthetic-encrypted-backup'&&p.status==='passed'&&p.checks===7&&p.algorithm==='AES-256-GCM'&&p.productionChanged===false&&Number.isFinite(Date.parse(p.verifiedAt))?p:null;
}

export async function verifyEncryptedBackupFixture(){
  if(await encryptedBackupFixtureProof())return;
  const keyHex=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  const key=await importBackupKey(keyHex()),wrong=await importBackupKey(keyHex());
  const path='private-qa-paid-backups/encrypted-'+crypto.randomUUID()+'.json';
  const plain=JSON.stringify({scope:'synthetic-only',marker:'FF-QA-ENCRYPTION-FIXTURE',amountAgorot:18500});
  const reject=async(work:()=>Promise<unknown>)=>{try{await work();return false;}catch{return true;}};
  try{
    await writeEncryptedBackup(key,path,plain);
    const [stored]=await storage.read([path]);
    const raw=stored?.content;
    if(typeof raw!=='string'||raw.includes('FF-QA-ENCRYPTION-FIXTURE')||JSON.parse(raw).algorithm!=='AES-256-GCM')throw Error('BACKUP_CRYPTO_FIXTURE_PLAINTEXT');
    if((await readEncryptedBackup(key,[path]))[0]?.content!==plain)throw Error('BACKUP_CRYPTO_FIXTURE_ROUNDTRIP');
    if(!await reject(()=>openBackup(wrong,path,raw)))throw Error('BACKUP_CRYPTO_FIXTURE_WRONG_KEY');
    if(!await reject(()=>openBackup(key,path+'-other',raw)))throw Error('BACKUP_CRYPTO_FIXTURE_WRONG_PATH');
    const modified=JSON.parse(raw);
    modified.ciphertext=(modified.ciphertext[0]==='A'?'B':'A')+modified.ciphertext.slice(1);
    if(!await reject(()=>openBackup(key,path,JSON.stringify(modified))))throw Error('BACKUP_CRYPTO_FIXTURE_TAMPER');
    if(JSON.parse(await sealBackup(key,path,plain)).iv===JSON.parse(raw).iv)throw Error('BACKUP_CRYPTO_FIXTURE_NONCE');
  }finally{
    if(!(await storage.delete([path]))[0]||(await storage.read([path]))[0]?.content!=null)throw Error('BACKUP_CRYPTO_FIXTURE_CLEANUP');
  }
  // Replace a rejected proof only after the complete fixture and cleanup passed.
  await db.tx.update('qa_ff_encrypted_backup_proof_v1',[{id:'v1',record:{schema:1,scope:'synthetic-encrypted-backup',status:'passed',checks:7,algorithm:'AES-256-GCM',verifiedAt:new Date().toISOString(),productionChanged:false}}]);
  if(!await encryptedBackupFixtureProof())throw Error('BACKUP_CRYPTO_FIXTURE_PROOF');
}

