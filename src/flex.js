import { newRequestId } from './request-id.js';
import {auth,notifications} from '@appdeploy/client';
import {requestIOSNotificationPermission,showNotificationInstallGuide} from './install-guide.js';
import {initialPurchaseControls} from './initial-purchase.js';
import {showOutcome} from './outcome.js';
import {restoreChoices} from './pilot-display.js';
import {modernFlexCard,flexProgress,flexGiftPanel} from './flex-modern.js';
import {openMemberScanner,isMemberCode,prepareMemberScanner,createMemberImagePicker} from './member-scanner.js';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const plans={10:[900,60],11:[1000,65],12:[1100,68]};
const states={locked:'נעולה עד השלמת היעד',available:'פתוחה למימוש',used:'נוצלה',missed:'היעד לא הושלם',expired:'חלון המתנה הסתיים',review:'בבירור מנהל'};
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function button(parent,label,fn){const b=el('button',label);b.type='button';b.onclick=fn;parent.append(b);return b;}
function select(parent,label,values){const l=el('label',label),n=el('select');for(const [v,t] of values){const o=el('option',t);o.value=v;n.append(o);}l.append(n);parent.append(l);return n;}
function sizes(parent){return select(parent,'כמות תספורות',[['10','FLEX 10 · 60 ימים'],['11','FLEX 11 · 65 ימים'],['12','FLEX 12 · 68 ימים']]);}
export function flexCatalog(parent,hasMembership,api,activeFlex=false){
 const s=el('section');s.className='panel ff-flex-catalog ff-flex-product';s.dir='rtl';
 const heading=el('h2','FARBER FLEX');heading.className='ff-product-detail-title';s.append(heading);
 const tabs=el('div');tabs.className='ff-tier-grid';tabs.setAttribute('aria-label','בחירת כרטיסיית FLEX');s.append(tabs);
 let catalog=null,selected=10,failed=false;const buttons=new Map();
 for(const n of [10,11,12]){
   const b=el('button');b.type='button';b.className='ff-tier-choice';b.append(el('span','FLEX '+n),el('strong','— ₪'));tabs.append(b);buttons.set(n,b);
   b.onclick=()=>{selected=n;draw();};
 }
 const detail=el('div');detail.className='ff-flex-product-detail';detail.setAttribute('aria-live','polite');s.append(detail);
 const money=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value+' ₪':'— ₪';
 const draw=()=>{
   for(const [n,b] of buttons){b.setAttribute('aria-pressed',String(n===selected));b.querySelector('strong').textContent=catalog?.available?money(catalog.prices?.[n]):'— ₪';}
   detail.replaceChildren();
   const valid=!!catalog?.available&&typeof catalog.prices?.[selected]==='number'&&Number.isFinite(catalog.prices[selected])&&catalog.prices[selected]>=0;
   const price=el('p',valid?'תשלום חד־פעמי · '+money(catalog.prices[selected]):failed?'המחירון אינו זמין כרגע':catalog?'המכירה אינה זמינה כרגע':'טוען מחירון מאומת…');price.className='ff-flex-product-price';detail.append(price);
   const counts=el('div');counts.className='ff-flex-product-counts';
   const paid=el('div');paid.append(el('strong',String(selected-1)),el('span','תספורות בתשלום'));
   const gift=el('div');gift.append(el('strong','+ 1'),el('span','מתנה בעמידה ביעד'));counts.append(paid,gift);detail.append(counts);
   const progress=el('div');progress.className='ff-product-quota';progress.setAttribute('aria-hidden','true');for(let i=0;i<selected-1;i++)progress.append(el('span'));const bonus=el('span','+');bonus.className='ff-quota-gift';progress.append(bonus);detail.append(progress);
   for(const [label,value] of [['יעד למתנה',(catalog?.days?.[selected]??plans[selected][1])+' ימים'],['תוקף המתנה לאחר פתיחתה','7 ימים'],['תוספת זקן','30 ₪']]){const row=el('div');row.className='ff-flex-product-row';row.append(el('span',label),el('strong',value));detail.append(row);}
   const retention=el('p','לא עמדת ביעד? התספורות ששילמת עליהן נשארות שלך.');retention.className='ff-flex-retention';detail.append(retention);
   const rule=el('p',activeFlex?'אפשר לרכוש כרטיסייה חדשה רק לאחר השלמה או סגירה של הכרטיסייה הנוכחית.':hasMembership?'ניתן להצטרף רק לאחר סיום המנוי הקיים.':'הצטרפות דרך מנהל בלבד · מומלץ לתאם סדרת תורים מראש.');rule.className='ff-flex-product-rule';detail.append(rule);
   const cta=el('button',activeFlex?'כרטיסייה קיימת פעילה':hasMembership?'זמין לאחר סיום המנוי':!valid?'המחירון אינו זמין':'פרטי הצטרפות ל־FLEX '+selected);cta.type='button';cta.disabled=activeFlex||hasMembership||!valid;detail.append(cta);
   const explain=el('p','לבחירת הכרטיסייה פנה למנהל במספרה. זהו פיילוט בהדמיה בלבד; אין לבצע תשלום באפליקציה.');explain.hidden=true;explain.setAttribute('role','status');detail.append(explain);
   cta.setAttribute('aria-expanded','false');cta.onclick=()=>{explain.hidden=!explain.hidden;cta.setAttribute('aria-expanded',String(!explain.hidden));};
 };
 draw();void api.get('/api/flex/catalog').then(({data})=>{if(data.mode==='test'){catalog=data;draw();}else{failed=true;draw();}}).catch(()=>{failed=true;draw();});
 parent.append(s);
}
export function flexCard(parent,m,{name,bookingURL,renderCode,userId,api,refresh,page}){
 const section=el('section');section.className='panel ff-flex-member';section.dir='rtl';const profile=page==='פרופיל',catalog=page==='מנויים',home=page==='בית',cardPage=page==='כרטיס';
 if(home)section.classList.add('ff-flex-home');if(cardPage)section.classList.add('ff-flex-card');
 if(profile||catalog){if(profile)section.id='flexProfile';section.append(el('h2',(catalog?'המסלול הנוכחי: FLEX ':'כרטיסיית FLEX ')+m.size+(profile?' שלי':'')),el('p','תשלום חד-פעמי · סביבת בדיקה בלבד · ללא חידוש אוטומטי'));if(catalog)section.append(el('p','מחיר הרכישה: '+m.price+' ₪ · ניתן לרכוש כרטיסייה חדשה רק לאחר סיום הכרטיסייה הנוכחית.'));}else{
 section.append(el('small','PRIVATE MEMBERS CLUB'));
 section.append(modernFlexCard(m,name,userId,cardPage));}

 const qr=(page==='כרטיס'||page==='בית')?el('div'):null;if(qr){const codeBox=el('section');codeBox.className='card-code';qr.setAttribute('aria-live','polite');codeBox.append(qr);section.append(codeBox);}
 if(home&& !/^[A-Za-z][A-Za-z .'-]{0,59}$/.test(name||'')){const edit=el('button','עדכון שם באנגלית על הכרטיס');edit.type='button';edit.dataset.action='serverCardName';section.append(edit);}
 if(cardPage)section.append(el('p','↻ לחץ על הכרטיס כדי להפוך אותו'));if((home||cardPage)&&m.giftState==='locked'&&!m.review)section.append(el('small','* כולל מתנה מותנית בעמידה ביעד'));
 const fmt=d=>d?d.split('-').reverse().join('/'):'—';
 if(cardPage)section.append(el('h2','פרטי החברות'),el('p','מסלול FLEX '+m.size+' · '+(m.review?'בבירור':m.cancelRequest?'בקשת ביטול פתוחה':'פעיל')));
 section.append(flexProgress(m),flexGiftPanel(m,userId,home||cardPage));
 if(home)section.append(el('p','תספורת אחרונה: '+(m.lastVisit?fmt(m.lastVisit):'אין ביקור מתועד')));
 section.append(el('p','יתרה בתשלום אינה נמחקת בסיום היעד. תוספת זקן 30 ₪.'));
 if(m.cancelRequest){const pending=el('p','✓ בקשת הביטול התקבלה וממתינה להחלטת המנהל. היתרה נשמרת עד להחלטה. לא בוצע החזר.');pending.setAttribute('role','status');section.append(pending);}if(m.review)section.append(el('p','נדרש בירור מנהל'));
 if(home)for(const reminder of m.reminders||[])section.append(el('p',reminder));
 if(home){const link=el('a','קביעת תור ב-Calmark');link.className='gold';link.href=bookingURL;link.target='_blank';link.rel='noopener';section.append(link,el('p','מומלץ לקבוע סדרת תורים מראש. Calmark הוא היומן הקובע.'));}
 if(profile||cardPage){section.append(el('h3','היסטוריית תספורות'));if(!m.visits?.length)section.append(el('p','אין מימושים פעילים בכרטיסייה.'));for(const v of m.visits||[])section.append(el('p',v.date+' · '+(v.kind==='gift'?'מתנה':'בתשלום')));for(const p of m.penalties||[])section.append(el('p',p.date+' · הפחתת תספורת עקב אי הגעה (לא ביקור)'));}
 if(page==='פרופיל'){
   const notice=el('p','התראות FLEX לבדיקה בלבד');section.append(notice);
   async function requireCurrentAccount(){if(!section.isConnected||(await auth.getUser())?.userId!==userId||!section.isConnected)throw Error('Account changed');}
   let writing=false,noticeGeneration=0;
   async function saveNotice(enabled){
     if(writing||!section.isConnected)return;
     if(enabled&&showNotificationInstallGuide())return;
     ++noticeGeneration;writing=true;enable.disabled=disable.disabled=true;
     try{
       const permission=enabled?requestIOSNotificationPermission():null;
       if(permission&&await permission!=='granted')throw Error('Permission not granted');
       await requireCurrentAccount();
       if(enabled){const r=await notifications.subscribe();if(!r?.ok)throw Error('subscribe');}
       await requireCurrentAccount();
       const {data}=await api.post('/api/flex/notices/preference',{enabled,expectedUserId:userId});
       if(data.mode!=='test'||data.enabled!==enabled)throw Error('Not verified');
       await requireCurrentAccount();
       notice.textContent=enabled?'העדפה נשמרה; קבלת התראה תלויה בהרשאת המכשיר.':'התראות FLEX כובו לחשבון.';
     }catch{if(section.isConnected)notice.textContent=enabled?'לא ניתן לאמת הרשאת התראות.':'הכיבוי לא אומת.';}
     finally{writing=false;enable.disabled=disable.disabled=false;}
   }
   const enable=button(section,'הפעלת התראות בדיקה במכשיר זה',()=>saveNotice(true));
   const disable=button(section,'כיבוי התראות FLEX',()=>saveNotice(false));
   const initialGeneration=noticeGeneration;
   void api.get('/api/flex/notices').then(async({data})=>{await requireCurrentAccount();if(!writing&&noticeGeneration===initialGeneration&&data.mode==='test')notice.textContent=data.enabled?'התראות FLEX מופעלות לחשבון · מסירת Push אינה מובטחת':'התראות FLEX כבויות לחשבון';}).catch(()=>{});
 }
 if (profile && !m.cancelRequest) {
   const status = el('p');
   status.setAttribute('role', 'status');
   const key = 'ff-flex-cancel:' + userId + ':' + m.passId;
   const b = button(section, 'בקשת ביטול ובירור החזר', async () => {
     if (b.disabled || !confirm('לשלוח בקשת ביטול למנהל? אין החזר אוטומטי.')) return;
     b.disabled = true;
     try {
       let requestId = sessionStorage.getItem(key);
       if (!requestId) {
         requestId = newRequestId();
         sessionStorage.setItem(key, requestId);
       }
       const {data} = await api.post('/api/flex/cancel', {requestId});
       if (data.mode !== 'test' || data.id !== requestId || data.charged !== false) throw Error('Unverified response');
       if (data.rejected === true) {
         sessionStorage.removeItem(key);
         status.textContent = data.message || 'הבקשה נדחתה';
         return;
       }
       if (data.summary?.cancelRequest !== requestId) throw Error('Unverified cancellation');
       sessionStorage.removeItem(key);
       await refresh();
       showOutcome('בקשת הביטול התקבלה', 'הבקשה ממתינה להחלטת המנהל. הכרטיסייה והיתרה נשמרות עד להחלטה. לא הועבר כסף.', 'success');
     } catch {
       status.textContent = 'לא ניתן לאמת את הבקשה. נסה שוב עם אותה אסמכתה.';
     } finally {
       b.disabled = false;
     }
   });
   section.append(status);
 }
 button(section,'רענון נתוני FLEX',refresh);parent.append(section);if(qr)void renderCode(qr,userId);
}
// Isolated visual QA. No account IDs, API requests, payment or storage writes.
function mountFlexVisualQA(parent){
 const box=el('details');box.className='panel ff-flex-qa';
 const heading=el('summary','בדיקת תצוגה ואנימציית מתנה');box.append(heading);
 box.append(el('p','הדמיה מבודדת בלבד · אין שינוי בכרטיסיות או בנתוני לקוחות.'));
 const size=sizes(box);
 const actions=el('div'),stage=el('section');stage.className='panel ff-flex-member ff-flex-home ff-flex-qa-stage';stage.dir='rtl';
 box.append(actions,stage);
 let phase='before';
 function draw(animate=false){
   const n=Number(size.value),quota=n-1,days=plans[n][1];
   const missed=phase==='missed',available=phase==='open',done=phase==='done',expired=phase==='expired';
   const used=phase==='before'?quota-1:missed?quota-2:quota;
   const m={size:n,paidQuota:quota,paidUsed:used,remaining:quota-used,giftState:available?'available':done?'used':expired?'expired':missed?'missed':'locked',closed:done||expired,review:false,daysLeft:missed?0:days-48,giftDaysLeft:available?7:0,goal:'2027-01-25',giftExpiry:'2027-01-25'};
   stage.replaceChildren(el('small','תצוגת בדיקה בלבד'),modernFlexCard(m,'DEMO MEMBER','DEMO',false),flexProgress(m),flexGiftPanel(m,null,animate,true));
   if(animate)stage.querySelector('.ff-flex-gift-panel')?.scrollIntoView({block:'center',behavior:'auto'});
 }
 button(actions,'לפני התספורת האחרונה',()=>{phase='before';draw();});
 button(actions,'פתיחת המתנה והפעלת האנימציה',()=>{phase='open';draw(true);});
 button(actions,'מימוש המתנה בהדמיה',()=>{phase='done';draw();});
 button(actions,'אי־עמידה ביעד',()=>{phase='missed';draw();});
 button(actions,'מתנה שפג תוקפה',()=>{phase='expired';draw();});
 size.onchange=()=>{phase='before';draw();};
 draw();parent.append(box);
}
export function mountFlexAdmin(panel,api,clearOwnerStatus=()=>{}){
 void prepareMemberScanner().catch(()=>{});
 const s=el('section');s.className='panel';s.id='owner-flex';s.dir='rtl';s.append(el('h2','FARBER FLEX · ניהול בדיקה'),el('p','3 משתתפים לכל היותר · ללא חיוב אמיתי · לא להזין פרטי לקוח אמיתי.'));
 mountFlexVisualQA(s);
 const field=(label,type='text')=>{const l=el('label',label),n=el('input');n.type=type;n.autocomplete='off';l.append(n);s.append(l);return n;};
 const id=field('מזהה חשבון בדיקה');id.dir='ltr';const status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.style.cssText='padding:12px;border:1px solid #9e824d;border-radius:10px;line-height:1.5;overflow-wrap:anywhere';const details=el('div');let m=null,loadedId=null,control=null,priceCatalog=null,busy=false,pending=null,storageOK=true,refreshRequired=null;
 const key='ff-flex-owner-pending-v1';try{pending=JSON.parse(sessionStorage.getItem(key)||'null');if(pending)id.value=pending.id;}catch{storageOK=false;}
 const readWithRetry=async function readWithRetry(read,online){try{return await read();}catch(e){if(e?.response||!online()||!(/network error|failed to fetch|load failed|timeout/i.test(String(e?.message||''))||['ERR_NETWORK','ECONNABORTED','ETIMEDOUT'].includes(e?.code)))throw e;return await read();}};
 const get=async(path,params)=>(await readWithRetry(()=>api.get(path,params?{params}:undefined),()=>navigator.onLine!==false)).data;
 const post=async(path,body)=>(await api.post(path,body)).data;
 function checkedId(){const v=id.value.trim();if(!uuid.test(v))throw Error('מזהה חשבון לא תקין');return v;}
 let restoreButton,restoreHint;
 function restoreBlock(){
   if(loadedId!==id.value.trim()||!m)return 'יש לטעון כרטיסיית FLEX לפני החזרה.';
   if(m.restored>=2)return 'לקוח זה ניצל את מכסת ההחזרות המותרת לכרטיסייה (2/2).';
   if(pending)return 'יש להשלים בירור של פעולה ממתינה לפני החזרה.';
   if(!restoreChoices(m).length)return 'אין מימוש זמין להחזרה בכרטיסייה.';
   return '';
 }
 function syncRestore(){
   if(!restoreButton||!restoreHint)return;
   const blocked=restoreBlock();
   visit.disabled=busy||!!blocked;
   restoreButton.disabled=busy||!!blocked;
   restoreHint.textContent=blocked;
   restoreHint.hidden=!blocked;
 }
 const wrap=fn=>async event=>{if(busy)return;clearOwnerStatus();busy=true;syncRestore();const anchor=event?.currentTarget;if(anchor?.isConnected){anchor.after(status);anchor.disabled=true;}status.style.color='';status.textContent='מאמת…';try{await fn();if(status.textContent==='מאמת…')status.textContent='לא בוצע שינוי';}catch(e){status.style.color='#ffd0c8';status.textContent=pending?'פעולה ממתינה לאימות. בירור או ניסיון חוזר עם אותו מזהה בלבד.':(e?.message||'הפעולה לא אומתה');}finally{busy=false;if(anchor?.isConnected)anchor.disabled=false;syncRestore();}};
 function show(data){m=data;details.replaceChildren();const selected=visit.value;visit.replaceChildren(new Option('בחר מימוש להחזרה',''));for(const v of restoreChoices(m))visit.add(new Option(v.date.split('-').reverse().join('/')+' · '+(v.kind==='paid'?'תספורת בתשלום':'מתנה')+' · '+v.id.slice(-8),v.id));if(Array.from(visit.options).some(o=>o.value===selected))visit.value=selected;syncRestore();if(!m){details.append(el('p','אין כרטיסיית FLEX לחשבון'));return;}details.append(el('h3','FLEX '+m.size+' · יתרה '+m.remaining),el('p','בוצעו '+(m.paidCompleted??m.paidUsed)+'/'+m.paidQuota+' · הפחתות אי הגעה '+(m.penaltyCount||0)+' · יעד '+m.goal.split('-').reverse().join('/')),el('p','מתנה: '+states[m.giftState]+' · החזרות '+m.restored+'/2 · אזהרות '+m.warnings),el('p',m.cancelRequest?'בקשת ביטול פתוחה':m.closed?'הכרטיסייה הסתיימה':m.review?'בירור מנהל':'פעילה'));for(const v of restoreChoices(m)){const row=el('div');row.append(el('p',v.date.split('-').reverse().join('/')+' · '+(v.kind==='paid'?'תספורת בתשלום':'מתנה')+' · '+v.id.slice(-8)));if(m.restored<2&&!m.cancelRequest&&!m.review){button(row,'בחר להחזרה',()=>{if(busy||pending||loadedId!==id.value.trim())return;visit.value=v.id;reason.focus({preventScroll:true});reason.scrollIntoView({block:'center',behavior:'auto'});});}details.append(row);}}
 async function load(target=checkedId()){const d=await get('/api/admin/flex/'+target);if(d.mode!=='test')throw Error('Wrong mode');if(loadedId!==target){visit.value='';reason.value='';}id.value=target;loadedId=target;show(d.summary);if(refreshRequired===target)refreshRequired=null;status.textContent='נתוני FLEX נטענו';}
 button(s,'טעינת כרטיסייה',wrap(()=>load()));
 const reportScan = message => { status.textContent = message; };
 const identifyScan = async code => {
   if (!isMemberCode(code)) throw Error('Invalid code');
   await load(code.slice('FF-TEST:'.length));
   if (!m) throw Error('FLEX card not found');
 };
 const imagePicker = createMemberImagePicker(s, identifyScan, reportScan);
 const scan = button(s, 'סריקת קוד חבר FLEX', () => {
   if (busy||pending) return;
   clearOwnerStatus();void openMemberScanner({
     panel, anchor: scan, identify: identifyScan,
     chooseImage: () => imagePicker.click(), report: reportScan
   });
 });
 s.append(details);
 button(s,'שליחת התראת בדיקה ללקוח',wrap(async()=>{
   const target=checkedId();await load(target);
   if(!m)throw Error('נדרש חשבון עם כרטיסיית FLEX לבדיקה, גם אם נסגרה');
   const pushKey='ff-flex-push-v3:'+target+':'+m.passId;
   let requestId=sessionStorage.getItem(pushKey);
   if(requestId&&!uuid.test(requestId))throw Error('מזהה בדיקה לא תקין');
   if(!confirm(requestId?'לברר את ניסיון השליחה הקודם בלי לשלוח כפילות?':'לשלוח התראת בדיקה חדשה לחשבון שנבחר? ללא שינוי בכרטיסייה.'))return;
   if(!requestId){requestId=newRequestId();sessionStorage.setItem(pushKey,requestId);}
   const d=await post('/api/admin/flex/'+target+'/test-push',{requestId});
   if(d.mode!=='test'||d.requestId!==requestId||!['sent','not-delivered','claimed','unresolved','cooldown','daily-limit'].includes(d.state))throw Error('תוצאת השליחה לא אומתה; יש לברר שוב את אותו ניסיון');
   sessionStorage.removeItem(pushKey);
   if(d.state==='cooldown'){status.textContent='ניתן לשלוח בדיקה חדשה בעוד '+d.retryAfter+' שניות. לא נשלחה התראה נוספת.';return;}
   if(d.state==='daily-limit'){status.textContent='הגעת למגבלת 10 בדיקות ביום לחשבון זה. לא נשלחה התראה.';return;}
   if(d.state==='sent'){status.style.color='#a9e3b3';status.textContent=(d.replayed?'✓ ניסיון קודם אומת, לא נשלחה שוב. ':'✓ התראת בדיקה חדשה נשלחה לשירות. ')+d.sent+' יעד(ים) התקבלו בשירות. יש לאמת במכשיר.';return;}
   status.textContent=d.state==='not-delivered'?'לא נשלחה התראה למכשיר רשום. יש לבדוק הרשאה.':'תוצאת השליחה אינה ודאית; לא נשלחה כפילות אוטומטית. אפשר להתחיל בדיקה חדשה לאחר 30 שניות.';
 }));
 const size=sizes(s),channel=select(s,'אמצעי תשלום מדומה',[['cash','מזומן'],['terminal','מסוף']]),reference=field('אסמכתה TEST בלבד'),adult=field('משתתף בדיקה בגיר','checkbox'),consent=field('הסכמה לתנאי FLEX לבדיקה בלבד','checkbox');
 const referral=field('קוד חבר (רשות, ברכישה ראשונה)');referral.dir='ltr';referral.maxLength=36;
 const initial=initialPurchaseControls(s);initial.setQuote(null);
 const quoteInfo=el('p','יש לטעון מחירון FLEX לפני רכישה');s.append(quoteInfo);
 async function loadPrices(){const d=await get('/api/flex/catalog');if(d.mode!=='test')throw Error('Wrong mode');priceCatalog=d;initial.setQuote(d.available?d.prices[size.value]:null);quoteInfo.textContent=d.available?'מחיר נוכחי: '+d.prices[size.value]+' ₪ · גרסה '+d.revision:'מכירה חסומה: המחירון אינו עומד בכלל VIP';return d;}
 size.onchange=()=>{if(priceCatalog){quoteInfo.textContent='מחיר: '+priceCatalog.prices[size.value]+' ₪';initial.setQuote(priceCatalog.prices[size.value]);}};button(s,'טעינת מחירון לרכישה',wrap(loadPrices));
 async function finishConfirmed(d){
  if(!pending||d?.mode!=='test'||d.id!==pending.body.requestId||d.charged!==false||(d.rejected!==true&&(!d.summary||typeof d.summary.remaining!=='number')))throw Error('Not verified');
  const target=pending.id,action=pending.body.action;
  try{sessionStorage.removeItem(key);pending=null;}catch{storageOK=false;status.style.color='#ffd0c8';status.textContent='השרת השיב באסמכתה מזוהה אך לא ניתן לנקות את מצב הפעולה המקומי. אין לבצע פעולה חדשה.';return false;}
  if(d.rejected===true){if(action==='purchase'){try{await loadPrices();}catch{priceCatalog=null;initial.setQuote(null);}}status.style.color='#ffd0c8';status.textContent='⛔ הפעולה נדחתה: '+(d.message||'הפעולה אינה מותרת')+' · לא בוצע חיוב';return false;}
  const label=({redeem:'התספורת מומשה',restore:'התספורת הוחזרה',purchase:'הרכישה המדומה נרשמה',extend:'היעד הוארך',lateCancel:d.summary?.penalties?.some(p=>p.id===d.id)?'תועדה אי הגעה והופחתה תספורת (ללא התקדמות למתנה)':'הביטול המאוחר תועד',refundReview:'החלטת הביטול נשמרה'}[action]||'הפעולה אומתה');
  let refreshed=false,priceRefreshed=true;refreshRequired=target;
  try{await load(target);refreshed=true;}catch{loadedId=null;show(null);details.replaceChildren(el('p','הפעולה נשמרה. היתרה העדכנית טרם נטענה — יש לרענן כרטיסייה לפני פעולה נוספת.'));}
  if(action==='purchase'){try{await loadPrices();}catch{priceRefreshed=false;priceCatalog=null;initial.setQuote(null);quoteInfo.textContent='הרכישה נשמרה; יש לטעון מחירון מחדש לפני רכישה נוספת.';}}
  status.style.color=refreshed&&priceRefreshed?'#a9e3b3':'#ffd0c8';
  status.textContent='✓ '+label+(refreshed&&m?' · יתרה '+m.remaining:' · אסמכתה אומתה; יתרה עדכנית טרם נטענה')+' · לא בוצע חיוב'+(!refreshed||!priceRefreshed?' · אין לחזור על הפעולה; יש לרענן נתונים.':'');
  return true;
 }
 async function retry(){if(!pending)throw Error('אין פעולה ממתינה');const d=await post('/api/admin/flex/'+pending.id,pending.body);return finishConfirmed(d);}
 async function send(body){if(!storageOK||pending)throw Error('נדרש בירור פעולה קודמת');const target=checkedId();if(refreshRequired===target)throw Error('הפעולה הקודמת נשמרה. יש לטעון כרטיסייה לפני פעולה חדשה.');const b={...body,requestId:newRequestId()};const next={id:target,body:b};sessionStorage.setItem(key,JSON.stringify(next));pending=next;return await retry();}
 button(s,'רישום רכישת FLEX מדומה',wrap(async()=>{if(!priceCatalog?.available)throw Error('יש לטעון מחירון תקין');if(!adult.checked||!consent.checked||!/^TEST-[A-Z0-9-]{1,45}$/i.test(reference.value.trim()))throw Error('נדרשים הסכמה, בגירות ואסמכתת TEST');const first=initial.payload(priceCatalog.prices[size.value]);if(!confirm('לאשר רכישה מדומה בלבד? לתשלום עכשיו '+(first.collectedNow??priceCatalog.prices[size.value])+' ₪'))return;const ok=await send({action:'purchase',size:Number(size.value),price:priceCatalog.prices[size.value],priceRevision:priceCatalog.revision,channel:channel.value,reference:reference.value.trim(),adult:true,consent:true,version:'FF-FLEX-TEST-V1',...(referral.value.trim()?{referralCode:referral.value.trim().toLowerCase()}:{}),...first});if(ok){adult.checked=false;consent.checked=false;reference.value='';referral.value='';initial.reset();}}));
 const redeemButton=button(s,'מימוש תספורת FLEX',wrap(async()=>{const target=checkedId();await load(target);if(!m||m.closed)throw Error('אין כרטיסייה פעילה');if(!confirm('לאשר מימוש תספורת שבוצעה בפועל? FLEX '+m.size+' · יתרה '+m.remaining))return;await send({action:'redeem'});}));
 details.after(redeemButton);
 const reason=field('סיבת פעולה'),visit=select(s,'בחר מימוש להחזרה',[['','טען כרטיסייה לבחירת מימוש']]),days=field('ימי הארכה','number');visit.disabled=true;days.min='1';days.max='30';
 id.addEventListener('input',()=>{loadedId=null;show(null);reason.value='';adult.checked=false;consent.checked=false;clearOwnerStatus();status.textContent='יש לטעון את החשבון החדש לפני פעולה';});
 restoreButton=button(s,'החזרת מימוש שגוי',wrap(async()=>{
   const blocked=restoreBlock();
   if(blocked)throw Error(blocked);
   const target=checkedId(),chosen=visit.value,why=reason.value.trim();
   if(!why||!uuid.test(chosen))throw Error('יש לבחור מימוש ולהזין סיבה');
   await load(target);
   const refreshedBlock=restoreBlock();
   if(refreshedBlock)throw Error(refreshedBlock);
   if(!restoreChoices(m).some(v=>v.id===chosen))throw Error('המימוש אינו זמין להחזרה');
   if(!confirm('להחזיר את המימוש שנבחר (…'+chosen.slice(-8)+')? יתרה נוכחית '+m.remaining))return;
   if(await send({action:'restore',visitId:chosen,reason:why})){visit.value='';reason.value='';}
 }));
 restoreHint=el('p');
 restoreHint.id='ff-flex-restore-hint';
 restoreHint.setAttribute('aria-live','polite');
 restoreHint.style.cssText='color:#e4c58c;line-height:1.6;margin:8px 0 14px';
 restoreButton.setAttribute('aria-describedby',restoreHint.id);
 s.append(restoreHint);
 syncRestore();
 button(s,'הארכת יעד',wrap(async()=>{if(!reason.value.trim()||!Number.isInteger(Number(days.value))||Number(days.value)<1||Number(days.value)>30)throw Error('נדרשים סיבה וימים');await send({action:'extend',days:Number(days.value),reason:reason.value.trim()});}));
 button(s,'תיעוד ביטול מאוחר / אי הגעה',wrap(async()=>{if(!reason.value.trim())throw Error('נדרשת סיבה');await load(checkedId());if(!m||m.closed)throw Error('אין כרטיסייה פעילה');if(!reason.value.trim())throw Error('נדרשת סיבה');if(!confirm(m.warnings>0&&m.remaining>0?'לאשר אי הגעה נוספת? תספורת תופחת מהיתרה ולא תיספר למתנה.':'לאשר תיעוד אי הגעה ללא הפחתת תספורת?'))return;await send({action:'lateCancel',reason:reason.value.trim()});}));
 const refund=field('סכום החזר מדומה בשקלים','number'),refundRef=field('אסמכתת החזר TEST'),decision=select(s,'החלטה',[['declined','דחיית בקשה'],['approved','אישור ביטול והחזר מדומה']]);
 button(s,'טיפול בבקשת ביטול',wrap(async()=>{if(!m?.cancelRequest||!reason.value.trim())throw Error('נדרשת בקשה פתוחה וסיבה');const b={action:'refundReview',decision:decision.value,reason:reason.value.trim()};if(b.decision==='approved'){b.refundAgorot=Math.round(Number(refund.value)*100);b.reference=refundRef.value.trim();if(!/^TEST-[A-Z0-9-]{1,45}$/i.test(b.reference)||!Number.isSafeInteger(b.refundAgorot)||b.refundAgorot<0||b.refundAgorot>m.refundMaxAgorot)throw Error('סכום או אסמכתה לא תקינים');if(!confirm('אישור יסגור את כרטיסיית הבדיקה בלבד. לא יבוצע החזר אמיתי.'))return;}await send(b);}));
 button(s,'בירור אסמכתת פעולה ממתינה',wrap(async()=>{if(!pending)throw Error('אין פעולה ממתינה');const d=await get('/api/admin/flex/'+pending.id+'/receipt',{requestId:pending.body.requestId});if(d.mode!=='test'||d.verified!==true){status.textContent='אין עדיין אסמכתה; אין לבצע פעולה חדשה';return;}await finishConfirmed(d.result);}));
 button(s,'ניסיון חוזר עם אותו מזהה בלבד',wrap(retry));
 const roster=el('div');s.append(roster);
 async function loadControl(){control=await get('/api/admin/flex-control');if(control.mode!=='test')throw Error('Wrong mode');roster.replaceChildren(el('p','משתתפי FLEX: '+control.ids.length+'/3 · מכירה '+(control.paused?'מושהית':'פתוחה לבדיקה בלבד')));for(const x of control.ids)button(roster,x,wrap(()=>load(x)));}
 button(s,'טעינת משתתפים ובקרת FLEX',wrap(loadControl));button(s,'השהיה / חידוש מכירת FLEX',wrap(async()=>{if(!control||!reason.value.trim())throw Error('טען מצב והזן סיבה');await post('/api/admin/flex-control',{paused:!control.paused,revision:control.revision,reason:reason.value.trim()});await loadControl();status.textContent='מצב הבקרה אומת';}));const priceBox=el('section');priceBox.className='panel';priceBox.append(el('h3','ניהול מחירון עתידי · FLEX'));
 const inputs={};for(const n of [10,11,12]){const l=el('label','FLEX '+n+' · ₪'),i=el('input');i.type='number';i.min='0';i.step='1';l.append(i);priceBox.append(l);inputs[n]=i;}
 button(priceBox,'טעינת מחירון לעריכה',wrap(async()=>{const d=await loadPrices();for(const n of [10,11,12])inputs[n].value=d.prices[n];status.textContent='מחירון נטען · VIP '+d.vip+' ₪';}));
 button(priceBox,'שמירת מחירון עתידי',wrap(async()=>{if(!priceCatalog||!reason.value.trim())throw Error('יש לטעון מחירון ולהזין סיבה');const prices=Object.fromEntries([10,11,12].map(n=>[n,Number(inputs[n].value)]));if(!confirm('לשנות מחירון עתידי בלבד בסביבת בדיקה?'))return;const d=await post('/api/admin/flex-prices',{revision:priceCatalog.revision,prices,reason:reason.value.trim()});if(d.mode!=='test'||!d.available)throw Error('Not verified');priceCatalog=d;status.textContent='מחירון עתידי נשמר; רכישות קיימות לא שונו';}));
 s.append(priceBox);const analytics=el('section');analytics.className='panel';analytics.append(el('h3','אנליטיקה FLEX · הדמיה בלבד'));const report=el('div');
 button(analytics,'טעינת דוח FLEX',wrap(async()=>{const d=await get('/api/admin/flex-analytics');if(d.mode!=='test'||d.actualIncome!==false)throw Error('Wrong mode');report.replaceChildren(el('p','תקבולים מדומים: '+(d.grossAgorot/100).toFixed(2)+' ₪ · החזרים: '+(d.refundAgorot/100).toFixed(2)+' ₪ · נטו: '+(d.netAgorot/100).toFixed(2)+' ₪'),el('p','רכישות '+d.purchases+' · יתרה בתשלום '+d.paidBalance+' · ביקורים בכרטיסיות נוכחיות '+d.totalVisits+' · זמן משוער '+d.totalMinutes+' דקות'),el('p',d.partial?'הדוח הכספי חלקי':'סריקת אסמכתאות הושלמה'),el('p','אין נתוני בסיס מאומתים על תדירות קודמת; אין חישוב רווח נקי.'));for(const m of d.members)report.append(el('p',m.id+' · FLEX '+m.size+' · יתרה '+m.remaining+' · '+m.visitsPer30+' ביקורים ל-30 יום מנורמל · '+(m.paceBehind?'מאחור בקצב':'לא מסומן בפיגור')+' · '+states[m.giftState]));}));analytics.append(report);s.append(analytics);
 s.append(status);panel.append(s);if(pending)status.textContent='קיימת פעולה קודמת לבירור';
 days.inputMode='numeric';days.step='1';days.placeholder='הזן מספר ימים (1–30)';
 analytics.id='owner-flex-analytics';priceBox.id='owner-flex-prices';
 return {focusMember:()=>requestAnimationFrame(()=>details.scrollIntoView({block:'start',behavior:'auto'})),showAnalytics:()=>analytics.scrollIntoView({block:'start',behavior:'auto'}),selectMember:async target=>{
   if(busy||pending)throw Error('יש להשלים את פעולת FLEX הממתינה לפני זיהוי נוסף');
   busy=true;syncRestore();
   try{await load(target);if(!m||m.closed)throw Error('לא נמצאה כרטיסייה פעילה');requestAnimationFrame(()=>details.scrollIntoView({block:'start',behavior:'auto'}));}
   finally{busy=false;syncRestore();}
 }};
}
