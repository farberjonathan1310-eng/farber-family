// Read-only owner dashboard. No payment, no backup write, no release action.
export function mountFirstPaymentAcceptance(parent,api){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const section=el('section');section.className='panel';section.dir='rtl';parent.append(section);
 section.append(el('h3','קבלה סופית · תקבול ראשון וגיבוי אמת'),el('p','בדיקה לקריאה בלבד. בשלב הנעול אין קריאת מאגר מסחרי. לאחר תקבול חיצוני אמיתי, אמת את הרשומות ואת הכיסוי בגיבוי; אין כאן חיוב או פתיחת שער.'));
 const state=el('p','טרם נטען'),details=el('div'),button=el('button','אימות תקבול ראשון וגיבוי');button.type='button';state.setAttribute('role','status');
 const labels={'awaiting-explicit-owner-release':'מוכן לבדיקת טרום שחרור; ממתין לאישור מפורש','preflight-incomplete':'טרום שחרור: חסרה ראיית תשתית או הצפנה','awaiting-participant':'ממתין למשתתף בגיר אחד','awaiting-profile-and-consent':'ממתין לפרופיל והסכמה','awaiting-first-external-payment':'ממתין לתקבול חיצוני ראשון','awaiting-encrypted-backup':'תקבול רשום; ממתין לגיבוי מוצפן','awaiting-current-generation-backup':'ממתין לגיבוי המחזור הנוכחי','specific-payment-and-membership-covered':'התקבול הספציפי והמנוי מכוסים בגיבוי מאומת','write-in-progress':'פעולת כתיבה מתבצעת; יש לרענן','write-generation-changed':'מצב הנתונים השתנה; יש לרענן','payment-records-not-reconciled':'הרשומות אינן תואמות; אין לרשום תקבול נוסף','targeted-archive-review-required':'נדרש בירור גיבוי מורחב','specific-payment-backup-not-verified':'טרם אומת כיסוי התקבול הספציפי','backup-evidence-unavailable':'ראיית גיבוי לא זמינה'};
 let busy=false,timer=null,until=0,rerun=false,observer=null;
 const stop=el('button','עצירת מעקב');stop.type='button';stop.hidden=true;
 function halt(){if(timer)clearTimeout(timer);timer=null;until=0;stop.hidden=true;}
 function cancel(){rerun=false;halt();}
 stop.onclick=cancel;
 async function load(){
  if(busy)return;if(timer)clearTimeout(timer);timer=null;busy=true;button.disabled=true;state.textContent='קורא ראיות מהשרת...';details.replaceChildren();
  publish('קורא ראיות מהשרת…');
  try{
   const {data:d}=await api.get('/api/admin/recovery/first-payment-acceptance');
   if(d?.mode!=='first-payment-acceptance'||d.readOnly!==true)throw Error('Invalid evidence');
   state.textContent=labels[d.reason]||(d.state==='review'?'נדרש בירור — אין לבצע פעולה נוספת':'ממתין לאימות');
   publish(state.textContent);
   details.append(el('p','שער המסחר: '+(d.released?'פתוח בהרשאה':'סגור')+' · מפתח הצפנה: '+(d.encryptionConfigured?'תקין':'טרם אומת')+' · הכנת תשתית: '+(d.preflight?'אומתה':'טרם אומתה')));
   details.append(el('p','רישום התקבול: '+(d.recorded?'185 ₪ · דוח ואסמכתאות תואמים':'טרם אומת')+' · גיבוי התקבול הספציפי: '+(d.exactBackupCovered?'אומת':'טרם אומת')));
   if(d.recorded)details.append(el('p','יתרת מכסה לפני מגבלות שירות: '+d.remainingEntitlement+'/2'));
   if(d.backupProgress)details.append(el('p','מצב גיבוי: '+d.backupProgress.phase+' · '+d.backupProgress.index+'/'+d.backupProgress.collections+' אוספים'+(d.backupProgress.reason?' · '+d.backupProgress.reason:'')));
   details.append(el('p','אימות התקבול הוא אימות רישום פנימי בלבד. יש להשוות למסמך חשבונאי אמיתי ולוודא תצוגת לקוח. אין לסמן 100% על בסיס גיבוי מדומה.'));
   const waiting=['awaiting-encrypted-backup','awaiting-current-generation-backup','write-in-progress','write-generation-changed'].includes(d.reason);
   if(d.released&&waiting&&Date.now()<until&&section.isConnected&&document.visibilityState==='visible'){stop.hidden=false;details.append(el('p','מעקב קריאה בלבד פעיל כשהמסך פתוח; רענון אחת לדקה עד שעה.'));timer=setTimeout(()=>{if(section.isConnected&&document.visibilityState==='visible'&&Date.now()<until)void load();else halt();},60000);}else halt();
  }catch{halt();state.textContent='לא ניתן לאמת. יש לרענן; אין לבצע חיוב או רישום נוסף.';publish(state.textContent);}
  finally{busy=false;button.disabled=false;if(rerun&&section.isConnected){rerun=false;until=Date.now()+3600000;void load();}}
 }
 function publish(message){try{if(typeof observer==='function')observer(message);}catch{}}
 function start(onUpdate){if(typeof onUpdate==='function')observer=onUpdate;until=Date.now()+3600000;if(busy){rerun=true;return;}void load();}
 button.onclick=()=>start();section.append(button,stop,state,details);
 return {section,start};
}
