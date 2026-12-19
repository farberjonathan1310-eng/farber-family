import {db} from '@appdeploy/sdk';
import type {RouterContext} from '@appdeploy/sdk';
import {paidTable,paidReleaseApproved,paidTermsVersion,paidPilotTierAllowed} from './paid-release';

// Invitation records are distinct keys in the existing encrypted-backup-covered
// commercial control collection. No invitation opens the payment gate.
export const inviteTable=paidTable('test_pilot_control');
export type Tier='BASIC'|'PLUS'|'VIP';
export type Invite={id:string;kind:'personal-invite';linkId:string;status:'open'|'selected'|'revoked';revision:number;ownerId:string;maskedEmail:string;recommendedTier:Tier;frequency:string;adultVerified:boolean;termsVersion:string;expiresAt:string;memberId?:string;selectedTier?:Tier};
export const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isTier=(x:unknown):x is Tier=>x==='BASIC'||x==='PLUS'||x==='VIP';
export const frequencies=['weekly','biweekly','threeWeeks','monthly','nonMember'];
export function normalizeEmail(v:unknown){return typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())?v.trim().toLowerCase():'';}
export async function invitationKey(email:string){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email));return 'invite:'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');}
// Temporary, account-bound rehearsal explicitly requested by the owner.
// No role, seat, profile, billing, QR or service rights are granted by this.
export function isRehearsalId(id:string,now=Date.now()){return id==='8107a65a-59cd-4735-9788-a9eb5c268837'&&now<Date.parse('2026-12-15T20:00:00Z');}
export function isRehearsalAccount(ctx:RouterContext,now=Date.now()){
 return !!ctx.user&&ctx.user.role!=='owner'&&isRehearsalId(ctx.user.userId,now);
}
export function openInvite(r:Invite|null|undefined,now=Date.now()){
 return !!r&&r.kind==='personal-invite'&&r.status==='open'&&uuid.test(r.linkId)&&uuid.test(r.ownerId)&&Number.isSafeInteger(r.revision)&&r.adultVerified===true&&r.termsVersion===paidTermsVersion&&isTier(r.recommendedTier)&&paidPilotTierAllowed(r.recommendedTier)&&frequencies.includes(r.frequency)&&Number.isFinite(Date.parse(r.expiresAt))&&now<Date.parse(r.expiresAt);
}
export async function ownInvitation(ctx:RouterContext){
 if(!paidReleaseApproved()||!ctx.user||ctx.user.role==='owner'||isRehearsalAccount(ctx))return null;
 const email=normalizeEmail(ctx.user.email);if(!email)return null;
 const key=await invitationKey(email),[r]=await db.get<Invite>(inviteTable,[key],{consistent:true});
 return r?.kind==='personal-invite'&&r.id===key?r:null;
}
export async function hasOpenInvitation(ctx:RouterContext){return openInvite(await ownInvitation(ctx));}
