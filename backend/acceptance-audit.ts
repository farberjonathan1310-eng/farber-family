import {db,json,error} from '@appdeploy/sdk';
import type {RouterContext} from '@appdeploy/sdk';
import {paidReleaseApproved} from './paid-release';
import {auditFlex,auditLedger} from './acceptance-rules.js';
import {lifetimeRewarded} from './referrals';
import type {ReferralWallet} from './referrals';

type Row = {mode?:string;status?:string;startAt?:string;endAt?:string;tier?:string;
  quota?:number;used?:number;penalty?:number;revision?:number;ledgerSeq?:number;
  paidTotal?:number;refundedTotal?:number;memberId?:string;seq?:number;amount?:number;outcome?:string};
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;

const state=(p:Row|null,now:number)=>{
  if(!p)return 'missing';
  if(p.mode!=='test')return 'invalid';
  const start=Date.parse(p.startAt||''),end=Date.parse(p.endAt||'');
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return 'invalid';
  if(now<start)return 'notStarted';
  if(now>=end)return 'expired';
  return p.status==='active'?'active':p.status==='suspended'?'suspended':'invalid';
};
// This owner-only diagnostic never calls account(), which can settle due jobs.
// No writes, no raw customer profile, no commercial records, no actual reconciliation claims.
export async function acceptanceAudit(ctx:RouterContext){
  const id=ctx.params?.memberId||ctx.query?.memberId;
  if(!uuid.test(id||'')||id===ctx.user!.userId)return error('נדרש מזהה חשבון בדיקה נפרד מהמנהל',400);
  const now=Date.now();
  const [[p],[m],[control],[f]]=await Promise.all([
    db.get<Row>('test_pilot_participants',[id],{consistent:true}),
    db.get<Row>('memberships',[id],{consistent:true}),
    db.get<{paused?:boolean}>('test_pilot_control',['global'],{consistent:true}),
    db.get<Record<string,unknown>>('test_flex_accounts',[id],{consistent:true})
  ]);
  if((p&&p.mode!=='test')||(m&&m.mode!=='test')||(f&&f.mode!=='test'))return error('הנתונים אינם בסביבת בדיקה',409);
  const [flexAfter]=await db.get<Record<string,unknown>>('test_flex_accounts',[id],{consistent:true});
  const flexAudit=(f?.revision!==flexAfter?.revision||f?.passId!==flexAfter?.passId)?{status:'changed'}:auditFlex(f);
  // The referral diagnostic exposes only aggregate state, never a referral code or another account ID.
  const [walletResult,awardResult]=await Promise.allSettled([
    db.get<ReferralWallet>('test_referral_wallets',[id],{consistent:true}),
    db.get<{mode:string;amount:number;purchaseReceipt:string}>('test_referral_awards',[id],{consistent:true})
  ]);
  let referralAudit:{status:string;balance?:number;lifetimeRewarded?:boolean;awardStatus?:string;awardAmount?:number}={status:'unverified'};
  if(walletResult.status==='fulfilled'&&awardResult.status==='fulfilled'){
    const w=walletResult.value[0],award=awardResult.value[0];
    const validWallet=!w||(w.mode==='test'&&Number.isFinite(w.balance)&&w.balance>=0&&count(w.revision));
    const validAward=!award||(award.mode==='test'&&(award.amount===0||award.amount===30)&&typeof award.purchaseReceipt==='string'&&award.purchaseReceipt.length>0);
    if(validWallet&&validAward){
      try{
        referralAudit={status:'matched',balance:w?.balance??0,lifetimeRewarded:w?await lifetimeRewarded(name=>name,w,id):false,awardStatus:award?'recorded':'none',awardAmount:award?.amount??0};
      }catch{referralAudit={status:'unverified'};}
    }else referralAudit={status:'invalid'};
  }
  const base={mode:'test',readOnly:true,flexAudit,referralAudit,externalReleaseApproved:paidReleaseApproved(),participant:state(p,now),paused:control?.paused===true,checkedAt:new Date(now).toISOString()};
  if(!m)return json({...base,membership:null,ledger:{status:'noMembership'}});
  const quota=count(m.quota)&&count(m.used)&&count(m.penalty)&&m.used+m.penalty<=m.quota;
  const tierQuota=m.tier==='BASIC'?2:m.tier==='PLUS'?3:m.tier==='VIP'?4:null;
  const membership={tier:tierQuota?m.tier:null,status:m.status||'active',quota:count(m.quota)?m.quota:null,used:count(m.used)?m.used:null,penalty:count(m.penalty)?m.penalty:null,
    rawRemaining:quota?m.quota!-m.used!-m.penalty!:null,countersValid:quota&&tierQuota===m.quota,revision:count(m.revision)?m.revision:null};
  const seq=m.ledgerSeq??0;
  if(!count(seq))return json({...base,membership,ledger:{status:'invalidSequence'}});
  if(seq>20)return json({...base,membership,ledger:{status:'partial',total:seq}});
  const entries=seq?await db.get<Row>('test_billing_entries',Array.from({length:seq},(_,i)=>id+':'+(i+1)),{consistent:true}):[];
  const [after]=await db.get<Row>('memberships',[id],{consistent:true});
  if(!after||after.mode!=='test'||after.revision!==m.revision||after.ledgerSeq!==m.ledgerSeq||
    after.paidTotal!==m.paidTotal||after.refundedTotal!==m.refundedTotal)return json({...base,membership,ledger:{status:'changed'}});
  return json({...base,membership,ledger:auditLedger(m,entries,id)});
}
