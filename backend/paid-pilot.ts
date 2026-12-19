import {appUrl} from './app-origin';
import {db,error,json,requireAuth,notifications} from '@appdeploy/sdk';
import type {RouterContext,RouterMiddleware,RouterRoutes} from '@appdeploy/sdk';
import {requireCurrentOwner} from './pilot-access';
import {createBillingEngine,Rule} from './billing';
import type {InitialPurchase,PriorPayment} from './initial-purchase';
import {createRedemptionEngine,RedemptionRule} from './redemption';
import {paidReleaseApproved,paidTable,paidTermsVersion,actualReference,paidLocked,accountingApproved,acceptanceApproved,firstPaidPilotStage,paidPilotCapacity,paidPilotTierAllowed} from './paid-release';
import {documentsApproved} from './app-consent-rules.js';
export {paidLocked} from './paid-release';
import {enrollPaidParticipant,listPaidParticipants,setPaidParticipantAccess,getPaidControl,setPaidControl} from './paid-participants';
import {paidBackupPlan,paidBackupPage} from './paid-backup';
import {createPaidRestoration} from './paid-restoration';
import {onboardingComplete} from './onboarding';
import {hasCurrentPaidConsent} from './app-consent';
import {approvedPaidParticipant,withinPilot,serviceAccess} from './paid-continuation.js';
import {ageConsentValid,ageConditions} from './privacy-guardian-rules.js';
import {renewalStage} from './renewal-policy.js';
import {withPaidMutation} from './paid-write-fence';
import {createPaidFlexEngine,FlexRule,noticeCandidates} from './flex';
const engine=createBillingEngine(paidTable,{BASIC:185,PLUS:270,VIP:360},paidTermsVersion,'paid');
export const paidBillingAccount=engine.account;
const flex=createPaidFlexEngine(engine.account,engine.currentPrices);
const redeem=createRedemptionEngine({table:paidTable,mode:'paid',account:engine.account,eligible:engine.eligible});
const restore=createPaidRestoration({table:paidTable,termsVersion:paidTermsVersion,account:engine.account,eligible:engine.eligible});
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const tier=(v:unknown):v is 'BASIC'|'PLUS'|'VIP'=>v==='BASIC'||v==='PLUS'||v==='VIP';

