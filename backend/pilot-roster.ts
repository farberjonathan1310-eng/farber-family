import {db,json,error,isAppDatabaseError} from '@appdeploy/sdk';
import type {RouterContext} from '@appdeploy/sdk';
import {initialSlots,validateSlot,summarize,CAPACITY,isFlexPlan,FLEX_CAPACITY} from './pilot-roster-model.js';
// Separate key in existing backed-up control collection; never touch global pause state.
const table='test_pilot_control',key='preparation-roster-v1';
type Slot=ReturnType<typeof initialSlots>[number];
type Saved={mode:string;revision:number;slots:Slot[];updatedAt?:string};
async function readRoster(){
  const [record]=await db.get<Saved>(table,[key],{consistent:true});
  if(!record)return {revision:-1,slots:initialSlots(),updatedAt:null};
  if(record.mode!=='test'||!Number.isInteger(record.revision)||!Array.isArray(record.slots)||record.slots.length!==CAPACITY||record.slots.some((s,i)=>!validateSlot(s)||s.slot!==i+1))throw Error('Invalid preparation roster');
  return {revision:record.revision,slots:record.slots,updatedAt:record.updatedAt||null};
}
function view(record:Awaited<ReturnType<typeof readRoster>>){
  return {...record,counts:summarize(record.slots),capacity:CAPACITY,flexCapacity:FLEX_CAPACITY,flexPlanned:record.slots.filter(s=>isFlexPlan(s.plan)).length,durationDays:30,mode:'test',externalReleaseApproved:false,grantsAccess:false};
}
export async function getPilotRoster(){return json(view(await readRoster()));}
export async function savePilotRoster(ctx:RouterContext){
  const body=ctx.body as {expectedRevision?:number;slot?:unknown}|null;
  const slot=validateSlot(body?.slot);
  if(!slot||slot.billing==='recurring'||!Number.isInteger(body?.expectedRevision))return error('פרטי הכנה לא תקינים',400);
  const previous=await readRoster();
  if(body!.expectedRevision!==previous.revision)return error('הרשימה השתנתה. יש לרענן לפני שמירה.',409);
  if(slot.alias&&previous.slots.some(s=>s.slot!==slot.slot&&s.alias.toLocaleLowerCase()===slot.alias.toLocaleLowerCase()))return error('כינוי זה כבר נמצא ברשימה',409);
  const slots=previous.slots.map(s=>s.slot===slot.slot?slot:s);
  if(slots.filter(s=>isFlexPlan(s.plan)).length>FLEX_CAPACITY)return error('עד שלושה מקומות FLEX בפיילוט בלבד',409);
  const next={mode:'test',revision:previous.revision+1,slots,updatedAt:new Date().toISOString()};
  try{
    if(previous.revision<0)await db.transact([db.tx.add(table,[{id:key,...next}])]);
    else await db.transact([db.tx.update(table,[{id:key,record:next,if:{revision:previous.revision}}],{patch:true})]);
  }catch(e){if(isAppDatabaseError(e)&&['AppDatabaseConflict','AppDatabaseDuplicateId','AppDatabaseConditionFailed'].includes(e.code))return error('הרשימה השתנתה. יש לרענן.',409);throw e;}
  const saved=await readRoster();
  if(saved.revision!==next.revision)return json({error:'שמירה לא אומתה. יש לרענן.',code:'FF_OUTCOME_UNKNOWN'},409);
  return json(view(saved));
}
