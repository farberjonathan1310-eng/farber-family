// Pure acceptance checks: no database access, no writes, no user identifiers returned.
const count=n=>Number.isSafeInteger(n)&&n>=0;
const cents=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(Math.round(n*100)/100-n)<0.000001?Math.round(n*100):null;
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export function auditLedger(m,entries,id){
  const seq=m?.ledgerSeq??0;
  let paid=0,refund=0,valid=!!m&&count(seq)&&Array.isArray(entries)&&entries.length===seq;
  const payments=new Map();
  for(const [i,e] of (Array.isArray(entries)?entries:[]).entries()){
    const amount=cents(e?.amount);
    if(!e||e.mode!=='test'||e.memberId!==id||e.seq!==i+1||amount===null||!['approved','declined','refunded'].includes(e.outcome)){valid=false;continue;}
    if(e.outcome==='approved'){paid+=amount;payments.set(e.seq,amount);}
    if(e.outcome==='refunded'){
      refund+=amount;
      const available=payments.get(e.linkedPayment);
      if(amount<=0||!Number.isSafeInteger(e.linkedPayment)||available===undefined||amount>available)valid=false;
      else payments.set(e.linkedPayment,available-amount);
    }
  }
  valid=valid&&Number.isSafeInteger(paid)&&Number.isSafeInteger(refund);
  const expectedPaid=cents(m?.paidTotal??0),expectedRefund=cents(m?.refundedTotal??0);
  return {status:valid&&expectedPaid!==null&&expectedRefund!==null&&paid===expectedPaid&&refund===expectedRefund&&refund<=paid?'matched':'mismatch',total:count(seq)?seq:null,paidAgorot:valid?paid:null,refundedAgorot:valid?refund:null};
}
export function auditFlex(f){
  if(!f)return null;
  const quota=[10,11,12].includes(f.size)?f.size-1:null,visits=Array.isArray(f.visits)?f.visits:[];
  const validVisits=Array.isArray(f.visits)&&visits.every(v=>v&&typeof v.id==='string'&&uuid.test(v.id)&&['paid','gift'].includes(v.kind)&&validDay(v.date)&&(v.reversed===undefined||typeof v.reversed==='boolean'));
  const active=visits.filter(v=>v&&v.reversed!==true),paidCompleted=active.filter(v=>v.kind==='paid').length,giftUsed=active.filter(v=>v.kind==='gift').length;
  const penalties=f.penalties??[],penaltyCount=Array.isArray(penalties)?penalties.length:0,paidUsed=paidCompleted+penaltyCount;
  const validPenalties=Array.isArray(penalties)&&penalties.every(p=>p&&typeof p.id==='string'&&uuid.test(p.id)&&validDay(p.date))&&new Set([...visits.map(v=>v?.id),...penalties.map(p=>p?.id)]).size===visits.length+penaltyCount;
  const restored=visits.filter(v=>v?.reversed===true).length;
  const valid=f.mode==='test'&&uuid.test(f.passId||'')&&quota!==null&&count(f.revision)&&validVisits&&validPenalties&&new Set(visits.map(v=>v?.id)).size===visits.length&&new Set(active.map(v=>v.date)).size===active.length&&paidUsed<=quota&&giftUsed<=1&&(giftUsed===0||paidCompleted===quota||f.review===true)&&restored===(f.restored??0)&&restored<=2&&cents(f.price)!==null&&f.price>0&&cents(f.refund??0)!==null&&(f.refund??0)<=f.price;
  return {status:valid?'matched':'mismatch',size:quota===null?null:f.size,paidQuota:quota,paidUsed,paidCompleted,penaltyCount,rawRemaining:valid?(f.closed?0:quota-paidUsed):null,restored,giftUsed,revision:count(f.revision)?f.revision:null,requiresReview:f.review===true};
}
export function acceptanceRulesProof(){
  const id='fixture',m={ledgerSeq:2,paidTotal:185,refundedTotal:20},entries=[{mode:'test',memberId:id,seq:1,amount:185,outcome:'approved'},{mode:'test',memberId:id,seq:2,amount:20,outcome:'refunded',linkedPayment:1}];
  const visit={id:'00000000-0000-4000-8000-000000000011',date:'2026-12-05',kind:'paid'},f={mode:'test',passId:'00000000-0000-4000-8000-000000000010',revision:1,size:10,price:900,visits:[visit],restored:0};
  const checks=[
    ['ledger matches',auditLedger(m,entries,id).status==='matched'],
    ['duplicate sequence blocked',auditLedger(m,[entries[0],entries[0]],id).status==='mismatch'],
    ['wrong account blocked',auditLedger(m,[entries[0],{...entries[1],memberId:'other'}],id).status==='mismatch'],
    ['wrong environment blocked',auditLedger(m,[entries[0],{...entries[1],mode:'paid'}],id).status==='mismatch'],
    ['missing row blocked',auditLedger(m,[entries[0]],id).status==='mismatch'],
    ['fractional agorot blocked',auditLedger(m,[entries[0],{...entries[1],amount:20.001}],id).status==='mismatch'],
    ['FLEX balance',auditFlex(f).rawRemaining===8],
    ['FLEX penalty separate from visits',auditFlex({...f,penalties:[{id:'00000000-0000-4000-8000-000000000012',date:'2026-12-06'}]}).rawRemaining===7&&auditFlex({...f,penalties:[{id:'00000000-0000-4000-8000-000000000012',date:'2026-12-06'}]}).paidCompleted===1],
    ['FLEX reversal',auditFlex({...f,restored:1,visits:[{...visit,reversed:true}]}).rawRemaining===9],
    ['FLEX duplicate visit blocked',auditFlex({...f,visits:[visit,visit]}).status==='mismatch'],
    ['FLEX mixed environment blocked',auditFlex({...f,mode:'paid'}).status==='mismatch'],
    ['FLEX impossible gift blocked',auditFlex({...f,visits:[{...visit,kind:'gift'}]}).status==='mismatch'],
    ['FLEX incorrect restore count blocked',auditFlex({...f,restored:2}).status==='mismatch'],
    ['unknown ledger outcome blocked',auditLedger({...m,paidTotal:185,refundedTotal:0},[entries[0],{...entries[1],outcome:'unknown'}],id).status==='mismatch'],
    ['declined attempt excluded',auditLedger({...m,refundedTotal:0},[entries[0],{...entries[1],outcome:'declined'}],id).status==='matched'],
    ['missing refund source blocked',auditLedger(m,[entries[0],{...entries[1],linkedPayment:99}],id).status==='mismatch'],
    ['over-refund per source blocked',auditLedger({ledgerSeq:3,paidTotal:285,refundedTotal:190},[entries[0],{...entries[0],seq:2,amount:100},{...entries[1],seq:3,amount:190}],id).status==='mismatch'],
    ['cumulative over-refund blocked',auditLedger({ledgerSeq:4,paidTotal:285,refundedTotal:190},[entries[0],{...entries[0],seq:2,amount:100},{...entries[1],seq:3,amount:100},{...entries[1],seq:4,amount:90}],id).status==='mismatch'],
    ['missing entries fails safely',auditLedger(m,null,id).status==='mismatch'],
    ['invalid sequence fails safely',auditLedger({...m,ledgerSeq:-1},[],id).status==='mismatch'],
    ['FLEX impossible calendar day blocked',auditFlex({...f,visits:[{...visit,date:'2026-02-30'}]}).status==='mismatch'],
    ['FLEX zero price blocked',auditFlex({...f,price:0}).status==='mismatch']
  ].map(([name,pass])=>({name,pass}));
  return {scope:'pure-acceptance-rules',passed:checks.filter(c=>c.pass).length,total:checks.length,checks,productionChanged:false};
}
