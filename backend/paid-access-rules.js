// Pure release and consent predicates used by the server and isolated tests.
export function commercialReleaseReady(explicitApproval,documentsApproved,termsVersion){
  return explicitApproval===true&&documentsApproved===true&&typeof termsVersion==='string'&&termsVersion.length>0&&!termsVersion.startsWith('UNAPPROVED');
}
// A pilot-opening decision is not evidence that live commercial acceptance has passed.
export function pilotReleaseReady(explicitApproval,documentsApproved,termsVersion,accountingApproved,preReleaseAcceptanceApproved){
  return commercialReleaseReady(explicitApproval,documentsApproved,termsVersion)&&accountingApproved===true&&preReleaseAcceptanceApproved===true;
}
export function paidAccessProof(){
  const checks=[
    !commercialReleaseReady(false,true,'FF-2027'),
    !commercialReleaseReady(true,false,'FF-2027'),
    !commercialReleaseReady(true,true,'UNAPPROVED-PAID-PILOT'),
    !commercialReleaseReady(true,true,''),
    !commercialReleaseReady('true',true,'FF-2027'),
    commercialReleaseReady(true,true,'FF-2027'),
    !pilotReleaseReady(false,true,'FF-2027',true,true),
    !pilotReleaseReady(true,false,'FF-2027',true,true),
    !pilotReleaseReady(true,true,'UNAPPROVED-PAID-PILOT',true,true),
    !pilotReleaseReady(true,true,'FF-2027',false,true),
    !pilotReleaseReady(true,true,'FF-2027',true,false),
    !pilotReleaseReady(true,true,'FF-2027','true',true),
    !pilotReleaseReady(true,true,'FF-2027',true,'true'),
    pilotReleaseReady(true,true,'FF-2027',true,true)
  ];
  return {passed:checks.filter(Boolean).length,total:checks.length,scope:'pure-release-gate',productionChanged:false};
}
