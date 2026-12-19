export function renewalStage(m,now,services={}){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(x=>[x.type,x.value]));
 const today=p.year+'-'+p.month+'-'+p.day;
 if(!m||m.status!=='active'||m.cancelAtRenewal||m.manualPilot!==true||m.purchaseMode!=='once'||typeof m.renewalDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(m.renewalDate)||typeof m.cycleId!=='string'||!m.cycleId)return null;
 const days=(Date.parse(m.renewalDate+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000;
 const stage=days===7?'7':days===1?'1':null;
 return stage&&services['renewal'+stage+'d']!==false?{stage,days,key:'renewal:'+m.cycleId+':'+stage,date:m.renewalDate}:null;
}
export function preserveManualAnchor(previous,today,actual){
 return !!(actual&&previous?.mode==='paid'&&previous.manualPilot===true&&previous.status==='inactive'&&previous.renewalDate===today&&previous.nominalRenewal&&previous.baseRenewal&&Number.isInteger(previous.anchorDay)&&previous.anchorDay>=1&&previous.anchorDay<=31);
}
export function renewalPolicyProof(){
 const m={mode:'paid',status:'active',manualPilot:true,purchaseMode:'once',renewalDate:'2027-01-08',cycleId:'fixture'};
 const at=s=>Date.parse(s+'T10:00:00Z'),a=renewalStage(m,at('2027-01-01')),b=renewalStage(m,at('2027-01-07'));
 const prior={...m,status:'inactive',anchorDay:31,nominalRenewal:'2027-02-28',baseRenewal:'2027-02-28',renewalDate:'2027-02-28'};
 const c=[a?.stage==='7',b?.stage==='1',a?.key!==b?.key,!renewalStage(m,at('2027-01-02')),!renewalStage(m,at('2027-01-08')),!renewalStage(m,at('2027-01-09')),!renewalStage(m,at('2027-01-01'),{renewal7d:false}),!renewalStage(m,at('2027-01-07'),{renewal1d:false}),!renewalStage({...m,cancelAtRenewal:true},at('2027-01-01')),!renewalStage({...m,manualPilot:false},at('2027-01-01')),!renewalStage({...m,purchaseMode:'recurring'},at('2027-01-01')),!renewalStage({...m,status:'inactive'},at('2027-01-01')),preserveManualAnchor(prior,'2027-02-28',true),!preserveManualAnchor(prior,'2027-03-01',true),!preserveManualAnchor(prior,'2027-02-28',false)];
 return {passed:c.filter(Boolean).length,total:c.length,scope:'pure-renewal-policy',externalSent:false};
}
