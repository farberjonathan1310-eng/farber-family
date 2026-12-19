import {appUrl} from './app-origin';
import {db,json,error,requireAuth,isAppDatabaseError,notifications,storage} from '@appdeploy/sdk';
import type {RouterContext,RouterRoutes} from '@appdeploy/sdk';
import {requireCurrentOwner} from './pilot-access';
import {account,currentPrices} from './billing';
import {referralWrites,ReferralRule} from './referrals';
import {initialAmounts,priorPaymentWrite} from './initial-purchase';
import type {InitialPurchase,PriorPayment} from './initial-purchase';
import {paidReleaseApproved,paidTable,paidTermsVersion,actualReference} from './paid-release';
import {approvedPaidParticipant} from './paid-continuation.js';
import {ageConsentValid,ageConditions} from './privacy-guardian-rules.js';
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const day=86400000,version='FF-FLEX-TEST-V1';
const plans={10:{paid:9,price:900,days:60},11:{paid:10,price:1000,days:65},12:{paid:11,price:1100,days:68}};
// Persisted synthetic QA fixtures use the original goal contract, not the current sales catalog.
const legacyFixtureDays={10:55,11:58,12:60};
type Size=10|11|12;
type PriceRow={revision:number;prices:Record<Size,number>};
const sizes:Size[]=[10,11,12];
const initialPrices={10:900,11:1000,12:1100};
function validPrices(p:Record<Size,number>,vip:number){return !!p&&sizes.every(n=>Number.isSafeInteger(p[n])&&p[n]>= (n-1)*100&&p[n]<=10000&&p[n]*4>=vip*n)&&p[10]<=p[11]&&p[11]<=p[12];}
async function priceRow(scope:(name:string)=>string=name=>name){return (await get<PriceRow>(scope('test_flex_control'),'prices'))||{revision:-1,prices:initialPrices};}
async function priceCatalog(){const row=await priceRow(),vip=(await currentPrices(Date.now())).VIP;return {mode:'test',revision:row.revision,prices:row.prices,vip,available:validPrices(row.prices,vip),days:{10:plans[10].days,11:plans[11].days,12:plans[12].days}};}

