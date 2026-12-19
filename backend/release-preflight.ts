// Paid-pilot preparation only. No route in this module creates real payments or grants membership.
import {actualReference,paidTable} from './paid-release';
import {continuationProof} from './paid-continuation.js';
import {renewalPolicyProof} from './renewal-policy.js';
import {consentProof} from './app-consent-rules.js';
import {privacyGuardianProof,manualAgeProof} from './privacy-guardian-rules.js';
import {paidAccessProof} from './paid-access-rules.js';
type LedgerMode='test'|'paid';
type Channel='cash'|'terminal';
type LedgerInput={mode:LedgerMode;kind:'payment'|'refund';reference:string;amountAgorot:number;channel:Channel;memberId:string;linkedReference?:string};
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function ledgerContract(raw:LedgerInput){
  if(!raw||!['test','paid'].includes(raw.mode)||!['payment','refund'].includes(raw.kind)||!uuid.test(raw.memberId)||
    !['cash','terminal'].includes(raw.channel)||!Number.isSafeInteger(raw.amountAgorot)||raw.amountAgorot<=0||raw.amountAgorot>1000000||
    typeof raw.reference!=='string'||!(/^[A-Z0-9][A-Z0-9._/-]{0,79}$/i.test(raw.reference)))throw Error('Invalid ledger draft');
  const reference=raw.reference.toUpperCase();
  const referenceAllowed=(v:string)=>raw.mode==='test'?/^TEST-[A-Z0-9-]{1,45}$/i.test(v):actualReference(v);
  if(!referenceAllowed(reference))throw Error('Wrong reference namespace');
  if(raw.kind==='refund'&&(typeof raw.linkedReference!=='string'||!(/^[A-Z0-9][A-Z0-9._/-]{0,79}$/i.test(raw.linkedReference))||
    raw.linkedReference.toUpperCase()===reference||!referenceAllowed(raw.linkedReference)))throw Error('Refund reference mismatch');
  if(raw.kind==='payment'&&raw.linkedReference!==undefined)throw Error('Unexpected linked reference');
  return {mode:raw.mode,table:raw.mode==='test'?'test_billing_entries':paidTable('test_billing_entries'),
    reference,amountAgorot:raw.amountAgorot,kind:raw.kind,channel:raw.channel,memberId:raw.memberId,linkedReference:raw.linkedReference?.toUpperCase()||null};
}
function localDate(raw:unknown){
  if(typeof raw!=='string')throw Error('Invalid appointment date');
  const m=/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(raw);
  if(!m)throw Error('Invalid appointment date');
  const [,d,mo,y,h,mi]=m,values=[+y,+mo,+d,+h,+mi];
  const dt=new Date(Date.UTC(values[0],values[1]-1,values[2],values[3],values[4]));
  if(+y<2000||+y>2100||dt.getUTCFullYear()!==+y||dt.getUTCMonth()+1!==+mo||dt.getUTCDate()!==+d||dt.getUTCHours()!==+h||dt.getUTCMinutes()!==+mi)throw Error('Invalid calendar date');
  return y+'-'+mo+'-'+d+'T'+h+':'+mi;
}
function identifier(value:unknown){
  if(typeof value!=='string'&&typeof value!=='number')throw Error('Missing identifier');
  const s=String(value);
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(s))throw Error('Invalid identifier');
  return s;
}
// Only synthetic appointment fixtures are passed to this adapter. Local wall time is retained.
// A webhook with this shape is NOT proof of an external reservation or a unique appointment ID.
export function previewCalmarkAppointment(raw:Record<string,unknown>){
  const start=localDate(raw.StartDate),end=localDate(raw.EndDate),created=localDate(raw.CreateDate);
  if(end<=start||typeof raw.ByCustomer!=='boolean')throw Error('Invalid appointment interval');
  const businessId=identifier(raw.BusinessId),employeeId=identifier(raw.EmployeeId);
  // Deliberately ignore names, telephone numbers and free-text fields.
  return {businessId,employeeId,start,end,created,timezone:'Asia/Jerusalem',byCustomer:raw.ByCustomer,externalBookingVerified:false,liveSync:false};
}
export function runReleasePreflight(){
  const fixture:LedgerInput={mode:'test',kind:'payment',reference:'TEST-DEMO-1',amountAgorot:18500,channel:'cash',memberId:'00000000-0000-4000-8000-000000000601'};
  const appointment={BusinessId:'DEMO-1',EmployeeId:'DEMO-2',StartDate:'01/12/2026 10:00',EndDate:'01/12/2026 10:20',CreateDate:'30/11/2026 18:30',ByCustomer:true,CustomerPhone:'ignored',CustomerFullName:'ignored'};
  const reject=(fn:()=>unknown)=>{try{fn();return false;}catch{return true;}};
  const continuation=continuationProof(),renewal=renewalPolicyProof(),consent=consentProof(),privacyGuardian=privacyGuardianProof(),manualAge=manualAgeProof(),releaseGate=paidAccessProof();
  const checks=[
    {name:'יעדי אחסון נפרדים',pass:ledgerContract(fixture).table==='test_billing_entries'&&ledgerContract({...fixture,mode:'paid',reference:'RECEIPT-FIXTURE-1'}).table===paidTable('test_billing_entries')&&paidTable('test_billing_entries')!==ledgerContract(fixture).table},
    {name:'חסימת אסמכתאות TEST, QA ו-DEMO בנתוני אמת',pass:['TEST-X','QA-PAID-X','DEMO-X'].every(reference=>reject(()=>ledgerContract({...fixture,mode:'paid',reference})))},
    {name:'חסימת אסמכתת אמת בנתוני בדיקה',pass:reject(()=>ledgerContract({...fixture,reference:'DEMO-REAL-1'}))},
    {name:'סכום מדויק באגורות בלבד',pass:reject(()=>ledgerContract({...fixture,amountAgorot:18500.5}))&&reject(()=>ledgerContract({...fixture,amountAgorot:-1}))},
    {name:'החזר משויך לאותה סביבת נתונים',pass:reject(()=>ledgerContract({...fixture,kind:'refund',reference:'TEST-REF-1',linkedReference:'DEMO-REAL-1'}))&&ledgerContract({...fixture,kind:'refund',reference:'TEST-REF-1',linkedReference:'TEST-DEMO-1'}).linkedReference==='TEST-DEMO-1'},
    {name:'קליטת מבנה תור Calmark סינתטי',pass:previewCalmarkAppointment(appointment).start==='2026-12-01T10:00'},
    {name:'דחיית תאריך לא קיים ותור הפוך',pass:reject(()=>previewCalmarkAppointment({...appointment,StartDate:'31/02/2026 10:00'}))&&reject(()=>previewCalmarkAppointment({...appointment,EndDate:'01/12/2026 09:00'}))},
    {name:'ללא שמירת שם או טלפון מהדוגמה',pass:!('CustomerPhone' in previewCalmarkAppointment(appointment))&&!('CustomerFullName' in previewCalmarkAppointment(appointment))},
    {name:'זכאות לאחר הפיילוט · '+continuation.passed+'/'+continuation.total+' כללים',pass:continuation.passed===continuation.total},
    {name:'מדיניות חידוש ותזכורות · '+renewal.passed+'/'+renewal.total+' כללים',pass:renewal.passed===renewal.total},
    {name:'אישור חובה לגרסת מסמכים · '+consent.passed+'/'+consent.total+' כללים',pass:consent.passed===consent.total},
    {name:'פרטיות והסכמת הורה · '+privacyGuardian.passed+'/'+privacyGuardian.total+' כללים',pass:privacyGuardian.passed===privacyGuardian.total},
    {name:'צירוף ידני לפי גיל · '+manualAge.passed+'/'+manualAge.total+' כללים',pass:manualAge.passed===manualAge.total},
    {name:'שער שחרור מרובה תנאים · '+releaseGate.passed+'/'+releaseGate.total+' כללים',pass:releaseGate.passed===releaseGate.total}
  ];
  return {checks,passed:checks.filter(c=>c.pass).length,total:checks.length,scope:'synthetic-contract-only',mode:'test',productionChanged:false,paidWritesEnabled:false,externalReleaseApproved:false,calmarkConnected:false,
    remaining:['אישור קבלה טכנית לפני שחרור בחשבונות מורשים בלבד; אין לפתוח את השער לצורך בדיקה','מסמכים וחשבונאות אושרו לפי דיווח הבעלים; נדרש אימות גרסאות והסכמה של המשתתף','שלב ראשון: בגיר מאומת אחד BASIC בלבד, חשבון נפרד מ-TEST ומפתח גיבוי תקין','אישור שחרור מפורש ונפרד','אחרי קליטה מורשית: תשלום חיצוני מתועד, קבלת ממשק לקוח, גיבוי אמת ושחזור מאומת','Calmark הוא היומן הקובע; אין סנכרון חי או שריון אוטומטי','FLEX ותורים מסחריים: קבלה בפועל והרחבה רק לאחר סקירה ואישור נפרדים']};
}
