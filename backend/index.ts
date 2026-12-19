import {appUrl} from './app-origin';
import { enroll, pilotAccess, requirePilot, requireCurrentOwner, changeParticipantAccess } from './pilot-access';
import {lifetimeRewarded} from './referrals';
import {getPilotRoster,savePilotRoster} from './pilot-roster';
import {vaultMeta,vaultRead,vaultSave,vaultClear,verifyVaultFixture,vaultFixtureProof} from './calmark-vault';
import {runReleasePreflight} from './release-preflight';
import {paidReleaseApproved,paidTable} from './paid-release';
import {testRouteRequiresOwner,releaseIsolationProof} from './release-isolation.js';
import {sameRequest,occurrenceStatus,updateOccurrence,manualCalendarProof} from './manual-calendar.js';
import {acceptanceAudit} from './acceptance-audit';
import {acceptanceRulesProof} from './acceptance-rules.js';
import {paidPilotRoutes,paidBillingAccount,paidLocked,paidCustomerAccess,paidRenewalCycle,paidFlexNoticeCycle} from './paid-pilot';
import {paidPersonalNoticeRoutes} from './paid-personal-notices';
import {invitationRoutes} from './paid-invitations';
import {onboardingRoutes} from './onboarding';
import {paidPrivacyRoutes} from './paid-privacy';
import {rehearsalRoutes} from './commercial-rehearsal';
import {rehearsalProof} from './rehearsal-rules.js';
import {recoveryRoutes,paidDailyRecoveryCycle,recoveryManifestProof} from './paid-recovery';
import {withPaidMutation} from './paid-write-fence';
import {firstPaymentRulesProof} from './first-payment-rules.js';
export {paidDailyRecoveryCycle};
import {requireAppConsent,consentRequired} from './app-consent';
import {flexActiveAt,flexRoutes,flexProof,flexIntegrationProof,runFlexIntegrationQA,flexNoticeCycle,flexExtraProof,flexBackupFixture,flexBackupProof,paidFlexIntegrationProof,runPaidFlexIntegrationQA,paidFlexGiftCycleProof,runPaidFlexGiftCycleQA,runCurrentPaidFlexQA} from './flex';
import {verifyPaidBackupFixture,verifyCurrentPaidBackupQA} from './paid-backup';
import { account, readAccount, billingRoutes, calendar, currentPrices, customerAction, eligible, managerAction, processSchedule, requestReview, savings, billingQAProof, runBillingQA, createBillingEngine, manualQAProof, runManualQA, runManualRedemptionQA, manualRedemptionProof, paidIsolationProof, runPaidIsolationQA, paidOperationsProof, runPaidOperationsQA, paidRestorationProof, runPaidRestorationQA, runPaidDowngradeQA, paidDowngradeProof, paidRejoinProof, runPaidRejoinQA, runCurrentPaidBillingQA } from './billing';
import {createRedemptionEngine,RedemptionRule} from './redemption';
const redeemTestMember=createRedemptionEngine({table:name=>name,mode:'test',account,eligible});
import { router, json, error, db, storage, requireAuth, isAppDatabaseError, notifications } from '@appdeploy/sdk';
import type {RouterRoutes,RouterContext} from '@appdeploy/sdk';

async function membershipSummary(m:Awaited<ReturnType<typeof readAccount>>) {
  if(!m)return json({summary:null,mode:'test'});
  const visits=effectiveVisits(m.history||[]);
  const available=eligible(m);
  const catalog=await currentPrices(Date.now());
  return json({summary:{tier:m.tier,quota:m.quota,used:m.used,penalty:m.penalty,remaining:available?Math.max(0,m.quota-m.used-m.penalty):0,
    status:m.status||'active',pendingTier:m.pendingTier||null,giftRemaining:available?m.giftRemaining||0:0,
    renewalDate:m.renewalDate||null,freezeDays:m.freezeDays||0,frozen:m.frozenToday,revision:m.revision,
    benefitsAvailable:available,failedAt:m.failedAt||null,purchaseMode:m.purchaseMode||'once',cancelAtRenewal:!!m.cancelAtRenewal,
    method:m.method||'approved',manualPilot:!!m.manualPilot,trackingSince:m.trackingSince||null,lastCharge:m.lastCharge||null,
    lastVisit:visits[0]?.at||null,visits,redemptionHistory:(m.history||[]).filter(e=>['redeem','giftRedeem','extraRedeem','restored','deducted'].includes(e.action)).map(e=>({at:e.at,action:e.action,remaining:e.remaining})),plannedFullUsageSavings:m.quota*100-catalog[m.tier],
    actualSavings:savings(m)},mode:'test'});
}

function effectiveVisits(history: {action:string;at:string;remaining?:unknown;restorationType?:unknown;outcome?:unknown}[],now=Date.now()){
  const visits=[];let reversed=0;
  // History is stored newest first. A redemption reversal cancels the latest
  // ordinary redemption, not a gift, extra visit or cancellation penalty.
  for(const e of history){
    const at=Date.parse(e.at);if(!Number.isFinite(at)||at>now)continue;
    if(e.action==='restored'&&e.restorationType==='redemption'){reversed++;continue;}
    if(['purchase','renew'].includes(e.action)&&e.outcome==='approved'){reversed=0;continue;}
    if(e.action==='redeem'&&reversed>0){reversed--;continue;}
    if(['redeem','giftRedeem','extraRedeem'].includes(e.action))visits.push({at:e.at,remaining:e.remaining});
  }
  return visits;
}
const serviceKeys=['haircut','soldier','scissors','beardService','haircutBeard'] as const;
const defaultServiceConfig={haircut:100,soldier:80,scissors:120,beardService:50,haircutBeard:130,bookingLink:'https://calmark.io/p/KBpyX',renewal7d:true,renewal1d:true,appointment24h:true,appointment2h:true};
function validBookingLink(value:unknown){if(typeof value!=='string'||value.length>250)return false;try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='calmark.io'&&!u.username&&!u.password&&!u.port&&/^\/p\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)&&!u.search&&!u.hash;}catch{return false;}}
function serviceConfig(d:Record<string,unknown>){const out:Record<string,unknown>={};for(const k of Object.keys(defaultServiceConfig))out[k]=d[k]??defaultServiceConfig[k as keyof typeof defaultServiceConfig];return out;}
const backupCollections=['memberships','test_customer_profiles','test_customer_notes','redemption_receipts','lifecycle_receipts','policy_receipts','test_preferences','test_business_drafts','test_absences','test_pilot_participants','test_pilot_feedback','test_pilot_control','test_customer_requests','test_fixed_requests','test_appointment_changes','test_consent_receipts','test_billing_entries','test_billing_receipts','test_billing_schedule','test_billing_clock','test_billing_requests','test_billing_failures','test_pilot_seats','test_appointment_index','test_privacy_index','test_referral_wallets','test_referral_codes','test_referral_awards','test_notice_reads','test_flex_accounts','test_flex_receipts','test_flex_control','test_flex_notice_preferences','test_flex_notices'];
type AppointmentIndex={revision:number;items:{kind:'fixed'|'change';id:string}[]};
type FixedEvent={action:string;occurrenceAt:string;proposedAt?:string};
type ManualCheck={originalAt:string;at:string;confirmed:boolean;verifiedAt:string;actorId:string};
type FixedSeries={firstAt?:string;weeks?:number;status:string;events?:FixedEvent[];noShows?:number;decidedAt?:string;manualChecks?:ManualCheck[]};
function fixedPolicy(r:FixedSeries,m:{fixedInvalidBefore?:string;fixedHoldStart?:string|null;fixedHoldUntil?:string|null}|null,now=Date.now()){
  if(r.status!=='approved'||!r.decidedAt||!m)return {...r,holdUntil:null};
  if(m.fixedInvalidBefore&&r.decidedAt<=m.fixedInvalidBefore)return {...r,status:'cancelledMembership',holdUntil:null};
  if(m.fixedHoldStart&&m.fixedHoldUntil&&r.decidedAt<=m.fixedHoldStart)
    return {...r,status:Date.parse(m.fixedHoldUntil)>now?'holding':'cancelledMembership',holdUntil:m.fixedHoldUntil};
  return {...r,holdUntil:null};
}
const localParts=(t:number)=>Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(t)).map(p=>[p.type,p.value]));
const localStamp=(t:number)=>{const p=localParts(t);return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);};
function fixedOccurrences(r:FixedSeries,now=Date.now()){
  if(r.status!=='approved'||!r.firstAt||![1,2,3,4].includes(r.weeks||0))return [];
  const first=Date.parse(r.firstAt);if(!Number.isFinite(first))return [];
  const day=86400000,step=r.weeks!*7*day,start=localStamp(first),end=now+90*day;
  const events=r.events||[],list:{originalAt:string;at:string;moved:boolean}[]=[];
  const initial=Math.max(0,Math.floor((localStamp(now)-start)/step)-1);
  for(let i=initial;i<=initial+16;i++){
    const target=start+i*step;
    let instant=target;
    for(let k=0;k<4;k++){const delta=target-localStamp(instant);if(!delta)break;instant+=delta;}
    if(localStamp(instant)!==target)continue;
    if(instant>end+day)break;
    const originalAt=new Date(instant).toISOString(),event=events.find(e=>Date.parse(e.occurrenceAt)===instant);
    if(event&&event.action!=='reschedule')continue;
    const effective=event?.proposedAt||originalAt,at=Date.parse(effective);
    if(at>=now&&at<=end&&!events.some(e=>e.action==='noShow'&&e.occurrenceAt===effective))list.push({originalAt,at:new Date(at).toISOString(),moved:!!event});
  }
  for(const e of events)if(e.action==='reschedule'&&e.proposedAt&&Date.parse(e.proposedAt)>=now&&Date.parse(e.proposedAt)<=end&&!list.some(x=>x.originalAt===e.occurrenceAt)&&!events.some(x=>x.action==='noShow'&&x.occurrenceAt===e.proposedAt))list.push({originalAt:e.occurrenceAt,at:e.proposedAt,moved:true});
  return list.sort((a,b)=>a.at.localeCompare(b.at));
}
type AppointmentGuard={mode:string;kind:string;customerId:string;requestId:string;revision:number};
async function appointmentIndexWrite(customerId:string,kind:'fixed'|'change',id:string,scope:(name:string)=>string=(name=>name),signature?:Record<string,unknown>,recordMode:'test'|'paid'='test'){
  const indexTable=scope('test_appointment_index'),requestTable=scope(kind==='fixed'?'test_fixed_requests':'test_appointment_changes');
  const [old]=await db.get<AppointmentIndex>(indexTable,[customerId],{consistent:true});
  const guardOps:ReturnType<typeof db.tx.add|typeof db.tx.update>[]=[];
  if(signature){
    // Stable semantic key lives in the existing backed-up index collection.
    // It is never accepted from the client. The guard, request and index commit atomically.
    const keyInput=JSON.stringify([customerId,kind,kind==='fixed'?[signature.firstAt,signature.weeks]:[signature.action,signature.appointmentAt,signature.proposedAt??null]]);
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(keyInput)));
    const key='dedup-v1-'+Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('');
    const [guard]=await db.get<AppointmentGuard>(indexTable,[key],{consistent:true});
    if(guard){
      if(guard.mode!==recordMode||guard.kind!==kind||guard.customerId!==customerId||!Number.isSafeInteger(guard.revision))throw Error('Appointment guard invalid');
      const [record]=await db.get<{mode:string;customerId:string;status:string}>(requestTable,[guard.requestId],{consistent:true});
      if(!record||record.mode!==recordMode||record.customerId!==customerId)throw Error('Appointment guard target unresolved');
      if(sameRequest(kind,record,signature,customerId,recordMode))return {duplicate:{id:guard.requestId,status:record.status}};
      guardOps.push(db.tx.update(indexTable,[{id:key,record:{requestId:id,revision:guard.revision+1},if:{revision:guard.revision,requestId:guard.requestId}}],{patch:true}));
    }else{
      // Backward-compatible check for old requests made before semantic keys existed.
      const refs=(old?.items||[]).filter(r=>r.kind===kind&&r.id!==id).slice(0,100);
      for(let start=0;start<refs.length;start+=10){
        const batch=refs.slice(start,start+10);
        const rows=await db.get<{mode:string;customerId:string;status:string}>(requestTable,batch.map(r=>r.id),{consistent:true});
        const match=rows.findIndex(row=>sameRequest(kind,row,signature,customerId,recordMode));
        if(match>=0)return {duplicate:{id:batch[match].id,status:rows[match]!.status}};
      }
      guardOps.push(db.tx.add(indexTable,[{id:key,mode:recordMode,kind,customerId,requestId:id,revision:0}]));
    }
  }
  const items=[{kind,id},...(old?.items||[]).filter(x=>x.id!==id||x.kind!==kind)].slice(0,100);
  const indexOp=old?db.tx.update(indexTable,[{id:customerId,record:{items,revision:old.revision+1},if:{revision:old.revision}}],{patch:true}):db.tx.add(indexTable,[{id:customerId,items,revision:0}]);
  return {ops:[indexOp,...guardOps]};
}
type PublishedAbsence={mode:string;status:string;startDate:string;endDate:string;kind:string};
async function publishedAbsences(scope:(name:string)=>string,recordMode:'test'|'paid'='test'){
  const rows:PublishedAbsence[]=[];let cursor:string|undefined;
  for(let i=0;i<20;i++){
    const p=await db.list<PublishedAbsence>(scope('test_absences'),{limit:50,nextToken:cursor});
    rows.push(...p.items.filter(x=>x.mode===recordMode&&x.status==='published'));
    cursor=p.nextToken;if(!cursor)return rows;
  }
  throw Error('Absence scan incomplete');
}
function blockedOccurrence(at:string,rows:PublishedAbsence[]){
  const p=localParts(Date.parse(at)),day=p.year+'-'+p.month+'-'+p.day;
  return rows.some(r=>r.startDate<=day&&r.endDate>=day);
}
// Same handlers for the normal app and an internal, explicitly isolated QA namespace.
function operationsRoutes(scope:(name:string)=>string=(name=>name),clock:()=>number=Date.now,scopedAccount:(id:string)=>ReturnType<typeof account>=account,recordMode:'test'|'paid'='test'):RouterRoutes{
  return {
  'POST /api/fixed-requests': [
    requireAuth(), requirePilot,
    async (ctx) => {
      const b = ctx.body as { requestId?: string; weeks?: number; firstAt?: string } | null;
      if (!b || typeof b.requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.requestId) ||
          ![1,2,3,4].includes(b.weeks || 0) || typeof b.firstAt !== 'string') return error('Invalid request',400);
      const first = Date.parse(b.firstAt);
      if(!Number.isFinite(first))return error('מועד לא תקין',400);
      const firstAt=new Date(first).toISOString();
      const lookup=async()=>(await db.get<{customerId:string;mode:string;weeks:number;firstAt:string;status:string}>(scope('test_fixed_requests'),[b.requestId!],{consistent:true}))[0];
      const replay=async()=>{
        const r=await lookup();
        if(!r)return null;
        if(r.mode!==recordMode||r.customerId!==ctx.user!.userId||r.weeks!==b.weeks||r.firstAt!==firstAt)return error('האסמכתא אינה מתאימה לבקשה',409);
        return json({id:b.requestId,status:r.status,replayed:true,mode:recordMode});
      };
      const existing=await replay();if(existing)return existing;
      if (first <= clock() || first > clock()+90*86400000) return error('המועד צריך להיות בטווח 90 יום',400);
      try{
        const index=await appointmentIndexWrite(ctx.user!.userId,'fixed',b.requestId,scope,{weeks:b.weeks,firstAt},recordMode);
        if(index.duplicate)return json({id:index.duplicate.id,status:index.duplicate.status,duplicate:true,requestedId:b.requestId,mode:recordMode});
        await db.transact([db.tx.add(scope('test_fixed_requests'),[{id:b.requestId,customerId:ctx.user!.userId,weeks:b.weeks,firstAt,status:'pending',revision:0,mode:recordMode}]),...index.ops!]);
        return json({id:b.requestId,status:'pending',mode:recordMode},201);
      }catch(e){const saved=await replay();if(saved)return saved;throw e;}
    },
  ],
  'POST /api/admin/fixed-requests/:id/decision': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      const b = ctx.body as { decision?: string } | null;
      if (!b || !['approved','rejected'].includes(b.decision || '')) return error('Invalid decision',400);
      const id = ctx.params.id;
      const [r] = await db.get<{status:string;revision:number;firstAt:string;weeks:number;mode:string}>(scope('test_fixed_requests'),[id],{consistent:true});
      if (!r || r.mode!==recordMode || r.status !== 'pending') return error('Pending request required',409);
      if (b.decision === 'approved' && Date.parse(r.firstAt) <= clock()) return error('Requested time has passed',409);
      if(b.decision==='approved'&&blockedOccurrence(r.firstAt,await publishedAbsences(scope,recordMode)))return error('המועד הראשון נמצא ביום היעדרות שפורסם',409);
      // Approval is an internal test decision, not a confirmed calendar reservation.
      await db.transact([db.tx.update(scope('test_fixed_requests'),[{id,record:{status:b.decision,revision:r.revision+1,decidedAt:new Date(clock()).toISOString(),externalBooking:false},if:{revision:r.revision}}],{patch:true})]);
      return json({status:b.decision,externalBooking:false,mode:recordMode});
    },
  ],
  'GET /api/appointment-requests': [
    requireAuth(),
    async(ctx)=>{
      const customerId=ctx.user!.userId;
      const [index]=await db.get<AppointmentIndex>(scope('test_appointment_index'),[customerId],{consistent:true});
      const offset=Number(ctx.query.offset||0);
      if(!Number.isInteger(offset)||offset<0||offset>100)return error('עמוד לא תקין',400);
      const refs=(index?.items||[]).slice(offset,offset+10);
      const member=await scopedAccount(customerId);
      const absenceRows=refs.some(ref=>ref.kind==='fixed')?await publishedAbsences(scope,recordMode):[];
      type R={customerId:string;mode:string;status:string;firstAt?:string;weeks?:number;action?:string;appointmentAt?:string;proposedAt?:string|null;events?:FixedEvent[];noShows?:number;decidedAt?:string;manualChecks?:ManualCheck[]};
      const items=await Promise.all(refs.map(async ref=>{
        const [r]=await db.get<R>(ref.kind==='fixed'?scope('test_fixed_requests'):scope('test_appointment_changes'),[ref.id],{consistent:true});
        if(!r||r.mode!==recordMode||r.customerId!==customerId)return null;
        const effective=ref.kind==='fixed'?fixedPolicy(r,member,clock()):{...r,holdUntil:null};
        return {id:ref.id,kind:ref.kind,status:effective.status,firstAt:r.firstAt,weeks:r.weeks,action:r.action,appointmentAt:r.appointmentAt,proposedAt:r.proposedAt,externalBooking:false,...(ref.kind==='fixed'?{occurrences:fixedOccurrences(effective,clock()).map(o=>({...o,...occurrenceStatus(o,r.manualChecks,blockedOccurrence(o.at,absenceRows))})),noShows:r.noShows||0,holdUntil:effective.holdUntil}:{})};
      }));
      return json({items:items.filter(Boolean),next:offset+10<(index?.items.length||0)?offset+10:null,mode:recordMode});
    },
  ],
  'POST /api/admin/fixed-requests/:id/manual-check': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const b=ctx.body as {occurrenceAt?:string;confirmed?:boolean;expectedRevision?:number}|null;
      if(!b||typeof b.occurrenceAt!=='string'||typeof b.confirmed!=='boolean'||!Number.isSafeInteger(b.expectedRevision)||!Number.isFinite(Date.parse(b.occurrenceAt)))return error('פרטי אימות לא תקינים',400);
      const id=ctx.params.id,now=clock();
      const [r]=await db.get<FixedSeries & {customerId:string;mode:string;revision:number}>(scope('test_fixed_requests'),[id],{consistent:true});
      if(!r||r.mode!==recordMode||fixedPolicy(r,await scopedAccount(r.customerId),now).status!=='approved')return error('נדרשת סדרת בדיקה פעילה',409);
      const occurrence=fixedOccurrences(r,now).find(o=>o.at===new Date(Date.parse(b.occurrenceAt!)).toISOString());
      if(!occurrence)return error('המופע אינו עתידי או אינו חלק מהסדרה',409);
      const blocked=blockedOccurrence(occurrence.at,await publishedAbsences(scope,recordMode));
      if(b.confirmed&&blocked)return error('המועד נמצא ביום היעדרות. יש לתאם מחדש.',409);
      const current=occurrenceStatus(occurrence,r.manualChecks,false).manualVerified;
      if(current===b.confirmed)return json({mode:recordMode,manualVerified:current,externalBooking:false,calendarSynced:false,unchanged:true});
      if(r.revision!==b.expectedRevision)return error('הסדרה השתנתה. רענן לפני אימות.',409);
      const manualChecks=updateOccurrence(r.manualChecks,occurrence,b.confirmed,new Date(now).toISOString(),ctx.user!.userId,now);
      const [saved]=await db.tx.update(scope('test_fixed_requests'),[{id,record:{manualChecks,revision:r.revision+1},if:{revision:r.revision}}],{patch:true});
      if(!saved)return error('הסדרה השתנתה. יש לרענן.',409);
      return json({mode:recordMode,manualVerified:b.confirmed,externalBooking:false,calendarSynced:false});
    },
  ],
  'POST /api/admin/fixed-requests/:id/attendance': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      const b=ctx.body as {occurrenceAt?:string;action?:string;proposedAt?:string}|null;
      if(!b||!['noShow','reschedule'].includes(b.action||'')||typeof b.occurrenceAt!=='string')return error('Invalid attendance',400);
      const [r]=await db.get<{customerId:string;status:string;revision:number;firstAt:string;weeks:number;mode:string;events?:FixedEvent[];noShows?:number;decidedAt?:string}>(scope('test_fixed_requests'),[id],{consistent:true});
      if(!r||r.mode!==recordMode||r.status!=='approved'||fixedPolicy(r,await scopedAccount(r.customerId),clock()).status!=='approved')return error('נדרשת סדרת בדיקה פעילה',409);
      const at=Date.parse(b.occurrenceAt),first=Date.parse(r.firstAt);
      const now=clock();
      if(!Number.isFinite(at)||at<now-90*86400000||at>now+90*86400000)return error('מועד מחוץ לטווח הבדיקה',400);
      const base=new Date(at).toISOString();
      const events=r.events||[];
      const occurrences=fixedOccurrences(r,b.action==='noShow'?now-90*86400000:now);
      const match=occurrences.find(x=>x.at===base);
      if(!match)return error('המופע אינו זמין או שכבר טופל',409);
      const scheduled=!match.moved;
      if(events.some(e=>e.occurrenceAt===base))return error('Occurrence already handled',409);
      let proposedAt:string|undefined;
      if(b.action==='noShow'&&at>=clock())return error('Occurrence has not passed',400);
      if(b.action==='reschedule'){
        const p=Date.parse(b.proposedAt||'');
        if(!scheduled||at<=clock()||!Number.isFinite(p)||p<=clock()||p>clock()+90*86400000||p===at)return error('Invalid reschedule',400);
        proposedAt=new Date(p).toISOString();
        if(blockedOccurrence(proposedAt,await publishedAbsences(scope,recordMode)))return error('המועד החלופי נמצא ביום היעדרות שפורסם',409);
        if(fixedOccurrences(r,clock()).some(x=>x.originalAt!==base&&x.at===proposedAt))return error('המועד החלופי מתנגש עם מופע אחר בסדרה',409);
      }
      const noShows=(r.noShows||0)+(b.action==='noShow'?1:0);
      const status=noShows>=2?'cancelledNoShows':'approved';
      const event={action:b.action!,occurrenceAt:base,...(proposedAt?{proposedAt}:{}),actorId:ctx.user!.userId,at:new Date(clock()).toISOString()};
      await db.transact([db.tx.update(scope('test_fixed_requests'),[{id,record:{events:[...events,event],noShows,status,revision:r.revision+1},if:{revision:r.revision}}],{patch:true})]);
      return json({status,noShows,externalBooking:false,mode:recordMode});
    },
  ],
  'POST /api/admin/absences': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      const b = ctx.body as {requestId?:string;kind?:string;startDate?:string;endDate?:string} | null;
      if (!b || typeof b.requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.requestId) ||
          !['dayOff','vacation','unexpected'].includes(b.kind || '') ||
          typeof b.startDate !== 'string' || typeof b.endDate !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(b.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(b.endDate)) return error('Invalid absence',400);
      const start=Date.parse(b.startDate+'T00:00:00Z'), end=Date.parse(b.endDate+'T00:00:00Z');
      if (!Number.isFinite(start)||!Number.isFinite(end)||new Date(start).toISOString().slice(0,10)!==b.startDate||new Date(end).toISOString().slice(0,10)!==b.endDate||end<start) return error('Invalid dates',400);
      const days=(end-start)/86400000+1;
      if (days>90 || (b.kind==='dayOff' && days!==1)) return error('Invalid duration',400);
      const replay=async()=>{const [r]=await db.get<{mode:string;kind:string;startDate:string;endDate:string;days:number;status:string;proposedFreezeDays:number}>(scope('test_absences'),[b.requestId!],{consistent:true});if(!r)return null;if(r.mode!==recordMode||r.kind!==b.kind||r.startDate!==b.startDate||r.endDate!==b.endDate)return error('אסמכתה שייכת לפעולה אחרת',409);return json({id:b.requestId,days:r.days,proposedFreezeDays:r.proposedFreezeDays,status:r.status,mode:recordMode,replayed:true});};
      const previous=await replay();if(previous)return previous;
      try{const [created]=await db.tx.add(scope('test_absences'),[{id:b.requestId,kind:b.kind,startDate:b.startDate,endDate:b.endDate,days,proposedFreezeDays:b.kind==='dayOff'?0:days,status:'draft',mode:recordMode,createdAt:new Date(clock()).toISOString()}]);if(created)return json({id:created,days,proposedFreezeDays:b.kind==='dayOff'?0:days,status:'draft',mode:recordMode},201);}
      catch(e){const saved=await replay();if(saved)return saved;throw e;}
      return await replay()||json({error:'שמירה לא אומתה',code:'FF_OUTCOME_UNKNOWN'},409);
    },
  ],
  'POST /api/admin/absences/:id/publish': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      const [d]=await db.get<{status:string;mode:string;kind:string;startDate:string;endDate:string}>(scope('test_absences'),[id],{consistent:true});
      if(!d||d.mode!==recordMode||d.status!=='draft')return error('Test draft required',409);
      const now=new Date(clock());
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
      const nextDay=new Date(Date.parse(d.endDate+'T00:00:00Z')+86400000).toISOString().slice(0,10);
      const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'});
      let lo=Date.parse(nextDay+'T00:00:00Z')-86400000,hi=lo+172800000;
      while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(formatter.format(new Date(mid))>=nextDay)hi=mid;else lo=mid;}
      const endAt=new Date(hi).toISOString();
      const fmt=(v:string)=>v.split('-').reverse().join('/');
      const period=d.startDate===d.endDate?fmt(d.startDate):fmt(d.startDate)+' עד '+fmt(d.endDate);
      const message=(d.kind==='dayOff'?'יום חופש במספרה: ':d.kind==='vacation'?'חופשה במספרה: ':'היעדרות מהמספרה: ')+period+'. '+(d.kind==='dayOff'?'אין שינוי במכסת המנוי או במועד החידוש.':'מועדי החידוש יתעדכנו לפי ההארכה החלה על מחזור המנוי שלך.')+' לתיאום תור יש לבדוק ביומן Calmark.';
      const ops=[db.tx.update(scope('test_absences'),[{id,record:{status:'published',publishedAt:now.toISOString(),publishedBy:ctx.user!.userId},if:{status:'draft'}}],{patch:true})];
      if(d.endDate>=today){
        await db.transact([...ops,db.tx.add(scope('test_business_drafts'),[{id:'absence-'+id,kind:'message',message,audience:'all',customerId:null,startAt:now.toISOString(),endAt,status:'published',mode:recordMode,createdAt:now.toISOString(),publishedAt:now.toISOString(),publishedBy:ctx.user!.userId,absenceId:id}])]);
      }else await db.transact(ops);
      return json({status:'published',mode:recordMode,calendarSynced:false,inAppNotice:d.endDate>=today,externalSent:false});
    },
  ],
  'POST /api/notifications/read':[requireAuth(),requirePilot,async ctx=>{
    const body=ctx.body as {keys?:unknown;expectedUserId?:unknown}|null;
    const keys=body?.keys;
    if(!Array.isArray(keys)||keys.length<1||keys.length>80||keys.some(k=>typeof k!=='string'||k.length>200||!/^[a-zA-Z0-9:_+.-]+$/.test(k)))return error('Invalid notice keys',400);
    const id=ctx.user!.userId;
    if(typeof body?.expectedUserId!=='string'||body.expectedUserId!==id)return error('Account changed; refresh',409);
    const [old]=await db.get<{keys:string[];revision:number}>(scope('test_notice_reads'),[id],{consistent:true});
    const next=[...new Set([...keys,...(old?.keys||[])])].slice(0,200);
    try{await db.transact([old?db.tx.update(scope('test_notice_reads'),[{id,record:{keys:next,revision:old.revision+1},if:{revision:old.revision}}],{patch:true}):db.tx.add(scope('test_notice_reads'),[{id,keys:next,revision:0}])]);}
    catch{return error('Read state not confirmed; retry',409);}
    return json({keys:next,mode:recordMode});
  }],
  'GET /api/notifications/read':[requireAuth(),requirePilot,async ctx=>{
    const [r]=await db.get<{keys:string[]}>(scope('test_notice_reads'),[ctx.user!.userId],{consistent:true});
    return json({keys:r?.keys||[],mode:recordMode});
  }],
  'GET /api/business/test-content': [
    requireAuth(),requirePilot,
    async(ctx)=>{
      const m=await scopedAccount(ctx.user!.userId);
      let token:string|undefined;
      let settings:Record<string,unknown>|null=null;
      let services:Record<string,unknown>|null=null,servicesAt='';let flexActive:boolean|undefined;
      const messages:Record<string,unknown>[]=[];
      const priceNotices:Record<string,unknown>[]=[];
      const now=clock();
      do{
        const p=await db.list(scope('test_business_drafts'),{limit:25,nextToken:token});
        for(const raw of p.items){
          const d=raw as Record<string,unknown>;
          if(d.mode===recordMode&&d.kind==='prices'&&d.status==='scheduled')priceNotices.push({basic:d.basic,plus:d.plus,vip:d.vip,beard:d.beard,effectiveAt:d.effectiveAt,noticeAt:d.noticeAt});
          if(d.status!=='published'||d.mode!==recordMode)continue;
          if(d.kind==='business'&&(!settings||String(d.publishedAt)>String(settings.publishedAt)))settings={name:d.name,address:d.address,hours:d.hours,supportHours:d.supportHours,phone:d.phone,whatsapp:d.whatsapp,publishedAt:d.publishedAt};
          if(d.kind==='serviceConfig'&&String(d.publishedAt)>servicesAt){services=serviceConfig(d);servicesAt=String(d.publishedAt);}
          if(d.kind==='message'&&Date.parse(String(d.startAt))<=now&&Date.parse(String(d.endAt))>now){
            if(d.audience==='FLEX'&&flexActive===undefined)flexActive=await flexActiveAt(ctx.user!.userId,scope,now,recordMode);
            if(d.audience==='all'||(d.audience==='individual'&&d.customerId===ctx.user!.userId)||(d.audience==='FLEX'&&flexActive===true)||(m&&m.status!=='inactive'&&d.audience===m.tier))
              messages.push({id:raw.id,message:d.message,...(typeof d.title==='string'?{title:d.title}:{}),endAt:d.endAt,version:d.updatedAt||d.publishedAt||d.startAt,...(d.audience==='individual'&&d.customerId===ctx.user!.userId&&['claimed','sent','unresolved'].includes(String(d.pushState))?{personalPushAt:d.publishedAt}:{})});
          }
        }
        token=p.nextToken;
      }while(token);
      return json({settings,services,messages,priceNotices,mode:recordMode});
    },
  ],
  };
}