type Participant={mode:string;status:string;age:string;consentVersion:string;startAt:string;endAt:string;selectedTier?:string};
async function participantRecord(id:string){
  return (await db.get<Participant>(paidTable('test_pilot_participants'),[id],{consistent:true}))[0];
}
async function participant(id:string,p?:Participant|null){
  const record=p===undefined?await participantRecord(id):p,now=Date.now();
  if(!approvedPaidParticipant(record,paidTermsVersion,now))return false;
  if(withinPilot(record,now))return true;
  const [m,f]=await Promise.all([engine.account(id,now),flex.summary(id)]);
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
  return serviceAccess(record,paidTermsVersion,now,m,f.summary,today);
}
export async function paidCustomerAccess(ctx:RouterContext){if(!await participant(ctx.user!.userId))return error('נדרשת השתתפות מאושרת בפיילוט',403);const [p]=await db.get<Parameters<typeof onboardingComplete>[0] & {mode:string;revision:number}>(paidTable('test_customer_profiles'),[ctx.user!.userId],{consistent:true});if(!onboardingComplete(p,'paid'))return error('יש להשלים את פרטי החשבון תחילה',403);if(!await hasCurrentPaidConsent(ctx.user!.userId))return error('יש לאשר את תנאי השימוש ומדיניות הפרטיות',403);}
function validId(ctx:RouterContext){return uuid.test(ctx.params.id);}
const locked=paidLocked,customerAccess=paidCustomerAccess;
async function paidExistingCustomer(ctx:RouterContext){
  const [p]=await db.get<Participant>(paidTable('test_pilot_participants'),[ctx.user!.userId],{consistent:true});
  if(p?.mode!=='paid'||!ageConsentValid(p,paidTermsVersion))return error('נדרש חשבון מסחרי מאומת',403);
}
const owner=[requireAuth(),requireCurrentOwner,locked];
// Explicit business-rule failures are distinguishable from uncertain transport/database outcomes.
const respond=(handler:RouterMiddleware):RouterMiddleware=>async ctx=>{
  try{return await handler(ctx);}
  catch(e){if(e instanceof RedemptionRule)return json({error:e.message,code:e.code},e.status);if(e instanceof Rule||e instanceof FlexRule)return json({error:e.message,code:e.code},e.status);throw e;}
};
type PaidEntry={mode:string;memberId:string;seq:number;at:string;tier:string;action:string;amount:number;outcome:string;manualPayment?:{channel:string;reference:string};manualRefundReference?:string;linkedPayment?:number;priorPayment?:PriorPayment;collectedNow?:number};
const routes:RouterRoutes={
  'GET /api/paid-pilot/access':[requireAuth(),async ctx=>{
    // Locked state returns before touching the commercial namespace.
    if(!paidReleaseApproved())return json({mode:'paid',released:false,allowed:false});
    const [p]=await db.get<Participant>(paidTable('test_pilot_participants'),[ctx.user!.userId],{consistent:true});
    const known=p?.mode==='paid'&&ageConsentValid(p,paidTermsVersion);
    return json({mode:'paid',released:true,firstPaidPilotStage,allowed:known&&await participant(ctx.user!.userId,p),existing:known===true,endAt:known?p!.endAt:null,pilotEnded:known&&!withinPilot(p,Date.now()),suspended:known&&p!.status==='suspended',selectedTier:known&&tier(p?.selectedTier)?p!.selectedTier:null});
  }],
  'GET /api/admin/paid-pilot/status':[requireAuth(),requireCurrentOwner,()=>json({released:paidReleaseApproved(),mode:'paid',writesEnabled:paidReleaseApproved(),termsApproved:documentsApproved,accountingApproved,acceptanceApproved,termsVersion:paidTermsVersion,externalPaymentOnly:true,automaticCharges:false,namespace:'paid_pilot_v1_',firstPaidPilotStage,capacity:paidPilotCapacity,productionChanged:false})],
  'GET /api/paid-pilot/referrals/me':[requireAuth(),locked,customerAccess,respond(async ctx=>json(await engine.referralView(ctx.user!.userId,Date.now())))],
  'POST /api/paid-pilot/referrals/code':[requireAuth(),locked,customerAccess,respond(async ctx=>json(await engine.createReferralCode(ctx.user!.userId,(ctx.body as {code?:string}|null)?.code)))],
  'GET /api/paid-pilot/flex/catalog':[requireAuth(),locked,customerAccess,async()=>json(await flex.catalog())],
  'GET /api/paid-pilot/flex/notices':[requireAuth(),locked,customerAccess,async ctx=>json({mode:'paid',items:commercialFlexCandidates((await flex.summary(ctx.user!.userId)).summary,Date.now())})],
  'GET /api/paid-pilot/flex/me':[requireAuth(),locked,paidExistingCustomer,async ctx=>json(await flex.summary(ctx.user!.userId))],
  'GET /api/paid-pilot/flex/cancel-receipt':[requireAuth(),locked,paidExistingCustomer,async ctx=>uuid.test(ctx.query.requestId||'')?json(await flex.receipt(ctx.user!.userId,ctx.query.requestId)):error('אסמכתה לא תקינה',400)],
  'POST /api/paid-pilot/flex/cancel':[requireAuth(),locked,paidExistingCustomer,async ctx=>{
    const b=ctx.body as {requestId?:string}|null;
    if(!uuid.test(b?.requestId||''))return error('אסמכתה לא תקינה',400);
    return json(await flex.run(ctx.user!.userId,ctx.user!.userId,{requestId:b!.requestId,action:'cancelRequest'},true));
  }],
  'GET /api/admin/paid-pilot/flex/catalog':[...owner,async()=>json(await flex.catalog())],
  'GET /api/admin/paid-pilot/flex/ledger':[...owner,async ctx=>json(await flex.ledger(ctx.query.cursor))],
  'GET /api/admin/paid-pilot/flex/:id':[...owner,async ctx=>validId(ctx)?json(await flex.summary(ctx.params.id)):error('מזהה לא תקין',400)],
  'POST /api/admin/paid-pilot/flex/:id':[...owner,async ctx=>{
    if(!validId(ctx))return error('מזהה לא תקין',400);
    const b=ctx.body as Parameters<typeof flex.run>[2];
    if(firstPaidPilotStage&&b?.action==='purchase')return error('רכישת FLEX חסומה בשלב BASIC הראשון',403);
    if(b?.action==='purchase'&&!await hasCurrentPaidConsent(ctx.params.id))return error('לפני רכישה יש להשלים את אישור התנאים של הלקוח',403);
    return json(await flex.run(ctx.params.id,ctx.user!.userId,b));
  }],
  'GET /api/admin/paid-pilot/flex/:id/receipt':[...owner,async ctx=>validId(ctx)&&uuid.test(ctx.query.requestId||'')?json(await flex.receipt(ctx.params.id,ctx.query.requestId)):error('אסמכתה לא תקינה',400)],
  'GET /api/admin/paid-pilot/backup-plan':[requireAuth(),requireCurrentOwner,paidBackupPlan],
  'POST /api/admin/paid-pilot/backup-page':[...owner,paidBackupPage],
  'GET /api/admin/paid-pilot/participants':[...owner,listPaidParticipants],
  'POST /api/admin/paid-pilot/participants':[...owner,enrollPaidParticipant],
  'POST /api/admin/paid-pilot/participants/:id/access':[...owner,setPaidParticipantAccess],
  'GET /api/admin/paid-pilot/control':[...owner,getPaidControl],
  'POST /api/admin/paid-pilot/control':[...owner,setPaidControl],
  // All commercial reads remain sealed by the same explicit release gate.
  'GET /api/admin/paid-pilot/ledger':[...owner,async ctx=>{
    const page=await db.list<PaidEntry>(paidTable('test_billing_entries'),{limit:50,nextToken:ctx.query.cursor||undefined});
    const items=page.items.filter(e=>e.mode==='paid'&&((e.outcome==='approved'&&e.manualPayment)||(e.outcome==='refunded'&&e.manualRefundReference))).flatMap(e=>{const row={
      memberId:e.memberId,seq:e.seq,at:e.at,tier:e.tier,action:e.action,amountAgorot:Math.round(e.amount*100),signedAmountAgorot:Math.round(e.amount*100)*(e.outcome==='refunded'?-1:1),
      outcome:e.outcome,channel:e.manualPayment?.channel||'refund',reference:e.manualPayment?.reference||e.manualRefundReference,
      linkedPayment:e.linkedPayment??null,mode:'paid'
    };const current=Math.round((e.collectedNow??e.amount)*100);return e.priorPayment?[{...row,amountAgorot:current,signedAmountAgorot:current,part:'current'},{...row,amountAgorot:10000,signedAmountAgorot:10000,channel:e.priorPayment.channel,reference:e.priorPayment.reference,part:'prior'}]:[row];});
    return json({items,nextToken:page.nextToken||null,mode:'paid',accountingDocument:false,externalPaymentOnly:true});
  }],
  'GET /api/admin/paid-pilot/requests':[...owner,async ctx=>{
    const page=await db.list<{id:string;customerId:string;mode:string;kind:string;status:string;maximum?:number;suggested?:number;createdAt?:string;payment?:number}>(paidTable('test_customer_requests'),{limit:25,nextToken:ctx.query.cursor||undefined});
    const items=page.items.filter(r=>r.mode==='paid'&&['cancelImmediate','cancelAtRenewal','refund'].includes(r.kind)).map(r=>({id:r.id,customerId:r.customerId,kind:r.kind,status:r.status,maximumAgorot:Math.round((r.maximum||0)*100),suggestedAgorot:Math.round((r.suggested||0)*100),payment:r.payment??null,createdAt:r.createdAt??null}));
    return json({mode:'paid',items,nextToken:page.nextToken||null});
  }],
  'GET /api/admin/paid-pilot/:id/receipt':[...owner,async ctx=>{
    const requestId=ctx.query.requestId;
    if(!validId(ctx)||!uuid.test(requestId||''))return error('אסמכתה לא תקינה',400);
    const [r]=await db.get<{memberId:string;result:Record<string,unknown>}>(paidTable('test_billing_receipts'),[ctx.params.id+':'+requestId],{consistent:true});
    const verified=r?.memberId===ctx.params.id&&r.result?.id===requestId&&r.result?.mode==='paid'&&r.result?.externalPaymentRecorded===true;
    // Missing receipt does not disprove an in-flight commit; never approve another charge from absence.
    return json({mode:'paid',verified,state:verified?'recorded':'unresolved',result:verified?r!.result:null,absenceIsNotRejection:true});
  }],
  'GET /api/admin/paid-pilot/:id/quote':[...owner,async ctx=>{
    const t=ctx.query.tier;if(!validId(ctx)||!tier(t)||!paidPilotTierAllowed(t)||!approvedPaidParticipant(await participantRecord(ctx.params.id),paidTermsVersion,Date.now()))return error('משתתף או מסלול לא תקין',400);
    return json(await engine.manualQuote(ctx.params.id,t,Date.now()));
  }],
  'POST /api/admin/paid-pilot/:id/payment':[...owner,async ctx=>{
    const b=ctx.body as (InitialPurchase & {action?:string;tier?:unknown;requestId?:string;revision?:number;amountAgorot?:number;reference?:unknown;channel?:string;termsVersion?:string;received?:boolean;referralCode?:string})|null;
    if(!validId(ctx)||!b||!tier(b.tier)||!uuid.test(b.requestId||'')||!['purchase','change'].includes(b.action||'')||!Number.isSafeInteger(b.revision)||!Number.isSafeInteger(b.amountAgorot)||b.amountAgorot!<0||!actualReference(b.reference)||!['cash','terminal'].includes(b.channel||'')||b.received!==true||b.termsVersion!==paidTermsVersion)return error('נדרשים פרטי תשלום ואישור משתתף',400);
    if(!paidPilotTierAllowed(b.tier)||(firstPaidPilotStage&&b.action==='change'))return error('בשלב הראשון ניתן לאשר BASIC בלבד, ללא שינוי מסלול',403);
    if(b.referralCode!==undefined&&(b.action!=='purchase'||typeof b.referralCode!=='string'||!uuid.test(b.referralCode)))return error('קוד חבר לא תקין',400);
    const invited=await participantRecord(ctx.params.id);
    if(b.action==='purchase'&&invited?.selectedTier&&b.tier!==invited.selectedTier&&!await engine.account(ctx.params.id))return error('המסלול אינו תואם לבחירת הלקוח בהזמנה',409);
    if(!await hasCurrentPaidConsent(ctx.params.id))return error('לפני רכישה או שדרוג יש להשלים את אישור התנאים של הלקוח',403);
    const [profile]=await db.get<Parameters<typeof onboardingComplete>[0] & {mode:string;revision:number}>(paidTable('test_customer_profiles'),[ctx.params.id],{consistent:true});
    if(!onboardingComplete(profile,'paid'))return error('לפני רישום תשלום יש להשלים פרופיל מסחרי',403);
    return json(await engine.run(ctx.params.id,ctx.user!.userId,{action:b.action,tier:b.tier,requestId:b.requestId,revision:b.revision,price:b.amountAgorot!/100,method:'approved',purchaseMode:'once',terms:true,privacy:true,consentVersion:paidTermsVersion,manualPayment:{channel:b.channel as 'cash'|'terminal',reference:b.reference.toUpperCase()},...(b.referralCode?{referralCode:b.referralCode}:{}),...(b.initialCut!==undefined?{initialCut:b.initialCut}:{}),...(b.priorPayment!==undefined?{priorPayment:b.priorPayment}:{}),...(b.collectedNow!==undefined?{collectedNow:b.collectedNow}:{})},Date.now(),true));
  }],
  'GET /api/admin/paid-pilot/:id/member':[...owner,async ctx=>{
    if(!validId(ctx))return error('מזהה לא תקין',400);
    const m=await engine.account(ctx.params.id);
    return json({mode:'paid',summary:m?{tier:m.tier,status:m.status,quota:m.quota,used:m.used,penalty:m.penalty,remaining:engine.eligible(m)&&await participant(ctx.params.id)?m.quota-m.used-m.penalty:0,renewalDate:m.renewalDate,pendingTier:m.pendingTier??null,revision:m.revision}:null});
  }],
  'GET /api/admin/paid-pilot/:id/service-receipt':[...owner,async ctx=>{
    const requestId=ctx.query.requestId,kind=ctx.query.kind;
    if(!validId(ctx)||!uuid.test(requestId||'')||!['redeem','restore'].includes(kind||''))return error('אסמכתא לא תקינה',400);
    const [r]=await db.get<{mode:string;memberId:string;actorId:string;remaining?:number;result?:{mode:string;outcome:string;applied:boolean;remaining:number}}>(paidTable(kind==='redeem'?'redemption_receipts':'policy_receipts'),[requestId],{consistent:true});
    if(!r)return json({mode:'paid',verified:false,absenceIsNotRejection:true});
    if(r.mode!=='paid'||r.memberId!==ctx.params.id||r.actorId!==ctx.user!.userId)return error('אסמכתא לא תואמת',409);
    const result=kind==='redeem'?{mode:'paid',outcome:'redeemed',applied:true,remaining:r.remaining}:r.result;
    if(result?.mode!=='paid'||!Number.isSafeInteger(result.remaining))return error('אסמכתא לא תקינה',409);
    return json({mode:'paid',verified:true,result});
  }],
  'POST /api/admin/paid-pilot/:id/restore':[...owner,async ctx=>{
    const b=ctx.body as {requestId?:string;reason?:string}|null;
    if(!validId(ctx)||!uuid.test(b?.requestId||'')||typeof b?.reason!=='string')return error('פרטי החזרה לא תקינים',400);
    return json(await restore(ctx.params.id,ctx.user!.userId,b.requestId!,b.reason));
  }],
  'POST /api/admin/paid-pilot/:id/redeem':[...owner,async ctx=>{
    const b=ctx.body as {requestId?:string}|null;if(!validId(ctx)||!uuid.test(b?.requestId||''))return error('פרטי מימוש לא תקינים',400);
    return json(await redeem(ctx.params.id,ctx.user!.userId,b!.requestId!,false));
  }],
  'GET /api/paid-pilot/me':[requireAuth(),locked,customerAccess,async ctx=>{
    const m=await engine.account(ctx.user!.userId);return json({mode:'paid',summary:m?{tier:m.tier,status:m.status,quota:m.quota,used:m.used,penalty:m.penalty,remaining:engine.eligible(m)?m.quota-m.used-m.penalty:0,renewalDate:m.renewalDate,pendingTier:m.pendingTier??null,revision:m.revision,automaticRenewal:false,cancelAtRenewal:!!m.cancelAtRenewal}:null});
  }],
  'GET /api/paid-pilot/statement':[requireAuth(),locked,paidExistingCustomer,async ctx=>{
    const s=await engine.statement(ctx.user!.userId,ctx.query.before);
    return json({mode:'paid',next:s.next,requests:s.requests,entries:s.entries.flatMap(e=>e?[{
      seq:e.seq,at:e.at,tier:e.tier,action:e.action,outcome:e.outcome,amount:e.amount,
      refundableAgorot:e.outcome==='approved'?Math.max(0,Math.round((e.amount-(e.refunded||0))*100)):0
    }]:[])});
  }],
  'POST /api/paid-pilot/downgrade':[requireAuth(),locked,customerAccess,async ctx=>{
    const b=ctx.body as {requestId?:string;tier?:unknown;revision?:number}|null;
    if(!b||!uuid.test(b.requestId||'')||!tier(b.tier)||!Number.isSafeInteger(b.revision))return error('פרטי שינוי מסלול אינם תקינים',400);
    if(firstPaidPilotStage)return error('שינוי מסלול חסום בשלב BASIC הראשון',403);
    const id=ctx.user!.userId;
    return json(await engine.run(id,id,{action:'downgrade',tier:b.tier,revision:b.revision,requestId:b.requestId}));
  }],
  'POST /api/paid-pilot/request':[requireAuth(),locked,paidExistingCustomer,async ctx=>{
    const b=ctx.body as {requestId?:string;action?:string;payment?:number;note?:string}|null;
    if(!b||!uuid.test(b.requestId||'')||!['cancelImmediate','cancelAtRenewal','refund'].includes(b.action||'')||(b.payment!==undefined&&(!Number.isSafeInteger(b.payment)||b.payment<1))||(b.note!==undefined&&(typeof b.note!=='string'||b.note.length>500)))return error('בקשה לא תקינה',400);
    return json(await engine.run(ctx.user!.userId,ctx.user!.userId,{requestId:b.requestId,action:b.action,payment:b.payment,note:b.note}));
  }],
  'POST /api/admin/paid-pilot/refund/:id':[...owner,async ctx=>{
    const b=ctx.body as {amountAgorot?:number;reference?:unknown;decision?:string;note?:string;returned?:boolean}|null;
    if(!validId(ctx)||!b||!Number.isSafeInteger(b.amountAgorot)||b.amountAgorot!<0||!['approved','declined'].includes(b.decision||'')||(b.decision==='approved'&&b.amountAgorot!>0&&(!actualReference(b.reference)||b.returned!==true))||(b.note!==undefined&&(typeof b.note!=='string'||b.note.length>500)))return error('פרטי החזר לא תקינים',400);
    const [r]=await db.get<{customerId:string;kind:string;status:string;revision:number;mode:string;payment?:number}>(paidTable('test_customer_requests'),[ctx.params.id],{consistent:true});
    if(!r||r.mode!=='paid'||!['cancelImmediate','refund'].includes(r.kind))return error('בקשת החזר לא נמצאה',404);
    return json(await engine.run(r.customerId,ctx.user!.userId,{action:'review',requestId:ctx.params.id,amount:b.amountAgorot!/100,decision:b.decision,note:b.note,manualRefundReference:typeof b.reference==='string'?b.reference.toUpperCase():undefined},Date.now(),false,r));
  }],
};

