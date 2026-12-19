import {db,json,error,requireAuth} from '@appdeploy/sdk';
import type {RouterContext,RouterRoutes} from '@appdeploy/sdk';
import {paidTable,paidLocked} from './paid-release';
import {requireCurrentOwner} from './pilot-access';
import {appConsentState} from './app-consent';
import {privacyInput} from './privacy-guardian-rules.js';
const table=paidTable('test_consent_receipts');
const key=(id:string)=>'privacy:'+id;
type Request={id:string;kind:string;status:string;createdAt:string;updatedAt?:string;reviewedBy?:string};
type State={mode:string;customerId:string;revision:number;marketing?:boolean;items:Request[]};
const empty=(id:string):State=>({mode:'paid',customerId:id,revision:-1,items:[]});
async function state(id:string){const [r]=await db.get<State>(table,[key(id)],{consistent:true});if(r&&(r.mode!=='paid'||r.customerId!==id||!Array.isArray(r.items)))throw Error('Invalid privacy state');return r||empty(id);}
async function view(id:string){const r=await state(id),c=await appConsentState('paid',id);return {mode:'paid',revision:r.revision,marketing:r.marketing??(c.accepted&&c.marketing===true),items:r.items.map(({id,kind,status,createdAt,updatedAt})=>({id,kind,status,createdAt,updatedAt:updatedAt||null})),automaticDeletion:false};}
async function save(id:string,old:State,next:State){const fields={...next,revision:old.revision+1};return old.revision<0?(await db.tx.add(table,[{id:key(id),...fields}]))[0]:(await db.tx.update(table,[{id:key(id),record:fields,if:{mode:'paid',customerId:id,revision:old.revision}}],{patch:true}))[0];}
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const paidPrivacyRoutes:RouterRoutes={
 'GET /api/paid-pilot/privacy':[requireAuth(),paidLocked,async ctx=>json(await view(ctx.user!.userId))],
 'POST /api/paid-pilot/privacy':[requireAuth(),paidLocked,async ctx=>{
 const b=privacyInput(ctx.body);if(!b)return error('בקשה לא תקינה',400);const id=ctx.user!.userId,old=await state(id);
 if(b.action==='marketing'){if(b.revision!==old.revision)return error('יש לרענן',409);if(b.enabled===true&&!(await appConsentState('paid',id)).accepted)return error('יש לאשר תנאים מעודכנים לפני הצטרפות לשיווק',403);if(!await save(id,old,{...old,marketing:b.enabled}))return error('יש לרענן',409);}
 else{const prior=old.items.find(x=>x.id===b.requestId);if(prior){if(prior.kind!==b.kind)return error('מזהה בקשה כבר בשימוש',409);return json(await view(id));}if(old.items.length>=100)return error('יש לפנות למפעיל המועדון להמשך טיפול; אין למחוק היסטוריה',409);const next={...old,items:[{id:b.requestId,kind:b.kind,status:'pending',createdAt:new Date().toISOString()},...old.items]};if(!await save(id,old,next))return json({error:'יש לברר באותה אסמכתה',code:'FF_OUTCOME_UNKNOWN'},409);}
 return json(await view(id));
 }],
 'GET /api/admin/paid-pilot/privacy/:id':[requireAuth(),requireCurrentOwner,paidLocked,async ctx=>uuid.test(ctx.params.id)?json(await view(ctx.params.id)):error('מזהה לא תקין',400)],
 'POST /api/admin/paid-pilot/privacy/:id':[requireAuth(),requireCurrentOwner,paidLocked,async ctx=>{
 const b=ctx.body as {requestId?:string;revision?:number;status?:string;identityVerified?:boolean}|null,id=ctx.params.id;
 if(!uuid.test(id)||!uuid.test(b?.requestId||'')||!['in-review','handled'].includes(b?.status||'')||b?.identityVerified!==true)return error('נדרש אימות זהות ופרטי טיפול',400);
 const old=await state(id),r=old.items.find(x=>x.id===b!.requestId);if(!r||old.revision!==b!.revision||r.status==='handled')return error('הבקשה השתנתה',409);
 if(!await save(id,old,{...old,items:old.items.map(x=>x.id===r.id?{...x,status:b!.status!,updatedAt:new Date().toISOString(),reviewedBy:ctx.user!.userId}:x)}))return error('יש לרענן',409);
 return json(await view(id));
 }]
};