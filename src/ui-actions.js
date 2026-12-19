// Shared UI safeguards. A lock protects an in-flight customer action, not server authorization.
let active=null;
export function beginCustomerAction(button){
  if(active||!button||button.disabled)return null;
  const token={};active=token;
  button.disabled=true;button.setAttribute('aria-busy','true');
  return ()=>{if(active!==token)return;active=null;button.disabled=false;button.removeAttribute('aria-busy');};
}
export function customerActionBusy(){return active!==null;}
export function uiError(err){
  const message=err?.response?.data?.error||err?.response?.data?.message||err?.message;
  if(message==='FF_WRITE_OFFLINE')return 'אין חיבור לרשת. הפעולה לא נשלחה; אפשר לנסות שוב כשהחיבור יחזור.';
  if(message==='FF_WRITE_ALREADY_IN_FLIGHT')return 'פעולה אחרת עדיין ממתינה לאימות; אין לשלוח שוב.';
  if(message==='FF_WRITE_RECOVERY_STORAGE_UNAVAILABLE')return 'הדפדפן חוסם שמירה מקומית (למשל גלישה פרטית), ולכן פעולות כספיות חסומות בו. אפשר לפתוח את האפליקציה בדפדפן רגיל.';
  if(message==='FF_WRITE_REQUIRES_REVIEW')return 'פעולה קודמת עדיין לא אומתה. ראה את ההודעה בתחתית המסך.';
  if(typeof message==='string'&&message.startsWith('FF_WRITE_'))return 'פעולה לא אומתה. יש לרענן ולברר את האסמכתה בשרת לפני פעולה חוזרת.';
  if(typeof message==='string'&&/[\u0590-\u05ff]/.test(message))return message;
  if(!globalThis.navigator?.onLine)return 'אין חיבור לרשת. הפעולה לא אומתה; אפשר לנסות שוב לאחר החיבור.';
  return 'לא ניתן לאמת את הפעולה כרגע. יש לברר את האסמכתה לפני ניסיון נוסף.';
}
