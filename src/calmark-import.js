import {unzipSync, zipSync, strFromU8, strToU8} from 'fflate';
import {calmarkAnalytics,mountCalmarkAnalytics} from './calmark-analytics.js';
import {mountCalmarkVault} from './calmark-vault.js';

const headers=['שם העסק','פרטים','סטטוס','איש צוות','תאריך','שעה','תאריך קביעה','תאריך ביטול','לקוח/ה','מספר','מחיר','הערות'];
const maxRows=10000, maxFile=2*1024*1024;
const sheet='xl/worksheets/sheet1.xml', strings='xl/sharedStrings.xml';
const xml=(bytes)=>{
  if(!bytes)throw Error('מבנה קובץ חסר');
  const text=strFromU8(bytes);
  if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('XML לא מורשה');
  const doc=new DOMParser().parseFromString(text,'application/xml');
  if(doc.getElementsByTagName('parsererror').length)throw Error('XML לא תקין');
  return doc;
};
const nodes=(doc,tag)=>Array.from(doc.getElementsByTagNameNS('*',tag));
const txt=(doc,tag)=>nodes(doc,tag).map(n=>n.textContent||'').join('');
function parse(bytes){
  if(bytes.length>maxFile||bytes[0]!==80||bytes[1]!==75)throw Error('קובץ XLSX לא תקין או גדול מדי');
  let total=0,count=0;const seen=new Set();
  const entries=unzipSync(bytes,{filter:f=>{
    if(++count>80||seen.has(f.name)||f.name.includes('..')||f.name.startsWith('/')||/externalLinks|vbaProject|embeddings|activeX/i.test(f.name))throw Error('רכיב XLSX אסור');
    seen.add(f.name);total+=f.originalSize;
    if(f.originalSize>5*1024*1024||total>10*1024*1024)throw Error('קובץ דחוס גדול מדי');
    if(/^xl\/worksheets\/sheet\d+\.xml$/.test(f.name)&&f.name!==sheet)throw Error('נדרש גיליון יחיד');
    return f.name===sheet||f.name===strings||f.name.endsWith('.rels');
  }});
  for(const [name,data] of Object.entries(entries)){
    if(name.endsWith('.rels')&&nodes(xml(data),'Relationship').some(n=>n.getAttribute('TargetMode')==='External'))throw Error('קישור חיצוני אסור');
  }
  const doc=xml(entries[sheet]);
  if(nodes(doc,'f').length)throw Error('נוסחאות אינן מורשות');
  const ss=entries[strings]?nodes(xml(entries[strings]),'si').map(n=>txt(n,'t')):[];
  const rows=nodes(doc,'row');
  if(!rows.length||rows.length>maxRows+1)throw Error('כמות רשומות לא תקינה');
  const data=rows.map(row=>{
    const vals=Array(12).fill('');
    for(const c of nodes(row,'c')){
      const m=/^([A-L])\d+$/.exec(c.getAttribute('r')||'');
      if(!m)throw Error('עמודה לא צפויה');
      const type=c.getAttribute('t'),v=txt(c,'v');
      let value=type==='s'?ss[Number(v)]:type==='inlineStr'?txt(c,'t'):v;
      if(typeof value!=='string'||value.length>2000)throw Error('ערך לא תקין');
      vals[m[1].charCodeAt(0)-65]=value.trim();
    }
    return vals;
  });
  if(!headers.every((h,i)=>data[0][i]===h))throw Error('כותרות אינן תואמות לייצוא Calmark');
  return data.slice(1).map(r=>({business:r[0],service:r[1],status:r[2],staff:r[3],date:r[4],time:r[5],cancelled:r[7],name:r[8],phone:r[9],price:r[10]}));
}
function dateKey(v){
  const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  if(!m)return '';
  const d=new Date(Date.UTC(+m[3],+m[2]-1,+m[1]));
  return d.getUTCFullYear()===+m[3]&&d.getUTCMonth()===+m[2]-1&&d.getUTCDate()===+m[1]?m[3]+'-'+m[2]+'-'+m[1]:'';
}
function normalizePhone(v){
  let p=v.replace(/[\s()-]/g,'');
  if(p.startsWith('+972'))p='0'+p.slice(4);
  else if(p.startsWith('972'))p='0'+p.slice(3);
  else if(/^5\d{8}$/.test(p))p='0'+p;
  return /^05\d{8}$/.test(p)?p:'';
}
function analyze(rows,staff,business,cutoff){
  const seen=new Set(),accepted=[],counts={other:0,invalid:0,unapproved:0,future:0,duplicate:0};
  for(const r of rows){
    if(r.staff!==staff||r.business!==business){counts.other++;continue;}
    if(r.status!=='אושר'||r.cancelled){counts.unapproved++;continue;}
    const date=dateKey(r.date),phone=normalizePhone(r.phone),name=r.name.trim(),price=Number(r.price);
    if(!date||!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)||!phone||!name||name==='ללא לקוח/ה'||!r.price||!Number.isFinite(price)||price<0||price>10000||!r.service||/אירוע פרטי|חסימה/.test(r.service)){counts.invalid++;continue;}
    if(date>=cutoff){counts.future++;continue;}
    const key=JSON.stringify([staff,business,date,r.time,phone,r.service]);
    if(seen.has(key)){counts.duplicate++;continue;}
    seen.add(key);accepted.push({date,time:r.time,phone,name,price,service:r.service});
  }
  return {accepted,counts,clients:new Set(accepted.map(r=>r.phone)).size};
}
const encoder=new TextEncoder(),decoder=new TextDecoder();
async function keyFor(password,salt){
  if(password.length<14||password.length>200)throw Error('נדרשת סיסמה בת 14 תווים לפחות');
  const base=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function seal(rows,password){
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('FF-CALMARK-1')},await keyFor(password,salt),encoder.encode(JSON.stringify(rows)));
  const out=new Uint8Array(4+16+12+cipher.byteLength);out.set([70,70,67,1]);out.set(salt,4);out.set(iv,20);out.set(new Uint8Array(cipher),32);return out;
}
async function unseal(bytes,password){
  if(bytes.length<48||bytes.length>10*1024*1024||bytes[0]!==70||bytes[1]!==70||bytes[2]!==67||bytes[3]!==1)throw Error('גיבוי לא תקין');
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(20,32),additionalData:encoder.encode('FF-CALMARK-1')},await keyFor(password,bytes.slice(4,20)),bytes.slice(32));
  const rows=JSON.parse(decoder.decode(data));
  const fields=['business','service','status','staff','date','time','cancelled','name','phone','price'];
  if(!Array.isArray(rows)||rows.length>maxRows||rows.some(r=>!r||typeof r!=='object'||Object.keys(r).length!==fields.length||fields.some(k=>typeof r[k]!=='string'||r[k].length>2000)))throw Error('מבנה גיבוי לא תקין');
  return rows;
}
async function selfTest(){
  const row={business:'DEMO',service:'תספורת',status:'אושר',staff:'DEMO',date:'01/11/2026',time:'10:00',cancelled:'',name:'DEMO',phone:'0500000000',price:'100'};
  const raw=[row,{...row},{...row,date:'01/01/2027'},{...row,status:'ממתין'}];
  const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const cells=[headers,...raw.map(r=>[r.business,r.service,r.status,r.staff,r.date,r.time,'',r.cancelled,r.name,r.phone,r.price,''])];
  const fixture='<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+cells.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t>'+esc(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>';
  const parsed=parse(zipSync({[sheet]:strToU8(fixture)}));
  const result=analyze(parsed,'DEMO','DEMO','2026-12-02');
  if(result.accepted.length!==1||result.counts.duplicate!==1||result.counts.future!==1||result.counts.unapproved!==1)throw Error('סינון נכשל');
  const demo=calmarkAnalytics(result.accepted,'2026-12-02');
  if(demo.length!==1||demo[0].visits!==1||demo[0].plan!=='בדיקה ידנית')throw Error('Analytics fixture mismatch');
  const password='DEMO fixture only 123';
  const encrypted=await seal(parsed,password),restored=await unseal(encrypted,password);
  if(JSON.stringify(parsed)!==JSON.stringify(restored))throw Error('שחזור נכשל');
  let rejected=false;try{await unseal(encrypted,'WRONG fixture password');}catch{rejected=true;}
  if(!rejected)throw Error('סיסמה שגויה התקבלה');
  return true;
}
export function mountCalmarkImport(parent,api){
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const panel=el('section');panel.className='panel';panel.dir='rtl';
  const heading=el('h3','ייבוא Calmark · סביבת הכנה פרטית');
  const note=el('p','הקבצים נקראים במכשיר בלבד. אין העלאה לשרת, יצירת לקוחות, מנויים או שינוי רשימות פיילוט. תור מאושר אינו הוכחת הגעה או תשלום.');
  const file=el('input');file.type='file';file.accept='.xlsx';file.multiple=true;
  const restore=el('input');restore.type='file';restore.accept='.ffcalmark';
  const staff=el('select'),business=el('select'),cutoff=el('input');cutoff.type='date';
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  cutoff.value=['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value).join('-');
  const password=el('input');password.type='password';password.autocomplete='new-password';password.placeholder='סיסמת גיבוי חדשה, לפחות 14 תווים';
  const status=el('p','טרם נטענו קבצים');status.setAttribute('role','status');
  const summary=el('p');let rows=[],generation=0,busy=false,downloadUrl=null;
  const passwordHint=el('p','0 / 14 תווים לפחות');
  passwordHint.setAttribute('aria-live','polite');
  password.addEventListener('input',()=>{passwordHint.textContent=Array.from(password.value).length+' / 14 תווים לפחות';});
  const download=el('a','הורדת קובץ הגיבוי המוצפן');
  download.hidden=true;download.style.display='none';download.download='farber-calmark.ffcalmark';
  const discardDownload=()=>{
    if(downloadUrl)URL.revokeObjectURL(downloadUrl);
    downloadUrl=null;download.removeAttribute('href');download.hidden=true;download.style.display='none';
  };
  const buttons=[];
  const analyticsPanel=el('section');analyticsPanel.className='panel';
  const analytics=mountCalmarkAnalytics(analyticsPanel,el);
  const owner=async()=>{const {data}=await api.get('/api/admin/pilot/roster');if(data?.mode!=='test'||data.grantsAccess!==false)throw Error('הרשאת מנהל לא אומתה');};
  const clear=()=>{generation++;discardDownload();analytics.clear();rows=[];file.value='';restore.value='';password.value='';passwordHint.textContent='0 / 14 תווים לפחות';staff.replaceChildren();business.replaceChildren();summary.textContent='';status.textContent='הנתונים המקומיים נוקו';};
  const update=()=>{
    if(!rows.length||!staff.value||!business.value||!cutoff.value){summary.textContent='';analytics.clear();return;}
    const r=analyze(rows,staff.value,business.value,cutoff.value);
    analytics.set(calmarkAnalytics(r.accepted,cutoff.value));
    summary.textContent='סה״כ '+rows.length+' · תורי עבר מאושרים '+r.accepted.length+' · לקוחות '+r.clients+' · כפולים '+r.counts.duplicate+' · ללא אישור/ביטול '+r.counts.unapproved+' · עתידיים '+r.counts.future+' · לא תקינים '+r.counts.invalid+' · צוות/עסק אחר '+r.counts.other+' · שווי משוער '+r.accepted.reduce((s,x)=>s+x.price,0).toLocaleString('he-IL')+' ₪';
  };
  const loadRows=(next)=>{
    discardDownload();analytics.clear();rows=next;
    for(const [select,key] of [[staff,'staff'],[business,'business']]){
      select.replaceChildren();select.append(new Option('בחר במפורש',''));
      for(const v of [...new Set(rows.map(r=>r[key]).filter(Boolean))].sort())select.append(new Option(v,v));
    }
    summary.textContent='יש לבחור עסק ואיש צוות';status.textContent='נטענו '+rows.length+' רשומות במכשיר בלבד';
  };
  const action=(label,fn)=>{
    const b=el('button',label);b.type='button';buttons.push(b);
    b.onclick=async()=>{
      if(busy)return;
      const captured=password.value;
      let stage='אימות הרשאת מנהל';
      busy=true;const token=++generation;buttons.forEach(x=>x.disabled=true);status.textContent='בודק…';
      try{
        await owner();
        if(token!==generation||!panel.isConnected)return;
        stage='עיבוד מקומי';
        await fn(()=>token===generation&&panel.isConnected,captured,value=>{stage=value;if(token===generation)status.textContent=value+'…';});
      }catch{
        if(token===generation)status.textContent='לא הושלם: '+stage+'. הנתונים לא הועלו לשרת.';
      }finally{
        password.value='';passwordHint.textContent='0 / 14 תווים לפחות';file.value='';restore.value='';busy=false;buttons.forEach(x=>x.disabled=false);
      }
    };return b;
  };
  const read=action('טעינת קובצי Excel',async valid=>{
    const files=Array.from(file.files||[]);
    if(!files.length||files.length>10||files.some(f=>!f.name.toLowerCase().endsWith('.xlsx')||f.size>maxFile))throw Error('invalid files');
    const next=[];for(const f of files){next.push(...parse(new Uint8Array(await f.arrayBuffer())));if(next.length>maxRows)throw Error('too many rows');}
    if(valid())loadRows(next);
  });
  const preview=action('בדיקת נתונים',async valid=>{if(valid()){update();status.textContent='תצוגה מקדימה מקומית בלבד';}});
  const backup=action('יצירת גיבוי מוצפן',async(valid,secret,stage)=>{
    if(!rows.length){status.textContent='אין רשומות טעונות. יש לטעון את קובצי Excel מחדש.';return;}
    if(Array.from(secret).length<14||secret.length>200){status.textContent='הסיסמה חייבת להכיל לפחות 14 תווים ועד 200 יחידות תו. לא נוצר גיבוי.';return;}
    discardDownload();
    const snapshot=rows;
    stage('הצפנת '+snapshot.length+' רשומות');
    const bytes=await seal(snapshot,secret);
    if(!valid())return;
    stage('אימות פענוח ושחזור');
    const restored=await unseal(bytes,secret);
    if(!valid())return;
    if(JSON.stringify(restored)!==JSON.stringify(snapshot))throw Error('restore mismatch');
    stage('הכנת קובץ להורדה');
    downloadUrl=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    download.href=downloadUrl;download.hidden=false;download.style.display='block';
    status.textContent='הצפנה ושחזור מקומי אומתו עבור '+snapshot.length+' רשומות. לחץ על קישור ההורדה הנפרד כדי לשמור את הקובץ. שמירת הקובץ טרם אומתה.';
  });
  const recover=action('שחזור גיבוי מוצפן',async(valid,secret,stage)=>{
    const f=restore.files?.[0];
    if(!f||f.size>10*1024*1024){status.textContent='בחר קובץ גיבוי תקין לפני שחזור.';return;}
    if(Array.from(secret).length<14||secret.length>200){status.textContent='יש להזין את סיסמת הגיבוי המקורית, לפחות 14 תווים.';return;}
    stage('פתיחת גיבוי מוצפן — אם נכשל, בדוק את הקובץ והסיסמה');
    const next=await unseal(new Uint8Array(await f.arrayBuffer()),secret);
    if(valid())loadRows(next);
  });
  const qa=action('בדיקה עצמית ללא נתוני לקוחות',async valid=>{await selfTest();if(valid())status.textContent='עבר: קריאת XLSX סינתטי, סינון, כפילות, הצפנה, שחזור וסיסמה שגויה. אין בדיקת הרשאות מחשבון לקוח.';});
  const reset=el('button','ניקוי נתונים מקומיים');reset.type='button';reset.onclick=clear;
  window.addEventListener('pagehide',clear,{once:true});
  panel.append(heading,note,el('label','קובצי Calmark מקוריים'),file,read,el('label','עסק'),business,el('label','איש צוות'),staff,el('label','תאריך סיום לא כולל'),cutoff,preview,summary,el('label','סיסמת גיבוי (לא נשמרת)'),password,passwordHint,backup,download,el('label','קובץ גיבוי מוצפן'),restore,recover,qa,reset,status);panel.append(analyticsPanel);mountCalmarkVault(panel,el,api,{seal,unseal,getRows:()=>rows,setRows:loadRows});parent.append(panel);
}
