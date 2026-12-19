import { db, error, json, requireAuth, isAppDatabaseError } from '@appdeploy/sdk';
import { requirePilot, requireCurrentOwner } from './pilot-access';
import {createRedemptionEngine,RedemptionRule} from './redemption';
import {createPaidRestoration} from './paid-restoration';
import {flexActiveAt} from './flex';
import {referralWrites,lifetimeRewarded,ReferralRule} from './referrals';
import {initialAmounts,priorPaymentWrite} from './initial-purchase';
import type {InitialPurchase,PriorPayment} from './initial-purchase';
import {paidReleaseApproved,paidTable,actualReference} from './paid-release';
import {approvedPaidParticipant} from './paid-continuation.js';
import {ageConsentValid,ageConditions} from './privacy-guardian-rules.js';
import {preserveManualAnchor} from './renewal-policy.js';
import {withPaidMutation} from './paid-write-fence';
import type { RouterRoutes } from '@appdeploy/sdk';

type Tier = 'BASIC' | 'PLUS' | 'VIP';
type Method = 'approved' | 'declined';
type Mode = 'once' | 'recurring';
type ManualPayment = {channel:'cash'|'terminal';reference:string};
type Prices = Record<Tier, number>;
type History = {action: string; at: string; [key: string]: unknown};
export type Member = {
  id: string; mode: string; tier: Tier; quota: number; used: number; penalty: number; manualPilot?:boolean;
  revision: number; status?: string; history?: History[]; pendingTier?: Tier | null;
  extraRedemptions?: number; giftRemaining?: number; periodStart?: string; baseRenewal?: string; nominalRenewal?: string;
  anchorDay?: number; carriedFreezeDays?: number; freezeDays?: number; renewalDate?: string;
  cancelAtRenewal?: boolean; purchaseMode?: Mode; method?: Method; failedAt?: string | null;
  attempts?: number; ledgerSeq?: number; paidTotal?: number; refundedTotal?: number;
  serviceValue?: number; trackingSince?: string; lastCharge?: number; cycleId?: string;
  requestSeq?: number; frozenToday?: boolean; nextJob?: string | null; createdAt?: string;
  warning?: number; warningCycle?: string; restored?: number; restoreCycle?: string;
  fixedInvalidBefore?:string; fixedHoldStart?:string|null; fixedHoldUntil?:string|null;
};
const consentVersion='FF-PILOT-3';
const legacyConsentVersion='FF-PILOT-2';
type Input = InitialPurchase & {
  consentVersion?:string; manualPayment?:ManualPayment; manualRefundReference?:string;
  action?: string; tier?: Tier; purchaseMode?: Mode; method?: Method; terms?: boolean;
  privacy?: boolean; recurring?: boolean; marketing?: boolean; requestId?: string;
  anchorDay?: number; revision?: number; amount?: number; price?: number; note?: string; decision?: string; payment?: number; referralCode?:string;
};
type Entry = {seq: number; action: string; at: string; amount: number; outcome: string;
  tier: Tier; cycleId?: string; manualPayment?:ManualPayment; manualRefundReference?:string; refunded?: number; linkedPayment?: number; mode: string; discount?:number; benefitId?:string; referralCredit?:number;priorPayment?:PriorPayment;collectedNow?:number;initialCut?:boolean};
type CustomerRequest = {customerId: string; kind: string; status: string; revision: number; mode?:string;
  payment?: number; suggested?: number; proposedAmount?: number; cycleId?: string};
