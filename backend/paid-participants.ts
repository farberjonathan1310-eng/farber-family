import {db,json,error,isAppDatabaseError} from '@appdeploy/sdk';
import type {RouterContext} from '@appdeploy/sdk';
import {paidReleaseApproved,paidTable,paidTermsVersion,firstPaidPilotStage,paidPilotCapacity} from './paid-release';
import {ageConsentValid,enrollmentAgeValid,ageConditions} from './privacy-guardian-rules.js';
import {documentsApproved} from './app-consent-rules.js';
import {paidBackupKeyReady} from './paid-backup-crypto';
import {inviteTable,openInvite,isTier,isRehearsalId} from './paid-invite-access';
import type {Invite,Tier} from './paid-invite-access';
import {paidPilotTierAllowed} from './paid-release';

const participants=paidTable('test_pilot_participants');
const seatsTable=paidTable('test_pilot_seats');
const controlTable=paidTable('test_pilot_control');
const capacity=paidPilotCapacity,duration=30*86400000;
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Participant={mode:string;status:string;age:string;consentVersion:string;startAt:string;endAt:string;frequency:string;accessChangedAt?:string};
type Seats={revision:number;ends:Record<string,string>};
type Control={paused:boolean;revision:number};
const open=()=>paidReleaseApproved()&&documentsApproved&&!paidTermsVersion.startsWith('UNAPPROVED');
const current=(p:Participant|null,now:number)=>p?.mode==='paid'&&['active','suspended'].includes(p.status)&&Date.parse(p.startAt)<=now&&now<Date.parse(p.endAt);
const conflict=(e:unknown)=>isAppDatabaseError(e)&&['AppDatabaseConflict','AppDatabaseDuplicateId','AppDatabaseConditionFailed'].includes(e.code);

type Enrollment={customerId?:string;frequency?:string;adultVerified?:boolean;guardianVerified?:boolean;guardianReference?:string;age?:string;consentRecorded?:boolean;termsVersion?:string};
export async function enrollPaidParticipant(ctx:RouterContext){return enrollFor(ctx.user!.userId,ctx.body as Enrollment|null);}
export async function enrollInvitedParticipant(invite:Invite,id:string,tier:Tier){
 if(!openInvite(invite)||!isTier(tier)||!paidPilotTierAllowed(tier))return error('ההזמנה או המסלול אינם זמינים',403);
 return enrollFor(invite.ownerId,{customerId:id,frequency:invite.frequency,age:'adult',adultVerified:invite.adultVerified,consentRecorded:true,termsVersion:invite.termsVersion},{invite,tier});
}
async function enrollFor(ownerId:string,b:Enrollment|null,selection?:{invite:Invite;tier:Tier}){
  if(!open())return error('שער השחרור נעול',403);
  const id=b?.customerId,minor=b?.age==='minor';
  if(typeof id!=='string'||!uuid.test(id)||id===ownerId||!b?.frequency||
     !['weekly','biweekly','threeWeeks','monthly','nonMember'].includes(b.frequency)||
     !enrollmentAgeValid(b,paidTermsVersion))
    return error('נדרש חשבון נפרד, אימות גיל והסכמה מתועדת לתנאים המאושרים',400);
  if(isRehearsalId(id))return error('חשבון הניסיון אינו מיועד לצירוף מסחרי',403);
  if(firstPaidPilotStage){
    if(b.age!=='adult'||b.adultVerified!==true)return error('בשלב הראשון ניתן לצרף בגיר מאומת בלבד',403);
    const [[testSeat],[testProfile],keyReady]=await Promise.all([
      db.get('test_pilot_participants',[id],{consistent:true}),
      db.get('test_customer_profiles',[id],{consistent:true}),
      paidBackupKeyReady()
    ]);
    if(testSeat||testProfile)return error('נדרש חשבון מסחרי נפרד מחשבון TEST',409);
    if(!keyReady)return error('יש לאמת מפתח גיבוי להצטרפות הראשונה',503);
  }
  for(let i=0;i<3;i++){
    const now=Date.now();
    if(selection&&!openInvite(selection.invite,now))return error('תוקף ההזמנה פג',409);
    const [[p],[seats],[control]]=await Promise.all([
      db.get<Participant>(participants,[id],{consistent:true}),
      db.get<Seats>(seatsTable,['active'],{consistent:true}),
      db.get<Control>(controlTable,['global'],{consistent:true})
    ]);
    if(p&&p.mode!=='paid')return error('נתוני סביבה לא תקינים',409);
    if(current(p,now)){
      if(selection)return error('קיימת השתתפות קודמת; יש לרענן',409);
      if(p!.status!=='active')return error('הגישה מושהית; יש לחדש אותה בנפרד',409);
      if(!ageConsentValid(p,paidTermsVersion))return error('נדרש אימות הסכמה מעודכן',409);
      return json({mode:'paid',id,endAt:p!.endAt,existing:true});
    }
    if(p)return error('השתתפות קודמת הסתיימה; אין הארכה אוטומטית',409);
    if(control?.paused)return error('הצירוף מושהה',409);
    // Never silently discard seats or allow a new enrollment to reset an existing pilot.
    const ends={...(seats?.ends||{})};
    if(Object.keys(ends).length>=capacity)return error('אין מקום פנוי בשלב הפיילוט הפעיל',409);
    const endAt=new Date(now+duration).toISOString();
    ends[id]=endAt;
    const row={id,mode:'paid',status:'active',age:minor?'minor':'adult',consentVersion:paidTermsVersion,...(minor?{guardianVerified:true,guardianReference:b.guardianReference,guardianTermsVersion:paidTermsVersion,guardianConfirmedAt:new Date(now).toISOString(),guardianConfirmedBy:ownerId}:{}),frequency:b.frequency,startAt:new Date(now).toISOString(),endAt,confirmedBy:ownerId,consentRecordedAt:new Date(now).toISOString(),...(selection?{selectedTier:selection.tier,inviteId:selection.invite.linkId}:{})};
    try{
      await db.transact([
        seats?db.tx.update(seatsTable,[{id:'active',record:{ends,revision:seats.revision+1},if:{revision:seats.revision}}],{patch:true}):db.tx.add(seatsTable,[{id:'active',ends,revision:0}]),
        db.tx.add(participants,[row]),
        ...(selection?[db.tx.update(inviteTable,[{id:selection.invite.id,record:{status:'selected',memberId:id,selectedTier:selection.tier,selectedAt:new Date(now).toISOString(),revision:selection.invite.revision+1},if:{revision:selection.invite.revision,status:'open',linkId:selection.invite.linkId,expiresAt:selection.invite.expiresAt}}],{patch:true})]:[]),
        control?db.tx.update(controlTable,[{id:'global',record:{paused:false},if:{paused:false,revision:control.revision}}],{patch:true}):db.tx.add(controlTable,[{id:'global',paused:false,revision:0}])
      ]);
      return json({mode:'paid',id,endAt,existing:false,...(selection?{selected:true,tier:selection.tier,paid:false}:{})},201);
    }catch(e){if(!conflict(e))throw e;}
  }
  return error('רשימת המשתתפים השתנתה; יש לרענן',409);
}