function paidAppointmentCore(scope:(name:string)=>string,clock:()=>number,scopedAccount:(id:string,now?:number)=>ReturnType<typeof account>):RouterRoutes{
 const recordMode='paid' as const;
 return {...operationsRoutes(scope,clock,scopedAccount,recordMode),
  'GET /api/admin/fixed-requests': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      try{
        const page = await db.list<FixedSeries & {customerId:string;mode:string;revision:number}>(scope('test_fixed_requests'),{limit:25,nextToken:ctx.query.cursor || undefined});
        const now=clock(),items=[];
        const absenceRows=page.items.some(r=>r.mode===recordMode&&r.status==='approved')?await publishedAbsences(scope,recordMode):[];
        for(const r of page.items){
          if(r.mode!==recordMode)continue;
          // Only approved series can be affected by membership hold/cancellation.
          const m=r.status==='approved'&&r.decidedAt?await scopedAccount(String(r.customerId),now):null;
          const effective=fixedPolicy(r as unknown as FixedSeries,m,now);
          items.push({...r,status:effective.status,holdUntil:effective.holdUntil,occurrences:fixedOccurrences(effective,now).map(o=>({...o,...occurrenceStatus(o,r.manualChecks,blockedOccurrence(o.at,absenceRows))})),pastOccurrences:fixedOccurrences(effective,now-90*86400000).filter(x=>Date.parse(x.at)<now)});
        }
        const ids=[...new Set(items.map(r=>String(r.customerId)))];
        if(ids.length){try{const profiles=await db.get<{mode:string;firstName?:string;lastName?:string;alias?:string}>(scope('test_customer_profiles'),ids,{consistent:true});for(const item of items){const p=profiles[ids.indexOf(String(item.customerId))];Object.assign(item,{customerName:p?.mode===recordMode?(p.firstName&&p.lastName?p.firstName+' '+p.lastName:p.alias||null):null});}}catch{/* IDs remain available if name read fails. */}}
        return json({items,nextToken:page.nextToken,mode:recordMode});
      }catch(e){
        const code=isAppDatabaseError(e)?e.code:'unexpected';
        return error('fixed-requests: '+code,code==='AppDatabaseQuotaExceeded'?429:503);
      }
    },
  ],
  'POST /api/fixed-requests/:id/withdraw': [
    requireAuth(),requirePilot,
    async(ctx)=>{
      const id=ctx.params.id;
      const [r]=await db.get<{customerId:string;mode:string;status:string;revision:number}>(scope('test_fixed_requests'),[id],{consistent:true});
      if(!r||r.mode!==recordMode||r.customerId!==ctx.user!.userId)return error('הבקשה לא נמצאה בחשבון שלך',404);
      if(r.status==='withdrawn')return json({status:'withdrawn',mode:recordMode});
      if(r.status!=='pending')return error('ניתן למשוך רק בקשה שטרם אושרה',409);
      await db.transact([db.tx.update(scope('test_fixed_requests'),[{id,record:{status:'withdrawn',revision:r.revision+1,decidedAt:new Date(clock()).toISOString()},if:{revision:r.revision,status:'pending'}}],{patch:true})]);
      return json({status:'withdrawn',mode:recordMode});
    },
  ],
  'POST /api/admin/fixed-requests/:id/cancel': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;const reason=(ctx.body as {reason?:string}|null)?.reason;
      if(typeof reason!=='string'||!reason.trim()||reason.length>500)return error('נדרשת סיבת ביטול',400);
      const [r]=await db.get<{mode:string;status:string;revision:number}>(scope('test_fixed_requests'),[id],{consistent:true});
      if(!r||r.mode!==recordMode)return error('בקשת בדיקה לא נמצאה',404);
      if(r.status==='cancelled')return json({status:'cancelled',mode:recordMode});
      if(r.status!=='approved')return error('נדרשת סדרה מאושרת',409);
      await db.transact([db.tx.update(scope('test_fixed_requests'),[{id,record:{status:'cancelled',revision:r.revision+1,cancelReason:reason.trim(),cancelledAt:new Date(clock()).toISOString(),cancelledBy:ctx.user!.userId},if:{revision:r.revision,status:'approved'}}],{patch:true})]);
      return json({status:'cancelled',externalBooking:false,mode:recordMode});
    },
  ],
  'POST /api/appointment-change-requests': [
    requireAuth(), requirePilot,
    async (ctx) => {
      const b = ctx.body as { requestId?:string; appointmentAt?:string; action?:string; proposedAt?:string } | null;
      if (!b || typeof b.requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.requestId) ||
          !['cancel','reschedule'].includes(b.action || '') || typeof b.appointmentAt !== 'string') return error('Invalid request',400);
      const at = Date.parse(b.appointmentAt);
      const proposed = b.action === 'reschedule' ? Date.parse(b.proposedAt || '') : null;
      if(!Number.isFinite(at)||(proposed!==null&&!Number.isFinite(proposed)))return error('מועד לא תקין',400);
      const appointmentAt=new Date(at).toISOString(),proposedAt=proposed===null?null:new Date(proposed).toISOString();
      const replay=async()=>{
        const [r]=await db.get<{customerId:string;mode:string;action:string;appointmentAt:string;proposedAt:string|null;status:string}>(scope('test_appointment_changes'),[b.requestId!],{consistent:true});
        if(!r)return null;
        if(r.mode!==recordMode||r.customerId!==ctx.user!.userId||r.action!==b.action||r.appointmentAt!==appointmentAt||r.proposedAt!==proposedAt)return error('האסמכתא אינה מתאימה לבקשה',409);
        return json({id:b.requestId,status:r.status,replayed:true,mode:recordMode});
      };
      const existing=await replay();if(existing)return existing;
      if (at <= clock()) return error('יש לבחור תור עתידי',400);
      if (proposed !== null && (proposed <= clock() || proposed > clock()+90*86400000 || proposed===at)) return error('יש לבחור מועד חלופי שונה ועתידי בטווח 90 יום',400);
      try{
        const index=await appointmentIndexWrite(ctx.user!.userId,'change',b.requestId,scope,{action:b.action,appointmentAt,proposedAt},recordMode);
        if(index.duplicate)return json({id:index.duplicate.id,status:index.duplicate.status,duplicate:true,requestedId:b.requestId,mode:recordMode});
        await db.transact([db.tx.add(scope('test_appointment_changes'),[{id:b.requestId,customerId:ctx.user!.userId,action:b.action,appointmentAt,proposedAt,reportedLate:at-clock()<=30*60000,status:'pendingVerification',mode:recordMode,createdAt:new Date(clock()).toISOString()}]),...index.ops!]);
        return json({id:b.requestId,status:'pendingVerification',mode:recordMode},201);
      }catch(e){const saved=await replay();if(saved)return saved;throw e;}
    },
  ],
  'GET /api/admin/appointment-change-requests': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      const page = await db.list(scope('test_appointment_changes'),{limit:25,nextToken:ctx.query.cursor || undefined});
      return json({items:page.items,nextToken:page.nextToken,mode:recordMode});
    },
  ],
  'GET /api/admin/absences': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      try{
        const page=await db.list(scope('test_absences'),{limit:25,nextToken:ctx.query.cursor || undefined});
        return json({items:page.items.filter(r=>r.mode===recordMode),nextToken:page.nextToken,mode:recordMode});
      }catch(e){
        const code=isAppDatabaseError(e)?e.code:'unexpected';
        return error('absences: '+code,code==='AppDatabaseQuotaExceeded'?429:503);
      }
    },
  ],
  'POST /api/admin/appointment-change-requests/:id/review': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;const b=ctx.body as {decision?:string;note?:string}|null;
      if(!b||!['verified','rejected'].includes(b.decision||'')||typeof b.note!=='string'||!b.note.trim()||b.note.length>1000)return error('Decision and note required',400);
      const [r]=await db.get<{mode:string;status:string}>(scope('test_appointment_changes'),[id],{consistent:true});
      if(!r||r.mode!==recordMode||r.status!=='pendingVerification')return error('Pending test request required',409);
      await db.transact([db.tx.update(scope('test_appointment_changes'),[{id,record:{status:b.decision,note:b.note,reviewedBy:ctx.user!.userId,reviewedAt:new Date(clock()).toISOString()},if:{status:'pendingVerification'}}],{patch:true})]);
      return json({status:b.decision,externalBooking:false,penaltyApplied:false,mode:recordMode});
    },
  ],
 };
}
function makePaidAppointmentRoutes():RouterRoutes{
 const core=paidAppointmentCore(paidTable,Date.now,paidBillingAccount);
 return Object.fromEntries(Object.entries(core).map(([key,chain])=>{
   const owner=key.includes('/api/admin/');
   const path=key.replace(owner?'/api/admin/':'/api/',owner?'/api/admin/paid-pilot/':'/api/paid-pilot/');
   return [path,[requireAuth(),paidLocked,owner?requireCurrentOwner:paidCustomerAccess,chain[chain.length-1]]];
 }));
}
const paidCalendarScope=(name:string)=>'qa_ff_paid_calendar_v1_'+name;
const paidCalendarProofTable='qa_ff_paid_calendar_proof_v1';
async function paidCalendarProof(){
 const [p]=await db.get<{status:string;checks:string[];verifiedAt:string}>(paidCalendarProofTable,['v1'],{consistent:true});
 return {scope:'isolated-paid-calendar',status:p?.status||'pending',checks:p?.checks||[],total:3,verifiedAt:p?.verifiedAt||null,productionChanged:false,calendarSynced:false,paidWritesEnabled:false};
}
async function runPaidCalendarQA(){
 const [old]=await db.get<{phase:number;status:string;checks:string[];revision:number}>(paidCalendarProofTable,['v1'],{consistent:true});if(old?.status==='passed')return;
 const phase=old?.phase||0,now=Date.parse('2026-12-10T10:00:00Z'),firstAt=new Date(now+86400000).toISOString();
 const id='00000000-0000-4000-8000-000000000991',otherId='00000000-0000-4000-8000-000000000992',customer='00000000-0000-4000-8000-000000000993',owner='00000000-0000-4000-8000-000000000994',changeId='00000000-0000-4000-8000-000000000995';
 const routes=paidAppointmentCore(paidCalendarScope,()=>now,async()=>null);
 const call=async(key:string,userId:string,body:unknown=null,params:Record<string,string>={})=>{
   const route=routes[key];if(!route)throw Error('Paid calendar QA missing route');
   const ctx:RouterContext={user:{userId,scope:'',role:userId===owner?'owner':'member'},body,params,query:{},event:null};
   const response=await route[route.length-1](ctx);if(!response)throw Error('Missing response');
   return {code:response.statusCode,data:JSON.parse(response.body)};
 };
 const assert=(ok:unknown)=>{if(!ok)throw Error('PAID_CALENDAR_QA_PHASE_'+phase);};
 const read=async()=>(await db.get<FixedSeries & {revision:number;mode:string}>(paidCalendarScope('test_fixed_requests'),[id],{consistent:true}))[0];
 if(phase===0){
   const b={requestId:id,weeks:1,firstAt},x=await call('POST /api/fixed-requests',customer,b),y=await call('POST /api/fixed-requests',customer,{...b,requestId:otherId});
   assert([200,201].includes(x.code)&&x.data.mode==='paid'&&y.data.duplicate===true&&y.data.id===id);
   const r=await read();assert(r?.mode==='paid');
   if(r?.status==='pending'){const d=await call('POST /api/admin/fixed-requests/:id/decision',owner,{decision:'approved'},{id});assert(d.code===200&&d.data.externalBooking===false);}
 }else if(phase===1){
   const r=await read();assert(r?.status==='approved');
   const d=await call('POST /api/admin/fixed-requests/:id/manual-check',owner,{occurrenceAt:firstAt,confirmed:true,expectedRevision:r!.revision},{id});assert(d.code===200&&d.data.manualVerified===true&&d.data.mode==='paid');
   const own=await call('GET /api/appointment-requests',customer),other=await call('GET /api/appointment-requests',owner);
   assert(own.data.items[0].occurrences[0].manualVerified===true&&other.data.items.length===0);
 }else if(phase===2){
   const d=await call('POST /api/appointment-change-requests',customer,{requestId:changeId,action:'cancel',appointmentAt:firstAt});assert([200,201].includes(d.code)&&d.data.mode==='paid');
   const [change]=await db.get<{status:string}>(paidCalendarScope('test_appointment_changes'),[changeId],{consistent:true});
   if(change?.status==='pendingVerification'){const reviewed=await call('POST /api/admin/appointment-change-requests/:id/review',owner,{decision:'verified',note:'fixture'},{id:changeId});assert(reviewed.code===200&&reviewed.data.externalBooking===false);}
   const [live,paid]=await Promise.all([db.get('test_fixed_requests',[id],{consistent:true}),db.get(paidTable('test_fixed_requests'),[id],{consistent:true})]);assert(!live[0]&&!paid[0]);
 }else throw Error('Paid calendar QA phase invalid');
 const names=['בקשה מסחרית, כפילות ואישור פנימי','אימות ידני ובידוד בין חשבונות','שינוי וביטול ללא סנכרון או נתוני אמת'];
 const record={phase:phase+1,status:phase===2?'passed':'running',checks:names.slice(0,phase+1),revision:(old?.revision??-1)+1,verifiedAt:new Date().toISOString()};
 const [ok]=old?await db.tx.update(paidCalendarProofTable,[{id:'v1',record,if:{revision:old.revision}}],{patch:true}):await db.tx.add(paidCalendarProofTable,[{id:'v1',...record}]);if(!ok)throw Error('Paid calendar checkpoint changed');
}
// A daily nonempty backup page is restored to a temporary isolated table and verified.
async function verifyDailyRestore(day:string,collection:string,backupPath:string,content:string){
  const [proof]=await db.get('test_restore_proofs',['daily:'+day],{consistent:true});
  if(proof?.mode==='test'&&Number(proof.count)>0)return;
  const parsed=JSON.parse(content);
  if(parsed.schema!==1||parsed.mode!=='test'||parsed.day!==day||parsed.collection!==collection||!Array.isArray(parsed.items)||parsed.items.length>2)throw Error('Invalid daily restore input');
  if(!parsed.items.length)return;
  const runId=crypto.randomUUID();
  const records=parsed.items.map((payload:Record<string,unknown>,i:number)=>({id:runId+'-'+i,payload,mode:'test'}));
  if(records.some((r:{payload:Record<string,unknown>})=>typeof r.payload?.__appdeploy_ddb_id!=='string'||new TextEncoder().encode(JSON.stringify(r)).length>240000))throw Error('Invalid daily restore record');
  const ids=records.map((r:{id:string})=>r.id);
  const canonical=(v:unknown):string=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}':JSON.stringify(v);
  try{
    const [written]=await db.transact([db.tx.add('test_restore_sandbox',records)]);
    if(written.length!==records.length||written.some(id=>!id))throw Error('Daily sandbox write failed');
    const restored=await db.get('test_restore_sandbox',ids,{consistent:true});
    if(restored.length!==records.length||restored.some((r,i)=>!r||canonical(r.payload)!==canonical(records[i].payload)))throw Error('Daily sandbox verification failed');
  }finally{
    const removed=await db.delete('test_restore_sandbox',ids);
    if(removed.length!==ids.length||removed.some(ok=>!ok))throw Error('Daily sandbox cleanup failed');
  }
  const [created]=await db.tx.add('test_restore_proofs',[{id:'daily:'+day,runId,collection,backupId:backupPath,count:records.length,verifiedAt:new Date().toISOString(),source:'automatic',mode:'test'}]);
  if(!created){
    const [confirmed]=await db.get('test_restore_proofs',['daily:'+day],{consistent:true});
    if(!confirmed||confirmed.mode!=='test'||!Number(confirmed.count))throw Error('Daily restore proof not saved');
  }
}
// Verify the live SDK's storage and DB restore path with synthetic data only, once.
async function verifyBackupFixture(){
  const proofId='fixture:restore-v1';
  const [old]=await db.get('test_restore_proofs',[proofId],{consistent:true});
  if(old?.mode==='test'&&old.source==='fixture'&&old.count===1)return;
  const runId=crypto.randomUUID(),path='private-test-backups/verification/'+runId+'.json';
  const id='fixture-'+runId,payload={id:'synthetic',quota:2,used:1,nested:['FF',1],mode:'test'};
  const content=JSON.stringify({schema:1,mode:'test',payload});
  let fileWritten=false,recordWritten=false;
  try{
    const [written]=await storage.write([{path,content,contentType:'application/json'}]);
    if(!written)throw Error('Fixture backup write failed');fileWritten=true;
    const [saved]=await storage.read([path]);if(saved?.content!==content)throw Error('Fixture backup read failed');
    const parsed=JSON.parse(saved.content);
    const [created]=await db.tx.add('test_restore_sandbox',[{id,payload:parsed.payload,mode:'test'}]);
    if(!created)throw Error('Fixture restore write failed');recordWritten=true;
    const [r]=await db.get('test_restore_sandbox',[id],{consistent:true});
    if(!r||r.mode!=='test'||r.payload?.id!=='synthetic'||r.payload?.quota!==2||r.payload?.used!==1||r.payload?.mode!=='test'||JSON.stringify(r.payload?.nested)!=='["FF",1]')throw Error('Fixture restore mismatch');
  }finally{
    // Independent cleanup attempts; never touch active tables or other files.
    const results=await Promise.allSettled([
      (async()=>{if(recordWritten){const [ok]=await db.delete('test_restore_sandbox',[id]);if(!ok)throw Error('Fixture DB cleanup failed');const [r]=await db.get('test_restore_sandbox',[id],{consistent:true});if(r)throw Error('Fixture DB record still exists');}})(),
      (async()=>{if(fileWritten){const [ok]=await storage.delete([path]);if(!ok)throw Error('Fixture file cleanup failed');const [r]=await storage.read([path]);if(r?.content!=null)throw Error('Fixture file still exists');}})()
    ]);
    if(results.some(x=>x.status==='rejected'))throw Error('Fixture cleanup not verified');
  }
  const [created]=await db.tx.add('test_restore_proofs',[{id:proofId,runId,collection:'synthetic-fixture',backupId:path,count:1,verifiedAt:new Date().toISOString(),source:'fixture',mode:'test'}]);
  if(!created){const [confirmed]=await db.get('test_restore_proofs',[proofId],{consistent:true});if(!confirmed||confirmed.source!=='fixture'||confirmed.count!==1)throw Error('Fixture proof missing');}
}
async function advanceBackupPage(event:{scheduledTime:string}){
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(event.scheduledTime));
  type State={day:string;index:number;cursor?:string|null;page:number;revision:number;complete:boolean;retentionCursor?:string|null;retentionComplete?:boolean};
  const [old]=await db.get<State>('test_backup_checkpoint',['global'],{consistent:true});
  if(old?.complete&&old.day===day&&old.index===backupCollections.length){
    if(old.retentionComplete)return {statusCode:200};
    const cutoff=new Date(Date.parse(day+'T00:00:00Z')-90*86400000).toISOString().slice(0,10);
    const page=await storage.list({prefix:'private-test-backups/daily/',limit:50,nextToken:old.retentionCursor||undefined});
    const expired=page.paths.filter(path=>{
      const match=/^private-test-backups\/daily\/(\d{4}-\d{2}-\d{2})\//.exec(path);
      return !!match && match[1]<cutoff;
    });
    if(expired.length){
      const results=await storage.delete(expired);
      if(results.some(ok=>!ok))throw Error('Backup retention cleanup failed');
    }
    await db.transact([db.tx.update('test_backup_checkpoint',[{id:'global',record:{retentionCursor:page.nextToken||null,retentionComplete:!page.nextToken,revision:old.revision+1},if:{revision:old.revision}}],{patch:true})]);
    return {statusCode:200};
  }
  const state=old&&(!old.complete||(old.day===day&&old.index<backupCollections.length))?{...old,complete:false}:{day,index:0,cursor:null,page:0,revision:old?.revision??-1,complete:false};
  const collection=backupCollections[state.index];
  const p=await db.list(collection,{limit:2,nextToken:state.cursor||undefined,appdeploy_system_id:true});
  const items=p.items.filter(raw=>collection!=='memberships'||(raw as Record<string,unknown>).mode==='test');
  const path='private-test-backups/daily/'+state.day+'/'+collection+'/'+state.page+'.json';
  const content=JSON.stringify({schema:1,mode:'test',collection,day:state.day,items});
  if(new TextEncoder().encode(content).length>900000)throw Error('Backup page too large');
  const [ok]=await storage.write([{path,content,contentType:'application/json'}]);
  if(!ok)throw Error('Backup write failed');
  const [saved]=await storage.read([path]);if(saved?.content!==content)throw Error('Backup verification failed');
  if(items.length)await verifyDailyRestore(state.day,collection,path,saved.content);
  const index=p.nextToken?state.index:state.index+1;
  const next={day:state.day,index,cursor:p.nextToken||null,page:p.nextToken?state.page+1:0,revision:state.revision+1,complete:index===backupCollections.length,retentionCursor:null,retentionComplete:false,updatedAt:new Date().toISOString()};
  if(old)await db.transact([db.tx.update('test_backup_checkpoint',[{id:'global',record:next,if:{revision:old.revision}}],{patch:true})]);
  else await db.transact([db.tx.add('test_backup_checkpoint',[{id:'global',...next}])]);
  return {statusCode:200,scanComplete:next.complete};
}
export const testBackupCycle=async(event:{scheduledTime:string})=>{
  await verifyBackupFixture();
  await verifyPaidBackupFixture();
  await flexBackupFixture();
  // Certify a completed scan before the daily checkpoint can roll over.
  const [prior]=await db.get<{complete:boolean;index:number}>('test_backup_checkpoint',['global'],{consistent:true});
  if(prior?.complete&&prior.index===backupCollections.length)await finalBackupQAVerification();
  const started=Date.now();
  // Keep the existing schedule, commit each page before proceeding, and bound work per invocation.
  for(let page=0;page<3;page++){
    const result=await advanceBackupPage(event);
    if(result.scanComplete===true){await finalBackupQAVerification();break;}
    if(result.scanComplete!==false||Date.now()-started>5000)break;
  }
  return {statusCode:200};
};
// Separate invocations: a slow or failed TEST job cannot delay or mask paid notices.
export const billingCycle = async (event: {scheduledTime:string}) => processSchedule(Date.parse(event.scheduledTime));
// The SDK documents a six-cron limit. Preserve the individual proof functions,
// but group related synthetic jobs into independent, labeled invocations.
const quarterHour=(event:{scheduledTime:string})=>{const t=Date.parse(event.scheduledTime);if(!Number.isFinite(t))throw Error('INVALID_CRON_TIME');return Math.floor(t/60000)%15===0;};
async function independentJobs(jobs:[string,()=>Promise<unknown>][],parallel=false){
  const failed:string[]=[];
  const run=async([name,work]:[string,()=>Promise<unknown>])=>{const started=Date.now();let ok=false;try{await work();ok=true;}catch(e){failed.push(name);console.warn('FARBER_CRON_SUBJOB_FAILED',name,e instanceof Error?e.name:'Error');}finally{const elapsedMs=Date.now()-started;console.info('FARBER_CRON_SUBJOB_DURATION',name,elapsedMs,ok?'ok':'failed');if(elapsedMs>=20000)console.warn('FARBER_CRON_SUBJOB_SLOW',name,elapsedMs);}};
  if(parallel)await Promise.all(jobs.map(run));else for(const job of jobs)await run(job);
  if(failed.length)throw Error('FARBER_CRON_SUBJOB_FAILED: '+failed.join(', '));
  return {statusCode:200};
}
export const paidServiceNoticeCycle = async (_event:{scheduledTime:string}) => independentJobs([
  // Every run (5 min): the renewal ledger claims each milestone once, so repeats never resend,
  // and a delayed or failed run no longer postpones renewals by a full quarter hour.
  ['paid-renewal',()=>paidRenewalCycle(Date.now())],
  ['paid-flex',()=>paidFlexNoticeCycle()]
]);
export const testBackupAndProofCycle = async (event:{scheduledTime:string}) => independentJobs([
  ['test-backup',()=>testBackupCycle(event)],
  ...(quarterHour(event)?[['final-backup-proof',()=>finalBackupQAVerification()] as [string,()=>Promise<unknown>]]:[])
]);
export const testBillingAndProofCycle = async (event:{scheduledTime:string}) => independentJobs([
  ['test-billing',()=>billingCycle(event)],['final-workflow-proof',()=>finalWorkflowQAVerification()]
],true);
export const isolatedTestQACycle = async () => independentJobs([
  ['isolated-billing',()=>isolatedBillingQACycle()],['isolated-operations',()=>isolatedOperationsQACycle()]
],true);
export const isolatedBillingQACycle=async()=>{await runBillingQA();await runManualQA();await runPaidIsolationQA();await runCurrentPaidBillingQA();return runManualRedemptionQA();};
export const isolatedPaidOperationsQACycle=async()=>{await runPaidOperationsQA();await runPaidRestorationQA();await runPaidDowngradeQA();await runPaidRejoinQA();await runPaidFlexIntegrationQA();await runPaidFlexGiftCycleQA();await runPaidCalendarQA();await runCurrentPaidFlexQA();const device=rehearsalProof();if(device.passed!==device.total)throw Error('DEVICE_REHEARSAL_RULES_FAILED');const proof=acceptanceRulesProof();if(proof.passed!==proof.total)throw Error('ACCEPTANCE_RULES_FAILED');const a=await commercialAuthorizationProof();if(a.passed!==a.total)throw Error('COMMERCIAL_AUTHORIZATION_FAILED: '+a.checks.filter(c=>!c.pass).map(c=>c.name).join(', '));return {statusCode:200};};