type Write = ReturnType<typeof db.tx.add> | ReturnType<typeof db.tx.update>;
const day = 86400000;
const slot = 15 * 60000;
const prices: Prices = { BASIC: 185, PLUS: 270, VIP: 360 };
// Frozen fixture tariffs preserve previously persisted synthetic receipts and proof checkpoints.
const legacyFixturePrices: Prices = { BASIC: 185, PLUS: 275, VIP: 360 };
const quotas = { BASIC: 2, PLUS: 3, VIP: 4 };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (time: number) => new Date(time).toISOString();
const dateOf = (time: number) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date(time));
const timeOf = (date: string) => Date.parse(date + 'T00:00:00Z');
const datePlus = (date: string, days: number) => iso(timeOf(date) + days * day).slice(0, 10);
const money = (value: number) => Math.round(value * 100) / 100;
const goodTier = (value: unknown): value is Tier => typeof value === 'string' && Object.hasOwn(quotas, value);
const goodMethod = (value: unknown): value is Method => value === 'approved' || value === 'declined';
// A rule rejection is thrown before any write, so by default nothing was applied.
// Pass 'FF_OUTCOME_UNKNOWN' explicitly only where the result is truly unknown.
export class Rule extends Error { constructor(message: string, public status = 409, public code: 'FF_NOT_APPLIED'|'FF_OUTCOME_UNKNOWN' = 'FF_NOT_APPLIED') { super(message); } }
// Both production test flows and isolated QA use exactly the same implementation.
// Only server-side code can select a namespace; no client input reaches scopedTable.
export function createBillingEngine(scopedTable:(name:string)=>string=(name=>name),basePrices:Prices=prices,documentVersion=consentVersion,recordMode:'test'|'paid'='test'){
// Paid-shaped records are currently supported ONLY in a synthetic QA namespace.
// Neither a customer request nor the owner UI can select this mode or namespace.
const actual=recordMode==='paid'&&scopedTable===paidTable;
if(recordMode==='paid'&&!actual&&scopedTable('memberships')!=='qa_ff_paid_v1_memberships'&&scopedTable!==currentPaidQA)throw Error('Invalid paid namespace');
function assertRelease(){if(actual&&!paidReleaseApproved())throw new Rule('הפיילוט בתשלום טרם אושר',403);}
async function get<T>(table: string, id: string) { return (await db.get<T>(table, [id], {consistent: true}))[0]; }
function nextMonth(date: string, anchor: number) {
  const d = new Date(timeOf(date));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+2, 0)).getUTCDate();
  return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, Math.min(anchor, last))).slice(0,10);
}
function midnight(date: string) {
  let lo = timeOf(date) - day, hi = timeOf(date);
  while (hi-lo > 1) { const mid = Math.floor((lo+hi)/2); if (dateOf(mid) < date) lo=mid; else hi=mid; }
  return hi;
}
async function currentPrices(now: number): Promise<Prices> {
  assertRelease();
  let latest = '', result = basePrices, token: string | undefined;
  do {
    const page = await db.list<{kind:string; mode:string; status:string; effectiveAt:string; basic:number; plus:number; vip:number}>(scopedTable('test_business_drafts'),{limit:50,nextToken:token});
    for (const d of page.items) {
      if (d.mode === recordMode && d.kind === 'prices' && d.status === 'scheduled' &&
          d.effectiveAt <= iso(now) && d.effectiveAt > latest) {
        latest = d.effectiveAt; result = {BASIC:d.basic, PLUS:d.plus, VIP:d.vip};
      }
    }
    token = page.nextToken;
  } while (token);
  return result;
}
type Discount={id:string;benefitType:string;value:number;activatedAt:string};
async function personalDiscount(id:string){
  const discounts:Discount[]=[];
  let cursor:string|undefined;
  do{
    const page=await db.list<{kind:string;status:string;mode:string;customerId:string;benefitType:string;value:number;activatedAt:string}>(scopedTable('test_business_drafts'),{limit:50,nextToken:cursor,filter:{kind:'benefit',mode:recordMode,status:'active',customerId:id}});
    for(const r of page.items)if(['oneOff','recurring'].includes(r.benefitType)&&Number.isFinite(r.value)&&r.value>0)
      discounts.push({id:r.id,benefitType:r.benefitType,value:r.value,activatedAt:r.activatedAt||''});
    cursor=page.nextToken;
  }while(cursor);
  return discounts.sort((a,b)=>Number(b.benefitType==='oneOff')-Number(a.benefitType==='oneOff')||a.activatedAt.localeCompare(b.activatedAt)||a.id.localeCompare(b.id))[0]||null;
}
type ReferralWallet={code:string;balance:number;earnedMonth:string;earnedThisMonth:number;revision:number;mode:string;lifetimeRewarded?:boolean};
const referralMonth=(now:number)=>dateOf(now).slice(0,7);
async function referralWallet(id:string){const w=await get<ReferralWallet>(scopedTable('test_referral_wallets'),id);if(w&&w.mode!==recordMode)throw new Rule('ארנק בדיקה נדרש');return w;}
async function referralView(id:string,now:number){
  assertRelease();
  const w=await referralWallet(id);
  return {code:w?.code||null,balance:w?.balance||0,lifetimeRewarded:w?await lifetimeRewarded(scopedTable,w,id):false,lifetimeCap:30,mode:recordMode};
}
async function createReferralCode(id:string,code:unknown){
    assertRelease();
    if(typeof code!=='string'||!uuid.test(code))throw new Rule('קוד לא תקין',400);
    const existing=await referralWallet(id);if(existing)return referralView(id,Date.now());
    const m=await account(id);if((!m||!eligible(m))&&!await flexActiveAt(id,scopedTable,Date.now(),recordMode))throw new Rule('נדרש מנוי או FLEX פעיל ליצירת קוד חבר');
    try{await db.transact([
      db.tx.add(scopedTable('test_referral_wallets'),[{id,code,balance:0,earnedMonth:referralMonth(Date.now()),earnedThisMonth:0,lifetimeRewarded:false,revision:0,mode:recordMode}]),
      db.tx.add(scopedTable('test_referral_codes'),[{id:code,customerId:id,mode:recordMode}])
    ]);}catch(err){if(!await referralWallet(id))throw err;}
    return referralView(id,Date.now());
}
function chargeBreakdown(base:number,discountValue:number,creditBalance:number){
  if(!Number.isFinite(base)||base<0||money(base)!==base)throw new Rule('מחיר המסלול אינו תקין. נדרשת בדיקת מנהל.');
  if(!Number.isFinite(discountValue)||discountValue<0||!Number.isFinite(creditBalance)||creditBalance<0||money(creditBalance)!==creditBalance)throw new Rule('נתוני ההטבה אינם תקינים. נדרשת בדיקת מנהל.');
  const discount=money(Math.min(base,discountValue));
  const referralCredit=discount>0?0:money(Math.min(base,creditBalance));
  return {base,discount,referralCredit,amount:money(base-discount-referralCredit)};
}
async function purchaseQuote(id:string,tier:Tier,now:number){
  const base=(await currentPrices(now))[tier],benefit=await personalDiscount(id),wallet=await referralWallet(id);
  const previous=await get<Member>(scopedTable('memberships'),id);
  return {...chargeBreakdown(base,benefit?.value||0,previous?.lastCharge?wallet?.balance||0:0),benefitType:benefit?.benefitType||null};
}
async function calendar(m: Pick<Member,'periodStart'|'baseRenewal'|'renewalDate'|'freezeDays'>, now: number) {
  if (!m.periodStart || !m.baseRenewal) return {renewalDate:m.renewalDate, freezeDays:m.freezeDays || 0, frozenToday:false};
  const start = m.periodStart, today = dateOf(now);
  let end = m.baseRenewal, frozenToday = false, token: string | undefined;
  const days = new Set<string>();
  do {
    const page = await db.list<{status:string; mode:string; kind:string; startDate:string; endDate:string}>(scopedTable('test_absences'),{limit:50,nextToken:token});
    for (const a of page.items) {
      if (a.status !== 'published' || a.mode !== recordMode || a.kind === 'dayOff') continue;
      if (a.startDate <= today && today <= a.endDate) frozenToday = true;
      for (let d = a.startDate < start ? start : a.startDate; d <= a.endDate; d = datePlus(d,1)) days.add(d);
    }
    token = page.nextToken;
  } while (token);
  for (const d of [...days].sort()) { if (d >= end) break; end=datePlus(end,1); }
  return {renewalDate:end,freezeDays:Math.round((timeOf(end)-timeOf(m.baseRenewal))/day),frozenToday};
}
function cycle(m: Member, start: string, fresh: boolean, id: string) {
  const anchor = fresh ? Number(start.slice(-2)) : m.anchorDay || Number(start.slice(-2));
  const carry = fresh ? 0 : (m.carriedFreezeDays || 0) + (m.freezeDays || 0);
  const nominal = nextMonth(fresh ? start : m.nominalRenewal || m.baseRenewal || start, anchor);
  const due = datePlus(nominal,carry);
  Object.assign(m,{cycleId:id,periodStart:start,anchorDay:anchor,nominalRenewal:nominal,baseRenewal:due,
    renewalDate:due,carriedFreezeDays:carry,freezeDays:0,used:0,penalty:0,giftRemaining:0,
    status:'active',attempts:0,failedAt:null,pendingTier:null,cancelAtRenewal:false,
    restored:0,restoreCycle:id});
}
function nextDue(m: Member) {
  if (m.status === 'inactive' || !m.renewalDate) return null;
  if (m.failedAt) {
    const delay = m.attempts === 1 ? day : m.attempts === 2 ? 3*day : 30*day;
    return Date.parse(m.failedAt) + delay;
  }
  return midnight(m.renewalDate);
}
function eligible(m: Pick<Member,'status'|'failedAt'|'renewalDate'|'frozenToday'>, now = Date.now()) {
  return (!m.status || m.status === 'active') && !m.failedAt && !m.frozenToday &&
    (!m.renewalDate || m.renewalDate > dateOf(now));
}
function renewalDisposition(m:Member,action:string,now:number,paused:boolean){
  const scheduled=action==='tick',failure=m.failedAt?Date.parse(m.failedAt):null;
  if(scheduled&&(nextDue(m)??Infinity)>now)return 'rescheduled';
  if(failure!==null&&now-failure>=30*day)return 'expired';
  if((scheduled||action==='renew')&&(m.cancelAtRenewal||(scheduled&&(m.purchaseMode==='once'||m.manualPilot)))){
    if(!scheduled&&m.renewalDate&&dateOf(now)<m.renewalDate)return 'earlyCancellation';
    return 'expired';
  }
  if(['suspended','blocked'].includes(m.status||''))return scheduled?'deferred':'unavailable';
  if(scheduled&&paused)return 'deferred';
  if((m.status&&m.status!=='active')&&failure===null)return 'unavailable';
  if(action==='retry'&&failure===null)return 'noFailure';
  return 'charge';
}
const paymentKey = (id:string,seq:number) => id + ':' + seq;
function record(m: Member, action: string, amount: number, outcome: string, at: string, linkedPayment?:number): Entry {
  const seq = (m.ledgerSeq || 0) + 1;
  m.ledgerSeq = seq;
  if (outcome === 'approved') {
    m.lastCharge=seq; m.paidTotal=money((m.paidTotal || 0)+amount); m.trackingSince ||= at;
  }
  if (outcome === 'refunded') m.refundedTotal=money((m.refundedTotal || 0)+amount);
  return {seq,action,at,amount,outcome,tier:m.tier,mode:recordMode,...(m.cycleId?{cycleId:m.cycleId}:{}),
    ...(linkedPayment?{linkedPayment}:{})};
}
function expire(m: Member) {
  Object.assign(m,{status:'inactive',giftRemaining:0,pendingTier:null,cancelAtRenewal:false,
    purchaseMode:'once',failedAt:null,attempts:0,nextJob:null});
}
type Receipt = {fingerprint: string; result: Record<string,unknown>};
async function execute(id:string, actor:string, input:Input, now:number, internal=false, request?:CustomerRequest) {
  assertRelease();
  const action=input.action || '', requestId=input.requestId || '';
  if ((action!=='tick' && !uuid.test(requestId)) || !uuid.test(id)) throw new Rule('בקשת בדיקה לא תקינה',400);
  const key=id+':'+(action==='review'?'review:':'')+requestId;
  const fingerprint=JSON.stringify([actor,action,input.tier,input.purchaseMode,input.method,input.terms,input.privacy,
    input.recurring,input.marketing,input.revision,input.price,input.payment,input.amount,input.decision,input.note,input.anchorDay,...(input.referralCode?[input.referralCode]:[]),...(input.consentVersion?[input.consentVersion]:[]),...(input.manualPayment?[input.manualPayment]:[]),...(input.manualRefundReference?[input.manualRefundReference]:[]),...(input.initialCut!==undefined||input.priorPayment!==undefined||input.collectedNow!==undefined?[{initialCut:input.initialCut,priorPayment:input.priorPayment,collectedNow:input.collectedNow}]:[])]);
  const replay = async () => {
    const receipt = await get<Receipt>(scopedTable('test_billing_receipts'),key);
    if(receipt && receipt.fingerprint !== fingerprint) throw new Rule('האסמכתא שייכת לפעולה אחרת');
    return receipt?.result;
  };
  const saved=await replay(); if(saved) return saved;
  const manual=input.manualPayment;
  if((input.initialCut!==undefined||input.priorPayment!==undefined||input.collectedNow!==undefined)&&(!internal||!manual||action!=='purchase'||input.method!=='approved'))throw new Rule('מימוש ברכישה דורש אישור ידני לרכישה חדשה',400);
  const paid=recordMode==='paid';
  if(paid&&(!['purchase','change','downgrade','tick','cancelAtRenewal','cancelImmediate','refund','review'].includes(action)||(['purchase','change'].includes(action)&&(!manual||!internal||id===actor||input.purchaseMode!=='once'))))throw new Rule('Paid-shaped rehearsal requires manual owner approval',403);
  if(paid&&action==='review'&&id===actor)throw new Rule('Owner review required',403);
  if(manual&&(!['cash','terminal'].includes(manual.channel)||typeof manual.reference!=='string'||(paid?(actual?!actualReference(manual.reference):!/^QA-PAID-[A-Z0-9-]{1,45}$/i.test(manual.reference)):!/^TEST-[A-Z0-9-]{1,45}$/i.test(manual.reference))))throw new Rule('Reference does not match environment',400);
  if(manual&&(!internal||!['purchase','change'].includes(action)||input.method!=='approved'||input.purchaseMode==='recurring'))
    throw new Rule('אישור ידני דורש פעולה מורשית ומחזור בודד',403);
  const before=await get<Member>(scopedTable('memberships'),id);
  if(action==='tick' && (!before || before.mode!==recordMode || before.nextJob!==requestId || before.status==='inactive')) return {outcome:'superseded'};
  if(before && before.mode!==recordMode) throw new Rule('חשבון בדיקה נדרש');
  if(!before && action!=='purchase') throw new Rule('נדרש מנוי בדיקה',404);
  if(input.revision!==undefined && input.revision!==(before?.revision ?? -1)) throw new Rule('נתוני המנוי השתנו. יש לרענן.',409,'FF_NOT_APPLIED');
  const m:Member=before?{...before,id}:{id,mode:recordMode,tier:goodTier(input.tier)?input.tier:'BASIC',quota:0,used:0,
    penalty:0,revision:-1,status:'inactive',history:[],createdAt:iso(now)};
  const today=dateOf(now), at=iso(now), writes:Write[]=[];
  if(m.manualPilot&&['method','retry','renew','resumeRecurring'].includes(action))throw new Rule('נדרש אישור תשלום ידני במועד החידוש',409,'FF_NOT_APPLIED');
  if(manual){
    if(id!==actor){
      const p=await get<{mode:string;status:string;startAt:string;endAt:string;age?:string;consentVersion?:string;accessChangedAt?:string}>(scopedTable('test_pilot_participants'),id);
      if(!p||p.mode!==recordMode||p.status!=='active'||(actual?!approvedPaidParticipant(p,documentVersion,now):!(Date.parse(p.startAt)<=now&&now<Date.parse(p.endAt))))throw new Rule('נדרש משתתף מאושר; חידוש לאחר הפיילוט באישור ידני בלבד',403);
      if(paid&&(!ageConsentValid(p,documentVersion)))throw new Rule('Adult verification and recorded consent required',403);
      writes.push(db.tx.update(scopedTable('test_pilot_participants'),[{id,record:{status:'active'},if:{mode:recordMode,status:'active',startAt:p.startAt,endAt:p.endAt,...(paid?ageConditions(p,documentVersion):{}),...(actual?{accessChangedAt:p.accessChangedAt}:{})}}],{patch:true}));
    }
    if(action==='change'&&!m.manualPilot)throw new Rule('לא ניתן לשדרג מנוי הדמיה רגיל דרך המסלול הידני');
    if(action==='change'&&(!goodTier(input.tier)||quotas[input.tier]<=m.quota))throw new Rule('אישור תשלום נועד לשדרוג בתשלום בלבד',409,'FF_NOT_APPLIED');
    m.manualPilot=true;m.purchaseMode='once';
  }
  if(action==='downgrade'){
    if(!paid||id!==actor||manual||!m.manualPilot||!goodTier(input.tier)||quotas[input.tier]>=m.quota||!Number.isSafeInteger(input.revision))throw new Rule('נדרשת הורדת מסלול של מנוי ידני פעיל',400);
    const p=await get<{mode:string;status:string;startAt:string;endAt:string;age?:string;consentVersion?:string;accessChangedAt?:string}>(scopedTable('test_pilot_participants'),id);
    if(!p||p.mode!=='paid'||p.status!=='active'||!ageConsentValid(p,documentVersion)||(actual?!approvedPaidParticipant(p,documentVersion,now):!(Date.parse(p.startAt)<=now&&now<Date.parse(p.endAt))))throw new Rule('נדרש משתתף פעיל ומאושר',403);
    writes.push(db.tx.update(scopedTable('test_pilot_participants'),[{id,record:{status:'active'},if:{mode:'paid',status:'active',...ageConditions(p,documentVersion),startAt:p.startAt,endAt:p.endAt,accessChangedAt:p.accessChangedAt}}],{patch:true}));
  }
  if(before && before.status!=='inactive') Object.assign(m,await calendar(m,now));
  const catalog=await currentPrices(now);
  const control=await get<{paused:boolean;revision:number}>(scopedTable('test_pilot_control'),'global');
  const active=!m.status || m.status==='active';
  let entry:Entry|undefined, outcome='saved', amount=0, retryLater=false;
  const take=async(kind:string, target:Tier, cost:number, method:Method)=>{
    if(m.manualPilot&&!manual)throw new Rule('נדרש אישור מנהל לתשלום ידני');
    if(manual&&input.price===undefined)throw new Rule('יש לאשר סכום מדויק',400);
    const benefit=['purchase','renew'].includes(kind)?await personalDiscount(id):null;
    const wallet=(kind==='renew'||kind==='purchase'&&!!before?.lastCharge)?await referralWallet(id):null;
    const {discount,referralCredit,amount:net}=chargeBreakdown(cost,benefit?.value||0,wallet?.balance||0);
    cost=net;
    if(control?.paused) throw new Rule('חיובי הבדיקה מושהים',409,'FF_NOT_APPLIED');
    // Serialize the charge with the emergency pause switch. Do not change its revision or state.
    if(control)writes.push(db.tx.update(scopedTable('test_pilot_control'),[{id:'global',record:{paused:false},if:{paused:false,revision:control.revision}}],{patch:true}));
    else writes.push(db.tx.add(scopedTable('test_pilot_control'),[{id:'global',paused:false,revision:0}]));
    if(!Number.isFinite(cost) || cost<0) throw new Rule('מחיר המסלול אינו תקין. נדרשת בדיקת מנהל.');
    if(!internal && actor===id && ['purchase','change'].includes(action) && input.price===undefined)
      throw new Rule('יש לאשר את מחיר העסקה במסך המנויים המעודכן.',400);
    if(input.price!==undefined && input.price!==cost) throw new Rule('המחיר השתנה. יש לרענן ולאשר שוב.',409,'FF_NOT_APPLIED');
    let initial:ReturnType<typeof initialAmounts>;
    try{initial=initialAmounts(input,cost,!!manual&&kind==='purchase'&&method==='approved',manual?.reference||'',v=>typeof v==='string'&&(actual?actualReference(v):paid?/^QA-PAID-[A-Z0-9-]{1,45}$/i.test(v):/^TEST-[A-Z0-9-]{1,45}$/i.test(v)));if(initial.priorPayment)writes.push(...await priorPaymentWrite(scopedTable,initial.priorPayment,id,at,fingerprint));}catch(e){if(isAppDatabaseError(e))throw e;throw new Rule(e instanceof Error?e.message:'תקבול לא תקין',400);}
    amount=cost; outcome=method;
    if(method==='approved') m.tier=target;
    entry=record(m,kind,cost,method,at);
    entry.tier=target;
    if(initial.initialCut){m.used=1;m.serviceValue=(m.serviceValue||0)+100;entry.initialCut=true;entry.collectedNow=initial.collectedNow;
      if(initial.priorPayment)entry.priorPayment=initial.priorPayment;
      m.history=[{action:'redeem',at,actorId:actor,remaining:m.quota-1,initialPurchase:true},...(m.history||[])].slice(0,100);
      writes.push(db.tx.add(scopedTable('redemption_receipts'),[{id:requestId,memberId:id,actorId:actor,remaining:m.quota-1,extra:false,gift:false,action:'redeem',allowExtra:false,createdAt:at,mode:recordMode,initialPurchase:true}]));
    }
    if(manual){
      entry.manualPayment=manual;
      const referenceKey='manual-test:'+manual.reference.toUpperCase();
      if((await db.get(scopedTable('test_billing_receipts'),[referenceKey,'manual-test:cash:'+manual.reference.toUpperCase(),'manual-test:terminal:'+manual.reference.toUpperCase()],{consistent:true})).some(Boolean))throw new Rule('אסמכתת התשלום כבר שימשה לאישור אחר');
      writes.push(db.tx.add(scopedTable('test_billing_receipts'),[{id:referenceKey,fingerprint,result:{outcome:'referenceUsed'},memberId:id,at}]));
    }
    if(wallet&&referralCredit>0){
      entry.referralCredit=referralCredit;
      if(method==='approved')writes.push(db.tx.update(scopedTable('test_referral_wallets'),[{id,record:{balance:money(wallet.balance-referralCredit),revision:wallet.revision+1},if:{revision:wallet.revision}}],{patch:true}));
    }
    if(benefit&&discount>0){
      entry.discount=discount;entry.benefitId=benefit.id;
      if(method==='approved')writes.push(db.tx.update(scopedTable('test_business_drafts'),[{id:benefit.id,record:{
        ...(benefit.benefitType==='oneOff'?{status:'consumed',consumedAt:at}:{}),
        lastAppliedAt:at,lastAppliedReceipt:key},if:{status:'active',value:benefit.value,customerId:id}}],{patch:true}));
    }
  };
  if(action==='purchase') {
    if(scopedTable('memberships')==='memberships'||actual){
      const flexTable=scopedTable('test_flex_accounts');
      const [f]=await db.get<{revision:number;mode:string;passId?:string}>(flexTable,[id],{consistent:true});
      if(f&&f.mode!==recordMode)throw new Rule('סביבת FLEX לא תואמת');
      if(f?.passId&&await flexActiveAt(id,scopedTable,now,recordMode))throw new Rule('יש לסיים את כרטיסיית FLEX לפני רכישת מנוי',409,'FF_NOT_APPLIED');
      writes.push(f?db.tx.update(flexTable,[{id,record:{revision:f.revision+1},if:{revision:f.revision}}],{patch:true}):db.tx.add(flexTable,[{id,mode:recordMode,revision:0}]));
    }
    if(before && m.status!=='inactive') throw new Rule('כבר קיים מנוי בחשבון',409,'FF_NOT_APPLIED');
    if(!goodTier(input.tier) || !goodMethod(input.method) || !['once','recurring'].includes(input.purchaseMode || '') ||
       input.consentVersion!==documentVersion || input.terms!==true || input.privacy!==true || (input.purchaseMode==='recurring' && input.recurring!==true))
      throw new Rule('נדרשת בחירה ואישור תנאי הרכישה',400);

    if(input.method==='approved') {
      cycle(m,today,!preserveManualAnchor(before,today,actual),requestId); m.purchaseMode=input.purchaseMode; m.method=input.method; m.quota=quotas[input.tier];
    }
    if(input.referralCode&&input.method==='approved'){
      try{writes.push(...await referralWrites(scopedTable,recordMode,id,input.referralCode,now,key));}catch(e){if(e instanceof ReferralRule)throw new Rule(e.message,e.status);throw e;}
    }
    await take('purchase',input.tier,catalog[input.tier],input.method);
    if(input.method==='approved'&&typeof input.marketing==='boolean'){
      const profile=await get<{mode:string;revision:number}>(scopedTable('test_customer_profiles'),id);
      if(profile&&profile.mode!==recordMode)throw new Rule('חשבון בדיקה נדרש');
      const fields={marketingOptIn:input.marketing,updatedAt:at,mode:recordMode};
      writes.push(profile?db.tx.update(scopedTable('test_customer_profiles'),[{id,record:{...fields,revision:profile.revision+1},if:{revision:profile.revision}}],{patch:true}):db.tx.add(scopedTable('test_customer_profiles'),[{id,alias:'TEST-Member',...fields,revision:0}]));
    }
    writes.push(db.tx.add(scopedTable('test_consent_receipts'),[{id:key,customerId:id,terms:true,privacy:true,
      recurring:input.purchaseMode==='recurring',marketing:input.marketing===true,version:documentVersion,
      tier:input.tier,price:amount,basePrice:catalog[input.tier],discount:entry?.discount||0,referralCredit:entry?.referralCredit||0,
      purchaseMode:input.purchaseMode,createdAt:at,mode:recordMode,...(manual?{manualTest:!actual,confirmedBy:actor}:{})}]));
  } else if(action==='change') {
    if(!goodTier(input.tier) || !eligible(m,now)) throw new Rule('שינוי מסלול דורש מנוי פעיל');
    if(quotas[input.tier]>m.quota) {
      const target=input.tier;
      const cost=money(catalog[target]-catalog[m.tier]);
      await take('upgrade',target,cost,input.method || m.method || 'approved');
      if(outcome==='approved'){m.quota=quotas[target];m.pendingTier=null;}
    } else m.pendingTier=input.tier===m.tier?null:input.tier;
  } else if(action==='downgrade') {
    if(!eligible(m,now)||m.cancelAtRenewal)throw new Rule('נדרש מנוי פעיל שאינו מיועד לביטול');
    m.pendingTier=input.tier!;
  } else if(action==='anchor') {
    if(!active || m.failedAt || !m.periodStart || !input.note?.trim() ||
       !Number.isInteger(input.anchorDay) || input.anchorDay!<1 || input.anchorDay!>31)throw new Rule('נדרשים מחזור פעיל, יום חידוש וסיבה');
    const base=m.nominalRenewal || m.baseRenewal || m.renewalDate!;
    const month=base.slice(0,7);
    const last=Number(datePlus(nextMonth(month+'-01',1),-1).slice(-2));
    const nominal=month+'-'+String(Math.min(last,input.anchorDay!)).padStart(2,'0');
    const due=datePlus(nominal,m.carriedFreezeDays||0);
    if(due<=today || due<=m.periodStart)throw new Rule('מועד החידוש החדש צריך להיות בעתיד');
    Object.assign(m,{anchorDay:input.anchorDay,nominalRenewal:nominal,baseRenewal:due,renewalDate:due});
  } else if(action==='method') {
    if(!goodMethod(input.method) || m.status==='inactive') throw new Rule('יש לבחור אמצעי בדיקה תקף');
    m.method=input.method;
  } else if(action==='resumeRecurring') {
    if(!active || m.failedAt || !m.renewalDate || m.renewalDate<=today)
      throw new Rule('נדרש מנוי פעיל לפני מועד החידוש');
    if(m.purchaseMode==='recurring'&&!m.cancelAtRenewal)throw new Rule('חידוש אוטומטי כבר פעיל');
    if(input.consentVersion!==documentVersion || input.recurring!==true || input.terms!==true || input.privacy!==true)
      throw new Rule('נדרשת הסכמה מפורשת לחידוש אוטומטי',400);
    m.purchaseMode='recurring';m.cancelAtRenewal=false;
    writes.push(db.tx.add(scopedTable('test_consent_receipts'),[{id:key,customerId:id,terms:true,privacy:true,recurring:true,
      version:documentVersion,action:'resumeRecurring',tier:m.pendingTier||m.tier,purchaseMode:'recurring',
      effectiveAt:m.renewalDate,createdAt:at,mode:recordMode}]));
  } else if(action==='cancelAtRenewal' || action==='cancelImmediate' || action==='refund') {
    if(action!=='refund' && m.status==='inactive') throw new Rule('המנוי כבר הסתיים',409,'FF_NOT_APPLIED');
    const payment=input.payment || m.lastCharge;
    const rawSource=payment?await get<Entry>(scopedTable('test_billing_entries'),paymentKey(id,payment)):null;
    const source=rawSource?.mode===recordMode?rawSource:null;
    if(action==='refund' && (!source || source.outcome!=='approved' || source.amount <= (source.refunded || 0)))
      throw new Rule('יש לבחור חיוב בדיקה עם יתרה להחזר');
    if(action==='cancelAtRenewal') {
      m.cancelAtRenewal=true;
      if(m.failedAt || (m.renewalDate && m.renewalDate<=today)) expire(m);
    }
    if(action==='cancelImmediate') expire(m);
    const remaining=source?.outcome==='approved'?money(source.amount-(source.refunded || 0)):0;
    const suggested=source?.cycleId===m.cycleId?Math.max(0,money(remaining-m.used*100)):0;
    m.requestSeq=(m.requestSeq||0)+1;
    writes.push(db.tx.add(scopedTable('test_billing_requests'),[{id:paymentKey(id,m.requestSeq),requestId}]));
    writes.push(db.tx.add(scopedTable('test_customer_requests'),[{id:requestId,customerId:id,kind:action,
      reason:input.note||'',status:action==='cancelAtRenewal'?'approved':'pending',revision:0,mode:recordMode,
      payment:payment||null,manualRefundRequired:!!source?.manualPayment,cycleId:m.cycleId||null,suggested,maximum:remaining,usedAtRequest:m.used,createdAt:at}]));
  } else if(action==='review') {
    if(!request || !['pending','reviewed'].includes(request.status) || !['approved','declined'].includes(input.decision || ''))
      throw new Rule('הבקשה כבר טופלה או שההחלטה חסרה');
    const value=input.decision==='approved'?input.amount ?? 0:0;
    if(!Number.isFinite(value) || value<0 || money(value)!==value) throw new Rule('סכום בדיקה לא תקין',400);
    if(value>0) {
      const source=request.payment?await get<Entry>(scopedTable('test_billing_entries'),paymentKey(id,request.payment)):null;
      if(!source || source.mode!==recordMode||source.outcome!=='approved' || value>money(source.amount-(source.refunded || 0))) throw new Rule('הסכום חורג מהחיוב הזמין להחזר');
      writes.push(db.tx.update(scopedTable('test_billing_entries'),[{id:paymentKey(id,source.seq),record:{refunded:money((source.refunded||0)+value)},
        if:{refunded:source.refunded}}],{patch:true}));
      entry=record(m,'refund',value,'refunded',at,source.seq);
      if(source.manualPayment){
        const ref=input.manualRefundReference;
        if(typeof ref!=='string'||(paid?(actual?!actualReference(ref):!/^QA-PAID-[A-Z0-9-]{1,45}$/i.test(ref)):!/^TEST-[A-Z0-9-]{1,45}$/i.test(ref)))throw new Rule('נדרשת אסמכתת החזר פיקטיבית נפרדת',400);
        const normalized=ref.toUpperCase(),refKey='manual-test:'+normalized;
        if((await db.get(scopedTable('test_billing_receipts'),[refKey,'manual-test:cash:'+normalized,'manual-test:terminal:'+normalized],{consistent:true})).some(Boolean))throw new Rule('אסמכתת ההחזר כבר נוצלה');
        entry.manualRefundReference=normalized;
        writes.push(db.tx.add(scopedTable('test_billing_receipts'),[{id:refKey,fingerprint,result:{outcome:'referenceUsed'},memberId:id,at}]));
      }
    }
    amount=value;outcome=input.decision!;
    writes.push(db.tx.update(scopedTable('test_customer_requests'),[{id:requestId,record:{status:outcome,proposedAmount:value,
      reviewedAt:at,reviewedBy:actor,internalNote:input.note||'',revision:request.revision+1},if:{revision:request.revision}}],{patch:true}));
  } else if(['renew','retry','tick'].includes(action)) {
    const scheduled=action==='tick';
    if(scheduled && (m.nextJob!==requestId || m.status==='inactive')) return {outcome:'superseded'};
    const disposition=renewalDisposition(m,action,now,!!control?.paused);
    if(disposition==='rescheduled'){outcome='rescheduled';}
    else if(disposition==='expired'){const planned=m.manualPilot&&!m.cancelAtRenewal?m.pendingTier:null;expire(m);if(planned)m.pendingTier=planned;outcome='expired';}
    else if(disposition==='earlyCancellation')throw new Rule('הביטול ייכנס לתוקף במועד החידוש');
    else if(disposition==='deferred'){retryLater=true;outcome='deferred';}
    else {
      if(disposition==='unavailable')throw new Rule('נדרש מנוי זמין לחידוש');
      if(disposition==='noFailure')throw new Rule('אין חיוב שממתין להסדרה');
      if(!internal && action==='renew' && m.renewalDate && today<m.renewalDate && actor===id)
        throw new Rule('מועד החידוש טרם הגיע',409,'FF_NOT_APPLIED');
      const target=m.pendingTier || m.tier, method=input.method || m.method || 'approved';
      if(!goodTier(target) || !goodMethod(method)) throw new Rule('נתוני חידוש לא תקינים');
      if(method==='approved') {
        const start=m.renewalDate || today;
        cycle(m,start,!m.renewalDate,requestId); m.quota=quotas[target];
        m.purchaseMode ||= 'once';m.method=method;
      } else {
        m.failedAt ||= at;
        const age=now-Date.parse(m.failedAt);
        m.attempts=Math.max(m.attempts||0,age>=3*day?3:age>=day?2:1);
        m.status=age>=3*day?'paymentOverdue':'paymentPending';m.method=method;
      }
      await take('renew',target,catalog[target],method);
    }
  } else throw new Rule('פעולה לא מוכרת',400);
  // Keep the fixed-series policy in the same transaction as membership transitions.
  if(before&&before.status!=='inactive'&&m.status==='inactive'){
    const voluntary=action==='cancelImmediate'||action==='cancelAtRenewal'||before.cancelAtRenewal;
    const hold=!voluntary&&before.purchaseMode==='once'&&!before.failedAt&&outcome==='expired';
    if(hold){
      const ended=m.renewalDate?midnight(m.renewalDate):now;
      m.fixedHoldStart=iso(ended);m.fixedHoldUntil=iso(ended+72*3600000);
    }else{
      m.fixedInvalidBefore=at;m.fixedHoldStart=null;m.fixedHoldUntil=null;
    }
  }
  if(action==='purchase'&&entry?.outcome==='approved'&&m.fixedHoldUntil){
    if(Date.parse(m.fixedHoldUntil)<=now&&m.fixedHoldStart)
      m.fixedInvalidBefore=[m.fixedInvalidBefore||'',m.fixedHoldStart].sort().pop();
    m.fixedHoldStart=null;m.fixedHoldUntil=null;
  }
  if(entry?.outcome==='declined')writes.push(db.tx.add(scopedTable('test_billing_failures'),[{id:key,memberId:id,at,amount,action:entry.action}]));
  if(entry) writes.push(db.tx.add(scopedTable('test_billing_entries'),[{id:paymentKey(id,entry.seq),memberId:id,...entry}]));
  if(m.renewalDate && (!m.status || m.status==='active')) Object.assign(m,await calendar(m,now));
  const due=nextDue(m);
  if(due!==null && (m.purchaseMode || m.failedAt || m.cancelAtRenewal)) {
    const dueSlot=Math.ceil(Math.max(due,now+1,retryLater?now+3600000:0)/slot)*slot;
    const job=String(dueSlot);
    if(job!==m.nextJob) {
      const bucket=await get<{members:string[];revision:number}>(scopedTable('test_billing_schedule'),job);
      if(!bucket?.members.includes(id)) {
        if(bucket) writes.push(db.tx.update(scopedTable('test_billing_schedule'),[{id:job,record:{members:[...bucket.members,id],
          revision:bucket.revision+1},if:{revision:bucket.revision}}],{patch:true}));
        else writes.push(db.tx.add(scopedTable('test_billing_schedule'),[{id:job,members:[id],revision:0}]));
      }
      m.nextJob=job;
    }
  } else m.nextJob=null;
  const hist:History={action:entry?.action || action,at,actorId:actor,tier:m.tier,outcome,amount,...(action==='anchor'?{reason:input.note,renewalDate:m.renewalDate}:{})};
  m.history=[hist,...(m.history||[])].slice(0,100);m.revision++;
  if(before) writes.push(db.tx.update(scopedTable('memberships'),[{id,record:{...m},if:{revision:before.revision}}],{patch:true}));
  else writes.push(db.tx.add(scopedTable('memberships'),[{...m,id}]));
  const result={id:requestId,outcome,amount,status:m.status||'active',mode:recordMode,charged:false,revision:m.revision,
    ...(entry?.initialCut?{initialCut:true,remaining:m.quota-m.used-m.penalty,collectedNow:entry.collectedNow,priorPayment:entry.priorPayment}:{}),...(action==='change'?{difference:amount}:{}),...(action==='review'?{executed:true}: {}),...(manual?{manualTest:!actual,paidRehearsal:paid&&!actual,externalPaymentRecorded:actual}: {})};
  writes.push(db.tx.add(scopedTable('test_billing_receipts'),[{id:key,fingerprint,result,memberId:id,at}]));
  try {await db.transact(writes);} catch(err) {const confirmed=await replay();if(confirmed)return confirmed;throw err;}
  return result;
}

