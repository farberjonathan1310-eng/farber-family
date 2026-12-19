// The app's public address, used in push-notification links and icons.
// The AppDeploy backend has no environment variables, so the environment is
// one explicit switch. MAIN is the default and the only value allowed in a
// MAIN/RELEASE package (a regression test checks this).
//
// Publishing to the QA app (farber-family-qa-dkhvsw): set APP_ENVIRONMENT='qa'
// in the copy that is published to QA only.
//
// Moving to a custom domain: change ORIGINS.main here, and also
// appdeploy.auth-login.json and the legal pages in public/ (static files).
const ORIGINS = {
  main: 'https://farber-family-i3y89p.v2.appdeploy.ai',
  qa: 'https://farber-family-qa-dkhvsw.v2.appdeploy.ai',
} as const;
export const APP_ENVIRONMENT: keyof typeof ORIGINS = 'main';
export const APP_ORIGIN = ORIGINS[APP_ENVIRONMENT];
export const appUrl = (path: string) => APP_ORIGIN + path;
