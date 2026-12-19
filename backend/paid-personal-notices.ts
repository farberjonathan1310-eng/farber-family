import {appUrl} from './app-origin';
import {db,json,error,requireAuth,notifications} from '@appdeploy/sdk';
import type {RouterRoutes,RouterContext} from '@appdeploy/sdk';
import {paidReleaseApproved,paidLocked,paidTable} from './paid-release';
import {paidCustomerAccess} from './paid-pilot';
import {requireCurrentOwner} from './pilot-access';
import {personalMessageInput,maySendPersonalPush,samePersonalRequest} from './paid-notice-rules.js';

const drafts=paidTable('test_business_drafts'),prefs=paidTable('test_flex_notice_preferences');
type Pref={mode:string;enabled:boolean;revision:number};
type Message={mode:string;kind:string;audience:string;customerId:string;title:string;message:string;pushRequested:boolean;publishedBy:string;pushState:string;publishedAt:string};
const receipt=(row:Message,id:string,replayed:boolean)=>json({mode:'paid',id,status:'published',pushState:row.pushState,replayed,deviceDeliveryVerified:false});
export const paidPersonalNoticeRoutes:RouterRoutes={
  'GET /api/paid-pilot/notice-preference':[requireAuth(),paidLocked,paidCustomerAccess,async ctx=>{
    const [p]=await db.get<Pref>(prefs,[ctx.user!.userId],{consistent:true});
    return json({mode:'paid',enabled:p?.mode==='paid'&&p.enabled===true,revision:p?.revision??-1});
  }],
  'POST /api/paid-pilot/notice-preference':[requireAuth(),paidLocked,paidCustomerAccess,async ctx=>{
    const b=ctx.body as {enabled?:boolean;revision?:number;expectedUserId?:string}|null,id=ctx.user!.userId;
    if(typeof b?.enabled!=='boolean'||!Number.isSafeInteger(b.revision))return error('נדרשת בחירת התראות תקינה',400);
    if(typeof b.expectedUserId!=='string'||b.expectedUserId!==id)return error('החשבון השתנה. יש לפתוח מחדש את מרכז ההתראות.',409);
    const [old]=await db.get<Pref>(prefs,[id],{consistent:true});
    if(old&&old.mode!=='paid'||(old?.revision??-1)!==b.revision)return error('יש לרענן את מצב ההרשאה',409);
    const record={mode:'paid',enabled:b.enabled,revision:(old?.revision??-1)+1,updatedAt:new Date().toISOString()};
    const ok=old?(await db.tx.update(prefs,[{id,record,if:{mode:'paid',revision:old.revision}}],{patch:true}))[0]:(await db.tx.add(prefs,[{id,...record}]))[0];
    return ok?json(record):error('מצב ההרשאה השתנה',409);
  }],
  'POST /api/admin/paid-pilot/personal-message':[requireAuth(),requireCurrentOwner,paidLocked,async ctx=>{
    const input=personalMessageInput(ctx.body),actor=ctx.user!.userId;
    if(!input||input.customerId===actor)return error('נדרשת הודעה אישית ללקוח נפרד',400);
    const id='personal-'+input.requestId;
    const [old]=await db.get<Message>(drafts,[id],{consistent:true});
    if(old)return samePersonalRequest(old,input,actor)?receipt(old,id,true):error('אסמכתת הודעה אינה תואמת',409);
    const denied=await paidCustomerAccess({...ctx,user:{...ctx.user!,userId:input.customerId,role:'member'}} as RouterContext);
    if(denied)return error('נדרש משתתף פעיל עם פרופיל מאומת',403);
    const [pref]=await db.get<Pref>(prefs,[input.customerId],{consistent:true});
    const push=maySendPersonalPush(paidReleaseApproved(),true,pref,input.push);
    const now=Date.now(),publishedAt=new Date(now).toISOString();
    const row={id,mode:'paid',kind:'message',audience:'individual',customerId:input.customerId,title:input.title,message:input.message,
      pushRequested:input.push,pushState:push?'claimed':'not-requested',publishedBy:actor,publishedAt,startAt:publishedAt,endAt:new Date(now+7*86400000).toISOString(),status:'published',createdAt:publishedAt};
    try{const [ok]=await db.tx.add(drafts,[row]);if(!ok){const [saved]=await db.get<Message>(drafts,[id],{consistent:true});return saved&&samePersonalRequest(saved,input,actor)?receipt(saved,id,true):json({error:'פרסום לא אומת; יש לברר באותה אסמכתה',code:'FF_OUTCOME_UNKNOWN'},409);}}
    catch(e){const [saved]=await db.get<Message>(drafts,[id],{consistent:true});if(saved&&samePersonalRequest(saved,input,actor))return receipt(saved,id,true);throw e;}
    let state=row.pushState;
    if(push){
      // Only generic service notice on the device; the personal message remains in the authenticated inbox.
      try{
        const [latest]=await db.get<Pref>(prefs,[input.customerId],{consistent:true});
        const blocked=await paidCustomerAccess({...ctx,user:{...ctx.user!,userId:input.customerId,role:'member'}} as RouterContext);
        if(blocked||!maySendPersonalPush(paidReleaseApproved(),true,latest,input.push))state='not-requested';
        else{const r=await notifications.send({userIds:[input.customerId],notification:{title:'FARBER FAMILY',body:'ממתינה לך הודעה אישית חדשה במועדון.',url:appUrl('/?ff_notice=1#ff-notifications')},data:{kind:'paid-personal-message',target:input.customerId,messageId:id},ttlSeconds:120});state=r.sent>0?'sent':'not-delivered';}
      }catch{state='unresolved';}
      try{await db.tx.update(drafts,[{id,record:{pushState:state},if:{mode:'paid',pushState:'claimed',publishedAt}}],{patch:true});}catch{/* durable message; never automatically resend */}
    }
    return receipt({...row,pushState:state},id,false);
  }]
};