async function run(id:string,actor:string,input:Input,now=Date.now(),internal=false,request?:CustomerRequest) {
  for(let attempt=0;;attempt++) {
    try {return await (actual?withPaidMutation(()=>execute(id,actor,input,now,internal,request)):execute(id,actor,input,now,internal,request));}
    catch(err) {
      if(attempt>=2 || !isAppDatabaseError(err) ||
        !['AppDatabaseConflict','AppDatabaseConditionFailed','AppDatabaseDuplicateId'].includes(err.code)) throw err;
    }
  }
}
async function respond(fn:()=>Promise<unknown>) {
  try {return json(await fn());} catch(err) {if(err instanceof Rule) return json({error:err.message,code:err.code},err.status);throw err;}
}
function bodyOf(body:unknown):Input {
  if(!body || typeof body!=='object') throw new Rule('חסרים פרטי הפעולה',400);
  const b=body as Input;
  if(b.method!==undefined && !goodMethod(b.method)) throw new Rule('אמצעי בדיקה לא תקין',400);
  if(b.note!==undefined && (typeof b.note!=='string' || b.note.length>1000)) throw new Rule('הערה ארוכה מדי',400);
  if(b.referralCode!==undefined&&(typeof b.referralCode!=='string'||!uuid.test(b.referralCode)||b.action!=='purchase'))throw new Rule('קוד חבר לא תקין',400);
  if(b.payment!==undefined && (!Number.isSafeInteger(b.payment) || b.payment<1)) throw new Rule('אסמכתא לא תקינה',400);
  if(b.price!==undefined&&(!Number.isFinite(b.price)||b.price<0||money(b.price)!==b.price))throw new Rule('מחיר לא תקין',400);
  if(b.revision!==undefined&&(!Number.isSafeInteger(b.revision)||b.revision< -1))throw new Rule('גרסת חשבון לא תקינה',400);
  for(const k of ['terms','privacy','recurring','marketing'] as const)if(b[k]!==undefined&&typeof b[k]!=='boolean')throw new Rule('הסכמה לא תקינה',400);
  return b;
}
async function customerAction(id:string,body:unknown) {
  return respond(async()=>{
    const b=bodyOf(body);
    if(b.manualPayment!==undefined||b.manualRefundReference!==undefined)throw new Rule('אישור ידני זמין למנהל בלבד',403);
    if(!['purchase','change','retry','method','cancelAtRenewal','cancelImmediate','refund','resumeRecurring'].includes(b.action||''))
      throw new Rule('פעולה לא זמינה',400);
    if(['purchase','change','retry','resumeRecurring'].includes(b.action!) && !Number.isInteger(b.revision)) throw new Rule('יש לרענן את החשבון',400);
    if(['purchase','change','retry','resumeRecurring'].includes(b.action||'')) {
      const existing=await get<Member>(scopedTable('memberships'),id);
      if(existing?.mode===recordMode)await settleDue(id,existing,Date.now());
    }
    return run(id,id,b);
  });
}
function managerAction(id:string,actor:string,body:unknown) {
  return respond(async()=>{
    const b=bodyOf(body);
    if(b.manualPayment!==undefined)throw new Rule('יש להשתמש במסך אישור התשלום הידני',400);
    if(id!==actor&&['renew','change'].includes(b.action||''))throw new Rule('משתתפי הפיילוט עוברים רק דרך אישור תשלום ידני',403);
    if(!['renew','change','cancelAtRenewal','anchor'].includes(b.action||''))throw new Rule('פעולה לא זמינה',400);
    return run(id,actor,b,Date.now(),true);
  });
}
function requestReview(requestId:string,request:CustomerRequest,actor:string,body:unknown) {
  return respond(async()=>{
    const b=bodyOf(body);
    return run(request.customerId,actor,{action:'review',requestId,amount:b.amount,decision:b.decision,note:b.note,...(b.manualRefundReference?{manualRefundReference:b.manualRefundReference}:{})},
      Date.now(),false,request);
  });
}
async function settleDue(id:string,m:Member|null,now:number) {
  if(m?.nextJob && Number(m.nextJob)<=now) {
    await run(id,'scheduler',{action:'tick',requestId:m.nextJob},now,true);
    return get<Member>(scopedTable('memberships'),id);
  }
  return m;
}
async function storedAccount(id:string) {
  assertRelease();
  const member=await get<Member>(scopedTable('memberships'),id);
  return member?.mode===recordMode?member:null;
}
async function projectAccount(member:Member|null,now:number) {
  if(!member || member.mode!==recordMode)return null;
  return member.status==='inactive'?{...member,frozenToday:false}:{...member,...await calendar(member,now)};
}
async function readAccount(id:string,now=Date.now()) {
  return projectAccount(await storedAccount(id),now);
}
async function account(id:string,now=Date.now()) {
  const member=await storedAccount(id);
  return projectAccount(await settleDue(id,member,now),now);
}
function savings(m:Member) {
  return m.trackingSince ? Math.max(0,money((m.serviceValue||0)-(m.paidTotal||0)+(m.refundedTotal||0))) : null;
}
async function statement(id:string,before?:string) {
  assertRelease();
  const saved=recordMode==='test'?await get<Member>(scopedTable('memberships'),id):await account(id);
  const m=saved?.mode===recordMode?saved:null;
  const cursor=before===undefined ? m?.ledgerSeq||0 : Number(before);
  if(!Number.isSafeInteger(cursor) || cursor<0 || cursor>(m?.ledgerSeq||0))throw new Rule('עמוד לא תקין',400);
  const seqs=Array.from({length:Math.min(cursor,15)},(_,i)=>cursor-i);
  const entries=seqs.length ? (await db.get<Entry>(scopedTable('test_billing_entries'),seqs.map(s=>paymentKey(id,s)),{consistent:true})).filter(e=>e?.mode===recordMode) : [];
  if(entries.length!==seqs.length)throw new Rule('היסטוריית התשלומים אינה מלאה. יש לנסות שוב.',503);
  const n=m?.requestSeq||0;
  const refIds=!before?Array.from({length:Math.min(n,20)},(_,i)=>paymentKey(id,n-i)):[];
  const links=refIds.length?await db.get<{requestId:string}>(scopedTable('test_billing_requests'),refIds,{consistent:true}):[];
  const ids=links.flatMap(x=>x?[x.requestId]:[]);
  const requests=ids.length?(await db.get<CustomerRequest>(scopedTable('test_customer_requests'),ids,{consistent:true})).flatMap(r=>
    r?.customerId===id&&r.mode===recordMode?[{kind:r.kind,status:r.status,amount:r.proposedAmount??null}]:[]):[];
  return {entries,requests,next:cursor>15?cursor-15:null,mode:recordMode};
}
async function manualQuote(id:string,tier:Tier,now:number){
  const m=await account(id,now);
  if(!m||m.status==='inactive')return {...await purchaseQuote(id,tier,now),action:'purchase',revision:m?.revision??-1,pendingTier:m?.pendingTier??null};
  if(!m.manualPilot||!eligible(m,now)||quotas[tier]<=m.quota)throw new Rule('ניתן לאשר מנוי חדש, חידוש לאחר סיום או שדרוג של מנוי ידני פעיל בלבד');
  const catalog=await currentPrices(now);
  return {amount:money(catalog[tier]-catalog[m.tier]),action:'change',revision:m.revision,base:money(catalog[tier]-catalog[m.tier]),discount:0,referralCredit:0,pendingTier:m.pendingTier??null};
}
const billingRoutes:RouterRoutes={
  'GET /api/admin/memberships/:id/manual-receipt':[requireAuth(),requireCurrentOwner,ctx=>respond(async()=>{
    const id=ctx.params.id,requestId=ctx.query.requestId;
    if(!uuid.test(id)||!uuid.test(requestId))throw new Rule('אסמכתא לא תקינה',400);
    for(let attempt=0;attempt<2;attempt++){
      try{
        const receipt=await get<Receipt>(scopedTable('test_billing_receipts'),id+':'+requestId);
        return {verified:receipt?.result?.manualTest===true,result:receipt?.result?.manualTest===true?receipt.result:null,mode:recordMode};
      }catch(err){
        const code=isAppDatabaseError(err)?err.code:'UnexpectedServerError';
        if(attempt===0&&['AppDatabaseReadIncomplete','AppDatabaseGatewayUnavailable'].includes(code))continue;
        console.warn('manual-test-receipt-read',code);
        return {verified:false,readUncertain:true,diagnostic:code,result:null,mode:recordMode};
      }
    }
    return {verified:false,readUncertain:true,diagnostic:'ReadUnresolved',result:null,mode:recordMode};
  })],
  'GET /api/admin/memberships/:id/manual-quote':[requireAuth(),requireCurrentOwner,ctx=>respond(async()=>{
    const id=ctx.params.id,tier=ctx.query.tier;
    if(!uuid.test(id)||!goodTier(tier))throw new Rule('לקוח או מסלול לא תקין',400);
    if(id!==ctx.user!.userId){const p=await get<{mode:string;status:string;startAt:string;endAt:string}>(scopedTable('test_pilot_participants'),id);const now=Date.now();if(p?.mode!==recordMode||p.status!=='active'||!(Date.parse(p.startAt)<=now&&now<Date.parse(p.endAt)))throw new Rule('נדרש משתתף בדיקה פעיל',403);}
    return manualQuote(id,tier,Date.now());
  })],
  'POST /api/admin/memberships/:id/manual-payment':[requireAuth(),requireCurrentOwner,ctx=>respond(async()=>{
    try{
      const b=bodyOf(ctx.body),id=ctx.params.id,actor=ctx.user!.userId;
      const p=b.manualPayment;
      if(!p||!['cash','terminal'].includes(p.channel)||typeof p.reference!=='string'||!/^TEST-[A-Z0-9-]{1,45}$/i.test(p.reference)||!goodTier(b.tier)||
         !Number.isInteger(b.revision)||b.price===undefined||b.terms!==true||b.privacy!==true||!['purchase','change'].includes(b.action||'')||b.consentVersion!==documentVersion)
        throw new Rule('נדרשים מסלול, מחיר, אסמכתת TEST והסכמות לגרסה העדכנית',400);
      return await run(id,actor,{action:b.action,tier:b.tier,requestId:b.requestId,revision:b.revision,price:b.price,
        method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:documentVersion,manualPayment:{channel:p.channel,reference:p.reference.toUpperCase()},...(b.referralCode?{referralCode:b.referralCode}:{}),...(b.initialCut!==undefined?{initialCut:b.initialCut}:{}),...(b.priorPayment!==undefined?{priorPayment:b.priorPayment}:{}),...(b.collectedNow!==undefined?{collectedNow:b.collectedNow}:{})},Date.now(),true);
    }catch(err){
      if(err instanceof Rule)return {outcome:err.code==='FF_NOT_APPLIED'?'rejected':'unverified',code:err.code,manualTest:true,reason:err.message};
      const code=isAppDatabaseError(err)?err.code:'UnexpectedServerError';
      console.warn('manual-test-payment-unresolved',code);
      return {outcome:'unverified',code:'FF_OUTCOME_UNKNOWN',manualTest:true,diagnostic:code};
    }
  })],
  'GET /api/admin/manual-ledger':[requireAuth(),requireCurrentOwner,ctx=>respond(async()=>{
    const page=await db.list<Entry & {memberId:string}>(scopedTable('test_billing_entries'),{limit:50,nextToken:ctx.query.cursor||undefined});
    const items=page.items.filter(e=>e.mode===recordMode&&(e.manualPayment||e.manualRefundReference)).flatMap(e=>{const row={
      memberId:e.memberId,seq:e.seq,at:e.at,tier:e.tier,action:e.action,amount:e.amount,outcome:e.outcome,
      channel:e.manualPayment?.channel||'refund',reference:e.manualPayment?.reference||e.manualRefundReference,
      linkedPayment:e.linkedPayment||null,mode:recordMode
    };return e.priorPayment?[{...row,amount:e.collectedNow??e.amount-100,part:'current'},{...row,amount:e.priorPayment.amount,channel:e.priorPayment.channel,reference:e.priorPayment.reference,part:'prior'}]:[row];});
    return {items,nextToken:page.nextToken||null,mode:recordMode,actualRevenue:null,accountingDocument:false};
  })],
  'GET /api/referrals/me':[requireAuth(),requirePilot,ctx=>respond(()=>referralView(ctx.user!.userId,Date.now()))],
  'POST /api/referrals/code':[requireAuth(),requirePilot,ctx=>respond(async()=>{
    return createReferralCode(ctx.user!.userId,(ctx.body as {code?:string}|null)?.code);
  })],
  'GET /api/admin/billing-failures':[requireAuth(),requireCurrentOwner,async ctx=>{
    const page=await db.list(scopedTable('test_billing_failures'),{limit:25,nextToken:ctx.query.cursor||undefined});
    return json({items:page.items,nextToken:page.nextToken,mode:recordMode});
  }],
  'POST /api/membership/billing':[requireAuth(), async ctx => {
    const action = (ctx.body as Input | null)?.action;
    if (!['cancelImmediate','cancelAtRenewal','refund'].includes(action || '')) {
      const denied=await requireCurrentOwner(ctx);
      if(denied)return error('בפיילוט רכישה וחידוש מבוצעים רק לאחר אישור מנהל',403);
      return requirePilot(ctx);
    }
  },ctx=>customerAction(ctx.user!.userId,ctx.body)],
  'GET /api/membership/statement':[requireAuth(),ctx=>respond(()=>statement(ctx.user!.userId,ctx.query.before))],
  'GET /api/membership/prices':[requireAuth(),()=>respond(()=>currentPrices(Date.now()))],
  'GET /api/membership/quote':[requireAuth(),requirePilot,ctx=>respond(async()=>{
    const tier=ctx.query.tier;
    if(!goodTier(tier))throw new Rule('מסלול לא תקין',400);
    return purchaseQuote(ctx.user!.userId,tier,Date.now());
  })],
  'POST /api/admin/memberships/:id/billing':[requireAuth(),requireCurrentOwner,ctx=>managerAction(ctx.params.id,ctx.user!.userId,ctx.body)],
  'GET /api/admin/memberships/:id/statement':[requireAuth(),requireCurrentOwner,ctx=>respond(()=>statement(ctx.params.id,ctx.query.before))]
};
async function processSchedule(now:number) {
  assertRelease();
  const end=Math.floor(now/slot)*slot;
  const old=await get<{slot:number;offset:number}>(scopedTable('test_billing_clock'),'position');
  let current=old?.slot ?? end-slot, offset=old?.offset || 0, budget=12, scanned=0;
  while(current<=end && budget>0 && scanned++<24) {
    const job=String(current);
    const bucket=await get<{members:string[]}>(scopedTable('test_billing_schedule'),job);
    for(const id of (bucket?.members||[]).slice(offset,offset+budget)) {
      await run(id,'scheduler',{action:'tick',requestId:job},now,true);
      offset++;budget--;
    }
    if(offset<(bucket?.members.length||0))break;
    current+=slot;offset=0;
  }
  const next={slot:current,offset};
  if(old) {
    await db.tx.update(scopedTable('test_billing_clock'),[{id:'position',record:next,if:{slot:old.slot,offset:old.offset}}],{patch:true});
  } else await db.tx.add(scopedTable('test_billing_clock'),[{id:'position',...next}]);
  return {statusCode:200};
}