type Visit={id:string;date:string;kind:'paid'|'gift';reversed?:boolean};
type Flex={id:string;mode:'test'|'paid';revision:number;passId?:string;size?:Size;price?:number;start?:string;goal?:string;visits?:Visit[];restored?:number;extraDays?:number;giftOpened?:string|null;giftExpiry?:string|null;closed?:boolean;review?:boolean;warnings?:number;penalties?:{id:string;date:string}[];cancelRequest?:string|null;refund?:number;reference?:string;channel?:string;events?:{action:string;at:string;reason?:string;actor:string}[]};
type Absence={mode:string;status:string;kind:string;startDate:string;endDate:string};
const date=(t:number)=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;};
const plus=(s:string,n:number)=>new Date(Date.parse(s+'T00:00:00Z')+day*n).toISOString().slice(0,10);
const diff=(a:string,b:string)=>Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/day);
function extend(start:string,end:string,absences:Absence[],mode:'test'|'paid'='test'){
  const dates=new Set<string>();for(const a of absences){if(a.mode!==mode||a.status!=='published'||!['vacation','unexpected'].includes(a.kind)||!/^\d{4}-\d{2}-\d{2}$/.test(a.startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(a.endDate))continue;
    const n=diff(a.startDate,a.endDate);if(!Number.isFinite(n)||n<0||n>=90)continue;
    for(let i=0;i<=n;i++){const d=plus(a.startDate,i);if(d>=start)dates.add(d);}
  }
  for(const d of Array.from(dates).sort()){if(d<=end)end=plus(end,1);else break;}return end;
}
async function absences(scope:(name:string)=>string=name=>name){const rows:Absence[]=[];let cursor:string|undefined;
  for(let i=0;i<10;i++){const p=await db.list<Absence>(scope('test_absences'),{limit:50,nextToken:cursor});rows.push(...p.items);cursor=p.nextToken;if(!cursor)return rows;}
  throw new FlexRule('רשימת ההיעדרויות גדולה מדי לאימות מלא',503);
}
export function flexView(f:Flex|null,today:string,abs:Absence[]=[]){
  if(!f?.passId||!f.size||!f.start||!f.goal)return null;
  const p=plans[f.size],visits=(f.visits||[]).filter(v=>!v.reversed),paidCompleted=visits.filter(v=>v.kind==='paid').length,giftUsed=visits.some(v=>v.kind==='gift');
  const penalties=f.penalties||[],penaltyCount=penalties.length,paidUsed=paidCompleted+penaltyCount;
  const goal=extend(f.start,plus(f.goal,f.extraDays||0),abs,f.mode);
  const giftExpiry=f.giftOpened&&f.giftExpiry?extend(f.giftOpened,f.giftExpiry,abs,f.mode):null;
  const giftState=giftUsed?'used':f.review?'review':penaltyCount>0?'missed':paidCompleted===p.paid&&giftExpiry&&today<=giftExpiry?'available':giftExpiry&&today>giftExpiry?'expired':today>goal?'missed':'locked';
  const closed=!!f.closed||(!f.review&&!f.cancelRequest&&paidUsed===p.paid&&['used','expired','missed'].includes(giftState));
  const last=visits.map(v=>v.date).sort().pop()||null;
  const reminders:string[]=[];
  if(!closed&&!f.cancelRequest){if(paidUsed<p.paid){const since=diff(last||f.start,today);if(since>=8)reminders.push('כדאי להגביר את קצב ההגעה');else if(since>=6)reminders.push('הגיע הזמן לקבוע תור');const left=diff(today,goal);if(left>=0&&left<=14)reminders.push('נותרו '+left+' ימים להשלמת היעד');}
    if(giftState==='available')reminders.push('המתנה נפתחה'+(giftExpiry&&diff(today,giftExpiry)<=3?' · הזמן למימוש מוגבל':''));
  }
  return {passId:f.passId,size:f.size,price:f.price,paidQuota:p.paid,paidUsed,paidCompleted,penaltyCount,penalties,remaining:f.closed?0:p.paid-paidUsed,giftState,giftExpiry,giftDaysLeft:giftExpiry?Math.max(0,diff(today,giftExpiry)):null,goal,start:f.start,daysLeft:Math.max(0,diff(today,goal)),closed,closureKind:f.closed?'cancelled':closed?'completed':null,review:!!f.review,cancelRequest:f.cancelRequest||null,restored:f.restored||0,warnings:f.warnings||0,lastVisit:last,reminders,revision:f.revision,visits,refund:f.refund||0,refundMaxAgorot:f.closed?0:Math.round((f.price||p.price)*100*(p.paid-paidUsed)/p.paid)};
}
function lateCancelPatch(f:Flex,remaining:number,requestId:string,today:string){
  const warnings=(f.warnings||0)+1;
  if(warnings===1||remaining<=0)return {warnings};
  return {warnings,penalties:[...(f.penalties||[]),{id:requestId,date:today}],giftOpened:null,giftExpiry:null};
}
// A rule rejection is thrown before any write, so by default nothing was applied.
// Pass 'FF_OUTCOME_UNKNOWN' explicitly only where the result is truly unknown.
export class FlexRule extends Error{constructor(message:string,public status=409,public code:'FF_NOT_APPLIED'|'FF_OUTCOME_UNKNOWN'='FF_NOT_APPLIED'){super(message);}}
const get=async<T>(table:string,id:string)=>(await db.get<T>(table,[id],{consistent:true}))[0];
type Body=InitialPurchase & {action?:string;requestId?:string;size?:Size;price?:number;channel?:string;reference?:string;adult?:boolean;consent?:boolean;version?:string;reason?:string;days?:number;visitId?:string;decision?:string;refundAgorot?:number;priceRevision?:number;received?:boolean;returned?:boolean;referralCode?:string};
const table='test_flex_accounts',receipts='test_flex_receipts';
function fail(s:string,status=409,code?:'FF_NOT_APPLIED'|'FF_OUTCOME_UNKNOWN'):never{throw new FlexRule(s,status,code);}
const live=(p:{mode:string;status:string;startAt:string;endAt:string}|null,now:number)=>p?.mode==='test'&&p.status==='active'&&Date.parse(p.startAt)<=now&&now<Date.parse(p.endAt);
export async function flexActiveAt(id:string,scope:(name:string)=>string,now:number,mode:'test'|'paid'='test'){
  const f=await get<Flex>(scope(table),id);
  if(!f||f.mode!==mode||!f.passId)return false;
  const v=flexView(f,date(now),await absences(scope));return !!v&&!v.closed;
}
export async function flexBlocksMembership(id:string){const v=await summary(id);return !!v&&!v.closed;}
async function summary(id:string){const f=await get<Flex>(table,id);return f?.passId?flexView(f,date(Date.now()),await absences()):null;}
type FlexEnv={scope:(name:string)=>string;now:number;getMembership:(id:string,now:number)=>Promise<{status?:string}|null>;getPrices:(now:number)=>Promise<{VIP:number}>;mode?:'test'|'paid';termsVersion?:string};
async function execute(id:string,actor:string,b:Body,customer=false,env?:FlexEnv){
  const scope=env?.scope||(name=>name);
  const mode=env?.mode||'test',actual=mode==='paid'&&scope===paidTable;
  const paid=mode==='paid',terms=env?.termsVersion||version;
  if(actual&&!paidReleaseApproved())fail('הפיילוט בתשלום נעול',403);
  if(env&&!actual&&scope('test_flex_accounts')!==(paid?'qa_ff_paid_flex_v1_':'qa_ff_flex_v1_')+'test_flex_accounts'&&!(paid&&scope===currentPaidFlexQA))throw Error('Invalid FLEX scope');
  const refAllowed=(v:unknown)=>paid?(actual?actualReference(v):typeof v==='string'&&/^QA-PAID-FLEX-[A-Z0-9-]{1,40}$/.test(v)):typeof v==='string'&&/^TEST-[A-Z0-9-]{1,45}$/i.test(v);
  const paidParticipant=async()=>get<{mode:string;status:string;startAt:string;endAt:string;age?:string;consentVersion?:string;accessChangedAt?:string}>(scope('test_pilot_participants'),id);
  const table=scope('test_flex_accounts'),receipts=scope('test_flex_receipts');
  if(!b||!uuid.test(id)||!uuid.test(actor)||!uuid.test(b.requestId||'')||!b.action)fail('פרטי פעולה לא תקינים',400);
  if(customer?b.action!=='cancelRequest':!['purchase','redeem','restore','extend','lateCancel','refundReview'].includes(b.action))fail('פעולה אסורה',403);
  const key=id+':'+b.requestId,fingerprint=JSON.stringify([actor,b]);
  const replay=async()=>{const r=await get<{fingerprint:string;result:unknown}>(receipts,key);if(r&&r.fingerprint!==fingerprint)fail('מזהה פעולה כבר בשימוש');return r?.result;};
  const saved=await replay();if(saved)return saved;
  const now=env?.now??Date.now(),today=date(now),at=new Date(now).toISOString(),a=await absences(scope),f=await get<Flex>(table,id),v=flexView(f,today,a);
  if(f&&f.mode!==mode)fail('סביבת נתונים לא תואמת');
  if(paid){const participant=await paidParticipant();if(participant?.mode!=='paid'||!ageConsentValid(participant,terms))fail('נדרש משתתף בגיר עם הסכמה מתועדת',403);}
  const reason=typeof b.reason==='string'?b.reason.trim():'';
  const audit={action:b.action,at,actor,...(reason?{reason}:{})};
  let initial:ReturnType<typeof initialAmounts>|undefined;
  if(b.action!=='purchase'&&(b.initialCut!==undefined||b.priorPayment!==undefined||b.collectedNow!==undefined))fail('מימוש ראשוני אפשרי רק ברכישה',400);
  let next:Flex,extra:ReturnType<typeof db.tx.add|typeof db.tx.update>[]=[];
  if(b.action==='purchase'){
    if(id===actor||!b.size||!Object.hasOwn(plans,b.size)||(!actual&&b.adult!==true)||b.consent!==true||b.version!==terms||!['cash','terminal'].includes(b.channel||'')||!refAllowed(b.reference)||(paid&&b.received!==true))fail('נדרשים משתתף בגיר, הסכמה ותקבול מדומה',400);
    const p=plans[b.size],catalog=await (env?.getPrices||currentPrices)(now),pr=await priceRow(scope),price=pr.prices[b.size];
    if(((!env||actual)&&(b.priceRevision??-1)!==pr.revision)||b.price!==price||!validPrices(pr.prices,catalog.VIP))fail('מחיר FLEX אינו עומד בכלל ההגנה מול VIP');
    if(v&&!v.closed)fail('כבר קיימת כרטיסייה פעילה',409,'FF_NOT_APPLIED');
    const membership=await (env?.getMembership||account)(id,now);if(membership&&membership.status!=='inactive')fail('יש להמתין לסיום המנוי הקיים',409,'FF_NOT_APPLIED');
    const participant=await paidParticipant();
    if(!participant||participant.mode!==mode||participant.status!=='active'||(actual?!approvedPaidParticipant(participant,terms,now):!(Date.parse(participant.startAt)<=now&&now<Date.parse(participant.endAt))))fail('נדרש משתתף מאושר; רכישה חדשה באישור מנהל',403);
    const seats=await get<{revision:number;ids:string[]}>(scope('test_flex_control'),'seats'),ids=seats?.ids||[];
    if(!ids.includes(id)&&ids.length>=3)fail('כל שלושת מקומות FLEX תפוסים',409,'FF_NOT_APPLIED');
    const control=await get<{paused:boolean;revision:number}>(scope('test_pilot_control'),'global');
    const flexControl=await get<{paused:boolean;revision:number}>(scope('test_flex_control'),'pause');
    if(control?.paused||flexControl?.paused)fail('מכירת FLEX מושהית',409,'FF_NOT_APPLIED');
    const ref=b.reference!.toUpperCase(),refKey='manual-test:'+ref;
    if((await db.get(scope('test_billing_receipts'),[refKey,'manual-test:cash:'+ref,'manual-test:terminal:'+ref],{consistent:true})).some(Boolean))fail('אסמכתת התשלום כבר נוצלה');
    extra=[
      db.tx.update(scope('test_pilot_participants'),[{id,record:{status:'active'},if:{mode,status:'active',startAt:participant.startAt,endAt:participant.endAt,accessChangedAt:participant.accessChangedAt,...(paid?ageConditions(participant,terms):{})}}],{patch:true}),
      seats?db.tx.update(scope('test_flex_control'),[{id:'seats',record:{ids:ids.includes(id)?ids:[...ids,id],revision:seats.revision+1},if:{revision:seats.revision}}],{patch:true}):db.tx.add(scope('test_flex_control'),[{id:'seats',ids:[id],revision:0}]),
      control?db.tx.update(scope('test_pilot_control'),[{id:'global',record:{paused:false},if:{paused:false,revision:control.revision}}],{patch:true}):db.tx.add(scope('test_pilot_control'),[{id:'global',paused:false,revision:0}]),
      flexControl?db.tx.update(scope('test_flex_control'),[{id:'pause',record:{paused:false},if:{paused:false,revision:flexControl.revision}}],{patch:true}):db.tx.add(scope('test_flex_control'),[{id:'pause',paused:false,revision:0}]),
      db.tx.add(scope('test_billing_receipts'),[{id:refKey,fingerprint,result:{outcome:'referenceUsed'},memberId:id,at}]),
      ...(pr.revision>=0?[db.tx.update(scope('test_flex_control'),[{id:'prices',record:{revision:pr.revision},if:{revision:pr.revision}}],{patch:true})]:[db.tx.add(scope('test_flex_control'),[{id:'prices',revision:0,prices:initialPrices}])])
    ];
    try{initial=initialAmounts(b,price,true,ref,refAllowed);if(initial.priorPayment)extra.push(...await priorPaymentWrite(scope,initial.priorPayment,id,at,fingerprint));}catch(e){if(isAppDatabaseError(e))throw e;fail(e instanceof Error?e.message:'תקבול לא תקין',400);}
    if(b.referralCode){try{extra.push(...await referralWrites(scope,mode,id,b.referralCode,now,key));}catch(e){if(e instanceof ReferralRule)fail(e.message,e.status);throw e;}}
    next={id,mode,revision:(f?.revision??-1)+1,passId:b.requestId,size:b.size,price,start:today,goal:plus(today,env&&!actual&&scope!==currentPaidFlexQA?legacyFixtureDays[b.size]:p.days),visits:initial?.initialCut?[{id:b.requestId!,date:today,kind:'paid'}]:[],restored:0,extraDays:0,giftOpened:null,giftExpiry:null,closed:false,review:false,warnings:0,cancelRequest:null,reference:ref,channel:b.channel,events:[audit]};
  }else{
    if(!f||!v||!f.passId)fail('אין כרטיסייה',409,'FF_NOT_APPLIED');
    next={...f,revision:f.revision+1,events:[audit,...(f.events||[])].slice(0,100)};
    if(b.action==='cancelRequest'){if(v.closed||f.cancelRequest)fail('אין כרטיסייה פתוחה לביטול',409,'FF_NOT_APPLIED');next.cancelRequest=b.requestId;}
    else if(b.action==='refundReview'){
      if(!f.cancelRequest||!['approved','declined'].includes(b.decision||'')||!reason||reason.length>500)fail('נדרשת בקשה וסיבת החלטה');
      if(b.decision==='approved'){
        if(!Number.isSafeInteger(b.refundAgorot)||b.refundAgorot!<0||b.refundAgorot!>v.refundMaxAgorot||!refAllowed(b.reference)||(paid&&b.refundAgorot!>0&&b.returned!==true))fail('פרטי החזר או אסמכתה אינם תקינים');
        const ref='manual-test:'+b.reference!.toUpperCase();const rawRef=b.reference!.toUpperCase();if((await db.get(scope('test_billing_receipts'),[ref,'manual-test:cash:'+rawRef,'manual-test:terminal:'+rawRef],{consistent:true})).some(Boolean))fail('אסמכתה כבר נוצלה');
        extra.push(db.tx.add(scope('test_billing_receipts'),[{id:ref,fingerprint,result:{outcome:'referenceUsed'},memberId:id,at}]));
        next.closed=true;next.refund=b.refundAgorot!/100;
      }
      next.cancelRequest=null;
    }else{
      if(f.closed||f.cancelRequest||f.review)fail('נדרש בירור מנהל');
      if(b.action==='restore'){const membership=await (env?.getMembership||account)(id,now);if(membership&&membership.status!=='inactive')fail('לא ניתן לפתוח מחדש FLEX במקביל למנוי');}
      if(b.action==='redeem'){
        const participant=await paidParticipant();
        if(participant?.mode!==mode||participant.status!=='active'||(actual&&!approvedPaidParticipant(participant,terms,now))||(paid&&(!ageConsentValid(participant,terms))))fail('הגישה הושהתה; נדרש בירור מנהל',403);
        if(paid)extra.push(db.tx.update(scope('test_pilot_participants'),[{id,record:{status:'active'},if:{mode,status:'active',...ageConditions(participant,terms),accessChangedAt:participant.accessChangedAt}}],{patch:true}));
        if(v.closed||v.visits.some(x=>x.date===today))fail('אין זכאות למימוש נוסף היום',409,'FF_NOT_APPLIED');
        if(a.some(x=>x.mode===mode&&x.status==='published'&&x.startDate<=today&&today<=x.endDate))fail('המספרה סגורה היום',409,'FF_NOT_APPLIED');
        const kind=v.remaining>0?'paid':v.giftState==='available'?'gift':null;if(!kind)fail('אין יתרה זמינה למימוש',409,'FF_NOT_APPLIED');
        next.visits=[...(f.visits||[]),{id:b.requestId!,date:today,kind}];
        if(kind==='paid'&&v.remaining===1&&v.penaltyCount===0&&today<=v.goal){next.giftOpened=today;next.giftExpiry=plus(today,7);}
      }else if(b.action==='restore'){
        if(!reason||reason.length>500||(f.restored||0)>=2)fail('נדרשת סיבה ומכסת ההחזרות טרם נוצלה',409,'FF_NOT_APPLIED');
        const visit=v.visits.find(x=>x.id===b.visitId);if(!visit)fail('מימוש לא נמצא',409,'FF_NOT_APPLIED');
        next.visits=(f.visits||[]).map(x=>x.id===visit.id?{...x,reversed:true}:x);next.restored=(f.restored||0)+1;
        if(visit.kind==='paid'){if(v.giftState==='used'){next.review=true;}else{next.giftOpened=null;next.giftExpiry=null;}}
      }else if(b.action==='extend'){
        if(!reason||reason.length>500||!Number.isSafeInteger(b.days)||b.days!<1||b.days!>30||v.closed||today>v.goal)fail('ניתן להאריך יעד פתוח בלבד, עד 30 יום בפעולה');
        next.extraDays=(f.extraDays||0)+b.days!;
        if(f.giftExpiry&&v.giftState==='available')next.giftExpiry=plus(f.giftExpiry,b.days!);
      }else if(b.action==='lateCancel'){
        if(v.closed||!reason||reason.length>500)fail('נדרשת סיבה');
        Object.assign(next,lateCancelPatch(f,v.remaining,b.requestId!,today));
      }
    }
  }
  const result={mode,charged:false,externalPaymentRecorded:paid&&b.action==='purchase',externalRefundRecorded:paid&&b.action==='refundReview'&&b.decision==='approved'&&b.refundAgorot!>0,id:b.requestId,summary:flexView(next,today,a),...(initial?.initialCut?{initialCut:true,collectedNow:initial.collectedNow,priorPayment:initial.priorPayment}:{})};
  if(actual&&b.action==='purchase'){
    const p=await paidParticipant();if(!approvedPaidParticipant(p,terms,Date.now()))fail('נדרש אישור משתתף תקף',403);
  }
  try{await db.transact([
    f?db.tx.update(table,[{id,record:next,if:{revision:f.revision}}]):db.tx.add(table,[next]),
    ...extra,db.tx.add(receipts,[{id:key,memberId:id,passId:next.passId,fingerprint,result,at,action:b.action,reference:b.reference||null,mode,channel:b.action==='purchase'?b.channel:undefined,price:b.action==='purchase'?b.price:undefined,priorPayment:initial?.priorPayment,collectedNow:initial?.collectedNow,initialCut:initial?.initialCut,refundAgorot:b.action==='refundReview'&&b.decision==='approved'?b.refundAgorot:undefined}])
  ]);}catch(e){const r=await replay();if(r)return r;throw e;}
  return result;
}

export function createPaidFlexEngine(getMembership:FlexEnv['getMembership'],getPrices:FlexEnv['getPrices']){
  const env=():FlexEnv=>({scope:paidTable,mode:'paid',now:Date.now(),termsVersion:paidTermsVersion,getMembership,getPrices});
  const assert=()=>{if(!paidReleaseApproved())fail('הפיילוט בתשלום נעול',403);};
  return {
    catalog:async()=>{assert();const row=await priceRow(paidTable),vip=(await getPrices(Date.now())).VIP;return {mode:'paid',revision:row.revision,prices:row.prices,vip,available:validPrices(row.prices,vip),days:{10:plans[10].days,11:plans[11].days,12:plans[12].days}};},
    summary:async(id:string)=>{assert();const f=await get<Flex>(paidTable(table),id);if(f&&f.mode!=='paid')fail('סביבת נתונים לא תואמת');return {mode:'paid',summary:f?.passId?flexView(f,date(Date.now()),await absences(paidTable)):null};},
    run:async(id:string,actor:string,b:Body,customer=false)=>{assert();return execute(id,actor,b,customer,env());},
    receipt:async(id:string,requestId:string)=>{assert();const r=await get<{mode:string;memberId:string;result:unknown}>(paidTable(receipts),id+':'+requestId);return {mode:'paid',verified:r?.mode==='paid'&&r.memberId===id,result:r?.mode==='paid'&&r.memberId===id?r.result:null,absenceIsNotRejection:true};},
    ledger:async(cursor?:string)=>{assert();const p=await db.list<{mode:string;memberId:string;action:string;reference:string;channel?:string;price?:number;priorPayment?:PriorPayment;collectedNow?:number;refundAgorot?:number;at:string;result?:{externalRefundRecorded?:boolean}}>(paidTable(receipts),{limit:25,nextToken:cursor});return {mode:'paid',items:p.items.flatMap(r=>r.mode!=='paid'?[]:r.action==='purchase'&&Number.isSafeInteger(r.price)?[{memberId:r.memberId,reference:r.reference,channel:r.channel,at:r.at,amountAgorot:Math.round((r.collectedNow??r.price!)*100)},...(r.priorPayment?[{memberId:r.memberId,reference:r.priorPayment.reference,channel:r.priorPayment.channel,at:r.at,amountAgorot:r.priorPayment.amount*100}]:[])]:r.action==='refundReview'&&r.result?.externalRefundRecorded===true&&Number.isSafeInteger(r.refundAgorot)?[{memberId:r.memberId,reference:r.reference,channel:'refund',at:r.at,amountAgorot:-r.refundAgorot!}]:[]),nextToken:p.nextToken||null,accountingDocument:false};}
  };
}
const paidFlexScope=(name:string)=>'qa_ff_paid_flex_v1_'+name;

const currentPaidFlexQA=(name:string)=>'qa_ff_paid_flex_current_2027_'+name;
export async function runCurrentPaidFlexQA(){
  const table='qa_ff_current_paid_acceptance',key='flex-current-v1';
  if((await db.get<{status:string}>(table,[key],{consistent:true}))[0]?.status==='passed')return;
  const base=Date.parse('2027-01-01T10:00:00Z'),terms='QA-PAID-CURRENT-FLEX',scope=currentPaidFlexQA;
  const owner='00000000-0000-4000-8000-000000009200';
  const checks:string[]=[];
  for(const size of sizes){
    const id='00000000-0000-4000-8000-'+String(9200+size).padStart(12,'0');
    const req=(n:number)=>'00000000-0000-4000-8000-'+String(9300+size*10+n).padStart(12,'0');
    const t=scope('test_pilot_participants');
    if(!await get(t,id))await db.tx.add(t,[{id,mode:'paid',status:'active',age:'adult',consentVersion:terms,startAt:new Date(base).toISOString(),endAt:new Date(base+90*day).toISOString()}]);
    const run=(n:number,b:Body,days=0)=>execute(id,owner,{...b,requestId:req(n)},false,{scope,mode:'paid',termsVersion:terms,now:base+days*day,getMembership:async()=>null,getPrices:async()=>({VIP:360})}) as Promise<{summary:NonNullable<ReturnType<typeof flexView>>;id:string;charged:boolean;externalPaymentRecorded:boolean}>;
    const p=plans[size],buy:Body={action:'purchase',size,price:p.price,channel:'cash',reference:'QA-PAID-FLEX-CURRENT-'+size,adult:true,consent:true,version:terms,received:true};
    const x=await run(0,buy),y=await run(0,buy);
    if(x.charged!==false||x.externalPaymentRecorded!==true||y.id!==x.id||x.summary.remaining!==p.paid||x.summary.goal!==plus(date(base),p.days))throw Error('CURRENT_FLEX_PURCHASE_'+size);
    checks.push('FLEX '+size+': '+p.price+' / '+p.days+' days, purchase and replay');
    if(size===10){
      const r=await run(1,{action:'redeem'}),same=await run(1,{action:'redeem'});
      if(r.summary.remaining!==8||same.summary.remaining!==8)throw Error('CURRENT_FLEX_REDEEM');
      const z=await run(2,{action:'restore',visitId:req(1),reason:'synthetic only'});
      if(z.summary.remaining!==9||z.summary.restored!==1)throw Error('CURRENT_FLEX_RESTORE');
      const late=await run(3,{action:'redeem'},61);
      if(late.summary.remaining!==8||late.summary.giftState!=='missed')throw Error('CURRENT_FLEX_LATE_BALANCE');
      checks.push('FLEX 10: redemption, replay, restoration and paid balance after goal');
    }
    if(await get('test_flex_accounts',id)||await get(paidTable('test_flex_accounts'),id))throw Error('CURRENT_FLEX_ISOLATION');
  }
  const [ok]=await db.tx.add(table,[{id:key,status:'passed',verifiedAt:new Date().toISOString(),checks,productionChanged:false}]);
  if(!ok&&(await get<{status:string}>(table,key))?.status!=='passed')throw Error('CURRENT_FLEX_PROOF');
}

const paidFlexProofTable='qa_ff_paid_flex_proof_v1';
type PaidFlexQA={phase:number;status:string;checks:string[];revision:number;verifiedAt:string};
export async function paidFlexIntegrationProof(){
 const p=await get<PaidFlexQA>(paidFlexProofTable,'v1');
 return {scope:'isolated-paid-flex',status:p?.status||'pending',checks:p?.checks||[],total:3,verifiedAt:p?.verifiedAt||null,productionChanged:false,paidWritesEnabled:false};
}
export async function runPaidFlexIntegrationQA(){
 const old=await get<PaidFlexQA>(paidFlexProofTable,'v1');if(old?.status==='passed')return;
 const phase=old?.phase||0,id='00000000-0000-4000-8000-000000000971',ownerId='00000000-0000-4000-8000-000000000972',base=Date.parse('2026-12-01T10:00:00Z'),terms='QA-PAID-FLEX-TERMS';
 const req=(n:number)=>'00000000-0000-4000-8000-'+String(980+n).padStart(12,'0');
 const run=(n:number,b:Body,days=0,customer=false)=>execute(id,customer?id:ownerId,{...b,requestId:req(n)},customer,{scope:paidFlexScope,mode:'paid',termsVersion:terms,now:base+days*day,getMembership:async()=>null,getPrices:async()=>({VIP:360})}) as Promise<{summary:NonNullable<ReturnType<typeof flexView>>;id:string;mode:string;charged:boolean;externalPaymentRecorded:boolean;externalRefundRecorded:boolean}>;
 const assert=(x:unknown)=>{if(!x)throw Error('PAID_FLEX_QA_PHASE_'+phase);};
 const reject=async(fn:()=>Promise<unknown>)=>{try{await fn();}catch(e){if(e instanceof FlexRule)return;throw e;}throw Error('PAID_FLEX_QA_EXPECTED_REJECTION');};
 const purchase:Body={action:'purchase',size:10,price:900,channel:'cash',reference:'QA-PAID-FLEX-ONE',adult:true,consent:true,version:terms,received:true};
 if(phase===0){
  const t=paidFlexScope('test_pilot_participants');if(!await get(t,id))await db.tx.add(t,[{id,mode:'paid',status:'active',age:'adult',consentVersion:terms,startAt:new Date(base).toISOString(),endAt:new Date(base+30*day).toISOString()}]);
  await reject(()=>run(10,{...purchase,reference:'TEST-INVALID'}));await reject(()=>run(11,{...purchase,received:false}));
  const x=await run(0,purchase),y=await run(0,purchase);assert(x.mode==='paid'&&x.charged===false&&x.externalPaymentRecorded===true&&x.summary.remaining===9&&y.id===x.id);
  await reject(()=>run(12,{...purchase,reference:'QA-PAID-FLEX-TWO'}));
 }else if(phase===1){
  const x=await run(1,{action:'redeem'}),y=await run(1,{action:'redeem'});assert(x.summary.remaining===8&&y.summary.remaining===8);
  const current=await get<Flex>(paidFlexScope('test_flex_accounts'),id);if(!current?.visits?.some(v=>v.id===req(1)&&v.reversed))await reject(()=>run(13,{action:'redeem'}));
  const z=await run(2,{action:'restore',visitId:req(1),reason:'fixture'});assert(z.summary.remaining===9&&z.summary.restored===1);
 }else if(phase===2){
  const x=await run(3,{action:'redeem'},60);assert(x.summary.remaining===8&&x.summary.giftState==='missed');
  await run(4,{action:'cancelRequest'},61,true);
  await reject(()=>run(14,{action:'refundReview',decision:'approved',reason:'fixture',refundAgorot:80000,reference:'QA-PAID-FLEX-REFUND',returned:false},61));
  const y=await run(5,{action:'refundReview',decision:'approved',reason:'fixture',refundAgorot:80000,reference:'QA-PAID-FLEX-REFUND',returned:true},61);assert(y.summary.closed&&y.summary.refund===800&&y.externalRefundRecorded===true&&y.charged===false);
  assert(!(await get('test_flex_accounts',id))&&!(await get(paidTable('test_flex_accounts'),id)));
 }else throw Error('Invalid paid FLEX QA phase');
 const names=['רכישה ידנית, אסמכתה והפרדת סביבה','מימוש יחיד והחזרה','שמירת יתרה והחזר מתועד ללא העברת כסף'];
 const row={phase:phase+1,status:phase===2?'passed':'running',checks:names.slice(0,phase+1),revision:(old?.revision??-1)+1,verifiedAt:new Date().toISOString()};
 const ok=old?(await db.tx.update(paidFlexProofTable,[{id:'v1',record:row,if:{revision:old.revision}}],{patch:true}))[0]:(await db.tx.add(paidFlexProofTable,[{id:'v1',...row}]))[0];if(!ok)throw Error('Paid FLEX QA checkpoint changed');
}
// Exercise the gift and repurchase branch on a separate synthetic paid-shaped account.
// The earlier paid integration proof already covers purchase and partial redemption.
const giftCycleTable='qa_ff_paid_flex_gift_cycle_v1';
export async function paidFlexGiftCycleProof(){
  const p=await get<PaidFlexQA>(giftCycleTable,'v1');
  return {status:p?.status||'pending',checks:p?.checks||[],total:2,verifiedAt:p?.verifiedAt||null,scope:'isolated-paid-flex-gift-cycle',productionChanged:false,paidWritesEnabled:false};
}
export async function runPaidFlexGiftCycleQA(){
  const old=await get<PaidFlexQA>(giftCycleTable,'v1');if(old?.status==='passed')return;
  const phase=old?.phase||0,id='00000000-0000-4000-8000-000000008201',owner='00000000-0000-4000-8000-000000008202',terms='QA-PAID-FLEX-TERMS',base=Date.parse('2026-12-01T10:00:00Z');
  const req=(n:number)=>'00000000-0000-4000-8000-'+String(8210+n).padStart(12,'0');
  const run=(n:number,b:Body,days:number)=>execute(id,owner,{...b,requestId:req(n)},false,{scope:paidFlexScope,mode:'paid',termsVersion:terms,now:base+days*day,getMembership:async()=>null,getPrices:async()=>({VIP:360})}) as Promise<{summary:NonNullable<ReturnType<typeof flexView>>;id:string;charged:boolean;externalPaymentRecorded:boolean}>;
  const check=(v:unknown)=>{if(!v)throw Error('PAID_FLEX_GIFT_CYCLE_QA_PHASE_'+phase);};
  const buy:Body={action:'purchase',size:12,price:1100,channel:'terminal',reference:'QA-PAID-FLEX-GIFT-REBUY',adult:true,consent:true,version:terms,received:true};
  if(phase===0){
    const participants=paidFlexScope('test_pilot_participants'),accounts=paidFlexScope('test_flex_accounts');
    if(!await get(participants,id))await db.tx.add(participants,[{id,mode:'paid',status:'active',age:'adult',consentVersion:terms,startAt:new Date(base).toISOString(),endAt:new Date(base+90*day).toISOString()}]);
    if(!await get(accounts,id)){
      const start=date(base),visits=Array.from({length:9},(_,i)=>({id:req(10+i),date:plus(start,i*6),kind:'paid'}));
      await db.tx.add(accounts,[{id,mode:'paid',revision:0,passId:req(9),size:11,price:1000,start,goal:plus(start,58),visits,restored:0,extraDays:0,closed:false,review:false,reference:'QA-PAID-FLEX-GIFT-SEED',channel:'cash'}]);
    }
    const x=await run(0,{action:'redeem'},54);
    check(x.summary.remaining===0&&x.summary.paidUsed===10&&x.summary.giftState==='available'&&!x.summary.closed&&x.summary.giftDaysLeft===7&&x.charged===false);
    try{await run(1,buy,54);throw Error('Premature purchase allowed');}catch(e){if(!(e instanceof FlexRule))throw e;}
  }else if(phase===1){
    const a=await run(2,{action:'redeem'},60),b=await run(2,{action:'redeem'},60);
    check(a.summary.giftState==='used'&&a.summary.closed&&a.summary.closureKind==='completed'&&a.summary.visits.length===11&&a.charged===false&&b.id===a.id);
    const c=await run(3,buy,61);
    check(c.summary.size===12&&c.summary.remaining===11&&!c.summary.closed&&c.summary.giftState==='locked'&&c.summary.restored===0&&c.externalPaymentRecorded===true&&c.charged===false);
    check(!await get('test_flex_accounts',id)&&!await get(paidTable('test_flex_accounts'),id));
  }else throw Error('Invalid gift cycle phase');
  const names=['last paid visit opens seven-day gift; premature repurchase blocked','gift completion, exact replay, fresh pass and isolation'];
  const row={phase:phase+1,status:phase===1?'passed':'running',checks:names.slice(0,phase+1),revision:(old?.revision??-1)+1,verifiedAt:new Date().toISOString()};
  const ok=old?(await db.tx.update(giftCycleTable,[{id:'v1',record:row,if:{revision:old.revision}}],{patch:true}))[0]:(await db.tx.add(giftCycleTable,[{id:'v1',...row}]))[0];
  if(!ok)throw Error('Gift cycle checkpoint changed');
}
const respond=(fn:(ctx:RouterContext)=>Promise<unknown>)=>async(ctx:RouterContext)=>{try{return json(await fn(ctx));}catch(e){if(e instanceof FlexRule)return json({error:e.message,code:e.code},e.status);if(isAppDatabaseError(e)&&['AppDatabaseConflict','AppDatabaseConditionFailed','AppDatabaseDuplicateId'].includes(e.code))return json({error:'הנתונים השתנו. יש לבדוק את הפעולה המקורית ולנסות שוב עם אותו מזהה.',code:'FF_OUTCOME_UNKNOWN'},409);throw e;}};
const actionResponse=(fn:(ctx:RouterContext)=>Promise<unknown>)=>respond(async ctx=>{
 try{return await fn(ctx);}catch(e){
  const b=ctx.body as Body|null;
  if(e instanceof FlexRule&&uuid.test(b?.requestId||'')&&e.code==='FF_NOT_APPLIED')return {mode:'test',charged:false,id:b!.requestId,rejected:true,code:e.code,message:e.message};
  throw e;
 }
});
const owner=[requireAuth(),requireCurrentOwner];
export const flexRoutes:RouterRoutes={
 'GET /api/flex/catalog':[requireAuth(),respond(async()=>priceCatalog())],
 'POST /api/admin/flex-prices':[...owner,respond(async ctx=>{
   const b=ctx.body as {revision:number;prices:Record<Size,number>;reason:string};
   if(!b||!Number.isSafeInteger(b.revision)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)fail('נדרשת סיבה ומחירון תקין',400);
   const old=await priceRow(),vip=(await currentPrices(Date.now())).VIP;if(old.revision!==b.revision)fail('המחירון השתנה; יש לרענן');
   if(!validPrices(b.prices,vip))fail('מחירון FLEX נמוך ממחיר הבסיס או VIP, או אינו מדורג',400);
   const record={revision:old.revision+1,prices:{10:b.prices[10],11:b.prices[11],12:b.prices[12]},reason:b.reason.trim(),actor:ctx.user!.userId,at:new Date().toISOString()};
   const ok=old.revision<0?(await db.tx.add('test_flex_control',[{id:'prices',...record}]))[0]:(await db.tx.update('test_flex_control',[{id:'prices',record,if:{revision:old.revision}}],{patch:true}))[0];if(!ok)fail('המחירון השתנה; יש לרענן');return priceCatalog();
 })],
 'GET /api/admin/flex-analytics':[...owner,respond(async()=>flexAnalytics())],
 'GET /api/flex/notices':[requireAuth(),respond(async ctx=>flexNotices(ctx.user!.userId))],
 'POST /api/flex/notices/preference':[requireAuth(),respond(async ctx=>{
   const id=ctx.user!.userId,b=ctx.body as {enabled:boolean;expectedUserId?:string};if(typeof b?.enabled!=='boolean')fail('בחירה לא תקינה',400);
   if(typeof b.expectedUserId!=='string'||b.expectedUserId!==id)fail('החשבון השתנה; יש לרענן',409);
   const f=await get<Flex>(table,id);if(!f?.passId||f.mode!=='test')fail('נדרש חשבון FLEX לבדיקה',403);
   const old=await get<{revision:number}>('test_flex_notice_preferences',id),record={mode:'test',enabled:b.enabled,revision:(old?.revision??-1)+1,at:new Date().toISOString()};
   const ok=old?(await db.tx.update('test_flex_notice_preferences',[{id,record,if:{revision:old.revision}}],{patch:true}))[0]:(await db.tx.add('test_flex_notice_preferences',[{id,...record}]))[0];if(!ok)fail('העדפה השתנתה');return {mode:'test',enabled:b.enabled};
 })],
 'GET /api/flex/me':[requireAuth(),respond(async ctx=>({mode:'test',summary:await summary(ctx.user!.userId)}))],
 'GET /api/flex/cancel-receipt':[requireAuth(),respond(async ctx=>{if(!uuid.test(ctx.query.requestId||''))fail('מזהה לא תקין',400);const r=await get<{result:{id?:string;mode?:string}}>(receipts,ctx.user!.userId+':'+ctx.query.requestId);return {mode:'test',verified:r?.result?.mode==='test'&&r.result.id===ctx.query.requestId,result:r?.result||null,absenceIsNotRejection:true};})],
 'POST /api/flex/cancel':[requireAuth(),actionResponse(ctx=>execute(ctx.user!.userId,ctx.user!.userId,{...(ctx.body as Body),action:'cancelRequest'},true))],
 'GET /api/admin/flex/:id':[...owner,respond(async ctx=>{if(!uuid.test(ctx.params.id))fail('מזהה לא תקין',400);return {mode:'test',summary:await summary(ctx.params.id)};})],
 'POST /api/admin/flex/:id':[...owner,actionResponse(ctx=>execute(ctx.params.id,ctx.user!.userId,ctx.body as Body))],
 'POST /api/admin/flex/:id/test-push':[...owner,respond(async ctx=>{
   const id=ctx.params.id;if(!uuid.test(id)||id===ctx.user!.userId)fail('נדרש חשבון בדיקה נפרד',400);
   const v=await summary(id),f=await get<Flex>(table,id),pref=await get<{enabled:boolean;mode:string}>('test_flex_notice_preferences',id),participant=await get<{mode:string;status:string}>('test_pilot_participants',id);
   if(!v||f?.mode!=='test'||participant?.mode!=='test'||participant.status!=='active'||pref?.mode!=='test'||pref.enabled!==true)fail('נדרש משתתף בדיקה עם כרטיסיית FLEX קיימת או סגורה והסכמה להתראות',403);
   const requestId=(ctx.body as {requestId?:string}|null)?.requestId||'';
   if(!uuid.test(requestId))fail('נדרש מזהה בדיקה תקין. יש לרענן את מסך המנהל.',400);
   const store='test_flex_notices',key=id+':'+v.passId+':manual-test-v3:'+requestId;
   const guardKey=id+':manual-test-v3-cooldown';
   const view=(row:NoticeRow,replayed:boolean)=>({mode:'test',requestId,state:row.state,sent:row.sent??0,failed:row.failed??0,replayed,deviceDeliveryVerified:false});
   const old=await get<NoticeRow>(store,key);if(old)return view(old,true);
   const now=Date.now(),dayKey=new Date(now).toISOString().slice(0,10);
   const guard=await get<{mode:string;revision:number;lastAt:number;day:string;count:number}>(store,guardKey);
   if(guard&&guard.mode!=='test')fail('מצב בדיקה לא תקין');
   const retryAfter=guard?Math.max(0,Math.ceil((30000-(now-guard.lastAt))/1000)):0;
   if(retryAfter>0)return {mode:'test',requestId,state:'cooldown',retryAfter,deviceDeliveryVerified:false};
   const count=guard?.day===dayKey?guard.count:0;
   if(count>=10)return {mode:'test',requestId,state:'daily-limit',deviceDeliveryVerified:false};
   const n={mode:'test',key,title:'FARBER FAMILY',body:'בדיקת התראות FLEX – המועדון שלך עובד.',state:'claimed',createdAt:new Date(now).toISOString()};
   const next={mode:'test',state:'manual-test-cooldown',revision:(guard?.revision??-1)+1,lastAt:now,day:dayKey,count:count+1};
   try{
     await db.transact([
       guard?db.tx.update(store,[{id:guardKey,record:next,if:{revision:guard.revision,mode:'test'}}],{patch:true}):db.tx.add(store,[{id:guardKey,...next}]),
       db.tx.add(store,[{id:key,...n}])
     ]);
   }catch(e){
     const saved=await get<NoticeRow>(store,key);if(saved)return view(saved,true);
     throw e;
   }
   let result:{state:string;sent?:number;failed?:number};
   try{
     const r=await notifications.send({userIds:[id],notification:{title:n.title,body:n.body,icon:appUrl('/resources/farber-brand-192.png'),url:'/'},data:{kind:'flex-test-lock-screen',key},ttlSeconds:120});
     result={state:r.sent>0?'sent':'not-delivered',sent:r.sent,failed:r.failed};
   }catch{result={state:'unresolved'};}
   const [saved]=await db.tx.update(store,[{id:key,record:result,if:{state:'claimed'}}],{patch:true});
   if(!saved)fail('תוצאת השליחה טרם אומתה',409,'FF_OUTCOME_UNKNOWN');
   return view({...n,...result},false);
 })],
 'GET /api/admin/flex/:id/receipt':[...owner,respond(async ctx=>{if(!uuid.test(ctx.params.id)||!uuid.test(ctx.query.requestId||''))fail('מזהה לא תקין',400);const r=await get<{result:unknown}>(receipts,ctx.params.id+':'+ctx.query.requestId);return {mode:'test',verified:!!r,result:r?.result||null,absenceIsNotRejection:true};})],
 'GET /api/admin/flex-control':[...owner,respond(async()=>{const s=await get<{ids:string[]}>('test_flex_control','seats'),p=await get<{paused:boolean;revision:number}>('test_flex_control','pause');return {mode:'test',ids:s?.ids||[],paused:p?.paused||false,revision:p?.revision??-1};})],
 'POST /api/admin/flex-control':[...owner,respond(async ctx=>{const b=ctx.body as {paused:boolean;revision:number;reason:string};if(typeof b?.paused!=='boolean'||!Number.isSafeInteger(b.revision)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)fail('נדרשת סיבה',400);const p=await get<{paused:boolean;revision:number}>('test_flex_control','pause');if((p?.revision??-1)!==b.revision)fail('מצב הבקרה השתנה');const record={paused:b.paused,revision:b.revision+1,reason:b.reason,actor:ctx.user!.userId};const ok=p?(await db.tx.update('test_flex_control',[{id:'pause',record,if:{revision:p.revision}}],{patch:true}))[0]:(await db.tx.add('test_flex_control',[{id:'pause',...record}]))[0];if(!ok)fail('מצב הבקרה השתנה');return {mode:'test',...record};})]
};
export async function flexProof(){
 const base:Flex={id:'qa',mode:'test',revision:0,passId:'qa',size:10,price:900,start:'2026-12-01',goal:'2027-01-25',visits:[],restored:0};
 const paid=Array.from({length:9},(_,i)=>({id:String(i),date:plus(base.start!,i*6),kind:'paid' as const}));
 const opened={...base,visits:paid,giftOpened:'2027-01-18',giftExpiry:'2027-01-25'};
 const holiday:Absence={mode:'test',status:'published',kind:'vacation',startDate:'2026-12-20',endDate:'2026-12-22'};
 const first={...base,...lateCancelPatch(base,9,'warning','2026-12-02')};
 const second={...first,...lateCancelPatch(first,9,'penalty','2026-12-03')};
 const penalized=flexView(second,'2026-12-03');
 const finalPaid=flexView({...second,visits:paid.slice(0,8)},'2027-01-20');
 const penaltyChecks=[
   first.warnings===1&&flexView(first,'2026-12-02')?.remaining===9,
   second.warnings===2&&penalized?.remaining===8&&penalized.paidCompleted===0&&penalized.penaltyCount===1,
   penalized?.giftState==='missed'&&penalized.lastVisit===null,
   finalPaid?.remaining===0&&finalPaid.paidCompleted===8&&finalPaid.giftState==='missed'&&finalPaid.closed===true,
   !('penalties' in lateCancelPatch(second,0,'no-balance','2027-01-20'))
 ];
 const checks=[plans[10].price*4===360*10,plans[10].days===60&&plans[11].days===65&&plans[12].days===68,flexView(base,'2027-02-01')?.remaining===9,flexView(base,'2027-02-01')?.giftState==='missed',flexView(opened,'2027-01-20')?.giftState==='available',flexView(opened,'2027-01-26')?.closed===true,flexView({...opened,visits:paid.map((x,i)=>i===8?{...x,reversed:true}:x),giftOpened:null,giftExpiry:null},'2027-01-20')?.remaining===1,flexView(base,'2027-01-25',[holiday,holiday])?.goal==='2027-01-28'];
 return {mode:'test',scope:'pure-flex-rules',passed:[...checks,...penaltyChecks].filter(Boolean).length,total:checks.length+penaltyChecks.length,productionChanged:false};
}

const qaScope=(name:string)=>'qa_ff_flex_v1_'+name;
const qaTable='qa_ff_flex_proof_v1';
type QA={phase:number;status:string;checks:string[];revision:number;verifiedAt:string};
export async function flexIntegrationProof(){
 const [q,noShow]=await Promise.all([get<QA>(qaTable,'v1'),get<QA>(qaTable,'no-show-v2')]);
 const verifiedNoShow=noShow?.status==='passed'&&Number.isFinite(Date.parse(noShow.verifiedAt));
 return {scope:'isolated-flex-server',status:q?.status||'pending',phase:q?.phase||0,checks:q?.checks||[],total:3,verifiedAt:q?.verifiedAt||null,productionChanged:false,
   noShowProof:{status:verifiedNoShow?'passed':'pending',verifiedAt:verifiedNoShow?noShow!.verifiedAt:null,scope:'isolated-test-database',productionChanged:false}};

}
// Run the real TEST write path against a sealed two-visit card. Fixed receipts
// make retry after an interrupted run safe, including after either deduction.
async function verifyNoShowDeduction() {
  const member = '00000000-0000-4000-8000-000000019801';
  const owner = '00000000-0000-4000-8000-000000019802';
  const rid = (n: number) => '00000000-0000-4000-8000-' + String(19810 + n).padStart(12, '0');
  const cards = qaScope(table);
  const at = Date.parse('2026-12-08T10:00:00Z');
  const env: FlexEnv = { scope: qaScope, now: at, getMembership: async () => null, getPrices: async () => ({ VIP: 360 }) };
  if (!await get<Flex>(cards, member)) {
    const seed: Flex = {
      id: member, mode: 'test', passId: rid(0), size: 10, price: 900, revision: 0,
      start: '2026-12-01', goal: '2027-01-30',
      visits: [{ id: rid(1), kind: 'paid', date: '2026-12-02' }, { id: rid(2), kind: 'paid', date: '2026-12-04' }]
    };
    await db.tx.add(cards, [seed]);
  }
  const miss = async (n: number) => {
    const receipt = await execute(member, owner, { action: 'lateCancel', requestId: rid(n), reason: 'QA no-show' }, false, env) as {summary: NonNullable<ReturnType<typeof flexView>>};
    return receipt.summary;
  };
  const first = await miss(3);
  const second = await miss(4);
  const replay = await miss(4);
  const stored = flexView(await get<Flex>(cards, member), date(at));
  if (first.warnings !== 1 || first.remaining !== 7 || first.paidCompleted !== 2 || first.penaltyCount !== 0 ||
      [second, replay, stored].some(v => !v || v.warnings !== 2 || v.remaining !== 6 || v.penaltyCount !== 1 ||
        v.paidCompleted !== 2 || v.visits.length !== 2 || v.lastVisit !== '2026-12-04' ||
        v.giftState !== 'missed' || v.revision !== 2)) throw Error('FLEX_NO_SHOW_REGRESSION');
  const proof = { id: 'no-show-v2', status: 'passed', verifiedAt: new Date().toISOString() };
  if (!(await db.tx.add(qaTable, [proof]))[0] && (await get<QA>(qaTable, proof.id))?.status !== 'passed')
    throw Error('FLEX_NO_SHOW_PROOF_MISSING');
}

export async function runFlexIntegrationQA(){
 const [old, noShow] = await db.get<QA>(qaTable, ['v1', 'no-show-v2'], {consistent:true});
 if (noShow?.status !== 'passed') await verifyNoShowDeduction();
 if(old?.status==='passed')return {statusCode:200};
 const phase=old?.phase||0;
 const id='00000000-0000-4000-8000-000000000801',owner='00000000-0000-4000-8000-000000000802';
 const base=Date.parse('2026-12-01T10:00:00Z'),req=(n:number)=>'00000000-0000-4000-8000-'+String(810+n).padStart(12,'0');
 const env=(days=0):FlexEnv=>({scope:qaScope,now:base+days*day,getMembership:async()=>null,getPrices:async()=>({VIP:360})});
 const run=async(n:number,b:Body,days=0,customer=false)=>await execute(id,customer?id:owner,{...b,requestId:req(n)},customer,env(days)) as {summary:NonNullable<ReturnType<typeof flexView>>;id:string;charged:boolean};
 const assert=(x:unknown)=>{if(!x)throw Error('FLEX QA assertion phase '+phase);};
 const reject=async(fn:()=>Promise<unknown>)=>{try{await fn();}catch(e){if(e instanceof FlexRule)return;throw e;}throw Error('FLEX QA expected refusal');};
 const read=async()=>get<Flex>(qaScope('test_flex_accounts'),id);
 const buy:Body={action:'purchase',size:10,price:900,channel:'cash',reference:'TEST-FLEX-QA-1',adult:true,consent:true,version};
 if(phase===0){
  const t=qaScope('test_pilot_participants');if(!await get(t,id))await db.tx.add(t,[{id,mode:'test',status:'active',startAt:new Date(base).toISOString(),endAt:new Date(base+30*day).toISOString()}]);
  const a=await run(0,buy),b=await run(0,buy);assert(a.id===b.id&&a.summary.remaining===9&&a.charged===false&&b.summary.remaining===9);
  await reject(()=>run(1,{...buy,reference:'TEST-FLEX-QA-2'}));
  const x=await run(2,{action:'redeem'}),y=await run(2,{action:'redeem'});assert(x.summary.remaining===8&&y.summary.remaining===8);
  await reject(()=>run(3,{action:'redeem'}));const m=await read();assert(m?.visits?.length===1);
 }else if(phase===1){
  const a=await run(4,{action:'restore',visitId:req(2),reason:'fixture reversal'});assert(a.summary.remaining===9&&a.summary.restored===1);
  await run(5,{action:'redeem'},1);const b=await run(6,{action:'restore',visitId:req(5),reason:'fixture reversal'},1);assert(b.summary.restored===2&&b.summary.remaining===9);
  await run(7,{action:'redeem'},2);await reject(()=>run(8,{action:'restore',visitId:req(7),reason:'third reversal'},2));
  const c=await run(9,{action:'lateCancel',reason:'fixture warning'},2);assert(c.summary.warnings===1&&c.summary.remaining===8);
 }else if(phase===2){
  const x=await run(10,{action:'extend',days:2,reason:'fixture extension'},3);assert(x.summary.goal==='2027-01-27');
  const y=await run(11,{action:'redeem'},60);assert(y.summary.remaining===7&&y.summary.giftState==='missed');
  const z=await run(12,{action:'cancelRequest'},61,true);assert(z.summary.cancelRequest===req(12));
  const w=await run(13,{action:'refundReview',decision:'approved',reason:'fixture refund',refundAgorot:70000,reference:'TEST-FLEX-QA-REFUND'},61);assert(w.summary.closed&&w.summary.remaining===0&&w.summary.refund===700);
  const live=await get('test_flex_accounts',id);assert(!live);
 }
 const checks=['atomic purchase, exact replay and same-day protection','two restorations, third rejected, warning without deduction','extension, post-pilot balance, cancellation and simulated refund'];
 const row={phase:phase+1,status:phase===2?'passed':'pending',checks:checks.slice(0,phase+1),revision:(old?.revision??-1)+1,verifiedAt:new Date().toISOString()};
 const ok=old?(await db.tx.update(qaTable,[{id:'v1',record:row,if:{revision:old.revision}}],{patch:true}))[0]:(await db.tx.add(qaTable,[{id:'v1',...row}]))[0];if(!ok)throw Error('FLEX QA checkpoint changed');
 return {statusCode:200};
}

async function flexAnalytics(){
 const seats=await get<{ids:string[]}>('test_flex_control','seats'),ids=seats?.ids||[],today=date(Date.now()),a=await absences();
 const rows=ids.length?await db.get<Flex>(table,ids,{consistent:true}):[];
 const members=rows.flatMap((f,i)=>{const v=flexView(f,today,a);if(!v)return [];const elapsed=Math.max(1,diff(v.start,today)+1),visits=v.visits.length;return [{id:ids[i],size:v.size,price:v.price,paidUsed:v.paidUsed,remaining:v.remaining,giftState:v.giftState,closed:v.closed,refund:v.refund,visits,elapsed,visitsPer30:Math.round(visits*300/elapsed)/10,minutes:visits*20,goal:v.goal,paceBehind:!v.closed&&v.remaining>0&&v.paidCompleted/v.paidQuota<Math.min(1,elapsed/Math.max(1,diff(v.start,v.goal))),cancelPending:!!v.cancelRequest}];});
 let cursor:string|undefined,gross=0,refund=0,purchases=0,refunds=0;
 for(let i=0;i<10;i++){const p=await db.list<{action:string;price?:number;refundAgorot?:number;result?:{summary?:{refund?:number;closed?:boolean}}}>(receipts,{limit:50,nextToken:cursor});for(const r of p.items){if(r.action==='purchase'&&Number.isSafeInteger(r.price)){gross+=r.price!*100;purchases++;}else if(r.action==='refundReview'&&r.result?.summary?.closed===true){const v=r.refundAgorot??Math.round((r.result.summary.refund||0)*100);refund+=v;refunds++;}}cursor=p.nextToken;if(!cursor)break;}
 return {mode:'test',members,grossAgorot:gross,refundAgorot:refund,netAgorot:gross-refund,purchases,refunds,partial:!!cursor,paidBalance:members.reduce((n,m)=>n+m.remaining,0),totalVisits:members.reduce((n,m)=>n+m.visits,0),totalMinutes:members.reduce((n,m)=>n+m.minutes,0),actualIncome:false,baselineAvailable:false};
}
type Notice={key:string;title:string;body:string};
export function noticeCandidates(v:NonNullable<ReturnType<typeof flexView>>,today:string):Notice[]{
 const out:Notice[]=[],add=(key:string,body:string)=>out.push({key:v.passId+':'+key,title:'FARBER FLEX · בדיקה',body});
 if(v.cancelRequest||v.review)return out;
 if(v.closed){add('finished','כרטיסיית הבדיקה הסתיימה.');return out;}
 add('welcome','ברוך הבא ל-FLEX! מומלץ לתכנן את התורים מראש.');
 if(v.remaining>0){const last=v.lastVisit||v.start,since=diff(last,today);
 if(since>=8)add('visit8:'+last,'עברו 8 ימים או יותר מהביקור האחרון. מומלץ לקבוע תור.');
 else if(since>=6)add('visit6:'+last,'הגיע הזמן לתכנן את התספורת הבאה.');
 const left=diff(today,v.goal);if(left>=0&&left<=14)add((left<=7?'goal7:':'goal14:')+v.goal,'נותרו '+left+' ימים להשלמת יעד המתנה. יתרה בתשלום נשמרת.');
 if(left<0)add('goalMissed:'+v.goal,'יעד המתנה הסתיים; יתרת השירות בתשלום נשמרת.');}
 if(v.giftState==='available'&&v.giftExpiry){add('gift:'+v.giftExpiry,'תספורת המתנה נפתחה.');if(diff(today,v.giftExpiry)<=3)add('gift3:'+v.giftExpiry,'חלון מימוש המתנה עומד להסתיים.');}
 return out;
}
type NoticeRow=Notice&{mode:string;state:string;createdAt:string;sent?:number;failed?:number};
async function flexNotices(id:string){
 const v=await summary(id);if(!v)return {mode:'test',enabled:false,notices:[]};
 const candidates=noticeCandidates(v,date(Date.now())),pref=await get<{enabled:boolean}>('test_flex_notice_preferences',id);
 const records=candidates.length?await db.get<NoticeRow>('test_flex_notices',candidates.map(x=>id+':'+x.key),{consistent:true}):[];
 return {mode:'test',enabled:pref?.enabled===true,notices:candidates.map((n,i)=>({...n,state:records[i]?.state||'in-app',sent:records[i]?.sent||0}))};
}
export async function flexNoticeCycle(){
 const seats=await get<{ids:string[]}>('test_flex_control','seats');if(!seats?.ids?.length)return;
 const a=await absences(),now=Date.now(),today=date(now);
 for(const id of seats.ids.slice(0,3)){
  const f=await get<Flex>(table,id),v=flexView(f,today,a);if(!v||f?.mode!=='test')continue;
  const pref=await get<{enabled:boolean}>('test_flex_notice_preferences',id);if(pref?.enabled!==true)continue;
  const participant=await get<{mode:string;status:string}>('test_pilot_participants',id);if(participant?.mode!=='test'||participant.status==='suspended')continue;
  for(const n of noticeCandidates(v,today)){
   const key=id+':'+n.key;if(await get('test_flex_notices',key))continue;
   // Claim before sending: uncertain results never cause an automatic duplicate.
   const [claimed]=await db.tx.add('test_flex_notices',[{id:key,mode:'test',...n,state:'claimed',createdAt:new Date(now).toISOString()}]);if(!claimed)continue;
   try{const r=await notifications.send({userIds:[id],notification:{title:n.title,body:n.body,icon:appUrl('/resources/farber-brand-192.png'),url:'/'},data:{kind:'flex-test',key:n.key},ttlSeconds:600});
    await db.tx.update('test_flex_notices',[{id:key,record:{state:r.sent>0?'sent':'not-delivered',sent:r.sent,failed:r.failed},if:{state:'claimed'}}],{patch:true});
   }catch{await db.tx.update('test_flex_notices',[{id:key,record:{state:'unresolved'},if:{state:'claimed'}}],{patch:true});}
  }
 }
}
export async function flexExtraProof(){
 const base:Flex={id:'fixture',mode:'test',revision:0,passId:'fixture',size:10,price:900,start:'2026-12-01',goal:'2027-01-25',visits:[]};
 const v=flexView(base,'2026-12-09')!;
 const checks=[validPrices(initialPrices,360),!validPrices({...initialPrices,10:899},360),!validPrices(initialPrices,361),validPrices({10:950,11:1000,12:1100},360),noticeCandidates(v,'2026-12-09').some(n=>n.key.includes('visit8:')),new Set(noticeCandidates(v,'2026-12-09').map(n=>n.key)).size===noticeCandidates(v,'2026-12-09').length,flexView({...base,price:950},'2026-12-09')?.refundMaxAgorot===95000];
 return {mode:'test',scope:'flex-price-notice-rules',passed:checks.filter(Boolean).length,total:checks.length,externalSent:false};
}
export async function flexBackupFixture(){
 const proof='qa_ff_flex_backup_proof',old=await get<{passed:boolean}>(proof,'v1');if(old?.passed)return;
 const run=crypto.randomUUID(),path='private-qa-flex-backups/'+run+'.json',scope='qa_ff_flex_restore_sandbox';
 const fixture={mode:'test',size:10,price:900,remaining:8,visits:[{kind:'paid',date:'2026-12-02'}],noticeKeys:['welcome'],priceRevision:1};
 const content=JSON.stringify(fixture);
 try{const [written]=await storage.write([{path,content,contentType:'application/json'}]);if(!written)throw Error('FLEX backup write');
 const [saved]=await storage.read([path]);if(saved?.content!==content)throw Error('FLEX backup read');
 const [created]=await db.tx.add(scope,[{id:run,payload:JSON.parse(saved.content)}]);if(!created)throw Error('FLEX restore write');
 const canonical=(v:unknown):string=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}':JSON.stringify(v);
 const restored=await get<{payload:unknown}>(scope,run);if(!restored||canonical(restored.payload)!==canonical(fixture))throw Error('FLEX restore mismatch');
 }finally{const [d]=await db.delete(scope,[run]);const [s]=await storage.delete([path]);if(!d||!s||await get(scope,run)||(await storage.read([path]))[0]?.content!=null)throw Error('FLEX backup cleanup');}
 await db.tx.add(proof,[{id:'v1',passed:true,verifiedAt:new Date().toISOString(),scope:'synthetic-flex-backup',productionChanged:false}]);
}
export async function flexBackupProof(){const p=await get<{passed:boolean;verifiedAt:string}>( 'qa_ff_flex_backup_proof','v1');return {scope:'synthetic-flex-backup',passed:p?.passed===true,verifiedAt:p?.verifiedAt||null,productionChanged:false};}