/* Private QA gates: the scheduler reports success ONLY after the corresponding
 * persisted proof is complete. No endpoints or credentials are exposed. */
export async function finalWorkflowQAVerification(){
  const first=firstPaymentRulesProof();if(first.passed!==first.total)throw Error('FIRST_PAYMENT_RULES_FAILED');
  const calendar=manualCalendarProof();if(calendar.passed!==calendar.total||calendar.calendarSynced!==false)throw Error('MANUAL_CALENDAR_RULES_FAILED');
  const flex=await flexProof(),extra=await flexExtraProof();if(flex.total!==13||flex.passed!==13||extra.total!==7||extra.passed!==7||extra.externalSent!==false)throw Error('FLEX_RULES_FAILED');
  const integration=await flexIntegrationProof();if(integration.status!=='passed'||integration.phase!==3||integration.checks.length!==3||integration.productionChanged!==false||!Number.isFinite(Date.parse(integration.verifiedAt||'')))throw Error('FLEX_INTEGRATION_PENDING '+integration.checks.length+'/3');
  if(integration.noShowProof.status!=='passed'||integration.noShowProof.productionChanged!==false||!Number.isFinite(Date.parse(integration.noShowProof.verifiedAt||'')))throw Error('FLEX_NO_SHOW_PROOF_PENDING');
  const [billing,ops,manual,paid,paidOps,manualRedeem,paidRestore]=await Promise.all([billingQAProof(),operationsQAProof(),manualQAProof(),paidIsolationProof(),paidOperationsProof(),manualRedemptionProof(),paidRestorationProof()]);
  if(manualRedeem.status!=='passed'||manualRedeem.checks.length!==4||manualRedeem.productionChanged!==false||!Number.isFinite(Date.parse(manualRedeem.verifiedAt||''))||paidRestore.status!=='passed'||paidRestore.checks.length!==3||paidRestore.productionChanged!==false||paidRestore.paidWritesEnabled!==false||!Number.isFinite(Date.parse(paidRestore.verifiedAt||'')))
    throw Error('FINAL_QA_REDEMPTION_RESTORATION_PROOF_MISSING');
  if(billing.status!=='passed'||billing.passed.length!==6||billing.phase!==6||ops.status!=='passed'||ops.passed.length!==4||manual.status!=='passed'||manual.passed.length!==manual.total||paid.status!=='passed'||paid.passed.length!==paid.total||paidOps.status!=='passed'||paidOps.passed.length!==paidOps.total)
    throw Error('FINAL_QA_WORKFLOW_NOT_PASSED billing='+billing.status+':'+billing.passed.length+'/6 operations='+ops.status+':'+ops.passed.length+'/4 manual='+manual.status+':'+manual.passed.length+'/'+manual.total+' paidIsolation='+paid.status+':'+paid.passed.length+'/'+paid.total+' paidOps='+paidOps.status+':'+paidOps.passed.length+'/'+paidOps.total);
  if(billing.productionChanged!==false||ops.productionChanged!==false||manual.productionChanged!==false||paid.productionChanged!==false||paidOps.productionChanged!==false||paidOps.paidWritesEnabled!==false||!Number.isFinite(Date.parse(paidOps.verifiedAt||''))||paid.paidWritesEnabled!==false||paid.externalReleaseApproved!==false||!Number.isFinite(Date.parse(paid.verifiedAt||''))||!Number.isFinite(Date.parse(billing.verifiedAt||''))||!Number.isFinite(Date.parse(ops.verifiedAt||''))||!Number.isFinite(Date.parse(manual.verifiedAt||'')))
    throw Error('FINAL_QA_WORKFLOW_INVALID_PROOF');
  return {statusCode:200};
}
export async function finalBackupQAVerification(){
  await verifyPaidBackupFixture();
  await verifyCurrentPaidBackupQA();
  await verifyVaultFixture();
  await flexBackupFixture();
  const flex=await flexBackupProof();if(flex.passed!==true||flex.productionChanged!==false||!Number.isFinite(Date.parse(flex.verifiedAt||'')))throw Error('FLEX_BACKUP_PROOF_MISSING');
  type BackupProof={day:string;complete:boolean;collectionCount:number;sampleRestored:boolean;verifiedAt:string};
  const [saved]=await db.get<BackupProof>('qa_ff_final_backup_proof',['v1'],{consistent:true});
  const priorVerified=saved?.complete===true&&saved.collectionCount===backupCollections.length&&saved.sampleRestored===true&&Number.isFinite(Date.parse(saved.verifiedAt));
  const [state]=await db.get<{day:string;index:number;complete:boolean}>('test_backup_checkpoint',['global'],{consistent:true});
  // A historical proof is evidence of its own completed scan only. When a new scan
  // completes, persist its proof rather than returning the old day forever.
  if(!state?.complete||state.index!==backupCollections.length){
    if(priorVerified)return {statusCode:200,historicalProof:true,day:saved!.day,currentScanComplete:false};
    throw Error('FINAL_QA_BACKUP_NOT_COMPLETE '+(state?.index??0)+'/'+backupCollections.length);
  }
  if(priorVerified&&saved!.day===state.day)return {statusCode:200,day:state.day,currentScanComplete:true};
  const [proof]=await db.get<{source:string;mode:string;count:number;verifiedAt:string}>('test_restore_proofs',['daily:'+state.day],{consistent:true});
  if(proof?.source!=='automatic'||proof.mode!=='test'||!Number.isSafeInteger(proof.count)||proof.count<1||!Number.isFinite(Date.parse(proof.verifiedAt)))throw Error('FINAL_QA_BACKUP_SAMPLE_UNVERIFIED');
  const evidence={day:state.day,complete:true,collectionCount:backupCollections.length,sampleRestored:true,verifiedAt:new Date().toISOString()};
  try{if(saved)await db.transact([db.tx.update('qa_ff_final_backup_proof',[{id:'v1',record:evidence}],{patch:true})]);
  else await db.transact([db.tx.add('qa_ff_final_backup_proof',[{id:'v1',...evidence}])]);}
  catch(e){const [confirmed]=await db.get<BackupProof>('qa_ff_final_backup_proof',['v1'],{consistent:true});if(confirmed?.complete!==true||confirmed.day!==state.day||confirmed.collectionCount!==backupCollections.length||confirmed.sampleRestored!==true||!Number.isFinite(Date.parse(confirmed.verifiedAt)))throw e;}
  return {statusCode:200};
}


// Persist only synthetic fixture records and bounded progress in QA-specific tables.
const opsScope=(name:string)=>'qa_ff_ops_v1_'+name;
const opsBilling=createBillingEngine(opsScope);
const opsProofTable='qa_ff_ops_proof';
const opsNames=['תורים קבועים ואישור מנהל','שינוי מועד ושתי אי-הגעות','חופשה והארכת מנוי','יום חופש והודעות פנימיות'];
type OpsProof={phase:number;status:string;results:string[];revision:number;updatedAt?:string};
const opsBase=Date.parse('2026-12-01T10:00:00Z'),opsDay=86400000;
const opsCustomer='00000000-0000-4000-8000-000000000301',opsOwner='00000000-0000-4000-8000-000000000302',opsOther='00000000-0000-4000-8000-000000000303';
const opsId=(n:number)=>'00000000-0000-4000-8000-'+String(310+n).padStart(12,'0');
export async function operationsQAProof(){
  const [p]=await db.get<OpsProof>(opsProofTable,['v1'],{consistent:true});
  return {status:p?.status||'pending',passed:p?.results||[],total:opsNames.length,verifiedAt:p?.updatedAt||null,scope:'isolated-server-database',mode:'test',productionChanged:false};
}

