import { newRequestId } from './request-id.js';
import {mountPaidOperationsAdmin} from './paid-operations.js';
import {mountPrivacyAdmin} from './paid-privacy.js';
import {initialPurchaseControls} from './initial-purchase.js';
import {openMemberScanner,createMemberImagePicker,isPaidMemberCode} from './member-scanner.js';
// Commercial controls are rendered but never enabled without verified server release.
export function mountPaidAdmin(parent,api,onPaymentRecorded){
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const section=el('section');section.className='panel';section.dir='rtl';
  section.append(el('h3','ניהול פיילוט · סביבת אמת'),el('p','תיעוד תשלום חיצוני בלבד. אין כאן סליקת כרטיס אשראי.'));
  const status=el('p','נעול עד אימות תנאים, הנהלת חשבונות, קבלה ושחרור');status.setAttribute('role','status');
  const verify=el('button','בדיקת הרשאת שחרור');verify.type='button';
  const fields=el('fieldset');fields.disabled=true;
  const notice=el('p');notice.setAttribute('role','status');
  section.append(status,verify,fields,notice);parent.append(section);
  let released=false,busy=false,termsVersion='',quote=null,pending=null,ledgerCursor=null,control=null,participants=[];
  const pendingKey='ff-paid-owner-payment-v1';
  let recoveryAvailable=true;
  try{pending=JSON.parse(sessionStorage.getItem(pendingKey)||'null');}catch{recoveryAvailable=false;}
  function savePending(value){if(value)sessionStorage.setItem(pendingKey,JSON.stringify(value));else sessionStorage.removeItem(pendingKey);pending=value;}
  function input(label,type='text'){
    const l=el('label',label),n=el('input');n.type=type;n.autocomplete='off';l.append(n);fields.append(l);return n;
  }
  function choose(label,options){
    const l=el('label',label),n=el('select');for(const [v,t] of options){const o=el('option',t);o.value=v;n.append(o);}l.append(n);fields.append(l);return n;
  }
  const buttons=[];
  function button(label,fn){
    const b=el('button',label);b.type='button';buttons.push(b);fields.append(b);
    b.onclick=async()=>{if(!released||busy)return;busy=true;fields.disabled=true;notice.textContent='ממתין לאימות השרת';try{await fn();}catch{notice.textContent='הפעולה לא אומתה. אין לבצע תשלום נוסף לפני בירור.';}finally{busy=false;fields.disabled=!released;}};
    return b;
  }
  function heading(t){fields.append(el('h4',t));}
  function ensure(ok){if(!ok)throw Error('Invalid response');}
  const root='/api/admin/paid-pilot';
  const get=async(path,params)=>{const {data}=await api.get(root+path,params?{params}:undefined);return data;};
  const post=async(path,body)=>{const {data}=await api.post(root+path,body);return data;};
  const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  heading('הזמנה אישית לפיילוט');
  const inviteEmail=input('המייל האישי של הלקוח','email');inviteEmail.dir='ltr';
  const invitePlan=choose('מסלול מומלץ',[['BASIC','BASIC'],['PLUS','PLUS'],['VIP','VIP']]);
  const inviteFrequency=choose('תדירות לקוח',[['weekly','שבועי'],['biweekly','דו שבועי'],['threeWeeks','כל שלושה שבועות'],['monthly','חודשי'],['nonMember','ללא מנוי']]);
  const inviteAdult=input('אימתתי שהלקוח בגיר','checkbox');
  const inviteLink=input('קישור אישי לשיתוף');inviteLink.readOnly=true;inviteLink.dir='ltr';
  const inviteList=el('div');fields.append(el('p','ההזמנה תקפה לשבעה ימים למייל המאומת בלבד. אינה מפעילה מנוי או מחייבת תשלום. בשלב הראשון BASIC בלבד.'),inviteList);
  button('יצירת קישור אישי',async()=>{ensure(inviteEmail.value.trim()&&inviteAdult.checked);const d=await post('/invitation',{action:'create',email:inviteEmail.value.trim(),tier:invitePlan.value,frequency:inviteFrequency.value,adultVerified:true});ensure(d.mode==='paid'&&uuid.test(d.invitation?.linkId)&&d.invitation.status==='open');inviteLink.value=location.origin+'/?ff_invite='+encodeURIComponent(d.invitation.linkId);notice.textContent='ההזמנה נוצרה. אפשר לשתף את הקישור.';});
  button('העתקת קישור אישי',async()=>{ensure(inviteLink.value);await navigator.clipboard.writeText(inviteLink.value);notice.textContent='הקישור הועתק';});
  button('ביטול הזמנה לפי מייל',async()=>{ensure(inviteEmail.value.trim());if(!window.confirm('לבטל את ההזמנה הפתוחה?'))return;const d=await post('/invitation',{action:'revoke',email:inviteEmail.value.trim()});ensure(d.mode==='paid'&&d.invitation?.status==='revoked');inviteLink.value='';notice.textContent='ההזמנה בוטלה';});
  button('טעינת הזמנות',async()=>{const d=await get('/invitations');ensure(d.mode==='paid'&&Array.isArray(d.items));inviteList.replaceChildren();for(const r of d.items){const row=el('div');row.append(el('p',r.maskedEmail+' · '+r.recommendedTier+' · '+({open:'פתוחה',expired:'פגה',revoked:'בוטלה',selected:'נבחר מסלול'}[r.status]||r.status)));if(r.status==='open'&&uuid.test(r.linkId)){const copy=el('button','העתקת קישור');copy.type='button';copy.onclick=async()=>{inviteLink.value=location.origin+'/?ff_invite='+encodeURIComponent(r.linkId);try{await navigator.clipboard.writeText(inviteLink.value);notice.textContent='הקישור הועתק';}catch{inviteLink.focus();inviteLink.select();notice.textContent='אפשר להעתיק את הקישור ידנית';}};row.append(copy);}if(r.status==='selected'&&uuid.test(r.memberId)){const use=el('button','בחירת לקוח לתיעוד תשלום');use.type='button';use.onclick=()=>{id.value=r.memberId;id.dispatchEvent(new Event('input'));if(r.selectedTier){plan.value=r.selectedTier;plan.dispatchEvent(new Event('change'));}notice.textContent='הלקוח והמסלול נבחרו; יש לאמת תקבול אמיתי.';};row.append(use);}inviteList.append(row);}if(d.nextToken)inviteList.append(el('p','מוצגות עד 50 רשומות ראשונות.'));});
  heading('משתתפים ואישור הצטרפות');
  const id=input('מזהה חשבון מאומת');id.dir='ltr';
  const frequency=choose('תדירות',[['weekly','שבועי'],['biweekly','דו שבועי'],['threeWeeks','כל שלושה שבועות'],['monthly','חודשי'],['nonMember','ללא מנוי']]);
  const age=choose('גיל המשתתף',[['adult','בגיר'],['minor','קטין']]);
  const adult=input('אומת כי המשתתף בגיר','checkbox'),consent=input('תועדה הסכמה לגרסת התנאים המאושרת','checkbox'),guardian=input('אומתה הסכמת הורה/אפוטרופוס מחוץ לאפליקציה','checkbox'),guardianRef=input('אסמכתת הסכמת הורה — ללא תעודת זהות');
  fields.append(el('p','שלב ראשון: בגיר מאומת אחד במסלול BASIC בלבד. נדרשים חשבון נפרד מ-TEST, מפתח גיבוי תקין והסכמה מתועדת. אין לצרף קטין או לסמן קטין כבגיר. הרחבה מחייבת אישור וגרסה נפרדים.'));
  age.onchange=()=>{adult.checked=guardian.checked=consent.checked=false;guardianRef.value='';};
  const list=el('div');fields.append(list);
  async function refresh(){
    const d=await get('/participants');ensure(d.mode==='paid'&&Array.isArray(d.participants)&&Number.isSafeInteger(d.capacity));participants=d.participants;
    list.replaceChildren(el('p','משתתפים: '+participants.length+'/'+d.capacity));
    for(const p of participants){const row=el('p',p.id+' · '+p.status+' · '+new Date(p.endAt).toLocaleDateString('he-IL'));list.append(row);}
  }
  button('טעינת משתתפים',async()=>{await refresh();notice.textContent='הרשימה נטענה';});
  button('צירוף משתתף',async()=>{ensure(uuid.test(id.value)&&consent.checked&&(age.value==='minor'?guardian.checked&&guardianRef.value.trim():adult.checked));const d=await post('/participants',{customerId:id.value,frequency:frequency.value,age:age.value,adultVerified:adult.checked,guardianVerified:guardian.checked,guardianReference:guardianRef.value.trim(),consentRecorded:true,termsVersion});ensure(d.mode==='paid');adult.checked=false;guardian.checked=false;guardianRef.value='';consent.checked=false;await refresh();notice.textContent='הצירוף אומת';});
  const reason=input('סיבה לשינוי גישה / בקרה');
  button('השעיה או חידוש גישה',async()=>{const p=participants.find(x=>x.id===id.value);ensure(p&&reason.value.trim());const d=await post('/participants/'+p.id+'/access',{status:p.status==='active'?'suspended':'active',expectedStatus:p.status,expectedEndAt:p.endAt,reason:reason.value});ensure(d.mode==='paid');await refresh();notice.textContent='מצב הגישה אומת';});
  mountPrivacyAdmin(fields,api,()=>id.value.trim());
  heading('בקרת חירום');
  const controlStatus=el('p','טרם נטען מצב הבקרה');fields.append(controlStatus);
  button('טעינת מצב בקרה',async()=>{control=await get('/control');ensure(control.mode==='paid');controlStatus.textContent=control.paused?'מושהה':'פעיל';notice.textContent='מצב הבקרה נטען';});
  button('השהיה או חידוש צירוף ותשלומים',async()=>{ensure(control&&reason.value.trim());control=await post('/control',{paused:!control.paused,expectedRevision:control.revision,reason:reason.value});ensure(control.mode==='paid');controlStatus.textContent=control.paused?'מושהה':'פעיל';notice.textContent='מצב הבקרה אומת';});
  heading('תשלום חיצוני ומימוש');
  const plan=choose('מסלול',[['BASIC','BASIC'],['PLUS','PLUS'],['VIP','VIP']]);
  const channel=choose('אמצעי תשלום',[['cash','מזומן'],['terminal','מסוף']]);
  const reference=input('אסמכתה חיצונית');reference.dir='ltr';
  const referral=input('קוד חבר ברכישה ראשונה (לא חובה)');referral.dir='ltr';referral.maxLength=36;
  const received=input('אישור שהתקבול התקבל מחוץ לאפליקציה','checkbox');
  const initial=initialPurchaseControls(fields);initial.setQuote(null,false);initial.box.addEventListener('change',()=>{received.checked=false;});initial.box.addEventListener('input',()=>{received.checked=false;});
  const quoteText=el('p','טרם נטענה הצעת מחיר');fields.append(quoteText);
  const request=input('מזהה פעולה לבירור לאחר תקלה');request.dir='ltr';
  const acceptanceStatus=el('p');acceptanceStatus.setAttribute('role','status');fields.append(acceptanceStatus);
  function startAcceptance(){if(typeof onPaymentRecorded!=='function')return;try{onPaymentRecorded(message=>{if(acceptanceStatus.isConnected)acceptanceStatus.textContent='קבלה אוטומטית: '+message;});}catch{acceptanceStatus.textContent='ניתן לאמת ידנית במרכז הקבלה; אין לבצע רישום נוסף.';}}
  if(pending){request.value=pending.requestId;id.value=pending.id;notice.textContent='קיימת פעולה קודמת שלא אומתה. יש לבצע בירור לפני רישום נוסף.';}
  function invalidate(){quote=null;initial.setQuote(null,false);received.checked=false;reference.value='';quoteText.textContent='יש לטעון מחיר מחדש';}
  id.addEventListener('input',()=>{invalidate();referral.value='';adult.checked=false;guardian.checked=false;guardianRef.value='';consent.checked=false;});plan.addEventListener('change',invalidate);channel.addEventListener('change',()=>{received.checked=false;});reference.addEventListener('input',()=>{received.checked=false;});
  button('טעינת הצעת מחיר',async()=>{ensure(uuid.test(id.value)&&!pending);const d=await get('/'+id.value+'/quote',{tier:plan.value});ensure(Number.isFinite(d.amount)&&Number.isSafeInteger(d.revision)&&['purchase','change'].includes(d.action));quote={id:id.value,tier:plan.value,...d};initial.setQuote(d.amount,d.action==='purchase');received.checked=false;quoteText.textContent='מחיר לאישור: '+d.amount+' ₪'+(d.pendingTier?' · מסלול שתוכנן לחידוש: '+d.pendingTier:'');notice.textContent='המחיר אומת';});
  button('רישום תקבול שהתקבל',async()=>{
    ensure(!pending&&!redemption&&!restoration&&quote&&quote.id===id.value&&quote.tier===plan.value&&received.checked&&reference.value.trim());
    ensure(recoveryAvailable);const requestId=newRequestId();request.value=requestId;
    const code=referral.value.trim().toLowerCase();ensure(!code||(quote.action==='purchase'&&uuid.test(code)));
    const body={action:quote.action,tier:quote.tier,requestId,revision:quote.revision,amountAgorot:Math.round(quote.amount*100),reference:reference.value.trim(),channel:channel.value,termsVersion,received:true,...(code?{referralCode:code}:{}),...initial.payload(quote.amount)};
    savePending({id:id.value,requestId,body});
    const d=await post('/'+pending.id+'/payment',body);ensure(d.mode==='paid'&&d.externalPaymentRecorded===true&&d.id===requestId);
    savePending(null);received.checked=false;referral.value='';invalidate();notice.textContent='רישום התקבול אומת; לא בוצע חיוב באפליקציה';startAcceptance();
  });
  button('בירור אסמכתת פעולה',async()=>{const target=pending?.id||id.value,requestId=pending?.requestId||request.value;ensure(uuid.test(target)&&uuid.test(requestId));const d=await get('/'+target+'/receipt',{requestId});ensure(d.mode==='paid');if(d.verified){savePending(null);received.checked=false;invalidate();notice.textContent='התקבול כבר רשום; אין לרשום אותו שוב';startAcceptance();}else{notice.textContent='טרם אומתה אסמכתה. אין לבצע פעולה חוזרת עם מזהה חדש.';}});
  button('ניסיון רישום חוזר עם אותו מזהה בלבד',async()=>{
    ensure(recoveryAvailable&&pending?.body&&uuid.test(pending.id)&&pending.body.requestId===pending.requestId);
    const d=await post('/'+pending.id+'/payment',pending.body);
    ensure(d.mode==='paid'&&d.externalPaymentRecorded===true&&d.id===pending.requestId);
    savePending(null);received.checked=false;invalidate();notice.textContent='רישום התקבול אומת ללא חיוב נוסף';startAcceptance();
  });
  const memberSummary=el('p','טרם נטענה יתרת מנוי');fields.append(memberSummary);
  async function loadMember(target){
    ensure(uuid.test(target));const d=await get('/'+target+'/member');ensure(d.mode==='paid');
    const m=d.summary;memberSummary.textContent=m?m.tier+' · '+m.status+' · נוצלו '+m.used+'/'+m.quota+' · יתרה '+m.remaining+' · חידוש '+(m.renewalDate||'—')+(m.pendingTier?' · מסלול הבא: '+m.pendingTier:''):'אין מנוי';
  }
  button('טעינת יתרת מנוי',async()=>{await loadMember(id.value);notice.textContent='יתרה נטענה';});
  const identifyPaid=async code=>{
    if(!released||!isPaidMemberCode(code)||pending||redemption||restoration)throw Error('Scan blocked');
    const target=code.slice('FF-PAID:'.length);
    const [member,flex]=await Promise.all([get('/'+target+'/member'),get('/flex/'+target)]);
    ensure(member.mode==='paid'&&flex.mode==='paid'&&(member.summary||flex.summary));
    if(!released||!section.isConnected||section.closest('[hidden]'))throw Error('Scan closed');
    id.value=target;id.dispatchEvent(new Event('input'));await loadMember(target);
    notice.textContent=flex.summary&&!flex.summary.closed?'זוהתה כרטיסיית FLEX. טען את החשבון בכלי FLEX לפני מימוש.':'זוהה מנוי. לא בוצע מימוש.';
  };
  const report=message=>{notice.textContent=message;};
  const picker=createMemberImagePicker(fields,identifyPaid,report,{validator:isPaidMemberCode,note:'סביבת אמת · זיהוי בלבד'});
  const scan=el('button','סריקת קוד חבר מסחרי');scan.type='button';fields.append(scan);
  scan.onclick=()=>{if(!released||busy||pending||redemption||restoration)return;void openMemberScanner({panel:section,anchor:scan,identify:identifyPaid,chooseImage:()=>picker.click(),report,validator:isPaidMemberCode,note:'סביבת אמת · זיהוי בלבד'});};
  const photo=el('button','סריקה מצילום מסך');photo.type='button';fields.append(photo);photo.onclick=()=>{if(released&&!busy&&!pending&&!redemption&&!restoration)picker.click();};
  const redemptionKey='ff-paid-owner-redemption-v1';
  let redemption=null;
  try{redemption=JSON.parse(sessionStorage.getItem(redemptionKey)||'null');}catch{recoveryAvailable=false;}
  if(redemption&&!pending){id.value=redemption.id;notice.textContent='קיים מימוש קודם לבירור. יש לחזור על אותו מזהה בלבד.';}
  button('מימוש תספורת',async()=>{
    ensure(recoveryAvailable&&uuid.test(id.value)&&!pending&&!restoration);
    if(redemption&&redemption.id!==id.value)throw Error('Pending redemption');
    if(!redemption){
      await loadMember(id.value);
      if(!window.confirm('לאשר מימוש תספורת אחת לחשבון המסתיים ב־'+id.value.slice(-8)+'?'))return;
      const next={id:id.value,requestId:newRequestId()};
      sessionStorage.setItem(redemptionKey,JSON.stringify(next));redemption=next;
    }
    const d=await post('/'+redemption.id+'/redeem',{requestId:redemption.requestId});
    ensure(d.mode==='paid'&&Number.isSafeInteger(d.remaining)&&(d.outcome==='blocked'?d.applied===false:d.outcome===undefined));
    const target=redemption.id;sessionStorage.removeItem(redemptionKey);redemption=null;
    notice.textContent=d.outcome==='blocked'?'המימוש חסום':(d.replayed?'המימוש הקודם כבר נרשם · ':'')+'יתרה בעת המימוש: '+d.remaining;
    await loadMember(target);
  });
  const restorationKey='ff-paid-owner-restoration-v1';
  let restoration=null;
  try{restoration=JSON.parse(sessionStorage.getItem(restorationKey)||'null');}catch{recoveryAvailable=false;}
  if(restoration&&!pending&&!redemption){id.value=restoration.id;notice.textContent='קיימת החזרה קודמת לבירור.';}
  const restoreReason=input('סיבת החזרת תספורת שמומשה בטעות');
  if(restoration)restoreReason.value=restoration.reason;
  function serviceResult(d){
    ensure(d?.mode==='paid'&&Number.isSafeInteger(d.remaining));
    return d.outcome==='restoreLimitReached'?'מכסת ההחזרות נוצלה':d.outcome==='nothingToRestore'?'אין תספורת להחזרה':d.applied===true?'הפעולה אומתה · יתרה בעת הפעולה: '+d.remaining:'הפעולה לא בוצעה';
  }
  button('החזרת תספורת שמומשה בטעות',async()=>{
    ensure(recoveryAvailable&&!pending&&!redemption&&uuid.test(id.value));
    if(restoration){ensure(restoration.id===id.value&&restoration.reason===restoreReason.value.trim());}
    else{
      ensure(restoreReason.value.trim()&&restoreReason.value.trim().length<=500);
      if(!window.confirm('לאשר החזרת תספורת לחשבון שנבחר? לא יבוצע החזר כספי.'))return;
      restoration={id:id.value,requestId:newRequestId(),reason:restoreReason.value.trim()};
      sessionStorage.setItem(restorationKey,JSON.stringify(restoration));
    }
    const target=restoration.id;
    const d=await post('/'+target+'/restore',{requestId:restoration.requestId,reason:restoration.reason});
    ensure(['restored','restoreLimitReached','nothingToRestore'].includes(d.outcome)&&d.applied===(d.outcome==='restored'));
    const message=serviceResult(d);sessionStorage.removeItem(restorationKey);restoration=null;
    restoreReason.value='';notice.textContent=message;await loadMember(target);
  });
  button('בירור מימוש / החזרה ללא פעולה נוספת',async()=>{
    const old=restoration||redemption;ensure(old&&uuid.test(old.id)&&uuid.test(old.requestId));
    const kind=restoration?'restore':'redeem';
    const d=await get('/'+old.id+'/service-receipt',{requestId:old.requestId,kind});
    ensure(d.mode==='paid'&&typeof d.verified==='boolean');
    if(!d.verified){notice.textContent='טרם נמצאה אסמכתא; אין לבצע פעולה עם מזהה חדש.';return;}
    const message=serviceResult(d.result);
    if(kind==='restore'){sessionStorage.removeItem(restorationKey);restoration=null;restoreReason.value='';}
    else{sessionStorage.removeItem(redemptionKey);redemption=null;}
    notice.textContent=message;await loadMember(old.id);
  });
  heading('דוח תקבולים והחזרים');
  const ledger=el('div'),ledgerTotals=el('p','טרם נטען דוח');const ledgerSeen=new Map();fields.append(ledgerTotals,ledger);
  button('טעינת דוח מחדש',async()=>{ledgerCursor=null;ledgerSeen.clear();ledger.replaceChildren();ledgerTotals.textContent='טוען דוח';await loadLedger();});
  button('טעינת עמוד נוסף',async()=>{if(!ledgerCursor){notice.textContent='אין עמוד נוסף';return;}await loadLedger();});
  async function loadLedger(){
    const d=await get('/ledger',ledgerCursor?{cursor:ledgerCursor}:undefined);
    ensure(d.mode==='paid'&&Array.isArray(d.items)&&d.items.every(r=>r.mode==='paid'&&Number.isSafeInteger(r.signedAmountAgorot)&&Number.isSafeInteger(r.seq)&&uuid.test(r.memberId)));
    for(const r of d.items){const key=r.memberId+':'+r.seq+':'+(r.part||'single');if(ledgerSeen.has(key))continue;ledgerSeen.set(key,r.signedAmountAgorot);ledger.append(el('p',r.reference+' · '+r.channel+' · '+(r.signedAmountAgorot/100).toFixed(2)+' ₪'));}
    ledgerCursor=d.nextToken;
    const amounts=[...ledgerSeen.values()],gross=amounts.reduce((n,a)=>n+Math.max(a,0),0),refund=amounts.reduce((n,a)=>n+Math.max(-a,0),0);
    ledgerTotals.textContent='תקבולים '+(gross/100).toFixed(2)+' ₪ · החזרים '+(refund/100).toFixed(2)+' ₪ · נטו '+((gross-refund)/100).toFixed(2)+' ₪ · '+(ledgerCursor?'חלקי: עמודים שנטענו בלבד':'כל העמודים שנטענו; לא צילום מצב חשבונאי');
    notice.textContent='דוח מנויים פנימי בלבד · אינו מסמך מס';
  }
  heading('טיפול בבקשת החזר');
  let refundCursor=null,selectedRefund=null;
  const refundList=el('div');fields.append(refundList);
  const refundId=input('מזהה בקשת החזר'),refundAmount=input('סכום החזר באגורות','number'),refundReference=input('אסמכתת החזר חיצוני'),returned=input('אישור שההחזר בוצע בפועל מחוץ לאפליקציה','checkbox');
  async function loadRefunds(){
    const d=await get('/requests',refundCursor?{cursor:refundCursor}:undefined);
    ensure(d.mode==='paid'&&Array.isArray(d.items));
    for(const r of d.items){
      const row=el('p',r.kind+' · '+r.status+' · תקרה '+(r.maximumAgorot/100).toFixed(2)+' ₪');
      row.append(el('small',' · '+r.customerId));
      if(['pending','reviewed'].includes(r.status)&&['cancelImmediate','refund'].includes(r.kind)){
        const pick=el('button','בחירת בקשה');pick.type='button';
        pick.onclick=()=>{if(!released||busy)return;selectedRefund=r;refundId.value=r.id;refundAmount.value='';refundReference.value='';returned.checked=false;notice.textContent='נבחרה בקשה. סכום ההחזר דורש בדיקה עצמאית.';};
        row.append(pick);
      }
      refundList.append(row);
    }
    refundCursor=d.nextToken;notice.textContent='הבקשות נטענו; אין אישור או העברה אוטומטיים';
  }
  button('טעינת בקשות',async()=>{refundCursor=null;refundList.replaceChildren();await loadRefunds();});
  button('עמוד בקשות נוסף',async()=>{if(!refundCursor){notice.textContent='אין עמוד נוסף';return;}await loadRefunds();});
  refundId.addEventListener('input',()=>{selectedRefund=null;returned.checked=false;});
  refundAmount.addEventListener('input',()=>{returned.checked=false;});
  refundReference.addEventListener('input',()=>{returned.checked=false;});
  button('רישום החזר',async()=>{
    const amount=Number(refundAmount.value);
    ensure(selectedRefund?.id===refundId.value&&uuid.test(refundId.value)&&Number.isSafeInteger(amount)&&amount>0&&amount<=selectedRefund.maximumAgorot&&returned.checked&&refundReference.value.trim());
    const d=await post('/refund/'+refundId.value,{amountAgorot:amount,reference:refundReference.value.trim(),decision:'approved',returned:true});
    ensure(d.mode==='paid'&&d.outcome==='approved'&&d.executed===true);
    returned.checked=false;selectedRefund=null;refundId.value='';refundAmount.value='';refundReference.value='';notice.textContent='החזר אומת';
  });
  heading('הודעה אישית · סביבת אמת');
  const messageTitle=input('כותרת הודעה'),messageBody=el('textarea');messageBody.maxLength=1000;messageBody.rows=4;messageBody.setAttribute('aria-label','תוכן הודעה אישית');fields.append(messageBody);
  messageTitle.maxLength=100;
  const sendPush=input('התראת שירות PUSH (רק אם הלקוח אישר)','checkbox');sendPush.checked=true;
  fields.append(el('p','הטקסט האישי מופיע רק במרכז ההתראות. אין שליחה לקבוצות; אין הודעות שיווק. ההודעה זמינה לשבעה ימים.'));
  const messageKey='ff-paid-personal-pending-v1';
  let pendingMessage=null;
  try{pendingMessage=JSON.parse(sessionStorage.getItem(messageKey)||'null');}catch{}
  if(pendingMessage)notice.textContent='קיימת הודעה אישית שממתינה לבירור באותה אסמכתה.';
  button('פרסום הודעה אישית',async()=>{
    ensure(!pendingMessage&&uuid.test(id.value)&&messageTitle.value.trim()&&messageBody.value.trim());
    if(!confirm('לפרסם הודעה אישית לחשבון שנבחר?'))return;
    const body={requestId:newRequestId(),customerId:id.value,title:messageTitle.value.trim(),message:messageBody.value.trim(),push:sendPush.checked};
    sessionStorage.setItem(messageKey,JSON.stringify(body));pendingMessage=body;
    await resolvePersonalMessage();
  });
  async function resolvePersonalMessage(){
    ensure(pendingMessage);
    const d=await post('/personal-message',pendingMessage);
    ensure(d.mode==='paid'&&d.id==='personal-'+pendingMessage.requestId&&d.status==='published');
    sessionStorage.removeItem(messageKey);pendingMessage=null;
    messageTitle.value='';messageBody.value='';
    notice.textContent=d.pushState==='sent'?'הודעה פורסמה והועברה לשירות PUSH. יש לאמת קבלה.':d.pushState==='claimed'||d.pushState==='unresolved'?'הודעה פורסמה; תוצאת PUSH אינה ודאית. לא תישלח כפילות.':'הודעה פורסמה במרכז ההתראות; לא נשלח PUSH.';
  }
  button('בירור פרסום הודעה קודמת',resolvePersonalMessage);
  mountPaidOperationsAdmin(fields,api,()=>released&&!busy,()=>id.value,()=>termsVersion);
  verify.onclick=async()=>{verify.disabled=true;released=false;fields.disabled=true;try{const d=await get('/status');released=d.mode==='paid'&&d.released===true&&d.writesEnabled===true&&d.termsApproved===true&&d.accountingApproved===true&&d.acceptanceApproved===true&&d.automaticCharges===false&&typeof d.termsVersion==='string'&&!d.termsVersion.startsWith('UNAPPROVED');termsVersion=released?d.termsVersion:'';if(d.firstPaidPilotStage===true){plan.value='BASIC';invitePlan.value='BASIC';}for(const select of [plan,invitePlan])for(const option of select.options)option.disabled=d.firstPaidPilotStage===true&&option.value!=='BASIC';status.textContent=released?(d.firstPaidPilotStage===true?'הרשאת שחרור אומתה · משתתף בגיר אחד במסלול BASIC':'הרשאת שחרור אומתה'):'סביבת אמת נעולה · כל הפעולות מושבתות';}catch{status.textContent='לא ניתן לאמת הרשאה · כל הפעולות מושבתות';}finally{fields.disabled=!released;verify.disabled=false;}};
  return section;
}