return {currentPrices,calendar,eligible,customerAction,managerAction,requestReview,account,readAccount,savings,billingRoutes,processSchedule,run,manualQuote,statement,referralView,createReferralCode};
}
const liveBilling=createBillingEngine();
export const {currentPrices,calendar,eligible,customerAction,managerAction,requestReview,account,readAccount,savings,billingRoutes,processSchedule}=liveBilling;

const qaTable=(name:string)=>'qa_ff_v1_'+name;
const qaEngine=createBillingEngine(qaTable,{BASIC:180,PLUS:260,VIP:340},legacyConsentVersion);
const qaStateTable='qa_ff_billing_proof';
const qaId='00000000-0000-4000-8000-000000000101';
const qaOwner='00000000-0000-4000-8000-000000000102';
const qaReq=(n:number)=>'00000000-0000-4000-8000-'+String(200+n).padStart(12,'0');
const qaStart=Date.parse('2026-12-01T10:00:00Z');
const qaDue=Date.parse('2027-01-01T00:00:00Z');
const qaRecover=qaDue+86400000;
const qaEnd=Date.parse('2027-02-01T00:00:00Z');
const qaNames=['purchase and exact replay','upgrade and scheduled downgrade','failed renewal and benefits block','retry, downgrade application and renewal anchor','refund request and approved refund replay','scheduled cancellation and expiration'];
type QAState={phase:number;status:string;results:string[];revision:number;updatedAt?:string};
export async function billingQAProof(){
  const [proof]=await db.get<QAState>(qaStateTable,['v1'],{consistent:true});
  return {status:proof?.status||'pending',passed:proof?.results||[],total:qaNames.length,phase:proof?.phase||0,verifiedAt:proof?.updatedAt||null,scope:'isolated-server-database',mode:'test',productionChanged:false};
}