const manualCalendarScope=(name:string)=>'qa_ff_manual_calendar_v1_'+name;
const manualCalendarProofTable='qa_ff_manual_calendar_proof_v1';
type ManualCalendarQA={phase:number;status:string;checks:string[];revision:number;verifiedAt:string};
const manualCalendarNames=['יצירת בקשה וחסימת כפילות עם מזהה אחר','אימות ידני ובידוד חשבון','שינוי מועד וביטול אימות'];
async function manualCalendarIntegrationProof(){
  const [p]=await db.get<ManualCalendarQA>(manualCalendarProofTable,['v1'],{consistent:true});
  return {scope:'isolated-manual-calendar-server',status:p?.status||'pending',checks:p?.checks||[],total:manualCalendarNames.length,verifiedAt:p?.verifiedAt||null,productionChanged:false,calendarSynced:false};
}
async function runManualCalendarIntegrationQA(){
  const [old]=await db.get<ManualCalendarQA>(manualCalendarProofTable,['v1'],{consistent:true});
  if(old?.status==='passed')return;
  if(old?.status==='failed')throw Error('MANUAL_CALENDAR_ISOLATED_FAILED');
  const phase=old?.phase||0,now=Date.parse('2026-12-19T10:00:00Z'),firstAt=new Date(now+86400000).toISOString(),movedAt=new Date(now+2*86400000).toISOString();
  const customer='00000000-0000-4000-8000-000000000951',owner='00000000-0000-4000-8000-000000000952',other='00000000-0000-4000-8000-000000000953';
  const id='00000000-0000-4000-8000-000000000954',duplicateId='00000000-0000-4000-8000-000000000955';
  const engine=createBillingEngine(manualCalendarScope);
  const routes=operationsRoutes(manualCalendarScope,()=>now,id=>engine.account(id,now));
  const invoke=async(key:string,userId:string,body:unknown=null,params:Record<string,string>={})=>{
    const route=routes[key];if(!route)throw Error('MANUAL_QA_ROUTE_MISSING');
    const context:RouterContext={user:{userId,scope:'',role:userId===owner?'owner':'member'},body,params,query:{},event:null};
    const response=await route[route.length-1](context);
    if(!response)throw Error('MANUAL_QA_RESPONSE_MISSING');
    return {code:response.statusCode,data:JSON.parse(response.body)};
  };
  const assert=(condition:unknown)=>{if(!condition)throw Error('MANUAL_QA_ASSERT_PHASE_'+phase);};
  const read=async()=>(await db.get<FixedSeries & {customerId:string;revision:number;mode:string}>(manualCalendarScope('test_fixed_requests'),[id],{consistent:true}))[0];
  const view=async(userId:string)=>invoke('GET /api/appointment-requests',userId);
  const check=async(occurrenceAt:string,confirmed:boolean)=>{
    const r=await read();if(!r)throw Error('MANUAL_QA_SERIES_MISSING');
    return invoke('POST /api/admin/fixed-requests/:id/manual-check',owner,{occurrenceAt,confirmed,expectedRevision:r.revision},{id});
  };
  const save=async(status:string,checks:string[],next:number)=>{
    const record={phase:next,status,checks,revision:(old?.revision??-1)+1,verifiedAt:new Date().toISOString()};
    if(old){const [ok]=await db.tx.update(manualCalendarProofTable,[{id:'v1',record,if:{revision:old.revision}}],{patch:true});if(!ok)throw Error('MANUAL_QA_CHECKPOINT_CHANGED');}
    else{const [ok]=await db.tx.add(manualCalendarProofTable,[{id:'v1',...record}]);if(!ok)throw Error('MANUAL_QA_CHECKPOINT_CHANGED');}
  };
  try{
    if(phase===0){
      const body={requestId:id,weeks:1,firstAt};
      const result=await invoke('POST /api/fixed-requests',customer,body);
      assert([200,201].includes(result.code)&&result.data.id===id);
      const replay=await invoke('POST /api/fixed-requests',customer,{...body,requestId:duplicateId});
      assert(replay.code===200&&replay.data.duplicate===true&&replay.data.id===id&&replay.data.requestedId===duplicateId);
      const own=await view(customer),foreign=await view(other);
      assert(own.data.items.length===1&&foreign.data.items.length===0);
      const [extra]=await db.get(manualCalendarScope('test_fixed_requests'),[duplicateId],{consistent:true});assert(!extra);
    }else if(phase===1){
      const r=await read();
      if(r?.status==='pending'){const result=await invoke('POST /api/admin/fixed-requests/:id/decision',owner,{decision:'approved'},{id});assert(result.code===200);}
      let own=await view(customer);
      // A previous interrupted QA invocation may have confirmed the fixture.
      if(own.data.items[0].occurrences.find((o:any)=>o.at===firstAt)?.manualVerified===true){const reset=await check(firstAt,false);assert(reset.code===200);own=await view(customer);}
      assert(own.data.items[0].occurrences.every((o:any)=>o.manualVerified===false));
      const verified=await check(firstAt,true);assert(verified.code===200&&verified.data.manualVerified===true&&verified.data.calendarSynced===false);
      const replay=await check(firstAt,true);assert(replay.code===200&&replay.data.unchanged===true);
      own=await view(customer);assert(own.data.items[0].occurrences.find((o:any)=>o.at===firstAt)?.manualVerified===true&&own.data.items[0].externalBooking===false);
      assert((await view(other)).data.items.length===0);
    }else if(phase===2){
      const r=await read();
      if(!r?.events?.some(e=>e.action==='reschedule')){const result=await invoke('POST /api/admin/fixed-requests/:id/attendance',owner,{action:'reschedule',occurrenceAt:firstAt,proposedAt:movedAt},{id});assert(result.code===200);}
      let own=await view(customer);
      if(own.data.items[0].occurrences.find((o:any)=>o.at===movedAt)?.manualVerified===true){const reset=await check(movedAt,false);assert(reset.code===200);own=await view(customer);}
      assert(own.data.items[0].occurrences.find((o:any)=>o.at===movedAt)?.manualVerified===false);
      const verified=await check(movedAt,true);assert(verified.code===200);
      const revoked=await check(movedAt,false);assert(revoked.code===200&&revoked.data.manualVerified===false);
      own=await view(customer);assert(own.data.items[0].occurrences.every((o:any)=>o.manualVerified===false));
      const [live,paid]=await Promise.all([db.get('test_fixed_requests',[id],{consistent:true}),db.get('paid_pilot_v1_test_fixed_requests',[id],{consistent:true})]);assert(!live[0]&&!paid[0]);
    }else throw Error('MANUAL_QA_PHASE_INVALID');
    await save(phase+1===manualCalendarNames.length?'passed':'running',[...(old?.checks||[]),manualCalendarNames[phase]],phase+1);
  }catch(e){if(!isAppDatabaseError(e))await save('failed',old?.checks||[],phase);throw e;}
}

export async function isolatedOperationsQACycle(){
  await runFlexIntegrationQA();
  await flexNoticeCycle();
  await runManualCalendarIntegrationQA();
  const [old]=await db.get<OpsProof>(opsProofTable,['v1'],{consistent:true});
  if(old?.status==='passed'||old?.status==='failed'){
    const flex=await flexIntegrationProof();
    if(old.status==='passed'&&flex.status==='passed')await finalWorkflowQAVerification();
    return {statusCode:200};
  }
  const state=old||{phase:0,status:'pending',results:[],revision:-1};
  const phase=state.phase;
  let now=opsBase;
  const routes=operationsRoutes(opsScope,()=>now,id=>opsBilling.account(id,now));
  // Call the exact business handlers, never the public router or live-user authentication.
  const invoke=async(key:string,userId:string,body:unknown=null,params:Record<string,string>={},query:Record<string,string>={})=>{
    const route=routes[key];if(!route)throw Error('Missing isolated route');
    const context:RouterContext={user:{userId,scope:'',role:userId===opsOwner?'owner':'member'},body,params,query,event:null};
    const response=await route[route.length-1](context);
    if(!response)throw Error('Missing isolated response');
    return {code:response.statusCode,data:JSON.parse(response.body)};
  };
  const assert=(condition:unknown)=>{if(!condition)throw Error('Operational QA assertion failed at phase '+phase);};
  const save=async(status:string,results:string[],next:number)=>{
    const record={phase:next,status,results,revision:state.revision+1,updatedAt:new Date().toISOString()};
    if(old)await db.transact([db.tx.update(opsProofTable,[{id:'v1',record,if:{revision:state.revision}}],{patch:true})]);
    else await db.transact([db.tx.add(opsProofTable,[{id:'v1',...record}])]);
  };
  const firstAt=new Date(opsBase+opsDay).toISOString(),movedAt=new Date(opsBase+2*opsDay).toISOString(),secondAt=new Date(opsBase+8*opsDay).toISOString(),id=opsId(0);
  const memberFixture={periodStart:'2026-12-01',baseRenewal:'2027-01-01',renewalDate:'2027-01-01'};
  const readFixed=async()=>(await db.get<{status:string;noShows?:number;events?:FixedEvent[]}>(opsScope('test_fixed_requests'),[id],{consistent:true}))[0];
  const publishAbsence=async(n:number,kind:string,startDate:string,endDate:string)=>{
    const id=opsId(n);
    const [existing]=await db.get<{status:string}>(opsScope('test_absences'),[id],{consistent:true});
    if(!existing){const result=await invoke('POST /api/admin/absences',opsOwner,{requestId:id,kind,startDate,endDate});assert(result.code===201);}
    const [draft]=await db.get<{status:string}>(opsScope('test_absences'),[id],{consistent:true});
    if(draft?.status==='draft'){const result=await invoke('POST /api/admin/absences/:id/publish',opsOwner,null,{id});assert(result.code===200&&result.data.inAppNotice&&!result.data.calendarSynced&&!result.data.externalSent);}
    const [published]=await db.get<{status:string}>(opsScope('test_absences'),[id],{consistent:true});
    assert(published?.status==='published');
  };
  try{
    if(phase===0){
      const body={requestId:id,weeks:1,firstAt};
      const first=await invoke('POST /api/fixed-requests',opsCustomer,body),replay=await invoke('POST /api/fixed-requests',opsCustomer,body);
      assert([200,201].includes(first.code)&&replay.data.replayed===true);
      const conflict=await invoke('POST /api/fixed-requests',opsOther,body);assert(conflict.code===409);
      const fixed=await readFixed();
      if(fixed?.status==='pending'){const decision=await invoke('POST /api/admin/fixed-requests/:id/decision',opsOwner,{decision:'approved'},{id});assert(decision.code===200&&!decision.data.externalBooking);}
      const own=await invoke('GET /api/appointment-requests',opsCustomer),other=await invoke('GET /api/appointment-requests',opsOther);
      assert(own.data.items.length===1&&own.data.items[0].status==='approved'&&own.data.items[0].occurrences.length===13&&!own.data.items[0].externalBooking&&other.data.items.length===0);
    }else if(phase===1){
      let fixed=await readFixed();
      if(!fixed?.events?.some(e=>e.action==='reschedule')){const changed=await invoke('POST /api/admin/fixed-requests/:id/attendance',opsOwner,{action:'reschedule',occurrenceAt:firstAt,proposedAt:movedAt},{id});assert(changed.code===200);}
      fixed=await readFixed();
      assert(fixed?.events?.some(e=>e.action==='reschedule'&&e.proposedAt===movedAt));
      if(fixed?.status==='approved'){
        const duplicate=await invoke('POST /api/admin/fixed-requests/:id/attendance',opsOwner,{action:'reschedule',occurrenceAt:movedAt,proposedAt:new Date(opsBase+3*opsDay).toISOString()},{id});assert(duplicate.code===400||duplicate.code===409);
      }
      now=opsBase+10*opsDay;
      for(const at of [movedAt,secondAt]){
        fixed=await readFixed();
        if(!fixed?.events?.some(e=>e.action==='noShow'&&e.occurrenceAt===at)){
          const missed=await invoke('POST /api/admin/fixed-requests/:id/attendance',opsOwner,{action:'noShow',occurrenceAt:at},{id});assert(missed.code===200);
        }
      }
      fixed=await readFixed();assert(fixed?.noShows===2&&fixed.status==='cancelledNoShows');
    }else if(phase===2){
      now=Date.parse('2026-12-10T10:00:00Z');
      await publishAbsence(1,'vacation','2026-12-12','2026-12-14');
      const result=await opsBilling.calendar(memberFixture,Date.parse('2026-12-13T10:00:00Z'));
      assert(result.freezeDays===3&&result.renewalDate==='2027-01-04'&&result.frozenToday);
    }else if(phase===3){
      now=Date.parse('2026-12-10T10:00:00Z');
      await publishAbsence(2,'dayOff','2026-12-11','2026-12-11');
      const result=await opsBilling.calendar(memberFixture,Date.parse('2026-12-11T10:00:00Z'));
      assert(result.freezeDays===3&&!result.frozenToday&&result.renewalDate==='2027-01-04');
      const content=await invoke('GET /api/business/test-content',opsCustomer);assert(content.data.messages.length===2);
      const key='message:absence-'+opsId(1);
      const wrong=await invoke('POST /api/notifications/read',opsCustomer,{keys:[key],expectedUserId:opsOther});assert(wrong.code===409);
      const marked=await invoke('POST /api/notifications/read',opsCustomer,{keys:[key,key],expectedUserId:opsCustomer});
      const own=await invoke('GET /api/notifications/read',opsCustomer),other=await invoke('GET /api/notifications/read',opsOther);
      assert(marked.code===200&&own.data.keys.length===1&&own.data.keys[0]===key&&other.data.keys.length===0);
      const invalid=await invoke('POST /api/notifications/read',opsCustomer,{keys:['<invalid>'],expectedUserId:opsCustomer});assert(invalid.code===400);
    }else throw Error('Invalid operational QA phase');
    await save(phase+1===opsNames.length?'passed':'running',[...state.results,opsNames[phase]],phase+1);
    return {statusCode:200};
  }catch(err){
    if(!isAppDatabaseError(err))await save('failed',state.results,phase);
    throw err;
  }
}

