import { newRequestId } from './request-id.js';
import {mountPaidCalendarCustomer,mountPaidFlexCustomer} from './paid-operations.js';
import {beginCustomerAction} from './ui-actions.js';
// Isolated commercial customer view. Never uses test membership APIs.
export function mountPaidCustomer(parent,api,access,page,bookingURL,userId,refresh,renderCode,displayName){
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const section=el('section');section.className='panel ff-paid-member';section.dir='rtl';parent.append(section);
  const status=el('p');status.setAttribute('role','status');section.append(el('h2','FARBER FAMILY · המועדון'),status);
  const labels={purchase:'הצטרפות',change:'שדרוג',renew:'חידוש',refund:'החזר',cancelImmediate:'ביטול מיידי',cancelAtRenewal:'סיום בחידוש',approved:'אושר',pending:'ממתין לטיפול',reviewed:'בבדיקה',declined:'נדחה',refunded:'הוחזר'};
  const fmt=n=>new Intl.NumberFormat('he-IL',{style:'currency',currency:'ILS'}).format(n);
  const btn=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=async()=>{const done=beginCustomerAction(b);if(!done)return;try{await fn();}catch{status.textContent='הפעולה לא אומתה. אפשר לבדוק שוב ללא יצירת פעולה כפולה.';}finally{done();}};section.append(b);return b;};
  if(!access.allowed){
    status.textContent=access.suspended?'הגישה למימוש מושהית.':access.pilotEnded&&access.existing?'הפיילוט הסתיים ואין כרגע שירות פעיל. ניתן לפנות לספר לחידוש ידני; היסטוריה ובקשות זמינות בפרופיל.':'החשבון אינו משתתף פעיל כרגע.';
    const code=el('code',userId);code.dir='ltr';section.append(code);
  }else{
    status.textContent=access.pilotEnded?'הפיילוט הסתיים · השירות שרכשת ממשיך לפי תנאיו המקוריים.':'השתתפות בפיילוט עד '+new Date(access.endAt).toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem'});
    section.append(el('p','התשלום במספרה בלבד. אין חיוב אוטומטי. חידוש או רכישה נוספת לאחר הפיילוט באישור המנהל בלבד.'));
    const summary=el('div');section.append(summary);
    let downgradePending=null;const downgradeKey='ff-paid-downgrade:'+userId;
    try{downgradePending=JSON.parse(sessionStorage.getItem(downgradeKey)||'null');}catch{}
    const load=async()=>{const {data}=await api.get('/api/paid-pilot/me');if(data.mode!=='paid')throw Error('Wrong mode');
      const m=data.summary;summary.replaceChildren();
      if(!m){summary.append(el('p','אין מנוי פעיל. ניתן להצטרף במספרה.'));return;}
      const box=el('div');box.className='ff-home-balance';const row=el('div');row.className='ff-balance-row';const copy=el('div');copy.append(el('strong',m.tier),el('small','יתרה זמינה: '+m.remaining+' מתוך '+m.quota));const num=el('b',m.remaining+'/'+m.quota);num.dir='ltr';row.append(copy,num);box.append(row);summary.append(box,el('p',m.status==='active'?'מנוי פעיל':m.status==='inactive'?'מנוי הסתיים':'נדרש בירור מצב המנוי'),el('p','תספורות שנוצלו: '+m.used+'/'+m.quota),el('p','מועד סיום / חידוש ידני: '+String(m.renewalDate||'—')));
      if(m.pendingTier)summary.append(el('p','מסלול מתוכנן לחידוש ידני: '+m.pendingTier));
      if(m.status==='inactive')summary.append(el('p','המימוש אינו זמין עד לאישור תקבול חדש. לא יתבצע חיוב אוטומטי.'));
      if(page==='מנויים'&&m.status==='active'&&(m.quota>2||downgradePending)){
        const picker=el('select');picker.setAttribute('aria-label','מסלול לחידוש הבא');
        for(const [t,q] of [['BASIC',2],['PLUS',3]])if(q<m.quota){const o=el('option',t);o.value=t;picker.append(o);}
        const down=el('button',downgradePending?'בירור שינוי מסלול קודם':'תכנון הורדת מסלול לחידוש הבא');down.type='button';
        down.onclick=async()=>{const done=beginCustomerAction(down);if(!done)return;try{
          if(!downgradePending){if(!window.confirm('המסלול הנוכחי יישאר ללא שינוי עד סיום התקופה. לא יתבצע חיוב. להמשיך?'))return;
            const next={requestId:newRequestId(),tier:picker.value,revision:m.revision};sessionStorage.setItem(downgradeKey,JSON.stringify(next));downgradePending=next;}
          const {data}=await api.post('/api/paid-pilot/downgrade',downgradePending);
          if(data.mode!=='paid'||data.id!==downgradePending.requestId||data.charged!==false)throw Error('Unverified');
          sessionStorage.removeItem(downgradeKey);downgradePending=null;status.textContent='המסלול הבא נשמר. לא בוצע חיוב.';await load();
        }catch(e){status.textContent='השינוי טרם אומת; יש לברר באמצעות אותה פעולה.';}finally{done();}};
        summary.append(picker,down);
      }
      const progress=el('progress');progress.max=m.quota||1;progress.value=m.used;progress.setAttribute('aria-label','תספורות שנוצלו');summary.append(progress);
      if(page==='כרטיס'&&m.status==='active'){summary.append(el('p','מזהה חשבון אישי למימוש בידי המנהל בלבד'));}
    };
    void load().catch(()=>{status.textContent='טעינת המנוי נכשלה. ניתן לרענן.';});
    if(page==='מנויים')section.append(el('p','תוספת זקן במימוש מנוי: 20 ₪'));
    if(page==='מנויים'){
      const plans=access.firstPaidPilotStage?[['BASIC',185,2]]:[['BASIC',185,2],['PLUS',270,3],['VIP',360,4]];
      for(const [name,price,quota] of plans)section.append(el('p',name+' · '+quota+' תספורות · '+price+' ₪ לחודש'));
    }
    if(page==='תורים'||page==='בית'){const a=el('a','קביעת תור ב-Calmark');a.className='gold';a.href=bookingURL;a.target='_blank';a.rel='noopener';section.append(a,el('p','Calmark הוא היומן הקובע. אין סנכרון תורים פעיל.'));}
  }
  if(access.allowed&&page==='תורים')mountPaidCalendarCustomer(section,api,userId);
  if(access.existing&&['בית','כרטיס','מנויים','פרופיל'].includes(page))mountPaidFlexCustomer(section,api,userId,page,bookingURL,access,displayName);
  if(page==='כרטיס'&&access.allowed&&!access.suspended&&typeof renderCode==='function'){const plate=el('div');section.append(plate);void renderCode(plate,userId);}
  if(page==='פרופיל'&&access.allowed){
    const ref=el('section');ref.className='panel';ref.id='ff-paid-referral';section.append(ref);
    ref.append(el('h3','צירוף חבר'),el('p','הפניות ללא הגבלה. פעם אחת בלבד: 30 ₪ על החבר הראשון שרכש מנוי או FLEX בתשלום מאומת. יתרת הזיכוי נשמרת לחידוש מנוי ללא כפל הטבות.'));
    const result=el('p','טוען…');result.setAttribute('role','status');ref.append(result);
    const controls=el('div');ref.append(controls);
    function drawReferral(d){if(d.mode!=='paid'||d.lifetimeCap!==30)throw Error('Unverified');result.textContent='יתרת זיכוי: '+d.balance+' ₪ · '+(d.lifetimeRewarded?'ההטבה כבר הוענקה':'זכאות חד־פעמית');controls.replaceChildren();if(d.code){const code=el('input');code.value=d.code;code.readOnly=true;code.dir='ltr';const copy=el('button','העתקת קוד חבר');copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(d.code);copy.textContent='הקוד הועתק';}catch{code.select();}};controls.append(code,copy);}else{const create=el('button','יצירת קוד חבר אישי');create.type='button';create.onclick=async()=>{create.disabled=true;try{drawReferral((await api.post('/api/paid-pilot/referrals/code',{code:newRequestId()})).data);}catch{result.textContent='נדרש מנוי או FLEX פעיל; יצירת הקוד לא אומתה.';}finally{create.disabled=false;}};controls.append(create);}}
    void api.get('/api/paid-pilot/referrals/me').then(({data})=>drawReferral(data)).catch(()=>{result.textContent='טעינת הזיכוי לא אומתה.';});
  }
  if(page==='פרופיל'&&access.existing){
    const statement=el('div');section.append(statement);let cursor=null;
    const payment=el('select');payment.setAttribute('aria-label','תשלום לבקשת החזר');
    const empty=el('option','בחר תשלום להחזר');empty.value='';payment.append(empty);
    async function readStatement(reset){
      const {data}=await api.get('/api/paid-pilot/statement',!reset&&cursor!==null?{params:{before:String(cursor)}}:undefined);
      if(data.mode!=='paid'||!Array.isArray(data.entries))throw Error('Wrong mode');
      if(reset){statement.replaceChildren();payment.replaceChildren(empty);}
      for(const e of data.entries){
        const date=new Date(e.at).toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem'});
        statement.append(el('p',date+' · '+(labels[e.action]||'עדכון')+' · '+fmt(e.outcome==='refunded'?-e.amount:e.amount)));
        if(Number.isSafeInteger(e.seq)&&e.refundableAgorot>0&&!Array.from(payment.options).some(o=>o.value===String(e.seq))){
          const o=el('option',date+' · '+fmt(e.refundableAgorot/100));o.value=String(e.seq);payment.append(o);
        }
      }
      if(reset)for(const r of data.requests||[])statement.append(el('p','בקשה: '+(labels[r.kind]||'בקשה')+' · '+(labels[r.status]||'עדכון')+(r.amount==null?'':' · '+fmt(r.amount))));
      cursor=data.next??null;status.textContent='היסטוריית חשבון בלבד; אינה קבלה או מסמך מס.';
    }
    btn('היסטוריית תשלומים ובקשות',()=>readStatement(true));
    btn('עמוד נוסף',async()=>{if(cursor===null){status.textContent='אין עמוד נוסף';return;}await readStatement(false);});
    const choice=el('select');choice.setAttribute('aria-label','סוג בקשה');
    for(const [v,t] of [['cancelImmediate','ביטול מיידי ובדיקת החזר'],['cancelAtRenewal','סיום במועד החידוש'],['refund','בקשת החזר']]){const o=el('option',t);o.value=v;choice.append(o);}
    const confirm=el('input');confirm.type='checkbox';const label=el('label','אני מבקש לשלוח את הבקשה');label.prepend(confirm);section.append(choice,payment,label);
    const syncChoice=()=>{payment.hidden=choice.value!=='refund';confirm.checked=false;};choice.onchange=syncChoice;payment.onchange=()=>{confirm.checked=false;};syncChoice();
    let pending=null;const key='ff-paid-customer-request:'+userId;
    let recoveryAvailable=true;
    try{pending=JSON.parse(sessionStorage.getItem(key)||'null');}catch{recoveryAvailable=false;}
    btn('שליחת בקשה / בירור בקשה קודמת',async()=>{
      if(!recoveryAvailable)throw Error('Recovery unavailable');
      if(!pending){if(!confirm.checked){status.textContent='נדרש אישור לשליחה';return;}if(choice.value==='refund'&&!payment.value){status.textContent='טען היסטוריית תשלומים ובחר תקבול להחזר';return;}const next={requestId:newRequestId(),action:choice.value,...(choice.value==='refund'?{payment:Number(payment.value)}:{})};sessionStorage.setItem(key,JSON.stringify(next));pending=next;}
      const {data}=await api.post('/api/paid-pilot/request',pending);if(data.mode!=='paid'||data.id!==pending.requestId)throw Error('Unverified');
      sessionStorage.removeItem(key);pending=null;confirm.checked=false;status.textContent='הבקשה נקלטה. לא בוצעה העברת כסף.';await readStatement(true);
    });
  }
  btn('רענון נתוני החשבון',refresh);
  const logout=el('button','התנתקות');logout.dataset.action='serverLogout';section.append(logout);
}
