import {db,isAppDatabaseError} from '@appdeploy/sdk';
import type {Member} from './billing';
import {paidReleaseApproved,paidTable,paidTermsVersion} from './paid-release';
import {RedemptionRule} from './redemption';
import {approvedPaidParticipant} from './paid-continuation.js';
import {ageConsentValid,ageConditions} from './privacy-guardian-rules.js';
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Result={mode:'paid';outcome:'restored'|'restoreLimitReached'|'nothingToRestore';remaining:number;applied:boolean};
type Receipt={memberId:string;actorId:string;reason:string;mode:string;result:Result};
type Participant={mode:string;status:string;age:string;consentVersion:string;startAt:string;endAt:string;accessChangedAt?:string};
export function createPaidRestoration(options:{table:(name:string)=>string;termsVersion:string;account:(id:string,now:number)=>Promise<Member|null>;eligible:(m:Member,now:number)=>boolean}){
  const {table,termsVersion,account,eligible}=options;
  const actual=table===paidTable;
  if(!actual&&table('memberships')!=='qa_ff_paid_v1_memberships')throw Error('Invalid restoration namespace');
  if(actual&&termsVersion!==paidTermsVersion)throw Error('Invalid terms version');
  return async function restore(id:string,actorId:string,requestId:string,reason:string,now=Date.now()){
    if(actual&&!paidReleaseApproved())throw new RedemptionRule('שער השחרור נעול',403);
    if(!uuid.test(id)||!uuid.test(actorId)||!uuid.test(requestId)||typeof reason!=='string'||!reason.trim()||reason.length>500)throw new RedemptionRule('פרטי החזרה לא תקינים',400);
    reason=reason.trim();
    const lookup=async()=>(await db.get<Receipt>(table('policy_receipts'),[requestId],{consistent:true}))[0];
    const replay=(r:Receipt)=>{
      if(r.mode!=='paid'||r.memberId!==id||r.actorId!==actorId||r.reason!==reason)throw new RedemptionRule('אסמכתא אינה תואמת לפעולה',409);
      return {...r.result,replayed:true};
    };
    for(let attempt=0;attempt<3;attempt++){
      const previous=await lookup();if(previous)return replay(previous);
      const [p]=await db.get<Participant>(table('test_pilot_participants'),[id],{consistent:true});
      if(!p||p.mode!=='paid'||p.status!=='active'||!ageConsentValid(p,termsVersion)||(actual?!approvedPaidParticipant(p,termsVersion,now):!(Date.parse(p.startAt)<=now&&now<Date.parse(p.endAt))))throw new RedemptionRule('נדרשת השתתפות מאושרת',403);
      const m=await account(id,now);
      if(!m||m.mode!=='paid'||!eligible(m,now)||!m.cycleId||!['BASIC','PLUS','VIP'].includes(m.tier))throw new RedemptionRule('נדרש מנוי פעיל');
      if(![m.quota,m.used,m.penalty,m.restored??0,m.revision].every(x=>Number.isSafeInteger(x)&&x>=0)||m.used+m.penalty>m.quota)throw new RedemptionRule('יתרה לא תקינה');
      const restored=m.restoreCycle===m.cycleId?(m.restored??0):0;
      const outcome=restored>=(m.tier==='VIP'?2:1)?'restoreLimitReached':m.used===0?'nothingToRestore':'restored';
      const applied=outcome==='restored';
      const result:Result={mode:'paid',outcome,applied,remaining:m.quota-m.used-m.penalty+(applied?1:0)};
      const at=new Date(now).toISOString();
      const patch=applied?{used:m.used-1,restored:restored+1,restoreCycle:m.cycleId,revision:m.revision+1,...(m.trackingSince?{serviceValue:Math.max(0,(m.serviceValue||0)-100)}:{}),history:[{action:'restored',actorId,remaining:result.remaining,reason,restorationType:'redemption',at},...(m.history||[])].slice(0,100)}:{revision:m.revision};
      try{
        if(actual&&!eligible(m,Date.now()))throw new RedemptionRule('תקופת השירות הסתיימה או אינה זמינה',403);
        await db.transact([
          db.tx.update(table('test_pilot_participants'),[{id,record:{status:'active'},if:{mode:'paid',status:'active',...ageConditions(p,termsVersion),startAt:p.startAt,endAt:p.endAt,accessChangedAt:p.accessChangedAt}}],{patch:true}),
          db.tx.update(table('memberships'),[{id,record:patch,if:{mode:'paid',revision:m.revision}}],{patch:true}),
          db.tx.add(table('policy_receipts'),[{id:requestId,mode:'paid',memberId:id,actorId,reason,result,createdAt:at}])
        ]);
        return result;
      }catch(e){
        const saved=await lookup();if(saved)return replay(saved);
        if(attempt===2||!isAppDatabaseError(e)||!['AppDatabaseConflict','AppDatabaseConditionFailed'].includes(e.code))throw e;
      }
    }
    throw new RedemptionRule('ההחזרה לא אומתה',409,'FF_OUTCOME_UNKNOWN');
  };
}