const appRoutes:RouterRoutes={
  ...billingRoutes,
  ...paidPilotRoutes,
  ...invitationRoutes,
  ...paidPersonalNoticeRoutes,
  ...paidPrivacyRoutes,
  ...rehearsalRoutes,
  ...recoveryRoutes,
  ...makePaidAppointmentRoutes(),
  ...onboardingRoutes,
  ...flexRoutes,
  'GET /api/admin/qa/manual-calendar-proof':[requireAuth(),requireCurrentOwner,()=>json(manualCalendarProof())],
  'GET /api/admin/qa/manual-calendar-integration':[requireAuth(),requireCurrentOwner,async()=>json(await manualCalendarIntegrationProof())],
  'GET /api/admin/qa/release-isolation':[requireAuth(),requireCurrentOwner,()=>json(releaseIsolationProof())],
  'GET /api/admin/pilot/readiness-summary':[requireAuth(),requireCurrentOwner,async()=>{
    const [workflow,manual,backup,paidFlex,paidCalendar,authorization,downgrade,rejoin,giftCycle,current,fullRestore]=await Promise.allSettled([
      finalWorkflowQAVerification(),
      manualCalendarIntegrationProof(),
      db.get<{day:string;complete:boolean;collectionCount:number;sampleRestored:boolean;verifiedAt:string}>('qa_ff_final_backup_proof',['v1'],{consistent:true}),paidFlexIntegrationProof(),paidCalendarProof(),commercialAuthorizationProof(),paidDowngradeProof(),paidRejoinProof(),paidFlexGiftCycleProof(),
      db.get<{status:string;productionChanged:boolean;verifiedAt:string;checks:string[]}>('qa_ff_current_paid_acceptance',['billing-current-v1','flex-current-v1','backup-current-v1'],{consistent:true}),
      db.get<{status:string;scope:string;collections:number;restored:number;productionChanged:boolean;verifiedAt:string}>('qa_ff_recovery_control_v1',['all-collections-v1'],{consistent:true})
    ]);
    const pure=manualCalendarProof(),isolation=releaseIsolationProof(),contract=runReleasePreflight();
    const restore=backup.status==='fulfilled'?backup.value[0]:null;
    const manualEvidence=manual.status==='fulfilled'?manual.value:null;
    const currentEvidence=current.status==='fulfilled'?current.value:[];
    const currentPassed=currentEvidence.length===3&&currentEvidence.every(p=>p?.status==='passed'&&p.productionChanged===false&&Number.isFinite(Date.parse(p.verifiedAt))&&Array.isArray(p.checks)&&p.checks.length>0);
    const recoveryEvidence=fullRestore.status==='fulfilled'?fullRestore.value[0]:null;
    const device=rehearsalProof(),manifest=recoveryManifestProof();
    return json({mode:'test',asOf:new Date().toISOString(),released:paidReleaseApproved(),actualCharges:false,calendarSynced:false,productionChanged:false,
      checks:[
        {name:'תפעול ללא Calmark',state:pure.passed===pure.total?'pass':'fail',note:pure.passed+'/'+pure.total+' בדיקות כללים; היומן החיצוני קובע'},
        {name:'אישור תורים, כפילות ואימות ידני בשרת מבודד',state:manualEvidence?.status==='passed'&&manualEvidence.checks.length===manualEvidence.total?'pass':manualEvidence?.status==='failed'?'fail':'pending',note:(manualEvidence?.checks.length||0)+'/'+(manualEvidence?.total||3)+' מקבצי שרת; לא נבדק מול יומן אמיתי'},
        {name:'מנויים, FLEX, תקבולים והפרדת מאגרים',state:workflow.status==='fulfilled'?'pass':'pending',note:workflow.status==='fulfilled'?'אסמכתאות שרת מבודדות קיימות; אין הכנסות אמת':'אסמכתת שרת מלאה לא אומתה'},
        {name:'גיבוי ושחזור',state:restore?.complete===true&&restore.collectionCount===backupCollections.length&&restore.sampleRestored===true?'pass':'pending',note:restore?'הסריקה המלאה והמדגם האחרונים שאומתו: '+restore.day+' ('+restore.collectionCount+' אוספים); לא גיבוי אמת או הוכחת שחזור מלא':'אין אסמכתת שחזור מלאה'},
        {name:'בקרת מעבר בין סביבות',state:isolation.passed===isolation.total?'pass':'fail',note:isolation.passed+'/'+isolation.total+' כללי סיווג נתיבים; נדרש אימות הרשאות אמיתי'},
        {name:'חוזה שחרור',state:contract.passed===contract.total?'pass':'fail',note:contract.passed+'/'+contract.total+' בדיקות סינתטיות בלבד'},
        {name:'הרשאות נתיבים מסחריים',state:authorization.status==='fulfilled'&&authorization.value.passed===authorization.value.total?'pass':'fail',note:authorization.status==='fulfilled'?authorization.value.passed+'/'+authorization.value.total+' בדיקות שער והרשאות; לא בדיקת משתמש מחובר':'לא אומת'},
        {name:'הורדת מסלול בחידוש ידני',state:downgrade.status==='fulfilled'&&downgrade.value.status==='passed'&&downgrade.value.checks.length===downgrade.value.total?'pass':'pending',note:'בדיקת שרת מבודדת בלבד; '+(downgrade.status==='fulfilled'?downgrade.value.checks.length:0)+'/4'},
        {name:'מחזור מנוי ידני · חידוש וביטול',state:rejoin.status==='fulfilled'&&rejoin.value.status==='passed'&&rejoin.value.checks.length===rejoin.value.total?'pass':'pending',note:'שרת מבודד בלבד; '+(rejoin.status==='fulfilled'?rejoin.value.checks.length:0)+'/4'},
        {name:'מחזור FLEX · מתנה וכרטיסייה חדשה',state:giftCycle.status==='fulfilled'&&giftCycle.value.status==='passed'&&giftCycle.value.checks.length===giftCycle.value.total?'pass':'pending',note:'שרת מבודד בלבד; '+(giftCycle.status==='fulfilled'?giftCycle.value.checks.length:0)+'/2'},
        {name:'התאמת יתרות, FLEX ויומן תקבולים',state:acceptanceRulesProof().passed===acceptanceRulesProof().total?'pass':'fail',note:'בדיקות קלט סינתטיות בלבד; השוואה לחשבון מחובר נדרשת'},
        {name:'מחירון ויעדי FLEX הנוכחיים · ראיות שרת',state:currentPassed?'pass':'pending',note:currentPassed?'שלוש אסמכתאות שרת מבודדות: מחירון, FLEX וגיבוי מעודכן':'טרם נמצאו כל שלוש אסמכתאות הבדיקה'},
        {name:'שחזור מסחרי סינתטי מלא',state:recoveryEvidence?.status==='passed'&&recoveryEvidence.scope==='synthetic'&&recoveryEvidence.collections===29&&recoveryEvidence.restored===29&&recoveryEvidence.productionChanged===false&&Number.isFinite(Date.parse(recoveryEvidence.verifiedAt))?'pass':'pending',note:'29 אוספים עם נתונים מדומים; לא גיבוי של לקוחות אמיתיים'},
        {name:'כללי מעבדת קבלה ומניפסט שחזור',state:device.passed===device.total&&manifest.passed===manifest.total?'pass':'fail',note:device.passed+'/'+device.total+' כללי הרשאה וסוג התראה · '+manifest.passed+'/'+manifest.total+' כללי גיבוי; לא מסירת Push'},
        {name:'בדיקת קבלה בחשבונות מחוברים',state:'pending',note:'נדרש אימות מנהל/לקוח במכשיר, תקנון ו-Push; אין פתיחת שער אוטומטית'},
        {name:'אימות גיבוי ראשון של מאגר אמת',state:'pending',note:'המאגר נעול. תרגול אינו תחליף לגיבוי ושחזור אמת לאחר קליטה מורשית'},
        {name:'אימות ספקים והחלטת תפעול',state:'pending',note:'תשובת AppDeploy לפרטיות וקטינים; תשובת Calmark או אישור תפעול ידני'},
        {name:'הכנת המשתתפים',state:'pending',note:'15 מקומות, עד 3 FLEX; בחירת חשבונות, בגירות והסכמה מחייבות מנהל'},
        {name:'FLEX ותורים מסחריים · רגרסיה מבודדת',state:paidFlex.status==='fulfilled'&&paidFlex.value.status==='passed'&&paidCalendar.status==='fulfilled'&&paidCalendar.value.status==='passed'?'pass':'pending',note:'FLEX '+(paidFlex.status==='fulfilled'?paidFlex.value.checks.length:0)+'/3 · תורים '+(paidCalendar.status==='fulfilled'?paidCalendar.value.checks.length:0)+'/3; ללא נתוני אמת'},
        {name:'אישור מסחרי',state:'pending',note:'נעול. נדרשת בדיקת קבלה בממשקי האמת, תנאים, הנהלת חשבונות ואישור מפורש'}
      ]});
  }],
  'GET /api/admin/qa/commercial-authorization':[requireAuth(),requireCurrentOwner,async()=>json(await commercialAuthorizationProof())],
  'GET /api/admin/qa/paid-calendar-proof':[requireAuth(),requireCurrentOwner,async()=>json(await paidCalendarProof())],
  'GET /api/admin/qa/paid-flex-proof':[requireAuth(),requireCurrentOwner,async()=>json(await paidFlexIntegrationProof())],
  'GET /api/admin/qa/flex-proof':[requireAuth(),requireCurrentOwner,async()=>json(await flexProof())],
  'GET /api/admin/qa/flex-integration-proof':[requireAuth(),requireCurrentOwner,async()=>json(await flexIntegrationProof())],
  'GET /api/admin/qa/flex-extra-proof':[requireAuth(),requireCurrentOwner,async()=>json(await flexExtraProof())],
  'GET /api/admin/qa/flex-backup-proof':[requireAuth(),requireCurrentOwner,async()=>json(await flexBackupProof())],
  ...operationsRoutes(),
  'GET /api/membership/revision':[requireAuth(),requirePilot,async ctx=>{
    const [m]=await db.get<{mode:string;revision:number}>('memberships',[ctx.user!.userId],{consistent:true});
    return json({revision:m?.mode==='test'?m.revision:null,mode:'test'});
  }],
  
  
  'GET /api/pilot/access': [requireAuth(), async ctx => json(await pilotAccess(ctx))],
  'GET /api/_healthcheck': [async () => json({ message: 'Success' })],

  'GET /api/membership/me': [
    requireAuth(),
    async (ctx) => {
      const [membership] = await db.get('memberships', [ctx.user!.userId], { consistent: true });
      const m=membership as {mode?:string;tier?:string;quota?:number;used?:number;penalty?:number;status?:string;giftRemaining?:number;renewalDate?:string}|null;
      return json({membership:m?.mode==='test'?{tier:m.tier,quota:m.quota,used:m.used,penalty:m.penalty,status:m.status||'active',giftRemaining:m.giftRemaining||0,renewalDate:m.renewalDate||null}:null,mode:'test'});
    },
  ],
  'GET /api/admin/memberships': [
    requireAuth(),
    requireCurrentOwner,
    async (ctx) => {
      if(ctx.query.memberId){
        const id=ctx.query.memberId;
        if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))return error('מזהה לקוח לא תקין',400);
        const m=await account(id);
        if(!m)return json({items:[],mode:'test'});
        const available=eligible(m);
        const [p]=await db.get<{alias?:string;firstName?:string;lastName?:string;phone?:string;cardNameEnglish?:string;marketingOptIn?:boolean;mode?:string}>('test_customer_profiles',[id],{consistent:true});
        const profile=p?.mode==='test'?{alias:p.firstName&&p.lastName?p.firstName+' '+p.lastName:p.alias,cardNameEnglish:p.cardNameEnglish,marketingOptIn:!!p.marketingOptIn}:null;
        return json({items:[{...m,profile,benefitsAvailable:available,availableRemaining:available?Math.max(0,m.quota-m.used-m.penalty):0}],mode:'test'});
      }
      const page = await db.list('memberships', { limit: 25, nextToken: ctx.query.cursor || undefined });
      const members=page.items.filter(raw=>(raw as Record<string,unknown>).mode==='test');
      const items=[];
      for(let i=0;i<members.length;i+=5){
        const current=await Promise.all(members.slice(i,i+5).map(raw=>account(raw.id)));
        for(const m of current){
          if(!m)continue;
          const available=eligible(m);
          items.push({...m,benefitsAvailable:available,availableRemaining:available?Math.max(0,m.quota-m.used-m.penalty):0});
        }
      }
      return json({ items, nextToken: page.nextToken, mode: 'test' });
    },
  ],
  'POST /api/admin/memberships': [
    requireAuth(),
    requireCurrentOwner,
    async (ctx) => {
      const body = ctx.body as { userId?: string; tier?: string } | null;
      const quotas: Record<string, number> = { BASIC: 2, PLUS: 3, VIP: 4 };
      if (!body || typeof body.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.userId) ||
          typeof body.tier !== 'string' || !Object.hasOwn(quotas, body.tier)) {
        return error('Invalid membership', 400);
      }
      if(body.userId!==ctx.user!.userId)return error('יש להשתמש באישור הידני עבור משתתף פיילוט',403);
      const [pilotControl]=await db.get<{paused:boolean}>('test_pilot_control',['global'],{consistent:true});
      if(pilotControl?.paused)return error('Pilot paused',409);
      const [created] = await db.tx.add('memberships', [{
        id: body.userId, tier: body.tier, quota: quotas[body.tier],
        used: 0, penalty: 0, revision: 0, mode: 'test', createdAt: new Date().toISOString(), history: [{ action: 'created', tier: body.tier, at: new Date().toISOString() }],
      }]);
      return created ? json({ id: created, mode: 'test' }, 201) : error('Membership already exists', 409);
    },
  ],
  'GET /api/admin/memberships/:id/redemption-receipt/:requestId': [
    requireAuth(),requireCurrentOwner,
    async ctx=>{
      const {id,requestId}=ctx.params;
      const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
      if(!uuid.test(id)||!uuid.test(requestId))return error('אסמכתא לא תקינה',400);
      const [r]=await db.get<{memberId:string;actorId:string;mode?:string;remaining:number;extra?:boolean;gift?:boolean}>('redemption_receipts',[requestId],{consistent:true});
      if(!r)return json({verified:false,mode:'test'});
      if(r.memberId!==id||r.actorId!==ctx.user!.userId||(r.mode!==undefined&&r.mode!=='test'))return error('אסמכתא אינה תואמת לחשבון הבדיקה',409);
      return json({verified:true,remaining:r.remaining,extra:!!r.extra,gift:!!r.gift,mode:'test'});
    }
  ],
  'POST /api/admin/memberships/:id/redeem': [
    requireAuth(),requireCurrentOwner,
    async ctx=>{
      const body=ctx.body as {requestId?:string;allowExtra?:boolean}|null;
      if(!body||typeof body.requestId!=='string'||(body.allowExtra!==undefined&&typeof body.allowExtra!=='boolean'))return error('Invalid request',400);
      try{return json(await redeemTestMember(ctx.params.id,ctx.user!.userId,body.requestId,body.allowExtra??false));}
      catch(e){if(e instanceof RedemptionRule)return json({error:e.message,code:e.code},e.status);if(isAppDatabaseError(e)){console.warn('TEST redemption database failure',e.code);return error('המימוש לא אומת בשרת ('+e.code+'). יש לשמור את האסמכתא המקורית.',503);}console.warn('TEST redemption unexpected failure');return error('המימוש לא אומת בשרת. יש לשמור את האסמכתא המקורית.',503);}
    }
  ],
  'POST /api/admin/memberships/:id/lifecycle': [
    requireAuth(),
    requireCurrentOwner,
    async (ctx) => {
      const id = ctx.params.id;
      const body = ctx.body as { requestId?: string; action?: string; tier?: string } | null;
      const quotas: Record<string, number> = { BASIC: 2, PLUS: 3, VIP: 4 };
      const prices: Record<string, number> = { BASIC: 185, PLUS: 270, VIP: 360 };
      if (!/^[0-9a-f-]{36}$/i.test(id) || !body || typeof body.requestId !== 'string' ||
          !/^[0-9a-f-]{36}$/i.test(body.requestId) ||
          !['change','renew','cancelAtRenewal'].includes(body.action || '')) return error('Invalid request', 400);
      const requestId = body.requestId;
      const action = body.action!;
      const tier = action === 'change' ? body.tier : undefined;
      if (action === 'change' && (typeof tier !== 'string' || !Object.hasOwn(quotas, tier))) return error('Invalid tier', 400);
      const actorId = ctx.user!.userId;
      const fingerprint = JSON.stringify([id, actorId, action, tier || null]);
      type Receipt = { fingerprint: string; result: Record<string, unknown> };
      const lookup = async () => (await db.get<Receipt>('lifecycle_receipts', [requestId], { consistent: true }))[0];
      const existing = await lookup();
      if (existing) return existing.fingerprint === fingerprint ? json(existing.result) : error('Request ID conflict', 409);
      return managerAction(id,actorId,body);
    },
  ],
  'POST /api/admin/memberships/:id/policy': [
    requireAuth(),
    requireCurrentOwner,
    async (ctx) => {
      const id = ctx.params.id;
      const b = ctx.body as { requestId?: string; action?: string; reason?: string } | null;
      if (!/^[0-9a-f-]{36}$/i.test(id) || !b || typeof b.requestId !== 'string' ||
          !/^[0-9a-f-]{36}$/i.test(b.requestId) || !['lateCancel','restore','restoreRedeem'].includes(b.action || '')) return error('Invalid request', 400);
      const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
      if (['restore','restoreRedeem'].includes(b.action || '') && (!reason || reason.length > 500)) return error('Restoration reason required', 400);
      const actorId = ctx.user!.userId;
      const fingerprint = JSON.stringify([id, actorId, b.action, reason]);
      type Receipt = { fingerprint: string; result: Record<string, unknown> };
      const lookup = async () => (await db.get<Receipt>('policy_receipts', [b.requestId!], { consistent: true }))[0];
      const existing = await lookup();
      if (existing) return existing.fingerprint === fingerprint ? json(existing.result) : error('Request ID conflict', 409);
      type Member = { tier: string; quota: number; used: number; penalty: number; revision: number; mode: string; status?: string; warning?: number; warningMonth?: string; warningCycle?: string; restored?: number; restoreMonth?: string; restoreCycle?: string; cycleId?: string; history?: unknown[] };
      const m = await account(id) as (Awaited<ReturnType<typeof account>> & Member);
      if (!m || !eligible(m)) return error('Active test membership required', 404);
      const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' }).format(new Date());
      if(![m.quota,m.used,m.penalty].every(n=>Number.isSafeInteger(n)&&n>=0)||m.used+m.penalty>m.quota)return error('Invalid balance; manager review required',409);
      const cycleKey = m.cycleId || 'legacy:'+month;
      const warning = m.warningMonth === month ? m.warning || 0 : 0;
      const restored = m.restoreCycle === cycleKey || (!m.restoreCycle && m.restoreMonth === month) ? m.restored || 0 : 0;
      const patch: Record<string, unknown> = { revision: m.revision + 1 };
      let outcome: string;
      let penalty = m.penalty, used = m.used;
      if (b.action === 'lateCancel') {
        if (warning === 0) outcome = 'warning';
        else if (m.quota - m.used - penalty > 0) { penalty++; outcome = 'deducted'; }
        else outcome = 'noBalance';
        Object.assign(patch, { warning: warning + 1, warningMonth: month, warningCycle: cycleKey, penalty });
      } else {
        if (restored >= (m.tier === 'VIP' ? 2 : 1)) return json({mode:'test',outcome:'restoreLimitReached',remaining:m.quota-m.used-m.penalty,applied:false});
        if(b.action==='restoreRedeem'){
          if(used<=0)return json({mode:'test',outcome:'nothingToRestore',remaining:m.quota-used-penalty,applied:false});
          used--;
          if(m.trackingSince)patch.serviceValue=Math.max(0,(m.serviceValue||0)-100);
        }else{
          if(penalty<=0)return json({mode:'test',outcome:'nothingToRestore',remaining:m.quota-used-penalty,applied:false});
          penalty--;
        }
        outcome = 'restored';
        Object.assign(patch, { used, penalty, restored: restored + 1, restoreMonth: month, restoreCycle: cycleKey });
      }
      const result = { mode: 'test', outcome, remaining: m.quota - used - penalty };
      patch.history = [{ action: outcome, actorId, remaining: result.remaining, ...(b.action==='lateCancel'?{}:{reason,restorationType:b.action==='restoreRedeem'?'redemption':'penalty'}), at: new Date().toISOString() }, ...(m.history || [])].slice(0,100);
      try {
        await db.transact([
          db.tx.update('memberships', [{ id, record: patch, if: { revision: m.revision } }], { patch: true }),
          db.tx.add('policy_receipts', [{ id: b.requestId, fingerprint, result, memberId: id, actorId, reason, createdAt: new Date().toISOString() }]),
        ]);
      } catch (err) {
        const saved = await lookup();
        if (saved?.fingerprint === fingerprint) return json(saved.result);
        throw err;
      }
      return json(result);
    },
  ],
  'GET /api/profile/me': [
    requireAuth(),
    async (ctx) => {
      const [profile] = await db.get('test_customer_profiles', [ctx.user!.userId], { consistent: true });
      return json({ profile:profile?.mode==='test'?profile:null, mode: 'test' });
    },
  ],
  'POST /api/profile/me': [
    requireAuth(), requirePilot,
    async (ctx) => {
      const b = ctx.body as { alias?: string; marketingOptIn?: boolean; cardNameEnglish?:string; expectedRevision?:number } | null;
      if (!b || typeof b.alias !== 'string' || !/^TEST-[A-Za-z0-9 -]{1,40}$/.test(b.alias) ||
          typeof b.marketingOptIn !== 'boolean') return error('יש להזין כינוי בדיקה בלבד המתחיל ב-TEST-', 400);
      const name=typeof b.cardNameEnglish==='string'?b.cardNameEnglish.trim().replace(/\s+/g,' '):undefined;
      if(b.cardNameEnglish!==undefined&&(name===undefined||(name!==''&&(!/^[A-Za-z][A-Za-z .'-]{0,59}$/.test(name)||!/[A-Za-z] [A-Za-z]/.test(name)))))return error('יש להזין שם פרטי ומשפחה באנגלית או להשאיר ריק',400);
      const id = ctx.user!.userId;
      const [old] = await db.get<{ revision: number; mode:string }>('test_customer_profiles', [id], { consistent: true });
      if(old&&old.mode!=='test')return error('חשבון בדיקה נדרש',409);
      if(b.expectedRevision!==undefined&&(!Number.isInteger(b.expectedRevision)||b.expectedRevision!==(old?.revision??-1)))return error('הפרופיל השתנה במכשיר אחר. יש לרענן לפני שמירה.',409);
      const fields = { alias: b.alias, marketingOptIn: b.marketingOptIn, ...(name!==undefined?{cardNameEnglish:name}:{}), updatedAt: new Date().toISOString(), mode: 'test' };
      if (old) {
        await db.transact([db.tx.update('test_customer_profiles', [{ id, record: { ...fields, revision: old.revision + 1 }, if: { revision: old.revision } }], { patch: true })]);
      } else {
        const [created] = await db.tx.add('test_customer_profiles', [{ id, ...fields, revision: 0 }]);
        if (!created) return error('Profile changed; retry', 409);
      }
      return json({ saved: true, mode: 'test' });
    },
  ],
  'POST /api/profile/card-name': [
    requireAuth(), requirePilot,
    async(ctx)=>{
      const b=ctx.body as {name?:string}|null;
      const name=typeof b?.name==='string'?b.name.trim().replace(/\s+/g,' '):'';
      if(!/^[A-Za-z][A-Za-z .'-]{0,59}$/.test(name)||!/[A-Za-z] [A-Za-z]/.test(name))return error('Enter first and last name in English',400);
      const id=ctx.user!.userId;
      const [old]=await db.get<{revision:number}>('test_customer_profiles',[id],{consistent:true});
      const fields={cardNameEnglish:name,updatedAt:new Date().toISOString(),mode:'test'};
      if(old)await db.transact([db.tx.update('test_customer_profiles',[{id,record:{...fields,revision:old.revision+1},if:{revision:old.revision}}],{patch:true})]);
      else {const [created]=await db.tx.add('test_customer_profiles',[{id,...fields,alias:'TEST-Member',marketingOptIn:false,revision:0}]);if(!created)return error('Profile changed; retry',409);}
      return json({saved:true,mode:'test'});
    },
  ],
  'GET /api/admin/customers': [
    requireAuth(),
    requireCurrentOwner,
    async (ctx) => {
      const memberId = ctx.query.memberId;
      type CustomerProfile = {id?:string;mode:string;alias?:string;firstName?:string;lastName?:string;phone?:string;marketingOptIn?:boolean;__appdeploy_ddb_id?:string};
      const validId = (id:unknown): id is string => typeof id==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
      const project = (id:string,p?:CustomerProfile|null) => ({
        id, mode:'test', alias:p?.alias || 'TEST-Member',
        firstName:p?.firstName || '', lastName:p?.lastName || '', phone:p?.phone || '',
        marketingOptIn:p?.marketingOptIn === true
      });
      if (memberId !== undefined) {
        if (!validId(memberId) || memberId === ctx.user!.userId) return error('Invalid test customer ID',400);
        const [[profile],[participant]] = await Promise.all([
          db.get<CustomerProfile>('test_customer_profiles',[memberId],{consistent:true}),
          db.get<{mode:string}>('test_pilot_participants',[memberId],{consistent:true})
        ]);
        if ((profile && profile.mode !== 'test') || (participant && participant.mode !== 'test')) return error('Test customer required',409);
        return json({items:profile || participant ? [project(memberId,profile)] : [],mode:'test'});
      }
      const page = await db.list<CustomerProfile>('test_customer_profiles', {limit:10,nextToken:ctx.query.cursor || undefined,appdeploy_system_id:true});
      const items = [];
      let skipped = 0;
      for (const p of page.items) {
        if (p?.mode !== 'test') continue;
        const id = p.__appdeploy_ddb_id || p.id;
        if (!validId(id) || (p.id && p.id !== id)) { skipped++; continue; }
        if (id === ctx.user!.userId) continue;
        items.push(project(id,p));
      }
      return json({items,nextToken:page.nextToken,skipped,mode:'test'});
    },
  ],
  'GET /api/admin/customers/:id/notes': [
    requireAuth(),
    requireCurrentOwner,
    async (ctx) => {
      const [record] = await db.get('test_customer_notes', [ctx.params.id], { consistent: true });
      return json({ record, mode: 'test' });
    },
  ],
  'POST /api/admin/customers/:id/notes': [
    requireAuth(),
    requireCurrentOwner,
    async (ctx) => {
      const id = ctx.params.id;
      const b = ctx.body as { note?: string } | null;
      if (!b || typeof b.note !== 'string' || b.note.length > 1000) return error('Invalid note', 400);
      const [profile] = await db.get('test_customer_profiles', [id], { consistent: true });
      if (!profile) return error('Test customer not found', 404);
      const [old] = await db.get<{ revision: number }>('test_customer_notes', [id], { consistent: true });
      const fields = { note: b.note.trim(), actorId: ctx.user!.userId, updatedAt: new Date().toISOString() };
      if (old) {
        await db.transact([db.tx.update('test_customer_notes', [{ id, record: { ...fields, revision: old.revision + 1 }, if: { revision: old.revision } }], { patch: true })]);
      } else {
        const [created] = await db.tx.add('test_customer_notes', [{ id, ...fields, revision: 0 }]);
        if (!created) return error('Note changed; retry', 409);
      }
      return json({ saved: true, mode: 'test' });
    },
  ],
  
  
  'GET /api/appointment-requests/:kind/:id': [
    requireAuth(),
    async(ctx)=>{
      const {kind,id}=ctx.params;
      if(!['fixed','change'].includes(kind)||! /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
        return error('אסמכתא לא תקינה',400);
      const [r]=await db.get<{customerId:string;mode:string;status:string;firstAt?:string;weeks?:number;action?:string;appointmentAt?:string;proposedAt?:string|null;decidedAt?:string}>(
        kind==='fixed'?'test_fixed_requests':'test_appointment_changes',[id],{consistent:true});
      if(!r||r.mode!=='test'||r.customerId!==ctx.user!.userId)
        return error('הבקשה לא נמצאה בחשבון שלך',404);
      const effective=kind==='fixed'?fixedPolicy(r,await account(ctx.user!.userId)):{...r,holdUntil:null};
      return json({id,kind,status:effective.status,holdUntil:effective.holdUntil,firstAt:r.firstAt,weeks:r.weeks,action:r.action,
        appointmentAt:r.appointmentAt,proposedAt:r.proposedAt,externalBooking:false,mode:'test'});
    },
  ],
  'GET /api/admin/fixed-requests': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      try{
        const page = await db.list<FixedSeries & {customerId:string;mode:string;revision:number}>('test_fixed_requests',{limit:25,nextToken:ctx.query.cursor || undefined});
        const now=Date.now(),items=[];
        const absenceRows=page.items.some(r=>r.mode==='test'&&r.status==='approved')?await publishedAbsences(name=>name):[];
        for(const r of page.items){
          if(r.mode!=='test')continue;
          // Only approved series can be affected by membership hold/cancellation.
          const m=r.status==='approved'&&r.decidedAt?await account(String(r.customerId),now):null;
          const effective=fixedPolicy(r as unknown as FixedSeries,m,now);
          items.push({...r,status:effective.status,holdUntil:effective.holdUntil,occurrences:fixedOccurrences(effective,now).map(o=>({...o,...occurrenceStatus(o,r.manualChecks,blockedOccurrence(o.at,absenceRows))})),pastOccurrences:fixedOccurrences(effective,now-90*86400000).filter(x=>Date.parse(x.at)<now)});
        }
        const ids=[...new Set(items.map(r=>String(r.customerId)))];
        if(ids.length){try{const profiles=await db.get<{mode:string;firstName?:string;lastName?:string;alias?:string}>('test_customer_profiles',ids,{consistent:true});for(const item of items){const p=profiles[ids.indexOf(String(item.customerId))];Object.assign(item,{customerName:p?.mode==='test'?(p.firstName&&p.lastName?p.firstName+' '+p.lastName:p.alias||null):null});}}catch{/* IDs remain available if name read fails. */}}
        return json({items,nextToken:page.nextToken,mode:'test'});
      }catch(e){
        const code=isAppDatabaseError(e)?e.code:'unexpected';
        return error('fixed-requests: '+code,code==='AppDatabaseQuotaExceeded'?429:503);
      }
    },
  ],
  'POST /api/fixed-requests/:id/withdraw': [
    requireAuth(),requirePilot,
    async(ctx)=>{
      const id=ctx.params.id;
      const [r]=await db.get<{customerId:string;mode:string;status:string;revision:number}>('test_fixed_requests',[id],{consistent:true});
      if(!r||r.mode!=='test'||r.customerId!==ctx.user!.userId)return error('הבקשה לא נמצאה בחשבון שלך',404);
      if(r.status==='withdrawn')return json({status:'withdrawn',mode:'test'});
      if(r.status!=='pending')return error('ניתן למשוך רק בקשה שטרם אושרה',409);
      await db.transact([db.tx.update('test_fixed_requests',[{id,record:{status:'withdrawn',revision:r.revision+1,decidedAt:new Date().toISOString()},if:{revision:r.revision,status:'pending'}}],{patch:true})]);
      return json({status:'withdrawn',mode:'test'});
    },
  ],
  'POST /api/admin/fixed-requests/:id/cancel': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;const reason=(ctx.body as {reason?:string}|null)?.reason;
      if(typeof reason!=='string'||!reason.trim()||reason.length>500)return error('נדרשת סיבת ביטול',400);
      const [r]=await db.get<{mode:string;status:string;revision:number}>('test_fixed_requests',[id],{consistent:true});
      if(!r||r.mode!=='test')return error('בקשת בדיקה לא נמצאה',404);
      if(r.status==='cancelled')return json({status:'cancelled',mode:'test'});
      if(r.status!=='approved')return error('נדרשת סדרה מאושרת',409);
      await db.transact([db.tx.update('test_fixed_requests',[{id,record:{status:'cancelled',revision:r.revision+1,cancelReason:reason.trim(),cancelledAt:new Date().toISOString(),cancelledBy:ctx.user!.userId},if:{revision:r.revision,status:'approved'}}],{patch:true})]);
      return json({status:'cancelled',externalBooking:false,mode:'test'});
    },
  ],
  
  'POST /api/appointment-change-requests': [
    requireAuth(), requirePilot,
    async (ctx) => {
      const b = ctx.body as { requestId?:string; appointmentAt?:string; action?:string; proposedAt?:string } | null;
      if (!b || typeof b.requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.requestId) ||
          !['cancel','reschedule'].includes(b.action || '') || typeof b.appointmentAt !== 'string') return error('Invalid request',400);
      const at = Date.parse(b.appointmentAt);
      const proposed = b.action === 'reschedule' ? Date.parse(b.proposedAt || '') : null;
      if(!Number.isFinite(at)||(proposed!==null&&!Number.isFinite(proposed)))return error('מועד לא תקין',400);
      const appointmentAt=new Date(at).toISOString(),proposedAt=proposed===null?null:new Date(proposed).toISOString();
      const replay=async()=>{
        const [r]=await db.get<{customerId:string;mode:string;action:string;appointmentAt:string;proposedAt:string|null;status:string}>('test_appointment_changes',[b.requestId!],{consistent:true});
        if(!r)return null;
        if(r.mode!=='test'||r.customerId!==ctx.user!.userId||r.action!==b.action||r.appointmentAt!==appointmentAt||r.proposedAt!==proposedAt)return error('האסמכתא אינה מתאימה לבקשה',409);
        return json({id:b.requestId,status:r.status,replayed:true,mode:'test'});
      };
      const existing=await replay();if(existing)return existing;
      if (at <= Date.now()) return error('יש לבחור תור עתידי',400);
      if (proposed !== null && (proposed <= Date.now() || proposed > Date.now()+90*86400000 || proposed===at)) return error('יש לבחור מועד חלופי שונה ועתידי בטווח 90 יום',400);
      try{
        const index=await appointmentIndexWrite(ctx.user!.userId,'change',b.requestId,undefined,{action:b.action,appointmentAt,proposedAt});
        if(index.duplicate)return json({id:index.duplicate.id,status:index.duplicate.status,duplicate:true,requestedId:b.requestId,mode:'test'});
        await db.transact([db.tx.add('test_appointment_changes',[{id:b.requestId,customerId:ctx.user!.userId,action:b.action,appointmentAt,proposedAt,reportedLate:at-Date.now()<=30*60000,status:'pendingVerification',mode:'test',createdAt:new Date().toISOString()}]),...index.ops!]);
        return json({id:b.requestId,status:'pendingVerification',mode:'test'},201);
      }catch(e){const saved=await replay();if(saved)return saved;throw e;}
    },
  ],
  'GET /api/admin/appointment-change-requests': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      const page = await db.list('test_appointment_changes',{limit:25,nextToken:ctx.query.cursor || undefined});
      return json({items:page.items,nextToken:page.nextToken,mode:'test'});
    },
  ],
  
  'GET /api/admin/absences': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      try{
        const page=await db.list('test_absences',{limit:25,nextToken:ctx.query.cursor || undefined});
        return json({items:page.items.filter(r=>r.mode==='test'),nextToken:page.nextToken,mode:'test'});
      }catch(e){
        const code=isAppDatabaseError(e)?e.code:'unexpected';
        return error('absences: '+code,code==='AppDatabaseQuotaExceeded'?429:503);
      }
    },
  ],
  'POST /api/admin/billing-preview': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      const b=ctx.body as {anchorDay?:number;month?:string;failedAt?:string;asOf?:string;appointmentAt?:string}|null;
      if(!b||!Number.isInteger(b.anchorDay)||b.anchorDay!<1||b.anchorDay!>31||typeof b.month!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(b.month))return error('Invalid billing calendar',400);
      const [year,month]=b.month.split('-').map(Number);
      const due=(offset:number)=>{
        const first=new Date(Date.UTC(year,month-1+offset,1));
        const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
        return new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),Math.min(b.anchorDay!,last))).toISOString().slice(0,10);
      };
      const dateBefore=(date:string,days:number)=>new Date(Date.parse(date+'T00:00:00Z')-days*86400000).toISOString().slice(0,10);
      const renewalDate=due(0);
      const asOf=b.asOf===undefined?Date.now():Date.parse(b.asOf);
      const failed=b.failedAt===undefined?null:Date.parse(b.failedAt);
      if(!Number.isFinite(asOf)||(failed!==null&&(!Number.isFinite(failed)||failed>asOf)))return error('Invalid failure dates',400);
      const elapsed=failed===null?0:asOf-failed;
      const payment=failed===null?{state:'noFailure',graceEnds:null,stopAutoRenewAt:null}:{
        state:elapsed>=30*86400000?'inactive':elapsed>=72*3600000?'graceExpired':'pendingGrace',
        graceEnds:new Date(failed+72*3600000).toISOString(),
        stopAutoRenewAt:new Date(failed+30*86400000).toISOString(),
        benefitsAvailable:false,refreshQuota:false
      };
      const appointment=b.appointmentAt===undefined?null:Date.parse(b.appointmentAt);
      if(appointment!==null&&!Number.isFinite(appointment))return error('Invalid appointment',400);
      const reminders=[
        {kind:'renewal7d',date:dateBefore(renewalDate,7)},
        {kind:'renewal1d',date:dateBefore(renewalDate,1)},
        ...(appointment===null?[]:[{kind:'appointment24h',at:new Date(appointment-24*3600000).toISOString()},{kind:'appointment2h',at:new Date(appointment-2*3600000).toISOString()}])
      ];
      return json({mode:'test',anchorDay:b.anchorDay,renewalDate,nextRenewalDate:due(1),payment,reminders,charged:false,notificationsSent:false});
    },
  ],
  'POST /api/admin/business-drafts': [
    requireAuth(), requireCurrentOwner,
    async (ctx) => {
      const b=ctx.body as Record<string,unknown>|null;
      if(!b||typeof b.requestId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.requestId))return error('Invalid request',400);
      const kind=b.kind;
      let fields:Record<string,unknown>;
      const short=(v:unknown,max:number)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
      const amount=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=10000&&Number.isInteger(v*100);
      if(kind==='prices'){
        if(!amount(b.basic)||!amount(b.plus)||!amount(b.vip)||!amount(b.beard)||Number(b.basic)<=0||Number(b.plus)<=Number(b.basic)||Number(b.vip)<=Number(b.plus))return error('Invalid prices',400);
        fields={basic:b.basic,plus:b.plus,vip:b.vip,beard:b.beard,requiresNotice:true};
      }else if(kind==='benefit'){
        if(typeof b.customerId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.customerId)||!['oneOff','recurring','gift'].includes(String(b.benefitType)))return error('Invalid benefit',400);
        const [profile]=await db.get('test_customer_profiles',[b.customerId],{consistent:true});
        if(!profile)return error('Test customer required',404);
        if(b.benefitType==='gift'?(!Number.isInteger(b.value)||Number(b.value)<1||Number(b.value)>20):(!amount(b.value)||Number(b.value)<=0))return error('Invalid benefit value',400);
        if(b.reason!==undefined&&!short(b.reason,500))return error('Invalid benefit reason',400);
        fields={customerId:b.customerId,benefitType:b.benefitType,value:b.value,...(typeof b.reason==='string'?{reason:b.reason.trim()}:{})};
      }else if(kind==='message'){
        if(!short(b.message,1000)||(b.title!==undefined&&!short(b.title,80))||!['all','BASIC','PLUS','VIP','FLEX','individual'].includes(String(b.audience)))return error('Invalid message',400);
        if(b.audience==='individual'){
          if(typeof b.customerId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.customerId))return error('Invalid customer',400);
          const [profile]=await db.get('test_customer_profiles',[b.customerId],{consistent:true});
          if(!profile)return error('Test customer required',404);
        }
        const start=typeof b.startAt==='string'?Date.parse(b.startAt):NaN;
        const end=typeof b.endAt==='string'?Date.parse(b.endAt):NaN;
        if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return error('Invalid schedule',400);
        fields={message:b.message,...(typeof b.title==='string'?{title:b.title.trim()}:{}),audience:b.audience,customerId:b.audience==='individual'?b.customerId:null,startAt:new Date(start).toISOString(),endAt:new Date(end).toISOString()};
      }else if(kind==='serviceConfig'){
        if(!serviceKeys.every(k=>amount(b[k])&&Number(b[k])>0)||!validBookingLink(b.bookingLink)||!['renewal7d','renewal1d','appointment24h','appointment2h'].every(k=>typeof b[k]==='boolean'))return error('Invalid service settings',400);
        fields=serviceConfig(b);
      }else if(kind==='business'){
        if(!short(b.name,100)||!short(b.address,250)||!short(b.hours,500)||!short(b.supportHours,500)||!short(b.phone,40)||!short(b.whatsapp,40))return error('Invalid business settings',400);
        fields={name:b.name,address:b.address,hours:b.hours,supportHours:b.supportHours,phone:b.phone,whatsapp:b.whatsapp};
      }else return error('Invalid draft type',400);
      const record={id:b.requestId,kind,...fields,status:'draft',mode:'test',createdAt:new Date().toISOString()};
      const replay=async()=>{const [old]=await db.get<Record<string,unknown>>('test_business_drafts',[String(b.requestId)],{consistent:true});
        if(!old)return null;
        if(old.mode!=='test'||old.kind!==kind||Object.entries(fields).some(([k,v])=>old[k]!==v))return error('אסמכתא שייכת לתוכן אחר',409);
        return json({id:b.requestId,status:old.status,mode:'test',replayed:true});
      };
      const prior=await replay();if(prior)return prior;
      try{const [created]=await db.tx.add('test_business_drafts',[record]);
        return created?json({id:created,status:'draft',mode:'test'},201):await replay()||json({error:'השמירה לא אומתה',code:'FF_OUTCOME_UNKNOWN'},409);
      }catch(e){const existing=await replay();if(existing)return existing;throw e;}
    },
  ],
  'POST /api/admin/business-drafts/:id/edit-message': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id,b=ctx.body as Record<string,unknown>|null;
      if(!b||typeof b.message!=='string'||!b.message.trim()||b.message.length>1000||(b.title!==undefined&&(typeof b.title!=='string'||!b.title.trim()||b.title.length>80))||!['all','BASIC','PLUS','VIP','FLEX','individual'].includes(String(b.audience)))return error('הודעה או קהל יעד לא תקינים',400);
      const start=typeof b.startAt==='string'?Date.parse(b.startAt):NaN,end=typeof b.endAt==='string'?Date.parse(b.endAt):NaN;
      if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return error('טווח פרסום לא תקין',400);
      const [old]=await db.get<Record<string,unknown>>('test_business_drafts',[id],{consistent:true});
      if(!old||old.kind!=='message'||old.mode!=='test'||!['draft','published','hidden'].includes(String(old.status)))return error('הודעה לא נמצאה',404);
      if(old.status!==b.expectedStatus||(old.updatedAt??null)!==b.expectedUpdatedAt)return error('ההודעה השתנתה. יש לרענן.',409);
      if(b.audience==='individual'){
        if(typeof b.customerId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.customerId))return error('מזהה לקוח לא תקין',400);
        const [profile]=await db.get('test_customer_profiles',[b.customerId],{consistent:true});if(!profile)return error('חשבון לקוח לא נמצא',404);
      }
      const [ok]=await db.tx.update('test_business_drafts',[{id,record:{message:b.message.trim(),...(typeof b.title==='string'?{title:b.title.trim()}:{}),audience:b.audience,customerId:b.audience==='individual'?b.customerId:null,startAt:new Date(start).toISOString(),endAt:new Date(end).toISOString(),updatedAt:new Date().toISOString(),updatedBy:ctx.user!.userId},if:{status:old.status,updatedAt:old.updatedAt}}],{patch:true});
      return ok?json({saved:true,mode:'test',externalSent:false}):error('ההודעה השתנתה. יש לרענן.',409);
    },
  ],
  'GET /api/admin/owner-settings-preview': [
    requireAuth(),requireCurrentOwner,
    async()=>{
      const now=Date.now(),prices=await currentPrices(now);
      let cursor:string|undefined,settings:Record<string,unknown>|null=null,beard:number|null=null,latest='',pages=0;
      let services:Record<string,unknown>|null=null,servicesAt='';
      do{
        const p=await db.list('test_business_drafts',{limit:50,nextToken:cursor});
        for(const raw of p.items){
          const d=raw as Record<string,unknown>;
          if(d.mode!=='test')continue;
          if(d.kind==='business'&&d.status==='published'&&(!settings||String(d.publishedAt)>String(settings.publishedAt)))settings={name:d.name,address:d.address,hours:d.hours,supportHours:d.supportHours,phone:d.phone,whatsapp:d.whatsapp,publishedAt:d.publishedAt};
          if(d.kind==='serviceConfig'&&d.status==='published'&&String(d.publishedAt)>servicesAt){services=serviceConfig(d);servicesAt=String(d.publishedAt);}
          if(d.kind==='prices'&&d.status==='scheduled'&&typeof d.effectiveAt==='string'&&Date.parse(d.effectiveAt)<=now&&d.effectiveAt>latest){latest=d.effectiveAt;beard=typeof d.beard==='number'?d.beard:null;}
        }
        cursor=p.nextToken;pages++;
      }while(cursor&&pages<20);
      return json({mode:'test',prices,settings,services:services||defaultServiceConfig,servicesPublished:!!services,beard,partial:!!cursor,asOf:new Date(now).toISOString()});
    }
  ],
  'GET /api/admin/referral-overview': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      type WalletRow={mode:string;code:string;revision:number;balance:number;earnedMonth:string;earnedThisMonth:number;lifetimeRewarded?:boolean};
      const memberId=ctx.query.memberId;
      if(memberId!==undefined&&(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(memberId)||memberId===ctx.user!.userId))return error('מזהה חשבון בדיקה אינו תקין',400);
      const page=memberId?null:await db.list<WalletRow>('test_referral_wallets',{limit:10,nextToken:ctx.query.cursor||undefined});
      const direct=memberId?(await db.get<WalletRow>('test_referral_wallets',[memberId],{consistent:true}))[0]:null;
      const rows=memberId?(direct?[{...direct,id:memberId}]:[]):page?.items||[];
      const items=[];
      for(const w of rows){
        if(w.mode!=='test'||!Number.isFinite(w.balance)||w.balance<0||!Number.isFinite(w.earnedThisMonth)||w.earnedThisMonth<0||typeof w.id!=='string')continue;
        const [p]=await db.get<{mode:string;alias?:string;firstName?:string;lastName?:string}>('test_customer_profiles',[w.id],{consistent:true});
        const name=p?.mode==='test'?(p.firstName&&p.lastName?p.firstName+' '+p.lastName:p.alias||'לקוח בדיקה'):'לקוח בדיקה';
        items.push({id:w.id,name,balance:w.balance,lifetimeRewarded:await lifetimeRewarded(name=>name,w,w.id)});
      }
      return json({mode:'test',items,nextToken:page?.nextToken,lifetimeCap:30,reward:30});
    }
  ],
  'GET /api/admin/business-drafts': [
    requireAuth(), requireCurrentOwner,
    async(ctx)=>{
      const page=await db.list('test_business_drafts',{limit:25,nextToken:ctx.query.cursor||undefined});
      const items=page.items.filter(d=>d.mode==='test');
      const ids=[...new Set(items.map(d=>d.customerId).filter((id):id is string=>typeof id==='string'&&!!id))];
      const names=new Map<string,string>();
      if(ids.length){
        try{
          const profiles=await db.get<{mode:string;firstName?:string;lastName?:string;alias?:string}>('test_customer_profiles',ids,{consistent:true});
          profiles.forEach((p,i)=>{if(p?.mode==='test')names.set(ids[i],p.firstName&&p.lastName?p.firstName+' '+p.lastName:p.alias||'חשבון בדיקה');});
        }catch{/* History remains available; display account suffix if name could not be verified. */}
      }
      return json({items:items.map(d=>({...d,customerName:names.get(String(d.customerId))||null})),nextToken:page.nextToken,mode:'test'});
    },
  ],
  'POST /api/pilot/feedback': [
    requireAuth(), requirePilot,
    async(ctx)=>{
      const b=ctx.body as {requestId?:string;kind?:string;message?:string;rating?:number}|null;
      if(!b||typeof b.requestId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.requestId)||!['feedback','bug'].includes(b.kind||'')||typeof b.message!=='string'||!b.message.trim()||b.message.length>2000||(b.kind==='feedback'&&(!Number.isInteger(b.rating)||b.rating!<1||b.rating!>5)))return error('Invalid feedback',400);
      const id=b.requestId,customerId=ctx.user!.userId,kind=b.kind,message=b.message.trim(),rating=kind==='feedback'?b.rating:null;
      const replay=async()=>{
        const [old]=await db.get<{customerId:string;kind:string;message:string;rating:number|null;mode:string;status:string}>('test_pilot_feedback',[id],{consistent:true});
        if(!old)return null;
        return old.mode==='test'&&old.customerId===customerId&&old.kind===kind&&old.message===message&&old.rating===rating?json({id,status:old.status,replayed:true,mode:'test'}):error('האסמכתא כבר שייכת לדיווח אחר',409);
      };
      const old=await replay();if(old)return old;
      try{
        const [created]=await db.tx.add('test_pilot_feedback',[{id,customerId,kind,message,rating,status:'open',mode:'test',createdAt:new Date().toISOString()}]);
        if(created)return json({id,status:'open',mode:'test'},201);
      }catch(e){const saved=await replay();if(saved)return saved;throw e;}
      return await replay()||json({error:'הדיווח לא אומת, יש לנסות שוב',code:'FF_OUTCOME_UNKNOWN'},409);
    },
  ],
  'GET /api/admin/qa/calmark-vault-proof':[requireAuth(),requireCurrentOwner,async()=>json(await vaultFixtureProof())],
  'GET /api/admin/calmark-vault':[requireAuth(),requireCurrentOwner,vaultMeta],
  'GET /api/admin/calmark-vault/data':[requireAuth(),requireCurrentOwner,vaultRead],
  'POST /api/admin/calmark-vault':[requireAuth(),requireCurrentOwner,vaultSave],
  'POST /api/admin/calmark-vault/clear':[requireAuth(),requireCurrentOwner,vaultClear],
  'GET /api/admin/pilot/roster':[requireAuth(),requireCurrentOwner,getPilotRoster],
  'GET /api/admin/pilot/release-preflight':[requireAuth(),requireCurrentOwner,async()=>json(runReleasePreflight())],
  'GET /api/admin/qa/acceptance-account':[requireAuth(),requireCurrentOwner,acceptanceAudit],
  'GET /api/admin/qa/acceptance-account/:memberId':[requireAuth(),requireCurrentOwner,acceptanceAudit],
  'POST /api/admin/pilot/roster':[requireAuth(),requireCurrentOwner,savePilotRoster],
  'POST /api/admin/pilot/participants': [
    requireAuth(),requireCurrentOwner,
    enroll,
  ],
  'POST /api/admin/pilot/participants/:id/access': [
    requireAuth(),requireCurrentOwner,changeParticipantAccess,
  ],
  'GET /api/admin/pilot/overview': [
    requireAuth(),requireCurrentOwner,
    async()=>{
      const now=Date.now();
      const [[control],[checkpoint]]=await Promise.all([db.get<{paused:boolean;at?:string}>('test_pilot_control',['global'],{consistent:true}),db.get<{day:string;complete:boolean;updatedAt?:string}>('test_backup_checkpoint',['global'],{consistent:true})]);
      const participants={active:0,suspended:0,expired:0,other:0},feedback={openBugs:0,openFeedback:0,resolved:0};
      let cursor:string|undefined;let pages=0;
      do{
        const page=await db.list<{mode:string;status:string;startAt:string;endAt:string}>('test_pilot_participants',{limit:50,nextToken:cursor});
        for(const p of page.items){
          if(p.mode!=='test')continue;
          if(Date.parse(p.endAt)<=now)participants.expired++;
          else if(Date.parse(p.startAt)<=now&&p.status==='active')participants.active++;
          else if(Date.parse(p.startAt)<=now&&p.status==='suspended')participants.suspended++;
          else participants.other++;
        }cursor=page.nextToken;pages++;
      }while(cursor&&pages<5);
      const participantsPartial=!!cursor;cursor=undefined;pages=0;
      do{
        const page=await db.list<{mode:string;status:string;kind:string}>('test_pilot_feedback',{limit:50,nextToken:cursor});
        for(const r of page.items){
          if(r.mode!=='test')continue;
          if(r.status==='open'&&r.kind==='bug')feedback.openBugs++;
          else if(r.status==='open'&&r.kind==='feedback')feedback.openFeedback++;
          else if(r.status==='resolved')feedback.resolved++;
        }cursor=page.nextToken;pages++;
      }while(cursor&&pages<5);
      const [proof]=checkpoint?await db.get('test_restore_proofs',['daily:'+checkpoint.day],{consistent:true}):[null];
      return json({mode:'test',capacity:15,durationDays:30,participants,feedback,participantsPartial,feedbackPartial:!!cursor,paused:!!control?.paused,backup:checkpoint?{day:checkpoint.day,complete:checkpoint.complete,updatedAt:checkpoint.updatedAt}:null,restoreSample:proof?.mode==='test'&&Number(proof.count)>0?{count:proof.count,verifiedAt:proof.verifiedAt}:null,asOf:new Date(now).toISOString(),externalReleaseApproved:false});
    },
  ],
  'GET /api/admin/pilot/participants': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{const p=await db.list('test_pilot_participants',{limit:25,nextToken:ctx.query.cursor||undefined});return json({items:p.items,nextToken:p.nextToken,mode:'test'});},
  ],
  'GET /api/admin/pilot/feedback': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{const p=await db.list('test_pilot_feedback',{limit:25,nextToken:ctx.query.cursor||undefined});return json({items:p.items,nextToken:p.nextToken,mode:'test'});},
  ],
  'GET /api/admin/dashboard-preview': [
    requireAuth(),requireCurrentOwner,
    async()=>{
      const now=Date.now();
      const month=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit'}).format(new Date(now));
      const monthOf=(at:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit'}).format(new Date(at));
      const prices=await currentPrices(now);
      const counts:Record<string,number>={BASIC:0,PLUS:0,VIP:0};
      const followUp:{id:string;tier:string;lastVisit:string;days:number}[]=[];
      const manualRenewals:{id:string;tier:string;date:string;days:number}[]=[];
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
      let noVisit=0,once=0,availableCuts=0;
      let token:string|undefined,nominal=0,used=0,penalties=0,gifts=0,extra=0,frozen=0,pending=0,inactive=0,blocked=0,recurring=0,pages=0;
      do{
        const p=await db.list('memberships',{limit:25,nextToken:token});
        for(const raw of p.items){
          if(raw.mode!=='test')continue;
          const m=await account(raw.id,now);
          if(!m)continue;
          if(m.status==='inactive'){inactive++;continue;}
          if(m.failedAt||['paymentPending','paymentOverdue'].includes(m.status||'')){pending++;continue;}
          if(['blocked','suspended'].includes(m.status||'')){blocked++;continue;}
          if(m.frozenToday)frozen++;
          if((eligible(m,now)||m.frozenToday)&&Object.hasOwn(counts,m.tier)){
            counts[m.tier]++;
            if(m.purchaseMode==='recurring'&&!m.cancelAtRenewal){recurring++;nominal+=prices[m.pendingTier||m.tier];}
            used+=m.used||0;penalties+=m.penalty||0;gifts+=m.giftRemaining||0;
            if(m.purchaseMode==='once')once++;
            if(m.manualPilot&&m.renewalDate){const days=Math.round((Date.parse(m.renewalDate+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);if(days>=0&&days<=7)manualRenewals.push({id:raw.id,tier:m.tier,date:m.renewalDate,days});}
            if(eligible(m,now))availableCuts+=Math.max(0,m.quota-m.used-m.penalty);
            const last=effectiveVisits(m.history||[],now)[0];
            if(!last)noVisit++;
            else if(!m.frozenToday){
              const days=Math.floor((now-Date.parse(last.at))/86400000);
              if(days>=30)followUp.push({id:raw.id,tier:m.tier,lastVisit:last.at,days});
            }
          }
          extra+=m.extraRedemptions||0;
        }
        token=p.nextToken;pages++;
      }while(token&&pages<4);
      const membershipPartial=!!token;
      token=undefined;pages=0;
      let gross=0,refunds=0,declined=0,approvedCount=0,referralUsed=0,discountsUsed=0,manualCash=0,manualTerminal=0,manualRefunds=0;
      do{
        const p=await db.list<{mode:string;at:string;amount:number;outcome:string;referralCredit?:number;discount?:number;manualPayment?:{channel:string};priorPayment?:{channel:string;amount:number};collectedNow?:number;manualRefundReference?:string}>('test_billing_entries',{limit:50,nextToken:token});
        for(const e of p.items){
          if(e.mode!=='test'||!Number.isFinite(Date.parse(e.at))||monthOf(e.at)!==month||!Number.isFinite(e.amount)||e.amount<0)continue;
          if(e.outcome==='approved'){gross+=e.amount;approvedCount++;if(e.manualPayment?.channel==='cash')manualCash+=e.collectedNow??e.amount;if(e.manualPayment?.channel==='terminal')manualTerminal+=e.collectedNow??e.amount;if(e.priorPayment?.channel==='cash')manualCash+=e.priorPayment.amount;if(e.priorPayment?.channel==='terminal')manualTerminal+=e.priorPayment.amount;referralUsed+=Math.max(0,Number(e.referralCredit)||0);discountsUsed+=Math.max(0,Number(e.discount)||0);}
          else if(e.outcome==='refunded'){refunds+=e.amount;if(e.manualRefundReference)manualRefunds+=e.amount;}
          else if(e.outcome==='declined')declined++;
        }
        token=p.nextToken;pages++;
      }while(token&&pages<10);
      const rounded=(n:number)=>Math.round(n*100)/100;
      followUp.sort((a,b)=>b.days-a.days);
      manualRenewals.sort((a,b)=>a.days-b.days);
      return json({counts,nominalMonthlyValue:rounded(nominal),actualRevenue:null,manualCash:rounded(manualCash),manualTerminal:rounded(manualTerminal),manualRefunds:rounded(manualRefunds),manualNet:rounded(manualCash+manualTerminal-manualRefunds),manualRenewals:manualRenewals.slice(0,20),manualRenewalCount:manualRenewals.length,usedCurrentPeriods:used,penaltiesCurrentPeriods:penalties,giftsRemaining:gifts,extraRedemptionsRecorded:extra,recurring,frozen,pending,inactive,blocked,month,testGross:rounded(gross),testRefunds:rounded(refunds),testNet:rounded(gross-refunds),approvedCount,declined,partial:membershipPartial||!!token,mode:'test',once,availableCuts,noVisit,followUp:followUp.slice(0,20),followUpCount:followUp.length,referralUsed:rounded(referralUsed),discountsUsed:rounded(discountsUsed),asOf:new Date(now).toISOString()});
    },
  ],
  'GET /api/admin/member-lookup/:id': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      if(!/^[0-9a-f-]{36}$/i.test(id))return error('Invalid member code',400);
      const m=await account(id);
      if(!m)return error('Test member not found',404);
      const [p]=await db.get<{alias:string}>('test_customer_profiles',[id],{consistent:true});
      const available=eligible(m);
      return json({id,alias:p?.alias||'TEST',tier:m.tier,
        remaining:available?Math.max(0,m.quota-m.used-m.penalty):0,
        giftRemaining:available?m.giftRemaining||0:0,
        benefitsAvailable:available,status:m.status||'active',mode:'test'});
    },
  ],
  'POST /api/customer-requests': [
    requireAuth(),
    async(ctx)=>{
      const b=ctx.body as {requestId?:string;kind?:string;reason?:string}|null;
      if(!b||typeof b.requestId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.requestId)||!['access','correct','delete','cancelAtRenewal','cancelImmediate','refund'].includes(b.kind||'')||(b.reason!==undefined&&(typeof b.reason!=='string'||b.reason.length>1000)))return error('Invalid request',400);
      if(['cancelAtRenewal','cancelImmediate','refund'].includes(b.kind!))
        return customerAction(ctx.user!.userId,{action:b.kind,requestId:b.requestId,note:b.reason});
      const customerId=ctx.user!.userId,id=b.requestId,reason=b.reason||'';
      type PrivacyRequest={customerId:string;kind:string;reason:string;status:string;mode:string;createdAt:string;reviewedAt?:string};
      const replay=async()=>{
        const [r]=await db.get<PrivacyRequest>('test_customer_requests',[id],{consistent:true});
        if(!r)return null;
        return r.customerId===customerId&&r.kind===b.kind&&r.reason===reason&&r.mode==='test'?json({id,status:r.status,mode:'test',replayed:true}):error('Request identifier already used',409);
      };
      const existing=await replay();if(existing)return existing;
      const [index]=await db.get<{revision:number;ids:string[]}>('test_privacy_index',[customerId],{consistent:true});
      const ids=[id,...(index?.ids||[])].slice(0,100);
      try{
        await db.transact([
          db.tx.add('test_customer_requests',[{id,customerId,kind:b.kind,reason,status:'pending',revision:0,mode:'test',createdAt:new Date().toISOString()}]),
          index?db.tx.update('test_privacy_index',[{id:customerId,record:{ids,revision:index.revision+1},if:{revision:index.revision}}],{patch:true}):db.tx.add('test_privacy_index',[{id:customerId,ids,revision:0}])
        ]);
      }catch{const result=await replay();if(result)return result;return error('Request not confirmed; retry with same identifier',409);}
      return json({id,status:'pending',mode:'test'},201);
    },
  ],
  'GET /api/customer-requests': [
    requireAuth(),
    async(ctx)=>{
      const customerId=ctx.user!.userId,offset=Number(ctx.query.offset||0);
      if(!Number.isInteger(offset)||offset<0||offset>100)return error('Invalid offset',400);
      const [index]=await db.get<{ids:string[]}>('test_privacy_index',[customerId],{consistent:true});
      const ids=index?.ids||[],slice=ids.slice(offset,offset+10);
      const records=slice.length?await db.get<{customerId:string;kind:string;status:string;mode:string;createdAt:string;reviewedAt?:string}>('test_customer_requests',slice,{consistent:true}):[];
      return json({items:records.flatMap((r,i)=>r&&r.customerId===customerId&&r.mode==='test'&&['access','correct','delete'].includes(r.kind)?[{id:slice[i],kind:r.kind,status:r.status,createdAt:r.createdAt,reviewedAt:r.reviewedAt||null}]:[]),next:offset+10<ids.length?offset+10:null,mode:'test'});
    },
  ],
  'GET /api/customer-requests/:id': [
    requireAuth(),
    async(ctx)=>{
      const [r]=await db.get<{customerId:string;kind:string;status:string;proposedAmount?:number;mode:string}>('test_customer_requests',[ctx.params.id],{consistent:true});
      if(!r||r.mode!=='test'||r.customerId!==ctx.user!.userId)return error('Not found',404);
      return json({kind:r.kind,status:r.status,proposedAmount:r.proposedAmount??null,mode:'test'});
    },
  ],
  'GET /api/admin/customer-requests': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{const p=await db.list('test_customer_requests',{limit:25,nextToken:ctx.query.cursor||undefined});return json({items:p.items.filter(r=>r.mode==='test'),nextToken:p.nextToken,mode:'test'});},
  ],
  'POST /api/admin/customer-requests/:id/review': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const b=ctx.body as {proposedAmount?:number;note?:string}|null;
      if(!b||typeof b.note!=='string'||!b.note.trim()||b.note.length>1000||(b.proposedAmount!==undefined&&(!Number.isFinite(b.proposedAmount)||b.proposedAmount<0||b.proposedAmount>10000||!Number.isInteger(b.proposedAmount*100))))return error('Invalid review',400);
      const id=ctx.params.id;
      const [r]=await db.get<{revision:number;kind:string;customerId:string;status:string;payment?:number;mode:string}>('test_customer_requests',[id],{consistent:true});
      if(!r||r.mode!=='test')return error('Not found',404);
      if(['refund','cancelImmediate'].includes(r.kind)){
        const decision=ctx.body as {amount?:number;decision?:string;note?:string};
        if(!decision.decision)return error('יש לבחור אישור או דחייה',400);
        return requestReview(id,r,ctx.user!.userId,decision);
      }
      if(r.kind==='cancelAtRenewal' && r.status==='approved')return json({status:'approved',executed:true,mode:'test'});
      if(b.proposedAmount!==undefined&&!['refund','cancelImmediate'].includes(r.kind))return error('Amount not applicable',400);
      await db.transact([db.tx.update('test_customer_requests',[{id,record:{status:'reviewed',proposedAmount:b.proposedAmount??null,internalNote:b.note,reviewedAt:new Date().toISOString(),reviewedBy:ctx.user!.userId,revision:r.revision+1},if:{revision:r.revision}}],{patch:true})]);
      return json({status:'reviewed',executed:false,mode:'test'});
    },
  ],
  'POST /api/consents/test': [
    requireAuth(), requirePilot,
    async(ctx)=>{
      const b=ctx.body as {requestId?:string;terms?:boolean;privacy?:boolean;recurring?:boolean}|null;
      if(!b||typeof b.requestId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.requestId)||b.terms!==true||b.privacy!==true||typeof b.recurring!=='boolean')return error('Invalid test consent',400);
      const [created]=await db.tx.add('test_consent_receipts',[{id:b.requestId,customerId:ctx.user!.userId,terms:true,privacy:true,recurring:b.recurring,version:'TEST-NOT-LEGAL',createdAt:new Date().toISOString(),mode:'test'}]);
      return created?json({id:created,mode:'test'},201):error('Already recorded',409);
    },
  ],
  'POST /api/admin/pilot/feedback/:id/resolve': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const b=ctx.body as {note?:string}|null;
      if(!b||typeof b.note!=='string'||!b.note.trim()||b.note.length>1000)return error('Resolution note required',400);
      const id=ctx.params.id;
      const [item]=await db.get<{status:string}>('test_pilot_feedback',[id],{consistent:true});
      if(!item||item.status!=='open')return error('Open report required',409);
      await db.transact([db.tx.update('test_pilot_feedback',[{id,record:{status:'resolved',resolution:b.note,resolvedBy:ctx.user!.userId,resolvedAt:new Date().toISOString()},if:{status:'open'}}],{patch:true})]);
      return json({status:'resolved',mode:'test'});
    },
  ],
  'GET /api/admin/export-preview': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const kind=ctx.query.kind;
      const collection=kind==='customers'?'test_customer_profiles':kind==='memberships'?'memberships':kind==='redemptions'?'redemption_receipts':null;
      if(!collection)return error('Invalid export',400);
      const p=await db.list(collection,{limit:25,nextToken:ctx.query.cursor||undefined});
      const columns=kind==='customers'?['id','alias','marketingOptIn']:kind==='memberships'?['id','tier','quota','used','penalty','status']:['id','memberId','remaining','createdAt'];
      const rows=p.items.filter(raw=>kind!=='memberships'||(raw as Record<string,unknown>).mode==='test').map(raw=>{const item=raw as Record<string,unknown>;return columns.map(k=>item[k]??'');});
      return json({columns,rows,nextToken:p.nextToken,mode:'test'});
    },
  ],
  'GET /api/membership/summary': [
    requireAuth(),
    async ctx=>membershipSummary(await readAccount(ctx.user!.userId)),
  ],
  'GET /api/admin/qa/membership-summary': [
    requireAuth(), requireCurrentOwner,
    async ctx=>membershipSummary(await readAccount(ctx.user!.userId)),
  ],
  'POST /api/membership/test-change': [
    requireAuth(), requirePilot,
    async () => error('יש לרענן את האפליקציה ולבצע את שינוי המסלול במסך המנויים המעודכן.', 409),
  ],
  'POST /api/membership/change-preview': [
    requireAuth(),
    async(ctx)=>{
      const b=ctx.body as {tier?:string}|null;
      const prices:Record<string,number>=await currentPrices(Date.now());
      const quotas:Record<string,number>={BASIC:2,PLUS:3,VIP:4};
      if(!b||typeof b.tier!=='string'||!Object.hasOwn(prices,b.tier))return error('Invalid tier',400);
      const m=await account(ctx.user!.userId);
      if(!m||!eligible(m))return error('Active test membership required',409);
      const upgrade=quotas[b.tier]>m.quota;
      return json({mode:'test',target:b.tier,difference:upgrade?prices[b.tier]-prices[m.tier]:0,effective:upgrade?'afterPayment':b.tier===m.tier?'unchanged':'nextRenewal',remaining:Math.max(0,(upgrade?quotas[b.tier]:m.quota)-m.used-m.penalty),changed:false});
    },
  ],
  'POST /api/admin/business-drafts/:id/publish': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      const [d]=await db.get<{kind:string;status:string;mode:string;audience?:string;customerId?:string;startAt?:string;endAt?:string;publishedAt?:string}>('test_business_drafts',[id],{consistent:true});
      if(!d||d.mode!=='test'||!['business','message','serviceConfig'].includes(d.kind)||!['draft','hidden'].includes(d.status))return error('נדרשת טיוטה או הודעה מוסתרת',409);
      const now=Date.now(),publishedAt=new Date(now).toISOString();
      if(d.kind==='message'&&Date.parse(d.endAt||'')<=now)return error('מועד סיום ההודעה חלף. יש ליצור הודעה עם תזמון חדש.',409);
      // Only an explicitly published, immediately active, individual TEST message may send push.
      // Never send personal text to the lock screen. The authenticated inbox holds the full message.
      let target:string|null=null;
      if(!paidReleaseApproved()&&d.kind==='message'&&d.audience==='individual'&&d.customerId&&d.customerId!==ctx.user!.userId&&Date.parse(d.startAt||'')<=now&&now<Date.parse(d.endAt||'')){
        const [participant]=await db.get<{mode:string;status:string;startAt:string;endAt:string}>('test_pilot_participants',[d.customerId],{consistent:true});
        const [pref]=await db.get<{mode:string;enabled:boolean}>('test_flex_notice_preferences',[d.customerId],{consistent:true});
        if(participant?.mode==='test'&&participant.status==='active'&&Date.parse(participant.startAt)<=now&&now<Date.parse(participant.endAt)&&pref?.mode==='test'&&pref.enabled===true)target=d.customerId;
      }
      const pushState=target?'claimed':'not-requested';
      await db.transact([db.tx.update('test_business_drafts',[{id,record:{status:'published',publishedAt,publishedBy:ctx.user!.userId,pushState},if:{status:d.status,publishedAt:d.publishedAt}}],{patch:true})]);
      let sent=0,state=pushState as string;
      if(target){
        try{
          const r=await notifications.send({userIds:[target],notification:{title:'FARBER FAMILY',body:'ממתינה לך הודעה אישית חדשה במועדון.',icon:appUrl('/resources/farber-brand-192.png'),url:appUrl('/?ff_notice=1#ff-notifications')},data:{kind:'test-personal-message',target,messageId:id},ttlSeconds:120});
          sent=r.sent;state=sent>0?'sent':'not-delivered';
        }catch{state='unresolved';}
        try{await db.tx.update('test_business_drafts',[{id,record:{pushState:state,pushSent:sent},if:{publishedAt,pushState:'claimed'}}],{patch:true});}catch{ /* publication is already durable; never retry sending automatically */ }
      }
      return json({status:'published',mode:'test',externalSent:sent>0,pushState:state,deviceDeliveryVerified:false});
    },
  ],
  'POST /api/admin/business-drafts/:id/hide': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      const [d]=await db.get<{kind:string;status:string;mode:string}>('test_business_drafts',[id],{consistent:true});
      if(!d||d.mode!=='test'||d.status!=='published'||!['business','message','serviceConfig'].includes(d.kind))return error('נדרש תוכן בדיקה מפורסם',409);
      await db.transact([db.tx.update('test_business_drafts',[{id,record:{status:'hidden',hiddenAt:new Date().toISOString()},if:{status:'published'}}],{patch:true})]);
      return json({status:'hidden',mode:'test'});
    },
  ],
  
  'POST /api/admin/pilot/control': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const b=ctx.body as {paused?:boolean;reason?:string;expectedRevision?:number}|null;
      if(!b||typeof b.paused!=='boolean'||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>1000||!Number.isInteger(b.expectedRevision))return error('נדרשים סיבה ומצב עדכני. יש לרענן.',400);
      const [old]=await db.get<{revision:number;paused:boolean}>('test_pilot_control',['global'],{consistent:true});
      const revision=old?.revision??-1;
      if(b.expectedRevision!==revision)return error('מצב ההשהיה השתנה במכשיר אחר. יש לרענן.',409);
      if((old?.paused??false)===b.paused)return json({paused:b.paused,revision,unchanged:true,mode:'test',externalReleaseApproved:false});
      const record={paused:b.paused,reason:b.reason.trim(),actorId:ctx.user!.userId,at:new Date().toISOString(),revision:revision+1};
      try{
        if(old)await db.transact([db.tx.update('test_pilot_control',[{id:'global',record,if:{revision}}],{patch:true})]);
        else await db.transact([db.tx.add('test_pilot_control',[{id:'global',...record}])]);
      }catch(e){if(isAppDatabaseError(e)&&['AppDatabaseConflict','AppDatabaseDuplicateId','AppDatabaseConditionFailed'].includes(e.code))return error('מצב ההשהיה השתנה. יש לרענן.',409);throw e;}
      const [saved]=await db.get<{revision:number;paused:boolean}>('test_pilot_control',['global'],{consistent:true});
      if(saved?.revision!==record.revision||saved.paused!==record.paused)return error('מצב ההשהיה השתנה. יש לבדוק שוב.',409);
      return json({paused:saved.paused,revision:saved.revision,mode:'test',externalReleaseApproved:false});
    },
  ],
  'GET /api/admin/pilot/control': [
    requireAuth(),requireCurrentOwner,
    async()=>{const [record]=await db.get('test_pilot_control',['global'],{consistent:true});return json({record:record||{paused:false,revision:-1},mode:'test',externalReleaseApproved:false});},
  ],
  'POST /api/admin/business-drafts/:id/activate-benefit': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      const [d]=await db.get<{kind:string;status:string;mode:string;customerId:string;benefitType:string;value:number}>('test_business_drafts',[id],{consistent:true});
      if(!d||d.kind!=='benefit'||d.status!=='draft'||d.mode!=='test')return error('Benefit draft required',409);
      const update=db.tx.update('test_business_drafts',[{id,record:{status:'active',activatedAt:new Date().toISOString(),activatedBy:ctx.user!.userId},if:{status:'draft'}}],{patch:true});
      if(d.benefitType==='gift'){
        const m=await account(d.customerId);
        if(!m||!eligible(m))return error('נדרש מנוי בדיקה פעיל וזמין למימוש',409);
        await db.transact([update,db.tx.update('memberships',[{id:d.customerId,record:{giftRemaining:(m.giftRemaining||0)+d.value,revision:m.revision+1,history:[{action:'giftGranted',quantity:d.value,at:new Date().toISOString(),actorId:ctx.user!.userId},...(m.history||[])].slice(0,100)},if:{revision:m.revision}}],{patch:true})]);
      }else await db.transact([update]);
      return json({status:'active',appliedToBalance:d.benefitType==='gift',charged:false,mode:'test'});
    },
  ],
  'POST /api/admin/business-drafts/:id/deactivate-benefit': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      const b=ctx.body as {reason?:string}|null;
      if(!b||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)return error('נדרשת סיבת ביטול',400);
      const [r]=await db.get<{kind:string;mode:string;status:string;benefitType:string}>('test_business_drafts',[id],{consistent:true});
      if(!r||r.kind!=='benefit'||r.mode!=='test'||!['oneOff','recurring'].includes(r.benefitType))return error('נדרשת הנחה אישית',404);
      if(r.status==='revoked')return json({status:'revoked',mode:'test'});
      if(r.status!=='active')return error('ההנחה אינה פעילה',409);
      const [ok]=await db.tx.update('test_business_drafts',[{id,record:{status:'revoked',revokedAt:new Date().toISOString(),revokedBy:ctx.user!.userId,revokedReason:b.reason.trim()},if:{status:'active'}}],{patch:true});
      return ok?json({status:'revoked',mode:'test'}):error('מצב ההנחה השתנה. יש לרענן.',409);
    },
  ],
  'GET /api/membership/test-benefits': [
    requireAuth(),
    async(ctx)=>{
      const items:unknown[]=[];let token:string|undefined;
      do{const p=await db.list('test_business_drafts',{limit:25,nextToken:token});
        for(const raw of p.items){const d=raw as Record<string,unknown>;if(d.kind==='benefit'&&d.status==='active'&&d.mode==='test'&&d.customerId===ctx.user!.userId)items.push({type:d.benefitType,value:d.value,activatedAt:d.activatedAt});}
        token=p.nextToken;
      }while(token);
      return json({items,mode:'test',appliedToBalance:false});
    },
  ],
  
  'POST /api/admin/renewal-freeze-preview': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const b=ctx.body as {periodStart?:string;renewalDate?:string}|null;
      const valid=(v:unknown)=>typeof v==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
      if(!b||!valid(b.periodStart)||!valid(b.renewalDate))return error('Invalid dates',400);
      const start=Date.parse(b.periodStart!+'T00:00:00Z'),due=Date.parse(b.renewalDate!+'T00:00:00Z');
      if(due<=start||due-start>90*86400000)return error('Invalid period',400);
      const result=await calendar({periodStart:b.periodStart,baseRenewal:b.renewalDate},Date.now());
      return json({freezeDays:result.freezeDays,originalRenewal:b.renewalDate,proposedRenewal:result.renewalDate,balanceChanged:false,mode:'test'});
    },
  ],
  'POST /api/admin/memberships/:id/access': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      const b=ctx.body as {status?:string;reason?:string}|null;
      if(!b||!['active','suspended','blocked'].includes(b.status||'')||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>1000)return error('Status and reason required',400);
      const [m]=await db.get<{mode:string;status:string;revision:number;history?:unknown[]}>('memberships',[id],{consistent:true});
      if(!m||m.mode!=='test'||['inactive','paymentPending','paymentOverdue'].includes(m.status))return error('Eligible test membership required',409);
      await db.transact([db.tx.update('memberships',[{id,record:{status:b.status,revision:m.revision+1,history:[{action:'accessChange',status:b.status,reason:b.reason,actorId:ctx.user!.userId,at:new Date().toISOString()},...(m.history||[])].slice(0,100)},if:{revision:m.revision}}],{patch:true})]);
      return json({status:b.status,mode:'test'});
    },
  ],
  'GET /api/profile/preferences': [
    requireAuth(),
    async(ctx)=>{const [record]=await db.get('test_preferences',[ctx.user!.userId],{consistent:true});return json({record:record?.mode==='test'?record:null,mode:'test'});},
  ],
  'POST /api/profile/preferences': [
    requireAuth(), requirePilot,
    async(ctx)=>{
      const b=ctx.body as {frequency?:number;channel?:string;nearby?:boolean;vacancy?:boolean}|null;
      if(!b||![7,14,21,30].includes(b.frequency||0)||!['wallet','whatsapp','both','none'].includes(b.channel||'')||typeof b.nearby!=='boolean'||typeof b.vacancy!=='boolean')return error('Invalid preferences',400);
      const id=ctx.user!.userId;
      const [old]=await db.get<{revision:number}>('test_preferences',[id],{consistent:true});
      const record={frequency:b.frequency,channel:b.channel,nearby:b.nearby,vacancy:b.vacancy,revision:(old?.revision??-1)+1,updatedAt:new Date().toISOString(),mode:'test'};
      if(old)await db.transact([db.tx.update('test_preferences',[{id,record,if:{revision:old.revision}}],{patch:true})]);
      else await db.transact([db.tx.add('test_preferences',[{id,...record}])]);
      return json({saved:true,mode:'test',locationCollected:false,notificationsSent:false});
    },
  ],
  
  'POST /api/admin/appointment-change-requests/:id/review': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;const b=ctx.body as {decision?:string;note?:string}|null;
      if(!b||!['verified','rejected'].includes(b.decision||'')||typeof b.note!=='string'||!b.note.trim()||b.note.length>1000)return error('Decision and note required',400);
      const [r]=await db.get<{mode:string;status:string}>('test_appointment_changes',[id],{consistent:true});
      if(!r||r.mode!=='test'||r.status!=='pendingVerification')return error('Pending test request required',409);
      await db.transact([db.tx.update('test_appointment_changes',[{id,record:{status:b.decision,note:b.note,reviewedBy:ctx.user!.userId,reviewedAt:new Date().toISOString()},if:{status:'pendingVerification'}}],{patch:true})]);
      return json({status:b.decision,externalBooking:false,penaltyApplied:false,mode:'test'});
    },
  ],
  'POST /api/admin/memberships/:id/calendar': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;
      const b=ctx.body as {periodStart?:string;anchorDay?:number;action?:string;reason?:string}|null;
      if(!b||!['initialize','applyAbsences'].includes(b.action||''))return error('Invalid action',400);
      type CalendarMember={mode:string;status?:string;revision:number;periodStart?:string;anchorDay?:number;baseRenewal?:string;renewalDate?:string;freezeDays?:number;history?:unknown[]};
      const [m]=await db.get<CalendarMember>('memberships',[id],{consistent:true});
      if(!m||m.mode!=='test'||m.status==='inactive')return error('Test membership required',409);
      let periodStart=m.periodStart,anchorDay=m.anchorDay,baseRenewal=m.baseRenewal;
      const day=86400000;
      if(b.action==='initialize'){
        if(m.periodStart)return error('Calendar already initialized',409);
        if(typeof b.periodStart!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(b.periodStart)||!Number.isInteger(b.anchorDay)||b.anchorDay!<1||b.anchorDay!>31||typeof b.reason!=='string'||!b.reason.trim())return error('Date, anchor and reason required',400);
        const t=Date.parse(b.periodStart+'T00:00:00Z');
        if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==b.periodStart)return error('Invalid date',400);
        periodStart=b.periodStart;anchorDay=b.anchorDay;
        const d=new Date(t);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+2,0)).getUTCDate();
        baseRenewal=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,Math.min(anchorDay!,last))).toISOString().slice(0,10);
      }
      if(!periodStart||!baseRenewal||!anchorDay)return error('Initialize calendar first',409);
      const start=Date.parse(periodStart+'T00:00:00Z'),base=Date.parse(baseRenewal+'T00:00:00Z');
      const days=new Set<number>();let token:string|undefined;
      do{const p=await db.list('test_absences',{limit:25,nextToken:token});
        for(const raw of p.items){const a=raw as {status:string;mode:string;kind:string;startDate:string;endDate:string};
          if(a.status!=='published'||a.mode!=='test'||a.kind==='dayOff')continue;
          for(let t=Math.max(start,Date.parse(a.startDate+'T00:00:00Z'));t<=Date.parse(a.endDate+'T00:00:00Z')&&t<base+365*day;t+=day)days.add(t);
        }token=p.nextToken;
      }while(token);
      let due=base;
      for(const t of [...days].sort((a,b)=>a-b)){if(t<due)due+=day;else break;}
      const renewalDate=new Date(due).toISOString().slice(0,10),freezeDays=(due-base)/day;
      if(m.renewalDate===renewalDate&&m.periodStart===periodStart)return json({periodStart,anchorDay,baseRenewal,renewalDate,freezeDays,unchanged:true,mode:'test'});
      await db.transact([db.tx.update('memberships',[{id,record:{periodStart,anchorDay,baseRenewal,renewalDate,freezeDays,...(b.action==='initialize'?{nominalRenewal:baseRenewal,carriedFreezeDays:0}:{}),revision:m.revision+1,history:[{action:'calendarUpdate',renewalDate,freezeDays,reason:b.reason||'published absences',actorId:ctx.user!.userId,at:new Date().toISOString()},...(m.history||[])].slice(0,100)},if:{revision:m.revision}}],{patch:true})]);
      return json({periodStart,anchorDay,baseRenewal,renewalDate,freezeDays,balanceChanged:false,charged:false,mode:'test'});
    },
  ],
  'GET /api/admin/activity-preview': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const filter=ctx.query.action||'all';
      const allowed=['all','created','redeem','extraRedeem','giftRedeem','giftGranted','change','renew','cancelAtRenewal','warning','deducted','restored','noBalance','accessChange','calendarUpdate'];
      if(!allowed.includes(filter))return error('Invalid filter',400);
      let token:string|undefined;let total=0;let truncatedMembers=0;
      const events:{memberId:string;action:string;at:string;actorId?:string;remaining?:number;quantity?:number;status?:string}[]=[];
      do{const p=await db.list('memberships',{limit:25,nextToken:token});
        for(const raw of p.items){
          const m=raw as {id:string;mode:string;history?:{action:string;at:string;actorId?:string;remaining?:number;quantity?:number;status?:string}[]};
          if(m.mode!=='test')continue;
          if((m.history||[]).length>=100)truncatedMembers++;
          for(const e of m.history||[]){
            if(!e.at||!Number.isFinite(Date.parse(e.at))||(filter!=='all'&&e.action!==filter))continue;
            total++;events.push({memberId:m.id,action:e.action,at:e.at,actorId:e.actorId,remaining:e.remaining,quantity:e.quantity,status:e.status});
          }
        }
        events.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));events.splice(100);
        token=p.nextToken;
      }while(token);
      return json({items:events,totalRetainedMatching:total,truncatedMembers,limit:100,completeAudit:false,mode:'test'});
    },
  ],
  'POST /api/admin/business-drafts/:id/schedule-prices': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const id=ctx.params.id;const b=ctx.body as {effectiveAt?:string}|null;
      const at=Date.parse(b?.effectiveAt||'');const now=Date.now();
      if(!Number.isFinite(at)||at<now+30*86400000)return error('Minimum 30 days notice',400);
      const [d]=await db.get<{kind:string;status:string;mode:string}>('test_business_drafts',[id],{consistent:true});
      if(!d||d.kind!=='prices'||d.status!=='draft'||d.mode!=='test')return error('Price draft required',409);
      await db.transact([db.tx.update('test_business_drafts',[{id,record:{status:'scheduled',noticeAt:new Date(now).toISOString(),effectiveAt:new Date(at).toISOString(),actorId:ctx.user!.userId},if:{status:'draft'}}],{patch:true})]);
      return json({status:'scheduled',effectiveAt:new Date(at).toISOString(),charged:false,externalNoticeSent:false,mode:'test'});
    },
  ],
  'GET /api/admin/audit-receipts': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const kind=ctx.query.kind;
      const collection=kind==='redemption'?'redemption_receipts':kind==='lifecycle'?'lifecycle_receipts':kind==='policy'?'policy_receipts':null;
      if(!collection)return error('Invalid audit category',400);
      const page=await db.list(collection,{limit:25,nextToken:ctx.query.cursor||undefined});
      const items=page.items.map(raw=>{
        const r=raw as Record<string,unknown>;const result=(r.result||{}) as Record<string,unknown>;
        return {id:r.id,memberId:r.memberId,actorId:r.actorId,at:r.createdAt,action:r.action||result.action||result.outcome||(kind==='redemption'?(r.extra?'extraRedeem':'redeemUnclassified'):kind),remaining:r.remaining??result.remaining??null};
      });
      return json({items,nextToken:page.nextToken,completeAudit:false,mode:'test'});
    },
  ],
  'POST /api/admin/backup-page': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const b=ctx.body as {collection?:string;cursor?:string}|null;
      const allowed=backupCollections;
      if(!b||!allowed.includes(b.collection||'')||(b.cursor!==undefined&&typeof b.cursor!=='string'))return error('Invalid backup request',400);
      const collection=b.collection!;
      const page=await db.list(collection,{limit:5,nextToken:b.cursor||undefined,appdeploy_system_id:true});
      const items=page.items.filter(raw=>collection!=='memberships'||(raw as Record<string,unknown>).mode==='test');
      const id=crypto.randomUUID();
      const path='private-test-backups/'+collection+'/'+id+'.json';
      const content=JSON.stringify({schema:1,mode:'test',collection,createdAt:new Date().toISOString(),items});
      if(new TextEncoder().encode(content).length>900000)return error('Backup page exceeds safe size',413);
      const [ok]=await storage.write([{path,content,contentType:'application/json'}]);
      if(!ok)return error('Backup write failed',503);
      const [saved]=await storage.read([path]);
      if(saved?.content!==content)return error('Backup verification failed',503);
      return json({id,collection,count:items.length,verified:true,nextToken:page.nextToken,mode:'test'});
    },
  ],
  'GET /api/admin/backup-proofs': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const page=await db.list('test_restore_proofs',{limit:25,nextToken:ctx.query.cursor||undefined});
      return json({items:page.items.filter(r=>r.mode==='test'),nextToken:page.nextToken,mode:'test'});
    },
  ],
  'POST /api/admin/backup-verify': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const b=ctx.body as {collection?:string;id?:string}|null;
      if(!b||!backupCollections.includes(b.collection||'')||! /^[0-9a-f-]{36}$/i.test(b.id||''))return error('Invalid backup reference',400);
      const [file]=await storage.read(['private-test-backups/'+b.collection+'/'+b.id+'.json']);
      if(!file?.content)return error('Backup not found',404);
      const parsed=JSON.parse(file.content);
      if(parsed.schema!==1||parsed.mode!=='test'||parsed.collection!==b.collection||!Array.isArray(parsed.items))return error('Invalid backup format',409);
      return json({verified:true,collection:parsed.collection,count:parsed.items.length,createdAt:parsed.createdAt,restored:false,mode:'test'});
    },
  ],
  'POST /api/admin/backup-restore-test': [
    requireAuth(),requireCurrentOwner,
    async(ctx)=>{
      const b=ctx.body as {collection?:string;id?:string}|null;
      if(!b||!backupCollections.includes(b.collection||'')||! /^[0-9a-f-]{36}$/i.test(b.id||''))return error('Invalid backup reference',400);
      const [file]=await storage.read(['private-test-backups/'+b.collection+'/'+b.id+'.json']);
      if(!file?.content)return error('Backup not found',404);
      const parsed=JSON.parse(file.content);
      if(parsed.schema!==1||parsed.mode!=='test'||parsed.collection!==b.collection||!Array.isArray(parsed.items)||parsed.items.length>5)return error('Invalid backup format',409);
      const runId=crypto.randomUUID();
      const records=parsed.items.map((item:Record<string,unknown>,i:number)=>({id:runId+'-'+i,payload:item,mode:'test'}));
      if(records.some((r:{payload:Record<string,unknown>})=>!r.payload||typeof r.payload.__appdeploy_ddb_id!=='string'||new TextEncoder().encode(JSON.stringify(r)).length>240000))return error('Invalid restore record',409);
      const ids=records.map((r:{id:string})=>r.id);
      try{
        if(records.length){
          const [written]=await db.transact([db.tx.add('test_restore_sandbox',records)]);
          if(written.some(id=>!id))return error('Sandbox write failed',503);
          const restored=await db.get('test_restore_sandbox',ids,{consistent:true});
          const canonical=(v:unknown):string=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}':JSON.stringify(v);
          if(restored.some((r,i)=>!r||canonical(r.payload)!==canonical(records[i].payload)))return error('Sandbox verification failed',503);
        }
      }finally{
        if(ids.length){const removed=await db.delete('test_restore_sandbox',ids);if(removed.some(ok=>!ok))throw Error('Sandbox cleanup failed');}
      }
      if(!records.length)return json({runId,count:0,verified:false,restoredToSandbox:false,productionChanged:false,mode:'test'});
      const proof={runId,collection:b.collection,backupId:b.id,count:records.length,verifiedAt:new Date().toISOString(),mode:'test'};
      const [saved]=await db.tx.add('test_restore_proofs',[{id:runId,...proof}]);
      if(!saved)return error('Restore proof not saved',503);
      return json({...proof,verified:true,restoredToSandbox:true,productionChanged:false});
    },
  ],
  'POST /api/admin/qa/backup-sample': [
    requireAuth(),requireCurrentOwner,
    async()=>{
      // Bounded nonempty test-only sample; write private backup and verify an isolated restore.
      const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      const collection='memberships';
      const page=await db.list(collection,{limit:5,appdeploy_system_id:true});
      const items=page.items.filter(r=>r.mode==='test').slice(0,2);
      if(!items.length)return json({verified:false,count:0,mode:'test',productionChanged:false});
      const path='private-test-backups/daily/'+day+'/qa-sample/'+crypto.randomUUID()+'.json';
      const content=JSON.stringify({schema:1,mode:'test',day,collection,items});
      if(new TextEncoder().encode(content).length>480000)return error('Sample too large',413);
      const [written]=await storage.write([{path,content,contentType:'application/json'}]);
      if(!written)return error('Sample backup failed',503);
      const [saved]=await storage.read([path]);if(saved?.content!==content)return error('Sample read failed',503);
      // Separate from the daily scan; never manufacture a daily completion proof.
      const runId=crypto.randomUUID();
      const records=items.map((payload,i)=>({id:runId+'-'+i,payload,mode:'test'}));
      if(records.some(r=>typeof r.payload.__appdeploy_ddb_id!=='string'||new TextEncoder().encode(JSON.stringify(r)).length>240000))return error('Invalid sample',409);
      const ids=records.map(r=>r.id);
      const canonical=(v:unknown):string=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}':JSON.stringify(v);
      try{
        const [created]=await db.transact([db.tx.add('test_restore_sandbox',records)]);
        if(created.length!==ids.length||created.some(x=>!x))throw Error('Sample restore write failed');
        const read=await db.get('test_restore_sandbox',ids,{consistent:true});
        if(read.length!==records.length||read.some((r,i)=>!r||canonical(r.payload)!==canonical(records[i].payload)))throw Error('Sample restore mismatch');
      }finally{
        await db.delete('test_restore_sandbox',ids);
        const remaining=await db.get('test_restore_sandbox',ids,{consistent:true});
        if(remaining.some(Boolean))throw Error('Sample cleanup not verified');
      }
      const proof={runId,collection,backupId:path,count:records.length,verifiedAt:new Date().toISOString(),source:'qa-sample',mode:'test'};
      const [ok]=await db.tx.add('test_restore_proofs',[{id:runId,...proof}]);
      if(!ok)return error('Sample proof failed',503);
      return json({...proof,verified:true,productionChanged:false});
    },
  ],
  'GET /api/admin/qa/operations-proof':[requireAuth(),requireCurrentOwner,async()=>json(await operationsQAProof())],
  'GET /api/admin/qa/billing-proof':[requireAuth(),requireCurrentOwner,async()=>json(await billingQAProof())],
  'GET /api/admin/qa/manual-proof':[requireAuth(),requireCurrentOwner,async()=>json(await manualQAProof())],
  'GET /api/admin/qa/manual-redemption-proof':[requireAuth(),requireCurrentOwner,async()=>json(await manualRedemptionProof())],
  'GET /api/admin/qa/paid-isolation-proof':[requireAuth(),requireCurrentOwner,async()=>json(await paidIsolationProof())],
  'GET /api/admin/qa/paid-operations-proof':[requireAuth(),requireCurrentOwner,async()=>json(await paidOperationsProof())],
  'GET /api/admin/qa/paid-restoration-proof':[requireAuth(),requireCurrentOwner,async()=>json(await paidRestorationProof())],
  'GET /api/admin/backup-status': [
    requireAuth(),requireCurrentOwner,
    async()=>{const [state]=await db.get<{day:string}>('test_backup_checkpoint',['global'],{consistent:true});const [proof]=state?await db.get('test_restore_proofs',['daily:'+state.day],{consistent:true}):[null];const [fixture]=await db.get('test_restore_proofs',['fixture:restore-v1'],{consistent:true});return json({state:state||null,proof:proof?.mode==='test'?proof:null,fixture:fixture?.mode==='test'&&fixture.source==='fixture'?fixture:null,collectionCount:backupCollections.length,consistentSnapshot:false,restored:proof?.mode==='test'&&Number(proof.count)>0,mode:'test'});},
  ],
};

