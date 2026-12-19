import { newRequestId } from './request-id.js';
import {showStatement, label as billingLabel} from './billing.js';
import {initialPurchaseControls} from './initial-purchase.js';
import {consentVersion,renderPilotDocuments} from './pilot-documents.js';
import {uiError} from './ui-actions.js';
import {showOutcome} from './outcome.js';
import {openMemberScanner,createMemberImagePicker} from './member-scanner.js';
import {mountPilotRoster} from './pilot-roster.js';
import {mountCalmarkImport} from './calmark-import.js';
import {mountReleasePreflight} from './release-preflight.js';
import {mountFlexAdmin} from './flex.js';
import {calendarStatus,frequencyLabel,calendarDateTime} from './pilot-display.js';
import {runReadinessChecks,readinessReport} from './readiness.js';
import {openOwnerSection,syncOwnerWorkspace} from './owner-home.js';
import {ownerTabs,ownerRange,ownerText,ownerAction,ownerCSV,jerusalemDay,shiftDay} from './owner-workspace.js';
import {auth} from '@appdeploy/client';
import {api} from './guarded-api';
import {mountModeDiagnostics} from './mode-router.js';

const panel = document.createElement('section');
panel.dir = 'rtl';
panel.style.cssText = 'max-width:520px;margin:20px auto 100px;padding:20px;border:1px solid #9e824d;border-radius:14px;background:#161616;color:#fff';
panel.id='server-management';
panel.hidden=true;
document.body.append(panel);
function groupSince(anchor:Element,label:string){
  const details=document.createElement('details');
  const sectionIds:Record<string,string>={'סקירה, פיילוט, בקשות וייצוא':'overview','מחירים, הטבות, הודעות ופרטי עסק':'business','תורים, שינויים וחופשות':'appointments','לקוחות, מנויים ומימושים':'clients'};
  if(sectionIds[label])details.id='owner-'+sectionIds[label];
  details.style.cssText='border:1px solid #594b32;border-radius:10px;padding:12px;margin:12px 0';
  const summary=document.createElement('summary');summary.textContent=label;summary.style.cursor='pointer';details.append(summary);
  while(anchor.nextElementSibling)details.append(anchor.nextElementSibling);
  panel.append(details);
  return details;
}

