// Pure manual calendar rules. No external calendar writes or authority.
export function sameRequest(kind,record,request,customerId,recordMode='test'){
  if(!record||record.mode!==recordMode||record.customerId!==customerId)return false;
  if(kind==='fixed')return ['pending','approved','holding'].includes(record.status)&&record.firstAt===request.firstAt&&record.weeks===request.weeks;
  return record.status==='pendingVerification'&&record.action===request.action&&record.appointmentAt===request.appointmentAt&&(record.proposedAt??null)===(request.proposedAt??null);
}

export function occurrenceStatus(occurrence,records,blocked){
  const record=Array.isArray(records)?records.find(r=>r.originalAt===occurrence.originalAt&&r.at===occurrence.at&&r.confirmed===true):null;
  return {manualVerified:!!record&&!blocked,manualVerifiedAt:record&&!blocked?record.verifiedAt:null,needsRecoordination:!!blocked,externalBooking:false};
}

export function updateOccurrence(records,occurrence,confirmed,at,actorId,now){
  const rest=(Array.isArray(records)?records:[]).filter(r=>r.originalAt!==occurrence.originalAt&&Date.parse(r.at)>=now);
  return confirmed?[...rest,{originalAt:occurrence.originalAt,at:occurrence.at,confirmed:true,verifiedAt:at,actorId}].slice(-20):rest;
}

export function manualCalendarProof(){
  const date='2026-12-20T10:00:00.000Z',next='2026-12-21T10:00:00.000Z',customer='fixture-customer',now=Date.parse('2026-12-19T10:00:00Z');
  const record={mode:'test',customerId:customer,status:'pending',weeks:1,firstAt:date},request={weeks:1,firstAt:date},occurrence={originalAt:date,at:date};
  const verified=updateOccurrence([],occurrence,true,new Date(now).toISOString(),'fixture-owner',now);
  const change={mode:'test',customerId:customer,status:'pendingVerification',action:'reschedule',appointmentAt:date,proposedAt:next};
  const checks=[
    ['בקשה קבועה זהה מזוהה',sameRequest('fixed',record,request,customer)],
    ['תדירות שונה אינה כפילות',!sameRequest('fixed',record,{...request,weeks:2},customer)],
    ['חשבון אחר מבודד',!sameRequest('fixed',record,request,'other')],
    ['בקשה שבוטלה אינה חוסמת',!sameRequest('fixed',{...record,status:'cancelled'},request,customer)],
    ['סביבת אמת מבודדת',!sameRequest('fixed',{...record,mode:'paid'},request,customer)],
    ['בקשת שינוי כפולה מזוהה',sameRequest('change',change,change,customer)],
    ['שינוי שכבר טופל אינו כפילות',!sameRequest('change',{...change,status:'verified'},change,customer)],
    ['תור פנימי לא נחשב מאומת',!occurrenceStatus(occurrence,[],false).manualVerified],
    ['אימות ידני תקין',occurrenceStatus(occurrence,verified,false).manualVerified===true],
    ['אימות אינו סנכרון חיצוני',occurrenceStatus(occurrence,verified,false).externalBooking===false],
    ['היעדרות מבטלת תזכורת',!occurrenceStatus(occurrence,verified,true).manualVerified],
    ['שינוי שעה דורש אימות חדש',!occurrenceStatus({...occurrence,at:next},verified,false).manualVerified],
    ['ביטול אימות',updateOccurrence(verified,occurrence,false,new Date(now).toISOString(),'fixture-owner',now).length===0],
    ['אימות חוזר אינו מכפיל',updateOccurrence(verified,occurrence,true,new Date(now).toISOString(),'fixture-owner',now).length===1]
  ].map(([name,pass])=>({name,pass}));
  return {scope:'manual-calendar-rules',mode:'test',passed:checks.filter(c=>c.pass).length,total:checks.length,checks,calendarSynced:false,productionChanged:false};
}