const manualScope=(name:string)=>'qa_ff_manual_v2_'+name;
const manualEngine=createBillingEngine(manualScope,legacyFixturePrices);
const manualProofTable='qa_ff_manual_proof_v2';
const manualNames=['cash purchase and exact replay','terminal upgrade and duplicate reference','pause and referral reward','manual expiry, rejoin and refund'];
const manualOwner='00000000-0000-4000-8000-000000000401';
const manualCustomer='00000000-0000-4000-8000-000000000402';
const manualFriend='00000000-0000-4000-8000-000000000403';
const manualCode='00000000-0000-4000-8000-000000000404';
const manualId=(n:number)=>'00000000-0000-4000-8000-'+String(410+n).padStart(12,'0');
const manualStart=Date.parse('2026-12-01T10:00:00Z');
const manualEnd=Date.parse('2027-01-01T00:00:00Z');
export async function manualQAProof(){
  const [p]=await db.get<QAState>(manualProofTable,['v1'],{consistent:true});
  return {status:p?.status||'pending',passed:p?.results||[],total:manualNames.length,verifiedAt:p?.updatedAt||null,scope:'isolated-manual-billing',productionChanged:false};
}
export async function runManualQA(){
  const [old]=await db.get<QAState>(manualProofTable,['v1'],{consistent:true});
  if(old?.status==='passed')return {statusCode:200};
  if(old?.status==='failed')throw Error('MANUAL_QA_FAILED phase='+old.phase);
  const state=old||{phase:0,status:'pending',results:[],revision:-1};
  const phase=state.phase;
  const save=async(status:string,results:string[],next:number)=>{
    const record={phase:next,status,results,revision:state.revision+1,updatedAt:iso(Date.now())};
    if(old)await db.transact([db.tx.update(manualProofTable,[{id:'v1',record,if:{revision:state.revision}}],{patch:true})]);
    else await db.transact([db.tx.add(manualProofTable,[{id:'v1',...record}])]);
  };
  const assert=(ok:unknown)=>{if(!ok)throw Error('Manual QA assertion '+phase);};
  const read=async(id=manualCustomer)=>(await db.get<Member>(manualScope('memberships'),[id],{consistent:true}))[0];
  const rejected=async(fn:()=>Promise<unknown>)=>{try{await fn();}catch(e){if(e instanceof Rule)return;throw e;}throw Error('Manual QA expected rejection '+phase);};
  const seed=async(id:string)=>{
    if(!(await db.get(manualScope('test_pilot_participants'),[id],{consistent:true}))[0])
      await db.tx.add(manualScope('test_pilot_participants'),[{id,mode:'test',status:'active',startAt:iso(manualStart),endAt:iso(manualStart+30*day)}]);
  };
  const pay=(id:string,n:number,tier:Tier,price:number,revision:number,reference:string,channel:ManualPayment['channel']='cash',action='purchase',now=manualStart,extra:Input={})=>
    manualEngine.run(id,manualOwner,{action,tier,price,revision,requestId:manualId(n),method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion,manualPayment:{channel,reference},...extra},now,true);
  try{
    if(phase===0){
      await seed(manualCustomer);await seed(manualFriend);
      const a=await pay(manualCustomer,0,'BASIC',185,-1,'TEST-QA-CASH'),b=await pay(manualCustomer,0,'BASIC',185,-1,'TEST-QA-CASH');
      const m=await read();assert(a.outcome==='approved'&&b.outcome==='approved'&&m?.manualPilot&&m.quota===2&&m.paidTotal===185&&m.ledgerSeq===1&&m.purchaseMode==='once');
    }else if(phase===1){
      await rejected(()=>pay(manualFriend,1,'BASIC',185,-1,'TEST-QA-CASH','terminal'));
      await rejected(()=>pay(manualFriend,2,'BASIC',184,-1,'TEST-QA-WRONG'));
      await pay(manualCustomer,3,'PLUS',90,0,'TEST-QA-UP','terminal','change');
      const m=await read();assert(m?.quota===3&&m.paidTotal===275&&m.ledgerSeq===2&&m.renewalDate==='2027-01-01');
      await rejected(()=>manualEngine.run(manualCustomer,manualCustomer,{action:'resumeRecurring',requestId:manualId(4),terms:true,privacy:true,recurring:true,consentVersion},manualStart));
    }else if(phase===2){
      const table=manualScope('test_pilot_control');
      const [control]=await db.get<{paused:boolean;revision:number}>(table,['global'],{consistent:true});
      if(!control)throw Error('Missing isolated control');
      if(!control.paused)await db.tx.update(table,[{id:'global',record:{paused:true,revision:control.revision+1}}],{patch:true});
      await rejected(()=>pay(manualFriend,5,'BASIC',185,-1,'TEST-QA-PAUSE'));
      const [paused]=await db.get<{revision:number}>(table,['global'],{consistent:true});
      await db.tx.update(table,[{id:'global',record:{paused:false,revision:(paused?.revision||0)+1}}],{patch:true});
      const wallet=manualScope('test_referral_wallets'),codes=manualScope('test_referral_codes');
      if(!(await db.get(wallet,[manualCustomer],{consistent:true}))[0])await db.transact([
        db.tx.add(wallet,[{id:manualCustomer,code:manualCode,balance:0,earnedMonth:'2026-12',earnedThisMonth:0,revision:0,mode:'test'}]),
        db.tx.add(codes,[{id:manualCode,customerId:manualCustomer,mode:'test'}])]);
      await pay(manualFriend,6,'BASIC',185,-1,'TEST-QA-REF','cash','purchase',manualStart,{referralCode:manualCode});
      await pay(manualFriend,6,'BASIC',185,-1,'TEST-QA-REF','cash','purchase',manualStart,{referralCode:manualCode});
      const [w]=await db.get<{balance:number;earnedThisMonth:number}>(wallet,[manualCustomer],{consistent:true});
      assert(w?.balance===30&&w.earnedThisMonth===30&&(await read(manualFriend))?.paidTotal===185);
    }else if(phase===3){
      let m=await read();if(!m)throw Error('Missing isolated member');
      if(m.ledgerSeq===2&&m.status!=='inactive'&&m.nextJob)await manualEngine.run(manualCustomer,'scheduler',{action:'tick',requestId:m.nextJob},manualEnd,true);
      m=await read();if(m?.ledgerSeq===2)assert(m.status==='inactive'&&m.paidTotal===275&&m.revision===2);
      const ptable=manualScope('test_pilot_participants');
      await db.tx.update(ptable,[{id:manualCustomer,record:{startAt:iso(manualEnd),endAt:iso(manualEnd+30*day)}}],{patch:true});
      await pay(manualCustomer,7,'BASIC',155,2,'TEST-QA-RENEW','cash','purchase',manualEnd);
      m=await read();assert(m?.paidTotal===430&&m.quota===2&&m.used===0&&m.renewalDate==='2027-02-01');
      await manualEngine.run(manualCustomer,manualCustomer,{action:'refund',requestId:manualId(8),payment:3},manualEnd);
      const [req]=await db.get<CustomerRequest>(manualScope('test_customer_requests'),[manualId(8)],{consistent:true});
      if(!req)throw Error('Missing isolated refund request');
      const refund:Input={action:'review',requestId:manualId(8),amount:50,decision:'approved',note:'isolated refund',manualRefundReference:'TEST-QA-REFUND'};
      await manualEngine.run(manualCustomer,manualOwner,refund,manualEnd,false,req);
      await manualEngine.run(manualCustomer,manualOwner,refund,manualEnd,false,req);
      m=await read();assert(m?.refundedTotal===50&&m.paidTotal===430&&m.ledgerSeq===4);
    }else throw Error('Unknown manual QA phase');
    const results=[...state.results,manualNames[phase]];await save(phase+1===manualNames.length?'passed':'running',results,phase+1);
    return {statusCode:200};
  }catch(e){if(!isAppDatabaseError(e))await save('failed',state.results,phase);throw e;}
}