export async function listPaidParticipants(){
  if(!open())return error('שער השחרור נעול',403);
  const [seats]=await db.get<Seats>(seatsTable,['active'],{consistent:true});
  const ids=Object.keys(seats?.ends||{});
  if(ids.length>capacity||ids.some(id=>!uuid.test(id)))return error('רשימת מקומות לא תקינה',409);
  const rows=ids.length?await db.get<Participant>(participants,ids,{consistent:true}):[];
  if(rows.some(p=>!p||p.mode!=='paid'))return error('רשימת המשתתפים אינה עקבית',409);
  return json({mode:'paid',capacity,durationDays:30,participants:rows.map((p,i)=>({id:ids[i],status:p!.status,startAt:p!.startAt,endAt:p!.endAt,frequency:p!.frequency,age:p!.age,guardianRecorded:p!.age==='minor'&&ageConsentValid(p,paidTermsVersion)})),total:ids.length});
}

export async function setPaidParticipantAccess(ctx:RouterContext){
  if(!open())return error('שער השחרור נעול',403);
  const id=ctx.params.id,b=ctx.body as {status?:string;expectedStatus?:string;expectedEndAt?:string;reason?:string}|null;
  if(!uuid.test(id)||!b||!['active','suspended'].includes(b.status||'')||!['active','suspended'].includes(b.expectedStatus||'')||
    typeof b.expectedEndAt!=='string'||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)return error('פרטי שינוי גישה לא תקינים',400);
  const [p]=await db.get<Participant>(participants,[id],{consistent:true});
  if(!p||p.mode!=='paid'||!['active','suspended'].includes(p.status)||!Number.isFinite(Date.parse(p.startAt))||!Number.isFinite(Date.parse(p.endAt))||Date.parse(p.startAt)>Date.now()||Date.parse(p.startAt)>=Date.parse(p.endAt)||p.endAt!==b.expectedEndAt)return error('נתוני המשתתף השתנו',409);
  if(p.status===b.status)return json({mode:'paid',status:p.status,unchanged:true});
  if(p.status!==b.expectedStatus||!ageConsentValid(p,paidTermsVersion))return error('מצב המשתתף או ההסכמה השתנה',409);
  const [ok]=await db.tx.update(participants,[{id,record:{status:b.status,accessChangedAt:new Date().toISOString(),accessReason:b.reason.trim(),accessChangedBy:ctx.user!.userId},if:{mode:'paid',status:p.status,endAt:p.endAt,accessChangedAt:p.accessChangedAt,...ageConditions(p,paidTermsVersion)}}],{patch:true});
  return ok?json({mode:'paid',status:b.status}):error('מצב המשתתף השתנה',409);
}

export async function getPaidControl(){
  if(!open())return error('שער השחרור נעול',403);
  const [record]=await db.get<Control>(controlTable,['global'],{consistent:true});
  return json({mode:'paid',paused:record?.paused??false,revision:record?.revision??-1});
}

export async function setPaidControl(ctx:RouterContext){
  if(!open())return error('שער השחרור נעול',403);
  const b=ctx.body as {paused?:boolean;expectedRevision?:number;reason?:string}|null;
  if(!b||typeof b.paused!=='boolean'||!Number.isSafeInteger(b.expectedRevision)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)return error('נדרשים מצב, גרסה וסיבה',400);
  const [p]=await db.get<Control>(controlTable,['global'],{consistent:true});
  if((p?.revision??-1)!==b.expectedRevision)return error('מצב הבקרה השתנה',409);
  const record={paused:b.paused,revision:(p?.revision??-1)+1,reason:b.reason.trim(),changedBy:ctx.user!.userId,changedAt:new Date().toISOString()};
  const ok=p?(await db.tx.update(controlTable,[{id:'global',record,if:{revision:p.revision}}],{patch:true}))[0]:(await db.tx.add(controlTable,[{id:'global',...record}]))[0];
  return ok?json({mode:'paid',paused:record.paused,revision:record.revision}):error('מצב הבקרה השתנה',409);
}
