import { newRequestId } from './request-id.js';
import {api} from './guarded-api';
import {consentVersion,renderPilotDocuments} from './pilot-documents.js';
import {showOutcome} from './outcome.js';
import {beginCustomerAction,customerActionBusy,uiError} from './ui-actions.js';

const labels={
  active:'פעיל',inactive:'לא פעיל',paymentPending:'ממתין להסדרת תשלום',paymentOverdue:'תקופת החסד הסתיימה',
  blocked:'חסום',suspended:'מושהה',approved:'אושר',declined:'נדחה',refunded:'הוחזר',pending:'ממתין לטיפול',
  purchase:'רכישה',renew:'חידוש',upgrade:'שדרוג',refund:'החזר',cancelImmediate:'ביטול מיידי',cancelAtRenewal:'ביטול בחידוש הבא'
};
export const label=value=>labels[value]||value;
const shekels=value=>new Intl.NumberFormat('he-IL',{style:'currency',currency:'ILS',maximumFractionDigits:2}).format(value);
const date=value=>new Date(value).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'});
function el(tag,content,className) {
  const node=document.createElement(tag);
  if(content!==undefined)node.textContent=content;
  if(className)node.className=className;
  return node;
}
function options(parent,title,items,initial) {
  const wrapper=el('label',title), select=el('select');
  for(const [value,text] of items)select.add(new Option(text,value));
  if(initial)select.value=initial;
  wrapper.append(select);parent.append(wrapper);return select;
}
function check(parent,title) {
  const wrapper=el('label'),input=el('input');input.type='checkbox';wrapper.append(input,' '+title);
  parent.append(wrapper);return input;
}
function button(parent,title,fn) {
  const b=el('button',title);b.type='button';parent.append(b);
  b.addEventListener('click',async()=>{
    const done=beginCustomerAction(b);if(!done)return;
    const original=b.textContent;
    b.textContent='מבצע בדיקה…';
    b.setAttribute('aria-busy','true');
    try{await fn();}catch(err){
      const feedback=(parent.isConnected?parent.querySelector('[role=status]'):document.querySelector('#app #status'))||el('p');
      feedback.setAttribute('role','status');
      feedback.textContent=uiError(err);
      if(!feedback.parentNode&&parent.isConnected)parent.append(feedback);
      if(feedback.isConnected)feedback.scrollIntoView({block:'nearest'});
    }finally{b.textContent=original;done();}
  });
  return b;
}
function section(parent,title) {
  const box=el('section',undefined,'panel details billing-panel');box.append(el('h2',title));parent.append(box);return box;
}
async function send(userId,payload) {
  const signature=JSON.stringify(payload);
  const key='ff:billing:'+userId+':'+payload.action;
  const previous=JSON.parse(sessionStorage.getItem(key)||'null');
  const requestId=previous?.signature===signature?previous.requestId:newRequestId();
  sessionStorage.setItem(key,JSON.stringify({signature,requestId}));
  const {data}=await api.post('/api/membership/billing',{...payload,requestId});
  sessionStorage.removeItem(key);return data;
}
const methods=[['approved','אמצעי בדיקה תקין'],['declined','הדמיית דחיית תשלום']];
function status(text) {
  const node=document.querySelector('#app #status');if(node)node.textContent=text;
}
export function planActions(main,cards,member,userId,catalog,refresh,manual=false) {
  if(manual||member?.manualPilot){
    const note=section(main,'תשלום ואישור במספרה');
    note.append(el('p','בפיילוט הידני משלמים מול הספר במזומן או במסוף האשראי. המנוי מופעל או מחודש רק לאחר אישור מנהל. אין חיוב באפליקציה. כרגע זוהי הדמיה בלבד; אין להעביר כסף.'));
    cards.forEach((card,i)=>{
      const tier=['BASIC','PLUS','VIP'][i],b=card.querySelector('button');
      delete b.dataset.action;
      b.textContent=member?.status==='active'&&member.tier===tier?'המסלול הנוכחי':'פרטי '+tier;
      b.disabled=member?.status==='active'&&member.tier===tier;
      b.onclick=()=>{note.querySelector('.manual-choice')?.remove();note.append(el('p','מסלול '+tier+' · '+shekels(catalog[tier])+' לחודש. לבחירה, שדרוג או חידוש פנה למנהל. הפעולה אינה מפעילה מנוי.','manual-choice'));note.scrollIntoView({block:'nearest'});};
    });
    return;
  }
  const purchasing=!member || member.status==='inactive';
  cards.forEach((card,index)=>{
    const tier=['BASIC','PLUS','VIP'][index], price=catalog[tier];
    const strong=card.querySelector('h2 strong');
    if(strong)strong.textContent=shekels(price)+' לחודש';
    const b=card.querySelector('button');
    delete b.dataset.action;
    b.disabled=!purchasing && (!member.benefitsAvailable || (member.tier===tier && !member.pendingTier));
    b.textContent=purchasing?'בחירת '+tier:member.tier===tier?(member.pendingTier?'ביטול הירידה המתוכננת':'המסלול הנוכחי'):'מעבר ל־'+tier;
    card.classList.toggle('selected',!purchasing && member.tier===tier);
    b.onclick=()=>{
      if(customerActionBusy())return;
      main.querySelector('.billing-checkout')?.remove();
      const box=section(main,purchasing?'רכישת '+tier:'שינוי מסלול ל־'+tier);
      box.classList.add('billing-checkout');box.tabIndex=-1;box.focus({preventScroll:true});box.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      const changingUp=!purchasing && ['BASIC','PLUS','VIP'].indexOf(tier)>['BASIC','PLUS','VIP'].indexOf(member.tier);
      let amount=purchasing?price:changingUp?Math.round((price-catalog[member.tier])*100)/100:0;
      let quoteReady=!purchasing;
      box.append(el('p',purchasing?'מחזור אחד · '+({BASIC:2,PLUS:3,VIP:4}[tier])+' תספורות · '+shekels(price):
        changingUp?'שדרוג מיידי לאחר אישור הפרש של '+shekels(amount)+'. המימושים ומועד החידוש נשמרים.':
        member.tier===tier?'המסלול הנוכחי יישאר גם בחידוש הבא.':'הירידה תיכנס לתוקף בחידוש הבא.'));
      box.append(el('p','סביבת בדיקה. אין הזנת פרטי אשראי או חיוב כספי.'));
      let mode,terms,privacy,recurring,marketing,referral;
      if(purchasing) {
        mode=options(box,'אופן רכישה',[['once','חודש אחד'],['recurring','חידוש חודשי אוטומטי']]);
        box.append(el('p','המנוי אישי לחודש. יתרה שלא נוצלה פוקעת בסוף המחזור. ניתן לבקש ביטול באזור האישי.'));
        renderPilotDocuments(box);
        terms=check(box,'קראתי ואישרתי את תנאי ההתנסות בגרסה המוצגת');
        privacy=check(box,'קראתי ואישרתי את הודעת הפרטיות לסביבת הבדיקה');
        recurring=check(box,'אני מאשר חידוש חודשי מדומה במחיר המסלול');
        recurring.parentElement.hidden=true;
        mode.onchange=()=>{recurring.checked=false;recurring.parentElement.hidden=mode.value!=='recurring';};
        marketing=check(box,'אני מעוניין בעדכונים שיווקיים בהדמיה (רשות)');
        const refLabel=el('label','קוד חבר בהצטרפות ראשונה (לא חובה)');referral=el('input');referral.dir='ltr';referral.maxLength=36;referral.autocomplete='off';refLabel.append(referral);box.append(refLabel);
        box.append(el('small','החבר שהזמין אותך זכאי לזיכוי חד־פעמי של 30 ₪ על החבר הראשון שרכש בתשלום מאומת.'));
      }
      const method=purchasing||changingUp?options(box,'תוצאת תשלום הבדיקה',methods):null;
      const review=el('section',undefined,'checkout-review');review.append(el('h3','סיכום לפני אישור'));
      const total=el('strong');const modeLine=el('p');const note=el('p','לא יבוצע חיוב אמיתי.');review.append(total,modeLine,note);box.append(review);
      const updateReview=()=>{total.textContent=quoteReady?'סכום בהדמיה: '+shekels(amount):'ממתין לאימות מחיר';modeLine.textContent=purchasing?(mode.value==='recurring'?'חידוש חודשי אוטומטי בהדמיה; מחיר החידוש לפי המחירון שיהיה בתוקף':'רכישה חד פעמית למחזור אחד בלבד'):changingUp?'שדרוג מיידי; מועד החידוש נשמר':'שינוי במועד החידוש הבא בלבד';};
      if(purchasing)mode.addEventListener('change',updateReview);updateReview();
      const submit=button(box,'אישור '+(purchasing?'רכישת בדיקה':'שינוי מסלול'),async()=>{
        if(!quoteReady)throw Error('יש להמתין לאימות המחיר או לפתוח את המסלול מחדש.');
        if(purchasing && (!terms.checked || !privacy.checked || (mode.value==='recurring' && !recurring.checked)))
          throw Error('יש לאשר את תנאי הבדיקה ואת ההסכמות המתאימות.');
        const result=await send(userId,{action:purchasing?'purchase':'change',tier,revision:member?.revision??-1,
          ...(method?{method:method.value,price:amount}:{}),...(purchasing?{purchaseMode:mode.value,consentVersion,terms:true,privacy:true,
            recurring:recurring.checked,marketing:marketing.checked,...(referral.value.trim()?{referralCode:referral.value.trim().toLowerCase()}:{})}:{})});
        const message=result.outcome==='declined'
          ?(purchasing?'תשלום הבדיקה נדחה. המנוי לא הופעל.':'תשלום השדרוג נדחה. המסלול הקיים לא השתנה.')
          :(!purchasing && !changingUp
            ?(member.tier===tier?'שינוי המסלול המתוכנן בוטל. היתרה ומועד החידוש נשמרו.':'המעבר ל־'+tier+' נשמר לחידוש הבא. המסלול הנוכחי, היתרה ומועד החידוש לא השתנו. לא בוצע חיוב.')
            :'הפעולה אושרה ונשמרה בחשבון הבדיקה. לא בוצע חיוב אמיתי.');
        await refresh();
        status(message);
        showOutcome(result.outcome==='declined'?'התשלום לא אושר':purchasing?'ברוכים הבאים למשפחה':changingUp?'השדרוג אושר':'השינוי נשמר',message,result.outcome==='declined'?'warning':'success');
      });
      const cancel=el('button','חזרה למסלולים','checkout-cancel');cancel.type='button';cancel.onclick=()=>{if(submit.getAttribute('aria-busy')==='true')return;box.remove();b.focus({preventScroll:true});};box.append(cancel);
      if(purchasing){
        submit.disabled=true;
        const details=el('p','טוען מחיר אישי…');box.insertBefore(details,submit);
        api.get('/api/membership/quote',{params:{tier}}).then(({data})=>{
          if(!box.isConnected)return;
          if(typeof data.amount!=='number'||!Number.isFinite(data.amount)||data.amount<0)throw Error('מחיר הבדיקה שהתקבל אינו תקין.');
          amount=data.amount;quoteReady=true;submit.disabled=false;updateReview();
          details.textContent='מחיר לתשלום: '+shekels(amount)+(data.discount?' · הנחה אישית '+shekels(data.discount):'')+(data.referralCredit?' · זיכוי חבר מביא חבר '+shekels(data.referralCredit):'');
        }).catch(()=>{details.textContent='לא ניתן לאמת מחיר אישי. יש לפתוח את המסלול מחדש.';});
      }
    };
  });
}
export async function showStatement(parent,path,onRefund) {
  parent.replaceChildren();
  const feedback=el('p','טוען היסטוריית תשלומים מהשרת…');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
  const entries=el('div');parent.append(feedback,entries);
  let next=null, busy=false, loaded=false;
  const seen=new Set();
  const more=el('button','תנועות קודמות');more.type='button';more.hidden=true;parent.append(more);
  async function page() {
    if(busy)return;
    busy=true;more.disabled=true;feedback.textContent='טוען היסטוריית תשלומים מהשרת…';
    let timer;
    try{
      const {data}=await Promise.race([api.get(path,{params:next?{before:next}:{}}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Statement timeout')),12000);})]);
      if(data?.mode!=='test'||!Array.isArray(data.entries)||!data.entries.every(e=>Number.isSafeInteger(e.seq)&&Number.isFinite(e.amount)))throw Error('Unverified statement');
      const batch=document.createDocumentFragment();
      for(const e of data.entries) {
        if(seen.has(e.seq))continue;
        const line=el('details'),summary=el('summary',label(e.action)+' · '+shekels(e.amount)+' · '+label(e.outcome));
        line.open=true;
        line.append(summary,el('p','אסמכתת בדיקה '+e.seq+' · '+date(e.at)+' · '+e.tier));
        if(e.manualPayment)line.append(el('p','אישור ידני מדומה · '+(e.manualPayment.channel==='cash'?'מזומן':'מסוף אשראי')+' · '+e.manualPayment.reference));
        if(e.initialCut)line.append(el('p','תספורת אחת מומשה במסגרת הרכישה'));
        if(e.priorPayment){
          line.append(el('p','תקבול קודם: '+shekels(e.priorPayment.amount)+' · '+(e.priorPayment.channel==='cash'?'מזומן':'מסוף אשראי')+' · '+e.priorPayment.reference));
          if(Number.isFinite(e.collectedNow))line.append(el('p','תקבול נוסף: '+shekels(e.collectedNow)));
        }
        if(e.manualRefundReference)line.append(el('p','החזר ידני מדומה · '+e.manualRefundReference));
        if(e.discount>0)line.append(el('p',(e.outcome==='declined'?'הנחה שהוצעה: ':'הנחה שהוחלה על העסקה: ')+shekels(e.discount)));
        if(e.referralCredit>0)line.append(el('p',(e.outcome==='declined'?'זיכוי מוצע (לא נוצל): ':'זיכוי חבר מביא חבר שנוצל: ')+shekels(e.referralCredit)));
        if(e.refunded)line.append(el('p','הוחזר מתוך החיוב: '+shekels(e.refunded)));
        if(e.linkedPayment)line.append(el('p','עבור אסמכתא '+e.linkedPayment));
        if(onRefund && e.outcome==='approved' && e.amount>(e.refunded||0))button(line,'בקשת החזר לחיוב זה',()=>onRefund(e.seq));
        batch.append(line);seen.add(e.seq);
      }
      if(!loaded&&data.requests?.length){batch.append(el('h3','בקשות הביטול וההחזר שלי'));for(const r of data.requests)batch.append(el('p',label(r.kind)+' · '+label(r.status)+(r.amount==null?'':' · '+shekels(r.amount))));}
      entries.append(batch);loaded=true;next=data.next;more.hidden=!next;more.textContent='תנועות קודמות';
      feedback.textContent=seen.size?'נטענו '+seen.size+' תשלומי בדיקה · ללא חיוב אמיתי':'אין תשלומי בדיקה מתועדים';
    }catch(err){
      const code=err?.response?.status;
      feedback.textContent='טעינת ההיסטוריה לא אומתה'+(Number.isInteger(code)?' (HTTP '+code+')':err?.message==='Statement timeout'?' (זמן ההמתנה הסתיים)':'')+'. אין שינוי בנתונים.';
      more.textContent='ניסיון טעינה חוזר';more.hidden=false;
    }finally{clearTimeout(timer);busy=false;more.disabled=false;}
  }
  more.onclick=()=>{void page();};
  await page();
}
export function accountActions(main,m,userId,refresh,readOnlyPilot=false,manual=false,heading='המנוי והתשלומים שלי') {
  manual=manual||!!m?.manualPilot;
  const box=section(main,heading);
  if(manual)box.append(el('p','חידוש ידני בלבד. אין הוראת קבע או חיוב אוטומטי. כדי לחדש פנה למנהל במספרה. סביבת בדיקה — אין להעביר כסף.'));
  if(m) {
    box.append(el('p',label(m.status)+' · '+(m.purchaseMode==='recurring'?'חידוש אוטומטי':'חודש בודד')+
      (m.cancelAtRenewal?' · יסתיים במועד החידוש':'')+(m.frozen?' · הקפאה בזמן היעדרות':'')+
      (m.status!=='inactive' && m.renewalDate?' · תום מחזור '+m.renewalDate:'')));
    if(m.failedAt) {
      const start=Date.parse(m.failedAt);
      box.append(el('p','ההטבות בהשהיה. תום תקופת החסד '+date(start+72*3600000)+'. הפסקת חידוש לאחר 30 יום: '+date(start+30*86400000)+'.'));
    }
    if(m.status!=='inactive') {
      if(!manual&&!readOnlyPilot&&!['blocked','suspended'].includes(m.status)){
      const select=options(box,'אמצעי תשלום מדומה',methods,m.method);
      button(box,'עדכון אמצעי הבדיקה',async()=>{try{await send(userId,{action:'method',method:select.value,revision:m.revision});}catch(err){await refresh();throw err;}const message=select.value==='declined'?'אמצעי הבדיקה עודכן להדמיית דחיית תשלום.':'אמצעי הבדיקה עודכן לאמצעי תקין.';await refresh();window.dispatchEvent(new Event('ff-test-membership-changed'));status(message);alert(message);});
      if(m.failedAt)button(box,'ניסיון תשלום חוזר',async()=>{
        const result=await send(userId,{action:'retry',method:select.value,revision:m.revision});
        await refresh();const message=result.outcome==='approved'?'החידוש אושר והמכסה התעדכנה.':'תשלום הבדיקה לא אושר.';status(message);showOutcome(result.outcome==='approved'?'החידוש אושר':'התשלום לא אושר',message,result.outcome==='approved'?'success':'warning');
      });
      }
      if(!manual&&!readOnlyPilot&&m.status==='active'&&!m.failedAt&&(m.cancelAtRenewal||m.purchaseMode==='once')&&m.renewalDate){
        renderPilotDocuments(box);
        const terms=check(box,'קראתי ואישרתי את תנאי ההתנסות');
        const privacy=check(box,'קראתי ואישרתי את הודעת הפרטיות לבדיקה');
        const approval=check(box,'אני מאשר חידוש חודשי בהדמיה לפי המחיר שיהיה בתוקף במועד החידוש.');
        button(box,m.cancelAtRenewal?'ביטול בקשת סיום והפעלת חידוש אוטומטי':'הפעלת חידוש אוטומטי',async()=>{
          if(!approval.checked||!terms.checked||!privacy.checked)throw Error('יש לאשר בנפרד תנאים, פרטיות וחידוש אוטומטי.');
          if(!confirm('החידוש האוטומטי יופעל ממועד החידוש הקיים. אין חיוב כעת. להמשיך?'))return;
          await send(userId,{action:'resumeRecurring',consentVersion,terms:true,privacy:true,recurring:true,revision:m.revision});
          await refresh();status('החידוש האוטומטי הופעל. תאריך החידוש והיתרה לא השתנו. לא בוצע חיוב.');
        });
      }
      for(const [action,title] of [['cancelAtRenewal','סיום בתום המחזור'],['cancelImmediate','ביטול מיידי ובדיקת החזר']]){
        if(action==='cancelAtRenewal'&&(m.cancelAtRenewal||m.purchaseMode==='once'))continue;
        button(box,title,async()=>{if(!confirm('לאשר '+title+' במנוי הבדיקה?'))return;
          await send(userId,{action,revision:m.revision});await refresh();status('הבקשה נשמרה. אפשר לעקוב אחריה בהיסטוריה.');});
      }
    }
  }
  const area=el('div');box.append(area);
  button(box,'היסטוריית תשלומים ובקשות',()=>showStatement(area,'/api/membership/statement',async payment=>{
    if(!confirm('לשלוח בקשת החזר לבדיקה אצל המנהל?'))return;
    await send(userId,{action:'refund',payment,revision:m?.revision});await refresh();status('בקשת ההחזר נשלחה לבדיקת המנהל.');
  }));
}