// Use the existing bounded pilot roster and private paid notice ledger. No
// payment operation is performed by this reminder job. Claim before send;
// a transport uncertainty is never retried automatically.
export async function paidRenewalCycle(now:number){
  if(!paidReleaseApproved()||paidTermsVersion.startsWith('UNAPPROVED'))return;
  const [seats]=await db.get<{ends:Record<string,string>}>(paidTable('test_pilot_seats'),['active'],{consistent:true});
  const ids=Object.keys(seats?.ends||{});
  if(ids.length>15||ids.some(id=>!uuid.test(id)))throw Error('Invalid paid renewal roster');
  let cursor:string|undefined,latest='',services:Record<string,unknown>={};
  const scannedTokens=new Set<string>();let scannedPages=0;
  do{
    const page=await db.list<{mode:string;kind:string;status:string;publishedAt:string;renewal7d?:boolean;renewal1d?:boolean}>(paidTable('test_business_drafts'),{limit:50,nextToken:cursor});
    for(const d of page.items)if(d.mode==='paid'&&d.kind==='serviceConfig'&&d.status==='published'&&d.publishedAt>latest){latest=d.publishedAt;services=d;}
    cursor=page.nextToken;scannedPages++;
    if(cursor){if(scannedTokens.has(cursor))throw Error('PAID_RENEWAL_REPEATED_CURSOR');scannedTokens.add(cursor);}
  }while(cursor);
  console.info('FARBER_PAID_RENEWAL_SCAN',scannedPages,ids.length);
  const ledger=paidTable('test_flex_notices'),prefs=paidTable('test_flex_notice_preferences');
  for(const id of ids){
    const p=await participantRecord(id);
    if(!approvedPaidParticipant(p,paidTermsVersion,now)||!await hasCurrentPaidConsent(id))continue;
    const member=await engine.account(id,now),candidate=renewalStage(member,now,services);
    if(!candidate)continue;
    const [pref]=await db.get<{mode:string;enabled:boolean}>(prefs,[id],{consistent:true});
    if(pref?.mode!=='paid'||pref.enabled!==true)continue;
    const key=id+':'+candidate.key;
    if((await db.get(ledger,[key],{consistent:true}))[0])continue;
    await withPaidMutation(async()=>{
    const createdAt=new Date(now).toISOString();
    const [claimed]=await db.tx.add(ledger,[{id:key,mode:'paid',kind:'membership-renewal',customerId:id,key:candidate.key,renewalDate:candidate.date,state:'claimed',createdAt}]);
    if(!claimed)return;
    let state='unresolved';
    try{
      const [currentPref]=await db.get<{mode:string;enabled:boolean}>(prefs,[id],{consistent:true});
      const current=await participantRecord(id),actualNow=Date.now(),m=await engine.account(id,actualNow),fresh=renewalStage(m,actualNow,services);
      if(!paidReleaseApproved()||!approvedPaidParticipant(current,paidTermsVersion,actualNow)||!await hasCurrentPaidConsent(id)||currentPref?.mode!=='paid'||currentPref.enabled!==true||fresh?.key!==candidate.key||fresh?.date!==candidate.date)state='not-requested';
      else{
        const r=await notifications.send({userIds:[id],notification:{title:'FARBER FAMILY',body:'ממתינה לך תזכורת בנוגע למועד החברות במועדון.',url:appUrl('/?ff_notice=1#ff-notifications')},data:{kind:'paid-renewal',target:id,key:candidate.key},ttlSeconds:600});
        state=r.sent>0?'sent':'not-delivered';
      }
    }catch{/* Preserve uncertainty, never resend the same milestone. */}
    await db.tx.update(ledger,[{id:key,record:{state},if:{mode:'paid',state:'claimed',createdAt}}],{patch:true});
    });
  }
}