// Regression for the exact TEST manual BASIC purchase path, separate from paid-shaped QA.
// The existing manualFriend fixture is synthetic and never exposed in customer routes.
export async function manualRedemptionProof(){
  const [p]=await db.get<{status:string;verifiedAt:string;checks:string[];productionChanged:boolean}>('qa_ff_manual_redemption_proof_v1',['v1'],{consistent:true});
  return {scope:'isolated-manual-redemption',status:p?.status||'pending',verifiedAt:p?.verifiedAt||null,checks:p?.checks||[],productionChanged:p?.productionChanged??false};
}
export async function runManualRedemptionQA(){
  const proofTable='qa_ff_manual_redemption_proof_v1';
  const [proof]=await db.get<{status:string}>(proofTable,['v1'],{consistent:true});
  if(proof?.status==='passed')return {statusCode:200};
  const [manualProof]=await db.get<QAState>(manualProofTable,['v1'],{consistent:true});
  if(manualProof?.status!=='passed')return {statusCode:200};
  const requestId=manualId(9);
  const redeem=createRedemptionEngine({table:manualScope,mode:'test',account:manualEngine.account,eligible:manualEngine.eligible});
  const first=await redeem(manualFriend,manualOwner,requestId,false,manualStart);
  const replay=await redeem(manualFriend,manualOwner,requestId,false,manualStart);
  const [[member],[receipt]]=await Promise.all([
    db.get<Member>(manualScope('memberships'),[manualFriend],{consistent:true}),
    db.get<{memberId:string;actorId:string;remaining:number;mode:string}>(manualScope('redemption_receipts'),[requestId],{consistent:true})
  ]);
  if(first.remaining!==1||replay.remaining!==1||!('replayed' in replay)||replay.replayed!==true||
    member?.mode!=='test'||member.manualPilot!==true||member.tier!=='BASIC'||member.quota!==2||member.used!==1||
    member.penalty!==0||member.revision!==1||member.paidTotal!==185||member.serviceValue!==100||
    receipt?.memberId!==manualFriend||receipt.actorId!==manualOwner||receipt.remaining!==1||receipt.mode!=='test')
    throw Error('MANUAL_BASIC_REDEMPTION_REGRESSION_FAILED');
  await db.tx.add(proofTable,[{id:'v1',status:'passed',verifiedAt:iso(Date.now()),productionChanged:false,checks:['manual BASIC first redemption','same request replay','persisted balance and receipt','unchanged payment total']}]);
  return {statusCode:200};
}

/* Synthetic paid-shaped namespace, never connected to customer routes. All amounts
   and references here are fixtures, not reported income. */
