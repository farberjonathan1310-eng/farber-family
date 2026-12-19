// Pure device rehearsal guardrails. No real entitlement or external payment.
export function rehearsalUuidValid(value){
 return typeof value==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}
export function rehearsalPlanValid(value){
 return typeof value==='string'&&['BASIC','PLUS','VIP','FLEX10','FLEX11','FLEX12'].includes(value);
}
export function rehearsalAccountEligible(id,participant,profile,now,released){
 return released===false&&rehearsalUuidValid(id)&&participant?.mode==='test'&&participant.status==='active'&&Date.parse(participant.startAt)<=now&&now<Date.parse(participant.endAt)&&profile?.mode==='test'&&typeof profile.phone==='string'&&/^000000\d{4}$/.test(profile.phone);
}
export function rehearsalKindMatches(plan,kind){
 return rehearsalPlanValid(plan)&&['personal','renew7','renew1','flex'].includes(kind)&&(kind==='personal'||(kind==='flex'?plan.startsWith('FLEX'):!plan.startsWith('FLEX')));
}
export function rehearsalProof(){
 const id='00000000-0000-4000-8000-000000009999',now=Date.parse('2027-01-02T10:00:00Z'),p={mode:'test',status:'active',startAt:'2027-01-01T00:00:00Z',endAt:'2027-01-03T00:00:00Z'},f={mode:'test',phone:'0000001234'};
 const a=(i=id,t=p,u=f,n=now,r=false)=>rehearsalAccountEligible(i,t,u,n,r);
 const c=[a(),(!a('bad')&&!a([id])&&!rehearsalUuidValid([id])&&!rehearsalUuidValid({id})), !a(id,{...p,status:'suspended'}),!a(id,{...p,mode:'paid'}),!a(id,p,{...f,mode:'paid'}),!a(id,p,{...f,phone:'0501234567'}),!a(id,p,f,Date.parse(p.endAt)),!a(id,p,f,now,true),!a(id,p,null),rehearsalKindMatches('BASIC','renew7'),rehearsalKindMatches('VIP','renew1'),rehearsalKindMatches('FLEX10','flex'),!rehearsalKindMatches('FLEX12','renew1'),!rehearsalKindMatches('PLUS','flex'),(!rehearsalKindMatches('unknown','personal')&&!rehearsalPlanValid(['BASIC'])&&!rehearsalPlanValid({plan:'BASIC'})),!rehearsalKindMatches('PLUS','unknown'),rehearsalKindMatches('FLEX11','personal')];
 return {passed:c.filter(Boolean).length,total:c.length,scope:'device-rehearsal-rules',productionChanged:false};
}
