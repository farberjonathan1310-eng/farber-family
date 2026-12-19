import {db,error,json,requireAuth} from '@appdeploy/sdk';
import type {RouterContext,RouterRoutes} from '@appdeploy/sdk';
import {requireCurrentOwner} from './pilot-access';
import {paidLocked,paidTable,paidTermsVersion,paidPilotTierAllowed} from './paid-release';
import {appConsentState,hasCurrentPaidConsent} from './app-consent';
import {documentVersions,terms,privacy} from './app-consent-rules.js';
import {onboardingComplete} from './onboarding';
import {enrollInvitedParticipant} from './paid-participants';
import {inviteTable,invitationKey,normalizeEmail,ownInvitation,openInvite,isRehearsalAccount,isTier,frequencies,uuid} from './paid-invite-access';
import type {Invite} from './paid-invite-access';

const owner=[requireAuth(),requireCurrentOwner,paidLocked];
const view=(r:Invite)=>({linkId:r.linkId,maskedEmail:r.maskedEmail,recommendedTier:r.recommendedTier,status:r.status==='open'&&Date.parse(r.expiresAt)<=Date.now()?'expired':r.status,expiresAt:r.expiresAt,memberId:r.memberId??null,selectedTier:r.selectedTier??null});
const plans=['BASIC','PLUS','VIP'].filter(paidPilotTierAllowed);
async function status(ctx:RouterContext){
 if(ctx.user!.role==='owner')return json({mode:'paid',invitation:null});
 const id=ctx.user!.userId;
 const [p]=await db.get(paidTable('test_pilot_participants'),[id],{consistent:true});
 if(!p&&isRehearsalAccount(ctx)){
   return json({mode:'paid',invitation:{trial:true,linkId:'rehearsal-dec14',recommendedTier:'BASIC',allowedTiers:['BASIC','PLUS','VIP'],expiresAt:'2026-12-15T20:00:00Z',consent:{...documentVersions('test',paidTermsVersion),draft:true,terms,privacy,accepted:false}}});
 }
 const r=await ownInvitation(ctx);
 if(p||!r||!openInvite(r)|| (ctx.query.link&&ctx.query.link!==r.linkId))return json({mode:'paid',invitation:null});
 return json({mode:'paid',invitation:{trial:false,linkId:r.linkId,recommendedTier:r.recommendedTier,allowedTiers:plans,expiresAt:r.expiresAt}});
}
async function manage(ctx:RouterContext){
 const b=ctx.body as {action?:string;email?:unknown;tier?:unknown;frequency?:string;adultVerified?:boolean}|null;
 const email=normalizeEmail(b?.email);
 if(!email||email===normalizeEmail(ctx.user!.email)||!['create','revoke'].includes(b?.action||''))return error('נדרש מייל אישי תקין של לקוח',400);
 const id=await invitationKey(email),[old]=await db.get<Invite>(inviteTable,[id],{consistent:true});
 if(old&&old.kind!=='personal-invite')return error('נתוני הזמנה אינם תקינים',409);
 if(b?.action==='revoke'){
   if(!old||old.status==='selected')return error('לא ניתן לבטל הזמנה שנוצלה; יש לנהל את המשתתף הקיים',409);
   if(old.status==='revoked')return json({mode:'paid',invitation:view(old)});
   const record={status:'revoked',revision:old.revision+1};
   if(!(await db.tx.update(inviteTable,[{id,record,if:{revision:old.revision,status:old.status}}],{patch:true}))[0])return error('ההזמנה השתנתה',409);
   return json({mode:'paid',invitation:view({...old,...record,status:'revoked'})});
 }
 if(!b||!isTier(b.tier)||!paidPilotTierAllowed(b.tier)||!frequencies.includes(b.frequency||'')||b.adultVerified!==true)return error('נדרש מסלול זמין ואימות בגירות',400);
 const [control]=await db.get<{paused:boolean}>(inviteTable,['global'],{consistent:true});
 if(control?.paused)return error('הצירוף מושהה',409);
 if(old?.status==='selected')return error('ההזמנה כבר נוצלה',409);
 if(old&&openInvite(old)){
   if(old.recommendedTier!==b.tier||old.frequency!==b.frequency)return error('יש לבטל את ההזמנה הקיימת לפני שינוי',409);
   return json({mode:'paid',invitation:view(old)});
 }
 const record:Invite={id,kind:'personal-invite',linkId:crypto.randomUUID(),status:'open',revision:(old?.revision??-1)+1,ownerId:ctx.user!.userId,maskedEmail:email[0]+'***@'+email.split('@')[1],recommendedTier:b.tier,frequency:b.frequency!,adultVerified:true,termsVersion:paidTermsVersion,expiresAt:new Date(Date.now()+7*86400000).toISOString()};
 const ok=old?(await db.tx.update(inviteTable,[{id,record,if:{revision:old.revision,status:old.status}}],{patch:true}))[0]:(await db.tx.add(inviteTable,[record]))[0];
 if(!ok)return error('ההזמנה השתנתה; יש לרענן',409);
 return json({mode:'paid',invitation:view(record)});
}
async function select(ctx:RouterContext){
 const b=ctx.body as {linkId?:string;tier?:unknown}|null;
 const id=ctx.user!.userId;
 if(!b||!uuid.test(b.linkId||'')||!isTier(b.tier)||!paidPilotTierAllowed(b.tier)||ctx.user!.role==='owner'||isRehearsalAccount(ctx))return error('בחירת מסלול לא תקינה',400);
 const r=await ownInvitation(ctx);
 if(!r||r.linkId!==b.linkId)return error('ההזמנה אינה זמינה לחשבון זה',403);
 if(r.status==='selected'&&r.memberId===id&&r.selectedTier===b.tier)return json({mode:'paid',selected:true,tier:b.tier,paid:false,existing:true});
 if(!openInvite(r))return error('ההזמנה אינה זמינה או שפג תוקפה',409);
 if(!await hasCurrentPaidConsent(id))return error('יש לאשר את התנאים',403);
 const [p]=await db.get<Parameters<typeof onboardingComplete>[0] & {mode:string;revision:number}>(paidTable('test_customer_profiles'),[id],{consistent:true});
 if(!onboardingComplete(p,'paid')||!(await appConsentState('paid',id)).accepted)return error('יש להשלים את פרטי החשבון וההסכמות',403);
 return enrollInvitedParticipant(r,id,b.tier);
}
export const invitationRoutes:RouterRoutes={
 'GET /api/paid-pilot/invitation':[requireAuth(),paidLocked,status],
 'POST /api/paid-pilot/invitation/select':[requireAuth(),paidLocked,select],
 'POST /api/admin/paid-pilot/invitation':[...owner,manage],
 'GET /api/admin/paid-pilot/invitations':[...owner,async ctx=>{
   const p=await db.list<Invite>(inviteTable,{limit:50,nextToken:ctx.query.cursor||undefined});
   return json({mode:'paid',items:p.items.filter(r=>r.kind==='personal-invite').map(view),nextToken:p.nextToken||null});
 }]
};