const jerusalemDate=(now:number)=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;};
function commercialFlexCandidates(v:Awaited<ReturnType<typeof flex.summary>>['summary'],now:number){
  return v?noticeCandidates(v,jerusalemDate(now)).map(n=>({...n,key:'flex:'+n.key,title:'FARBER FLEX',body:n.body.replace('כרטיסיית הבדיקה','הכרטיסייה')})):[];
}
// Reuse the existing bounded FLEX seat index; no broadcast or automatic charge.
export async function paidFlexNoticeCycle(){
  if(!paidReleaseApproved())return;
  const [seats]=await db.get<{ids:string[]}>(paidTable('test_flex_control'),['seats'],{consistent:true});
  const ids=seats?.ids||[];if(!Array.isArray(ids)||ids.length>3||new Set(ids).size!==ids.length||ids.some(id=>!uuid.test(id)))throw Error('INVALID_PAID_FLEX_NOTICE_ROSTER');
  const ledger=paidTable('test_flex_notices'),prefs=paidTable('test_flex_notice_preferences'),started=Date.now();
  for(const id of ids){
    if(Date.now()-started>8000)break;
    const now=Date.now(),p=await participantRecord(id);
    if(!approvedPaidParticipant(p,paidTermsVersion,now)||!await hasCurrentPaidConsent(id))continue;
    const [pref]=await db.get<{mode:string;enabled:boolean}>(prefs,[id],{consistent:true});
    if(pref?.mode!=='paid'||pref.enabled!==true)continue;
    const v=(await flex.summary(id)).summary,candidates=commercialFlexCandidates(v,now);
    if(!candidates.length)continue;
    const rows=await db.get(ledger,candidates.map(n=>id+':'+n.key),{consistent:true});
    const candidate=candidates.find((_,i)=>!rows[i]);if(!candidate)continue;
    await withPaidMutation(async()=>{
      const key=id+':'+candidate.key,createdAt=new Date().toISOString();
      if(!(await db.tx.add(ledger,[{id:key,mode:'paid',kind:'flex-service',customerId:id,key:candidate.key,state:'claimed',createdAt}]))[0])return;
      let state='unresolved';
      try{
        const [latest]=await db.get<{mode:string;enabled:boolean}>(prefs,[id],{consistent:true});
        const actualNow=Date.now(),current=await participantRecord(id),fresh=(await flex.summary(id)).summary;
        if(!paidReleaseApproved()||!approvedPaidParticipant(current,paidTermsVersion,actualNow)||!await hasCurrentPaidConsent(id)||latest?.mode!=='paid'||latest.enabled!==true||!commercialFlexCandidates(fresh,actualNow).some(n=>n.key===candidate.key))state='not-requested';
        else{
          const r=await notifications.send({userIds:[id],notification:{title:'FARBER FAMILY',body:'ממתין לך עדכון לגבי הכרטיסייה במועדון.',url:appUrl('/?ff_notice=1#ff-notifications')},data:{kind:'paid-flex-service',target:id,key:candidate.key},ttlSeconds:600});
          state=r.sent>0?'sent':'not-delivered';
        }
      }catch{/* An uncertain send is not repeated. */}
      await db.tx.update(ledger,[{id:key,record:{state},if:{mode:'paid',state:'claimed',createdAt}}],{patch:true});
    });
  }
}

export const paidPilotRoutes:RouterRoutes=Object.fromEntries(Object.entries(routes).map(([path,chain])=>[path,chain.map((handler,i)=>i===chain.length-1?respond(handler):handler)]));
