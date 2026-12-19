import {ageConsentValid} from './privacy-guardian-rules.js';
// The original pilot dates are immutable. An approved account and a paid service
// have independent lifetimes; expiry of the experiment does not forfeit service.
export function approvedPaidParticipant(p,version,now){
  const start=Date.parse(p?.startAt||''),end=Date.parse(p?.endAt||'');
  return p?.mode==='paid'&&p.status==='active'&&ageConsentValid(p,version)&&Number.isFinite(start)&&Number.isFinite(end)&&start<end&&start<=now;
}
export function withinPilot(p,now){
  const start=Date.parse(p?.startAt||''),end=Date.parse(p?.endAt||'');
  return Number.isFinite(start)&&Number.isFinite(end)&&start<=now&&now<end;
}
export function paidServiceContinues(m,f,today){
  // A temporarily frozen membership remains a purchased service; redemption still checks its own rules.
  const membership=m?.mode==='paid'&&m.manualPilot===true&&m.status==='active'&&typeof m.renewalDate==='string'&&m.renewalDate>today;
  return !!(membership||(f&&typeof f.passId==='string'&&!f.closed));
}
export function serviceAccess(p,version,now,m,f,today){
  return approvedPaidParticipant(p,version,now)&&(withinPilot(p,now)||paidServiceContinues(m,f,today));
}
export function continuationProof(){
  const now=Date.parse('2027-01-05T10:00:00Z'),today='2027-01-05',version='fixture';
  const p={mode:'paid',status:'active',age:'adult',consentVersion:version,startAt:'2026-12-01T10:00:00Z',endAt:'2026-12-31T10:00:00Z'};
  const m={mode:'paid',manualPilot:true,status:'active',renewalDate:'2027-01-20'};
  const f={passId:'fixture',closed:false,remaining:3,goal:'2027-01-01',giftState:'missed'};
  const c=[
    !withinPilot(p,now),approvedPaidParticipant(p,version,now),
    serviceAccess(p,version,now,m,null,today),serviceAccess(p,version,now,{...m,frozenToday:true},null,today),
    serviceAccess(p,version,now,null,f,today),serviceAccess(p,version,now,null,{...f,remaining:0,giftState:'available'},today),
    !serviceAccess(p,version,now,{...m,renewalDate:today},null,today),
    !serviceAccess(p,version,now,null,{...f,closed:true},today),!serviceAccess(p,version,now,null,null,today),
    !serviceAccess({...p,status:'suspended'},version,now,m,f,today),
    !serviceAccess({...p,mode:'test'},version,now,m,f,today),
    !serviceAccess({...p,age:'minor'},version,now,m,f,today),
    !serviceAccess(p,'different',now,m,f,today),
    !approvedPaidParticipant({...p,endAt:'invalid'},version,now),
    !approvedPaidParticipant({...p,startAt:'2027-02-01T00:00:00Z'},version,now),
    serviceAccess({...p,endAt:'2027-01-20T00:00:00Z'},version,now,null,null,today)
  ];
  return {scope:'pure-post-pilot-entitlement',passed:c.filter(Boolean).length,total:c.length,productionChanged:false};
}
