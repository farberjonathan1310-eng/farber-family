import {db,isAppDatabaseError} from '@appdeploy/sdk';
import type {Member} from './billing';
import {paidReleaseApproved,paidTable,paidTermsVersion} from './paid-release';
import {approvedPaidParticipant} from './paid-continuation.js';
import {ageConsentValid,ageConditions} from './privacy-guardian-rules.js';
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// A rule rejection is thrown before any write, so by default nothing was applied.
// Pass 'FF_OUTCOME_UNKNOWN' explicitly only where the result is truly unknown.
export class RedemptionRule extends Error{
  constructor(message:string,public status=409,public code: 'FF_NOT_APPLIED'|'FF_OUTCOME_UNKNOWN'='FF_NOT_APPLIED'){super(message);}
}
type Receipt={memberId:string;actorId:string;remaining:number;extra?:boolean;gift?:boolean;allowExtra?:boolean;mode?:string};
// Shared by the existing test route and sealed, synthetic paid-shaped QA.
export function createRedemptionEngine(options:{
  table:(name:string)=>string;mode:'test'|'paid';account:(id:string,now:number)=>Promise<Member|null>;eligible:(m:Member,now:number)=>boolean
}){
  const {table,mode,account,eligible}=options;
  const actual=mode==='paid'&&table===paidTable;
  if(mode==='paid'&&!actual){
    const allowed=['qa_ff_paid_v1_','qa_ff_paid_current_2027_'];
    if(!allowed.some(prefix=>table('memberships')===prefix+'memberships'&&table('redemption_receipts')===prefix+'redemption_receipts'))throw Error('Invalid paid redemption namespace');
  }
  return async function redeem(id:string,actorId:string,requestId:string,allowExtra=false,now=Date.now()){
    if(actual&&!paidReleaseApproved())throw new RedemptionRule('הפיילוט בתשלום טרם אושר',403);
    if(!uuid.test(id)||!uuid.test(actorId)||!uuid.test(requestId)||typeof allowExtra!=='boolean')throw new RedemptionRule('Invalid request',400);
    const lookup=async()=>(await db.get<Receipt>(table('redemption_receipts'),[requestId],{consistent:true}))[0];
    const replay=(r:Receipt)=>{
      if(r.memberId!==id||r.actorId!==actorId||!!r.allowExtra!==allowExtra||(r.mode!==undefined&&r.mode!==mode)||(mode==='paid'&&r.mode!=='paid'))throw new RedemptionRule('Request ID conflict');
      return {remaining:r.remaining,extra:!!r.extra,gift:!!r.gift,replayed:true,mode};
    };
    for(let attempt=0;attempt<3;attempt++){
      const previous=await lookup();if(previous)return replay(previous);
      const guard=actual?(await db.get<{mode:string;status:string;age:string;consentVersion:string;startAt:string;endAt:string;accessChangedAt?:string}>(table('test_pilot_participants'),[id],{consistent:true}))[0]:null;
      if(actual&&!approvedPaidParticipant(guard,paidTermsVersion,Date.now()))
        throw new RedemptionRule('נדרשת השתתפות פעילה ומאושרת',403);
      const member=await account(id,now);
      if(!member||member.mode!==mode)throw new RedemptionRule('המנוי לא נמצא',404);
      if(!eligible(member,now))return {outcome:'blocked',applied:false,remaining:0,reason:member.failedAt||['paymentPending','paymentOverdue'].includes(member.status||'')?'המימוש חסום עד להסדרת התשלום. המכסה הקיימת נשמרה.':'המנוי אינו זמין למימוש כרגע.',mode};
      if(![member.quota,member.used,member.penalty,member.giftRemaining??0].every(n=>Number.isSafeInteger(n)&&n>=0)||member.used+member.penalty>member.quota)throw new RedemptionRule('Invalid balance; manager review required');
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'});
      if(member.used>0&&member.history?.some(h=>h.initialPurchase===true&&today.format(new Date(h.at))===today.format(new Date(now))))throw new RedemptionRule('התספורת של היום כבר נכללה ברכישה',409,'FF_NOT_APPLIED');
      const available=Math.max(0,member.quota-member.used-member.penalty),gift=available===0&&(member.giftRemaining||0)>0,extra=available===0&&!gift;
      if(extra&&!allowExtra)throw new RedemptionRule('Explicit extra redemption approval required',409,'FF_NOT_APPLIED');
      const remaining=Math.max(0,available-1),at=new Date(now).toISOString(),action=extra?'extraRedeem':gift?'giftRedeem':'redeem';
      try{
        if(actual&&!eligible(member,Date.now()))throw new RedemptionRule('תקופת השירות הסתיימה או המימוש אינו זמין',403);
        await db.transact([
          ...(actual&&guard?[db.tx.update(table('test_pilot_participants'),[{id,record:{status:'active'},if:{mode:'paid',status:'active',...ageConditions(guard,paidTermsVersion),startAt:guard.startAt,endAt:guard.endAt,accessChangedAt:guard.accessChangedAt}}],{patch:true})]:[]),
          db.tx.update(table('memberships'),[{id,record:{used:member.used+(extra||gift?0:1),...(member.trackingSince&&!extra?{serviceValue:(member.serviceValue||0)+100}:{}),giftRemaining:Math.max(0,(member.giftRemaining||0)-(gift?1:0)),extraRedemptions:(member.extraRedemptions||0)+(extra?1:0),revision:member.revision+1,history:[{action,actorId,remaining,at},...(member.history||[])].slice(0,100)},if:{revision:member.revision,mode}}],{patch:true}),
          db.tx.add(table('redemption_receipts'),[{id:requestId,memberId:id,actorId,remaining,extra,gift,action,allowExtra,createdAt:at,mode}])
        ]);
        return {remaining,extra,gift,mode};
      }catch(e){
        const saved=await lookup();if(saved)return replay(saved);
        if(attempt===2||!isAppDatabaseError(e)||!['AppDatabaseConflict','AppDatabaseConditionFailed'].includes(e.code))throw e;
      }
    }
    throw new RedemptionRule('Could not verify redemption',409,'FF_OUTCOME_UNKNOWN');
  };
}
