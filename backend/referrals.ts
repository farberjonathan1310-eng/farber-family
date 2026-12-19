import {db} from '@appdeploy/sdk';
type Scope=(name:string)=>string;
export type ReferralWallet={code:string;balance:number;earnedMonth:string;earnedThisMonth:number;revision:number;mode:string;lifetimeRewarded?:boolean};
const get=async<T>(table:string,id:string)=>(await db.get<T>(table,[id],{consistent:true}))[0];
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export class ReferralRule extends Error {constructor(message:string,public status=409){super(message);}}
export function alreadyRewarded(w:ReferralWallet, historical:boolean){return w.lifetimeRewarded===true||w.earnedThisMonth>0||w.balance>0||historical;}
export async function lifetimeRewarded(scope:Scope,w:ReferralWallet,id:string){
 if(alreadyRewarded(w,false))return true;
 // Bound legacy history reads and fail closed if history cannot be verified.
 let token:string|undefined;
 for(let page=0;page<20;page++){
   const p=await db.list<{mode:string;referrerId:string;amount:number}>(scope('test_referral_awards'),{limit:50,nextToken:token,filter:{referrerId:id,mode:w.mode}});
   if(p.items.some(r=>r.referrerId===id&&r.mode===w.mode&&r.amount>0))return true;
   token=p.nextToken;if(!token)return false;
 }
 throw new ReferralRule('נדרש בירור היסטוריית זיכוי לפני המשך',503);
}
export async function referralWrites(scope:Scope,mode:string,id:string,code:string,now:number,key:string){
 if(typeof code!=='string'||!uuid.test(code))throw new ReferralRule('קוד חבר אינו תקין',400);
 const [member,flex,prior,link]=await Promise.all([get<{quota?:number;lastCharge?:number}>(scope('memberships'),id),get<{passId?:string}>(scope('test_flex_accounts'),id),get(scope('test_referral_awards'),id),get<{customerId:string;mode:string}>(scope('test_referral_codes'),code)]);
 if(member?.lastCharge||(member?.quota||0)>0||flex?.passId||prior)throw new ReferralRule('קוד חבר תקף רק ברכישה הראשונה');
 if(!link||link.mode!==mode||link.customerId===id)throw new ReferralRule('קוד חבר אינו תקין',400);
 const referrerId=link.customerId,w=await get<ReferralWallet>(scope('test_referral_wallets'),referrerId);
 if(!w||w.mode!==mode||w.code!==code)throw new ReferralRule('קוד חבר אינו תקין',400);
 const earned=await lifetimeRewarded(scope,w,referrerId),reward=earned?0:30,at=new Date(now).toISOString(),month=at.slice(0,7);
 return [
 ...(reward?[db.tx.update(scope('test_referral_wallets'),[{id:referrerId,record:{balance:Math.round((w.balance+reward)*100)/100,lifetimeRewarded:true,earnedMonth:month,earnedThisMonth:30,revision:w.revision+1},if:{revision:w.revision}}],{patch:true})]:[]),
 db.tx.add(scope('test_referral_awards'),[{id,referrerId,amount:reward,month,at,purchaseReceipt:key,mode}])
 ];
}
