import { newRequestId } from './request-id.js';
import {modernFlexCard,flexProgress,flexGiftPanel} from './flex-modern.js';
import {initialPurchaseControls} from './initial-purchase.js';
import {beginCustomerAction,customerActionBusy} from './ui-actions.js';
// Commercial-only controls; the server's release gate is independently enforced.
const el=(tag,t)=>{const n=document.createElement(tag);if(t!==undefined)n.textContent=t;return n;};
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fmt=v=>new Date(v).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'});
function field(parent,label,type='text'){const l=el('label',label),n=el('input');n.type=type;n.autocomplete='off';l.append(n);parent.append(l);return n;}
function choose(parent,label,options){const l=el('label',label),n=el('select');for(const [value,text] of options){const o=el('option',text);o.value=value;n.append(o);}l.append(n);parent.append(l);return n;}
function setup(parent,api,base,guard=()=>true){
 const box=el('section');box.className='panel';const status=el('p');status.setAttribute('role','status');box.append(status);parent.append(box);
 let busy=false;
 const verify=d=>{if(d?.mode!=='paid')throw Error('Wrong mode');return d;};
 const get=async(path,params)=>verify((await api.get(base+path,params?{params}:undefined)).data);
 const post=async(path,b)=>verify((await api.post(base+path,b)).data);
 const button=(p,title,fn)=>{const b=el('button',title);b.type='button';p.append(b);b.onclick=async()=>{if(busy||!guard())return;const done=beginCustomerAction(b);if(!done)return;busy=true;status.textContent='מאמת מול השרת…';try{await fn();}catch(e){status.textContent=e?.response?.data?.error||'הפעולה לא אומתה. אין ליצור פעולה חדשה לפני בירור.';}finally{busy=false;done();}};return b;};
 const recover=async(key,path,body)=>{
   const old=JSON.parse(sessionStorage.getItem(key)||'null');
   if(old&&(old.path!==path||JSON.stringify(old.payload)!==JSON.stringify(body)))throw Error('Previous request unresolved');
   const pending=old||{path,payload:body,requestId:newRequestId()};
   sessionStorage.setItem(key,JSON.stringify(pending));
   let d;try{d=await post(pending.path,{...pending.payload,requestId:pending.requestId});}catch(e){if(!old&&[400,401,403].includes(e?.response?.status))sessionStorage.removeItem(key);throw e;}
   if(d.id!==pending.requestId&&!(d.duplicate===true&&d.requestedId===pending.requestId&&uuid.test(d.id)))throw Error('Unverified');
   sessionStorage.removeItem(key);return d;
 };
 return {box,status,get,post,button,recover};
}
const states={pending:'ממתין לאישור',approved:'סדרה פנימית מאושרת',pendingVerification:'ממתין לאימות',verified:'אומת ידנית',rejected:'נדחה',cancelled:'בוטל',withdrawn:'נמשך',cancelledNoShows:'בוטל בעקבות אי הגעה',holding:'מושהה זמנית',cancelledMembership:'בוטל עם סיום חברות'};
export function mountPaidCalendarCustomer(parent,api,userId){
 const {box,status,get,post,button,recover}=setup(parent,api,'/api/paid-pilot');
 box.prepend(el('h3','תורים ובקשות'),el('p','Calmark הוא היומן הקובע. אין שריון או שינוי אוטומטי.'));
 const history=el('div');box.append(history);let offset=null;
 let serial=0,busyRead=false,fingerprint=null,expanded=false;
 const canRefresh=()=>box.isConnected&&document.visibilityState==='visible'&&navigator.onLine&&
   !customerActionBusy()&&!expanded&&!history.querySelector('button:disabled')&&!history.contains(document.activeElement);
 async function load(reset=true,background=false){
  if(background&&(!canRefresh()||busyRead))return;
  const request=++serial;
  busyRead=true;
  let timer;
  try{
  const d=await Promise.race([
    get('/appointment-requests',reset?undefined:{offset:String(offset)}),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Appointment history timeout')),background?4000:10000);})
  ]);
  if(!box.isConnected||serial!==request||(background&&!canRefresh()))return;
  if(!Array.isArray(d.items))throw Error('Invalid');
  const signature=JSON.stringify([d.items,d.next]);
  if(background&&signature===fingerprint)return;
  if(reset)history.replaceChildren();
  for(const item of d.items){
   const card=el('div');card.append(el('strong',(item.kind==='fixed'?'תור קבוע':'שינוי / ביטול')+' · '+(states[item.status]||item.status)),el('p',fmt(item.firstAt||item.appointmentAt)));
   for(const o of item.occurrences||[]){const t=Date.parse(o.at)-Date.now();card.append(el('p',fmt(o.at)+' · '+(o.needsRecoordination?'נדרש תיאום מחדש':o.manualVerified?'אומת מול היומן':'טרם אומת')+(o.manualVerified&&!o.needsRecoordination&&t>0&&t<=86400000?' · תזכורת: התור מתקרב':'')));}
   if(item.kind==='fixed'&&item.status==='pending')button(card,'משיכת בקשה',async()=>{await post('/fixed-requests/'+item.id+'/withdraw',{});await load();});history.append(card);
  }
  offset=d.next;
  if(reset){fingerprint=signature;expanded=false;}else expanded=true;
  if(!background)status.textContent='בקשות נטענו · ללא סנכרון.';
  }finally{clearTimeout(timer);if(serial===request)busyRead=false;}
 }
 const historyTimer=setInterval(()=>{
   if(!box.isConnected){clearInterval(historyTimer);return;}
   if(canRefresh())void load(true,true).catch(()=>{/* Retain last verified history. */});
 },8000);
 button(box,'רענון בקשות',()=>load());button(box,'בקשות נוספות',async()=>{if(offset!=null)await load(false);});
 const first=field(box,'מועד ראשון','datetime-local'),weeks=choose(box,'תדירות',[[1,'שבועי'],[2,'דו שבועי'],[3,'כל שלושה שבועות'],[4,'כל ארבעה שבועות']]),key='ff-paid-calendar:'+userId;
 button(box,'שליחת בקשת סדרה',async()=>{if(!first.value)throw Error('Missing date');await recover(key,'/fixed-requests',{firstAt:new Date(first.value).toISOString(),weeks:Number(weeks.value)});await load();});
 const at=field(box,'מועד התור הקיים','datetime-local'),action=choose(box,'בקשה',[['cancel','ביטול'],['reschedule','שינוי']]),proposed=field(box,'מועד חלופי','datetime-local');
 button(box,'שליחת בקשת שינוי / ביטול',async()=>{if(!at.value||(action.value==='reschedule'&&!proposed.value))throw Error('Missing date');await recover(key,'/appointment-change-requests',{appointmentAt:new Date(at.value).toISOString(),action:action.value,...(action.value==='reschedule'?{proposedAt:new Date(proposed.value).toISOString()}:{})});await load();});
 button(box,'בירור בקשה קודמת',async()=>{const p=JSON.parse(sessionStorage.getItem(key)||'null');if(!p){status.textContent='אין בקשה ממתינה במכשיר';return;}await recover(key,p.path,p.payload);await load();});
 void load().catch(()=>{status.textContent='טעינת בקשות לא אומתה.';});
}
export function mountPaidFlexCustomer(parent,api,userId,page,bookingURL,access,displayName){
 const {box,status,get,button,recover}=setup(parent,api,'/api/paid-pilot');box.prepend(el('h3','FARBER FLEX'));
 const summary=el('div');box.append(summary);let m=null;
 async function load(){const d=await get('/flex/me');m=d.summary;summary.replaceChildren();
  if(!m){if(page==='מנויים'&&access.allowed&&access.firstPaidPilotStage===true){summary.append(el('p','רכישת FLEX אינה זמינה בשלב הראשון של הפיילוט'));}else if(page==='מנויים'&&access.allowed){const catalog=await get('/flex/catalog');for(const n of [10,11,12])summary.append(el('p','FLEX '+n+' · '+catalog.prices[n]+' ₪ · '+catalog.days[n]+' ימי יעד · תוספת זקן 30 ₪ · תשלום במספרה בלבד'));}else summary.append(el('p','אין כרטיסיית FLEX רשומה'));return;}
  summary.append(modernFlexCard(m,displayName,userId,page==='כרטיס'),flexProgress(m),flexGiftPanel(m,'paid:'+userId,true),el('strong','FLEX '+m.size),el('p',m.remaining+' תספורות בתשלום שנותרו · '+(m.paidCompleted??m.paidUsed)+'/'+m.paidQuota+' בוצעו · הפחתות אי הגעה '+(m.penaltyCount||0)),el('p','יעד '+m.goal+' · מתנה: '+({available:'זמינה',locked:'נעולה',used:'מומשה',expired:'פגה',missed:'היעד חלף',review:'בבירור'}[m.giftState]||'בבירור')),el('p','יתרת השירות בתשלום נשמרת גם לאחר יעד המתנה. תוספת זקן: 30 ₪.'));
  if(m.giftExpiry)summary.append(el('p','חלון מתנה עד '+m.giftExpiry));for(const r of m.reminders||[])summary.append(el('p',r));
  if(!m.closed&&!access.suspended&&!access.rightsOnly){const a=el('a','קביעת תור ב-Calmark');a.href=bookingURL;a.target='_blank';a.rel='noopener';a.className='gold';summary.append(a);}
  if(m.cancelRequest)summary.append(el('p','בקשת ביטול בבירור; לא בוצע החזר אוטומטי'));
 }
 button(box,'רענון FLEX',load);
 if(page==='פרופיל')button(box,'בקשת ביטול FLEX / בירור',async()=>{if(!m||m.closed)return;if(!window.confirm('לשלוח בקשת ביטול? החזר אינו אוטומטי.'))return;await recover('ff-paid-flex-cancel:'+userId,'/flex/cancel',{});await load();});
 void load().catch(()=>{status.textContent='נתוני FLEX לא אומתו.';});
}
export function mountPaidOperationsAdmin(parent,api,guard,selectedId,termsVersion){
 const {box,status,get,post,button,recover}=setup(parent,api,'/api/admin/paid-pilot',guard);
 box.prepend(el('h3','FLEX ותורים · סביבת אמת'),el('p','הפעולות מושבתות עד לאישור שחרור; אין סליקה ואין סנכרון.'));
 const id=field(box,'מזהה חשבון FLEX');id.dir='ltr';const getId=()=>{const x=id.value.trim();if(!uuid.test(x))throw Error('Invalid ID');return x;};
 button(box,'שימוש בחשבון שנבחר בניהול',async()=>{const target=selectedId();if(!uuid.test(target))throw Error('Invalid ID');id.value=target;id.dispatchEvent(new Event('input'));await load();});
 let m=null,mId=null,catalog=null;const summary=el('p');box.append(summary);
 async function load(){const target=getId(),d=await get('/flex/'+target);m=d.summary;mId=target;summary.textContent=m?'FLEX '+m.size+' · יתרה '+m.remaining+' · מתנה '+m.giftState+' · החזר מקסימלי '+(m.refundMaxAgorot/100)+' ₪':'אין כרטיסייה';visits.replaceChildren(new Option('בחר מימוש',''));for(const visit of m?.visits||[])visits.add(new Option(visit.date+' · '+visit.kind,visit.id));status.textContent='נתוני FLEX אומתו';}
 const size=choose(box,'גודל כרטיסייה',[[10,'FLEX 10'],[11,'FLEX 11'],[12,'FLEX 12']]),channel=choose(box,'תשלום חיצוני',[['cash','מזומן'],['terminal','מסוף']]),reference=field(box,'אסמכתה חיצונית'),received=field(box,'התקבול התקבל מחוץ לאפליקציה','checkbox'),adult=field(box,'אומת משתתף והסכמת הורה במידת הצורך','checkbox'),consent=field(box,'הסכמה מתועדת','checkbox'),quote=el('p');box.append(quote);
 const referral=field(box,'קוד חבר ברכישה ראשונה (לא חובה)');referral.dir='ltr';referral.maxLength=36;id.addEventListener('input',()=>{referral.value='';});
 const initial=initialPurchaseControls(box);initial.setQuote(null);initial.box.addEventListener('change',()=>{received.checked=false;});initial.box.addEventListener('input',()=>{received.checked=false;});id.addEventListener('input',()=>initial.reset());
 button(box,'טעינת מחיר FLEX',async()=>{catalog=await get('/flex/catalog');initial.setQuote(catalog.available?catalog.prices[size.value]:null);quote.textContent=catalog.available?'מחיר: '+catalog.prices[size.value]+' ₪':'מחירון חסום';received.checked=false;});
 size.onchange=()=>{catalog=null;initial.setQuote(null);quote.textContent='יש לטעון מחיר מחדש';received.checked=false;};reference.oninput=()=>{received.checked=false;};id.oninput=()=>{m=null;mId=null;received.checked=false;adult.checked=false;consent.checked=false;};
 const reason=field(box,'סיבה לפעולה'),visits=choose(box,'מימוש להחזרה',[]),days=field(box,'ימי הארכה','number'),refund=field(box,'החזר בשקלים','number'),refundRef=field(box,'אסמכתת החזר'),returned=field(box,'החזר בוצע מחוץ לאפליקציה','checkbox'),key='ff-paid-flex-owner-v1';
 refund.oninput=refundRef.oninput=()=>{returned.checked=false;};id.addEventListener('input',()=>{returned.checked=false;});channel.onchange=()=>{received.checked=false;};
 async function act(body){const target=getId();const d=await recover(key,'/flex/'+target,body);if(d.charged!==false)throw Error('Unexpected charge');await load();}
 button(box,'טעינת חשבון FLEX',load);
 button(box,'רישום תקבול FLEX',async()=>{if(mId!==getId()||!catalog?.available||!received.checked||!adult.checked||!consent.checked||!reference.value.trim())throw Error('Missing approval');const first=initial.payload(catalog.prices[size.value]);if(!window.confirm('לאשר תקבול חיצוני לחשבון המסתיים ב־'+getId().slice(-8)+' בסך '+(first.collectedNow??catalog.prices[size.value])+' ₪?'))return;await act({action:'purchase',size:Number(size.value),price:catalog.prices[size.value],priceRevision:catalog.revision,channel:channel.value,reference:reference.value.trim(),received:true,adult:true,consent:true,version:termsVersion(),...(referral.value.trim()?{referralCode:referral.value.trim().toLowerCase()}:{}),...first});received.checked=false;referral.value='';initial.reset();});
 button(box,'מימוש FLEX',async()=>{if(mId!==getId()||!m||m.closed||!window.confirm('לאשר מימוש אחד?'))return;await act({action:'redeem'});});
 button(box,'החזרת מימוש',async()=>{if(mId!==getId()||!visits.value||!reason.value.trim())throw Error('Missing');await act({action:'restore',visitId:visits.value,reason:reason.value.trim()});});
 button(box,'הארכת יעד',async()=>{if(mId!==getId()||!reason.value.trim())throw Error('Missing');await act({action:'extend',days:Number(days.value),reason:reason.value.trim()});});
 button(box,'תיעוד ביטול מאוחר',async()=>{if(mId!==getId()||!reason.value.trim())throw Error('Missing');await act({action:'lateCancel',reason:reason.value.trim()});});
 button(box,'אישור החזר FLEX',async()=>{if(mId!==getId()||!m?.cancelRequest||!returned.checked||!reason.value.trim()||!refundRef.value.trim())throw Error('Missing');if(!window.confirm('ההחזר בוצע בפועל מחוץ לאפליקציה?'))return;await act({action:'refundReview',decision:'approved',reason:reason.value.trim(),refundAgorot:Math.round(Number(refund.value)*100),reference:refundRef.value.trim(),returned:true});returned.checked=false;});
 button(box,'דחיית בקשת ביטול FLEX',async()=>{if(mId!==getId()||!m?.cancelRequest||!reason.value.trim())throw Error('Missing');await act({action:'refundReview',decision:'declined',reason:reason.value.trim()});});
 button(box,'בירור פעולת FLEX קודמת',async()=>{const p=JSON.parse(sessionStorage.getItem(key)||'null');if(!p){status.textContent='אין פעולה ממתינה';return;}const d=await get(p.path+'/receipt',{requestId:p.requestId});if(!d.verified){status.textContent='אסמכתה טרם אומתה; אין לרשום תקבול חדש';return;}sessionStorage.removeItem(key);status.textContent='הפעולה הקודמת אומתה';});
 button(box,'ניסיון חוזר עם אותה אסמכתה',async()=>{const p=JSON.parse(sessionStorage.getItem(key)||'null');if(!p)return;await recover(key,p.path,p.payload);status.textContent='הפעולה אומתה';});
 const ledger=el('div'),totals=el('p','טרם נטען דוח FLEX');box.append(totals,ledger);let cursor=null;const seen=new Map();
 async function loadLedger(reset){
   const d=await get('/flex/ledger',reset?undefined:{cursor});
   if(!Array.isArray(d.items)||!d.items.every(r=>typeof r.reference==='string'&&uuid.test(r.memberId)&&Number.isSafeInteger(r.amountAgorot)))throw Error('Invalid ledger');
   if(reset){ledger.replaceChildren();seen.clear();}
   for(const r of d.items){const key=r.reference.toUpperCase();if(seen.has(key))continue;seen.set(key,r.amountAgorot);ledger.append(el('p',r.reference+' · '+(r.amountAgorot/100).toFixed(2)+' ₪'));}
   cursor=d.nextToken;const amounts=[...seen.values()],gross=amounts.reduce((n,a)=>n+Math.max(a,0),0),refund=amounts.reduce((n,a)=>n+Math.max(-a,0),0);
   totals.textContent='FLEX · תקבולים '+(gross/100).toFixed(2)+' ₪ · החזרים '+(refund/100).toFixed(2)+' ₪ · נטו '+((gross-refund)/100).toFixed(2)+' ₪ · '+(cursor?'חלקי: עמודים שנטענו בלבד':'כל העמודים שנטענו; לא צילום מצב חשבונאי');
   status.textContent='דוח FLEX פנימי; אינו מסמך מס.';
 }
 button(box,'דוח FLEX',()=>loadLedger(true));button(box,'עוד תקבולים',async()=>{if(cursor)await loadLedger(false);});
 const list=el('div');box.append(el('h4','תורים · אימות ידני'),list);let fixedCursor=null,changeCursor=null;
 async function calendars(reset=true,kind='fixed'){
  const d=await get(kind==='fixed'?'/fixed-requests':'/appointment-change-requests',reset?undefined:{cursor:kind==='fixed'?fixedCursor:changeCursor});if(reset)list.replaceChildren();
  for(const r of d.items||[]){
   const card=el('div');card.append(el('strong',(r.customerName||String(r.customerId).slice(-8))+' · '+(states[r.status]||r.status)),el('p',fmt(r.firstAt||r.appointmentAt)));
   if(kind==='fixed'&&r.status==='pending')for(const decision of ['approved','rejected'])button(card,decision==='approved'?'אישור סדרה פנימי':'דחייה',async()=>{await post('/fixed-requests/'+r.id+'/decision',{decision});await calendars();});
   if(kind==='fixed'&&r.status==='approved'){
    for(const o of r.occurrences||[]){card.append(el('p',fmt(o.at)+' · '+(o.manualVerified?'אומת':o.needsRecoordination?'נדרש תיאום':'טרם אומת')));if(!o.needsRecoordination)button(card,o.manualVerified?'ביטול אימות':'אימות מול Calmark',async()=>{if(!window.confirm('בדקת את המועד ביומן? אין שינוי חיצוני.'))return;await post('/fixed-requests/'+r.id+'/manual-check',{occurrenceAt:o.at,confirmed:!o.manualVerified,expectedRevision:r.revision});await calendars();});}
    button(card,'ביטול סדרה פנימית',async()=>{const why=prompt('סיבת הביטול');if(why?.trim()){await post('/fixed-requests/'+r.id+'/cancel',{reason:why});await calendars();}});
    const occurrence=choose(card,'מופע לשינוי או אי-הגעה',[...((r.occurrences||[]).filter(o=>!o.moved)).map(o=>[o.at,fmt(o.at)]),...(r.pastOccurrences||[]).map(o=>[o.at,fmt(o.at)+' · עבר'])]),newAt=field(card,'מועד חלופי','datetime-local');
    button(card,'תיעוד שינוי',async()=>{if(!newAt.value||!window.confirm('אומת מול היומן?'))return;await post('/fixed-requests/'+r.id+'/attendance',{action:'reschedule',occurrenceAt:occurrence.value,proposedAt:new Date(newAt.value).toISOString()});await calendars();});
    button(card,'תיעוד אי-הגעה',async()=>{if(!window.confirm('אי ההגעה אומתה מול היומן?'))return;await post('/fixed-requests/'+r.id+'/attendance',{action:'noShow',occurrenceAt:occurrence.value});await calendars();});
   }
   if(kind==='change'&&r.status==='pendingVerification')for(const decision of ['verified','rejected'])button(card,decision==='verified'?'אימות טיפול מול היומן':'דחייה',async()=>{if(decision==='verified'&&!window.confirm('הטיפול בוצע ביומן החיצוני?'))return;const note=prompt('הערה');if(note?.trim()){await post('/appointment-change-requests/'+r.id+'/review',{decision,note});await calendars(true,'change');}});
   list.append(card);
  }
  if(kind==='fixed')fixedCursor=d.nextToken;else changeCursor=d.nextToken;status.textContent='רשומות נטענו; אין שינוי ב-Calmark.';
 }
 button(box,'טעינת סדרות',()=>calendars());button(box,'סדרות נוספות',async()=>{if(fixedCursor)await calendars(false);});button(box,'בקשות שינוי וביטול',()=>calendars(true,'change'));button(box,'בקשות נוספות',async()=>{if(changeCursor)await calendars(false,'change');});
 const absence=choose(box,'סוג היעדרות',[['dayOff','יום חופש'],['vacation','חופשה'],['unexpected','היעדרות בלתי צפויה']]),from=field(box,'תחילה','date'),to=field(box,'סיום','date'),absenceList=el('div');box.append(absenceList);
 async function loadAbsences(){const d=await get('/absences');absenceList.replaceChildren();for(const r of d.items||[]){const row=el('div');row.append(el('p',r.startDate+' — '+r.endDate+' · '+r.status));if(r.status==='draft')button(row,'פרסום היעדרות',async()=>{if(!window.confirm('לפרסם היעדרות ולהחיל את כללי הארכת השירות? אין שינוי ב-Calmark.'))return;await post('/absences/'+r.id+'/publish',{});await loadAbsences();});absenceList.append(row);}}
 button(box,'שמירת טיוטת היעדרות',async()=>{if(!from.value||(absence.value!=='dayOff'&&!to.value))throw Error('Missing dates');await recover('ff-paid-absence-v1','/absences',{kind:absence.value,startDate:from.value,endDate:absence.value==='dayOff'?from.value:to.value});await loadAbsences();});
 button(box,'טעינת היעדרויות',loadAbsences);
}
