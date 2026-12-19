// Classification applies only after an explicitly approved commercial release.
// Existing route guards still run; this never opens a paid route.
export function routeIsCommercial(key){
  return /^[A-Z]+ \/api\/(?:paid-pilot\/|admin\/paid-pilot\/|onboarding\/paid$)/.test(key)||key==='GET /api/_healthcheck';
}
export function testRouteRequiresOwner(key,commercialReleased){
  return commercialReleased===true&&!routeIsCommercial(key);
}
export function releaseIsolationProof(){const fixtures=[["GET /api/paid-pilot/access",true],["POST /api/paid-pilot/request",true],["GET /api/admin/paid-pilot/status",true],["POST /api/admin/paid-pilot/000/payment",true],["GET /api/onboarding/paid",true],["POST /api/onboarding/paid",true],["GET /api/_healthcheck",true],["GET /api/onboarding/test",false],["GET /api/membership/summary",false],["GET /api/flex/me",false],["POST /api/fixed-requests",false],["GET /api/admin/fixed-requests",false],["GET /api/notifications/read",false],["GET /api/paid-pilot-evil",false],["GET /api/admin/paid-pilot-evil",false],["GET /api/onboarding/paid-extra",false]];const passed=fixtures.reduce((n,[key,allowed])=>n+Number(routeIsCommercial(key)===allowed)+Number(testRouteRequiresOwner(key,true)===!allowed)+Number(!testRouteRequiresOwner(key,false)),0);return {scope:'release-route-classification',passed,total:fixtures.length*3,productionChanged:false};}