function button(label: string, action: () => Promise<void>) {
  const b = document.createElement('button');
  b.textContent = label;
  b.style.cssText = 'display:block;margin:10px 0;padding:10px;color:#fff;background:#393020;border:1px solid #9e824d;border-radius:8px';
  b.onclick = async () => {
    b.disabled = true;
    try { await action(); } catch { status.textContent = 'הפעולה לא הושלמה. ניתן לנסות שוב.'; }
    finally { b.disabled = false; }
  };
  panel.append(b);
  return b;
}
const status = document.createElement('p');
status.setAttribute('role', 'status');
async function start(user:Awaited<ReturnType<typeof auth.getUser>>) {
  panel.textContent = '';
  const title = document.createElement('h2');
  title.textContent = 'FARBER FAMILY · כלי ניהול';
  panel.append(title, status);
  if (!user) {
    status.textContent = 'ההדגמה המקומית נפרדת. בפיילוט הכניסה באמצעות קישור אימות למייל, ללא SMS.';
    button('כניסה באמצעות המייל', async () => { await auth.signInWithRedirect(); });
    return;
  }
  if (user.role !== 'owner') return;
  status.textContent = 'מחובר לחשבון בדיקה';
  button('יציאה מחשבון הבדיקה', async () => { await auth.signOut(); location.reload(); });
  button('בדיקת המנוי שלי בשרת', async () => {
    const { data } = await api.get('/api/membership/me');
    const m = data.membership;
    status.textContent = m ? 'מסלול: '+m.tier+' · יתרה: '+(m.quota-m.used-m.penalty) : 'אין מנוי בדיקה בחשבון';
  });
  const contentBox=document.createElement('div');panel.append(contentBox);
  button('טעינת הודעות ופרטי עסק ניסיוניים',async()=>{
    const {data}=await api.get('/api/business/test-content');
    contentBox.replaceChildren();
    if(data.settings){for(const key of ['name','address','hours','supportHours','phone','whatsapp']){const p=document.createElement('p');p.textContent=String(data.settings[key]||'');contentBox.append(p);}}
    for(const msg of data.messages){const p=document.createElement('p');p.textContent=msg.message;contentBox.append(p);}
    if(!contentBox.childNodes.length)contentBox.textContent='אין תוכן בדיקה פעיל';
  });
  button('הטבות אישיות ניסיוניות שלי',async()=>{
    const {data}=await api.get('/api/membership/test-benefits');
    status.textContent=data.items.length?data.items.map((x:any)=>x.type+' · '+x.value).join(' | ')+' · טרם מיושם ביתרה או בחיוב':'אין הטבות פעילות לבדיקה';
  });
  const frequency=choice('תדירות תספורת',[['7','שבוע'],['14','שבועיים'],['21','שלושה שבועות'],['30','חודש']]);
  const channel=choice('ערוץ התראות',[['none','ללא'],['wallet','Wallet'],['whatsapp','וואטסאפ'],['both','שניהם']]);
  const nearby=choice('הסכמה לעדכוני קרבה',[['no','לא'],['yes','כן']]);
  const vacancy=choice('עדכון על מקום פנוי',[['no','לא'],['yes','כן']]);
  button('שמירת העדפות בשרת',async()=>{
    await api.post('/api/profile/preferences',{frequency:Number(frequency.value),channel:channel.value,nearby:nearby.value==='yes',vacancy:vacancy.value==='yes'});
    status.textContent='העדפות בדיקה נשמרו; לא נאסף מיקום ולא נשלחה הודעה';
  });
  button('טעינת העדפות שמורות',async()=>{
    const {data}=await api.get('/api/profile/preferences');const p=data.record;if(!p)return;
    frequency.value=String(p.frequency);channel.value=p.channel;nearby.value=p.nearby?'yes':'no';vacancy.value=p.vacancy?'yes':'no';
  });
  const personal=document.createElement('div');
  panel.append(personal);
  button('טעינת כרטיס מנוי אישי מהשרת',async()=>{
    const {data}=await api.get('/api/membership/summary');
    personal.replaceChildren();
    const m=data.summary;
    if(!m){personal.textContent='אין מנוי בדיקה';return;}
    const heading=document.createElement('h3');heading.textContent=m.tier+' · יתרה '+m.remaining;
    const progress=document.createElement('progress');progress.max=m.quota;progress.value=Math.min(m.used,m.quota);
    progress.setAttribute('aria-label','תספורות שנוצלו');
    const savings=document.createElement('p');savings.textContent=m.actualSavings==null?'טרם תועד תשלום בדיקה':'חיסכון לפי מימושים ותשלומי בדיקה: '+m.actualSavings+' ₪';
    const last=document.createElement('p');last.textContent='ביקור אחרון מתועד: '+(m.lastVisit?new Date(m.lastVisit).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'}):'אין תיעוד');
    personal.append(heading,progress,savings,last);
    for(const visit of m.visits){const p=document.createElement('p');p.textContent=new Date(visit.at).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'})+' · מימוש';personal.append(p);}
  });
  const targetPlan=document.createElement('select');
  for(const name of ['BASIC','PLUS','VIP'])targetPlan.add(new Option(name,name));
  panel.append(targetPlan);
  button('בדיקת שינוי מסלול עצמאי',async()=>{
    const {data}=await api.post('/api/membership/change-preview',{tier:targetPlan.value});
    status.textContent='הפרש: '+data.difference+' ₪ · יתרה צפויה: '+data.remaining+' · '+(data.effective==='afterPayment'?'לאחר תשלום':data.effective==='nextRenewal'?'בחידוש הבא':'ללא שינוי')+' · תצוגה בלבד';
  });
  const alias = document.createElement('input');
  alias.placeholder = 'TEST-Daniel';
  alias.setAttribute('aria-label','שם לקוח פיקטיבי');
  const marketing = document.createElement('input');
  marketing.type = 'checkbox';
  const marketingLabel = document.createElement('label');
  marketingLabel.append(marketing, ' אישור שיווק בהדגמה בלבד');
  panel.append(alias, marketingLabel);
  button('טעינת פרופיל אישי', async () => {
    const { data } = await api.get('/api/profile/me');
    alias.value = data.profile?.alias || '';
    marketing.checked = data.profile?.marketingOptIn === true;
  });
  button('שמירת פרופיל פיקטיבי', async () => {
    if (!/^TEST-[A-Za-z0-9 -]{1,40}$/.test(alias.value)) {
      status.textContent = 'יש להזין שם פיקטיבי בלבד שמתחיל ב-TEST-';
      return;
    }
    await api.post('/api/profile/me', { alias: alias.value, marketingOptIn: marketing.checked });
    status.textContent = 'פרופיל הבדיקה נשמר';
  });
  function field(label: string, type: string) {
    const wrapper = document.createElement('label');
    wrapper.style.display = 'block';
    const input = document.createElement('input');
    input.type = type;
    wrapper.append(label+' ', input);
    panel.append(wrapper);
    return input;
  }
  function choice(label: string, values: [string,string][]) {
    const wrapper = document.createElement('label');
    wrapper.style.display = 'block';
    const select = document.createElement('select');
    for (const [value,text] of values) select.add(new Option(text,value));
    wrapper.append(label+' ',select);
    panel.append(wrapper);
    return select;
  }
  const first = field('מועד ראשון לתור קבוע (שעון המכשיר)','datetime-local');
  const weeks = choice('תדירות',[['1','כל שבוע'],['2','כל שבועיים'],['3','כל שלושה שבועות'],['4','כל ארבעה שבועות']]);
  button('שליחת בקשת תור קבוע לבדיקה', async () => {
    if (!first.value) throw new Error('Missing date');
    await api.post('/api/fixed-requests',{requestId:newRequestId(),firstAt:new Date(first.value).toISOString(),weeks:Number(weeks.value)});
    status.textContent = 'בקשת בדיקה נשלחה; אין הזמנה אמיתית';
  });
  const appointment = field('מועד תור מדווח לבדיקה','datetime-local');
  const change = choice('פעולה',[['cancel','ביטול'],['reschedule','שינוי מועד']]);
  const proposed = field('מועד חלופי במקרה של שינוי','datetime-local');
  button('שליחת בקשת שינוי או ביטול לבדיקה', async () => {
    if (!appointment.value || (change.value==='reschedule'&&!proposed.value)) throw new Error('Missing date');
    await api.post('/api/appointment-change-requests',{requestId:newRequestId(),appointmentAt:new Date(appointment.value).toISOString(),action:change.value,...(change.value==='reschedule'?{proposedAt:new Date(proposed.value).toISOString()}:{})});
    status.textContent = 'הבקשה ממתינה לאימות; התור האמיתי לא השתנה';
  });
  const feedbackKind=choice('סוג דיווח',[['feedback','משוב'],['bug','תקלה']]);
  button('שליחת משוב או תקלה לבדיקה',async()=>{
    const message=prompt('תיאור פיקטיבי בלבד')?.trim();
    if(!message)return;
    const rating=feedbackKind.value==='feedback'?Number(prompt('דירוג 1–5','5')):undefined;
    await api.post('/api/pilot/feedback',{requestId:newRequestId(),kind:feedbackKind.value,message,rating});
    status.textContent='הדיווח נשמר';
  });
  const qrBox=document.createElement('div');panel.append(qrBox);
  button('קוד זיהוי אישי לבדיקה',async()=>{
    const QR=await import('qrcode');
    const canvas=document.createElement('canvas');
    await QR.toCanvas(canvas,'FF-TEST:'+user.userId,{width:240,margin:4,errorCorrectionLevel:'M'});
    canvas.setAttribute('aria-label','קוד זיהוי אישי לבדיקה');
    qrBox.replaceChildren(canvas);
    status.textContent='קוד זיהוי לבדיקה: '+user.userId;
  });
  const requestKind=choice('בקשת לקוח',[['access','עיון במידע'],['correct','תיקון מידע'],['delete','מחיקת מידע'],['cancelAtRenewal','הפסקת חידוש'],['cancelImmediate','ביטול מיידי'],['refund','החזר']]);
  button('שליחת בקשת בדיקה',async()=>{
    const reason=prompt('הערה פיקטיבית בלבד (אופציונלי)','');
    if(reason===null)return;
    const {data}=await api.post('/api/customer-requests',{requestId:newRequestId(),kind:requestKind.value,reason});
    status.textContent='בקשת הבדיקה נשמרה: '+data.id;
  });
  button('בדיקת סטטוס בקשה שלי',async()=>{
    const id=prompt('מזהה בקשה');if(!id)return;
    const {data}=await api.get('/api/customer-requests/'+encodeURIComponent(id));
    status.textContent='סטטוס: '+data.status+(data.proposedAmount!==null?' · סכום מוצע לבדיקה: '+data.proposedAmount+' ₪':'');
  });
  button('תיעוד הסכמות ניסיוניות',async()=>{
    if(!confirm('הדמיית אישור תקנון ומדיניות פרטיות בלבד. אין כאן מסמך משפטי תקף.'))return;
    const recurring=confirm('הדמיית הסכמה נפרדת לחידוש אוטומטי? אין חיוב.');
    await api.post('/api/consents/test',{requestId:newRequestId(),terms:true,privacy:true,recurring});
    status.textContent='נשמר אישור ניסיוני בלבד';
  });
  if (user.role !== 'owner') return;
  let groupAnchor=groupSince(status,'כלים אישיים לחשבון הבדיקה');
  const personalTools=groupAnchor;
  const ownerHeading=document.createElement('h2');ownerHeading.textContent='מרכז ניהול המועדון';panel.append(ownerHeading);
  groupAnchor=ownerHeading;
  button('כשלי תשלום במנויי הבדיקה',async()=>{
    const {data}=await api.get('/api/admin/billing-failures');
    status.textContent=data.items.length?data.items.map((v:any)=>v.memberId+' · '+new Date(v.at).toLocaleString('he-IL')+' · '+v.amount+' ₪').join(' | '):'אין ניסיונות תשלום שנדחו';
  });
  const pilotSafety=document.createElement('section');pilotSafety.className='panel';panel.append(pilotSafety);
  const pilotSafetyTitle=document.createElement('h3');pilotSafetyTitle.textContent='בקרת חירום · פיילוט';pilotSafety.append(pilotSafetyTitle);
  const pilotSafetyInfo=document.createElement('p');pilotSafetyInfo.textContent='השהיה עוצרת צירוף משתתפים ועסקאות בדיקה חדשות, כולל חידושים בתשלום. היא אינה מוחקת מנויים ואינה חוסמת בקשות ביטול או פרטיות. אין שחרור פיילוט או חיוב אמיתי.';pilotSafety.append(pilotSafetyInfo);
  const pilotSafetyStatus=document.createElement('p');pilotSafetyStatus.setAttribute('role','status');pilotSafetyStatus.textContent='מצב טרם אומת';pilotSafety.append(pilotSafetyStatus);
  const pilotSafetyRefresh=document.createElement('button');pilotSafetyRefresh.type='button';pilotSafetyRefresh.textContent='בדיקת מצב עדכני';pilotSafety.append(pilotSafetyRefresh);
  const pilotSafetyAction=document.createElement('button');pilotSafetyAction.type='button';pilotSafetyAction.disabled=true;pilotSafetyAction.textContent='טוען מצב…';pilotSafety.append(pilotSafetyAction);
  let pilotSafetyState:{paused:boolean;revision:number}|null=null;
  const displayPilotSafety=(r:{paused:boolean;revision:number})=>{
    pilotSafetyState=r;
    pilotSafetyStatus.textContent=r.paused?'צירופים וחיובי דמה מושהים':'צירופים וחיובי דמה זמינים למנהל ולמורשים בלבד · הפיילוט לא שוחרר';
    pilotSafetyAction.textContent=r.paused?'חידוש צירופים וחיובי דמה':'השהיית צירופים וחיובי דמה';
  };
  const refreshPilotSafety=async()=>{
    pilotSafetyAction.disabled=true;pilotSafetyRefresh.disabled=true;pilotSafetyRefresh.textContent='בודק מצב…';pilotSafetyStatus.textContent='בודק מול השרת…';
    try{
      const {data}=await api.get('/api/admin/pilot/control');
      if(data.mode!=='test'||data.externalReleaseApproved!==false||typeof data.record?.paused!=='boolean'||!Number.isInteger(data.record?.revision))throw Error('Invalid status');
      displayPilotSafety(data.record);pilotSafetyStatus.textContent+=' · אומת '+new Date().toLocaleTimeString('he-IL',{timeZone:'Asia/Jerusalem'});pilotSafetyAction.disabled=false;
    }catch(e:any){pilotSafetyState=null;pilotSafetyStatus.textContent='לא ניתן לאמת את מצב ההשהיה'+(Number.isInteger(e?.response?.status)?' ('+e.response.status+')':'')+'. יש לנסות שוב.';}
    finally{pilotSafetyRefresh.disabled=false;pilotSafetyRefresh.textContent='בדיקת מצב עדכני';}
  };
  pilotSafetyRefresh.onclick=refreshPilotSafety;
  pilotSafetyAction.onclick=async()=>{
    if(!pilotSafetyState||pilotSafetyAction.disabled)return;
    const previous=pilotSafetyState,paused=!previous.paused;
    if(!confirm(paused?'להשהות צירופים ועסקאות דמה? בקשות ביטול ופרטיות יישארו זמינות.':'לחדש צירופים ועסקאות דמה בלבד? פעולה זו אינה אישור לשחרור הפיילוט.'))return;
    const reason=prompt('סיבת שינוי מצב');if(!reason?.trim())return;
    pilotSafetyAction.disabled=true;pilotSafetyRefresh.disabled=true;
    try{const {data}=await api.post('/api/admin/pilot/control',{paused,reason:reason.trim(),expectedRevision:previous.revision});if(data.paused!==paused||data.mode!=='test'||data.externalReleaseApproved!==false)throw Error('Unverified state');await refreshPilotSafety();}
    catch{await refreshPilotSafety();pilotSafetyStatus.textContent+=' · שינוי המצב לא אומת, יש לבדוק לפני פעולה נוספת.';}
    finally{pilotSafetyRefresh.disabled=false;}
  };
  void refreshPilotSafety();
  button('הפעלת טיוטת הטבה לבדיקה',async()=>{
    const id=prompt('מזהה טיוטת הטבה');if(!id)return;
    await api.post('/api/admin/business-drafts/'+encodeURIComponent(id)+'/activate-benefit',{});
    status.textContent='הטבה הופעלה בבדיקה; מתנות מתווספות ליתרה נפרדת, הנחות אינן מחויבות';
  });
  button('סגירת דיווח פיילוט',async()=>{
    const id=prompt('מזהה דיווח פתוח');if(!id)return;
    const note=prompt('תיעוד פתרון');if(!note)return;
    await api.post('/api/admin/pilot/feedback/'+encodeURIComponent(id)+'/resolve',{note});
    status.textContent='הדיווח סומן כטופל';
  });
  const exportKind=choice('ייצוא בדיקה',[['customers','לקוחות'],['memberships','מנויים'],['redemptions','מימושים']]);
  button('ייצוא נתוני בדיקה ל־CSV',async()=>{
    const kind=exportKind.value;let cursor:string|undefined;let columns:string[]=[];const rows:unknown[][]=[];const seen=new Set<string>();
    do{
      const {data}=await api.get('/api/admin/export-preview',{params:{kind,...(cursor?{cursor}:{})}});
      columns=data.columns;rows.push(...data.rows);cursor=data.nextToken;
      if(cursor){if(seen.has(cursor))throw Error('Repeated cursor');seen.add(cursor);}
      if(rows.length>10000||seen.size>1000)throw Error('Export limit exceeded');
    }while(cursor);
    const quote=(v:unknown)=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    const csv=[columns,...rows].map((r:unknown[])=>r.map(quote).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='farber-test-'+kind+'.csv';a.click();URL.revokeObjectURL(url);
    status.textContent='ייצוא בדיקה הוכן: '+rows.length+' רשומות מכל העמודים';
  });
  let identifying=false;
  async function identifyMember(raw:string,report:(message:string)=>void=message=>{status.textContent=message;}){
    if(identifying)throw Error('זיהוי אחר עדיין מתבצע. נסה שוב.');
    const id=raw.trim().replace(/^FF-TEST:/i,'');
    if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))throw Error('קוד חבר לא תקין');
    identifying=true;report('בודק חברות מול השרת…');
    try{
      const flexResult=(await api.get('/api/admin/flex/'+encodeURIComponent(id))).data;
      if(flexResult.mode!=='test')throw Error('סוג החברות לא אומת');
      if(flexResult.summary&&!flexResult.summary.closed){
        report('נמצאה כרטיסיית FLEX · פותח כרטיס…');
        await flexAdmin.selectMember(id);
        if(!openOwnerSection('flex'))throw Error('לא ניתן לפתוח מסך FLEX');
        flexAdmin.focusMember();
        status.textContent='כרטיסיית FLEX זוהתה · לא בוצע מימוש';
        return;
      }
      let data:any;
      try{data=(await api.get('/api/admin/member-lookup/'+encodeURIComponent(id))).data;}
      catch(e:any){
        if((e?.response?.status??e?.status)===404){throw Error('לא נמצא מנוי רגיל או FLEX פעיל בחשבון שנבחר.');}
        throw Error('טעינת החברות לא אומתה. נסה שוב.');
      }
      if(data.mode!=='test'||data.id!==id)throw Error('נתוני החברות לא אומתו');
      cursor=undefined;await load(id);
      if(!list.querySelector('.owner-member-record'))throw Error('לא נמצא כרטיס מנוי לחשבון זה');
      if(!openOwnerSection('clients',false)||!clientsTabs?.choose('members'))throw Error('לא ניתן לפתוח כרטיס מנוי');
      const target=list.querySelector<HTMLElement>('.owner-member-record');
      requestAnimationFrame(()=>target?.scrollIntoView({block:'start',behavior:'auto'}));
      status.textContent=(data.status==='inactive'?'מנוי לא פעיל · ':data.alias+' · ')+data.tier+' · יתרה '+data.remaining+' · מתנות '+(data.giftRemaining||0)+' · לא בוצע מימוש';
    }finally{identifying=false;}
  }
  const scanStart=button('זיהוי חבר לפי קוד בדיקה',async()=>{
    const id=prompt('קוד זיהוי');if(id)await identifyMember(id);
  });
  const imagePicker = createMemberImagePicker(panel, identifyMember, (message: string) => {
    status.textContent = message;
  });
  button('זיהוי QR מצילום מסך', async () => { imagePicker.click(); });
  let scanning=false;
  const cameraStart=button('סריקת קוד במצלמה',async()=>{
    if(scanning)return;scanning=true;
    try{await openMemberScanner({panel,anchor:imagePicker,identify:identifyMember,chooseImage:()=>{imagePicker.value='';imagePicker.click();},report:(message:string)=>{status.textContent=message;}});}
    finally{scanning=false;}
  });
  cameraStart.id='owner-camera-start';
  const requests=document.createElement('div');panel.append(requests);
  let requestCursor:string|undefined;
  async function loadRequests(reset:boolean){
    if(!reset&&!requestCursor)return;
    const {data}=await api.get('/api/admin/customer-requests',{params:!reset&&requestCursor?{cursor:requestCursor}:{}});
    if(reset)requests.replaceChildren();
    for(const item of data.items){
      const row=document.createElement('div');
      const p=document.createElement('p');p.textContent=item.kind+' · '+item.status+' · '+item.reason;row.append(p);
      const review=document.createElement('button');review.textContent='תיעוד בדיקת מנהל';
      review.onclick=async()=>{
        const note=prompt('הערת בדיקה פנימית');if(!note)return;
        let proposedAmount:number|undefined;let manualRefundReference:string|undefined;
        let decision:string|undefined;
        if(['refund','cancelImmediate'].includes(item.kind)){
          const approve=confirm('אישור בקשת החזר בדיקה? לחיצה על ביטול תאפשר לבחור בדחייה.');
          if(!approve && !confirm('לדחות את בקשת ההחזר?'))return;
          decision=approve?'approved':'declined';
          if(approve){
            const v=prompt('סכום להחזר דמה. הצעת הבדיקה לפי מחיר תספורות שנוצלו, בכפוף להחלטתך; תקרה '+(item.maximum||0)+' ₪',String(item.suggested||0));
            if(v===null)return;proposedAmount=Number(v);
            if(item.manualRefundRequired&&proposedAmount>0){const ref=prompt('אסמכתת החזר מדומה נפרדת (TEST-...)')?.trim();if(!ref||!/^TEST-[A-Z0-9-]{1,45}$/i.test(ref))return;manualRefundReference=ref.toUpperCase();if(!confirm('אישור תיעוד החזר מדומה בלבד, ללא העברת כסף?'))return;}
          }
        }
        review.disabled=true;
        try{await api.post('/api/admin/customer-requests/'+encodeURIComponent(item.id)+'/review',{note,proposedAmount,amount:proposedAmount,decision,...(manualRefundReference?{manualRefundReference}:{})});await loadRequests(true);}
        catch{status.textContent='עדכון נכשל';}finally{review.disabled=false;}
      };review.disabled=['approved','declined'].includes(item.status);row.append(review);requests.append(row);
    }requestCursor=data.nextToken;
  }
  button('טעינת בקשות פרטיות וביטול',async()=>{await loadRequests(true);});
  button('בקשות נוספות',async()=>{await loadRequests(false);});
  const dashboard=document.createElement('section');dashboard.className='panel';dashboard.hidden=true;
  const financeStart=button('דשבורד מנויי בדיקה',async()=>{
    const {data}=await api.get('/api/admin/dashboard-preview');
    dashboard.replaceChildren();dashboard.hidden=false;
    const heading=(s:string)=>{const h=document.createElement('h3');h.textContent=s;dashboard.append(h);};
    const line=(s:string)=>{const p=document.createElement('p');p.textContent=s;dashboard.append(p);};
    const money=(n:number)=>new Intl.NumberFormat('he-IL',{style:'currency',currency:'ILS'}).format(n);
    const metrics=(items:[string,string|number][])=>{
      const grid=document.createElement('div');grid.className='owner-analytics-grid';
      for(const [label,value] of items){
        const cell=document.createElement('div');const name=document.createElement('small');name.textContent=label;const number=document.createElement('strong');number.textContent=String(value);cell.append(name,number);grid.append(cell);
      }
      dashboard.append(grid);
    };
    heading('סקירת המועדון');
    line('נתוני בדיקה בלבד · עודכן '+new Date(data.asOf).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'}));
    if(data.partial)line('תוצאה חלקית: חלק מהרשומות לא נסרקו. אין להסתמך על הסכומים כסך כולל.');
    const total=Number(data.counts.BASIC)+Number(data.counts.PLUS)+Number(data.counts.VIP);
    metrics([['מנויים זמינים או בהקפאה',total],['חידוש אוטומטי',data.recurring],['רכישה חד פעמית',data.once],['ממתינים לתשלום',data.pending]]);
    const breakdown=document.createElement('div');breakdown.className='owner-plan-breakdown';
    for(const tier of ['BASIC','PLUS','VIP']){
      const row=document.createElement('div');const title=document.createElement('p');title.textContent=tier+' · '+data.counts[tier];
      const bar=document.createElement('progress');bar.max=Math.max(1,total);bar.value=data.counts[tier];bar.setAttribute('aria-label',tier+' מתוך כלל המנויים הזמינים או בהקפאה');row.append(title,bar);breakdown.append(row);
    }
    dashboard.append(breakdown);
    line('בהקפאה: '+data.frozen+' · חסומים או מושהים: '+data.blocked+' · לא פעילים: '+data.inactive);
    heading('תשלומי הדמיה בחודש '+String(data.month).split('-').reverse().join('/'));
    metrics([['תקבולים שאושרו',money(data.testGross)],['החזרים',money(data.testRefunds)],['נטו בהדמיה',money(data.testNet)],['תשלומים שנדחו',data.declined],['זיכויי חבר שנוצלו',money(data.referralUsed)],['הנחות שנוצלו',money(data.discountsUsed)]]);
    line('מספר פעולות תשלום שאושרו: '+data.approvedCount);
    heading('פירוט תשלומים ידניים · הדמיה בלבד');
    metrics([['מזומן מדומה',money(data.manualCash)],['אשראי במסוף מדומה',money(data.manualTerminal)],['החזרים ידניים מדומים',money(data.manualRefunds)],['נטו ידני מדומה',money(data.manualNet)]]);
    line('לא מדובר בהכנסות בפועל או בדוח חשבונאי; אין לחבר נתוני הדמיה לדוח Z.');
    heading('חידושים ידניים בשבעת הימים הקרובים');
    line('מנויים ידניים לבדיקה שמסתיימים בקרוב: '+data.manualRenewalCount+' · אין חיוב אוטומטי או שליחת הודעה חיצונית.');
    for(const item of data.manualRenewals||[]){const p=document.createElement('p');p.textContent=item.tier+' · '+item.date.split('-').reverse().join('/')+' · '+item.days+' ימים';const open=document.createElement('button');open.textContent='פתיחת מנוי';open.onclick=async()=>{cursor=undefined;await load(item.id);openOwnerSection('clients',false);clientsTabs?.choose('members');list.scrollIntoView({block:'start'});};dashboard.append(p,open);}
    heading('תחזית ומימושים');
    metrics([['שווי חידושים חודשי במחירון',money(data.nominalMonthlyValue)],['יתרת תספורות זמינה',data.availableCuts],['תספורות שמומשו במחזור',data.usedCurrentPeriods],['הפחתות במחזור',data.penaltiesCurrentPeriods],['מתנות שנותרו',data.giftsRemaining]]);
    line('התחזית לפני הנחות וזיכויים. לא כוללת לקוחות רגילים, מוצרים או הכנסה אמיתית.');
    heading('לקוחות למעקב · 30 ימים ומעלה');
    line('מנויים זמינים עם מימוש אחרון לפני 30 ימים לפחות: '+data.followUpCount+' · ללא מימוש מתועד בהיסטוריה השמורה: '+data.noVisit+'.');
    line('זהו סימן למעקב, לא תחזית נטישה. מימוש מתועד אינו בהכרח תור או ביקור בפועל.');
    for(const item of data.followUp||[]){
      const card=document.createElement('div');card.className='panel';
      const detail=document.createElement('p');detail.textContent=item.tier+' · '+item.days+' ימים מאז המימוש האחרון';
      const open=document.createElement('button');open.textContent='פתיחת כרטיס לקוח';
      open.onclick=async()=>{open.disabled=true;try{cursor=undefined;await load(item.id);openOwnerSection('clients',false);clientsTabs?.choose('members');list.scrollIntoView({block:'start'});}catch{status.textContent='טעינת כרטיס הלקוח נכשלה';}finally{open.disabled=false;}};
      card.append(detail,open);dashboard.append(card);
    }
    if(data.followUpCount>20)line('מוצגים 20 לקוחות עם פרק הזמן הארוך ביותר.');
    heading('שעות חלשות ב-90 הימים האחרונים');
    line('אין עדיין נתוני תורים מאומתים לפי שעה. לא מוצגת הערכת תפוסה.');
    status.textContent='הדשבורד נטען מנתוני השרת.';
  });
  panel.append(dashboard);
  const manualLedger=document.createElement('section');manualLedger.className='panel';panel.append(manualLedger);
  const ledgerHeading=document.createElement('h3');ledgerHeading.textContent='יומן התאמה לתשלומים ידניים · הדמיה';manualLedger.append(ledgerHeading);
  const ledgerInfo=document.createElement('p');ledgerInfo.textContent='רשומות TEST בלבד. אין להשתמש בדוח להנהלת חשבונות או להפקת קבלה.';manualLedger.append(ledgerInfo);
  const ledgerPeriod=document.createElement('select');ledgerPeriod.setAttribute('aria-label','תקופת תשלומים');
  for(const [v,l] of [['all','כל הרשומות שנטענו'],['today','היום'],['7','7 ימים אחרונים'],['month','החודש']])ledgerPeriod.add(new Option(l,v));
  const ledgerChannel=document.createElement('select');ledgerChannel.setAttribute('aria-label','אמצעי תשלום');
  for(const [v,l] of [['all','כל האמצעים'],['cash','מזומן'],['terminal','מסוף אשראי'],['refund','החזרים']])ledgerChannel.add(new Option(l,v));
  const ledgerSummary=document.createElement('p');ledgerSummary.className='ff-owner-note';
  const ledgerBody=document.createElement('div');manualLedger.append(ledgerPeriod,ledgerChannel,ledgerSummary,ledgerBody);
  let ledgerCursor:string|null=null;let ledgerRows:any[]=[];let ledgerLoading=false;
  ledgerSummary.setAttribute('role','status');
  ledgerSummary.textContent='לחץ על טעינת יומן תשלומים להצגת נתוני הבדיקה.';
  async function loadManualLedger(reset:boolean){
    if(ledgerLoading)return;
    if(!reset&&!ledgerCursor){ledgerSummary.textContent='אין עמוד נוסף לטעינה. ניתן לרענן את היומן.';return;}
    ledgerLoading=true;
    ledgerSummary.textContent='טוען תשלומים מהשרת…';
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      const request=api.get('/api/admin/manual-ledger',{params:reset?{}:{cursor:ledgerCursor},timeout:10000});
      const deadline=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Ledger timeout')),12000);});
      const {data}=await Promise.race([request,deadline]);
      if(data.mode!=='test'||data.actualRevenue!==null||data.accountingDocument!==false||!Array.isArray(data.items)||!data.items.every((e:any)=>e.mode==='test'&&typeof e.memberId==='string'&&Number.isSafeInteger(e.seq)&&Number.isFinite(e.amount)&&e.amount>=0)||!(data.nextToken===null||typeof data.nextToken==='string'))throw Error('Unexpected ledger response');
      const merged=new Map<string,any>();
      for(const e of [...(reset?[]:ledgerRows),...data.items])merged.set(e.memberId+':'+e.seq+':'+(e.part||'single'),e);
      ledgerRows=[...merged.values()];ledgerCursor=data.nextToken;
      renderLedger();
    }catch(e:any){
      const code=e?.response?.status;
      ledgerSummary.textContent='טעינת היומן לא אומתה'+(Number.isInteger(code)?' ('+code+')':'')+'. לחץ שוב על טעינת היומן. לא בוצע שינוי בנתונים.';
    }finally{if(timer!==undefined)clearTimeout(timer);ledgerLoading=false;}
  }
  function renderLedger(){
    const today=jerusalemDay(new Date());
    const matches=ledgerRows.filter(e=>{
      const time=new Date(e.at);if(!Number.isFinite(time.getTime()))return false;
      const date=jerusalemDay(time);
      const p=ledgerPeriod.value,c=ledgerChannel.value;
      const dateOK=p==='all'||(date<=today&&(p==='today'?date===today:p==='7'?date>=shiftDay(today,-6):date.slice(0,7)===today.slice(0,7)));
      const channelOK=c==='all'||(c==='refund'?e.outcome==='refunded':e.channel===c&&e.outcome==='approved');
      return dateOK&&channelOK;
    }).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
    ledgerBody.replaceChildren();
    for(const e of matches){
      const card=ownerText('div','','ff-owner-record');card.append(ownerText('strong',e.tier+' · '+e.amount+' ₪'),ownerText('p',new Date(e.at).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'})+' · '+(e.channel==='cash'?'מזומן':e.channel==='terminal'?'מסוף אשראי':'החזר')),ownerText('small',e.reference||'אסמכתה לא זמינה'));ledgerBody.append(card);
    }
    if(!matches.length)ledgerBody.textContent='אין רשומות תואמות בעמודים שנטענו.';
    const gross=matches.filter(e=>e.outcome==='approved').reduce((s,e)=>s+Number(e.amount||0),0);
    const refunds=matches.filter(e=>e.outcome==='refunded').reduce((s,e)=>s+Number(e.amount||0),0);
    ledgerSummary.textContent='תקבולים '+gross.toFixed(2)+' ₪ · החזרים '+refunds.toFixed(2)+' ₪ · נטו '+(gross-refunds).toFixed(2)+' ₪ (רשומות טעונות בלבד)';
    ledgerInfo.textContent='נטענו '+ledgerRows.length+' רשומות הדמיה'+(ledgerCursor?' · קיימים עמודים נוספים':' · אין עמודים נוספים')+'; לא מסמך חשבונאי.';
  }
  ledgerPeriod.onchange=renderLedger;ledgerChannel.onchange=renderLedger;
  button('טעינת יומן תשלומים ידניים מדומים',async()=>loadManualLedger(true));
  button('עמוד תשלומים נוסף',async()=>loadManualLedger(false));
  button('ייצוא רשומות הדמיה שנטענו',async()=>{
    if(!ledgerRows.length){status.textContent='אין רשומות הדמיה לייצוא';return;}
    const safe=ownerCSV;
    const rows=[['mode','memberId','seq','at','tier','action','amount','outcome','channel','reference','linkedPayment','paymentPart'],...ledgerRows.map(e=>['TEST ONLY',e.memberId,e.seq,e.at,e.tier,e.action,e.amount,e.outcome,e.channel,e.reference,e.linkedPayment,e.part||'single'])];
    const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download='farber-manual-TEST-only.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status.textContent='יוצאו רשומות הדמיה שנטענו בלבד; לא דוח חשבונאי.';
  });
  const activityFilter=choice('סינון פעילות',[['all','הכל'],['redeem','מימוש'],['extraRedeem','חריג'],['giftGranted','הענקת מתנה'],['giftRedeem','מימוש מתנה'],['change','שינוי מסלול'],['renew','חידוש'],['warning','אזהרה'],['deducted','הפחתה'],['restored','השבה'],['accessChange','שינוי גישה'],['calendarUpdate','הקפאה'],['cancelAtRenewal','ביטול']]);
  const activityList=document.createElement('div');panel.append(activityList);
  button('יומן פעילות מנויים מרכזי',async()=>{
    const {data}=await api.get('/api/admin/activity-preview',{params:{action:activityFilter.value}});
    activityList.replaceChildren();
    const info=document.createElement('p');info.textContent='עד 100 אירועים אחרונים מתוך '+data.totalRetainedMatching+' אירועים שמורים. לא יומן ביקורת מלא.';activityList.append(info);
    for(const e of data.items){const p=document.createElement('p');p.textContent=new Date(e.at).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'})+' · '+e.action+' · '+e.memberId+(e.actorId?' · מנהל '+e.actorId:'')+(e.remaining!==undefined?' · יתרה '+e.remaining:'');activityList.append(p);}
  });
  const backupKind=choice('גיבוי בדיקה',[['memberships','מנויים'],['test_customer_profiles','לקוחות'],['redemption_receipts','מימושים'],['lifecycle_receipts','שינויי מנוי'],['policy_receipts','מדיניות'],['test_customer_notes','הערות'],['test_preferences','העדפות'],['test_business_drafts','הגדרות עסק'],['test_absences','חופשות'],['test_pilot_participants','משתתפים'],['test_pilot_feedback','משובים'],['test_pilot_control','בקרת פיילוט'],['test_customer_requests','בקשות לקוח'],['test_fixed_requests','תורים קבועים'],['test_appointment_changes','שינויי תורים'],['test_consent_receipts','הסכמות'],['test_billing_entries','תשלומי בדיקה'],['test_billing_receipts','אסמכתאות חיוב'],['test_billing_schedule','תזמון חיובים'],['test_billing_clock','שעון חיובים'],['test_billing_requests','בקשות חיוב'],['test_billing_failures','כשלי חיוב'],['test_pilot_seats','מקומות בפיילוט'],['test_appointment_index','אינדקס תורים'],['test_privacy_index','אינדקס פרטיות'],['test_referral_wallets','יתרות זיכוי'],['test_referral_codes','קודי חבר'],['test_referral_awards','הענקות זיכוי'],['test_notice_reads','מצב קריאת התראות'],['test_flex_accounts','כרטיסיות FLEX'],['test_flex_receipts','אסמכתאות FLEX'],['test_flex_control','בקרת ומחירון FLEX'],['test_flex_notice_preferences','העדפות FLEX'],['test_flex_notices','התראות FLEX']]);
  const backupBox=document.createElement('div');panel.append(backupBox);
  let backupCursor:string|undefined;let backupCollection='';
  async function backupPage(reset:boolean){
    const collection=backupKind.value;
    if(!reset&&(!backupCursor||backupCollection!==collection))return;
    const {data}=await api.post('/api/admin/backup-page',{collection,...(!reset&&backupCursor?{cursor:backupCursor}:{})});
    backupCursor=data.nextToken;backupCollection=collection;
    const card=document.createElement('section');card.className='panel';
    const p=document.createElement('p');p.textContent=collection+' · '+data.count+' רשומות · אומת לאחר שמירה';card.append(p);
    const id=document.createElement('small');id.textContent=data.id;id.style.overflowWrap='anywhere';card.append(id);
    const restore=document.createElement('button');restore.textContent='בדיקת שחזור מבודד מגיבוי זה';restore.disabled=!data.count;
    restore.onclick=async()=>{
      if(!confirm('לבדוק שחזור לסביבת ניסוי בלבד?'))return;
      restore.disabled=true;
      try{const r=(await api.post('/api/admin/backup-restore-test',{collection,id:data.id})).data;status.textContent=r.verified&&r.restoredToSandbox?'שחזור '+r.count+' רשומות אומת; אסמכתא '+r.runId:'לא בוצע שחזור של רשומות';}
      catch{status.textContent='שחזור לא אומת';}finally{restore.disabled=false;}
    };card.append(restore);backupBox.append(card);
    status.textContent=backupCursor?'נשמר עמוד גיבוי; קיימים עמודים נוספים':'נשמר עמוד אחרון; אין עדיין גיבוי עקבי מלא או שחזור';
  }
  button('גיבוי עמוד ראשון',async()=>{await backupPage(true);});
  button('גיבוי עמוד נוסף',async()=>{await backupPage(false);});
  button('אימות גיבוי קיים',async()=>{
    const id=prompt('מזהה גיבוי');if(!id)return;
    const {data}=await api.post('/api/admin/backup-verify',{collection:backupKind.value,id});
    status.textContent='מבנה גיבוי תקין · '+data.count+' רשומות · לא בוצע שחזור';
  });
  button('בדיקת שחזור מבודד',async()=>{
    const id=prompt('מזהה גיבוי לשחזור ניסיוני');if(!id)return;
    if(!confirm('השחזור יתבצע בסביבת ניסוי בלבד, ללא שינוי במנויים. להמשיך?'))return;
    const {data}=await api.post('/api/admin/backup-restore-test',{collection:backupKind.value,id:id.trim()});
    status.textContent=data.verified&&data.restoredToSandbox?'שחזור ניסיוני אומת · '+data.count+' רשומות · ללא שינוי בנתונים פעילים':'השחזור לא אומת';
  });
  button('מצב גיבוי אוטומטי',async()=>{
    const {data}=await api.get('/api/admin/backup-status');
    const state=data.state;
    status.textContent=(state?'גיבוי '+state.day+' · '+(state.complete?'סריקה הושלמה':'סריקה בתהליך')+' · '+(data.proof?'שחזור מדגם אומת: '+data.proof.count+' רשומות · אסמכתא '+data.proof.runId:'אין עדיין אסמכתת שחזור אוטומטי למחזור זה')+' · לא גיבוי עקבי מלא':'טרם נרשם גיבוי אוטומטי')+' · '+(data.fixture?'בדיקת תשתית שחזור עם נתונים סינתטיים עברה · '+data.fixture.runId:'בדיקת תשתית שחזור טרם אומתה');
  });
  const restoreHistory=document.createElement('div');panel.append(restoreHistory);
  button('אסמכתאות שחזור מבודד',async()=>{
    const {data}=await api.get('/api/admin/backup-proofs');restoreHistory.replaceChildren();
    for(const r of data.items){const p=document.createElement('p');p.textContent=r.collection+' · '+r.count+' רשומות · '+new Date(r.verifiedAt).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'})+' · '+r.runId;restoreHistory.append(p);}
    if(!data.items.length)restoreHistory.textContent='עדיין אין אסמכתאות שחזור מבודד מוצלח.';
    else if(data.nextToken)restoreHistory.append('מוצגות עד 25 אסמכתאות.');
  });
  const auditKind=choice('אסמכתאות פעולות שרת',[['redemption','מימושים'],['lifecycle','שינויי מנוי'],['policy','אזהרות והחזרות']]);
  const auditBox=document.createElement('div');panel.append(auditBox);
  let auditCursor:string|undefined;let auditCategory='';
  async function loadAudit(reset:boolean){
    if(!reset&&(!auditCursor||auditCategory!==auditKind.value))return;
    const kind=auditKind.value;
    const {data}=await api.get('/api/admin/audit-receipts',{params:{kind,...(!reset&&auditCursor?{cursor:auditCursor}:{})}});
    if(reset)auditBox.replaceChildren();
    auditCategory=kind;auditCursor=data.nextToken;
    for(const e of data.items){const p=document.createElement('p');p.textContent=String(e.at||'')+' · '+e.action+' · לקוח '+e.memberId+' · מנהל '+e.actorId+' · אסמכתא '+e.id;auditBox.append(p);}
    status.textContent='אסמכתאות שרת שמורות; כיסוי חלקי של פעולות המערכת';
  }
  button('טעינת אסמכתאות ביקורת',async()=>{await loadAudit(true);});
  button('אסמכתאות נוספות',async()=>{await loadAudit(false);});
  const pilotOverview=document.createElement('section');pilotOverview.className='panel';panel.append(pilotOverview);
  const pilotHeading=document.createElement('h2');pilotHeading.textContent='מרכז בקרת הפיילוט';pilotOverview.append(pilotHeading);
  const pilotMetrics=document.createElement('div');pilotOverview.append(pilotMetrics);
  const readinessBox=document.createElement('section');readinessBox.className='panel';
  const readinessHeading=document.createElement('h3');readinessHeading.textContent='מוכנות לפיילוט · אסמכתאות';
  const readinessStatus=document.createElement('p');readinessStatus.setAttribute('role','status');readinessStatus.textContent='בדיקה לקריאה בלבד; אינה מאשרת שחרור.';
  const readinessRun=document.createElement('button');readinessRun.type='button';readinessRun.textContent='בדיקת מוכנות מהשרת';
  const readinessRows=document.createElement('div');
  readinessRun.onclick=async()=>{
    readinessRun.disabled=true;readinessRows.replaceChildren();readinessStatus.textContent='מאמת אסמכתאות מהשרת…';
    let readinessTimer:ReturnType<typeof setTimeout>|undefined;
    try{
      const {data}=await Promise.race([api.get('/api/admin/pilot/readiness-summary'),new Promise<never>((_,reject)=>{readinessTimer=setTimeout(()=>reject(Error('timeout')),20000);})]);
      if(data.mode!=='test'||typeof data.released!=='boolean'||data.actualCharges!==false||data.productionChanged!==false||!Array.isArray(data.checks))throw Error('Unverified');
      for(const r of data.checks){const p=document.createElement('p');p.textContent=({pass:'✓ עבר',pending:'○ להשלמה',fail:'× נכשל'} as Record<string,string>)[r.state]+' · '+r.name+' — '+r.note;readinessRows.append(p);}
      const counts={pass:0,pending:0,fail:0};for(const r of data.checks){if(r.state==='pass'||r.state==='pending'||r.state==='fail')counts[r.state as keyof typeof counts]++;}
      readinessStatus.textContent=counts.pass+' עברו · '+counts.pending+' להשלמה · '+counts.fail+' נכשלו · נבדק '+new Date(data.asOf).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'})+(data.released?' · שער שחרור פתוח באישור':' · שער שחרור נעול');
    }catch{readinessStatus.textContent='לא ניתן לאמת את דוח המוכנות. אפשר לנסות שוב. אין אישור שחרור.';}
    finally{clearTimeout(readinessTimer);readinessRun.disabled=false;}
  };
  readinessBox.append(readinessHeading,readinessStatus,readinessRun,readinessRows);pilotOverview.append(readinessBox);
  const pilotOverviewRefresh=button('רענון מצב הפיילוט',async()=>{
    pilotMetrics.textContent='טוען סקירה מהשרת…';
    try{
    const {data}=await api.get('/api/admin/pilot/overview');
    if(data.mode!=='test'||data.externalReleaseApproved!==false||!data.participants||!data.feedback)throw Error('Invalid overview');
    pilotMetrics.replaceChildren();
    const line=(value:string)=>{const p=document.createElement('p');p.textContent=value;pilotMetrics.append(p);};
    line('סביבת בדיקה בלבד · לא שוחרר פיילוט מסחרי');
    line('משתתפים פעילים: '+data.participants.active+' · מושהים: '+data.participants.suspended+' · הסתיימו: '+data.participants.expired);
    line((data.participantsPartial?'תוצאה חלקית · ':'')+'תפוסה: '+(data.participants.active+data.participants.suspended)+' מתוך '+data.capacity+' · '+data.durationDays+' יום למשתתף');
    line((data.feedbackPartial?'תוצאה חלקית · ':'')+'תקלות פתוחות: '+data.feedback.openBugs+' · משובים פתוחים: '+data.feedback.openFeedback+' · טופלו: '+data.feedback.resolved);
    line('צירופים וחיובים מדומים: '+(data.paused?'מושהים':'זמינים בסביבת בדיקה'));
    line(data.backup?'גיבוי '+data.backup.day+' · '+(data.backup.complete?'סריקה הושלמה':'סריקה בתהליך'):'אין נתון גיבוי');
    line(data.restoreSample?'שחזור מדגם אומת בשרת: '+data.restoreSample.count+' רשומות':'אין אסמכתת שחזור מדגם למחזור הנוכחי');
    line('נדרשים עדיין בדיקות חשבונות מחוברים, חיבור ספקים לפי הצורך ואישור שחרור מפורש. אין שחרור אוטומטי.');
    line('עודכן: '+new Date(data.asOf).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'}));
    }catch(e:any){pilotMetrics.textContent='סקירת הפיילוט לא אומתה'+(Number.isInteger(e?.response?.status)?' ('+e.response.status+')':'')+'. ניתן לרענן.';}
  });
  const qaBox=document.createElement('section');qaBox.className='panel';qaBox.id='owner-final-qa';panel.append(qaBox);
  const qaTitle=document.createElement('h2');qaTitle.textContent='FINAL QA · בדיקה מרוכזת';qaBox.append(qaTitle);
  const qaNote=document.createElement('p');qaNote.textContent='בדיקת קריאה בלבד מול השרת, ללא רכישות, מימושים או שינוי נתוני לקוחות. אינה מחליפה בדיקת קבלה בחשבון לקוח.';qaBox.append(qaNote);
  const qaRun=document.createElement('button');qaRun.type='button';qaRun.textContent='הפעלת בדיקה מרוכזת';qaBox.append(qaRun);
  const qaResults=document.createElement('div');qaResults.setAttribute('aria-live','polite');qaBox.append(qaResults);
  const qaReport=document.createElement('textarea');qaReport.readOnly=true;qaReport.hidden=true;qaReport.setAttribute('aria-label','דוח בדיקות ללא פרטים אישיים');qaBox.append(qaReport);
  const qaCopy=document.createElement('button');qaCopy.type='button';qaCopy.hidden=true;qaCopy.textContent='העתקת דוח בדיקות';qaBox.append(qaCopy);
  qaCopy.onclick=async()=>{try{await navigator.clipboard.writeText(qaReport.value);qaCopy.textContent='הדוח הועתק';}catch{qaReport.focus();qaReport.select();qaCopy.textContent='אפשר להעתיק את הדוח ידנית';}};
  qaRun.onclick=async()=>{
    if(qaRun.disabled)return;qaRun.disabled=true;qaBackup.disabled=true;qaRun.textContent='בודק מול השרת…';qaCopy.hidden=true;qaReport.hidden=true;qaResults.replaceChildren();
    try{
      const rows=await runReadinessChecks((path:string,options?:any)=>api.get(path,options),(r:any)=>{
        const p=document.createElement('p');p.textContent=({pass:'✓ עבר',pending:'○ דורש אימות',fail:'× נכשל'} as Record<string,string>)[r.state]+' · '+r.name+' — '+r.note;qaResults.append(p);
      });
      const counts={pass:rows.filter(r=>r.state==='pass').length,pending:rows.filter(r=>r.state==='pending').length,fail:rows.filter(r=>r.state==='fail').length};qaResults.prepend(ownerText('p',counts.pass+' עברו · '+counts.pending+' דורשים אימות · '+counts.fail+' נכשלו. אין אישור שחרור אוטומטי.','ff-owner-note'));
      qaReport.value=readinessReport(rows,new Date().toISOString());qaReport.hidden=false;qaCopy.hidden=false;qaCopy.textContent='העתקת דוח בדיקות';
    }catch{qaResults.append('בדיקת האבחון לא הושלמה. אפשר לנסות שוב.');}
    finally{qaRun.disabled=false;qaBackup.disabled=false;qaRun.textContent='הפעלת בדיקה מרוכזת';}
  };
  const qaBackup=document.createElement('button');qaBackup.type='button';qaBackup.textContent='בדיקת שחזור מדגם עכשיו';qaBox.append(qaBackup);
  qaBackup.onclick=async()=>{
    if(qaBackup.disabled||qaRun.disabled)return;qaBackup.disabled=true;qaRun.disabled=true;qaBackup.textContent='בודק שחזור מדגם…';
    const rows:{name:string;state:string;note:string}[]=[];
    try{
      const {data}=await api.post('/api/admin/qa/backup-sample',{});
      rows.push({name:'שחזור מדגם לפי דרישה',state:data.verified&&data.productionChanged===false&&Number.isInteger(data.count)&&data.count>0?'pass':'pending',note:data.verified&&data.productionChanged===false?'שחזור מבודד אומת: '+data.count+' רשומות. ללא שינוי בנתונים פעילים.':'לא נמצאו רשומות מתאימות למדגם או שהאימות לא הושלם.'});
    }catch{rows.push({name:'שחזור מדגם לפי דרישה',state:'fail',note:'לא ניתן לאמת שחזור מדגם.'});}
    try{
      const row=rows[0];
      const p=document.createElement('p');p.textContent=({pass:'✓ עבר',pending:'○ דורש אימות',fail:'× נכשל'} as Record<string,string>)[row.state]+' · '+row.name+' — '+row.note;qaResults.append(p);
      const report=readinessReport(rows,new Date().toISOString());
      qaReport.value=qaReport.value&& !qaReport.hidden?qaReport.value+'\n\n'+report:report;qaReport.hidden=false;qaCopy.hidden=false;qaCopy.textContent='העתקת דוח בדיקות';
    }finally{qaBackup.disabled=false;qaRun.disabled=false;qaBackup.textContent='בדיקת שחזור מדגם עכשיו';}
  };
  const flexAdmin=mountFlexAdmin(panel,api,()=>{status.textContent='';});
  const releaseBefore=panel.lastElementChild;
  mountReleasePreflight(panel,api);
  const releaseAfter=panel.lastElementChild;
  const preparationRoster=mountPilotRoster(panel,api);
  const importBefore=panel.lastElementChild;
  mountCalmarkImport(panel,api);
  const importAfter=panel.lastElementChild;
  const participantId=field('מזהה חשבון פיקטיבי','text');participantId.dir='ltr';participantId.autocomplete='off';
  const participantFrequency=choice('תדירות משתתף',[['weekly','שבועי'],['biweekly','דו שבועי'],['threeWeeks','כל שלושה שבועות'],['monthly','חודשי'],['nonMember','ללא מנוי']]);

  const acceptanceBox=document.createElement('div');acceptanceBox.setAttribute('role','status');panel.append(acceptanceBox);
  button('אבחון חשבון לקוח לבדיקה',async()=>{
    const memberId=participantId.value.trim();
    if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(memberId)){acceptanceBox.textContent='יש להזין מזהה חשבון בדיקה נפרד בשדה למעלה.';return;}
    acceptanceBox.textContent='בודק נתוני בדיקה שמורים בלבד…';
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      const {data}=await Promise.race([
        api.get('/api/admin/qa/acceptance-account/'+encodeURIComponent(memberId)),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),12000);})
      ]);
      if(data?.mode!=='test'||data.readOnly!==true)throw Error('Invalid diagnostic');
      acceptanceBox.replaceChildren();
      const line=(value:string)=>{const p=document.createElement('p');p.textContent=value;acceptanceBox.append(p);};
      const participantLabels:Record<string,string>={active:'פעיל',missing:'טרם צורף',suspended:'מושהה',expired:'הסתיים',notStarted:'טרם התחיל',invalid:'נתונים לא תקינים'};
      line('מצב השתתפות: '+(participantLabels[data.participant]||'לא אומת')+' · הצטרפות וחיוב בדיקה: '+(data.paused?'מושהים':'זמינים'));
      line(data.externalReleaseApproved===false?'סביבת התשלום האמיתי נעולה':'אזהרה: מצב נעילת אמת השתנה');
      const m=data.membership;
      if(m){line('מסלול שמור: '+m.tier+' · מכסה '+m.quota+' · מומשו '+m.used+' · קנסות '+m.penalty+' · יתרה חשבונאית '+m.rawRemaining);line(m.countersValid?'✓ מוני המנוי תואמים למסלול':'× יש פער במוני המנוי');}
      else line('אין מנוי בדיקה שמור');
      const f=data.flexAudit;
      if(f?.status==='matched')line('✓ FLEX: מכסה בתשלום '+f.paidQuota+' · נוצלו '+f.paidUsed+' · יתרה שמורה '+f.rawRemaining+' · החזרות '+f.restored+(f.requiresReview?' · נדרש בירור מנהל':''));
      else if(f?.status==='changed')line('○ FLEX השתנה במהלך הבדיקה — יש לרענן');
      else if(f)line('× מוני FLEX או היסטוריית המימושים אינם תואמים');
      else line('אין FLEX שמור');
      const referral=data.referralAudit;
      if(referral?.status==='matched')line('✓ חבר מביא חבר: יתרת זיכוי '+referral.balance+' ₪ · '+(referral.lifetimeRewarded?'הטבה חד־פעמית כבר הוענקה':'הטבה טרם הוענקה')+(referral.awardStatus==='recorded'?' · הפניה שנרשמה לרוכש: '+referral.awardAmount+' ₪':''));
      else if(referral?.status==='invalid')line('× רשומת זיכוי אינה תקינה');
      else line('○ נתוני זיכוי לא אומתו');
      const l=data.ledger;
      const ledgerLabels:Record<string,string>={matched:'✓ רישומי תשלום והחזר תואמים לסכומים השמורים',mismatch:'× קיימת אי התאמה ברישומי תשלום',partial:'○ מעל 20 רישומים — נדרש ייצוא מלא',changed:'○ הנתונים השתנו במהלך הבדיקה — יש לרענן',invalidSequence:'× רצף רישומים לא תקין',noMembership:'○ אין מנוי לבדיקה'};
      line(ledgerLabels[l?.status]||'○ מצב התאמה לא אומת');
      if(l?.status==='matched')line('תשלומי בדיקה: '+(l.paidAgorot/100).toFixed(2)+' ₪ · החזרים: '+(l.refundedAgorot/100).toFixed(2)+' ₪ · '+l.total+' רישומים');
      line('קריאה בלבד, ללא שינוי נתונים. היתרה החשבונאית אינה בהכרח היתרה הזמינה בעת הקפאה או סיום. נדרשת השוואה לחשבון הלקוח.');
    }catch(err){
      const e=err as {message?:string;response?:{status?:number}};
      const code=e?.response?.status;
      const detail=code===401||code===403?'יש לרענן ולהתחבר כמנהל':code===400?'השרת דחה את מזהה החשבון':code===409?'החשבון אינו בסביבת בדיקה':code===404?'נתיב האבחון לא נמצא':e?.message==='timeout'?'השרת לא השיב בזמן':e?.message==='Invalid diagnostic'?'מבנה תשובת השרת לא תואם':code?'שגיאת שרת '+code:'שגיאת תקשורת או תגובה לא תקינה';
      acceptanceBox.textContent='אבחון החשבון לא אומת · '+detail+'. אין שינוי בנתונים.';
    }
    finally{clearTimeout(timer);}
  });

  const participantAdd=button('צירוף משתתף לפיילוט בדיקה',async()=>{
    const customerId=participantId.value.trim(),frequency=participantFrequency.value;
    if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(customerId)){status.textContent='יש להזין מזהה חשבון תקין';return;}
    if(!confirm('לצרף חשבון בדיקה זה ל-30 ימים? אין חיוב אמיתי.'))return;
    const {data}=await api.post('/api/admin/pilot/participants',{customerId,frequency});
    status.textContent=(data.existing?'החשבון כבר משתתף':'משתתף בדיקה צורף')+' · עד '+new Date(data.endAt).toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem'});participantId.value='';
  });
  const pilotLists=new Map<string,{refresh:HTMLButtonElement;more:HTMLButtonElement;list:HTMLElement}>();
  for(const [label,path] of [['משתתפי פיילוט','participants'],['משובים ותקלות','feedback']]){
    let cursor:string|undefined;
    const pilotList=document.createElement('div');pilotList.dataset.pilotList=path;
    const frequencies:Record<string,string>={weekly:'כל שבוע',biweekly:'כל שבועיים',threeWeeks:'כל שלושה שבועות',monthly:'כל חודש',nonMember:'ללא מנוי'};
    const localDate=(v:string)=>new Date(v).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'});
    async function fetchPage(reset:boolean){
      if(!reset&&!cursor){status.textContent='אין עמוד נוסף';return;}
      if(reset)pilotList.textContent='טוען '+label+' מהשרת…';
      try{
      const {data}=await api.get('/api/admin/pilot/'+path,{params:!reset&&cursor?{cursor}:{}});
      if(data.mode!=='test'||!Array.isArray(data.items))throw Error('Invalid response');
      if(reset)pilotList.replaceChildren();
      for(const item of data.items){
        if(item.mode!=='test')continue;
        const card=document.createElement('section');card.className='panel';card.dataset.feedbackKind=item.kind||'';
        const line=(text:string)=>{const p=document.createElement('p');p.textContent=text;card.append(p);};
        if(path==='participants'){
          const current=Date.parse(item.startAt)<=Date.now()&&Date.parse(item.endAt)>Date.now();
          const title=document.createElement('h3');title.textContent=!current?'תקופת ניסיון הסתיימה':item.status==='suspended'?'גישה מושהית':'משתתף פעיל';card.append(title);
          line('מזהה: '+item.id);
          line('תדירות: '+(frequencies[item.frequency]||'לא הוגדרה'));
          line('התחלה: '+localDate(item.startAt)+' · סיום: '+localDate(item.endAt));
          if(item.accessReason)line('שינוי גישה אחרון: '+item.accessReason);
          if(current&&['active','suspended'].includes(item.status)&&item.id!==user.userId){
            const control=document.createElement('button');
            const next=item.status==='active'?'suspended':'active';
            control.textContent=next==='suspended'?'השהיית גישה':'חידוש גישה';
            control.onclick=async()=>{
              const reason=prompt('סיבת שינוי הגישה')?.trim();if(!reason)return;
              if(!confirm('לשנות את הגישה לפיילוט? תאריך הסיום והמנוי לא ישתנו.'))return;
              control.disabled=true;
              try{
                await api.post('/api/admin/pilot/participants/'+encodeURIComponent(item.id)+'/access',{status:next,reason,expectedStatus:item.status,expectedEndAt:item.endAt});
                await fetchPage(true);status.textContent='גישה לפיילוט עודכנה ללא שינוי במנוי.';
              }catch{status.textContent='שינוי הגישה לא אומת; יש לרענן את הרשימה.';}
              finally{control.disabled=false;}
            };
            card.append(control);
          }
        }else{
          line((item.kind==='bug'?'תקלה':'משוב')+' · '+(item.status==='open'?'פתוח':'טופל'));
          line(item.message||'');
          if(item.rating!=null)line('דירוג: '+item.rating+'/5');
          line('נשלח: '+localDate(item.createdAt)+' · אסמכתא: '+item.id);
          if(item.status==='open'){
            const resolve=document.createElement('button');resolve.textContent='סימון כטופל';
            resolve.onclick=async()=>{
              const note=prompt('תיעוד הפתרון')?.trim();if(!note)return;
              resolve.disabled=true;
              try{await api.post('/api/admin/pilot/feedback/'+encodeURIComponent(item.id)+'/resolve',{note});await fetchPage(true);status.textContent='הדיווח סומן כטופל.';}
              catch{status.textContent='סגירת הדיווח לא אומתה.';}finally{resolve.disabled=false;}
            };card.append(resolve);
          }
        }
        pilotList.append(card);
      }
      if(!pilotList.children.length)pilotList.textContent='אין רשומות בדיקה להצגה';
      cursor=data.nextToken;
      status.textContent=label+' · '+pilotList.childElementCount+' רשומות מוצגות · '+new Date().toLocaleTimeString('he-IL',{timeZone:'Asia/Jerusalem'});
      }catch(e:any){if(reset)pilotList.textContent='טעינת '+label+' לא אומתה'+(Number.isInteger(e?.response?.status)?' ('+e.response.status+')':'')+'. ניתן לנסות שוב.';throw e;}
    }
    const refreshList=button('טעינת '+label,async()=>{await fetchPage(true);});refreshList.dataset.pilotRefresh=path;
    const moreList=button('עוד '+label,async()=>{await fetchPage(false);});
    panel.append(pilotList);
    pilotLists.set(path,{refresh:refreshList,more:moreList,list:pilotList});
  }
  groupAnchor=groupSince(groupAnchor,'סקירה, פיילוט, בקשות וייצוא');
  const editor=document.createElement('form');editor.className='panel';editor.id='owner-content-editor';
  const editorTitle=document.createElement('h3');editorTitle.textContent='יצירת תוכן והטבות';editor.append(editorTitle);
  const kindLabel=document.createElement('label');kindLabel.textContent='סוג תוכן';
  const draftKind=document.createElement('select');
  for(const [value,label] of [['prices','מחירים'],['benefit','הטבה אישית'],['message','הודעה'],['business','פרטי עסק'],['serviceConfig','שירותים ותזכורות']])draftKind.add(new Option(label,value));
  kindLabel.append(draftKind);editor.append(kindLabel);
  const fieldsBox=document.createElement('div');editor.append(fieldsBox);
  const feedback=document.createElement('p');feedback.setAttribute('role','status');
  const submit=document.createElement('button');submit.type='submit';submit.textContent='שמירת טיוטה';
  const cancelEdit=document.createElement('button');cancelEdit.type='button';cancelEdit.textContent='ביטול עריכה';cancelEdit.hidden=true;
  editor.append(submit,cancelEdit,feedback);panel.append(editor);
  let editing:any=null;let pending:{signature:string;id:string}|null=null;let editorDirty=false;let editorKind='prices';
  let settingsSnapshot:any=null,settingsLoading=false,editorSaving=false;
  editor.addEventListener('input',()=>{editorDirty=true;editor.dataset.unsaved='true';});
  const localDate=(value:string)=>{const time=new Date(value);return new Date(time.getTime()-time.getTimezoneOffset()*60000).toISOString().slice(0,16);};
  function attachCustomerPicker(input:HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement){
    const wrapper=input.parentElement!;const choose=document.createElement('select');choose.setAttribute('aria-label','בחירת לקוח');choose.add(new Option('בחר לקוח מהשרת',''));wrapper.insertBefore(choose,input);
    const more=ownerText('button','טען לקוחות');more.type='button';wrapper.append(more);
    let token:string|undefined,loaded=false;
    more.onclick=async()=>{
      more.disabled=true;
      try{
        const {data}=await api.get('/api/admin/customers',{params:loaded&&token?{cursor:token}:{}});
        if(data.mode!=='test')throw Error('Unverified customers');
        if(!loaded)choose.replaceChildren(new Option('בחר לקוח מהשרת',''));
        for(const p of data.items||[]){if(p.mode==='test'&&!Array.from(choose.options).some(o=>o.value===p.id))choose.add(new Option((p.firstName&&p.lastName?p.firstName+' '+p.lastName:p.alias||'לקוח בדיקה'),p.id));}
        token=data.nextToken;loaded=true;choose.value=input.value;more.textContent=token?'טען לקוחות נוספים':'רענן לקוחות';if(!token)loaded=false;
      }catch{feedback.textContent='טעינת לקוחות לא אומתה.';}finally{more.disabled=false;}
    };
    choose.onchange=()=>{if(choose.value){input.value=choose.value;input.dispatchEvent(new Event('input',{bubbles:true}));}};
    // The existing UUID field remains available for direct selection and exact retry.
  }
  function buildFields(values:Record<string,any>={}){
    fieldsBox.replaceChildren();
    const field=(name:string,label:string,type:string,initial:any='',options?:string[][])=>{
      const wrapper=document.createElement('label');wrapper.textContent=label;
      const input=options?document.createElement('select'):type==='textarea'?document.createElement('textarea'):document.createElement('input');
      if(input instanceof HTMLSelectElement){for(const [v,l] of options||[])input.add(new Option(l,v));}
      else if(input instanceof HTMLInputElement){input.type=type;if(type==='number'){input.min='0';input.step='0.01';}}
      input.name=name;input.required=true;input.value=String(values[name]??initial);wrapper.append(input);fieldsBox.append(wrapper);return input;
    };
    const kind=draftKind.value;
    if(kind==='prices'){field('basic','מחיר BASIC','number',settingsSnapshot?.prices?.BASIC??'');field('plus','מחיר PLUS','number',settingsSnapshot?.prices?.PLUS??'');field('vip','מחיר VIP','number',settingsSnapshot?.prices?.VIP??'');field('beard','תוספת זקן במנוי רגיל','number',settingsSnapshot?.beard??20);}
    else if(kind==='benefit'){
      const customer=field('customerId','מזהה חשבון לקוח','text');attachCustomerPicker(customer);field('benefitType','סוג הטבה','select','oneOff',[['oneOff','הנחה חד פעמית'],['recurring','הנחה קבועה'],['gift','תספורות מתנה']]);field('value','סכום בשקלים או מספר תספורות','number');const why=field('reason','סיבת ההטבה','textarea');why.maxLength=500;
    }else if(kind==='message'){
      const audience=field('audience','קהל יעד','select','all',[['all','כל משתתפי הפיילוט'],['BASIC','BASIC'],['PLUS','PLUS'],['VIP','VIP'],['FLEX','FLEX'],['individual','לקוח מסוים']]);
      const customer=field('customerId','מזהה חשבון לקוח','text');attachCustomerPicker(customer);
      const update=()=>{customer.required=audience.value==='individual';customer.parentElement!.hidden=!customer.required;};audience.onchange=update;update();
      const title=field('title','כותרת ההודעה','text','הודעה מהמועדון');title.maxLength=80;
      const msg=field('message','תוכן ההודעה','textarea');msg.maxLength=1000;
      const preview=ownerText('section','','ff-owner-record');const h=ownerText('strong','הודעה מהמועדון'),p=ownerText('p','תצוגה מקדימה של ההודעה');preview.append(h,p);fieldsBox.append(preview);const draw=()=>{h.textContent=title.value;p.textContent=msg.value;};title.addEventListener('input',draw);msg.addEventListener('input',draw);draw();
      field('startAt','תחילת פרסום (שעון המכשיר)','datetime-local',localDate(new Date().toISOString()));
      field('endAt','תפוגה (שעון המכשיר)','datetime-local',localDate(new Date(Date.now()+86400000).toISOString()));
    }else if(kind==='serviceConfig'){
      const current=settingsSnapshot?.services||{};
      for(const [k,l] of [['haircut','תספורת'],['soldier','תספורת חייל'],['scissors','תספורת מספריים'],['beardService','זקן'],['haircutBeard','תספורת וזקן']])field(k,l+' ₪','number',current[k]??'');
      field('bookingLink','קישור Calmark','url',current.bookingLink||'https://calmark.io/p/KBpyX');
      for(const [k,l] of [['renewal7d','חידוש · 7 ימים לפני'],['renewal1d','חידוש · יום לפני'],['appointment24h','תור פנימי · 24 שעות לפני'],['appointment2h','תור פנימי · שעתיים לפני']]){
        const input=field(k,l,'select',String(current[k]??true),[['true','מופעל'],['false','כבוי']]);input.dataset.boolean='true';
      }
      fieldsBox.append(ownerText('p','מחירון שירותים מוצג בנפרד ממנויים. תזכורות בתוך האפליקציה בלבד; תזכורות לתור מבוססות על סדרה פנימית מאומתת, לא על Calmark.','ff-owner-note'));
    }else{const current=settingsSnapshot?.settings||{};field('name','שם העסק','text',current.name||'FARBER FAMILY');field('address','כתובת','text',current.address||'');field('hours','שעות פעילות','textarea',current.hours||'');field('supportHours','שעות מענה','textarea',current.supportHours||'');field('phone','טלפון לבדיקה','tel',current.phone||'');field('whatsapp','וואטסאפ לבדיקה','tel',current.whatsapp||'');}
    submit.disabled=editorSaving||(['prices','business','serviceConfig'].includes(kind)&&!settingsSnapshot);
  }
  function resetEditor(){editing=null;pending=null;editorDirty=false;editor.dataset.unsaved='false';draftKind.disabled=false;editorTitle.textContent='יצירת תוכן והטבות';submit.textContent='שמירת טיוטה';cancelEdit.hidden=true;feedback.textContent='';editorKind=draftKind.value;buildFields();}
  function switchEditor(kind:string){
    if(kind===editorKind)return true;
    if(pending||editorSaving){draftKind.value=editorKind;feedback.textContent='יש להשלים או לאמת את השמירה הקודמת לפני החלפת סוג.';return false;}
    if((editing||editorDirty)&&!confirm('להחליף סוג תוכן ולוותר על השינויים שלא נשמרו?')){draftKind.value=editorKind;return false;}
    draftKind.value=kind;resetEditor();return true;
  }
  draftKind.onchange=()=>{if(switchEditor(draftKind.value)&&['prices','business','serviceConfig'].includes(draftKind.value))void refreshSettings();};
  cancelEdit.onclick=()=>{if(pending){feedback.textContent='יש לאמת את הפעולה הממתינה באמצעות שמירה חוזרת עם אותם פרטים.';return;}resetEditor();};
  buildFields();
  async function refreshSettings(){
    if(settingsLoading)return;
    settingsLoading=true;
    try{
      const {data}=await api.get('/api/admin/owner-settings-preview');
      if(data.mode!=='test'||data.partial||!['BASIC','PLUS','VIP'].every(k=>Number.isFinite(data.prices?.[k])))throw Error('Unverified settings');
      settingsSnapshot=data;
      if(['prices','business','serviceConfig'].includes(editorKind)&&!editorDirty&&!editing&&!pending)buildFields();
      settingsInfo.textContent='מחירון שרת: BASIC '+data.prices.BASIC+' ₪ · PLUS '+data.prices.PLUS+' ₪ · VIP '+data.prices.VIP+' ₪'+(data.settings?' · פרטי עסק מפורסמים נטענו':' · אין פרטי עסק מפורסמים.');
      if(data.beard===null)settingsInfo.textContent+=' תוספת זקן במנוי רגיל: ברירת המחדל בטופס (20 ₪); אין מחיר מתוזמן מאומת. תוספת FLEX: 30 ₪.';
      if(['prices','business','serviceConfig'].includes(editorKind))submit.disabled=editorSaving;
    }catch{settingsSnapshot=null;settingsInfo.textContent='לא ניתן לאמת מחירון ופרטי עסק; עריכת הגדרות חסומה עד לרענון.';if(['prices','business','serviceConfig'].includes(editorKind))submit.disabled=true;}
    finally{settingsLoading=false;}
  }
  function openCustomerEditor(id:string,kind:'benefit'|'message'){
    if(pending||editorSaving){feedback.textContent='יש לאמת את השמירה הממתינה לפני פתיחת טופס נוסף.';openOwnerSection('business');contentTabs?.choose('create');return;}
    if((editing||editorDirty)&&!confirm('לעזוב את הטופס הנוכחי ולפתוח טופס חדש ללקוח?'))return;
    draftKind.value=kind;resetEditor();
    buildFields(kind==='message'?{customerId:id,audience:'individual'}:{customerId:id});editorDirty=true;editor.dataset.unsaved='true';
    openOwnerSection('business',false);contentTabs?.choose('create');
    editor.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
  }
  function editMessage(item:any){
    if(pending||editorSaving){feedback.textContent='יש לאמת את השמירה הקודמת.';contentTabs?.choose('create');return;}
    if((editing||editorDirty)&&!confirm('לפתוח הודעה אחרת ולוותר על עריכה שלא נשמרה?'))return;
    contentTabs?.choose('create');editing=item;pending=null;editor.dataset.unsaved='true';editorKind='message';draftKind.value='message';draftKind.disabled=true;editorTitle.textContent='עריכת הודעה';submit.textContent='שמירת השינויים';cancelEdit.hidden=false;
    buildFields({...item,startAt:localDate(item.startAt),endAt:localDate(item.endAt)});feedback.textContent='בהודעה מפורסמת השינוי יופיע ללקוחות לאחר שמירה.';editor.scrollIntoView({block:'start',behavior:'smooth'});
  }
  editor.onsubmit=async(e)=>{
    e.preventDefault();if(submit.disabled||editorSaving)return;editorSaving=true;editor.dataset.unsaved='true';submit.disabled=true;feedback.textContent='';
    try{
      const kind=draftKind.value,fields:Record<string,unknown>={};
      for(const input of fieldsBox.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('input,select,textarea')){
        if(!input.name||(input.name==='customerId'&&!input.required))continue;
        fields[input.name]=input.dataset.boolean==='true'?input.value==='true':input instanceof HTMLInputElement&&input.type==='number'?Number(input.value):input instanceof HTMLInputElement&&input.type==='datetime-local'?new Date(input.value).toISOString():input.value.trim();
      }
      if(editing){
        if(editing.status==='published'&&!confirm('לעדכן הודעה מפורסמת בסביבת הבדיקה?'))return;
        await api.post('/api/admin/business-drafts/'+encodeURIComponent(editing.id)+'/edit-message',{...fields,expectedStatus:editing.status,expectedUpdatedAt:editing.updatedAt??null});
      }else{
        const signature=JSON.stringify({kind,...fields});
        if(pending&&pending.signature!==signature){feedback.textContent='פרטי הבקשה הקודמת שונים. יש לשחזר את הערכים ולאמת את אותה בקשה לפני יצירת טיוטה נוספת.';return;}
        if(!pending){
          const summary=Object.entries(fields).map(([k,v])=>({customerId:'לקוח',benefitType:'סוג הטבה',value:'ערך',audience:'קהל',message:'תוכן',startAt:'התחלה',endAt:'תפוגה',basic:'BASIC',plus:'PLUS',vip:'VIP',beard:'זקן',name:'שם',address:'כתובת',hours:'שעות פעילות',supportHours:'שעות מענה',phone:'טלפון',whatsapp:'וואטסאפ'} as Record<string,string>)[k]+': '+String(v)).join('\n');
          const previous=kind==='prices'&&settingsSnapshot?'\nמחירון קודם: BASIC '+settingsSnapshot.prices.BASIC+' · PLUS '+settingsSnapshot.prices.PLUS+' · VIP '+settingsSnapshot.prices.VIP+'\n':'';
          if(!confirm('אישור טיוטת בדיקה — ללא חיוב או שליחה חיצונית\n'+previous+summary))return;
          pending={signature,id:newRequestId()};
        }
        await api.post('/api/admin/business-drafts',{requestId:pending.id,kind,...fields});
      }
      resetEditor();feedback.textContent='נשמר בשרת בהצלחה. לא נשלחה הודעה חיצונית.';
      try{await loadDrafts(true);}catch{feedback.textContent+=' · טעינת ההיסטוריה לא אומתה.';}
    }catch(e:any){if([400,404].includes(e?.response?.status))pending=null;feedback.textContent=e?.response?.data?.error||'השמירה לא אומתה. יש לבדוק את הנתונים ולנסות שוב.';}
    finally{editorSaving=false;submit.disabled=['prices','business','serviceConfig'].includes(editorKind)&&!settingsSnapshot;}
  };
  const drafts=document.createElement('div');
  const contentFilter=document.createElement('select');contentFilter.setAttribute('aria-label','סינון היסטוריית תוכן');
  for(const [v,l] of [['all','כל התוכן'],['benefit','הטבות'],['message','הודעות'],['prices','מחירים'],['business','פרטי עסק'],['serviceConfig','שירותים ותזכורות']])contentFilter.add(new Option(l,v));
  const draftNote=ownerText('p','היסטוריית טיוטות ופעולות שנשמרו בשרת; טען כדי להציג.','ff-owner-note');
  panel.append(contentFilter,draftNote,drafts);
  function filterDrafts(){for(const c of drafts.querySelectorAll<HTMLElement>('[data-draft-kind]'))c.hidden=contentFilter.value!=='all'&&c.dataset.draftKind!==contentFilter.value;}
  contentFilter.onchange=filterDrafts;
  let draftCursor:string|undefined;
  async function loadDrafts(reset:boolean){
    if(!reset&&!draftCursor)return;
    const {data}=await api.get('/api/admin/business-drafts',{params:!reset&&draftCursor?{cursor:draftCursor}:{}});
    if(reset)drafts.replaceChildren();
    for(const item of data.items){
      if(item.mode!=='test')continue;
      const card=document.createElement('section');card.className='panel';card.dataset.draftKind=item.kind;card.dataset.draftAt=item.updatedAt||item.publishedAt||item.createdAt||'';
      const line=(s:string)=>{const p=document.createElement('p');p.textContent=s;card.append(p);};
      const types:Record<string,string>={message:'הודעה',business:'פרטי עסק',benefit:'הטבה אישית',prices:'עדכון מחירים',serviceConfig:'שירותים ותזכורות'};
      const states:Record<string,string>={draft:'טיוטה',published:'מפורסם',hidden:'מוסתר',active:'פעיל',scheduled:'מתוזמן',consumed:'מומש',revoked:'בוטל'};
      const title=document.createElement('h3');title.textContent=(types[item.kind]||'תוכן')+' · '+(states[item.status]||item.status);card.append(title);
      const fmt=(v:string)=>new Date(v).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'});
      if(item.kind==='message'){
        if(item.title)line(item.title);line(item.message);line('קהל: '+({all:'כל המשתתפים',individual:'לקוח אישי',BASIC:'BASIC',PLUS:'PLUS',VIP:'VIP',FLEX:'FLEX'} as Record<string,string>)[item.audience]);
        if(item.customerId)line('לקוח: '+(item.customerName||'חשבון בדיקה')+' · '+String(item.customerId).slice(-8));
        line('מתחיל: '+fmt(item.startAt)+' · מסתיים: '+fmt(item.endAt));
      }else if(item.kind==='benefit'){
        line('לקוח: '+(item.customerName||'חשבון בדיקה')+' · '+String(item.customerId).slice(-8));if(item.reason)line('סיבה: '+item.reason);
        line(item.benefitType==='gift'?'מתנת תספורות: '+item.value:(item.benefitType==='oneOff'?'הנחה חד פעמית: ':'הנחה קבועה: ')+item.value+' ₪ · ברכישה או בחידוש בדיקה');
      }else if(item.kind==='prices'){
        line('BASIC '+item.basic+' ₪ · PLUS '+item.plus+' ₪ · VIP '+item.vip+' ₪');
        line('זקן '+item.beard+' ₪');if(item.effectiveAt)line('תחולה: '+fmt(item.effectiveAt));
      }else if(item.kind==='serviceConfig'){
        line('תספורת '+item.haircut+' ₪ · חייל '+item.soldier+' ₪ · מספריים '+item.scissors+' ₪');line('זקן '+item.beardService+' ₪ · משולב '+item.haircutBeard+' ₪');line('קישור: '+item.bookingLink);line('תזכורות חידוש: '+(item.renewal7d?'7 ימים ':'')+(item.renewal1d?'יום אחד':'')+' · תורים: '+(item.appointment24h?'24 שעות ':'')+(item.appointment2h?'שעתיים':''));
      }else if(item.kind==='business'){
        line(item.name+' · '+item.address);line('פעילות: '+item.hours);line('מענה: '+item.supportHours);
      }
      line('אסמכתא: '+item.id);
      const act=(label:string,action:string,payload:()=>Record<string,unknown>|null=()=>({}))=>{
        const btn=document.createElement('button');btn.textContent=label;
        btn.onclick=async()=>{
          const body=payload();if(!body||!confirm(label+' בסביבת בדיקה בלבד?'))return;
          btn.disabled=true;
          try{const {data}=await api.post('/api/admin/business-drafts/'+encodeURIComponent(item.id)+'/'+action,body);await loadDrafts(true);status.textContent=data.pushState==='sent'?'ההודעה פורסמה והועברה לשירות PUSH; יש לאמת קבלה במכשיר.':data.pushState==='unresolved'?'ההודעה פורסמה; תוצאת PUSH אינה ודאית, לא תישלח כפילות אוטומטית.':data.pushState==='not-delivered'?'ההודעה פורסמה באפליקציה; לא נמסרה התראה ליעד רשום.':'הפעולה נשמרה בשרת; ללא חיוב אמיתי או הודעה חיצונית.';}
          catch(e:any){status.textContent=e?.response?.data?.error||'הפעולה לא אומתה. יש לרענן את הרשימה.';}
          finally{btn.disabled=false;}
        };card.append(btn);
      };
      if(item.kind==='message'&&['draft','published','hidden'].includes(item.status)){
        const edit=document.createElement('button');edit.textContent='עריכת הודעה';edit.onclick=()=>editMessage(item);card.append(edit);
      }
      if(['business','message','serviceConfig'].includes(item.kind)){
        if(['draft','hidden'].includes(item.status))act(item.status==='hidden'?'פרסום מחדש':'פרסום','publish');
        if(item.status==='published')act('הסתרה','hide');
      }
      if(item.kind==='benefit'&&item.status==='draft')act('הפעלת הטבה','activate-benefit');
      if(item.kind==='benefit'&&item.status==='active'&&['oneOff','recurring'].includes(item.benefitType))
        act('ביטול הנחה עתידית','deactivate-benefit',()=>{
          const reason=prompt('סיבת הביטול')?.trim();return reason?{reason}:null;
        });
      if(item.kind==='prices'&&item.status==='draft')act('תזמון מחיר','schedule-prices',()=>{
        const raw=prompt('תאריך ושעת תחולה ISO, לפחות 30 יום מראש');return raw?{effectiveAt:raw}:null;
      });
      drafts.append(card);
    }
    draftCursor=data.nextToken;
    for(const card of Array.from(drafts.children).sort((a,b)=>String((b as HTMLElement).dataset.draftAt).localeCompare(String((a as HTMLElement).dataset.draftAt))))drafts.append(card);
    draftNote.textContent=drafts.childElementCount+' רשומות טעונות · מהחדש לישן'+(draftCursor?' · קיימים עמודים נוספים':'')+' · לא יומן ביקורת מלא.';
    filterDrafts();
  }
  button('תזמון הודעת מחיר לבדיקה',async()=>{
    const id=prompt('מזהה טיוטת מחיר');if(!id)return;
    const date=prompt('מועד תחולה ISO, לפחות 30 יום מראש');if(!date)return;
    const {data}=await api.post('/api/admin/business-drafts/'+encodeURIComponent(id)+'/schedule-prices',{effectiveAt:date});
    status.textContent='הודעת מחיר פנימית תוזמנה ל־'+data.effectiveAt+'; לא נשלחה הודעה חיצונית ולא שונה חיוב';
  });
  button('טעינת טיוטות ניהול',async()=>{await loadDrafts(true);});
  button('טיוטות ניהול נוספות',async()=>{await loadDrafts(false);});
  groupAnchor=groupSince(groupAnchor,'מחירים, הטבות, הודעות ופרטי עסק');
  const bookingList = document.createElement('div');
  panel.append(bookingList);
  let bookingCursor: string | undefined;
  let bookingRows:any[]=[],absenceRows:any[]=[];
  let absenceVerified=false,bookingVerified=false,calendarBusy=false;
  let bookingState='טרם נטען',absenceState='טרם נטען';
  let calendarDate=jerusalemDay(new Date());
  const calendar=ownerText('div','','ff-owner-calendar');
  const calendarNote=ownerText('p','מופעים פנימיים של סדרות מאושרות בלבד. אין זמינות Calmark מאומתת; לא ניתן לקבוע מכאן תור חיצוני.','ff-owner-note');
  const calendarNav=ownerText('div','','ff-owner-week-nav');
  const calendarHeading=ownerText('strong','');
  const calendarList=document.createElement('div');
  calendarNav.append(ownerAction('‹ שבוע קודם',()=>{calendarDate=shiftDay(calendarDate,-7);renderCalendar();}),calendarHeading,ownerAction('שבוע הבא ›',()=>{calendarDate=shiftDay(calendarDate,7);renderCalendar();}));
  const refreshCalendarButton=ownerAction('רענון סדרות והיעדרויות מהשרת',()=>{void refreshCalendar();});
  const calmarkLink=document.createElement('a');calmarkLink.className='gold';calmarkLink.href='https://calmark.io/p/KBpyX';calmarkLink.target='_blank';calmarkLink.rel='noopener';calmarkLink.textContent='פתיחת יומן Calmark לקביעת תור';
  calendar.append(calmarkLink,calendarNote,calendarNav,ownerAction('היום',()=>{calendarDate=jerusalemDay(new Date());renderCalendar();}),refreshCalendarButton,calendarList);
  function calendarError(e:any){
    const code=e?.response?.status??e?.status;
    const detail=e?.response?.data?.error;
    const safe=typeof detail==='string'&&/^(fixed-requests|absences): (AppDatabase[A-Za-z]+|unexpected)$/.test(detail)?' · '+detail:'';
    return 'לא אומת'+(Number.isInteger(code)?' ('+code+')':'')+safe;
  }
  function updateCalendarNote(){
    calendarNote.textContent='סדרות: '+bookingState+' · היעדרויות: '+absenceState+' · אין זמינות Calmark מאומתת.';
  }
  async function refreshCalendar(){
    if(calendarBusy)return;
    calendarBusy=true;refreshCalendarButton.disabled=true;refreshCalendarButton.textContent='טוען מהשרת…';
    status.textContent='';bookingVerified=false;absenceVerified=false;bookingState=absenceState='טוען…';updateCalendarNote();renderCalendar();
    try{
      try{await loadBookings(true);}catch(e){bookingState=calendarError(e);bookingVerified=false;}
      try{await loadAbsences(true);}catch(e){absenceState=calendarError(e);absenceVerified=false;}
    }finally{
      calendarBusy=false;refreshCalendarButton.disabled=false;refreshCalendarButton.textContent='רענון סדרות והיעדרויות מהשרת';
      updateCalendarNote();renderCalendar();
    }
  }
  function renderCalendar(){
    calendarHeading.textContent=calendarDate.split('-').reverse().join('/')+' — '+shiftDay(calendarDate,6).split('-').reverse().join('/');
    calendarList.replaceChildren();
    for(let i=0;i<7;i++){
      const date=shiftDay(calendarDate,i);
      const card=ownerText('div','','ff-owner-record');card.append(ownerText('strong',new Date(date+'T12:00:00Z').toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem',weekday:'long',day:'numeric',month:'numeric'})));
      const rows=bookingRows.filter(r=>r.status==='approved').flatMap(r=>(r.occurrences||[]).filter((o:any)=>Number.isFinite(Date.parse(o.at))&&jerusalemDay(new Date(o.at))===date).map((o:any)=>({r,o}))).sort((a,b)=>Date.parse(a.o.at)-Date.parse(b.o.at));
      const blocked=absenceRows.some(a=>a.status==='published'&&a.startDate<=date&&a.endDate>=date);
      if(blocked)card.append(ownerText('p','יום היעדרות שפורסם · נדרש תיאום מחדש','ff-owner-note'));
      for(const {r,o} of rows){
        card.append(ownerText('p',new Date(o.at).toLocaleTimeString('he-IL',{timeZone:'Asia/Jerusalem',hour:'2-digit',minute:'2-digit'})+' · '+(r.customerName||'חשבון בדיקה '+String(r.customerId).slice(-8))+(o.moved?' · שונה':'')+(blocked?' · לטיפול':o.manualVerified?' · אומת ידנית':' · ממתין לאימות')));
        if(blocked)card.append(ownerAction('מעבר לסדרה לתיאום מחדש',()=>{appointmentTabs?.choose('fixed');const entry=bookingList.querySelector<HTMLElement>('[data-series-id="'+r.id+'"]');entry?.scrollIntoView({block:'start'});entry?.querySelector<HTMLDetailsElement>('[data-reschedule]')?.setAttribute('open','');}));
      }
      if(!absenceVerified)card.append(ownerText('p','מידע על היעדרויות טרם אומת במלואו','ff-owner-calendar-meta'));
      if(!bookingVerified)card.append(ownerText('p','מידע על סדרות טרם אומת במלואו','ff-owner-calendar-meta'));
      else if(!rows.length)card.append(ownerText('p','אין מופעים פנימיים ברשומות שנטענו','ff-owner-calendar-meta'));
      calendarList.append(card);
    }
  }
  renderCalendar();
  async function loadBookings(reset: boolean) {
    if (!reset && !bookingCursor) return;
    const {data} = await api.get('/api/admin/fixed-requests',{params:!reset&&bookingCursor?{cursor:bookingCursor}:{}});
    if(data.mode!=='test'||!Array.isArray(data.items))throw Error('Unexpected mode');
    if (reset){bookingList.replaceChildren();bookingRows=[];}
    bookingRows.push(...data.items);
    for (const item of data.items) {
      const entry = document.createElement('section');entry.className='panel';entry.dataset.seriesId=item.id;
      const customer=document.createElement('small');customer.textContent='לקוח: '+(item.customerName||'חשבון בדיקה')+' · '+String(item.customerId).slice(-8);customer.style.overflowWrap='anywhere';entry.append(customer);
      const line = document.createElement('p');
      line.textContent = calendarDateTime(item.firstAt)+' · '+frequencyLabel(item.weeks)+' · '+calendarStatus(item.status);
      entry.append(line);
      if(item.status==='holding'&&item.holdUntil){const note=document.createElement('p');note.textContent='החזקה פנימית עד '+new Date(item.holdUntil).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'});entry.append(note);}
      if(item.status==='pending') for(const decision of ['approved','rejected']) {
        const control=document.createElement('button');
        control.textContent=decision==='approved'?'אישור פנימי בלבד':'דחייה';
        control.onclick=async()=>{
          if(!confirm('פעולת בדיקה בלבד, ללא שריון אמיתי. להמשיך?'))return;
          control.disabled=true;status.textContent='מעדכן בקשה…';
          try {const {data}=await api.post('/api/admin/fixed-requests/'+encodeURIComponent(item.id)+'/decision',{decision});if(data.mode!=='test'||data.status!==decision||data.externalBooking!==false)throw Error('Unverified');await loadBookings(true);status.textContent=(decision==='approved'?'הסדרה אושרה פנימית':'הבקשה נדחתה')+' · ללא שינוי ב-Calmark';}
          catch {status.textContent='עדכון הבקשה נכשל';}
          finally {control.disabled=false;}
        };
        entry.append(control);
      }
      if(item.status==='approved'){
        const count=document.createElement('p');count.textContent='אי הגעות: '+(item.noShows||0)+'/2';entry.append(count);
        const occurrences=document.createElement('details');const summary=document.createElement('summary');summary.textContent='מופעים פנימיים ל-90 יום';occurrences.append(summary);
        const info=document.createElement('p');info.textContent='אמת כל מופע רק לאחר שבדקת שהוא קיים ביומן Calmark. אין כאן שריון או שינוי ביומן.';occurrences.append(info);
        for(const o of item.occurrences||[]){
          const p=document.createElement('p');p.textContent=calendarDateTime(o.at)+(o.moved?' · שונה':'')+' · '+(o.needsRecoordination?'נדרש תיאום מחדש':o.manualVerified?'אומת ידנית':'ממתין לאימות');occurrences.append(p);
          const verify=document.createElement('button');verify.type='button';verify.textContent=o.manualVerified?'בטל סימון אימות':'אמת מול Calmark';verify.disabled=!!o.needsRecoordination;
          verify.onclick=async()=>{
            const confirmed=!o.manualVerified;
            if(!confirm(confirmed?'בדקת שהתור קיים ביומן Calmark במועד הזה? נשמר רק סימון פנימי.':'לבטל את האימות הפנימי? לא יימחק תור מהיומן.'))return;
            verify.disabled=true;status.textContent='מעדכן אימות…';
            try{
              const {data}=await api.post('/api/admin/fixed-requests/'+encodeURIComponent(item.id)+'/manual-check',{occurrenceAt:o.at,confirmed,expectedRevision:item.revision});
              if(data.mode!=='test'||data.manualVerified!==confirmed||data.calendarSynced!==false)throw Error('Unverified');
              await loadBookings(true);status.textContent=confirmed?'אימות ידני נשמר · ללא שינוי ב-Calmark':'אימות ידני בוטל · ללא שינוי ב-Calmark';
            }catch(e:any){status.textContent=e?.response?.data?.error||'האימות לא אומת. יש לרענן.';}finally{verify.disabled=false;}
          };occurrences.append(verify);
        }
        if(!item.occurrences?.length)occurrences.append('אין מופעים עתידיים בטווח');entry.append(occurrences);
        const cancelBox=document.createElement('details');const cancelTitle=document.createElement('summary');cancelTitle.textContent='ביטול סדרה פנימית';cancelBox.append(cancelTitle);
        const reason=document.createElement('textarea');reason.placeholder='סיבת ביטול הסדרה';reason.maxLength=500;
        const cancel=document.createElement('button');cancel.textContent='אישור ביטול סדרה';cancel.onclick=async()=>{
          if(!reason.value.trim()||!confirm('לבטל סדרת בדיקה? אין שינוי ביומן האמיתי.'))return;
          cancel.disabled=true;status.textContent='מבטל סדרה פנימית…';try{const {data}=await api.post('/api/admin/fixed-requests/'+encodeURIComponent(item.id)+'/cancel',{reason:reason.value.trim()});if(data.mode!=='test'||data.status!=='cancelled')throw Error('Unverified');await loadBookings(true);status.textContent='הסדרה הפנימית בוטלה · ללא שינוי ב-Calmark';}catch{status.textContent='ביטול הסדרה לא אומת. יש לרענן לפני ניסיון חוזר.';}finally{cancel.disabled=false;}
        };cancelBox.append(reason,cancel);entry.append(cancelBox);
        for(const action of ['noShow','reschedule']){
          const details=document.createElement('details');if(action==='reschedule')details.dataset.reschedule='true';const title=document.createElement('summary');title.textContent=action==='noShow'?'תיעוד אי הגעה מאומתת':'שינוי מופע יחיד';details.append(title);
          const select=document.createElement('select');select.setAttribute('aria-label','בחירת מופע');
          const choices=action==='noShow'?(item.pastOccurrences||[]):(item.occurrences||[]).filter((o:any)=>!o.moved);
          select.add(new Option('בחר מופע',''));
          for(const o of choices)select.add(new Option(new Date(o.at).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'}),o.at));
          details.append(select);
          const proposed=document.createElement('input');proposed.type='datetime-local';
          if(action==='reschedule'){const label=document.createElement('label');label.textContent='מועד חלופי (שעון המכשיר)';label.append(proposed);details.append(label);}
          const control=document.createElement('button');control.textContent='שמירת הפעולה';control.disabled=!choices.length;
          if(!choices.length){const p=document.createElement('p');p.textContent='אין מופעים מתאימים בטווח הבדיקה.';details.append(p);}
          control.onclick=async()=>{
            if(!select.value||(action==='reschedule'&&!proposed.value)){status.textContent='יש לבחור מועד';return;}
            if(!confirm('תיעוד פנימי בלבד; יש לוודא ביומן החיצוני. להמשיך?'))return;
            control.disabled=true;status.textContent='שומר פעולה…';
            try{const {data}=await api.post('/api/admin/fixed-requests/'+encodeURIComponent(item.id)+'/attendance',{action,occurrenceAt:select.value,...(action==='reschedule'?{proposedAt:new Date(proposed.value).toISOString()}:{})});if(data.mode!=='test'||data.externalBooking!==false||typeof data.status!=='string')throw Error('Unverified');await loadBookings(true);status.textContent=(action==='reschedule'?'המועד החלופי נשמר; נדרש אימות מחדש':'אי־הגעה תועדה; '+calendarStatus(data.status))+' · ללא שינוי ב-Calmark';}catch(e:any){status.textContent=e?.response?.data?.error||'הפעולה לא אומתה';}finally{control.disabled=false;}
          };details.append(control);entry.append(details);
        }
      }
      bookingList.append(entry);
    }
    bookingCursor=data.nextToken;
    bookingVerified=true;bookingState=bookingRows.length+' רשומות נטענו'+(bookingCursor?' (חלקי)':'');updateCalendarNote();
    renderCalendar();
    if(!bookingList.childElementCount)bookingList.textContent='אין בקשות או סדרות ברשומות שנטענו';
  }
  button('טעינת בקשות לתורים קבועים',async()=>{await loadBookings(true);});
  button('בקשות קבועות נוספות',async()=>{await loadBookings(false);});
  const changesList=document.createElement('div');
  panel.append(changesList);
  let changeCursor:string|undefined;
  async function loadChanges(reset:boolean){
    if(!reset&&!changeCursor)return;
    if(reset)changesList.textContent='טוען בקשות מהשרת…';
    let data:any;try{({data}=await api.get('/api/admin/appointment-change-requests',{params:!reset&&changeCursor?{cursor:changeCursor}:{}}));if(data.mode!=='test'||!Array.isArray(data.items))throw Error('Unverified');}catch{if(reset)changesList.textContent='טעינת הבקשות לא אומתה. ניתן לרענן.';return;}
    if(reset)changesList.replaceChildren();
    for(const item of data.items){
      const p=document.createElement('p');
      p.textContent=(item.action==='cancel'?'ביטול':'שינוי')+' · '+calendarDateTime(item.appointmentAt)+(item.reportedLate?' · דווח כמאוחר':'')+' · '+calendarStatus(item.status);
      changesList.append(p);
      if(item.status==='pendingVerification')for(const decision of ['verified','rejected']){
        const control=document.createElement('button');control.textContent=decision==='verified'?'אימות מול היומן':'דחיית בקשה';
        control.onclick=async()=>{if(decision==='verified'&&!confirm('בדקת וטיפלת בבקשה מול יומן Calmark? האישור כאן אינו משנה את היומן.'))return;const note=prompt('הערת אימות או דחייה');if(!note?.trim())return;control.disabled=true;
          status.textContent='מעדכן בקשה…';try{const {data}=await api.post('/api/admin/appointment-change-requests/'+encodeURIComponent(item.id)+'/review',{decision,note});if(data.mode!=='test'||data.status!==decision||data.externalBooking!==false)throw Error('Unverified');await loadChanges(true);status.textContent=(decision==='verified'?'הטיפול בבקשה אומת ידנית':'הבקשה נדחתה')+' · ללא שינוי ב-Calmark';}catch{status.textContent='אימות לא נשמר';}finally{control.disabled=false;}
        };changesList.append(control);
      }
    }
    changeCursor=data.nextToken;
    if(!changesList.childElementCount)changesList.textContent='אין בקשות שינוי או ביטול ברשומות שנטענו.';
  }
  button('טעינת בקשות שינוי וביטול',async()=>{await loadChanges(true);});
  button('בקשות שינוי נוספות',async()=>{await loadChanges(false);});
  const kind=choice('סוג היעדרות',[['dayOff','יום חופש'],['vacation','חופשה'],['unexpected','היעדרות בלתי צפויה']]);
  const startDate=field('תחילת היעדרות','date');
  const endDate=field('סיום היעדרות','date');
  const absencePreview=ownerText('p','בחר סוג ותאריכים להצגת ההשפעה.','ff-owner-note');panel.append(absencePreview);
  function previewAbsence(){
    if(kind.value==='dayOff'&&startDate.value)endDate.value=startDate.value;
    endDate.disabled=kind.value==='dayOff';
    const days=(Date.parse(endDate.value+'T00:00:00Z')-Date.parse(startDate.value+'T00:00:00Z'))/86400000+1;
    absencePreview.textContent=Number.isInteger(days)&&days>0&&days<=90?(kind.value==='dayOff'?'יום חופש אחד · ללא הארכת מנויים':days+' ימי היעדרות · הארכה לפי חפיפה ויישום כללי השרת')+' · היומן החיצוני אינו מסונכרן':'בחר טווח תקין, עד 90 ימים.';
    return days;
  }
  kind.onchange=previewAbsence;startDate.onchange=previewAbsence;endDate.onchange=previewAbsence;previewAbsence();
  button('שמירת טיוטת היעדרות',async()=>{
    const days=previewAbsence();if(!Number.isInteger(days)||days<1||days>90)throw Error('Invalid dates');
    if(!confirm(absencePreview.textContent+'\nלשמור טיוטת בדיקה בלבד?'))return;
    const {data}=await api.post('/api/admin/absences',{requestId:newRequestId(),kind:kind.value,startDate:startDate.value,endDate:endDate.value});
    status.textContent='טיוטה נשמרה · ימי הקפאה מוצעים: '+data.proposedFreezeDays+' · לא בוצעה הקפאה';await loadAbsences(true);
  });
  const absences=document.createElement('div');
  panel.append(absences);
  let absenceCursor:string|undefined;
  async function loadAbsences(reset:boolean){
    if(!reset&&!absenceCursor)return;
    const {data}=await api.get('/api/admin/absences',{params:!reset&&absenceCursor?{cursor:absenceCursor}:{}});
    if(data.mode!=='test'||!Array.isArray(data.items))throw Error('Unverified absences');
    if(reset){absences.replaceChildren();absenceRows=[];}
    absenceRows.push(...data.items.filter((x:any)=>x.mode==='test'));
    for(const item of data.items){
      if(item.mode!=='test')continue;
      const card=ownerText('section','','ff-owner-record');
      card.append(ownerText('strong',({dayOff:'יום חופש',vacation:'חופשה',unexpected:'היעדרות בלתי צפויה'} as Record<string,string>)[item.kind]||'היעדרות'),ownerText('p',item.startDate+' – '+item.endDate+' · ימי הקפאה מוצעים: '+item.proposedFreezeDays),ownerText('small',item.status==='published'?'פורסם פנימית · Calmark לא השתנה':'טיוטה בלבד'));
      if(item.status==='draft'){
        const publish=ownerAction('פרסום היעדרות פנימית',async()=>{
          if(!confirm('לפרסם את ההיעדרות בסביבת הבדיקה? אין שריון או שינוי ביומן Calmark.'))return;
          publish.disabled=true;
          try{const {data}=await api.post('/api/admin/absences/'+encodeURIComponent(item.id)+'/publish',{});if(data.mode!=='test'||data.calendarSynced!==false||data.status!=='published')throw Error('Unverified');await loadAbsences(true);status.textContent='פורסם פנימית; אין שינוי ביומן החיצוני.';}
          catch{status.textContent='הפרסום לא אומת. יש לרענן לפני ניסיון נוסף.';}finally{publish.disabled=false;}
        });card.append(publish);
      }
      absences.append(card);
    }
    absenceCursor=data.nextToken;absenceVerified=!absenceCursor;absenceState=absenceRows.length+' רשומות נטענו'+(absenceCursor?' (חלקי)':'');if(!absences.childElementCount)absences.textContent='אין היעדרויות ברשומות שנטענו.';updateCalendarNote();renderCalendar();
  }
  button('טעינת טיוטות היעדרות',async()=>{await loadAbsences(true);});
  button('פרסום היעדרות לבדיקה',async()=>{
    const id=prompt('מזהה טיוטת היעדרות');if(!id)return;
    await api.post('/api/admin/absences/'+encodeURIComponent(id)+'/publish',{});
    status.textContent='היעדרות פורסמה בשרת הבדיקה; היומן החיצוני לא השתנה';
    await loadAbsences(true);
  });
  button('חישוב דחיית חידוש עקב חופשה',async()=>{
    const periodStart=prompt('תחילת תקופת מנוי YYYY-MM-DD');if(!periodStart)return;
    const renewalDate=prompt('מועד חידוש מקורי YYYY-MM-DD');if(!renewalDate)return;
    const {data}=await api.post('/api/admin/renewal-freeze-preview',{periodStart,renewalDate});
    status.textContent='ימי הקפאה: '+data.freezeDays+' · חידוש מוצע: '+data.proposedRenewal+' · תצוגה בלבד';
  });
  button('טיוטות נוספות',async()=>{await loadAbsences(false);});
  groupAnchor=groupSince(groupAnchor,'תורים, שינויים וחופשות');
  const search = document.createElement('input');
  search.placeholder = 'חיפוש לפי שם, טלפון או מזהה חשבון';
  search.setAttribute('aria-label','חיפוש לקוחות');
  const customers = document.createElement('div');
  panel.append(search, customers);
  let customerRows: any[] = [];
  let customerCursor: string | undefined;
  function manualPaymentForm(parent:HTMLElement,id:string,alias:string,after:()=>Promise<void>,trigger?:HTMLElement){
    parent.querySelector('.manual-payment-form')?.remove();
    const form=document.createElement('section');form.className='panel manual-payment-form';
    const title=document.createElement('h3');title.textContent='אישור תשלום ידני · '+alias;
    const info=document.createElement('p');info.textContent='בדיקה בלבד — אין לקבל כסף או להזין אסמכתה אמיתית.';
    const tier=document.createElement('select');tier.setAttribute('aria-label','מסלול לאישור ידני');
    for(const name of ['BASIC','PLUS','VIP'])tier.add(new Option(name,name));
    const quoteButton=document.createElement('button');quoteButton.textContent='אימות מחיר ומצב מנוי';
    const channel=document.createElement('select');channel.setAttribute('aria-label','אמצעי תשלום ידני');
    channel.add(new Option('מזומן','cash'));channel.add(new Option('מסוף אשראי','terminal'));
    const ref=document.createElement('input');ref.placeholder='TEST-123';ref.maxLength=50;ref.setAttribute('aria-label','אסמכתת תשלום פיקטיבית');
    const referral=document.createElement('input');referral.placeholder='קוד חבר (רשות, בהצטרפות ראשונה)';referral.maxLength=36;referral.dir='ltr';
    const initial=initialPurchaseControls(form);initial.setQuote(null,false);
    initial.box.addEventListener('change',()=>{agree.checked=false;});initial.box.addEventListener('input',()=>{agree.checked=false;});
    const agree=document.createElement('input');agree.type='checkbox';
    const consent=document.createElement('label');consent.append(agree,' המשתתף אישר את גרסת '+consentVersion+' של תנאי הבדיקה והפרטיות, ואני מאשר את הסכום המדומה.');
    const result=document.createElement('p');result.setAttribute('role','status');
    const save=document.createElement('button');save.textContent='אישור תשלום מדומה והפעלת מנוי';save.disabled=true;
    const verify=document.createElement('button');verify.textContent='בדיקת אישור קודם בשרת';verify.hidden=true;
    let quote:{action:string;revision:number;amount:number}|null=null;
    let busy=false;
    const key='ff-manual-test:'+user.userId+':'+id;
    type Pending={signature:string;requestId:string};
    function pending():Pending|null{return JSON.parse(sessionStorage.getItem(key)||'null');}
    function paymentDiagnostic(err:unknown){
      const e=err as {response?:{status?:number;data?:{error?:string}};code?:string;message?:string};
      const code=e?.response?.status;
      if(Number.isInteger(code))return uiError(err)+' · HTTP '+code;
      if(e?.code==='ECONNABORTED'||e?.code==='ETIMEDOUT'||/timeout/i.test(e?.message||''))return 'זמן ההמתנה הסתיים. מצב הפעולה עדיין אינו ודאי.';
      return uiError(err)+' · לא התקבל אישור תקין מהשרת';
    }
    function unresolved(d:any){
      const code=typeof d?.diagnostic==='string'&&/^[A-Za-z][A-Za-z0-9]{0,79}$/.test(d.diagnostic)?d.diagnostic:'Unresolved';
      return 'הפעולה טרם אומתה ('+code+'). אין ליצור אסמכתה חדשה.';
    }
    function lock(value:boolean){tier.disabled=value;channel.disabled=value;ref.disabled=value;referral.disabled=value;agree.disabled=value;quoteButton.disabled=value;initial.lock(value);}
    function restore(){
      try{
        const saved=pending();if(!saved)return;
        const b=JSON.parse(saved.signature);tier.value=b.tier;channel.value=b.manualPayment.channel;ref.value=b.manualPayment.reference;referral.value=b.referralCode||'';agree.checked=true;
        quote={action:b.action,revision:b.revision,amount:b.price};initial.setQuote(b.price,b.action==='purchase');initial.restore(b);lock(true);verify.hidden=false;save.disabled=false;
        result.textContent='נמצאה בקשה קודמת שלא אומתה. אפשר לבדוק בשרת או לשלוח שוב את אותה אסמכתה.';
      }catch{result.textContent='לא ניתן לשחזר את האסמכתה המקומית; אין לבצע תשלום חדש.';lock(true);save.disabled=true;}
    }
    async function complete(data:any){
      if(!data.manualTest||data.outcome!=='approved')throw Error('האישור לא אומת');
      sessionStorage.removeItem(key);quote=null;verify.hidden=true;save.disabled=true;agree.checked=false;lock(false);
      result.textContent='אישור ידני מדומה נשמר · '+data.amount+' ₪'+(data.initialCut?' · מימוש אחד · יתרה '+data.remaining+' · תקבול נוסף '+data.collectedNow+' ₪':'');initial.reset();initial.setQuote(null,false);
      window.dispatchEvent(new CustomEvent('ff-balance-updated',{detail:{id}}));
      showOutcome('האישור נשמר','מנוי בדיקה עודכן. לא בוצע חיוב אמיתי.');
      try{await after();}catch{status.textContent='האישור נשמר; יש לרענן את הרשימה.';}
    }
    tier.onchange=()=>{quote=null;initial.setQuote(null,false);save.disabled=true;agree.checked=false;result.textContent='יש לאמת מחיר מחדש.';};
    quoteButton.onclick=async()=>{
      if(busy)return;busy=true;quoteButton.disabled=true;tier.disabled=true;save.disabled=true;quote=null;
      try{const {data}=await api.get('/api/admin/memberships/'+encodeURIComponent(id)+'/manual-quote',{params:{tier:tier.value}});
        quote=data;initial.setQuote(data.amount,data.action==='purchase');agree.checked=false;result.textContent=(data.action==='change'?'שדרוג':'הפעלה / חידוש')+' · '+data.amount+' ₪ בהדמיה'+(data.discount?' · הנחה '+data.discount+' ₪':'')+(data.referralCredit?' · זיכוי חבר '+data.referralCredit+' ₪':'');save.disabled=false;}
      catch(err){result.textContent=uiError(err);}finally{busy=false;quoteButton.disabled=false;tier.disabled=false;}
    };
    function paymentDeadline<T>(request:Promise<T>,ms:number):Promise<T>{
      let timer:ReturnType<typeof setTimeout>;
      return Promise.race([request,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Payment timeout')),ms);})]).finally(()=>clearTimeout(timer));
    }
    verify.onclick=async()=>{
      if(busy){result.textContent='בקשת תשלום או אימות עדיין בטיפול. אין לבצע תשלום נוסף.';return;}
      busy=true;verify.disabled=true;save.disabled=true;
      verify.textContent='בודק אישור קודם בשרת…';
      result.textContent='בודק את האסמכתה המקורית בקריאה בלבד…';
      try{
        const old=pending();
        if(!old?.requestId||!(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(old.requestId))){
          result.textContent='לא נמצאה אסמכתת בקשה מקומית תקינה. אין ליצור תשלום חדש; נדרש אבחון חשבון.';
          lock(true);quote=null;return;
        }
        const {data}=await paymentDeadline(api.get('/api/admin/memberships/'+encodeURIComponent(id)+'/manual-receipt',{params:{requestId:old.requestId}}),12000);
        if(data?.mode!=='test')throw Error('Invalid receipt response');
        if(data.verified)await complete(data.result);
        else if(data.readUncertain)result.textContent=unresolved(data);
        else result.textContent='טרם נמצאה אסמכתה מאומתת. אין ליצור בקשה חדשה; ניתן לבדוק שוב או לשחזר רק את הבקשה המקורית.';
      }catch(err){result.textContent=paymentDiagnostic(err)+' · אין ליצור אסמכתה חדשה.';}
      finally{busy=false;verify.disabled=false;verify.textContent='בדיקת אישור קודם בשרת';save.disabled=!quote;status.textContent=result.textContent||'';}
    };
    save.onclick=async()=>{
      if(busy||!quote||!agree.checked||!/^TEST-[A-Z0-9-]{1,45}$/i.test(ref.value.trim())){result.textContent='נדרשים מחיר מאומת, אסמכתת TEST ואישור תנאים.';return;}
      const code=referral.value.trim().toLowerCase();
      if(code&&(quote.action!=='purchase'||!(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(code)))){result.textContent='קוד חבר תקין אפשרי רק בהצטרפות ראשונה.';return;}
      try{
        const body={action:quote.action,tier:tier.value,revision:quote.revision,price:quote.amount,terms:true,privacy:true,consentVersion,manualPayment:{channel:channel.value,reference:ref.value.trim().toUpperCase()},...(code?{referralCode:code}:{}),...initial.payload(quote.amount)};
        const old=pending();const signature=JSON.stringify(body);
        if(old&&old.signature!==signature){result.textContent='פרטי האישור הקודם שונים. אין לשלוח בקשה חדשה.';return;}
        if(!confirm('לאשר '+tier.value+' בסך כולל '+quote.amount+' ₪, לתשלום עכשיו '+(body.collectedNow??quote.amount)+' ₪ בהדמיה בלבד?'))return;
        const requestId=old?.requestId||newRequestId();
        sessionStorage.setItem(key,JSON.stringify({signature,requestId}));
        busy=true;save.disabled=true;lock(true);verify.hidden=false;verify.disabled=true;
        save.textContent='שולח בקשת תשלום מדומה…';
        result.textContent='הבקשה המקורית נשמרה ומועברת לשרת. אין לבצע תשלום נוסף.';
        const {data}=await paymentDeadline(api.post('/api/admin/memberships/'+encodeURIComponent(id)+'/manual-payment',{...body,requestId}),25000);
        if(data?.manualTest&&data.outcome==='unverified'){result.textContent=unresolved(data);return;}
        if(data.manualTest&&data.outcome==='rejected'){
          result.textContent='האישור נדחה: '+data.reason;
          if(!old){sessionStorage.removeItem(key);quote=null;agree.checked=false;lock(false);verify.hidden=true;}
          else result.textContent+=' · בקשה קודמת עדיין מחייבת אימות.';
          return;
        }
        await complete(data);
      }catch(err){
        result.textContent=paymentDiagnostic(err)+' · בדוק את האסמכתה לפני ניסיון חדש.';
        // Explicit business validation is a rejected write; unknown network outcomes retain the original request.
        const response=(err as {response?:{status?:number}})?.response;
        if(response&&[400,403,404,409].includes(response.status||0)){
          try{const old=pending();if(old){const {data}=await api.get('/api/admin/memberships/'+encodeURIComponent(id)+'/manual-receipt',{params:{requestId:old.requestId}});if(data.verified){await complete(data.result);return;}}}catch{}
          result.textContent+=' · אפשר לבדוק את האישור או לחזור על אותה בקשה; אין ליצור תשלום חדש.';
        }
      }finally{busy=false;verify.disabled=false;save.textContent='אישור תשלום מדומה והפעלת מנוי';try{const old=pending();lock(!!old);verify.hidden=!old;}catch{lock(true);}save.disabled=!quote;}
    };
    form.append(title,info,tier,quoteButton,channel,ref,referral,initial.box);
    renderPilotDocuments(form);
    form.append(consent,result,save,verify);
    const close=document.createElement('button');
    close.type='button';
    close.textContent='סגירת טופס תשלום';
    close.onclick=()=>{form.remove();trigger?.focus();};
    form.append(close);
    form.tabIndex=-1;
    form.setAttribute('aria-label','טופס אישור תשלום ידני לבדיקה');
    form.style.scrollMarginTop='100px';
    if(trigger&&parent.contains(trigger))trigger.after(form);
    else parent.append(form);
    restore();
    requestAnimationFrame(()=>{
      if(!form.isConnected)return;
      form.focus({preventScroll:true});
      form.scrollIntoView({block:'start',behavior:'auto'});
    });
  }
  function showCustomers() {
    customers.replaceChildren();
    const term = search.value.trim().toLowerCase();
    const matches = customerRows.filter(c => [c.alias,c.firstName+' '+c.lastName,c.id,c.phone].some(v=>String(v??'').toLowerCase().includes(term))||(term.replace(/[^0-9]/g,'').length>=4&&String(c.phone??'').replace(/[^0-9]/g,'').includes(term.replace(/[^0-9]/g,''))));
    for (const c of matches) {
      const entry = document.createElement('details');entry.className='ff-owner-record';
      const label = document.createElement('summary');
      label.textContent = (c.firstName&&c.lastName?c.firstName+' '+c.lastName:c.alias||'לקוח בדיקה')+' · '+(c.phone||'ללא טלפון שמור');
      const duplicate=customerRows.some(other=>other.id!==c.id&&((c.phone&&other.phone===c.phone)||(c.firstName&&c.lastName&&other.firstName===c.firstName&&other.lastName===c.lastName)));
      if(duplicate){const info=ownerText('small','חשבון בדיקה · '+String(c.id).slice(-8));info.style.display='block';label.append(info);}
      const note = document.createElement('textarea');
      note.placeholder = 'הערה פנימית פיקטיבית בלבד';
      note.maxLength = 1000;
      const read = document.createElement('button');
      read.textContent = 'טעינת הערה';
      const save = document.createElement('button');
      save.textContent = 'שמירת הערה';
      read.onclick = async () => {
        try {
          const { data } = await api.get('/api/admin/customers/'+encodeURIComponent(c.id)+'/notes');
          note.value = data.record?.note || '';
        } catch { status.textContent = 'טעינת ההערה נכשלה'; }
      };
      save.onclick = async () => {
        save.disabled = true;
        try {
          await api.post('/api/admin/customers/'+encodeURIComponent(c.id)+'/notes', { note: note.value });
          status.textContent = 'הערת בדיקה נשמרה';
        } catch { status.textContent = 'שמירת ההערה נכשלה'; }
        finally { save.disabled = false; }
      };
      const membershipBox=document.createElement('div');
      const open=document.createElement('button');open.textContent='פתיחת מנוי הלקוח';
      open.onclick=async()=>{
        open.disabled=true;
        try{
          const {data}=await api.get('/api/admin/member-lookup/'+encodeURIComponent(c.id));
          membershipBox.textContent=data.tier+' · יתרה '+data.remaining+' · '+data.status;
          const manage=document.createElement('button');manage.textContent='מעבר לפעולות המנוי';
          manage.onclick=async()=>{
            try{manage.disabled=true;cursor=undefined;await load(c.id);clientsTabs?.choose('members');const target=list.querySelector<HTMLElement>('.owner-member-record');if(target){target.tabIndex=-1;requestAnimationFrame(()=>{target.focus({preventScroll:true});target.scrollIntoView({block:'center',behavior:'auto'});});}else{status.textContent='לא נמצא מנוי בדיקה';}}
            catch{status.textContent='טעינת מנוי נכשלה';}finally{manage.disabled=false;}
          };
          membershipBox.append(manage);
        }catch{membershipBox.textContent='לא ניתן לטעון מנוי בדיקה ללקוח זה';}
        finally{open.disabled=false;}
      };
      const benefit=document.createElement('button');benefit.textContent='טיוטת הטבה ללקוח';
      benefit.onclick=()=>openCustomerEditor(c.id,'benefit');
      const message=ownerAction('הודעה אישית',()=>openCustomerEditor(c.id,'message'));
      const quickResult=ownerText('p','');quickResult.setAttribute('role','status');quickResult.setAttribute('aria-live','polite');quickResult.hidden=true;
      const report=(message:string)=>{quickResult.hidden=false;quickResult.textContent=message;status.textContent=message;};
      const quick=ownerAction('פתיחת חברות פעילה · מנוי או FLEX',async()=>{
        if(quick.disabled)return;quick.disabled=true;quick.textContent='מזהה חברות…';
        report('בודק חברות מול השרת…');
        try{await identifyMember(c.id,report);}
        catch(e:any){report(e?.message||'לא ניתן לאמת את החברות כרגע.');}
        finally{quick.disabled=false;quick.textContent='פתיחת חברות פעילה · מנוי או FLEX';}
      });
      const manual=document.createElement('button');manual.type='button';manual.textContent='אישור תשלום ידני (בדיקה)';manual.onclick=()=>{try{manualPaymentForm(entry,c.id,c.alias,async()=>{await load(c.id);},manual);}catch{showOutcome('פתיחת הטופס נכשלה','לא בוצע תשלום. יש לרענן ולפתוח מחדש.','warning');}};
      const copyId=ownerAction('העתקת מזהה חשבון בדיקה',async()=>{
        if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(String(c.id))){report('מזהה החשבון אינו תקין');return;}
        try{await navigator.clipboard.writeText(c.id);report('מזהה החשבון הועתק');}
        catch{quickResult.hidden=false;quickResult.textContent='מזהה להעתקה: '+c.id;quickResult.style.userSelect='text';}
      });
      entry.append(label,quick,quickResult,copyId,open,membershipBox,benefit,message,manual,note,read,save);
      customers.append(entry);
    }
    if (!matches.length) customers.textContent = 'אין תוצאות בין הלקוחות שנטענו';
  }
  search.oninput = showCustomers;
  let customerLoading=false;
  const customerLoadStatus=ownerText('p','לחץ על טעינת לקוחות להצגת הרשימה.','ff-owner-note');
  customerLoadStatus.setAttribute('role','status');
  customers.before(customerLoadStatus);
  async function loadCustomers(reset: boolean) {
    if(customerLoading)return;
    const term=search.value.trim().toLowerCase();
    const direct=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(term);
    if(!direct&&!reset&&!customerCursor){customerLoadStatus.textContent='אין עמוד נוסף. אפשר לרענן את הרשימה.';return;}
    customerLoading=true;
    loadCustomerButton.disabled=true;
    moreCustomerButton.disabled=true;
    customerLoadStatus.textContent=direct?'מחפש חשבון בדיקה בשרת…':'טוען לקוחות מהשרת…';
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      const params=direct?{memberId:term}:!reset&&customerCursor?{cursor:customerCursor}:{};
      const request=api.get('/api/admin/customers',{params,timeout:10000});
      const deadline=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Customer list timeout')),12000);});
      const {data}=await Promise.race([request,deadline]);
      if(direct&&search.value.trim().toLowerCase()!==term){customerLoadStatus.textContent='החיפוש השתנה. לחץ שוב על טעינת לקוחות.';return;}
      if(data?.mode!=='test'||!Array.isArray(data.items)||!data.items.every((c:any)=>c?.mode==='test'&&typeof c.id==='string')||(direct&&data.items.some((c:any)=>c.id!==term)))throw Error('Unverified customers');
      const merged=new Map<string,any>();
      for(const c of [...(reset||direct?[]:customerRows),...data.items])merged.set(c.id,c);
      customerRows=[...merged.values()];
      customerCursor=direct?undefined:data.nextToken||undefined;
      showCustomers();
      customerLoadStatus.textContent=direct&&!customerRows.length?'לא נמצא חשבון בדיקה במזהה הזה':'נטענו '+customerRows.length+' לקוחות פיקטיביים'+(customerCursor?' · קיימים עמודים נוספים':'')+(data.skipped?' · '+data.skipped+' רשומות בעמוד לא אומתו':'');
      status.textContent=customerLoadStatus.textContent;
    }catch(e:any){
      const code=e?.response?.status;
      const detail=Number.isInteger(code)?' ('+code+')':e?.message==='Unverified customers'?' (מבנה נתונים לא תואם)':e?.message==='Customer list timeout'||e?.code==='ECONNABORTED'?' (זמן ההמתנה הסתיים)':' (תקשורת או תצוגה)';
      customerLoadStatus.textContent='טעינת הלקוחות לא אומתה'+detail+'. אפשר לנסות שוב או לחפש לפי מזהה חשבון. לא בוצע שינוי בנתונים.';
      status.textContent=customerLoadStatus.textContent;
    }finally{
      if(timer!==undefined)clearTimeout(timer);
      customerLoading=false;
      loadCustomerButton.disabled=false;
      moreCustomerButton.disabled=false;
    }
  }
  const loadCustomerButton=button('טעינת לקוחות', async () => { await loadCustomers(true); });
  const moreCustomerButton=button('טעינת לקוחות נוספים', async () => { await loadCustomers(false); });
  const list = document.createElement('div');
  const memberFilter=document.createElement('select');memberFilter.setAttribute('aria-label','סינון מנויים רגילים');
  for(const p of ['all','BASIC','PLUS','VIP'])memberFilter.add(new Option(p==='all'?'כל המסלולים הרגילים':p,p));
  memberFilter.onchange=()=>{for(const r of list.querySelectorAll<HTMLElement>('[data-member-tier]'))r.hidden=!selectedMember&&memberFilter.value!=='all'&&memberFilter.value!==r.dataset.memberTier;};
  panel.append(memberFilter,list);
  let cursor: string | undefined;
  let selectedMember:string|undefined;
  let loadGeneration=0;
  async function load(memberId?:string) {
    if(memberId!==undefined)selectedMember=memberId||undefined;
    const generation=++loadGeneration;
    const {data}=await api.get('/api/admin/memberships',{params:selectedMember?{memberId:selectedMember}:cursor?{cursor}:{}});
    if(generation!==loadGeneration)return;
    if(data.mode!=='test'||!Array.isArray(data.items)||selectedMember&&data.items.some((m:any)=>m.id!==selectedMember))throw Error('נתוני מנוי לא אומתו');
    list.replaceChildren();
    if(selectedMember){
      const back=document.createElement('button');back.textContent='חזרה לכל המנויים';
      back.onclick=async()=>{back.disabled=true;try{cursor=undefined;await load('');}catch{status.textContent='טעינת הרשימה נכשלה';}finally{back.disabled=false;}};
      list.append(back);
    }
    for (const m of data.items) {
      const row = document.createElement('section');row.className='panel owner-member-record';row.dataset.memberTier=m.tier;row.hidden=!selectedMember&&memberFilter.value!=='all'&&memberFilter.value!==m.tier;
      const remaining=Math.max(0,m.quota-m.used-m.penalty);
      const available=m.benefitsAvailable!==false;
      const title=document.createElement('h3');title.textContent=(m.profile?.alias?m.profile.alias+' · ':'')+m.tier+' · '+billingLabel(m.status||'active');
      const idLabel=document.createElement('small');idLabel.dir='ltr';idLabel.textContent=m.id;
      const metrics=document.createElement('div');metrics.className='stats';
      for(const [name,value] of [['יתרה זמינה',available?remaining:0],['נוצלו',m.used],['הופחתו',m.penalty]]){
        const cell=document.createElement('div');cell.textContent=String(name);const val=document.createElement('strong');val.textContent=String(value);cell.append(val);metrics.append(cell);
      }
      row.append(title,idLabel,metrics);
      if(!available){const note=document.createElement('p');note.textContent='המימוש חסום · מכסה שמורה: '+remaining;row.append(note);}
      list.append(row);
      const redeem = document.createElement('button');
      const allowExtra=m.quota-m.used-m.penalty<=0&&!(m.giftRemaining>0);
      const giftInfo=document.createElement('p');giftInfo.textContent='יתרת מתנות זמינה: '+(available?(m.giftRemaining||0):0)+(!available&&m.giftRemaining?' · מתנות שמורות: '+m.giftRemaining:'');row.append(giftInfo);
      redeem.textContent = !available?'בדיקת חסימת מימוש':allowExtra?'אישור מימוש חריג':'מימוש בדיקה';
      const pendingKey='ff-test-redeem:'+user.userId+':'+m.id;
      let inFlight=false;
      const receiptButton=document.createElement('button');
      receiptButton.textContent='בדיקת אסמכתת מימוש (ללא מימוש נוסף)';
      receiptButton.hidden=!sessionStorage.getItem(pendingKey);
      async function verifyRedemption(requestId:string){
        const {data}=await api.get('/api/admin/memberships/'+encodeURIComponent(m.id)+'/redemption-receipt/'+encodeURIComponent(requestId));
        if(data?.mode!=='test')throw Error('Invalid receipt response');
        if(data.verified===false)return false;
        if(data.verified!==true||!Number.isSafeInteger(data.remaining)||data.remaining<0)throw Error('Invalid receipt');
        sessionStorage.removeItem(pendingKey);
        receiptButton.hidden=true;
        status.textContent='המימוש הקודם אומת · יתרה בעת המימוש: '+data.remaining;
        window.dispatchEvent(new CustomEvent('ff-balance-updated',{detail:{id:m.id}}));
        try{cursor=undefined;await load(m.id);}catch{status.textContent+=' · יש לרענן את הכרטיס';}
        showOutcome('המימוש הקודם אומת',status.textContent,'success');
        return true;
      }
      receiptButton.onclick=async()=>{
        if(inFlight)return;
        inFlight=true;receiptButton.disabled=true;redeem.disabled=true;
        try{
          const pending=JSON.parse(sessionStorage.getItem(pendingKey)||'null');
          if(!pending?.requestId){status.textContent='אין אסמכתא ממתינה';return;}
          if(!await verifyRedemption(pending.requestId))showOutcome('טרם נמצאה אסמכתא','לא בוצע מימוש נוסף. האסמכתא נשמרה לבירור; אין ודאות שהפעולה נכשלה.','warning');
        }catch{showOutcome('בדיקת אסמכתא לא אומתה','לא בוצע מימוש נוסף. האסמכתא נשמרה.','warning');}
        finally{inFlight=false;receiptButton.disabled=false;redeem.disabled=false;}
      };
      redeem.onclick = async () => {
        if(inFlight)return;
        let pending:{requestId:string;allowExtra:boolean}|null=null;
        try{pending=JSON.parse(sessionStorage.getItem(pendingKey)||'null');}catch{status.textContent='לא ניתן לקרוא אסמכתא קודמת';return;}
        const approvedExtra=pending?.allowExtra??allowExtra;
        const requestId=pending?.requestId||newRequestId();
        if (!confirm(pending?'לבדוק מחדש את המימוש הקודם באמצעות אותה אסמכתא?':approvedExtra?'לאשר תספורת נוספת מחוץ למכסה? מחיר רגיל 100 ₪ במספרה; לא יבוצע חיוב כאן.':'לממש תספורת בדיקה ללא חיוב?')) return;
        try{sessionStorage.setItem(pendingKey,JSON.stringify({requestId,allowExtra:approvedExtra}));}catch{status.textContent='לא ניתן לשמור אסמכתא; המימוש לא נשלח';return;}
        inFlight=true;redeem.disabled = true;
        try {
          receiptButton.hidden=false;
          if(pending&&await verifyRedemption(requestId))return;
          const { data: result } = await api.post('/api/admin/memberships/'+encodeURIComponent(m.id)+'/redeem', { requestId, allowExtra:approvedExtra });
          if(result?.mode!=='test'||(!Number.isSafeInteger(result.remaining)&&result.outcome!=='blocked'))throw Error('Invalid redemption result');
          sessionStorage.removeItem(pendingKey);
          receiptButton.hidden=true;
          if(result.outcome==='blocked'&&result.applied===false){status.textContent=result.reason;alert(result.reason);cursor=undefined;await load();return;}
          if(result.replayed){status.textContent='המימוש הקודם כבר נרשם. לא בוצע מימוש נוסף.';alert(status.textContent);cursor=undefined;await load();return;}
          status.textContent = (result.extra?'מימוש חריג תועד · ':result.gift?'מתנה מומשה · ':'')+'יתרה לאחר מימוש: '+result.remaining;
          window.dispatchEvent(new CustomEvent('ff-balance-updated',{detail:{id:m.id}}));
          cursor = undefined;
          try{await load();}catch{status.textContent='המימוש אושר; רענון הרשימה נכשל. יש לרענן לפני מימוש נוסף.';showOutcome('המימוש אושר',status.textContent||'','warning');return;}
          showOutcome('המימוש אושר','יתרה לאחר מימוש: '+result.remaining);
        } catch (err) {
          try{if(await verifyRedemption(requestId))return;}catch{}
          receiptButton.hidden=false;
          const detail=uiError(err);
          status.textContent='המימוש לא אומת. '+detail+' · אפשר לבדוק את האסמכתא ללא מימוש נוסף.';
          showOutcome('המימוש לא אומת',status.textContent,'warning');
        }
        finally { inFlight=false;redeem.disabled = false; }
      };
      row.append(redeem,receiptButton);
      const statementBox=document.createElement('div'),show=document.createElement('button');
      show.textContent='היסטוריית תשלומים של המנוי';row.append(show,statementBox);
      show.onclick=async()=>{if(show.disabled)return;show.disabled=true;show.textContent='טוען היסטוריית תשלומים…';try{await showStatement(statementBox,'/api/admin/memberships/'+encodeURIComponent(m.id)+'/statement');}catch{statementBox.textContent='טעינת ההיסטוריה לא אומתה. אין שינוי בנתונים.';}finally{show.disabled=false;show.textContent='היסטוריית תשלומים של המנוי';}};
      const calendarInfo=document.createElement('p');calendarInfo.textContent='חידוש בדיקה: '+(m.renewalDate||'טרם הוגדר')+' · ימי הארכה: '+(m.freezeDays||0);row.append(calendarInfo);
      const calendar=document.createElement('button');calendar.textContent=m.periodStart?'עדכון הארכה לפי חופשות':'הגדרת מחזור בדיקה';
      calendar.onclick=async()=>{
        const action=m.periodStart?'applyAbsences':'initialize';
        const payload:Record<string,unknown>={action};
        if(action==='initialize'){const periodStart=prompt('תחילת מחזור YYYY-MM-DD');if(!periodStart)return;const anchorDay=Number(prompt('יום חידוש מקורי 1–31'));const reason=prompt('סיבה להגדרה');if(!reason)return;Object.assign(payload,{periodStart,anchorDay,reason});}
        if(!confirm('עדכון תאריך בדיקה בלבד, ללא חיוב או שינוי יתרה. להמשיך?'))return;
        calendar.disabled=true;
        try{const {data}=await api.post('/api/admin/memberships/'+encodeURIComponent(m.id)+'/calendar',payload);status.textContent='חידוש מעודכן: '+data.renewalDate;await load();}catch{status.textContent='עדכון מחזור לא אומת';}finally{calendar.disabled=false;}
      };row.append(calendar);
      const access=document.createElement('button');access.textContent='שינוי מצב גישה';
      access.onclick=async()=>{
        const next=prompt('active / suspended / blocked');if(!next||!['active','suspended','blocked'].includes(next))return;
        const reason=prompt('סיבה');if(!reason)return;
        try{await api.post('/api/admin/memberships/'+encodeURIComponent(m.id)+'/access',{status:next,reason});await load();}catch{status.textContent='שינוי מצב לא אומת';}
      };row.append(access);
      const detail = document.createElement('p');
      detail.textContent = billingLabel(m.status||'active') +
        (m.pendingTier ? ' · בחידוש הבא: '+m.pendingTier : '') +
        (m.cancelAtRenewal ? ' · ביטול בחידוש הבא' : '');
      row.append(detail);
      const history = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'היסטוריית פעילות אחרונה';
      history.append(summary);
      const labels: Record<string,string> = { created:'יצירת מנוי', redeem:'מימוש תספורת', extraRedeem:'מימוש חריג מחוץ למכסה', giftRedeem:'מימוש מתנה', giftGranted:'הענקת מתנה', calendarUpdate:'עדכון תאריך חידוש והקפאה', change:'שינוי מסלול', renew:'חידוש', cancelAtRenewal:'בקשת ביטול', warning:'אזהרה', deducted:'הפחתת תספורת', restored:'החזרת תספורת', noBalance:'אין יתרה להפחתה' };
      for (const event of (m.history || [])) {
        const line = document.createElement('p');
        line.textContent = new Date(event.at).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'})+' · '+(labels[event.action] || event.action)+(event.tier?' · '+event.tier:'')+(typeof event.remaining==='number'?' · יתרה '+event.remaining:'');
        history.append(line);
      }
      if (!m.history?.length) history.append('אין פעילות מתועדת בתצוגה החדשה');
      row.append(history);
      function organizeCard(){
        if(!selectedMember){
          const open=document.createElement('button');open.textContent='פתיחת כרטיס לקוח';open.onclick=async()=>{try{cursor=undefined;await load(m.id);list.scrollIntoView({block:'start'});}catch{status.textContent='טעינת כרטיס לקוח נכשלה';}};
          row.insertBefore(open,redeem);return;
        }
        const sections=['מנוי ומימושים','היסטוריה ותשלומים','פרטים והערות','הטבות והודעות'];
        const tabbar=document.createElement('div');tabbar.className='owner-card-tabs';tabbar.setAttribute('role','tablist');
        const panes=sections.map(()=>{const pane=document.createElement('div');pane.className='owner-card-pane';pane.setAttribute('role','tabpanel');return pane;});
        const buttons=sections.map((name,i)=>{
          const control=document.createElement('button');control.textContent=name;control.id='owner-tab-'+i;control.setAttribute('role','tab');control.setAttribute('aria-controls','owner-pane-'+i);panes[i].id='owner-pane-'+i;panes[i].setAttribute('aria-labelledby',control.id);tabbar.append(control);
          control.onclick=()=>selectTab(i);return control;
        });
        function selectTab(index:number){
          panes.forEach((p,i)=>p.hidden=i!==index);buttons.forEach((b,i)=>{b.classList.toggle('active',i===index);b.setAttribute('aria-selected',String(i===index));});
        }
        for(const child of Array.from(row.children)){
          if(child===title||child===idLabel||child===metrics)continue;
          (child===show||child===statementBox||child===history?panes[1]:panes[0]).append(child);
        }
        const info=document.createElement('p');info.textContent=m.profile?'שם: '+(m.profile.alias||'לא הוגדר')+' · שם באנגלית: '+(m.profile.cardNameEnglish||'לא הוגדר')+' · הסכמה שיווקית: '+(m.profile.marketingOptIn?'כן':'לא'):'לא נשמר פרופיל לקוח לבדיקה';panes[2].append(info);
        if(m.profile){
          const note=document.createElement('textarea');note.maxLength=1000;note.placeholder='הערה פנימית פיקטיבית בלבד';note.disabled=true;
          const read=document.createElement('button');read.textContent='טעינת הערה פנימית';
          const save=document.createElement('button');save.textContent='שמירת הערה';save.disabled=true;
          const feedback=document.createElement('p');feedback.setAttribute('role','status');
          read.onclick=async()=>{read.disabled=true;save.disabled=true;note.disabled=true;try{const {data}=await api.get('/api/admin/customers/'+encodeURIComponent(m.id)+'/notes');note.value=data.record?.note||'';note.disabled=false;save.disabled=false;feedback.textContent='הערה נטענה';}catch{feedback.textContent='טעינת ההערה נכשלה';}finally{read.disabled=false;}};
          save.onclick=async()=>{save.disabled=true;try{await api.post('/api/admin/customers/'+encodeURIComponent(m.id)+'/notes',{note:note.value});feedback.textContent='הערה נשמרה בשרת';}catch{feedback.textContent='השמירה לא אומתה';}finally{save.disabled=false;}};
          panes[2].append(read,note,save,feedback);
          for(const [kind,label] of [['benefit','יצירת הטבה אישית'],['message','יצירת הודעה אישית']] as const){const button=document.createElement('button');button.textContent=label;button.onclick=()=>openCustomerEditor(m.id,kind);panes[3].append(button);}
        }else{const p=document.createElement('p');p.textContent='נדרש פרופיל בדיקה לפני יצירת הטבה או הודעה אישית.';panes[3].append(p);}
        const tip=document.createElement('p');tip.textContent='הטבות והודעות יישמרו כטיוטה עד להפעלה או לפרסום.';panes[3].append(tip);
        row.append(tabbar,...panes);selectTab(0);
      }
      const manual=document.createElement('button');manual.type='button';manual.textContent='אישור תשלום ידני (בדיקה)';manual.onclick=()=>{try{manualPaymentForm(row,m.id,m.profile?.alias||m.id,async()=>{await load(m.id);},manual);}catch{showOutcome('פתיחת הטופס נכשלה','לא בוצע תשלום. יש לרענן ולפתוח מחדש.','warning');}};row.append(manual);
      if (m.status === 'inactive') { redeem.disabled = true; organizeCard();continue; }
      const target = document.createElement('select');
      for (const name of ['BASIC','PLUS','VIP']) target.add(new Option(name,name));
      target.value = m.tier;
      row.append(target);
      function action(label: string, endpoint: string, payload: () => Record<string,string|number> | null, policyAction?: string) {
        const control = document.createElement('button');
        control.textContent = label;
        let pending: { requestId: string; [key: string]: string|number } | null = null;
        const policyKey='ff-test-policy:'+user.userId+':'+m.id;
        if(policyAction){
          try{const old=JSON.parse(sessionStorage.getItem(policyKey)||'null');if(old?.action===policyAction)control.textContent=label+' · בירור פעולה קודמת';}catch{}
        }
        control.onclick = async () => {
          if(control.disabled)return;
          if(policyAction){
            try{
              const old=JSON.parse(sessionStorage.getItem(policyKey)||'null');
              if(old!==null){
                if(typeof old!=='object'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(old.requestId||''))||!['lateCancel','restore','restoreRedeem'].includes(old.action))throw Error('Invalid pending policy');
                if(old.action!==policyAction){status.textContent='קיימת פעולת מדיניות שלא אומתה. יש לברר אותה באמצעות הכפתור המתאים לפני פעולה חדשה.';return;}
                pending=old;
              }else pending=null;
            }catch{status.textContent='לא ניתן לקרוא אסמכתה קודמת; הפעולה לא נשלחה.';return;}
          }
          if (!pending) {
            const values = payload();
            if (!values || !confirm(label+' — בדיקה ללא חיוב אמיתי. להמשיך?')) return;
            pending = { ...values, requestId: newRequestId() };
            if(policyAction){try{sessionStorage.setItem(policyKey,JSON.stringify(pending));}catch{pending=null;status.textContent='לא ניתן לשמור אסמכתה; הפעולה לא נשלחה.';return;}}
          }
          const controls = Array.from(row.querySelectorAll('button,select')) as (HTMLButtonElement | HTMLSelectElement)[];
          const previousDisabled=controls.map(c=>c.disabled);
          controls.forEach(c => c.disabled = true);
          try {
            const { data } = await api.post('/api/admin/memberships/'+encodeURIComponent(m.id)+'/'+endpoint, pending);
            if(policyAction){
              const allowed=policyAction==='lateCancel'?['warning','deducted','noBalance']:['restored','restoreLimitReached','nothingToRestore'];
              if(data?.mode!=='test'||!allowed.includes(data.outcome)||!Number.isSafeInteger(data.remaining)||data.remaining<0)throw Error('Unverified policy response');
              sessionStorage.removeItem(policyKey);
              control.textContent=label;
            }
            pending = null;
            if(data.outcome==='restoreLimitReached'||data.outcome==='nothingToRestore'){
              const message=data.outcome==='restoreLimitReached'?'מכסת החזרת התספורות במחזור הנוכחי נוצלה.':'אין תספורת מתאימה שניתן להחזיר.';
              status.textContent=message+' יתרה: '+data.remaining;
              alert(status.textContent);
              return;
            }
            status.textContent = data.outcome === 'warning' ? 'נרשמה אזהרה' :
              data.outcome === 'deducted' ? 'הופחתה תספורת' :
              data.outcome === 'restored' ? 'הוחזרה תספורת' :
              data.outcome === 'noBalance' ? 'אין יתרה להפחתה' :
              data.outcome==='declined'?'תשלום החידוש נדחה. המנוי ממתין להסדרת תשלום.':
              'הפעולה נשמרה בשרת ללא חיוב';
            window.dispatchEvent(new CustomEvent('ff-balance-updated',{detail:{id:m.id}}));
            const message=status.textContent;
            cursor = undefined;
            await load();
            if(data.outcome==='declined')showOutcome('התשלום לא אושר',message||'','warning');
            else if(data.outcome==='restored')showOutcome('התספורת הוחזרה',message+' · יתרה: '+data.remaining);
            else if(data.outcome==='approved'&&endpoint==='lifecycle')showOutcome('הפעולה אושרה',message||'');
          } catch {
            status.textContent = 'הפעולה לא אומתה. לחיצה חוזרת תנסה את אותה בקשה.';
            if(policyAction)control.textContent=label+' · בירור פעולה קודמת';
            alert(status.textContent);
          } finally { controls.forEach((c,i) => c.disabled = previousDisabled[i]); }
        };
        row.append(control);
      }
      if(!m.manualPilot)action('שינוי מסלול', 'lifecycle', () => ({ action: 'change', tier: target.value, revision:m.revision }));
      const methodInfo=document.createElement('p');methodInfo.textContent=m.manualPilot?'חידוש ידני בלבד · ללא הוראת קבע':'אמצעי החידוש הנוכחי: '+(m.method==='declined'?'הדמיית דחיית תשלום':'אמצעי בדיקה תקין');row.append(methodInfo);
      if(!m.manualPilot)action('חידוש מנוי', 'lifecycle', () => ({ action: 'renew',revision:m.revision,method:m.method || 'approved' }));
      if(m.periodStart)action('שינוי יום חידוש', 'billing', ()=>{
        const value=prompt('יום חידוש חדש (1–31)',String(m.anchorDay||1));if(!value)return null;
        const note=prompt('סיבת שינוי מועד החיוב');return note?{action:'anchor',anchorDay:Number(value),note,revision:m.revision}:null;
      });
      action('ביטול בחידוש הבא', 'lifecycle', () => ({ action: 'cancelAtRenewal' }));
      action('ביטול מאוחר', 'policy', () => ({ action: 'lateCancel' }), 'lateCancel');
      action('החזרת תספורת שנוכתה עקב ביטול', 'policy', () => {
        const reason = prompt('סיבת ביטול הניכוי')?.trim();
        return reason ? { action: 'restore', reason } : null;
      }, 'restore');
      action('החזרת תספורת שמומשה בטעות', 'policy', () => {
        const reason = prompt('סיבת ביטול המימוש השגוי')?.trim();
        return reason ? { action: 'restoreRedeem', reason } : null;
      }, 'restoreRedeem');
      organizeCard();
    }
    if(!data.items.length){const empty=document.createElement('p');empty.textContent=selectedMember?'לא נמצא מנוי בדיקה ללקוח זה':'אין מנויי בדיקה';list.append(empty);}
    cursor = data.nextToken;
  }
  window.addEventListener('ff-test-membership-changed',()=>{if(list.isConnected&&list.childElementCount){cursor=undefined;void load().catch(()=>{status.textContent='יש לטעון מחדש את רשימת המנויים לפני פעולה.';list.replaceChildren();});}});
  const loadMemberButton=button('טעינת רשימת מנויי בדיקה', async () => { cursor = undefined; await load(''); });
  button('עמוד נוסף', async () => { if (cursor) await load(); else status.textContent = 'אין עמוד נוסף'; });
  const tier = document.createElement('select');
  for (const name of ['BASIC','PLUS','VIP']) tier.add(new Option(name,name));
  panel.append(tier);
  button('תרגול תשלום ידני לחשבון שלי',async()=>{const group=document.getElementById('owner-clients');if(!group)throw Error('Missing workspace');manualPaymentForm(group,user.userId,'חשבון המנהל',async()=>{cursor=undefined;await load(user.userId);});});
  button('יצירת מנוי בדיקה לחשבון שלי', async () => {
    if (!confirm('ליצור מנוי בדיקה ללא חיוב?')) return;
    await api.post('/api/admin/memberships', { userId: user.userId, tier: tier.value });
    status.textContent = 'מנוי בדיקה נוצר';
    cursor = undefined;
    await load();
  });
  groupSince(groupAnchor,'לקוחות, מנויים ומימושים');
  // Move existing nodes, not copies; preserve listeners and pending operation state.
  const overview=document.getElementById('owner-overview')!;
  function section(key:string,title:string){
    const d=document.createElement('details');d.id='owner-'+key;d.className='owner-workspace';
    const s=document.createElement('summary');s.textContent=title;d.append(s);panel.insertBefore(d,overview);return d;
  }
  function moveRange(dest:Element,first:Element|null,end:Element|null){
    if(!first||!end||first.parentElement!==overview||end.parentElement!==overview)return;
    const all=Array.from(overview.children),a=all.indexOf(first),b=all.indexOf(end);
    if(a<0||b<a)return;
    for(const node of all.slice(a,b+1))dest.append(node);
  }
  const scan=section('scan','סריקה וזיהוי חבר');
  moveRange(scan,scanStart,cameraStart);
  scan.insertBefore(cameraStart,scan.children[1]||null);
  const scanNote=document.createElement('p');scanNote.textContent='זיהוי אוטומטי של מנוי או FLEX. מימוש דורש אישור נפרד.';scan.insertBefore(scanNote,cameraStart);
  const finances=section('finance','תשלומים והכנסות');
  moveRange(finances,financeStart,backupKind.parentElement?.previousElementSibling||null);
  const technical=section('tools','כלי בדיקה מתקדמים');
  mountModeDiagnostics(technical);
  moveRange(technical,backupKind.parentElement,pilotOverview.previousElementSibling);
  moveRange(technical,qaBox,qaBox);
  if(releaseBefore!==releaseAfter)moveRange(technical,releaseBefore?.nextElementSibling||null,releaseAfter);
  if(importBefore!==importAfter)moveRange(technical,importBefore?.nextElementSibling||null,importAfter);
  const flexSection=document.getElementById('owner-flex');
  if(flexSection)panel.insertBefore(flexSection,overview);
  const settings=section('settings','הגדרות העסק');
  function shortcut(parent:Element,label:string,action:()=>void){
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=action;parent.append(b);
  }
  shortcut(settings,'פרטי העסק ושעות הפעילות',()=>{openOwnerSection('business');contentTabs?.choose('create');if(switchEditor('business'))void refreshSettings();editor.scrollIntoView({block:'start'});});
  shortcut(settings,'מחירון מנויים',()=>{openOwnerSection('business');contentTabs?.choose('create');if(switchEditor('prices'))void refreshSettings();editor.scrollIntoView({block:'start'});});
  shortcut(settings,'מחירון שירותים, קישור תורים ותזכורות',()=>{openOwnerSection('business');contentTabs?.choose('create');if(switchEditor('serviceConfig'))void refreshSettings();editor.scrollIntoView({block:'start'});});
  shortcut(settings,'מחירון FLEX',()=>{openOwnerSection('flex');document.getElementById('owner-flex-prices')?.scrollIntoView({block:'start'});});
  const settingsInfo=ownerText('p','מחירון ופרטי העסק טרם נטענו מהשרת.','ff-owner-note');settings.prepend(settingsInfo);
  settings.append(ownerAction('רענון מחירון ופרטי עסק',()=>{void refreshSettings();}));
  const settingsNote=ownerText('p','הגדרות נשמרות כטיוטה ומפורסמות בנפרד. שינוי מחיר כפוף לתזמון והודעה מראש; אין חיוב או שינוי רכישות עבר.','ff-owner-note');settings.append(settingsNote);
  const policies=ownerText('section','','ff-owner-record');policies.append(ownerText('h3','מדיניות המועדון'),ownerText('p','מנוי אישי · יתרה אינה נצברת · שדרוג לפי הפרש מאומת · הורדת מסלול בחידוש הבא.'),ownerText('p','FLEX: מתנה מותנית בתוקף 7 ימים; יתרה ששולמה נשמרת.'),ownerText('p','יום חופש ללא הארכה; היעדרות ארוכה לפי כללי החפיפה. קביעת תורים ב-Calmark בלבד.'));settings.append(policies);
  const more=section('more','עוד · כלי ניהול');
  for(const [key,title] of [['appointments','תורים וחופשות'],['business','הטבות והודעות'],['settings','הגדרות העסק'],['flex','FARBER FLEX'],['overview','מרכז הפיילוט'],['tools','כלי בדיקה מתקדמים']])shortcut(more,title,()=>openOwnerSection(key));
  shortcut(overview,'כלי בדיקה מתקדמים',()=>openOwnerSection('tools'));
  const summary=overview.querySelector('summary');if(summary)summary.textContent='מרכז הפיילוט · משתתפים, בקשות ומשובים';
  technical.append(personalTools);
  ownerHeading.hidden=true;
  if(title instanceof HTMLElement){title.dataset.workspaceTitle='true';title.textContent='ניהול המועדון';}
  const back=document.createElement('button');
  back.type='button';back.className='owner-workspace-back';back.textContent='‹ חזרה לבית המנהל';
  back.onclick=()=>openOwnerSection('home');
  panel.insertBefore(back,title);
  status.classList.add('owner-workspace-status');
  for(const key of ['scan','finance','tools','flex','overview','settings','more','business','appointments','clients']){
    const group=document.getElementById('owner-'+key);
    if(group?.parentElement===panel){group.dataset.ownerWorkspace='true';group.hidden=true;}
  }
  // Present the approved work areas as local tabs with original server controls.
  const financeTabs=ownerTabs(finances,[
    {id:'summary',label:'סקירה',nodes:ownerRange(finances,financeStart,dashboard)},
    {id:'ledger',label:'תשלומים',nodes:ownerRange(finances,manualLedger,activityFilter.parentElement?.previousElementSibling)},
    {id:'history',label:'פעילות',nodes:ownerRange(finances,activityFilter.parentElement,finances.lastElementChild)}
  ]);
  const appointmentGroup=document.getElementById('owner-appointments')!;
  const fixedLast=changesList.previousElementSibling;
  const changesLast=kind.parentElement?.previousElementSibling;
  const appointmentTabs=ownerTabs(appointmentGroup,[
    {id:'calendar',label:'יומן',nodes:[]},
    {id:'fixed',label:'קבועים',nodes:ownerRange(appointmentGroup,bookingList,fixedLast)},
    {id:'absence',label:'חופשות',nodes:ownerRange(appointmentGroup,kind.parentElement,appointmentGroup.lastElementChild)},
    {id:'requests',label:'לטיפול',nodes:ownerRange(appointmentGroup,changesList,changesLast)}
  ]);
  appointmentGroup.querySelector('[data-owner-pane="calendar"]')?.append(calendar);
  if(!appointmentTabs)appointmentGroup.prepend(calendar);
  const businessGroup=document.getElementById('owner-business')!;
  const contentTabs=ownerTabs(businessGroup,[
    {id:'create',label:'יצירת הטבה / הודעה',nodes:[editor]},
    {id:'history',label:'היסטוריה',nodes:ownerRange(businessGroup,contentFilter,businessGroup.lastElementChild)},
    {id:'referrals',label:'חבר מביא חבר',nodes:[]}
  ]);
  const referralPane=businessGroup.querySelector('[data-owner-pane="referrals"]');
  if(referralPane){
    const info=ownerText('p','הפניות ללא הגבלה; זיכוי חד־פעמי של 30 ₪ על החבר הראשון שרכש מנוי או FLEX. יתרה נשמרת.','ff-owner-note');
    const result=ownerText('div','לחץ לטעינת יתרות מאומתות.');
    const feedback=ownerText('p','');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
    const member=document.createElement('input');member.placeholder='מזהה חשבון בדיקה (רשות)';member.dir='ltr';member.setAttribute('aria-label','מזהה חשבון לבדיקה ישירה של זיכוי');
    let token:string|undefined,rows:any[]=[],busy=false;
    const read=async(reset:boolean)=>{
      if(busy||(!reset&&!token))return;
      const target=member.value.trim();
      if(target&&!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(target)){feedback.textContent='מזהה חשבון לא תקין.';return;}
      busy=true;member.disabled=true;feedback.textContent='טוען יתרות מאומתות…';
      let timer:ReturnType<typeof setTimeout>|undefined;
      try{
        const request=api.get('/api/admin/referral-overview',{params:target?{memberId:target}:!reset&&token?{cursor:token}:{}});
        const {data}=await Promise.race([request,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Referral timeout')),12000);})]);
        if(data.mode!=='test'||!Array.isArray(data.items)||data.lifetimeCap!==30||data.reward!==30||data.items.some((r:any)=>!Number.isFinite(r.balance)||typeof r.lifetimeRewarded!=='boolean'||(target&&r.id!==target)))throw Error('Unverified');
        rows=reset?data.items:[...new Map([...rows,...data.items].map(r=>[r.id,r])).values()];token=data.nextToken;
        result.replaceChildren(ownerText('p','יתרות בעמודים שנטענו: '+rows.reduce((s,r)=>s+Number(r.balance),0).toFixed(2)+' ₪'+(token?' · קיימים עמודים נוספים':''),'ff-owner-note'));
        for(const r of rows){
          const card=ownerText('section','','ff-owner-record');
          const bar=document.createElement('progress');bar.max=30;bar.value=r.lifetimeRewarded?30:0;
          card.append(ownerText('strong',r.name),ownerText('p','יתרה: '+r.balance+' ₪ · '+(r.lifetimeRewarded?'ההטבה החד־פעמית כבר הוענקה':'זכאי להטבה ראשונה')),bar);result.append(card);
        }
        if(!rows.length)result.append(ownerText('p','אין ארנקי בדיקה ברשומות שנטענו.'));
        feedback.textContent='הקריאה אומתה · ללא שינוי בנתונים.';
      }catch{feedback.textContent='לא ניתן לאמת את היתרות. נסה שוב. הנתונים הקודמים, אם מוצגים, אינם עדכניים.';}
      finally{clearTimeout(timer);busy=false;member.disabled=false;}
    };
    referralPane.append(info,member,ownerAction('טעינת יתרות חבר מביא חבר',()=>void read(true)),ownerAction('עמוד נוסף',()=>void read(false)),feedback,result);
  }
  const contentQuick=ownerText('div','','ff-owner-quick');
  for(const [k,label] of [['benefit','הטבה אישית'],['message','הודעה'],['prices','מחירון'],['business','פרטי העסק']])contentQuick.append(ownerAction(label,()=>{contentTabs?.choose('create');if(switchEditor(k)&&['prices','business','serviceConfig'].includes(k))void refreshSettings();}));
  businessGroup.querySelector('[data-owner-pane="create"]')?.prepend(contentQuick);
  const referralNote=ownerText('p','חבר מביא חבר: 30 ₪ פעם אחת בלבד על החבר הראשון שרכש מנוי או FLEX. הפניות נוספות ללא זיכוי. רישום דרך רכישה ראשונה מאומתת בלבד.','ff-owner-note');
  businessGroup.querySelector('[data-owner-pane="create"]')?.append(referralNote);
  const clientsGroup=document.getElementById('owner-clients')!;
  const clientsTabs=ownerTabs(clientsGroup,[
    {id:'customers',label:'לקוחות',nodes:ownerRange(clientsGroup,search,memberFilter.previousElementSibling)},
    {id:'members',label:'מנויים',nodes:ownerRange(clientsGroup,memberFilter,list.parentElement===clientsGroup?loadMemberButton.nextElementSibling:null)}
  ]);
  clientsGroup.querySelector('[data-owner-pane="customers"]')?.prepend(loadCustomerButton);
  clientsGroup.querySelector('[data-owner-pane="members"]')?.prepend(loadMemberButton);
  const flexLink=ownerAction('כרטיסיות FLEX',()=>openOwnerSection('flex'));
  clientsGroup.querySelector('.ff-owner-tabs')?.after(flexLink);
  const visualQA=flexSection?.querySelector('.ff-flex-qa');
  if(visualQA)technical.append(visualQA);
  const financeFlex=ownerAction('דוח תשלומי FLEX',()=>{openOwnerSection('flex');flexAdmin.showAnalytics();});
  finances.querySelector('.ff-owner-tabs')?.after(financeFlex);
  // Direct references survive section moves; no lookup of a hidden button.
  const participantNodes=[participantId.parentElement,participantFrequency.parentElement,participantAdd].filter((n):n is HTMLElement=>!!n);
  const pilotGroups=[{id:'summary',label:'סקירה',nodes:[pilotOverview,pilotOverviewRefresh,pilotSafety] as HTMLElement[]},{id:'roster',label:'רשימת הכנה',nodes:[preparationRoster.box]}];
  for(const [path,label] of [['participants','משתתפים'],['feedback','משובים ותקלות']]){
    const controls=pilotLists.get(path);
    if(controls)pilotGroups.push({id:path,label,nodes:[controls.refresh,controls.list,controls.more,...(path==='participants'?participantNodes:[])]});
  }
  for(const group of pilotGroups)for(const node of group.nodes)if(panel.contains(node)&&node.parentElement!==overview)overview.append(node);
  const pilotTabs=ownerTabs(overview,pilotGroups);
  const pilotQuick=ownerText('div','','ff-owner-quick');
  if(pilotTabs){
    for(const [path,label] of [['summary','סקירה'],['participants','משתתפים'],['feedback','משובים ותקלות']]){
      pilotQuick.append(ownerAction(label,()=>{
        pilotTabs.choose(path);status.textContent='';
        if(path==='summary')pilotOverviewRefresh.click();else pilotLists.get(path)?.refresh.click();
      }));
    }
  }
  const openPreparationRoster=()=>{
    if(!openOwnerSection('overview'))return;
    if(pilotTabs?.choose('roster')){preparationRoster.loadIfNeeded();preparationRoster.box.scrollIntoView({block:'start'});}
  };
  const rosterShortcut=ownerAction('רשימת הכנת הפיילוט',openPreparationRoster);
  more.insertBefore(rosterShortcut,more.lastElementChild);
  pilotQuick.prepend(ownerAction('רשימת הכנת הפיילוט',openPreparationRoster));
  pilotQuick.append(ownerAction('כלי בדיקה מתקדמים',()=>openOwnerSection('tools')));
  overview.insertBefore(pilotQuick,overview.children[1]||null);
  const initialized=new Set<string>();
  panel.addEventListener('ff-owner-workspace-open',(event:Event)=>{
    const key=(event as CustomEvent).detail?.key;
    if(initialized.has(key))return;
    initialized.add(key);
    if(key==='clients'&&!selectedMember)loadCustomerButton.click();
    if(key==='finance')financeStart.click();
    if(key==='business'){if(!editorDirty&&!editing&&!pending&&editorKind==='prices'){draftKind.value='benefit';resetEditor();}void loadDrafts(true).catch(()=>{draftNote.textContent='טעינת ההיסטוריה לא אומתה. ניתן לרענן.';});}
    if(key==='appointments'){void refreshCalendar();void loadChanges(true);}
    if(key==='overview'){pilotTabs?.choose('summary');pilotOverviewRefresh.click();if(!pilotSafetyRefresh.disabled)void refreshPilotSafety();}
    if(key==='settings')void refreshSettings();
  });
  panel.dataset.ownerView='home';
  panel.dataset.workspaceReady='true';
  syncOwnerWorkspace(panel);
}
let mountedOwner:string|null=null;
let mountPromise:Promise<void>|null=null;
export function mountOwnerWorkspace(user:Awaited<ReturnType<typeof auth.getUser>>){
  if(!user||user.role!=='owner')return Promise.reject(Error('Owner required'));
  if(mountedOwner&&mountedOwner!==user.userId)return Promise.reject(Error('Reload required'));
  if(mountPromise)return mountPromise;
  mountedOwner=user.userId;
  mountPromise=start(user).then(()=>{
    if(panel.dataset.workspaceReady!=='true')throw Error('Owner workspace not ready');
  }).catch(error=>{
    panel.hidden=true;status.textContent='כלי הניהול לא נטענו. יש לפתוח מחדש את הדף.';
    throw error;
  });
  return mountPromise;
}
