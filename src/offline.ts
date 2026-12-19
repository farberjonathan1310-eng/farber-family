import {writeSafety,verifyPendingWrite,releasePendingWrite} from './guarded-api';
const notice=document.createElement('section');
notice.setAttribute('role','alert');notice.setAttribute('aria-live','assertive');notice.dir='rtl';notice.tabIndex=-1;
notice.style.cssText='position:fixed;inset:0;z-index:2147483647;background:#101010;color:#fff;display:none;align-items:center;justify-content:center;padding:24px;text-align:center;font-family:inherit';
const message=document.createElement('div');message.style.cssText='max-width:420px;line-height:1.8';
const title=document.createElement('h2');title.style.color='#d4af37';
const details=document.createElement('p');
message.append(title,details);notice.append(message);document.body.append(notice);
const review=document.createElement('aside');review.dir='rtl';review.setAttribute('role','status');
review.style.cssText='display:none;position:fixed;bottom:calc(76px + env(safe-area-inset-bottom, 0px));left:8px;right:8px;z-index:2147483646;background:#241e15;color:#fff;border:1px solid #d4af37;border-radius:12px;padding:12px;max-height:45vh;overflow:auto;text-align:right;';
const reviewText=document.createElement('p');
const actions=document.createElement('div');actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-top:8px';
const acknowledge=document.createElement('button');acknowledge.type='button';acknowledge.textContent='אימות אסמכתה מול השרת';
const releaseButton=document.createElement('button');releaseButton.type='button';releaseButton.textContent='בדקתי – שחרור החסימה';
const refreshButton=document.createElement('button');refreshButton.type='button';refreshButton.textContent='רענון';
for(const b of [acknowledge,releaseButton,refreshButton])b.style.cssText='padding:10px 14px;background:#d4af37;color:#111;border:0;border-radius:8px;font:inherit';
releaseButton.style.background='transparent';releaseButton.style.color='#d4af37';releaseButton.style.border='1px solid #d4af37';
// Shown only after an automatic receipt check failed, or when no automatic check exists.
let checkFailed=false;let releaseTimer:ReturnType<typeof setTimeout>|undefined;
acknowledge.onclick=async()=>{acknowledge.disabled=true;try{const verified=await verifyPendingWrite();if(verified){render();location.reload();return;}checkFailed=true;}catch{checkFailed=true;}finally{acknowledge.disabled=!writeSafety.state().canVerify;}render();};
releaseButton.onclick=()=>{
  if(!window.confirm('לשחרר את החסימה?\n\nלפני כן בדוק ביתרה ובהיסטוריה אם הפעולה הקודמת בוצעה. אם היא מופיעה – אל תבצע אותה שוב.\nהשחרור לא שולח שום פעולה מחדש.'))return;
  if(releasePendingWrite())location.reload();
  else{reviewText.textContent='לא ניתן לשחרר כרגע: אין חיבור, או שהפעולה הקודמת אולי עדיין מתבצעת בשרת. נסה שוב בעוד דקה–שתיים.';}
};
refreshButton.onclick=()=>location.reload();
actions.append(acknowledge,releaseButton,refreshButton);
review.append(reviewText,actions);document.body.append(review);
const blockedByNotice=new Set<HTMLElement>();
function render(){
  const state=writeSafety.state();const blocked=!state.online;
  notice.style.display=blocked?'flex':'none';
  if(blocked){
    for(const element of Array.from(document.body.children))if(element!==notice&&element instanceof HTMLElement&&element.tagName!=='SCRIPT'&&!element.inert){element.inert=true;blockedByNotice.add(element);}
    if(!notice.contains(document.activeElement))notice.focus({preventScroll:true});
  }else{for(const element of blockedByNotice)element.inert=false;blockedByNotice.clear();}
  title.textContent='מצב חירום – אין חיבור לאינטרנט';
  details.textContent=(state.uncertain||state.recovery||state.pending)?'תוצאת פעולה אינה ידועה. יש לברר את האסמכתה והיתרה בשרת לאחר חזרת החיבור. אין לחייב או לממש שוב.':'אין חיבור כרגע. לא נשלחה אף פעולה, והמסך ייפתח מעצמו כשהחיבור יחזור.';
  // Durable journal (financial write): receipt check first, then manual release after checking balance/history.
  // Memory-only uncertainty (non-financial write): a refresh shows the current server state and clears it.
  const durable=state.recovery,memoryOnly=!durable&&state.uncertain&&!state.pending;
  review.style.display=!blocked&&(durable||memoryOnly)?'block':'none';
  // Release only after the original request can no longer be running (see RELEASE_DELAY_MS).
  const releaseReady=state.lateInFlight===0&&Date.now()>=state.releaseAt;
  clearTimeout(releaseTimer);
  if(durable&&!releaseReady&&state.releaseAt>Date.now())releaseTimer=setTimeout(render,state.releaseAt-Date.now()+500);
  if(durable){
    if(state.canVerify&&!checkFailed)reviewText.textContent='פעולה כספית קודמת לא אומתה (תשלום, מימוש, החזרה או FLEX). אפשר לקרוא נתונים; פעולות חדשות חסומות עד אימות האסמכתה בשרת.';
    else if(!releaseReady)reviewText.textContent='הפעולה הקודמת אולי עדיין מתבצעת בשרת. המתן כשתי דקות'+(state.canVerify?' ואמת שוב את האסמכתה.':', ואז בדוק ביתרה ובהיסטוריה.')+' אין לבצע אותה שוב בינתיים.';
    else reviewText.textContent='לא נמצאה אסמכתה אוטומטית לפעולה הקודמת. בדוק ביתרה ובהיסטוריה אם היא בוצעה. אם היא מופיעה – אל תבצע אותה שוב. לאחר הבדיקה אפשר לשחרר את החסימה.';
  }else if(memoryOnly){
    reviewText.textContent='פעולה קודמת לא אומתה. רענן כדי לראות את המצב העדכני מהשרת לפני שתנסה שוב.';
  }
  acknowledge.hidden=!(durable&&state.canVerify);acknowledge.disabled=!state.online||!state.canVerify;
  releaseButton.hidden=!(durable&&(checkFailed||!state.canVerify)&&releaseReady);
  refreshButton.hidden=!memoryOnly;
}
new MutationObserver(()=>{if(writeSafety.state().interrupted||!navigator.onLine)render();}).observe(document.body,{childList:true});
window.addEventListener('offline',writeSafety.connectionChanged);window.addEventListener('online',writeSafety.connectionChanged);
window.addEventListener('ff-write-safety',render);writeSafety.connectionChanged();
