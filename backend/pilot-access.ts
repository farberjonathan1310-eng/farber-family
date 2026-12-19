import { db, error, json, roles, isAppDatabaseError } from '@appdeploy/sdk';
import type { RouterContext, RouterMiddleware } from '@appdeploy/sdk';

type Participant = { startAt: string; endAt: string; status: string; mode: string; frequency: string; accessReason?: string; accessChangedAt?: string };
type Seats = { revision: number; ends: Record<string, string> };
const capacity = 15;
const duration = 30 * 86400000;

function isWithinPeriod(record: Participant | null, now: number) {
  if(record?.mode!=='test')return false;
  const start=Date.parse(record.startAt),end=Date.parse(record.endAt);
  return Number.isFinite(start)&&Number.isFinite(end)&&start<=now&&now<end&&end>start;
}
function isCurrent(record: Participant | null, now: number) {
  return record?.status==='active'&&isWithinPeriod(record,now);
}

export async function pilotAccess(ctx: RouterContext) {
  const id = ctx.user!.userId;
  const owner = ctx.user!.role === 'owner' && (await roles.get())?.role === 'owner';
  const [p] = await db.get<Participant>('test_pilot_participants', [id], { consistent: true });
  return { owner, allowed: owner || isCurrent(p, Date.now()), endAt: p?.endAt ?? null, suspended: p?.status==='suspended' && isWithinPeriod(p,Date.now()) };
}

// Revalidate the current role for every privileged operation; a stale token is not sufficient.
export const requireCurrentOwner: RouterMiddleware = async ctx => {
  if(ctx.user?.role!=='owner'||(await roles.get())?.role!=='owner')return error('נדרשת הרשאת מנהל פעילה.',403);
};
export const requirePilot: RouterMiddleware = async ctx => {
  if (!(await pilotAccess(ctx)).allowed) return error('הפעולה זמינה למשתתפי הפיילוט בתקופת הניסיון.', 403);
};

async function existingSeats(now: number) {
  const ends: Record<string, string> = {};
  let cursor: string | undefined;
  do {
    const page = await db.list<Participant>('test_pilot_participants', {limit: 50, nextToken: cursor});
    for (const p of page.items) if (['active','suspended'].includes(p.status) && isWithinPeriod(p,now)) ends[p.id] = p.endAt;
    cursor = page.nextToken;
  } while (cursor);
  return ends;
}

export async function changeParticipantAccess(ctx: RouterContext) {
  const id=ctx.params.id;
  const b=ctx.body as {status?:string;reason?:string;expectedStatus?:string;expectedEndAt?:string}|null;
  if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||id===ctx.user!.userId||
     !b||!['active','suspended'].includes(b.status||'')||!['active','suspended'].includes(b.expectedStatus||'')||
     typeof b.expectedEndAt!=='string'||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)
    return error('נדרשים פרטי משתתף, מצב וסיבה תקינים.',400);
  const [p]=await db.get<Participant>('test_pilot_participants',[id],{consistent:true});
  if(!p||!['active','suspended'].includes(p.status)||!isWithinPeriod(p,Date.now()))
    return error('אין תקופת פיילוט פעילה לחשבון.',409);
  if(p.endAt!==b.expectedEndAt)return error('תקופת ההשתתפות השתנתה. יש לרענן.',409);
  if(p.status===b.status)return json({status:p.status,endAt:p.endAt,unchanged:true,mode:'test'});
  if(p.status!==b.expectedStatus)return error('מצב המשתתף השתנה. יש לרענן.',409);
  const record={status:b.status,accessReason:b.reason.trim(),accessChangedAt:new Date().toISOString(),accessChangedBy:ctx.user!.userId};
  const [ok]=await db.tx.update('test_pilot_participants',[{id,record,if:{status:p.status,endAt:p.endAt,accessChangedAt:p.accessChangedAt}}],{patch:true});
  return ok?json({status:b.status,endAt:p.endAt,mode:'test'}):error('מצב המשתתף השתנה. יש לרענן.',409);
}

export async function enroll(ctx: RouterContext) {
  const input = ctx.body as { customerId?: string; frequency?: string } | null;
  const id = input?.customerId, frequency = input?.frequency;
  if (!id || id===ctx.user!.userId || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      !frequency || !['weekly','biweekly','threeWeeks','monthly','nonMember'].includes(frequency)) {
    return error('נדרשים מזהה חשבון ותדירות תקינים.', 400);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const now = Date.now();
    const [[control], [previous], [seats]] = await Promise.all([
      db.get<{paused:boolean;revision:number}>('test_pilot_control', ['global'], {consistent:true}),
      db.get<Participant>('test_pilot_participants', [id], {consistent:true}),
      db.get<Seats>('test_pilot_seats', ['active'], {consistent:true})
    ]);
    if(previous&&previous.mode!=='test')return error('חשבון בדיקה נדרש.',409);
    if (isCurrent(previous, now)) return json({id, endAt:previous!.endAt, existing:true, mode:'test'});
    if(previous?.mode==='test' && previous.status==='suspended' && Date.parse(previous.endAt)>now)
      return error('הגישה מושהית. יש לחדש את הגישה הקיימת במקום לצרף מחדש.',409);
    if (control?.paused) return error('צירוף משתתפים מושהה.', 409);
    const ends = seats ? {...seats.ends} : await existingSeats(now);
    for (const [key, end] of Object.entries(ends)) if (!Number.isFinite(Date.parse(end)) || Date.parse(end) <= now) delete ends[key];
    if (Object.keys(ends).length >= capacity) return json({error:'כל 15 המקומות בפיילוט תפוסים.',code:'FF_NOT_APPLIED'},409);
    const endAt = new Date(now + duration).toISOString();
    ends[id] = endAt;
    const record = {frequency, startAt:new Date(now).toISOString(), endAt, status:'active', mode:'test'};
    try {
      await db.transact([
        seats ? db.tx.update('test_pilot_seats', [{id:'active', record:{ends, revision:seats.revision+1}, if:{revision:seats.revision}}], {patch:true})
          : db.tx.add('test_pilot_seats', [{id:'active', ends, revision:0}]),
        previous ? db.tx.update('test_pilot_participants', [{id, record, if:{endAt:previous.endAt}}], {patch:true})
          : db.tx.add('test_pilot_participants', [{id, ...record}]),
        control ? db.tx.update('test_pilot_control', [{id:'global',record:{paused:false},if:{paused:false,revision:control.revision}}], {patch:true})
          : db.tx.add('test_pilot_control', [{id:'global',paused:false,revision:0}])
      ]);
      return json({id, endAt, mode:'test'}, 201);
    } catch (e) {
      if (!isAppDatabaseError(e) || !['AppDatabaseConflict','AppDatabaseDuplicateId','AppDatabaseConditionFailed'].includes(e.code)) throw e;
    }
  }
  return error('רשימת המשתתפים השתנתה. נסה שוב.', 409);
}
