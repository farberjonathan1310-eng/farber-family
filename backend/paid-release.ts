import {error} from '@appdeploy/sdk';
import type {RouterMiddleware} from '@appdeploy/sdk';
import {documentsApproved,approvedPaidTermsVersion} from './app-consent-rules.js';
import {pilotReleaseReady} from './paid-access-rules.js';
export const paidLocked:RouterMiddleware=async()=>{if(!paidReleaseApproved())return error('הפיילוט בתשלום נעול עד לאישור שחרור מפורש',403);};
// Release requires a subsequent reviewed deployment after explicit owner approval.
// No API, request, or database field can turn this switch on in this version.
// RELEASE BUILD (3.6-release): set to true ONLY for publication after the owner's explicit GO.
// Identical to 3.6 except these two flags. First-stage limits below stay in force.
const explicitOwnerRelease=true;
export function paidReleaseApproved():boolean{return pilotReleaseReady(explicitOwnerRelease,documentsApproved,paidTermsVersion,accountingApproved,acceptanceApproved);}
export const paidTable=(name:string)=>'paid_pilot_v1_'+name;
export const paidTermsVersion=approvedPaidTermsVersion;
// Owner-reported accounting approval; pre-release technical acceptance and explicit release still pending.
// This is NOT the four outstanding live commercial acceptance checks.
export const accountingApproved=true;
// RELEASE BUILD: set ONLY after 3.6 passed QA on the real AppDeploy SDK.
export const acceptanceApproved=true;
// Remove first-stage restrictions only in a separately reviewed deployment.
export const firstPaidPilotStage=true;
export const paidPilotCapacity=firstPaidPilotStage?1:15;
export const paidPilotTierAllowed=(tier:unknown)=>!firstPaidPilotStage||tier==='BASIC';
export const actualReference=(value:unknown):value is string=>typeof value==='string'&&/^[A-Z0-9][A-Z0-9._/-]{0,79}$/i.test(value)&&! /^(TEST|QA|DEMO)(?:[-._/]|$)/i.test(value);
