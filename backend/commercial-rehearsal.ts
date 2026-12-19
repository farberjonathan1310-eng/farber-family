import {appUrl} from './app-origin';
import {db,json,error,requireAuth,notifications} from '@appdeploy/sdk';
import type {RouterContext,RouterRoutes} from '@appdeploy/sdk';
import {requireCurrentOwner} from './pilot-access';
import {paidReleaseApproved} from './paid-release';
import {renewalStage} from './renewal-policy.js';
import {maySendPersonalPush} from './paid-notice-rules.js';
import {rehearsalAccountEligible,rehearsalKindMatches,rehearsalUuidValid,rehearsalPlanValid} from './rehearsal-rules.js';

const table='qa_ff_commercial_device_v1';
const catalog={BASIC:{price:185,quota:2,days:30},PLUS:{price:270,quota:3,days:30},VIP:{price:360,quota:4,days:30},FLEX10:{price:900,quota:9,days:60},FLEX11:{price:1000,quota:10,days:65},FLEX12:{price:1100,quota:11,days:68}};
type Plan=keyof typeof catalog;
type Item={id:string;kind:string;title:string;body:string;at:string;read:boolean;state:string};
type Session={mode:string;target:string;plan:Plan;revision:number;expiresAt:string;enabled:boolean;items:Item[];lastSend:number;count:number;day:string;cycle:string};
const day=86400000;
async function read(id:string){return (await db.get<Session>(table,[id],{consistent:true}))[0];}
async function testAccount(id:string){
  if(!rehearsalUuidValid(id)||paidReleaseApproved())return false;
  const [[p],[f]]=await Promise.all([db.get<{mode:string;status:string;startAt:string;endAt:string}>('test_pilot_participants',[id],{consistent:true}),db.get<{mode:string;phone:string}>('test_customer_profiles',[id],{consistent:true})]);
  return rehearsalAccountEligible(id,p,f,Date.now(),paidReleaseApproved());
}
const valid=(s:Session|null,id:string)=>s?.mode==='commercial-rehearsal'&&s.target===id&&Date.parse(s.expiresAt)>Date.now()&&rehearsalPlanValid(s.plan)&&Object.hasOwn(catalog,s.plan);
const view=(s:Session)=>({mode:s.mode,plan:s.plan,fixture:catalog[s.plan],revision:s.revision,enabled:s.enabled,expiresAt:s.expiresAt,items:s.items,unread:s.items.filter(x=>!x.read).length,charged:false,productionChanged:false});
async function update(id:string,s:Session,patch:Partial<Session>){return (await db.tx.update(table,[{id,record:{...patch,revision:s.revision+1},if:{mode:'commercial-rehearsal',target:id,revision:s.revision}}],{patch:true}))[0];}
const locked=()=>paidReleaseApproved()?error('מסלול הבדיקה סגור לאחר שחרור',403):undefined;
const customer=async(ctx:RouterContext)=>{if(ctx.user?.role==='owner'||!await testAccount(ctx.user!.userId))return error('נדרש חשבון TEST מאומת עם טלפון פיקטיבי',403);};
const owner=[requireAuth(),requireCurrentOwner,locked];
const ownerView=(s:Session)=>({...view(s),cycle:s.cycle});
export const rehearsalRoutes:RouterRoutes={
 'GET /api/rehearsal/device':[requireAuth(),locked,customer,async ctx=>{
   const id=ctx.user!.userId,s=await read(id);
   return json(valid(s,id)?{...view(s!),available:true}:{mode:'commercial-rehearsal',available:false});
 }],
 'POST /api/rehearsal/device':[requireAuth(),locked,customer,async ctx=>{
   const id=ctx.user!.userId,b=ctx.body as {action?:string;enabled?:boolean;id?:string;revision?:number;expectedUserId?:string}|null;
   if(typeof b?.expectedUserId!=='string'||b.expectedUserId!==id)return error('החשבון השתנה; יש לרענן',409);
   const s=await read(id);
   if(!valid(s,id)||!b)return error('אין תרגול פעיל',403);
   if(b.revision!==s!.revision)return error('יש לרענן',409);
   if(b.action==='preference'&&typeof b.enabled==='boolean'){if(!await update(id,s!,{enabled:b.enabled}))return error('יש לרענן',409);}
   else if(b.action==='read'&&typeof b.id==='string'&&s!.items.some(x=>x.id===b.id)){if(!await update(id,s!,{items:s!.items.map(x=>x.id===b.id?{...x,read:true}:x)}))return error('יש לרענן',409);}
   else return error('פעולה לא תקינה',400);
   return json(view((await read(id))!));
 }],
 'GET /api/admin/rehearsal/device/:id':[...owner,async ctx=>{
   const id=ctx.params.id;if(id===ctx.user!.userId||!await testAccount(id))return error('חשבון TEST אינו מאומת',403);
   const s=await read(id);return json(valid(s,id)?{...ownerView(s!),available:true}:{mode:'commercial-rehearsal',available:false});
 }],
 'POST /api/admin/rehearsal/device/:id':[...owner,async ctx=>{
   const id=ctx.params.id,b=ctx.body as {action?:string;plan?:Plan;kind?:string;requestId?:string;revision?:number;cycle?:string}|null;
   if(id===ctx.user!.userId||!await testAccount(id)||!b)return error('חשבון TEST אינו מאומת',403);
   const s=await read(id),now=Date.now();
   if(b.action==='prepare'){
     if(!b.plan||!rehearsalPlanValid(b.plan)||!Object.hasOwn(catalog,b.plan))return error('מסלול לא תקין',400);
     if(valid(s,id)&&s!.plan===b.plan)return json(ownerView(s!));
     if(s&&s.mode!=='commercial-rehearsal')return error('סביבה לא תואמת',409);
     const next={mode:'commercial-rehearsal',target:id,plan:b.plan,revision:(s?.revision??-1)+1,expiresAt:new Date(now+day).toISOString(),enabled:false,items:[],lastSend:s?.lastSend??0,count:s?.count??0,day:s?.day??'',cycle:crypto.randomUUID()};
     const ok=s?await update(id,s,next):(await db.tx.add(table,[{id,...next}]))[0];
     if(!ok)return error('יש לרענן',409);
     return json(ownerView((await read(id))!));
   }
   if(b.action==='close'){
     if(s&&(s.mode!=='commercial-rehearsal'||s.target!==id))return error('סביבה לא תואמת',409);
     if(!valid(s,id))return json({mode:'commercial-rehearsal',closed:true,alreadyClosed:true,charged:false,productionChanged:false});
     if(!rehearsalUuidValid(b.cycle)||b.cycle!==s!.cycle)return error('מחזור התרגול השתנה; רענן לפני סיום',409);
     if(!await update(id,s!,{enabled:false,expiresAt:new Date(now).toISOString()}))return error('יש לרענן',409);
     return json({mode:'commercial-rehearsal',closed:true,charged:false,productionChanged:false});
   }
   if(b.action!=='send'||!valid(s,id)||!rehearsalUuidValid(b.requestId)||!['personal','renew7','renew1','flex'].includes(b.kind||''))return error('פעולת תרגול לא תקינה',400);
   const session=s!,kind=b.kind!;
   // A request from an earlier rehearsal cannot be sent again in a replacement cycle.
   if(!rehearsalUuidValid(b.cycle)||b.cycle!==session.cycle)return error('מחזור התרגול השתנה; אין לשלוח מחדש אסמכתה ישנה',409);
   const old=session.items.find(x=>x.id===b.requestId);if(old)return old.kind===kind?json({mode:session.mode,state:old.state,replayed:true}):error('אסמכתה אינה תואמת',409);
   if(!maySendPersonalPush(true,true,{mode:'paid',enabled:session.enabled},true))return error('הלקוח חייב לאשר התראות תרגול במכשיר',403);
   const today=new Date(now).toISOString().slice(0,10),count=session.day===today?session.count:0;
   if(count>=10||now-session.lastSend<30000)return error('מגבלת בדיקה: 30 שניות בין שליחות ועד 10 ביום',429);
   if(!rehearsalKindMatches(session.plan,kind))return error('ההתראה לא מתאימה למסלול המדומה',400);
   if(kind.startsWith('renew')){
     const days=kind==='renew7'?7:1,at=Date.parse('2027-01-01T10:00:00Z'),renewalDate=new Date(at+days*day).toISOString().slice(0,10);
     const candidate=renewalStage({status:'active',manualPilot:true,purchaseMode:'once',renewalDate,cycleId:session.cycle},at);
     if(candidate?.stage!==String(days))return json({error:'כלל החידוש לא אומת',code:'FF_OUTCOME_UNKNOWN'},409);
     if(session.items.some(x=>x.kind===kind))return error('תזכורת זו כבר נבדקה במחזור המדומה',409);
   }
   const labels:Record<string,string>={personal:'הודעה אישית מדומה',renew7:'חידוש מנוי בעוד 7 ימים',renew1:'חידוש מנוי מחר',flex:'עדכון יתרת FLEX מדומה'};
   const item:Item={id:b.requestId!,kind,title:labels[kind],body:'TEST מסחרי בלבד · אין חיוב ואין שינוי ביתרה.',at:new Date(now).toISOString(),read:false,state:'claimed'};
   if(!await update(id,session,{items:[item,...session.items].slice(0,30),lastSend:now,count:count+1,day:today}))return json({error:'יש לברר באותה אסמכתה',code:'FF_OUTCOME_UNKNOWN'},409);
   let state='unresolved';
   try{
     const latest=await read(id);
     if(!valid(latest,id)||latest!.cycle!==session.cycle||!latest!.items.some(x=>x.id===item.id&&x.state==='claimed')||!latest!.enabled||!await testAccount(id))state='not-requested';
     else{const sent=await notifications.send({userIds:[id],notification:{title:'FARBER FAMILY · TEST',body:labels[kind],url:appUrl('/?ff_rehearsal=1')},data:{kind:'commercial-rehearsal',target:id,messageId:item.id},ttlSeconds:120});state=sent.sent>0?'sent':'not-delivered';}
   }catch{/* Claim is durable. Never automatically resend an uncertain push. */}
   for(let i=0;i<3;i++){const latest=await read(id);if(!valid(latest,id)||latest!.cycle!==session.cycle||!latest!.items.some(x=>x.id===item.id&&x.state==='claimed'))break;if(await update(id,latest!,{items:latest!.items.map(x=>x.id===item.id?{...x,state}:x)}))break;}
   return json({mode:'commercial-rehearsal',state,deviceDeliveryVerified:false,charged:false});
 }]
};
