import { newRequestId } from './request-id.js';
import {auth,notifications} from '@appdeploy/client';
import {requestIOSNotificationPermission,showNotificationInstallGuide} from './install-guide.js';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const button=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}finally{b.disabled=false;}};return b;};
export function mountCommercialRehearsalAdmin(parent,api){
  const box=el('section');box.className='panel';box.dir='rtl';parent.append(box);
  box.append(el('h3','מעבדת קבלה מסחרית · TEST בלבד'),el('p','בחר מזהה חשבון TEST קיים עם טלפון פיקטיבי. אין חיוב, אין שינוי במנוי האמיתי, אין שליחה ללקוחות אחרים.'));
  const id=el('input');id.placeholder='מזהה חשבון TEST מלא';id.dir='ltr';id.autocomplete='off';
  const plan=el('select');for(const n of ['BASIC','PLUS','VIP','FLEX10','FLEX11','FLEX12'])plan.append(new Option(n,n));
  const status=el('p','בחר חשבון ומסלול'),details=el('div');status.setAttribute('role','status');
  const pendingKey='ff-commercial-rehearsal-pending-v1';
  let pending=null,busy=false,storageOK=true,retireVerified=false;
  const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  try{
    const raw=sessionStorage.getItem(pendingKey);
    if(raw){
      const p=JSON.parse(raw);
      if(!uuid.test(p.target)||!uuid.test(p.requestId)||(p.cycle!==undefined&&!uuid.test(p.cycle))||!['personal','renew7','renew1','flex'].includes(p.kind))throw Error('pending');
      pending=p;id.value=p.target;status.textContent='נמצאה שליחה קודמת. רענן את אותו חשבון או נסה שוב באותה אסמכתה.';
    }
  }catch{storageOK=false;status.textContent='לא ניתן לשחזר אסמכתאות בדיקה; שליחות חדשות חסומות.';}
  function savePending(value){
    try{
      if(value)sessionStorage.setItem(pendingKey,JSON.stringify(value));
      else sessionStorage.removeItem(pendingKey);
      pending=value;retireVerified=false;return true;
    }catch{storageOK=false;status.textContent='לא ניתן לשמור אסמכתה; שליחה נוספת חסומה.';return false;}
  }
  id.oninput=()=>{retireVerified=false;details.replaceChildren();status.textContent=pending?'יש לברר את השליחה הקודמת באותו חשבון.':'בחר חשבון ומסלול';};
  const path=()=>'/api/admin/rehearsal/device/'+encodeURIComponent(id.value.trim());
  const call=async(action,payload={})=>{if(busy)return null;if(!uuid.test(id.value.trim())){status.textContent='יש להזין מזהה חשבון TEST מלא ותקין. לא נשלחה בקשה.';return null;}busy=true;id.disabled=plan.disabled=true;details.replaceChildren();try{const {data}=action==='get'?await api.get(path()):await api.post(path(),{action,...payload});if(data.mode!=='commercial-rehearsal')throw Error('mode');status.textContent=data.state?'מצב שליחת TEST: '+data.state:data.closed?(data.alreadyClosed?'אין תרגול פעיל · כבר סגור':'התרגול נסגר'):data.available===false?'אין תרגול פעיל':'תרגול מבודד · '+data.plan+' · '+(data.enabled?'הרשאת לקוח מאושרת':'ממתין לאישור הלקוח');details.replaceChildren();for(const item of data.items||[])details.append(el('p',item.title+' · '+item.state+' · '+(item.read?'נקרא':'לא נקרא')));return data;}catch(e){const code=e?.response?.status??e?.status;if([400,403,409,429].includes(code)){const msg=e?.response?.data?.error;const known=['חשבון TEST אינו מאומת','מסלול לא תקין','הלקוח חייב לאשר התראות תרגול במכשיר','ההתראה לא מתאימה למסלול המדומה','מגבלת בדיקה: 30 שניות בין שליחות ועד 10 ביום','תזכורת זו כבר נבדקה במחזור המדומה','מחזור התרגול השתנה; אין לשלוח מחדש אסמכתה ישנה','יש לרענן','יש לברר באותה אסמכתה','מחזור התרגול השתנה; רענן לפני סיום'];status.textContent=known.includes(msg)?msg:'הבקשה נדחתה (HTTP '+code+'). רענן מצב לפני ניסיון נוסף.';return {rejected:true,code};}status.textContent='תוצאת הפעולה לא ידועה. רענן ובדוק לפני ניסיון נוסף באותה אסמכתה.';return null;}finally{busy=false;id.disabled=plan.disabled=false;}};
  box.append(id,plan,button('הכנת חשבון בדיקה מסחרי',()=>{if(!storageOK||pending){status.textContent='יש לשחזר ולברר אסמכתאות לפני שינוי מסלול.';return;}return call('prepare',{plan:plan.value});}),button('רענון מצב',async()=>{
    retireVerified=false;
    const d=await call('get');
    if(!pending||pending.target!==id.value.trim()||d?.mode!=='commercial-rehearsal')return;
    const exact=d.items?.find(x=>x.id===pending.requestId&&x.kind===pending.kind);
    if(exact){if(savePending(null))status.textContent='האסמכתה אומתה · '+exact.title+' · '+exact.state+' · אפשר להמשיך';return;}
    // Renewal kinds are unique in a server cycle. A different receipt for the
    // same renewal proves this pending request cannot create another send.
    // Do not infer that the pending receipt itself was delivered.
    const duplicateRenewal=uuid.test(d.cycle||'')&&d.cycle===pending.cycle&&
      ['renew7','renew1'].includes(pending.kind)&&
      d.items?.find(x=>x.kind===pending.kind&&x.id!==pending.requestId&&uuid.test(x.id||''));
    if(duplicateRenewal){
      if(savePending(null))status.textContent='התזכורת כבר תועדה במחזור הנוכחי · אסמכתת הניסיון הכפול נסגרה ללא שליחה נוספת · אפשר לשנות מסלול';
      return;
    }
    if(d.available===false||(uuid.test(d.cycle||'')&&(!pending.cycle||d.cycle!==pending.cycle))){
      retireVerified=true;
      status.textContent='האסמכתה אינה שייכת למחזור פעיל. אין לשלוח אותה מחדש. ניתן לסיים את בירורה ללא שליחה; המסירה הקודמת אינה מאומתת.';
    }
  }),button('סיום בירור אסמכתה ישנה ללא שליחה',()=>{
    if(busy||!pending||!retireVerified||pending.target!==id.value.trim())return;
    if(savePending(null))status.textContent='האסמכתה הישנה נסגרה ללא שליחה חוזרת; תוצאת המסירה הקודמת אינה ידועה.';
  }));
  for(const [kind,label] of [['personal','שליחת הודעה אישית TEST'],['renew7','תזכורת 7 ימים עכשיו'],['renew1','תזכורת יום אחד עכשיו'],['flex','התראת FLEX עכשיו']]){
    box.append(button(label,async()=>{if(busy)return;if(pending&&(pending.kind!==kind||pending.target!==id.value.trim())){status.textContent='יש ללחוץ על רענון מצב לבירור האסמכתה הקודמת באותו חשבון. אין לבצע שליחה חדשה.';return;}if(!storageOK){status.textContent='אחסון אסמכתאות אינו זמין; שליחה חסומה.';return;}
      if(!uuid.test(id.value.trim())){status.textContent='נדרש מזהה TEST תקין.';return;}
      const retry=Boolean(pending);
      if(!pending){
        const target=id.value.trim(),d=await call('get');
        if(id.value.trim()!==target||d?.mode!=='commercial-rehearsal'||d.available===false||!uuid.test(d.cycle||'')){
          status.textContent='מחזור TEST פעיל לא אומת; לא נשלחה הודעה.';return;
        }
        if(!d.enabled){status.textContent='יש לאשר התראות TEST בחשבון הלקוח לפני שליחה. לא נשלחה הודעה.';return;}
        if(kind!=='personal'&&(kind==='flex'?!String(d.plan).startsWith('FLEX'):String(d.plan).startsWith('FLEX'))){status.textContent='ההתראה אינה מתאימה למסלול הפעיל '+d.plan+'. לא נשלחה הודעה.';return;}
        if(['renew7','renew1'].includes(kind)&&d.items?.some(x=>x.kind===kind)){status.textContent='התזכורת כבר תועדה במחזור זה. לא נשלחה כפילות.';return;}
        if(!savePending({kind,target,cycle:d.cycle,requestId:newRequestId()}))return;
      }
      if(!pending.cycle){status.textContent='אסמכתה מגרסה קודמת; רענן ובדוק לפני סיום בירור ללא שליחה.';return;}
      const result=await call('send',{kind,cycle:pending.cycle,requestId:pending.requestId});
      if(result?.state||(!retry&&result?.rejected&&result.code!==409))savePending(null);}));
  }
  box.append(button('סיום התרגול',async()=>{if(!storageOK||pending){status.textContent='יש לשחזר ולברר אסמכתאות לפני סיום התרגול.';return;}const target=id.value.trim(),d=await call('get');if(id.value.trim()!==target||pending||d?.mode!=='commercial-rehearsal')return;if(d.available===false){status.textContent='אין תרגול פעיל · כבר סגור';return;}if(!uuid.test(d.cycle||'')){status.textContent='מחזור התרגול לא אומת; לא בוצע שינוי.';return;}return call('close',{cycle:d.cycle});}),status,details);
  return box;
}
export function mountCommercialRehearsalClient(parent,api,user){
  const box=el('section');box.className='panel';box.dir='rtl';parent.append(box);
  box.append(el('h3','בדיקת קבלה מסחרית · TEST'),el('p','מזהה חשבון הבדיקה שלך: '+user.userId));
  const status=el('p','בודק הרשאת תרגול…'),content=el('div');status.setAttribute('role','status');box.append(status,content);
  let busy=false,writing=false;
  async function requireCurrentAccount(){if(!box.isConnected||(await auth.getUser())?.userId!==user.userId||!box.isConnected)throw Error('Account changed');}
  async function load(){
    if(busy||writing)return;busy=true;
    try{
      const {data:d}=await api.get('/api/rehearsal/device');
      await requireCurrentAccount();
      content.replaceChildren();
      if(d.mode!=='commercial-rehearsal'||!d.available){status.textContent='אין תרגול מסחרי פתוח לחשבון זה.';return;}
      status.textContent=d.plan+' · '+d.fixture.price+' ₪ מדומים · מכסה '+d.fixture.quota+' · '+d.fixture.days+' ימים · '+d.unread+' לא נקראו';
      const post=async(payload,subscribe=false)=>{
        if(!box.isConnected)return;
        if(writing||busy){status.textContent='מתבצע רענון; נסה שוב.';return;}
        if(subscribe && showNotificationInstallGuide())return;
        writing=true;let failed=false;
        try{
          const permission=subscribe?requestIOSNotificationPermission():null;
          if(permission&&await permission!=='granted')throw Error('Permission not granted');
          await requireCurrentAccount();
          if(subscribe){const r=await notifications.subscribe();if(!r?.ok)throw Error('subscribe');}
          await requireCurrentAccount();
          const {data}=await api.post('/api/rehearsal/device',{...payload,revision:d.revision,expectedUserId:user.userId});
          if(data.mode!=='commercial-rehearsal')throw Error('mode');
        }catch{failed=true;}
        finally{writing=false;if(box.isConnected)await load();if(failed&&box.isConnected)status.textContent='הפעולה לא אומתה; בדוק את המצב המעודכן ונסה שוב.';}
      };
      content.append(button('אישור התראות TEST במכשיר',()=>post({action:'preference',enabled:true},true)),button('ביטול הרשאת TEST בלבד',()=>post({action:'preference',enabled:false})));
      content.append(el('p',d.enabled?'התראות תרגול מאושרות':'התראות תרגול כבויות'));
      for(const item of d.items){const row=el('article');row.className='panel';row.append(el('strong',item.title),el('p',item.body),el('small',item.read?'נקרא':'חדש'));if(!item.read)row.append(button('סימון כנקרא',()=>post({action:'read',id:item.id})));content.append(row);}
    }catch{content.replaceChildren();status.textContent='תרגול לא זמין או נדרשת התחברות לחשבון TEST.';}finally{busy=false;}
  }
  box.append(button('רענון תרגול',load));void load();
  const refresh=()=>{if(box.isConnected&&document.visibilityState==='visible')void load();};
  const timer=setInterval(()=>{if(!box.isConnected){clearInterval(timer);return;}refresh();},10000);
  return box;
}
export function mountRecoveryAdmin(parent,api){
  const box=el('section');box.className='panel';box.dir='rtl';parent.append(box);
  box.append(el('h3','גיבוי ושחזור · בקרת קבלה'),el('p','גיבוי יומי פרטי ומוצפן לאחר שחרור בלבד; AES-256-GCM, שני מעברי השוואה, מזהי רשומה ואימות SHA-256. אין שחזור למאגר הפעיל.'));
  const status=el('p','טרם אומת'),details=el('div');status.setAttribute('role','status');
  async function load(run=false){try{const {data:d}=run==='archive'?await api.post('/api/admin/recovery/archive-verify',{}):run?await api.post('/api/admin/recovery/verify',{}):await api.get('/api/admin/recovery/status');if(d.mode!=='recovery')throw Error('mode');const p=d.syntheticProof;status.textContent='תרגול שחזור: '+(p?.status==='passed'?p.restored+'/'+p.collections+' אוספים אומתו':'טרם הושלם')+' · גיבוי אמת: '+(d.firstPaymentCovered===true?'תקבול ומנוי מכוסים בגיבוי המאומת':d.currentDataVerified===true?'הנתונים הנוכחיים גובו; טרם אומת כיסוי לתקבול ומנוי':'ממתין לאימות גיבוי לנתונים הנוכחיים')+(d.released?'':' · הפיילוט נעול');details.replaceChildren();if(d.encryptionRequired===true){details.append(el('p','הצפנת גיבוי: '+(d.encryptionConfigured===true?'מפתח backend מוגדר ותקין':'נדרש מפתח backend מאובטח; גיבוי אמת חסום')));if(d.encryptionConfigured!==true){
      const reason={unavailable:'המפתח אינו זמין לקריאה בשרת', 'invalid-format':'פורמט המפתח אינו תקין: נדרשים בדיוק 64 תווי HEX ללא רווחים', 'crypto-error':'ייבוא המפתח למנוע ההצפנה נכשל'}[d.encryptionKeyStatus];
      if(reason)details.append(el('p','אבחון הצפנה: '+reason));
    }
    const e=d.encryptionFixture;details.append(el('p','בדיקת הצפנה סינתטית: '+(e?.status==='passed'&&e.checks===7&&e.productionChanged===false?'7/7 בדיקות שרת אומתו':'ממתין לראיית שרת')+' · אינה גיבוי אמת'));}if(d.daily)details.append(el('p','תאריך '+d.daily.day+' · '+(d.daily.verifiedAt||d.daily.failure||'בתהליך')));if(d.lastSuccess)details.append(el('p',(d.realRestoreVerified===true?'גיבוי אמת אחרון עם ראיית הצפנה: ':'ראיית גיבוי קודמת; הצפנה או שחזור אמת לא אומתו: ')+d.lastSuccess.day+' · '+d.lastSuccess.restored+' רשומות שוחזרו ונבדקו.'));if(d.archive)details.append(el('p','אימות מחדש מגיבוי שמור: '+d.archive.phase+' · '+d.archive.index+'/'+d.collections+' אוספים · '+d.archive.count+' רשומות'));if(d.manifestRules)details.append(el('p','כללי אימות מניפסט: '+d.manifestRules.passed+'/'+d.manifestRules.total));details.append(el('p','הגיבוי אינו snapshot אטומי. פעולות כתיבה מנוטרות; שינוי מזוהה פוסל את הגיבוי. כל דף מושווה ומשוחזר זמנית בסביבה מבודדת. נדרש גיבוי ראשון לאחר יצירת מאגר האמת.'));}catch{status.textContent='לא ניתן לאמת את מצב הגיבוי.';}}
  box.append(button('אימות מצב גיבוי',()=>load()),button('בדיקת שחזור כל האוספים (מדומה)',()=>load(true)),button('אימות מחדש של גיבוי אמת אחרון (לאחר שחרור)',()=>load('archive')),status,details);
  const sop=el('details');sop.append(el('summary','נוהל התאוששות מתקלה'));for(const t of ['עצור רכישות, מימושים ושינויים; אל תבצע חיוב חוזר או מחיקה.','תעד שעת תקלה ואסמכתאות; בחר רק גיבוי שהסתיים ואומת.','אמת זמינות מפתח ההצפנה המאובטח, מניפסט ו-SHA-256, כמות אוספים, דפים ורשומות. אל תחליף מפתח בלי תוכנית העברה ובדיקת שחזור.','שחזר לסביבה נפרדת; השווה מנויים, FLEX, תקבולים, מימושים והסכמות.','התאם תשלומים מול רואה החשבון ומסוף האשראי.','רק לאחר אישור בעל העסק וספק התשתית, תכנן מעבר מבוקר; אל תדרוס מאגר פעיל.'])sop.append(el('p',t));box.append(sop);
  return box;
}
