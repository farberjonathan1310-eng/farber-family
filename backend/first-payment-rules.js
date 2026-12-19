/* Read-only first-stage proof rules. Do not treat ledger evidence as independent confirmation of external cash collection. */
export function firstPaymentRecordChecks(input){
 const {id,member:m,entry:e,receipt:r,referenceReceipt:g,ledger,referenceValid}=input;
 const uid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const checks={
  basicMember:m?.mode==='paid'&&m.tier==='BASIC'&&m.status==='active'&&m.manualPilot===true&&m.purchaseMode==='once'&&m.quota===2&&Number.isSafeInteger(m.used)&&Number.isSafeInteger(m.penalty)&&m.used>=0&&m.penalty>=0&&m.used+m.penalty<=2&&Number.isSafeInteger(m.revision)&&m.ledgerSeq===1&&m.lastCharge===1&&m.paidTotal===185&&(m.refundedTotal??0)===0,
  firstLedgerEntry:e?.mode==='paid'&&e.memberId===id&&e.seq===1&&e.action==='purchase'&&e.tier==='BASIC'&&e.outcome==='approved'&&e.amount===185&&!e.priorPayment&&(e.collectedNow===undefined||e.collectedNow===185)&&(e.refunded??0)===0&&(e.discount??0)===0&&(e.referralCredit??0)===0&&referenceValid===true&&['cash','terminal'].includes(e.manualPayment?.channel)&&typeof e.at==='string'&&Number.isFinite(Date.parse(e.at)),
  receipt:uid.test(m?.cycleId||'')&&e?.cycleId===m.cycleId&&r?.memberId===id&&r.at===e.at&&r.result?.id===m.cycleId&&r.result.mode==='paid'&&r.result.outcome==='approved'&&r.result.amount===185&&r.result.charged===false&&r.result.externalPaymentRecorded===true&&r.result.manualTest===false&&Number.isSafeInteger(r.result.revision)&&r.result.revision<=m.revision,
  referenceGuard:g?.memberId===id&&g.at===e?.at&&g.result?.outcome==='referenceUsed'&&typeof r?.fingerprint==='string'&&r.fingerprint.length>0&&g.fingerprint===r.fingerprint,
  uniqueLedger:ledger?.complete===true&&ledger.count===1&&ledger.memberId===id&&ledger.seq===1&&ledger.reference===e?.manualPayment?.reference,
 };
 return {passed:Object.values(checks).every(Boolean),checks,remaining:checks.basicMember?2-m.used-m.penalty:null};
}
export function exactArchiveRows(expected,pages,canonicalize){
 if(!Array.isArray(expected)||!expected.length||!Array.isArray(pages))return false;
 return expected.every(target=>{
  const matches=pages.filter(p=>p.collection===target.collection).flatMap(p=>p.rows||[]).filter(row=>row.key===target.key);
  return matches.length===1&&canonicalize(matches[0].record)===canonicalize(target.record);
 });
}

export function firstPaymentRulesProof(){
 const id="00000000-0000-4000-8000-000000000001",cycle="00000000-0000-4000-8000-000000000002",at="2026-12-14T12:00:00.000Z";
 const f={id,member:{mode:"paid",tier:"BASIC",status:"active",manualPilot:true,purchaseMode:"once",quota:2,used:0,penalty:0,revision:0,ledgerSeq:1,lastCharge:1,paidTotal:185,cycleId:cycle},entry:{mode:"paid",memberId:id,seq:1,action:"purchase",tier:"BASIC",outcome:"approved",amount:185,manualPayment:{channel:"cash",reference:"FIXTURE-REAL-SHAPE"},at,cycleId:cycle},receipt:{memberId:id,at,fingerprint:"fixture fingerprint",result:{id:cycle,mode:"paid",outcome:"approved",amount:185,charged:false,externalPaymentRecorded:true,manualTest:false,revision:0}},referenceReceipt:{memberId:id,at,fingerprint:"fixture fingerprint",result:{outcome:"referenceUsed"}},ledger:{complete:true,count:1,memberId:id,seq:1,reference:"FIXTURE-REAL-SHAPE"},referenceValid:true};
 const yes=[f,{...f,member:{...f.member,used:1}},{...f,member:{...f.member,used:2,revision:3}},{...f,entry:{...f.entry,initialCut:true,collectedNow:185},member:{...f.member,used:1}}];
 const no=[{...f,member:null},{...f,member:{...f.member,tier:"VIP"}},{...f,member:{...f.member,used:3}},{...f,member:{...f.member,ledgerSeq:2}},{...f,member:{...f.member,purchaseMode:"recurring"}},{...f,entry:{...f.entry,amount:184}},{...f,entry:{...f.entry,priorPayment:{amount:100}}},{...f,entry:{...f.entry,collectedNow:85}},{...f,entry:{...f.entry,discount:10}},{...f,receipt:{...f.receipt,result:{...f.receipt.result,charged:true}}},{...f,receipt:{...f.receipt,result:{...f.receipt.result,externalPaymentRecorded:false}}},{...f,receipt:{...f.receipt,result:{...f.receipt.result,id}}},{...f,referenceReceipt:{...f.referenceReceipt,fingerprint:"different"}},{...f,ledger:{...f.ledger,count:2}},{...f,ledger:{...f.ledger,complete:false}},{...f,referenceValid:false},{...f,entry:{...f.entry,memberId:"other"}},{...f,receipt:null}];
 const expected=[{collection:"memberships",key:id,record:{quota:2}},{collection:"test_billing_entries",key:id+":1",record:{amount:185}},{collection:"test_billing_receipts",key:id+":"+cycle,record:{fingerprint:"fixture"}}];
 const pages=expected.map(x=>({collection:x.collection,rows:[{key:x.key,record:x.record}]}));
 const c=[...yes.map(x=>firstPaymentRecordChecks(x).passed),...no.map(x=>!firstPaymentRecordChecks(x).passed),exactArchiveRows(expected,pages,JSON.stringify),!exactArchiveRows(expected,pages.slice(1),JSON.stringify),!exactArchiveRows(expected,[...pages,pages[0]],JSON.stringify),!exactArchiveRows(expected,pages.map((p,i)=>i===1?{...p,rows:[{...p.rows[0],record:{amount:184}}]}:p),JSON.stringify),!exactArchiveRows(expected,pages.map((p,i)=>i===2?{...p,rows:[{...p.rows[0],key:"wrong"}]}:p),JSON.stringify)];
 return {scope:"pure-first-payment-rules",passed:c.filter(Boolean).length,total:c.length,productionChanged:false};
}