const paidScope=(name:string)=>'qa_ff_paid_v1_'+name;
const paidVersion='FF-QA-PAID-ONLY';
const paidEngine=createBillingEngine(paidScope,legacyFixturePrices,paidVersion,'paid');
const paidProofTable='qa_ff_paid_proof_v1';
const paidChecks=['adult consent and namespace guard','atomic purchase and duplicate rejection','upgrade and refund reconciliation','isolated expiry and no recurring charge'];
const paidOwner='00000000-0000-4000-8000-000000000701';
const paidMember='00000000-0000-4000-8000-000000000702';
const paidMinor='00000000-0000-4000-8000-000000000703';
const paidReq=(n:number)=>'00000000-0000-4000-8000-'+String(710+n).padStart(12,'0');
const paidAt=Date.parse('2026-12-01T10:00:00Z');
export async function paidIsolationProof(){
  const [p]=await db.get<QAState>(paidProofTable,['v1'],{consistent:true});
  return {status:p?.status||'pending',passed:p?.results||[],total:paidChecks.length,verifiedAt:p?.updatedAt||null,scope:'isolated-paid-shaped-rehearsal',productionChanged:false,paidWritesEnabled:false,externalReleaseApproved:false};
}
export async function runPaidIsolationQA(){
  const [old]=await db.get<QAState>(paidProofTable,['v1'],{consistent:true});
  if(old?.status==='passed')return {statusCode:200};
  if(old?.status==='failed')throw Error('PAID_ISOLATION_QA_FAILED phase='+old.phase);
  const state=old||{phase:0,status:'pending',results:[],revision:-1};
  const phase=state.phase;
  const save=async(status:string,results:string[],next:number)=>{
    const record={phase:next,status,results,revision:state.revision+1,updatedAt:iso(Date.now())};
    if(old)await db.transact([db.tx.update(paidProofTable,[{id:'v1',record,if:{revision:state.revision}}],{patch:true})]);
    else await db.transact([db.tx.add(paidProofTable,[{id:'v1',...record}])]);
  };
  const assert=(v:unknown)=>{if(!v)throw Error('Paid isolation assertion '+phase);};
  const reject=async(fn:()=>Promise<unknown>)=>{try{await fn();}catch(e){if(e instanceof Rule)return;throw e;}throw Error('Expected refusal '+phase);};
  const read=async()=>(await db.get<Member>(paidScope('memberships'),[paidMember],{consistent:true}))[0];
  const pay=(id:string,n:number,tier:Tier,price:number,revision:number,reference:string,action='purchase',channel:ManualPayment['channel']='cash')=>paidEngine.run(id,paidOwner,{action,tier,price,revision,requestId:paidReq(n),method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:paidVersion,manualPayment:{channel,reference}},paidAt,true);
  try{
    if(phase===0){
      for(const [id,age] of [[paidMember,'adult'],[paidMinor,'minor']]){
        if(!(await db.get(paidScope('test_pilot_participants'),[id],{consistent:true}))[0])
          await db.tx.add(paidScope('test_pilot_participants'),[{id,mode:'paid',status:'active',age,consentVersion:paidVersion,startAt:iso(paidAt),endAt:iso(paidAt+30*day)}]);
      }
      await reject(()=>pay(paidMinor,0,'BASIC',185,-1,'QA-PAID-MINOR'));
      await reject(()=>pay(paidMember,1,'BASIC',185,-1,'TEST-WRONG-NAMESPACE'));
      await reject(()=>paidEngine.run(paidMember,paidMember,{action:'purchase',requestId:paidReq(2),tier:'BASIC',price:185,method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:paidVersion},paidAt));
      assert(!await read());
    }else if(phase===1){
      const a=await pay(paidMember,3,'BASIC',185,-1,'QA-PAID-CASH'),b=await pay(paidMember,3,'BASIC',185,-1,'QA-PAID-CASH');
      assert(a.outcome==='approved'&&b.outcome==='approved'&&a.paidRehearsal===true);
      const m=await read();assert(m?.mode==='paid'&&m.paidTotal===185&&m.quota===2&&m.ledgerSeq===1);
      await reject(()=>pay(paidMember,4,'PLUS',90,0,'QA-PAID-CASH','change','terminal'));
      assert((await read())?.paidTotal===185);
    }else if(phase===2){
      await pay(paidMember,5,'PLUS',90,0,'QA-PAID-UP','change','terminal');
      const m=await read();assert(m?.mode==='paid'&&m.quota===3&&m.paidTotal===275&&m.renewalDate==='2027-01-01');
      await paidEngine.run(paidMember,paidMember,{action:'refund',requestId:paidReq(6),payment:2},paidAt);
      const [req]=await db.get<CustomerRequest>(paidScope('test_customer_requests'),[paidReq(6)],{consistent:true});
      if(!req)throw Error('Missing QA refund request');
      const refund:Input={action:'review',requestId:paidReq(6),amount:40,decision:'approved',note:'synthetic only',manualRefundReference:'QA-PAID-REFUND'};
      await paidEngine.run(paidMember,paidOwner,refund,paidAt,false,req);
      await paidEngine.run(paidMember,paidOwner,refund,paidAt,false,req);
      const [source]=await db.get<Entry>(paidScope('test_billing_entries'),[paymentKeyForProof(paidMember,2)],{consistent:true});
      assert(source?.mode==='paid'&&source.refunded===40&&(await read())?.refundedTotal===40&&(await read())?.ledgerSeq===3);
    }else if(phase===3){
      const m=await read();if(!m)throw Error('Missing QA member');
      await reject(()=>paidEngine.run(paidMember,paidMember,{action:'resumeRecurring',requestId:paidReq(7)},paidAt));
      if(m.nextJob&&m.status!=='inactive')await paidEngine.run(paidMember,'scheduler',{action:'tick',requestId:m.nextJob},Date.parse('2027-01-01T00:00:00Z'),true);
      const final=await read();assert(final?.status==='inactive'&&final.paidTotal===275&&final.refundedTotal===40&&final.ledgerSeq===3);
      const [other]=await db.get<Member>('memberships',[paidMember],{consistent:true});
      assert(!other);
    }else throw Error('Unknown paid QA phase');
    const results=[...state.results,paidChecks[phase]];
    await save(phase+1===paidChecks.length?'passed':'running',results,phase+1);
    return {statusCode:200};
  }catch(e){if(!isAppDatabaseError(e))await save('failed',state.results,phase);throw e;}
}
const paymentKeyForProof=(id:string,seq:number)=>id+':'+seq;

export async function paidDowngradeProof(){
  const [p]=await db.get<{status:string;verifiedAt:string;checks:string[]}>('qa_ff_paid_downgrade_proof_v1',['v1'],{consistent:true});
  return {status:p?.status||'pending',verifiedAt:p?.verifiedAt||null,checks:p?.checks||[],total:4,scope:'isolated-paid-downgrade',productionChanged:false,paidWritesEnabled:false};
}
// Separate, sealed fixture for the manual downgrade contract. No live writes.
export async function runPaidDowngradeQA(){
  const table='qa_ff_paid_downgrade_proof_v1';
  if((await db.get<{status:string}>(table,['v1'],{consistent:true}))[0]?.status==='passed')return;
  const id='00000000-0000-4000-8000-000000008101';
  const req=(n:number)=>'00000000-0000-4000-8000-'+String(8102+n).padStart(12,'0');
  const ptable=paidScope('test_pilot_participants');
  if(!(await db.get(ptable,[id],{consistent:true}))[0])await db.tx.add(ptable,[{id,mode:'paid',status:'active',age:'adult',consentVersion:paidVersion,startAt:iso(paidAt),endAt:iso(paidAt+35*day)}]);
  const purchase:Input={action:'purchase',tier:'PLUS',price:275,revision:-1,requestId:req(0),method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:paidVersion,manualPayment:{channel:'cash',reference:'QA-PAID-DOWNGRADE-1'}};
  await paidEngine.run(id,paidOwner,purchase,paidAt,true);
  const input:Input={action:'downgrade',tier:'BASIC',revision:0,requestId:req(1)};
  const a=await paidEngine.run(id,id,input,paidAt),b=await paidEngine.run(id,id,input,paidAt);
  const read=async()=>(await db.get<Member>(paidScope('memberships'),[id],{consistent:true}))[0];
  let m=await read();
  if(a.outcome!=='saved'||b.id!==a.id||a.charged!==false||!m||m.tier!=='PLUS'||m.quota!==3||m.pendingTier!=='BASIC'||m.paidTotal!==275||m.ledgerSeq!==1)throw Error('PAID_DOWNGRADE_QA_FAILED');
  if(m.status!=='inactive'&&m.nextJob)await paidEngine.run(id,'scheduler',{action:'tick',requestId:m.nextJob},Date.parse('2027-01-01T00:00:00Z'),true);
  m=await read();
  if(m?.status!=='inactive'||m.pendingTier!=='BASIC'||m.paidTotal!==275||m.ledgerSeq!==1)throw Error('PAID_DOWNGRADE_EXPIRY_QA_FAILED');
  const quote=await paidEngine.manualQuote(id,'BASIC',Date.parse('2027-01-01T00:00:00Z'));
  if(quote.action!=='purchase'||quote.pendingTier!=='BASIC'||quote.amount!==185)throw Error('PAID_DOWNGRADE_QUOTE_QA_FAILED');
  if((await db.get('memberships',[id],{consistent:true}))[0]||(await db.get(paidTable('memberships'),[id],{consistent:true}))[0])throw Error('PAID_DOWNGRADE_ISOLATION_FAILED');
  await db.tx.add(table,[{id:'v1',status:'passed',verifiedAt:iso(Date.now()),checks:['no charge and unchanged current quota','idempotent scheduling','manual expiry preserves next tier','isolated quote and namespace']}]);
}


// Complete the existing isolated downgrade journey with a new manual purchase and cancellation.
export async function paidRejoinProof(){
  const [p]=await db.get<{status:string;checks:string[];verifiedAt:string}>('qa_ff_paid_rejoin_proof_v1',['v1'],{consistent:true});
  return {status:p?.status||'pending',checks:p?.checks||[],total:4,verifiedAt:p?.verifiedAt||null,scope:'isolated-paid-rejoin',productionChanged:false,paidWritesEnabled:false};
}
export async function runPaidRejoinQA(){
  const table='qa_ff_paid_rejoin_proof_v1';
  if((await paidRejoinProof()).status==='passed')return;
  if((await paidDowngradeProof()).status!=='passed')throw Error('PAID_REJOIN_PREREQUISITE');
  const id='00000000-0000-4000-8000-000000008101',now=Date.parse('2027-01-01T10:00:00Z');
  const req=(n:number)=>'00000000-0000-4000-8000-'+String(8120+n).padStart(12,'0');
  const read=async()=>(await db.get<Member>(paidScope('memberships'),[id],{consistent:true}))[0];
  const purchase:Input={action:'purchase',tier:'BASIC',price:185,revision:2,requestId:req(0),method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:paidVersion,manualPayment:{channel:'terminal',reference:'QA-PAID-REJOIN-1'}};
  const a=await paidEngine.run(id,paidOwner,purchase,now,true),b=await paidEngine.run(id,paidOwner,purchase,now,true);
  if(a.outcome!=='approved'||a.charged!==false||b.id!==a.id)throw Error('PAID_REJOIN_REPLAY_FAILED');
  let m=await read();
  if(!m||m.tier!=='BASIC'||m.quota!==2||m.used!==0||m.paidTotal!==460||m.ledgerSeq!==2||m.pendingTier||m.purchaseMode!=='once'||m.renewalDate!=='2027-02-01')throw Error('PAID_REJOIN_BALANCE_FAILED');
  await paidEngine.run(id,id,{action:'cancelAtRenewal',requestId:req(1)},now);
  m=await read();
  if(m?.status!=='inactive'&&m?.nextJob)await paidEngine.run(id,'scheduler',{action:'tick',requestId:m.nextJob},Date.parse('2027-02-01T10:00:00Z'),true);
  m=await read();
  if(m?.status!=='inactive'||m.paidTotal!==460||m.ledgerSeq!==2||paidEngine.eligible(m,Date.parse('2027-02-01T10:00:00Z')))throw Error('PAID_REJOIN_CANCELLATION_FAILED');
  const entries=await db.get<Entry>(paidScope('test_billing_entries'),[id+':1',id+':2'],{consistent:true});
  if(!entries.every(e=>e?.mode==='paid'&&e.outcome==='approved')||entries.reduce((n,e)=>n+Math.round((e?.amount||0)*100),0)!==46000||(await db.get('memberships',[id],{consistent:true}))[0]||(await db.get(paidTable('memberships'),[id],{consistent:true}))[0])throw Error('PAID_REJOIN_LEDGER_ISOLATION_FAILED');
  await db.tx.add(table,[{id:'v1',status:'passed',verifiedAt:iso(Date.now()),checks:['manual renewal at downgraded tier','new quota and no automatic payment','cancellation at next renewal','ledger and production isolation']}]);
}

// Additional sealed rehearsal: the exact redemption implementation used by the current test UI.
const paidOpsTable='qa_ff_paid_ops_proof_v1';
const paidOpsNames=['purchase, redemption and exact replay','upgrade preserves used quota and payment reconciliation'];
const opsMember='00000000-0000-4000-8000-000000000704';
const opsReceipt=(n:number)=>'00000000-0000-4000-8000-'+String(740+n).padStart(12,'0');
const paidRedeem=createRedemptionEngine({table:paidScope,mode:'paid',account:paidEngine.account,eligible:paidEngine.eligible});
export async function paidOperationsProof(){
  const [p]=await db.get<QAState>(paidOpsTable,['v1'],{consistent:true});
  return {status:p?.status||'pending',passed:p?.results||[],total:paidOpsNames.length,verifiedAt:p?.updatedAt||null,scope:'isolated-paid-operations',productionChanged:false,paidWritesEnabled:false};
}
export async function runPaidOperationsQA(){
  const [old]=await db.get<QAState>(paidOpsTable,['v1'],{consistent:true});
  if(old?.status==='passed')return {statusCode:200};
  if(old?.status==='failed')throw Error('PAID_OPERATIONS_QA_FAILED phase='+old.phase);
  const state=old||{phase:0,status:'pending',results:[],revision:-1};
  const phase=state.phase;
  const save=async(status:string,results:string[],next:number)=>{
    const record={phase:next,status,results,revision:state.revision+1,updatedAt:iso(Date.now())};
    if(old)await db.transact([db.tx.update(paidOpsTable,[{id:'v1',record,if:{revision:state.revision}}],{patch:true})]);
    else await db.transact([db.tx.add(paidOpsTable,[{id:'v1',...record}])]);
  };
  const assert=(v:unknown)=>{if(!v)throw Error('Paid operations assertion '+phase);};
  const read=async()=>(await db.get<Member>(paidScope('memberships'),[opsMember],{consistent:true}))[0];
  const pay=(n:number,tier:Tier,price:number,revision:number,action='purchase')=>paidEngine.run(opsMember,paidOwner,{action,tier,price,revision,requestId:opsReceipt(n),method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:paidVersion,manualPayment:{channel:n===0?'cash':'terminal',reference:'QA-PAID-OPS-'+n}},paidAt,true);
  try{
    if(phase===0){
      if(!(await db.get(paidScope('test_pilot_participants'),[opsMember],{consistent:true}))[0])
        await db.tx.add(paidScope('test_pilot_participants'),[{id:opsMember,mode:'paid',status:'active',age:'adult',consentVersion:paidVersion,startAt:iso(paidAt),endAt:iso(paidAt+30*day)}]);
      await pay(0,'BASIC',185,-1);
      const x=await paidRedeem(opsMember,paidOwner,opsReceipt(1),false,paidAt);
      const y=await paidRedeem(opsMember,paidOwner,opsReceipt(1),false,paidAt);
      const m=await read();assert(x.remaining===1&&y.remaining===1&&m?.used===1&&m.revision===1&&m.paidTotal===185);
      try{await paidRedeem(opsMember,paidOwner,opsReceipt(1),true,paidAt);throw Error('Expected replay conflict');}
      catch(e){if(!(e instanceof RedemptionRule))throw e;}
    }else if(phase===1){
      await pay(2,'PLUS',90,1,'change');
      const m=await read();assert(m?.quota===3&&m.used===1&&m.paidTotal===275&&m.ledgerSeq===2);
      const entries=await db.get<Entry>(paidScope('test_billing_entries'),[opsMember+':1',opsMember+':2'],{consistent:true});
      assert(entries.every(e=>e?.mode==='paid'&&e.outcome==='approved')&&entries.reduce((sum,e)=>sum+Math.round((e?.amount||0)*100),0)===Math.round((m?.paidTotal||0)*100));
      const [live,receipt]=await Promise.all([db.get('memberships',[opsMember],{consistent:true}),db.get('redemption_receipts',[opsReceipt(1)],{consistent:true})]);
      assert(!live[0]&&!receipt[0]);
    }else throw Error('Unknown paid operations phase');
    const results=[...state.results,paidOpsNames[phase]];await save(phase+1===paidOpsNames.length?'passed':'running',results,phase+1);
    return {statusCode:200};
  }catch(e){if(!isAppDatabaseError(e))await save('failed',state.results,phase);throw e;}
}

