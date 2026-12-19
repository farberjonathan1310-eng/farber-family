import {db} from '@appdeploy/sdk';
export type PriorPayment={amount:100;channel:'cash'|'terminal';reference:string};
export type InitialPurchase={initialCut?:boolean;priorPayment?:PriorPayment;collectedNow?:number};
export function initialAmounts(b:InitialPurchase,total:number,allowed:boolean,reference:string,validReference:(v:unknown)=>boolean){
 const active=b.initialCut===true,prior=b.priorPayment;
 if(b.initialCut!==undefined&&typeof b.initialCut!=='boolean')throw Error('סימון תספורת אינו תקין');
 if((active||prior!==undefined||b.collectedNow!==undefined)&&!allowed)throw Error('ניתן לכלול תספורת רק ברכישה ידנית');
 if(prior!==undefined&&(!active||!prior||prior.amount!==100||!['cash','terminal'].includes(prior.channel)||typeof prior.reference!=='string'||!validReference(prior.reference)||prior.reference.toUpperCase()===reference.toUpperCase()))throw Error('נדרשת אסמכתה נפרדת לתשלום הקודם של 100 ₪');
 const previous=prior?100:0,now=Math.round((total-previous)*100)/100;
 if(!Number.isFinite(total)||now<0||(b.collectedNow!==undefined&&b.collectedNow!==now)||(prior&&b.collectedNow===undefined))throw Error('סכום התקבול הנוכחי אינו תואם למחיר');
 return {initialCut:active,priorPayment:prior?{amount:100 as const,channel:prior.channel,reference:prior.reference.toUpperCase()}:undefined,collectedNow:now};
}
export async function priorPaymentWrite(scope:(n:string)=>string,prior:PriorPayment,id:string,at:string,fingerprint:string){
 const ref=prior.reference.toUpperCase(),key='manual-test:'+ref,table=scope('test_billing_receipts');
 if((await db.get(table,[key,'manual-test:cash:'+ref,'manual-test:terminal:'+ref],{consistent:true})).some(Boolean))throw Error('אסמכתת התשלום הקודם כבר שויכה לרכישה');
 return [db.tx.add(table,[{id:key,memberId:id,at,fingerprint,result:{outcome:'referenceUsed',priorPayment:true}}])];
}