async function commercialAuthorizationProof(){
 const ctx:RouterContext={body:null,params:{},query:{},event:null};
 const status=(r:void|{statusCode:number})=>r?r.statusCode:undefined;
 const checks:{name:string;pass:boolean}[]=[];
 const add=(name:string,pass:boolean)=>checks.push({name,pass});
 const released=paidReleaseApproved();
 add('שער השחרור תואם למצב המאושר',released?status(await paidLocked(ctx))===undefined:status(await paidLocked(ctx))===403);
 add('כללי בידוד לאחר שחרור',releaseIsolationProof().passed===releaseIsolationProof().total);
 add('פעולת מנהל ללא משתמש נדחית',status(await requireCurrentOwner(ctx))===403);
 add('לקוח אינו מנהל',status(await requireCurrentOwner({...ctx,user:{userId:'00000000-0000-4000-8000-000000000001',role:'member',scope:''}}))===403);
 const exceptions=new Set(['GET /api/paid-pilot/access','GET /api/admin/paid-pilot/status','GET /api/admin/paid-pilot/backup-plan']);
 const commercial=Object.entries(appRoutes).filter(([key])=>/^[A-Z]+ \/api\/(?:admin\/)?paid-pilot\//.test(key));
 for(const [key,chain] of commercial){
   add(key+' · release',exceptions.has(key)||chain.includes(paidLocked));
   if(key.includes('/api/admin/'))add(key+' · owner',chain.includes(requireCurrentOwner));
 }
 for(const [key,chain] of Object.entries(appRoutes)){
   if(!/^[A-Z]+ \/api\/admin\//.test(key))continue;
   add(key+' · all owner routes',chain.includes(requireCurrentOwner)&&chain.indexOf(requireCurrentOwner)<chain.length-1);
 }
 const onboarding=appRoutes['GET /api/onboarding/paid'];
 const save=appRoutes['POST /api/onboarding/paid'];
 const fixture={...ctx,user:{userId:'00000000-0000-4000-8000-000000000002',role:'member',scope:''}};
 // When released, inspect middleware wiring only. Never call commercial handlers with fictitious identities.
 add('קריאת פרופיל מסחרי מוגנת',!!onboarding&&onboarding.includes(paidLocked)&&(released||status(await onboarding[onboarding.length-1](fixture))===403));
 add('שמירת פרופיל מסחרי מוגנת',!!save&&save.includes(paidLocked)&&(released||status(await save[save.length-1](fixture))===403));
 return {scope:'commercial-authorization-wiring',passed:checks.filter(c=>c.pass).length,total:checks.length,commercialRoutes:commercial.length,checks,productionChanged:false,paidWritesEnabled:released,released,authenticatedDeviceVerified:false};
}

// Once an explicitly approved commercial version is released, ordinary users
// can no longer call old TEST APIs, even if their auth IDs existed in TEST.
// The existing auth/owner and paid-lock middleware remain in force.
export const handler=router(Object.fromEntries(Object.entries(appRoutes).map(([key,chain])=>{
  // Track commercial write handlers after authentication/authorization; lazy billing ticks are tracked in the engine.
  const mutation=/^(POST|PUT|PATCH|DELETE) \/api\/(?:paid-pilot\/|admin\/paid-pilot\/|onboarding\/paid$)/.test(key)&&key!=='POST /api/admin/paid-pilot/backup-page';
  const guarded=mutation?chain.map((fn,i)=>i===chain.length-1?(ctx:RouterContext)=>paidReleaseApproved()?withPaidMutation(()=>Promise.resolve(fn(ctx))):fn(ctx):fn):chain;
  if(testRouteRequiresOwner(key,paidReleaseApproved()))return [key,[requireAuth(),requireCurrentOwner,...guarded]];
  if(!consentRequired(key))return [key,guarded];
  const guard=requireAppConsent(key.includes('/api/paid-pilot/')?'paid':'test');
  return [key,[requireAuth(),guard,...guarded]];
})));