// Separate synthetic fixture: never modifies the earlier QA proof or real customer records.
export async function paidRestorationProof(){
  const [p]=await db.get<{status:string;verifiedAt:string;checks:string[]}>( 'qa_ff_paid_restore_proof_v1',['v1'],{consistent:true});
  return {scope:'isolated-paid-restoration',status:p?.status||'pending',verifiedAt:p?.verifiedAt||null,checks:p?.checks||[],productionChanged:false,paidWritesEnabled:false};
}
export async function runPaidRestorationQA(){
  if((await paidRestorationProof()).status==='passed')return {statusCode:200};
  if((await paidOperationsProof()).status!=='passed')return {statusCode:200};
  const id='00000000-0000-4000-8000-000000000750';
  const rq=(n:number)=>'00000000-0000-4000-8000-'+String(760+n).padStart(12,'0');
  const memberTable=paidScope('memberships'),pTable=paidScope('test_pilot_participants');
  const [p]=await db.get(pTable,[id],{consistent:true});
  if(!p)await db.tx.add(pTable,[{id,mode:'paid',status:'active',age:'adult',consentVersion:paidVersion,startAt:iso(paidAt),endAt:iso(paidAt+30*day)}]);
  const restore=createPaidRestoration({table:paidScope,termsVersion:paidVersion,account:paidEngine.account,eligible:paidEngine.eligible});
  await paidEngine.run(id,paidOwner,{action:'purchase',tier:'BASIC',price:185,revision:-1,requestId:rq(0),method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:paidVersion,manualPayment:{channel:'cash',reference:'QA-PAID-RESTORE-V1'}},paidAt,true);
  const reason='synthetic restoration';
  await paidRedeem(id,paidOwner,rq(1),false,paidAt);
  const x=await restore(id,paidOwner,rq(2),reason,paidAt),y=await restore(id,paidOwner,rq(2),reason,paidAt);
  await paidRedeem(id,paidOwner,rq(3),false,paidAt);
  const blocked=await restore(id,paidOwner,rq(4),reason,paidAt);
  const [m]=await db.get<Member>(memberTable,[id],{consistent:true});
  if(x.outcome!=='restored'||x.remaining!==2||!('replayed' in y)||y.replayed!==true||blocked.outcome!=='restoreLimitReached'||blocked.applied!==false||m?.used!==1||m.restored!==1||m.paidTotal!==185||m.serviceValue!==100)throw Error('PAID_RESTORATION_QA_FAILED');
  const [live]=await db.get('memberships',[id],{consistent:true});
  if(live)throw Error('PAID_RESTORATION_NAMESPACE_FAILED');
  await db.tx.add('qa_ff_paid_restore_proof_v1',[{id:'v1',status:'passed',verifiedAt:iso(Date.now()),checks:['restoration and receipt replay','BASIC restoration limit','unchanged payment total and isolated namespace']}]);
  return {statusCode:200};
}


const currentPaidQA=(name:string)=>'qa_ff_paid_current_2027_'+name;
export async function runCurrentPaidBillingQA(){
  const table='qa_ff_current_paid_acceptance',key='billing-current-v1';
  if((await db.get<{status:string}>(table,[key],{consistent:true}))[0]?.status==='passed')return;
  const scope=currentPaidQA,terms='FF-QA-CURRENT-2027',now=Date.parse('2027-01-01T10:00:00Z');
  const member='00000000-0000-4000-8000-000000009101',owner='00000000-0000-4000-8000-000000009102';
  const rq=(n:number)=>'00000000-0000-4000-8000-'+String(9110+n).padStart(12,'0');
  const engine=createBillingEngine(scope,prices,terms,'paid');
  const redeem=createRedemptionEngine({table:scope,mode:'paid',account:engine.account,eligible:engine.eligible});
  if(!(await db.get(scope('test_pilot_participants'),[member],{consistent:true}))[0])
    await db.tx.add(scope('test_pilot_participants'),[{id:member,mode:'paid',status:'active',age:'adult',consentVersion:terms,startAt:iso(now),endAt:iso(now+90*day)}]);
  const buy:Input={action:'purchase',tier:'BASIC',price:185,revision:-1,requestId:rq(0),method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:terms,manualPayment:{channel:'cash',reference:'QA-PAID-CURRENT-BASIC'}};
  const x=await engine.run(member,owner,buy,now,true),y=await engine.run(member,owner,buy,now,true);
  if(x.outcome!=='approved'||x.charged!==false||y.id!==x.id)throw Error('CURRENT_QA_BILLING_PURCHASE');
  const r=await redeem(member,owner,rq(1),false,now),replay=await redeem(member,owner,rq(1),false,now);
  if(r.remaining!==1||replay.remaining!==1)throw Error('CURRENT_QA_BILLING_REDEEM');
  await engine.run(member,owner,{...buy,action:'change',tier:'PLUS',price:85,revision:1,requestId:rq(2),manualPayment:{channel:'terminal',reference:'QA-PAID-CURRENT-PLUS'}},now,true);
  const m=await engine.account(member,now);
  if(!m||m.quota!==3||m.used!==1||m.paidTotal!==270||m.ledgerSeq!==2||m.purchaseMode!=='once')throw Error('CURRENT_QA_BILLING_PLUS');
  const [live,test]=await Promise.all([db.get(paidTable('memberships'),[member],{consistent:true}),db.get('memberships',[member],{consistent:true})]);
  if(live[0]||test[0])throw Error('CURRENT_QA_BILLING_ISOLATION');
  const [ok]=await db.tx.add(table,[{id:key,status:'passed',verifiedAt:iso(Date.now()),checks:['BASIC 185 and exact replay','single redemption and replay','PLUS 270, upgrade difference 85 and preserved quota','manual only and namespace isolation'],productionChanged:false}]);
  if(!ok&&(await db.get<{status:string}>(table,[key],{consistent:true}))[0]?.status!=='passed')throw Error('CURRENT_QA_BILLING_PROOF');
}

export async function runBillingQA(){
  const [old]=await db.get<QAState>(qaStateTable,['v1'],{consistent:true});
  if(old?.status==='passed'||old?.status==='failed')return {statusCode:200};
  const state=old||{phase:0,status:'pending',results:[],revision:-1};
  const phase=state.phase;
  const save=async(status:string,results:string[],next:number)=>{
    const record={phase:next,status,results,revision:state.revision+1,updatedAt:new Date().toISOString()};
    if(old)await db.transact([db.tx.update(qaStateTable,[{id:'v1',record,if:{revision:state.revision}}],{patch:true})]);
    else await db.transact([db.tx.add(qaStateTable,[{id:'v1',...record}])]);
  };
  const read=async()=>{const [m]=await db.get<Member>(qaTable('memberships'),[qaId],{consistent:true});if(!m||m.mode!=='test')throw Error('QA membership missing');return m;};
  const assert=(ok:unknown)=>{if(!ok)throw Error('QA assertion failed at phase '+phase);};
  const act=(action:string,n:number,extra:Input={},now=qaStart,actor=qaId)=>qaEngine.run(qaId,actor,{...extra,action,requestId:qaReq(n)},now,actor!==qaId);
  try{
    if(phase===0){
      const input:Input={tier:'BASIC',method:'approved',purchaseMode:'recurring',terms:true,privacy:true,recurring:true,consentVersion:legacyConsentVersion,price:180,revision:-1};
      const first=await act('purchase',0,input),again=await act('purchase',0,input);const m=await read();
      assert(first.outcome==='approved'&&again.outcome==='approved'&&m.quota===2&&m.used===0&&m.paidTotal===180&&m.revision===0);
    }else if(phase===1){
      await act('change',1,{tier:'PLUS',method:'approved',price:80});
      await act('change',2,{tier:'BASIC'});
      const m=await read();assert(m.tier==='PLUS'&&m.pendingTier==='BASIC'&&m.quota===3&&m.paidTotal===260&&m.renewalDate==='2027-01-01');
    }else if(phase===2){
      await act('method',3,{method:'declined'});
      await qaEngine.run(qaId,'scheduler',{action:'tick',requestId:String(Date.parse('2026-12-31T22:00:00Z'))},qaDue,true);
      const m=await read();assert(m.status==='paymentPending'&&m.quota===3&&m.paidTotal===260&&m.pendingTier==='BASIC'&&!qaEngine.eligible(m,qaDue));
    }else if(phase===3){
      await act('retry',4,{method:'approved'},qaRecover);
      const m=await read();assert(m.status==='active'&&m.tier==='BASIC'&&m.quota===2&&m.used===0&&m.paidTotal===440&&m.renewalDate==='2027-02-01'&&!m.failedAt);
    }else if(phase===4){
      await act('refund',5,{payment:4,note:'isolated QA'},qaRecover);
      const [request]=await db.get<CustomerRequest>(qaTable('test_customer_requests'),[qaReq(5)],{consistent:true});
      assert(request?.mode==='test'&&request?.customerId===qaId);
      await qaEngine.run(qaId,qaOwner,{action:'review',requestId:qaReq(5),amount:50,decision:'approved'},qaRecover,false,request!);
      await qaEngine.run(qaId,qaOwner,{action:'review',requestId:qaReq(5),amount:50,decision:'approved'},qaRecover,false,request!);
      const m=await read();const [receipt]=await db.get<CustomerRequest>(qaTable('test_customer_requests'),[qaReq(5)],{consistent:true});
      assert(m.refundedTotal===50&&m.paidTotal===440&&receipt?.status==='approved');
    }else if(phase===5){
      await act('cancelAtRenewal',6,{},qaRecover);
      await qaEngine.run(qaId,'scheduler',{action:'tick',requestId:String(Date.parse('2027-01-31T22:00:00Z'))},qaEnd,true);
      const m=await read();assert(m.status==='inactive'&&m.paidTotal===440&&m.refundedTotal===50&&!qaEngine.eligible(m,qaEnd));
    }else throw Error('Invalid QA phase');
    const results=[...state.results,qaNames[phase]];
    await save(phase+1===qaNames.length?'passed':'running',results,phase+1);
    return {statusCode:200};
  }catch(err){
    // Preserve evidence and surface the failure in cron status; do not retry quota errors.
    if(!isAppDatabaseError(err))await save('failed',state.results,phase);
    throw err;
  }
}
