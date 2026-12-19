import {db,error,json,roles} from '@appdeploy/sdk';
import type {RouterContext,RouterMiddleware} from '@appdeploy/sdk';
import {paidTable,paidTermsVersion,paidReleaseApproved} from './paid-release';
import {documentVersions,terms,privacy,approvedPaidTerms,approvedPaidPrivacy,documentsApproved,acceptanceMatches,validAcceptance,consentRequired} from './app-consent-rules.js';
export {consentRequired};
type Mode='test'|'paid';
type Receipt={mode:string;customerId:string;kind:string;terms:boolean;privacy:boolean;marketing:boolean;termsVersion:string;privacyVersion:string;createdAt:string};
const table=(mode:Mode)=>mode==='paid'?paidTable('test_consent_receipts'):'test_consent_receipts';
const versions=(mode:Mode)=>documentVersions(mode,paidTermsVersion);
const receiptId=(mode:Mode,id:string)=>'app-use:'+id+':'+versions(mode).termsVersion+':'+versions(mode).privacyVersion;
async function receipt(mode:Mode,id:string){return (await db.get<Receipt>(table(mode),[receiptId(mode,id)],{consistent:true}))[0];}
export async function hasCurrentPaidConsent(id:string){
 return paidReleaseApproved()&&acceptanceMatches(await receipt('paid',id),'paid',id,versions('paid'));
}
export async function appConsentState(mode:Mode,id:string){const v=versions(mode),r=await receipt(mode,id),accepted=acceptanceMatches(r,mode,id,v);return {...v,accepted,acceptedAt:accepted?r?.createdAt:null,marketing:accepted?r?.marketing:false,draft:mode==='test'||!documentsApproved,terms:mode==='paid'?approvedPaidTerms:terms,privacy:mode==='paid'?approvedPaidPrivacy:privacy};}
export async function acceptAppConsent(ctx:RouterContext,mode:Mode){
 const id=ctx.user!.userId,v=versions(mode),b=ctx.body as {action:string;terms:boolean;privacy:boolean;marketing:boolean;termsVersion:string;privacyVersion:string};
 if(mode==='paid'&&(!paidReleaseApproved()||!documentsApproved||paidTermsVersion.startsWith('UNAPPROVED')))return error('התקנון המסחרי טרם אושר',403);
 if(!validAcceptance(b,v))return error('יש לקרוא ולאשר את הגרסאות העדכניות של שני המסמכים',400);
 const key=receiptId(mode,id),old=await receipt(mode,id);
 if(!acceptanceMatches(old,mode,id,v)){
 const record={id:key,kind:'app-use-consent',mode,customerId:id,...v,terms:true,privacy:true,marketing:b.marketing,createdAt:new Date().toISOString()};
 try{await db.tx.add(table(mode),[record]);}catch(e){if(!acceptanceMatches(await receipt(mode,id),mode,id,v))throw e;}
 }
 const state=await appConsentState(mode,id);if(!state.accepted)return json({error:'שמירת ההסכמה לא אומתה',code:'FF_OUTCOME_UNKNOWN'},409);return json({mode,saved:true,consent:state});
}
export function requireAppConsent(mode:Mode):RouterMiddleware{return async ctx=>{
 if(ctx.user?.role==='owner'&&(await roles.get())?.role==='owner')return;
 if(!ctx.user)return error('יש להתחבר לחשבון',401);
 if(mode==='paid'&&(!paidReleaseApproved()||!documentsApproved||paidTermsVersion.startsWith('UNAPPROVED')))return error('התקנון המסחרי טרם אושר',403);
 if(!acceptanceMatches(await receipt(mode,ctx.user.userId),mode,ctx.user.userId,versions(mode)))return error('יש לאשר את תנאי השימוש ומדיניות הפרטיות העדכניים',403);
};}
