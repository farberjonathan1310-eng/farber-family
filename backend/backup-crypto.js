// Authenticated encryption for commercial backup objects only.
const label='FARBER-FAMILY:BACKUP:V1:';
const encoder=new TextEncoder();
const decoder=new TextDecoder('utf-8',{fatal:true});
function base64(bytes){
  let out='';
  for(let i=0;i<bytes.length;i+=8192)out+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(out);
}
function bytes64(text){
  if(typeof text!=='string'||text.length>1200000||!/^[A-Za-z0-9+/]+={0,2}$/.test(text)||text.length%4!==0)throw Error('BACKUP_ENVELOPE_INVALID');
  const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  if(base64(bytes)!==text)throw Error('BACKUP_ENVELOPE_INVALID');
  return bytes;
}
export async function importBackupKey(raw){
  if(typeof raw!=='string'||!/^[a-f0-9]{64}$/i.test(raw))throw Error('BACKUP_KEY_INVALID');
  const bytes=Uint8Array.from(raw.match(/../g),x=>parseInt(x,16));
  try{return await crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt']);}
  finally{bytes.fill(0);}
}
function aad(path){
  if(typeof path!=='string'||!path||path.length>2048)throw Error('BACKUP_PATH_INVALID');
  return encoder.encode(label+path);
}
export async function sealBackup(key,path,plain){
  if(typeof plain!=='string')throw Error('BACKUP_CONTENT_INVALID');
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(path),tagLength:128},key,encoder.encode(plain));
  const sealed=JSON.stringify({schema:1,algorithm:'AES-256-GCM',iv:base64(iv),ciphertext:base64(new Uint8Array(encrypted))});
  if(encoder.encode(sealed).length>900000)throw Error('BACKUP_ENCRYPTED_PAGE_TOO_LARGE');
  return sealed;
}
export async function openBackup(key,path,sealed){
  if(typeof sealed!=='string'||encoder.encode(sealed).length>900000)throw Error('BACKUP_ENVELOPE_INVALID');
  const value=JSON.parse(sealed);
  if(value?.schema!==1||value.algorithm!=='AES-256-GCM')throw Error('BACKUP_ENVELOPE_INVALID');
  const iv=bytes64(value.iv),ciphertext=bytes64(value.ciphertext);
  if(iv.length!==12||ciphertext.length<16)throw Error('BACKUP_ENVELOPE_INVALID');
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(path),tagLength:128},key,ciphertext);
  return decoder.decode(plain);
}
