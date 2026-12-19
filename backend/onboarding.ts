import {db,error,json,requireAuth} from '@appdeploy/sdk';
import type {RouterContext,RouterRoutes} from '@appdeploy/sdk';
import {paidReleaseApproved,paidTable,paidLocked,paidTermsVersion} from './paid-release';
import {approvedPaidParticipant} from './paid-continuation.js';
import {pilotAccess,requireCurrentOwner} from './pilot-access';
import {appConsentState,acceptAppConsent} from './app-consent';
import {hasOpenInvitation} from './paid-invite-access';

type Mode='test'|'paid';
type Profile={mode:string;revision:number;onboardingVersion?:number;firstName?:string;lastName?:string;phone?:string;birthDate?:string;cardNameEnglish?:string;alias?:string;marketingOptIn?:boolean;email?:string};
const table=(mode:Mode)=>mode==='paid'?paidTable('test_customer_profiles'):'test_customer_profiles';
const name=(v:unknown)=>typeof v==='string'?v.trim().replace(/\s+/g,' '):'';
const validName=(v:string)=>v.length>=1&&v.length<=50&&/^[\p{L}\p{M}][\p{L}\p{M} .’'-]*$/u.test(v);
const phone=(v:unknown,mode:Mode)=>{
 if(typeof v!=='string')return '';
 let n=v.trim().replace(/[ ()-]/g,'');
 if(mode==='test')return /^000000\d{4}$/.test(n)?n:'';
 if(n.startsWith('+972'))n='0'+n.slice(4);else if(n.startsWith('972'))n='0'+n.slice(3);
 return /^05\d{8}$/.test(n)?n:'';
};
function validBirth(v:string){if(v==='')return true;if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||v<'1900-01-01'||v>new Date().toISOString().slice(0,10))return false;const t=Date.parse(v+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v;}
export function onboardingComplete(p:Profile|null|undefined,mode:Mode){return p?.mode===mode&&p.onboardingVersion===1&&validName(p.firstName||'')&&validName(p.lastName||'')&&!!phone(p.phone,mode);}
async function access(ctx:RouterContext,mode:Mode){if(mode==='test'){const test=await pilotAccess(ctx);return test.owner||(!paidReleaseApproved()&&(test.allowed||test.endAt!==null));}if(!paidReleaseApproved())return false;const [p]=await db.get<{mode:string;status:string;age:string;startAt:string;endAt:string}>(paidTable('test_pilot_participants'),[ctx.user!.userId],{consistent:true});return p?approvedPaidParticipant(p,paidTermsVersion,Date.now()):await hasOpenInvitation(ctx);}
async function read(ctx:RouterContext,mode:Mode){if(!await access(ctx,mode))return error('הגישה אינה זמינה',403);const [p]=await db.get<Profile>(table(mode),[ctx.user!.userId],{consistent:true});if(p&&p.mode!==mode)return error('חשבון לא תואם',409);const consent=await appConsentState(mode,ctx.user!.userId);return json({mode,complete:onboardingComplete(p,mode)&&consent.accepted,profileComplete:onboardingComplete(p,mode),consent,profile:p?{firstName:p.firstName||'',lastName:p.lastName||'',phone:p.phone||'',birthDate:p.birthDate||'',cardNameEnglish:p.cardNameEnglish||'',revision:p.revision}:null,email:ctx.user!.email||null});}
async function save(ctx:RouterContext,mode:Mode){
 if(!await access(ctx,mode))return error('הגישה אינה זמינה',403);
 const b=ctx.body as {firstName?:unknown;lastName?:unknown;phone?:unknown;birthDate?:unknown;cardNameEnglish?:unknown;expectedRevision?:unknown}|null;
 if(!b)return error('חסרים פרטים',400);
 if((b as {action?:string}).action==='acceptTerms')return acceptAppConsent(ctx,mode);
 if(!(await appConsentState(mode,ctx.user!.userId)).accepted)return error('יש לאשר את תנאי השימוש ומדיניות הפרטיות תחילה',403);
 const firstName=name(b.firstName),lastName=name(b.lastName),mobile=phone(b.phone,mode),birthDate=typeof b.birthDate==='string'?b.birthDate:'',cardNameEnglish=name(b.cardNameEnglish);
 if(!validName(firstName)||!validName(lastName)||!mobile||!validBirth(birthDate)||!Number.isInteger(b.expectedRevision)||!ctx.user!.email)return error('יש להשלים שם פרטי, שם משפחה, טלפון תקין ומייל מאומת',400);
 if(cardNameEnglish&&(!/^[A-Za-z][A-Za-z .'-]{0,59}$/.test(cardNameEnglish)||!/[A-Za-z] [A-Za-z]/.test(cardNameEnglish)))return error('יש להזין שם מלא באנגלית או להשאיר ריק',400);
 const id=ctx.user!.userId,[old]=await db.get<Profile>(table(mode),[id],{consistent:true});
 if(old&&old.mode!==mode)return error('חשבון לא תואם',409);
 if(b.expectedRevision!==(old?.revision??-1))return error('הפרטים השתנו. יש לרענן ולנסות שוב',409);
 const fields={mode,onboardingVersion:1,firstName,lastName,phone:mobile,birthDate,cardNameEnglish,updatedAt:new Date().toISOString(),...(mode==='paid'?{email:ctx.user!.email}:{})};
 if(old){const [ok]=await db.tx.update(table(mode),[{id,record:{...fields,revision:old.revision+1},if:{revision:old.revision}}],{patch:true});if(!ok)return json({error:'השמירה לא אומתה. יש לרענן',code:'FF_OUTCOME_UNKNOWN'},409);}
 else{const [ok]=await db.tx.add(table(mode),[{id,...fields,alias:mode==='test'?'TEST-Member':firstName+' '+lastName,marketingOptIn:false,revision:0}]);if(!ok)return json({error:'השמירה לא אומתה. יש לרענן',code:'FF_OUTCOME_UNKNOWN'},409);}
 const [verified]=await db.get<Profile>(table(mode),[id],{consistent:true});if(!onboardingComplete(verified,mode))return json({error:'השמירה לא אומתה',code:'FF_OUTCOME_UNKNOWN'},409);
 return json({mode,saved:true,complete:true});
}
export const onboardingRoutes:RouterRoutes={
 'GET /api/onboarding/test':[requireAuth(),ctx=>read(ctx,'test')],
 'POST /api/onboarding/test':[requireAuth(),ctx=>save(ctx,'test')],
 'GET /api/onboarding/paid':[requireAuth(),paidLocked,ctx=>read(ctx,'paid')],
 'POST /api/onboarding/paid':[requireAuth(),paidLocked,ctx=>save(ctx,'paid')],
 'GET /api/admin/paid-pilot/:id/profile':[requireAuth(),requireCurrentOwner,paidLocked,async ctx=>{
  if(!paidReleaseApproved())return error('הפיילוט בתשלום נעול',403);
  if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(ctx.params.id))return error('מזהה לא תקין',400);
  const [p]=await db.get<Profile>(table('paid'),[ctx.params.id],{consistent:true});
  return json({mode:'paid',profile:p?.mode==='paid'?{firstName:p.firstName,lastName:p.lastName,phone:p.phone,email:p.email,birthDate:p.birthDate,cardNameEnglish:p.cardNameEnglish}:null});
 }]
};
