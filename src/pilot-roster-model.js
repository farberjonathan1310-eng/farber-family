export const CAPACITY=15;
export const PLANS=['unset','BASIC','PLUS','VIP','FLEX10','FLEX11','FLEX12','none'];
export const isFlexPlan=plan=>['FLEX10','FLEX11','FLEX12'].includes(plan);
export const FLEX_CAPACITY=3;
export const BILLING=['unset','once','recurring','none'];
export const FREQUENCIES=['unset','weekly','biweekly','threeWeeks','monthly'];
export const AGES=['unknown','adult','minor'];
const suggestions=[['VIP','once'],['none','none'],['BASIC','once'],['BASIC','once'],['none','none'],['PLUS','once'],['BASIC','once'],['none','none'],['BASIC','once'],['BASIC','once']];
export function initialSlots(){
  return Array.from({length:CAPACITY},(_,i)=>({slot:i+1,alias:'',plan:suggestions[i]?.[0]||'unset',billing:suggestions[i]?.[1]||'unset',frequency:'unset',age:'unknown',consent:false}));
}
export function validateSlot(raw){
  if(!raw||!Number.isInteger(raw.slot)||raw.slot<1||raw.slot>CAPACITY||typeof raw.alias!=='string'||raw.alias.trim().length>32||!/^[\p{L}\p{N} .'-]*$/u.test(raw.alias.trim())||!PLANS.includes(raw.plan)||!BILLING.includes(raw.billing)||!FREQUENCIES.includes(raw.frequency)||!AGES.includes(raw.age)||typeof raw.consent!=='boolean')return null;
  if(raw.plan==='none'&&raw.billing!=='none'||raw.plan==='unset'&&raw.billing!=='unset'||['BASIC','PLUS','VIP'].includes(raw.plan)&&!['once','recurring','unset'].includes(raw.billing)||isFlexPlan(raw.plan)&&!['once','unset'].includes(raw.billing))return null;
  return {slot:raw.slot,alias:raw.alias.trim(),plan:raw.plan,billing:raw.billing,frequency:raw.frequency,age:raw.age,consent:raw.consent};
}
export function describeSlot(s){
  if(!s.alias||s.plan==='unset'||(s.billing==='unset'||s.billing==='recurring')||s.frequency==='unset'||s.age==='unknown')return 'incomplete';
  if(s.age==='minor')return 'minorReview';
  if(isFlexPlan(s.plan)&&s.age!=='adult')return 'incomplete';
  if(!s.consent)return 'consentPending';
  return 'prepared';
}
export function summarize(slots){
  const counts={prepared:0,minorReview:0,consentPending:0,incomplete:0};
  for(const slot of slots)counts[describeSlot(slot)]++;
  return counts;
}
