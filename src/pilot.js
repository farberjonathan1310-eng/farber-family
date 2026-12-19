import { newRequestId } from './request-id.js';
import {planActions, accountActions, label as billingLabel} from './billing.js';
import {renderPilotDocuments} from './pilot-documents.js';
import {beginCustomerAction,customerActionBusy,uiError} from './ui-actions.js';
import {syncContextCurrent,accessChanged,balanceChanged} from './balance-sync.js';
import {hasNoticeRoute,cleanNoticeRoute,recentUnreadPersonal} from './notice-route.js';
import {auth,notifications} from '@appdeploy/client';
import {api} from './guarded-api';
import {authSessionInvalid,transientAccountRead} from './auth-recovery.js';
import {mountPaidCustomer} from './paid-customer.js';
import {createInvitationTrial} from './invitation-trial.js';
import {mountPaidNotices} from './paid-notices.js';
import {mountCommercialRehearsalClient} from './commercial-rehearsal.js';
import {flexCatalog,flexCard} from './flex.js';
import {modernFlexCard,flexGiftPanel} from './flex-modern.js';
import {mountOnboarding} from './onboarding.js';
import {mountConsent,mountAcceptedDocuments} from './app-consent.js';
import {mountPaidPrivacy} from './paid-privacy.js';
let onboardingState=null;
let flexSummary=null;
import {mountAccessDiagnostic} from './access-diagnostic.js';
import {mountInstallGuide,requestIOSNotificationPermission,showNotificationInstallGuide} from './install-guide.js';
import {frequencyLabel,calendarDateTime} from './pilot-display.js';
import {renderOwnerHome,ownerNavigation,openOwnerSection,syncOwnerWorkspace} from './owner-home.js';
import {requestedView,modeLink,canOpenOwner,modeTrace,mountModeDiagnostics} from './mode-router.js';
const documentMode=requestedView(location.search);
const explicitMode=new URLSearchParams(location.search).has('ff_view');
let ownerModule=null;
let ownerWorkspaceNeedsReload=false;
modeTrace('boot');
window.addEventListener('error',()=>modeTrace('script-error'));
window.addEventListener('unhandledrejection',()=>modeTrace('promise-error'));
let paidAccess=null,invitation=null,trialSession=null,paidSummary=null,paidSummaryKnown=false,inviteAccountMismatch=false;
const inviteLink=new URLSearchParams(location.search).get('ff_invite');
const trialLink=new URLSearchParams(location.search).get('ff_trial')==='1';
let localSelections=new Map();
const selectionKey=()=>serverUser&&invitation?'ff-invite-selection:'+serverUser.userId+':'+invitation.linkId:null;
function selectedInviteTier(){const key=selectionKey();if(!key)return null;let t=localSelections.get(key);try{t=sessionStorage.getItem(key)||t;}catch{}return invitation.allowedTiers?.includes(t)?t:null;}
function rememberInviteTier(t){const key=selectionKey();if(!key||!invitation.allowedTiers.includes(t))return;localSelections.set(key,t);try{sessionStorage.setItem(key,t);}catch{}}
let serverPrices={BASIC:185,PLUS:270,VIP:360};
let serverAccess=null, serverSummary=null, serverProfile=null, serverError=false, serverContent=null, serverPreferences=null, serverUser=null, serverLoading=true, serverAuthRequired=false, refreshGeneration=0;
let authSessionExpired=false;
let noticeRead=null,noticeAppointments=[],noticePrivacy=[],noticeFailures=false;
// Retry only read operations on temporary connection errors. Never replay writes.
function withDeadline(work,ms){
  let timer;
  return Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{timer=setTimeout(()=>{const e=new Error('Account loading timeout');e.code='FF_READ_TIMEOUT';reject(e);},ms);})]).finally(()=>clearTimeout(timer));
}
function isTransientReadError(error){return transientAccountRead(error);}
async function retryAccountRead(work,ms=10000){
  for(let attempt=0;attempt<2;attempt++){
    try{return await withDeadline(work,ms);}
    catch(error){
      if(attempt===1||!isTransientReadError(error))throw error;
      await new Promise(resolve=>setTimeout(resolve,350));
    }
  }
}
const getAccountData=(path,ms=10000)=>ms<5000?withDeadline(()=>api.get(path),ms):retryAccountRead(()=>api.get(path),ms);
let refreshInFlight=null,lastVerifiedAt=0,ownerSwitchHint=false;
let accountRetryTimer=null,accountRetryUsed=false,accountRetryable=false;
function scheduleAccountRecovery(){
  clearTimeout(accountRetryTimer);
  if(ownerWorkspaceNeedsReload||!accountRetryable||accountRetryUsed||!serverError||serverAuthRequired||document.visibilityState!=='visible'||!navigator.onLine)return;
  accountRetryTimer=setTimeout(()=>{
    if(ownerWorkspaceNeedsReload||!accountRetryable||accountRetryUsed||!serverError||serverAuthRequired||refreshInFlight||document.visibilityState!=='visible'||!navigator.onLine||customerActionBusy())return;
    accountRetryUsed=true;
    modeTrace('auto-retry');
    void refreshAccount();
  },900);
}
function refreshAccount({ restart = false } = {}){
  if(refreshInFlight&&!restart)return refreshInFlight;
  let timer;
  const generation=++refreshGeneration;
  const loading=Promise.resolve().then(()=>loadAccount(generation));
  // Bound the complete read sequence, not just its individual requests.
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>{
    if(refreshGeneration===generation){
      modeTrace('read-timeout');++refreshGeneration;serverLoading=false;serverError=true;accountRetryable=true;serverUser=null;serverAccess=null;lastVerifiedAt=0;
      admin=false;render();
    }
    resolve();
  },55000);});
  const work=Promise.race([loading,deadline]);
  refreshInFlight=work;
  const clear=()=>{
    clearTimeout(timer);
    if(refreshInFlight!==work)return;
    refreshInFlight=null;
    if(!serverError){accountRetryUsed=false;accountRetryable=false;clearTimeout(accountRetryTimer);}
    else scheduleAccountRecovery();
  };
  work.then(clear,clear);
  return work;
}
async function loadAccount(generation){
  if(generation!==refreshGeneration)return;
  for(const id of ['ff-personal-push-banner','ff-commercial-test-banner','ff-test-push-banner']){
    document.getElementById(id)?.remove();
  }
  lastVerifiedAt=0;
  accountRetryable=false;
  authSessionExpired=false;
  clearTimeout(accountRetryTimer);
  bookingURL=defaultBookingURL;
  onboardingState=null;flexSummary=null;paidAccess=null;invitation=null;trialSession=null;paidSummary=null;paidSummaryKnown=false;inviteAccountMismatch=false;serverAccess=null;serverLoading=true;serverAuthRequired=false;serverUser=null;serverSummary=null;serverProfile=null;serverContent=null;serverPreferences=null;serverError=false;noticeRead=null;noticeAppointments=[];noticePrivacy=[];noticeFailures=false;render();
  try{
    modeTrace('auth-start');
    const user=await retryAccountRead(()=>auth.getUser(),10000);
    if(generation!==refreshGeneration)return;
    if(!user){ownerSwitchHint=false;admin=false;serverAuthRequired=true;return;}
    modeTrace('auth-ready');
    if(user.role!=='owner')ownerSwitchHint=false;
    if(user.role==='owner'&&(inviteLink||trialLink)&&documentMode!=='owner'){ownerSwitchHint=false;admin=false;serverUser=user;inviteAccountMismatch=true;return;}
    // The owner document never needs the customer's membership data to start.
    if(documentMode==='owner'&&user.role==='owner'){
      modeTrace('owner-check');
      const {data:access}=await getAccountData('/api/pilot/access',6000);
      if(generation!==refreshGeneration)return;
      if(canOpenOwner(user,access,documentMode)){
        modeTrace('owner-mount-start');
        ownerModule=ownerModule||await import('./server-test');
        if(generation!==refreshGeneration)return;
        ownerWorkspaceNeedsReload=true;
        await ownerModule.mountOwnerWorkspace(user);
        if(generation!==refreshGeneration)return;
        ownerWorkspaceNeedsReload=false;
        serverAccess=access;serverUser=user;ownerSwitchHint=true;admin=true;
        modeTrace('owner-mount-ready');
        return;
      }
      modeTrace('owner-denied');
    }
    admin=false;
    modeTrace('commercial-check');
    const commercial=await getAccountData('/api/paid-pilot/access',6000);
    if(generation!==refreshGeneration)return;
    if(commercial.data?.mode!=='paid'||typeof commercial.data.released!=='boolean')throw Error('Commercial access not verified');
    if(commercial.data.released===true&&user.role!=='owner'){
      paidAccess=commercial.data;serverUser=user;
      if(!paidAccess.existing){
        const inv=await retryAccountRead(()=>api.get('/api/paid-pilot/invitation',inviteLink?{params:{link:inviteLink}}:undefined),6000);
        if(generation!==refreshGeneration)return;
        if(inv.data?.mode!=='paid')throw Error('Invitation mode mismatch');
        invitation=inv.data.invitation;
        if(invitation&&(!Array.isArray(invitation.allowedTiers)||!invitation.allowedTiers.includes(invitation.recommendedTier)))throw Error('Invitation invalid');
        if(invitation?.trial){trialSession=createInvitationTrial(invitation,user);onboardingState=trialSession.onboarding();return;}
      }
      if(paidAccess.allowed||invitation){
        const o=await getAccountData('/api/onboarding/paid');if(generation!==refreshGeneration)return;if(o.data?.mode!=='paid')throw Error('Profile mode mismatch');onboardingState=o.data;
        if(onboardingState.complete&&paidAccess.allowed){
          const [content,reads,member]=await Promise.allSettled(['/api/paid-pilot/business/test-content','/api/paid-pilot/notifications/read','/api/paid-pilot/me'].map(path=>getAccountData(path,4000)));
          if(generation!==refreshGeneration)return;
          serverContent=content.status==='fulfilled'&&content.value.data?.mode==='paid'?content.value.data:null;
          noticeRead=reads.status==='fulfilled'&&reads.value.data?.mode==='paid'&&Array.isArray(reads.value.data.keys)?reads.value.data.keys:null;
          bookingURL=verifiedBookingLink(serverContent?.services?.bookingLink);
          paidSummaryKnown=member.status==='fulfilled'&&member.value.data?.mode==='paid'&&Object.prototype.hasOwnProperty.call(member.value.data,'summary');
          paidSummary=paidSummaryKnown?member.value.data.summary:null;
        }
      }
      return;
    }
    modeTrace('client-access-check');
    const access=await getAccountData('/api/pilot/access',6000);
    if(generation!==refreshGeneration)return;
    serverAccess=access.data;ownerSwitchHint=user.role==='owner'&&serverAccess?.owner===true;serverUser=user;
    if(!serverAccess.allowed&&!serverAccess.endAt)return;
    if(!serverAccess.owner){modeTrace('onboarding-check');const o=await getAccountData('/api/onboarding/test');if(generation!==refreshGeneration)return;if(o.data?.mode!=='test')throw Error('Profile mode mismatch');onboardingState=o.data;if(!onboardingState.complete)return;}
    modeTrace('client-data-check');
    const [m,p,prices,flex]=await Promise.all(['/api/membership/summary','/api/profile/me','/api/membership/prices','/api/flex/me'].map(path=>getAccountData(path,6000)));
    if(generation!==refreshGeneration)return;
    serverPrices=prices.data;serverSummary=m.data.summary;serverProfile=p.data.profile;
    if(generation!==refreshGeneration)return;
    if(flex.data?.mode!=='test')throw Error('FLEX access not verified');
    flexSummary=flex.data.summary;
    // Do not request participant-only data for a waiting or suspended account.
    if(serverAccess?.allowed){
      const [pref,content,reads,appointments,privacy]=await Promise.allSettled(['/api/profile/preferences','/api/business/test-content','/api/notifications/read','/api/appointment-requests','/api/customer-requests'].map(path=>getAccountData(path,4000)));
      if(generation!==refreshGeneration)return;
      serverPreferences=pref.status==='fulfilled'?pref.value.data.record:null;
      serverContent=content.status==='fulfilled'&&content.value.data?.mode==='test'?content.value.data:null;
      bookingURL=verifiedBookingLink(serverContent?.services?.bookingLink);
      noticeRead=reads.status==='fulfilled'?reads.value.data.keys:null;
      noticeAppointments=appointments.status==='fulfilled'?appointments.value.data.items||[]:[];
      noticePrivacy=privacy.status==='fulfilled'?privacy.value.data.items||[]:[];
      noticeFailures=[reads,appointments,privacy,content].some(x=>x.status==='rejected');
    }
  }catch(error){if(generation!==refreshGeneration)return;modeTrace('read-error');serverError=true;accountRetryable=isTransientReadError(error);serverUser=null;serverAccess=null;const status=Number(error?.response?.status??error?.status??error?.statusCode??0);if(authSessionInvalid(error)){modeTrace('auth-session-expired');authSessionExpired=true;ownerSwitchHint=false;admin=false;lastVerifiedAt=0;serverError=false;accountRetryable=false;serverAuthRequired=true;}else if(status===403){ownerSwitchHint=false;admin=false;}}
  finally{if(generation===refreshGeneration){serverLoading=false;if(!serverError&&!serverAuthRequired&&serverUser){lastVerifiedAt=Date.now();if(!admin){modeTrace('client-ready');applyNoticeRouteAfterLoad();}}render();}}
}
const plans = [
  ['BASIC', 185, 2, 0],
  ['PLUS', 270, 3, 0],
  ['VIP', 360, 4, 0],
];
let page = 'בית', admin = false;
const root = document.querySelector('#app');
const defaultBookingURL='https://calmark.io/p/KBpyX';
let bookingURL=defaultBookingURL;
function verifiedBookingLink(value){try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='calmark.io'&&!u.username&&!u.password&&!u.port&&/^\/p\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)&&!u.search&&!u.hash?u.href:defaultBookingURL;}catch{return defaultBookingURL;}}
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function cleanMemberName(value){
  const name=typeof value==='string'?value.trim():'';
  if(!name)return '';
  if(/[×ÃÂ�]/.test(name)||/[\u0080-\u009f]/.test(name)){
    try{
      const decoder=new TextDecoder('windows-1252');
      const map=new Map(Array.from({length:256},(_,i)=>[decoder.decode(Uint8Array.of(i)),i]));
      const bytes=Array.from(name,c=>c.charCodeAt(0)<=255?c.charCodeAt(0):map.get(c));
      if(bytes.every(b=>b!==undefined)){
        const repaired=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(bytes));
        if(/[\u0590-\u05ff]/.test(repaired)&&!/[\u0000-\u001f\u007f-\u009f�]/.test(repaired))return repaired.trim();
      }
    }catch{}
    return '';
  }
  return /[\p{L}]/u.test(name)?name.replace(/[\u0000-\u001f\u007f-\u009f]/g,''):'';
}
function memberName(){return (onboardingState?.complete&&onboardingState.profile?.firstName?cleanMemberName(onboardingState.profile.firstName+' '+onboardingState.profile.lastName):'')||(serverProfile?.alias==='TEST-Member'?'':cleanMemberName(serverProfile?.alias))||cleanMemberName(serverUser?.name)||'חבר מועדון';}
function savedCardNameEnglish(){
  const candidates=[onboardingState?.profile?.cardNameEnglish,serverProfile?.cardNameEnglish,cleanMemberName(serverUser?.name),cleanMemberName(serverProfile?.alias)];
  return candidates.map(n=>typeof n==='string'?n.trim().replace(/\s+/g,' '):'').find(n=>/^[A-Za-z][A-Za-z .'-]{0,59}$/.test(n)&&/[A-Za-z] [A-Za-z]/.test(n)&&!/^TEST-/i.test(n))||'';
}
function cardNameEnglish(){return savedCardNameEnglish()||'MEMBER';}
function flexMemberName(){return savedCardNameEnglish()||memberName();}
const displayDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value.split('-').reverse().join('/'):value||'טרם הוגדר';

const requestKey=(userId,kind)=>'ff:appointment:'+userId+':'+kind;
const appointmentStatus={pending:'ממתין לאישור מנהל',approved:'אושר בבדיקה בלבד',rejected:'נדחה',pendingVerification:'ממתין לאימות',verified:'אומת בבדיקה בלבד',cancelled:'בוטל',withdrawn:'נמשך על ידי הלקוח',holding:'מקום פנימי נשמר ל-72 שעות',cancelledMembership:'בוטל בעקבות סיום חברות',cancelledNoShows:'בוטל לאחר שתי אי-הגעות',suspended:'מושהה'};
async function sendAppointment(kind,payload){
  const userId=serverUser.userId,key=requestKey(userId,kind),signature=JSON.stringify(payload);
  const saved=JSON.parse(sessionStorage.getItem(key+':pending')||'null');
  if(saved&&saved.signature!==signature){
    throw Error('בקשה קודמת טרם אומתה. יש לבדוק את האסמכתא '+saved.requestId+' או לשחזר את פרטי הבקשה הקודמת ולשלוח שוב לפני יצירת בקשה חדשה.');
  }
  const requestId=saved?.requestId||newRequestId();
  sessionStorage.setItem(key+':pending',JSON.stringify({signature,requestId}));
  let data;
  try{
    const response=await api.post(kind==='fixed'?'/api/fixed-requests':'/api/appointment-change-requests',{...payload,requestId});
    data=response.data;
  }catch(err){
    // Only a definite first-attempt validation/auth rejection allows a new request ID.
    // A failed replay or an uncertain response must preserve the original reference.
    if(!saved&&[400,401,403].includes(err?.response?.status)){
      sessionStorage.removeItem(key+':pending');
      throw err;
    }
    throw Error('תוצאת הבקשה לא אומתה. אפשר לבדוק אסמכתא '+requestId+' או לשלוח שוב את אותם הפרטים ללא יצירת אסמכתא נוספת.');
  }
  if(data?.mode!=='test'||typeof data?.status!=='string'||(data.id!==requestId&&!(data.duplicate===true&&data.requestedId===requestId&&/^[0-9a-f-]{36}$/i.test(data.id||''))))throw Error('תשובת השרת לא אומתה. אסמכתא: '+requestId);
  sessionStorage.setItem(key+':last',data.id);
  sessionStorage.removeItem(key+':pending');
  return data;
}
function showAppointmentStatus(kind,id,status){
  const select=root.querySelector('#serverAppointmentKind'),input=root.querySelector('#serverAppointmentRef');
  if(select)select.value=kind;
  if(input)input.value=id;
  const box=root.querySelector('#serverAppointmentResult');
  if(box)box.textContent=(appointmentStatus[status]||'סטטוס: '+status)+' · לא בוצע שינוי ביומן Calmark.';
}
const appointmentHistoryReads=new WeakMap();
function canAutoRefreshAppointments(box){
  return !!box?.isConnected&&document.visibilityState==='visible'&&navigator.onLine&&
    !admin&&!serverLoading&&!serverError&&!paidAccess?.released&&page==='תורים'&&
    !!serverUser&&!!serverAccess?.allowed&&!customerActionBusy()&&
    box.dataset.expanded!=='1'&&!box.querySelector('details[open],button:disabled')&&
    !box.contains(document.activeElement);
}
async function loadAppointmentHistory(reset=true,background=false){
  const box=root.querySelector('#serverAppointmentHistory');
  if(!box||!serverUser||!serverAccess?.allowed)return;
  if(background&&!canAutoRefreshAppointments(box))return;
  const userId=serverUser.userId,generation=refreshGeneration,offset=reset?0:Number(box.dataset.next||0);
  if(!reset&&!box.dataset.next)return;
  const state=appointmentHistoryReads.get(box)||{serial:0,busy:false,fingerprint:null};
  appointmentHistoryReads.set(box,state);
  if(background&&state.busy)return;
  const serial=++state.serial;
  state.busy=true;
  try{
  const {data}=await withDeadline(()=>api.get('/api/appointment-requests',{params:{offset}}),background?4000:10000);
  if(!box.isConnected||serverUser?.userId!==userId||refreshGeneration!==generation||state.serial!==serial||
    (background&&!canAutoRefreshAppointments(box)))return;
  if(data?.mode!=='test'||!Array.isArray(data.items))throw Error('Invalid appointment history');
  const fingerprint=JSON.stringify([data.items,data.next]);
  if(background&&fingerprint===state.fingerprint)return;
  if(reset)box.replaceChildren();
  for(const item of data.items||[]){
    const card=document.createElement('article');card.className='panel';
    const heading=document.createElement('h3');heading.textContent=item.kind==='fixed'?'בקשה לתור קבוע':item.action==='cancel'?'בקשת ביטול':'בקשת שינוי תור';
    const line=document.createElement('p');line.textContent=appointmentStatus[item.status]||item.status;
    const time=document.createElement('p');time.textContent=calendarDateTime(item.firstAt||item.appointmentAt)+(item.weeks?' · '+frequencyLabel(item.weeks):'');
    card.append(heading,line,time);
    if(item.status==='holding'&&item.holdUntil){const note=document.createElement('p');note.textContent='שמירה פנימית עד '+new Date(item.holdUntil).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'})+'. חידוש בזמן משמר את הסדרה. אין שריון חיצוני.';card.append(note);}
    if(item.proposedAt){const el=document.createElement('p');el.textContent='מועד חלופי מבוקש: '+new Date(item.proposedAt).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'});card.append(el);}
    if(item.kind==='fixed'&&item.status==='approved'){
      const list=document.createElement('details');const title=document.createElement('summary');title.textContent='מופעים מתוכננים ל-90 הימים הקרובים (הדמיה)';list.append(title);
      for(const occurrence of item.occurrences||[]){const p=document.createElement('p');p.textContent=calendarDateTime(occurrence.at)+(occurrence.moved?' · מועד חלופי':'')+' · '+(occurrence.needsRecoordination?'נדרש תיאום מחדש':occurrence.manualVerified?'אומת ידנית מול Calmark':'ממתין לאימות ביומן');list.append(p);}
      if(!item.occurrences?.length)list.append('אין מופעים עתידיים בטווח.');
      const note=document.createElement('p');note.textContent='אי-הגעות מתועדות: '+(item.noShows||0)+'/2. אין שריון ביומן האמיתי.';card.append(list,note);
    }
    if(item.kind==='fixed'&&item.status==='pending'){
      const cancel=document.createElement('button');cancel.textContent='משיכת בקשה';cancel.onclick=async()=>{
        if(!confirm('למשוך את בקשת התור הקבוע?'))return;cancel.disabled=true;
        try{await api.post('/api/fixed-requests/'+encodeURIComponent(item.id)+'/withdraw',{});await loadAppointmentHistory();}
        catch{cancel.disabled=false;const status=root.querySelector('#status');if(status)status.textContent='משיכת הבקשה לא אומתה. יש לרענן.';}
      };card.append(cancel);
    }
    const ref=document.createElement('small');ref.textContent='אסמכתא: '+item.id;card.append(ref);box.append(card);
  }
  if(!box.children.length)box.textContent='אין בקשות חדשות ברשימה. בקשות ישנות זמינות באמצעות אסמכתא.';
  box.dataset.next=data.next==null?'':String(data.next);
  const more=root.querySelector('#serverAppointmentMore');if(more)more.hidden=data.next==null;
  if(reset){state.fingerprint=fingerprint;box.dataset.expanded='0';}
  else box.dataset.expanded='1';
  }finally{if(state.serial===serial)state.busy=false;}
}
function refreshVisibleAppointmentHistory(){
  const box=root.querySelector('#serverAppointmentHistory');
  if(canAutoRefreshAppointments(box))void loadAppointmentHistory(true,true).catch(()=>{/* Retain the last verified list. */});
}
setInterval(refreshVisibleAppointmentHistory,8000);
document.addEventListener('visibilitychange',refreshVisibleAppointmentHistory);
window.addEventListener('online',refreshVisibleAppointmentHistory);
const privacyLabels={access:'עיון במידע',correct:'תיקון מידע',delete:'מחיקת מידע'};
const privacyStates={pending:'ממתין לטיפול',reviewed:'נבדק על ידי המנהל',approved:'אושר',declined:'נדחה'};
async function loadPrivacyHistory(reset=true){
  const box=root.querySelector('#privacyHistory');
  if(!box||!serverUser)return;
  const userId=serverUser.userId,offset=reset?0:Number(box.dataset.next||0);
  if(!reset&&!box.dataset.next)return;
  const {data}=await api.get('/api/customer-requests',{params:{offset}});
  if(!box.isConnected||serverUser?.userId!==userId)return;
  if(reset)box.replaceChildren();
  for(const item of data.items||[]){
    const card=document.createElement('article');card.className='panel';
    const title=document.createElement('h3');title.textContent=privacyLabels[item.kind]||'בקשת פרטיות';
    const status=document.createElement('p');status.textContent=privacyStates[item.status]||'סטטוס לא ידוע';
    const date=document.createElement('small');date.textContent='נשלחה: '+new Date(item.createdAt).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'});
    const ref=document.createElement('small');ref.textContent=' · אסמכתא: '+item.id;ref.style.overflowWrap='anywhere';
    card.append(title,status,date,ref);box.append(card);
  }
  if(!box.children.length)box.textContent='אין בקשות חדשות. בקשות קודמות עדיין ניתנות לבדיקה לפי אסמכתא.';
  box.dataset.next=data.next==null?'':String(data.next);
  const more=root.querySelector('#privacyMore');if(more)more.hidden=data.next==null;
}
const btn = (label, action) =>
  '<button type="button" data-action="' + action + '">' + label + '</button>';
async function renderMemberCode(container,userId,mode='test'){
  if(!container||!userId||!['test','paid'].includes(mode))return;
  if(mode==='paid'&&(!paidAccess?.released||!paidAccess.existing||paidAccess.suspended))return;
  const code=(mode==='paid'?'FF-PAID:':'FF-TEST:')+userId;
  container.replaceChildren();
  const loading=document.createElement('p');loading.textContent='טוען קוד חבר…';loading.setAttribute('role','status');container.append(loading);
  try{
    const QR=await import('qrcode');
    const canvas=document.createElement('canvas');
    await QR.toCanvas(canvas,code,{width:360,margin:4,errorCorrectionLevel:'M'});
    if(!container.isConnected||serverUser?.userId!==userId)return;
    const plate=document.createElement('span');plate.className='member-qr-plate';plate.append(canvas);
    canvas.setAttribute('aria-hidden','true');
    const row=document.createElement('button');row.type='button';row.className='member-qr-row';row.setAttribute('aria-label','הגדלת קוד חבר אישי');row.setAttribute('aria-haspopup','dialog');
    const copy=document.createElement('span');copy.className='member-qr-copy';
    const heading=document.createElement('strong');heading.textContent='קוד חבר אישי';
    const hint=document.createElement('small');hint.textContent='לחץ להגדלה ולסריקה';
    copy.append(heading,hint);
    const arrow=document.createElement('span');arrow.className='member-qr-arrow';arrow.textContent='‹';arrow.setAttribute('aria-hidden','true');
    row.append(plate,copy,arrow);container.replaceChildren(row);
    row.onclick=()=>{
      if(document.querySelector('.member-qr-overlay')||serverUser?.userId!==userId||!navigator.onLine)return;
      const overlay=document.createElement('div');overlay.className='member-qr-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','קוד חבר אישי מוגדל');
      const close=document.createElement('button');close.type='button';close.className='member-qr-close';close.textContent='×';close.setAttribute('aria-label','סגירה');
      const panel=document.createElement('div');panel.className='member-qr-expanded';
      const large=document.createElement('div');large.className='member-qr-large';
      const image=document.createElement('canvas');image.width=canvas.width;image.height=canvas.height;image.getContext('2d').drawImage(canvas,0,0);image.setAttribute('role','img');image.setAttribute('aria-label','קוד QR אישי לסריקה');large.append(image);
      const title=document.createElement('h2');title.textContent='קוד חבר אישי';
      const description=document.createElement('p');description.textContent='להצגה לספר בעת מימוש תספורת';
      const text=document.createElement('small');text.className='member-qr-text';text.dir='ltr';text.textContent=code;
      panel.append(large,title,description,text);overlay.append(close,panel);document.body.append(overlay);
      const previousOverflow=document.body.style.overflow;document.body.style.overflow='hidden';
      let closing=false;const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
      const origin=()=>{const a=plate.getBoundingClientRect(),b=large.getBoundingClientRect();return 'translate('+(a.left-b.left)+'px,'+(a.top-b.top)+'px) scale('+(a.width/b.width)+')';};
      let cleaned=false;const cleanup=()=>{if(cleaned)return;cleaned=true;document.removeEventListener('keydown',keys);window.removeEventListener('offline',cleanup);window.removeEventListener('ff-close-member-code',cleanup);observer.disconnect();overlay.remove();document.body.style.overflow=previousOverflow;row.focus({preventScroll:true});};
      const dismiss=()=>{if(closing)return;closing=true;overlay.classList.remove('visible');setTimeout(cleanup,800);if(reduced||!row.isConnected||typeof large.animate!=='function'){cleanup();return;}try{large.getAnimations().forEach(a=>a.cancel());const anim=large.animate([{transform:'none'},{transform:origin()}],{duration:550,easing:'cubic-bezier(.2,.8,.2,1)',fill:'forwards'});anim.onfinish=cleanup;anim.oncancel=cleanup;}catch{cleanup();}};
      const keys=e=>{if(e.key==='Escape'){e.preventDefault();dismiss();}else if(e.key==='Tab'){e.preventDefault();close.focus();}};
      const observer=new MutationObserver(()=>{if(!row.isConnected||serverUser?.userId!==userId)cleanup();});observer.observe(document.getElementById('app'),{childList:true,subtree:true});
      document.addEventListener('keydown',keys);window.addEventListener('offline',cleanup,{once:true});window.addEventListener('ff-close-member-code',cleanup,{once:true});
      close.onclick=dismiss;overlay.onclick=e=>{if(e.target===overlay)dismiss();};
      requestAnimationFrame(()=>{if(!overlay.isConnected||closing)return;overlay.classList.add('visible');if(!reduced&&typeof large.animate==='function')large.animate([{transform:origin()},{transform:'none'}],{duration:550,easing:'cubic-bezier(.2,.8,.2,1)',fill:'both'});close.focus({preventScroll:true});});
    };
  }catch{
    if(!container.isConnected)return;
    loading.textContent='לא ניתן לטעון את הקוד. אפשר לרענן את החשבון.';
    const text=document.createElement('small');text.className='member-qr-text';text.dir='ltr';text.textContent=code;container.append(text);
  }
}
function renderRecommendation(main){
  const panel=document.createElement('section');panel.className='panel recommendation';
  const title=document.createElement('h2');title.textContent='המסלול שמתאים לך';panel.append(title);
  const label=document.createElement('label');label.textContent='כמה תספורות אתה מתכנן בחודש?';
  const select=document.createElement('select');select.setAttribute('aria-label','תספורות בחודש');
  for(let n=1;n<=4;n++)select.add(new Option(n+' תספורות',String(n)));
  const estimate={7:4,14:2,21:1,30:1}[Number(serverPreferences?.frequency)]||2;
  select.value=String(estimate);label.append(select);panel.append(label);
  const result=document.createElement('p');result.setAttribute('aria-live','polite');panel.append(result);
  const cards=Array.from(main.querySelectorAll('.member.plan'));
  function update(){
    const count=Number(select.value),regular=count*(Number(serverContent?.services?.haircut)||100);
    const eligiblePlans=plans.filter(([tier,price,quota])=>quota>=count&&Number(serverPrices[tier]??price)<regular)
      .sort((a,b)=>Number(serverPrices[a[0]]??a[1])-Number(serverPrices[b[0]]??b[1]));
    const suggested=eligiblePlans[0];
    for(const card of cards){card.classList.remove('recommended');card.querySelector('.recommendation-tag')?.remove();}
    if(!suggested){result.textContent='לפי תדירות זו, תשלום רגיל עשוי להתאים יותר ('+regular+' ₪ לחודש). אין צורך להצטרף למנוי.';return;}
    const [tier,price,quota]=suggested,cost=Number(serverPrices[tier]??price);
    result.textContent=tier+' · '+quota+' תספורות במחזור · '+cost+' ₪ במקום '+regular+' ₪ עבור '+count+' תספורות. חיסכון משוער: '+(regular-cost)+' ₪.';
    const card=cards[plans.findIndex(p=>p[0]===tier)];
    if(card){card.classList.add('recommended');const tag=document.createElement('span');tag.className='recommendation-tag';tag.textContent='מומלץ לפי התדירות שלך';card.prepend(tag);}
  }
  select.onchange=update;
  const note=document.createElement('small');note.textContent='ההשוואה לפי מחיר תספורת רגילה של '+(Number(serverContent?.services?.haircut)||100)+' ₪ ומחירי המסלולים הנוכחיים, ללא הנחות אישיות או תוספות. אין מעבר אוטומטי של מסלול.';panel.append(note);
  if(cards[0])main.insertBefore(panel,cards[0]);else main.append(panel);
  update();
}
function planCatalog(withButtons=false) {
  const cards=plans.map(([tier,price,quota],i)=>'<div class="member plan tier'+i+'"><h2><span>'+tier+'</span><strong>'+esc(serverPrices[tier] ?? price)+' ₪ <small>לחודש</small></strong></h2><p>'+quota+' תספורות בחודש</p><div class="ff-product-quota" aria-hidden="true">'+Array.from({length:quota},()=>'<span></span>').join('')+'</div>'+(withButtons?btn('בחירת '+tier,'serverTier'+i):'')+'</div>');
  return '<small>EXCLUSIVE MEMBERSHIP</small><h1>בחר את המסלול שלך</h1>'+cards.join('')+'<p>המנוי אישי. תספורות שלא נוצלו אינן עוברות לחודש הבא. תוספת זקן במימוש מנוי 20 ₪.</p>';
}
function renderInvitationPlan(main){
  page='מנויים';
  main.innerHTML=planCatalog(true);
  const el=(tag,text)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;return x;};
  const selected=selectedInviteTier(),complete=onboardingState?.complete===true;
  const note=el('p',invitation.trial?'התנסות בלבד · ללא תשלום אמיתי.':'בחר את המסלול המתאים לך. התשלום במספרה בלבד.');
  main.querySelector('h1')?.after(note);
  const cards=main.querySelectorAll('.member.plan');
  cards.forEach((card,i)=>{
    const tier=plans[i][0],allowed=invitation.allowedTiers.includes(tier),button=card.querySelector('button');
    card.classList.toggle('selected',tier===(selected||invitation.recommendedTier));
    if(tier===invitation.recommendedTier){const badge=el('strong','מומלץ עבורך');badge.className='ff-invite-recommended';card.prepend(badge);}
    button.removeAttribute('data-action');button.disabled=!allowed;
    button.textContent=!allowed?'לא זמין בשלב הנוכחי':tier===selected?'המסלול שבחרת':'בחירת '+tier;
    button.onclick=()=>{rememberInviteTier(tier);render();};
  });
  if(selected&&complete){
    const box=el('section');box.className='panel';box.append(el('h2','השלמת ההצטרפות'),el('p',selected+' · '+(serverPrices[selected]??plans.find(x=>x[0]===selected)[1])+' ₪ לחודש'),el('p','הפרטים נשמרו. אם הכניסה לא הושלמה, אפשר להמשיך מכאן. המנוי יופעל רק לאחר אישור תשלום.'));
    const go=el('button','המשך למועדון');go.type='button';const status=el('p');status.id='invite-retry-status';status.setAttribute('role','status');box.append(go,status);main.append(box);
    go.onclick=async()=>{const done=beginCustomerAction(go);if(!done)return;try{
      await completeInvitation();
    }catch(e){status.textContent=uiError(e);}finally{done();}};
  }
  const logout=el('button','התנתקות');logout.type='button';logout.dataset.action='serverLogout';main.append(logout);
}

function paidPresentation(){
  if(trialSession&&trialSession.joined())return {trial:true,m:trialSession.summary(),tier:trialSession.joined(),pending:!trialSession.summary(),known:true};
  if(!paidAccess?.released||!paidAccess.allowed||!onboardingState?.complete)return null;
  if(paidSummary?.status==='active')return {trial:false,m:paidSummary,tier:paidSummary.tier,pending:false,known:true};
  if(paidAccess.selectedTier&&!paidSummary)return {trial:false,m:null,tier:paidAccess.selectedTier,pending:true,known:paidSummaryKnown};
  return null;
}
function renderApprovedPaidHome(main,model,ico){
 const m=model.m;
 main.innerHTML='<small>PRIVATE MEMBERS CLUB</small><h1>אהלן, '+esc(memberName()==='חבר מועדון'?memberName():memberName().split(/\s+/)[0])+'.</h1><p>הסטנדרט שלך. המחויבות שלי.</p>';
 if(model.pending){
  const price=plans.find(x=>x[0]===model.tier)?.[1];
  main.insertAdjacentHTML('beforeend','<section class="ff-home-balance"><div class="ff-balance-row"><div><strong>חברות '+esc(model.tier)+'</strong><small>'+ (model.known?'ממתין לתשלום':'מצב התשלום טרם אומת')+'</small></div><b dir="ltr">'+(price?esc(price)+' ₪':'—')+'</b></div><p>המנוי יופעל לאחר אישור התקבול במספרה. עדיין אין יתרת תספורות למימוש.</p></section>'+btn(ico('תורים')+'<span>קבע תור חדש</span>','booking')+'<div class="ff-home-actions"><button data-action="navמנויים">'+ico('מנויים')+'המנוי שלך</button><button data-action="navפרופיל">'+ico('referral')+'האזור האישי</button></div>');
  if(model.trial){const b=document.createElement('button');b.type='button';b.textContent='הדמיית אישור תשלום · ניסיון בלבד';b.onclick=async()=>{const done=beginCustomerAction(b);if(!done)return;try{trialSession.activate(model.tier);page='בית';await refreshAccount();}finally{done();}};main.append(b);}
 }else if(m){
 main.insertAdjacentHTML('beforeend','<section class="ff-home-balance"><div class="ff-balance-row"><div><strong>חברות '+esc(m.tier)+'</strong><small>נותרו לך '+esc(m.remaining)+' מתוך '+esc(m.quota)+' תספורות</small></div><b dir="ltr">'+esc(m.remaining)+'/'+esc(m.quota)+'</b></div><div class="ff-remaining-progress" aria-label="יתרה זמינה '+esc(m.remaining)+' מתוך '+esc(m.quota)+'">'+Array.from({length:m.quota},(_,i)=>'<span class="'+(i<m.remaining?'available':'')+'"></span>').join('')+'</div></section>'+btn(ico('תורים')+'<span>קבע תור חדש</span>','booking')+'<div class="ff-home-actions"><button data-action="ffBenefits">'+ico('gift')+'הטבות המועדון</button><button data-action="ffReferral">'+ico('referral')+'צירוף חבר</button><button data-action="navמנויים">'+ico('מנויים')+'המנוי שלך</button></div><div class="savings-strip"><span class="ff-savings-label">'+ico('savings')+'<span>כמה חסכת עד היום?</span></span><strong>'+(m.actualSavings==null?'—':esc(m.actualSavings)+' ₪')+'</strong></div><button class="ff-home-link" data-action="navתורים"><span class="ff-calendar-tile">'+ico('תורים')+'</span><div><strong>התור הבא שלך</strong><small>לבדיקה מול יומן Calmark</small></div><span>‹</span></button><button class="ff-home-link" data-action="booking"><span class="ff-barber-pole" aria-hidden="true"></span><div><strong>מקום פנוי בשבילך?</strong><small>בדוק זמינות ביומן</small></div><span>‹</span></button><details class="ff-home-extra"><summary>פרטי חברות וביקור אחרון</summary><div class="stats"><div>תספורות שנוצלו<strong>'+esc(m.used)+'/'+esc(m.quota)+'</strong>יתרה: '+esc(m.remaining)+(m.penalty>0?'<br><small>הופחתו עקב ביטול מאוחר: '+esc(m.penalty)+'</small>':'')+'</div><div>מהתספורת האחרונה<strong>'+esc(m.lastVisit?daysSinceVisit(m.lastVisit)+' ימים':'—')+'</strong>'+esc(m.lastVisit?new Date(m.lastVisit).toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem'}):'אין ביקור מתועד')+'</div></div><div class="home-membership-meta"><span>סטטוס: '+esc(billingLabel(m.status))+(m.frozen?' · בהקפאה':'')+'</span><span>יתרת מתנות: '+esc(m.giftRemaining||0)+'</span><span>חידוש: '+esc(displayDate(m.renewalDate))+'</span>'+(m.freezeDays?'<span>ימי הארכה: '+esc(m.freezeDays)+'</span>':'')+'</div></details>');
 const progress=document.createElement('div');progress.className='cut-progress';progress.setAttribute('aria-label','נוצלו '+m.used+' מתוך '+m.quota+'; הופחתו '+(m.penalty||0)+'; יתרה זמינה '+m.remaining);
 for(let i=0;i<m.quota;i++){const bar=document.createElement('span');bar.className=i<m.used?'used':i<m.used+(m.penalty||0)?'penalty':'';progress.append(bar);}
 main.querySelector('.stats > div')?.append(progress);
 if(m.actualSavings==null)main.querySelector('.savings-strip strong').textContent='—';
 if(model.trial)main.querySelectorAll('[data-action="booking"]').forEach(b=>{b.disabled=true;b.title='לא זמין בניסיון';});
 if(model.trial)main.querySelector('.ff-home-extra')?.insertAdjacentHTML('beforeend','<p>נתוני ניסיון בלבד. אין זכאות מסחרית.</p>');
 }
 if(model.trial)main.querySelectorAll('[data-action="booking"]').forEach(b=>{b.disabled=true;});
 if(!model.trial)for(const msg of serverContent?.messages||[]){if(Date.parse(msg.endAt)<=Date.now())continue;const box=document.createElement('section');box.className='panel';const h=document.createElement('h3');h.textContent=msg.title||'עדכון מהמועדון';const body=document.createElement('p');body.textContent=msg.message;box.append(h,body);main.append(box);}
 mountInstallGuide(main,{prominent:true});
}
function renderApprovedPaidCard(main,model){
 main.innerHTML='<small>PRIVATE MEMBERS CLUB</small><h1>כרטיס החבר שלך</h1>';
 if(model.pending||!model.m){main.insertAdjacentHTML('beforeend','<section class="panel join-card"><h2>ממתין לתשלום</h2><p>כרטיס החבר וקוד המימוש יהיו זמינים לאחר הפעלת המנוי.</p></section>');return;}
 const m=model.m,tierIndex=plans.findIndex(x=>x[0]===m.tier),displayMemberId=model.trial?'TRIAL':String(serverUser.userId||'').slice(-8).toUpperCase();
 main.insertAdjacentHTML('beforeend','<div class="member personal-member ff-stage8-card ff-approved-card tier'+Math.max(0,tierIndex)+'"><div class="ff-approved-watermark" aria-hidden="true">FF</div><div class="ff-approved-tier"><svg aria-hidden="true" viewBox="0 0 32 28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M2 4l8 8 6-10 6 10 8-8-5 17H7z M7 25h18"/></svg><span>'+esc(m.tier)+'</span></div><div class="ff-approved-center"><div class="ff-approved-monogram" aria-hidden="true">FF</div><div class="ff-approved-brand">FARBER FAMILY</div><div class="ff-approved-subtitle">PRIVATE MEMBERS CLUB</div></div><div class="ff-approved-footer"><div class="ff-approved-name"><small>MEMBER NAME</small><strong dir="ltr">'+esc(cardNameEnglish())+'</strong></div><div class="ff-approved-id"><small>MEMBER ID</small><strong dir="ltr">'+(displayMemberId?'…'+esc(displayMemberId):'—')+'</strong></div></div></div><p class="ff-approved-flip-hint">↻ לחץ על הכרטיס כדי להפוך אותו</p>');
 main.insertAdjacentHTML('beforeend','<section class="card-code"><div id="serverQRBox" aria-live="polite"></div></section><section class="panel details member-card-details"><h2>פרטי החברות</h2><div>מסלול חברות <b>'+esc(m.tier)+'</b></div><div>סטטוס <b>'+esc(billingLabel(m.status))+'</b></div><div>תספורות שנוצלו <b>'+esc(m.used)+'/'+esc(m.quota)+'</b></div>'+(m.penalty?'<div>הופחתו בביטול מאוחר <b>'+esc(m.penalty)+'</b></div>':'')+'<div>יתרה זמינה <b>'+esc(m.remaining)+'</b></div><div>יתרת מתנות <b>'+esc(m.giftRemaining||0)+'</b></div><div>מועד חידוש <b>'+esc(displayDate(m.renewalDate))+'</b></div></section>');
 const qr=main.querySelector('#serverQRBox');
 if(model.trial){qr.textContent='קוד מימוש מסחרי אינו זמין בניסיון.';}else if(paidAccess?.allowed&&paidSummary?.status==='active'&&!paidAccess.suspended){void renderMemberCode(qr,serverUser.userId,'paid');}
 const edit=document.createElement('button');edit.type='button';edit.dataset.action='navפרופיל';edit.textContent='עדכון שם באנגלית על הכרטיס';main.append(edit);
 const cardNode=main.querySelector('.personal-member');
 if(cardNode){const front=document.createElement('div');front.className='ff-card-front';while(cardNode.firstChild)front.append(cardNode.firstChild);const back=document.createElement('div');back.className='ff-card-back';const title=document.createElement('strong');title.textContent='FARBER FAMILY';const sub=document.createElement('small');sub.textContent='PRIVATE MEMBERS CLUB';const info=document.createElement('span');info.textContent=model.trial?'כרטיס ניסיון בלבד':'הקוד האישי נמצא מתחת לכרטיס';back.append(title,sub,info);cardNode.append(front,back);cardNode.classList.add('ff-flip-card');cardNode.tabIndex=0;cardNode.setAttribute('role','button');cardNode.setAttribute('aria-label','היפוך כרטיס החבר');cardNode.setAttribute('aria-pressed','false');back.setAttribute('aria-hidden','true');const flip=()=>{const on=cardNode.classList.toggle('ff-flipped');cardNode.setAttribute('aria-pressed',String(on));front.setAttribute('aria-hidden',String(on));back.setAttribute('aria-hidden',String(!on));};cardNode.addEventListener('click',flip);cardNode.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();flip();}});}
}
function renderPendingPaidPage(main,model){
 if(page==='מנויים'){main.innerHTML=planCatalog(false);main.querySelectorAll('.member.plan').forEach((c,i)=>{c.classList.toggle('selected',plans[i][0]===model.tier);if(plans[i][0]===model.tier){const label=document.createElement('strong');label.textContent='המסלול שבחרת · ממתין לתשלום';c.prepend(label);}});}
 else if(page==='תורים'){main.innerHTML='<h1>התורים שלי</h1><section class="panel"><p>קביעת תור רגיל אינה מפעילה מנוי. שירותי המנוי זמינים לאחר אישור התשלום.</p>'+btn('קביעת תור','booking')+'</section>';if(model.trial)main.querySelector('button').disabled=true;}
 else if(page==='פרופיל'){mountOnboarding(main,{api:model.trial?trialSession.api:api,user:serverUser,mode:model.trial?'test':'paid',state:onboardingState,refresh:refreshAccount,editing:true});mountAcceptedDocuments(main,onboardingState);mountInstallGuide(main,{prominent:true});main.insertAdjacentHTML('beforeend',btn('התנתקות','serverLogout'));}
 else {main.innerHTML='<h1>עדכוני המועדון</h1><p>המנוי עדיין ממתין לתשלום.</p>';}
}
async function completeInvitation(){
 const selected=selectedInviteTier(),inv=invitation,uid=serverUser?.userId;
 if(!selected||!inv||!uid){await refreshAccount();return;}
 try{
  if(trialSession)trialSession.join(selected);
  else {const {data}=await api.post('/api/paid-pilot/invitation/select',{linkId:inv.linkId,tier:selected});if(data.mode!=='paid'||data.selected!==true||data.tier!==selected||data.paid!==false)throw Error('Selection unverified');}
  page='בית';await refreshAccount();window.scrollTo(0,0);
 }catch(e){await refreshAccount();const status=root.querySelector('#invite-retry-status');if(status)status.textContent=uiError(e);else throw e;}
}

function daysSinceVisit(value){
  const time=Date.parse(value);
  if(!Number.isFinite(time))return '—';
  const dayOf=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));
  return Math.max(0,Math.round((Date.parse(dayOf(Date.now())+'T00:00:00Z')-Date.parse(dayOf(time)+'T00:00:00Z'))/86400000));
}
function currentNotices(){
  const m=serverSummary,items=[];
  const add=(key,title,body,dest)=>{if(/^[a-zA-Z0-9:_+.-]+$/.test(key)&&key.length<=200)items.push({key,title,body,dest});};
  if(m&&m.status!=='inactive'){
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const days=Math.round((Date.parse(m.renewalDate+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);
    if(m.failedAt)add('payment:'+m.failedAt+':'+m.status,'תשלום בהדמיה','התשלום ממתין להסדרה. ניתן לעדכן את אמצעי הבדיקה באזור האישי.','פרופיל');
    else if(m.frozen)add('freeze:'+m.renewalDate,'המנוי בהקפאה','מועד החידוש המעודכן: '+displayDate(m.renewalDate),'פרופיל');
    else if(days>=0&&days<=7){const stage=days<=1?'1':'7';if(serverContent?.services?.[stage==='1'?'renewal1d':'renewal7d']!==false)add('renew:'+m.renewalDate+':'+stage+':'+(m.cancelAtRenewal||m.purchaseMode==='once'?'end':'renew'),'תזכורת מנוי',(m.manualPilot?'המנוי מסתיים; לחידוש יש לפנות למנהל':m.cancelAtRenewal||m.purchaseMode==='once'?'סיום המנוי':'חידוש המנוי')+' בתאריך '+displayDate(m.renewalDate),'פרופיל');}
  }
  for(const msg of serverContent?.messages||[])if(msg.id&&Date.parse(msg.endAt)>Date.now())add('message:'+msg.id+':'+msg.version,msg.title||'הודעה מהמועדון',String(msg.message),'בית');
  for(const item of noticeAppointments){
    if(!['pending','pendingVerification'].includes(item.status))add('appointment:'+item.id+':'+item.status,'עדכון בקשת תור',(appointmentStatus[item.status]||item.status)+' · לא בוצע שינוי ביומן החיצוני.','תורים');
    if(item.kind==='fixed'&&item.status==='approved')for(const o of item.occurrences||[]){
      const at=Date.parse(o.at),hours=(at-Date.now())/3600000;
      if(!Number.isFinite(hours)||hours<=0)continue;
      const date=new Date(at).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'});
      const key='fixed:'+item.id+':'+at;
      if(o.needsRecoordination){add(key+':absence','נדרש תיאום תור מחדש','מופע פנימי '+date+' נמצא ביום היעדרות. יש לתאם מול המספרה ו-Calmark.','תורים');continue;}
      const stage=hours<=2?'2h':hours<=24?'24h':null;
      if(o.manualVerified===true&&stage&&serverContent?.services?.[stage==='2h'?'appointment2h':'appointment24h']!==false)add(key+':'+stage,'תזכורת לתור שאומת ידנית',date+' · לפי אימות הספר. Calmark הוא היומן הקובע; אין סנכרון חי.','תורים');
    }
  }
  for(const item of noticePrivacy)if(item.status!=='pending')add('privacy:'+item.id+':'+item.status+':'+(item.reviewedAt||''),'עדכון בקשת פרטיות',(privacyLabels[item.kind]||'בקשה')+' · '+(privacyStates[item.status]||item.status),'פרופיל');
  return items.slice(0,80);
}
function renderNotifications(main){
  main.innerHTML='<small>FARBER FAMILY</small><h1>מרכז ההתראות</h1><p>עדכונים אישיים זמינים במרכז ההתראות.</p>';
  const items=currentNotices(),read=new Set(noticeRead||[]);
  const top=document.createElement('div');top.className='panel';main.append(top);
  const summary=document.createElement('p');summary.textContent=noticeRead===null?'מצב קריאה אינו זמין כרגע':items.filter(n=>!read.has(n.key)).length+' עדכונים שלא נקראו';top.append(summary);
  const all=document.createElement('button');all.textContent='סימון הכל כנקרא';all.disabled=noticeRead===null||!items.some(n=>!read.has(n.key));top.append(all);
  const userId=serverUser?.userId;
  const save=async(keys,button)=>{
    if(!button.isConnected||!userId||serverUser?.userId!==userId)return;
    button.disabled=true;
    try{
      if((await auth.getUser())?.userId!==userId||!button.isConnected||serverUser?.userId!==userId)throw Error('Account changed');
      const {data}=await api.post('/api/notifications/read',{keys,expectedUserId:userId});
      if(data?.mode!=='test'||!Array.isArray(data.keys))throw Error('Not verified');
      const current=(await auth.getUser())?.userId;
      if(button.isConnected&&serverUser?.userId===userId&&page==='התראות'&&current===userId){noticeRead=data.keys;render();}
    }catch{if(button.isConnected){summary.textContent='לא ניתן לשמור מצב קריאה. נסה שוב.';button.disabled=false;}}
  };
  all.onclick=()=>save(items.filter(n=>!read.has(n.key)).map(n=>n.key),all);
  if(noticeFailures){const note=document.createElement('p');note.textContent='חלק מהעדכונים לא נטענו. ניתן לרענן.';main.append(note);}
  for(const item of items){
    const card=document.createElement('section');card.className='panel notice-item'+(noticeRead!==null&&!read.has(item.key)?' unread':'');
    const title=document.createElement('h3');title.textContent=item.title;
    const body=document.createElement('p');body.textContent=item.body;card.append(title,body);
    if(noticeRead!==null&&!read.has(item.key)){const b=document.createElement('button');b.textContent='סימון כנקרא';b.onclick=()=>save([item.key],b);card.append(b);}
    card.insertAdjacentHTML('beforeend',btn('לפרטים','nav'+item.dest));main.append(card);
  }
  if(!items.length&&!noticeFailures){const empty=document.createElement('p');empty.textContent='אין עדכונים זמינים כרגע.';main.append(empty);}
  main.insertAdjacentHTML('beforeend',btn('רענון התראות','serverRefresh'));
}
function closedFlexNotice(main,m,allowJoin=true){
  const box=document.createElement('section');box.className='panel join-card';box.id='closedFlexNotice';
  const title=document.createElement('h2');title.textContent=m.closureKind==='cancelled'?'ביטול כרטיסיית FLEX אושר':'כרטיסיית FLEX הסתיימה';
  const text=document.createElement('p');text.textContent='FLEX '+m.size+' · אין יתרה זמינה למימוש.';box.append(title,text);
  if(m.closureKind==='completed'){if(allowJoin&&['בית','כרטיס'].includes(page))box.append(modernFlexCard(m,flexMemberName(),serverUser?.userId));box.append(flexGiftPanel(m,serverUser?.userId));}
  if(m.closureKind==='cancelled'){const refund=document.createElement('p');refund.textContent='החזר מדומה שאושר: '+(m.refund||0)+' ₪ · לא הועבר כסף אמיתי.';box.append(refund);}
  if(allowJoin)box.insertAdjacentHTML('beforeend',btn('בחירת מסלול מחדש','navמנויים'));main.append(box);
}

function mountProductComparison(main,activeFlex){
  const cards=Array.from(main.querySelectorAll('.member.plan'));
  const flex=main.querySelector('.ff-flex-catalog');
  if(cards.length!==3||!flex)return;
  const title=main.querySelector('h1');
  if(title)title.textContent='הסטנדרט שלך. הבחירה שלך.';
  const comparison=document.createElement('section');comparison.className='ff-product-comparison';
  comparison.setAttribute('aria-label','השוואת מוצרי המועדון');
  const caption=document.createElement('p');caption.className='ff-product-intro';caption.textContent='שתי דרכים להיות חלק מהמשפחה.';comparison.append(caption);
  const currentTier=!activeFlex&&serverSummary?.status!=='inactive'&&plans.some(x=>x[0]===serverSummary?.tier)?serverSummary.tier:null;
  if(activeFlex||currentTier){
    const current=document.createElement('div');current.className='ff-current-product';
    const label=document.createElement('span');label.textContent=activeFlex?'הכרטיסייה שלך':'המנוי שלך';
    const name=document.createElement('strong');name.dir='ltr';name.textContent=activeFlex?'FLEX '+flexSummary.size:currentTier;
    const state=document.createElement('small');state.textContent=activeFlex?(flexSummary.review?'בבירור':flexSummary.cancelRequest?'בקשת ביטול פתוחה':'כרטיסייה קיימת'):billingLabel(serverSummary.status);
    current.append(label,name,state);comparison.append(current);
  }
  const grid=document.createElement('div');grid.className='ff-product-grid';comparison.append(grid);
  const products=[
    {id:'membership',name:'MEMBERSHIP',subtitle:'מנוי חודשי',icon:'M3 6l5 5 4-7 4 7 5-5-2 13H5z',items:['2–4 תספורות בחודש','הטבות המועדון','יתרה חדשה בחידוש','ללא צבירה לחודש הבא']},
    {id:'flex',name:'FLEX',subtitle:'כרטיסיית תספורות',icon:'M12 3 2 8l10 5 10-5-10-5z M2 12l10 5 10-5 M2 16l10 5 10-5',items:['10–12 תספורות כולל מתנה מותנית','מתנה בעמידה ביעד','יתרה בתשלום נשמרת','תשלום חד־פעמי']}
  ];
  const productButtons=new Map();
  for(const item of products){
    const b=document.createElement('button');b.type='button';b.className='ff-product-choice ff-product-'+item.id;
    b.setAttribute('aria-controls','ff-product-'+item.id);
    b.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="'+item.icon+'"/></svg><span class="ff-product-name">'+item.name+'</span><span class="ff-product-subtitle">'+item.subtitle+'</span><span class="ff-product-features">'+item.items.map(x=>'<span><i aria-hidden="true">✓</i><span>'+x+'</span></span>').join('')+'</span><span class="ff-product-cta">למסלולים</span>';
    grid.append(b);productButtons.set(item.id,b);
  }
  title?.after(comparison);
  const memberPanel=document.createElement('section');memberPanel.id='ff-product-membership';memberPanel.className='ff-product-detail';memberPanel.setAttribute('aria-label','מסלולי המנויים');
  const flexPanel=document.createElement('section');flexPanel.id='ff-product-flex';flexPanel.className='ff-product-detail';flexPanel.setAttribute('aria-label','מסלולי FLEX');
  const activeSection=main.querySelector('.ff-flex-member');
  // Preserve all existing live form nodes and callbacks; only move their presentation.
  const activeContainer=activeSection?.parentElement===main?activeSection:activeSection?.parentElement;
  const oldNodes=Array.from(main.children).filter(n=>n!==comparison&&n!==title&&n!==flex&&n!==activeContainer&&n.tagName!=='SMALL'&&n.id!=='status');
  comparison.after(memberPanel,flexPanel);
  const head=document.createElement('h2');head.className='ff-product-detail-title';head.textContent='FARBER MEMBERSHIP';memberPanel.append(head);
  const tabs=document.createElement('div');tabs.className='ff-tier-grid';tabs.setAttribute('aria-label','בחירת מנוי');memberPanel.append(tabs);
  const tierButtons=cards.map((card,i)=>{
    const b=document.createElement('button');b.type='button';b.className='ff-tier-choice';b.setAttribute('aria-controls','ff-membership-tier-'+i);
    card.id='ff-membership-tier-'+i;
    b.innerHTML='<span>'+plans[i][0]+'</span><strong>'+esc(serverPrices[plans[i][0]]??plans[i][1])+' ₪</strong>';
    if(plans[i][0]===currentTier){
      const current=document.createElement('small');current.className='ff-current-tier-label';current.textContent='המנוי שלך';b.append(current);
      b.classList.add('ff-current-tier');
    }
    tabs.append(b);return b;
  });
  // Keep the existing recommendation node and its callbacks below the plan details.
  const recommendations=oldNodes.filter(n=>n.classList.contains('recommendation'));
  for(const n of oldNodes)if(!recommendations.includes(n))memberPanel.append(n);
  for(const n of recommendations)memberPanel.append(n);
  if(activeContainer&&activeContainer.parentElement===main)flexPanel.append(activeContainer);
  flexPanel.append(flex);
  let tier=Math.max(0,plans.findIndex(x=>x[0]===serverSummary?.tier));
  let selected=activeFlex?'flex':'membership';
  function updateTier(i){
    if(customerActionBusy())return;
    if(i!==tier)main.querySelector('.billing-checkout')?.remove();
    tier=i;
    cards.forEach((card,index)=>{card.hidden=index!==tier;tierButtons[index].setAttribute('aria-pressed',String(index===tier));});
  }
  function updateProduct(id){
    if(customerActionBusy())return;
    selected=id;memberPanel.hidden=id!=='membership';flexPanel.hidden=id!=='flex';
    const checkout=main.querySelector('.billing-checkout');if(checkout)checkout.hidden=id!=='membership';
    for(const [key,b] of productButtons){b.setAttribute('aria-pressed',String(key===selected));b.querySelector('.ff-product-cta').textContent=key===selected?'מציג מסלולים':'למסלולים';}
  }
  tierButtons.forEach((b,i)=>b.onclick=()=>updateTier(i));
  for(const [id,b] of productButtons)b.onclick=()=>updateProduct(id);
  updateTier(tier);updateProduct(selected);
}

function render(){
  try{renderPage();}
  catch(error){
    modeTrace('render-error');console.error('FARBER render failure',error?.name||'Error');
    serverError=true;serverLoading=false;lastVerifiedAt=0;admin=false;page='בית';
    const management=document.getElementById('server-management');if(management)management.hidden=true;
    root.classList.remove('ff-owner-theme','ff-owner-subpage','ff-home-reference');
    root.classList.add('ff-client-theme');
    root.replaceChildren();
    const main=document.createElement('main'),title=document.createElement('h1'),message=document.createElement('p'),retry=document.createElement('button');
    title.textContent='FARBER FAMILY';message.textContent='התצוגה לא נטענה במלואה. לא בוצעה פעולה. ניתן לטעון מחדש את החשבון.';
    retry.type='button';retry.textContent='טעינה מחדש';retry.onclick=()=>location.reload();
    const client=document.createElement('a');client.href=modeLink(location.pathname,'client');client.className='gold';client.textContent='פתיחת ממשק לקוח מחדש';
    main.append(title,message,retry,client);mountModeDiagnostics(main);root.append(main);
    document.getElementById('boot-cover')?.remove();
  }
}
function renderPage() {
  if (!serverLoading && !serverAccess?.owner) admin=false;
  const views=['בית','תורים','כרטיס','מנויים','פרופיל'];
  root.classList.toggle('ff-client-theme',!admin);
  root.classList.toggle('ff-owner-theme',admin);
  root.classList.toggle('ff-home-reference',!admin&&page==='בית'&&!!serverUser&&!serverLoading&&!serverError&&(!onboardingState||onboardingState.complete)&&(!!paidPresentation()||!!serverAccess?.allowed&&!paidAccess?.released&&!!serverSummary&&serverSummary.status!=='inactive'&&!(flexSummary&&!flexSummary.closed)));
  const enteringPage=!serverLoading&&!serverError&&root.dataset.ffLastReadyPage!==page;
  root.dataset.ffEnter=String(enteringPage);
  if(!serverLoading&&!serverError)root.dataset.ffLastReadyPage=page;
  root.dataset.ffPage=page;
  root.dataset.ffReady=String(!serverLoading&&!serverError);
  const navIndex=views.indexOf(page);
  root.dataset.ffNavIndex=String(navIndex);
  // Keep the fixed navigation connected during every account refresh.
  // Only replace page content; do not reset the moving indicator.
  let nav=root.querySelector(':scope > nav');
  if(!nav){
    nav=document.createElement('nav');
    nav.setAttribute('aria-label','ניווט ראשי');
    nav.innerHTML=views.map(n=>btn(n,'nav'+n)).join('');
    root.append(nav);
  }
  for(const child of Array.from(root.children))if(child!==nav)child.remove();
  nav.insertAdjacentHTML('beforebegin','<header></header><aside>פיילוט פרטי · תשלומים בהדמיה</aside>'+
    (serverAccess?.owner||(ownerSwitchHint&&serverLoading)?'<div class="switch"><a class="ff-mode-link" href="'+esc(modeLink(location.pathname,'client'))+'" data-mode="client">לקוח</a><a class="ff-mode-link" href="'+esc(modeLink(location.pathname,'owner'))+'" data-mode="owner">ניהול</a></div><p class="ff-switch-status" role="status">'+(serverLoading?'מאמת חשבון · אפשר לבחור מצב':'')+'</p>':documentMode==='owner'&&serverLoading?'<a class="gold" href="'+esc(modeLink(location.pathname,'client'))+'">חזרה לממשק לקוח</a>':'')+
    '<main>'+(page==='מנויים'?planCatalog(true):'')+'</main>');
  nav.hidden=false;
  const paths = {
    'בית':'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
    'כרטיס':'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h4 M14 18v3h4 M21 20v1',
    'תורים':'M3 5h18v16H3z M7 2v6 M17 2v6 M3 10h18 M8 15h2 M14 15h2',
    'מנויים':'M3 6l5 5 4-7 4 7 5-5-2 13H5z',
    'פרופיל':'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M4 21v-2a8 6 0 0 1 16 0v2',
    'scissors':'M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M8 8l13 13 M8 16 21 3',
    'clock':'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M12 6v6l4 2',
    'savings':'M4 6c0-2 3.6-3 8-3s8 1 8 3-3.6 3-8 3-8-1-8-3z M4 6v6c0 2 3.6 3 8 3s8-1 8-3V6 M4 12v6c0 2 3.6 3 8 3s8-1 8-3v-6',
    'gift':'M3 8h18v4H3z M5 12v9h14v-9 M12 8v13 M12 8C4 8 4 1 8 3l4 5 M12 8c8 0 8-7 4-5z',
    'referral':'M10 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M2 21v-2a8 6 0 0 1 14 0v2 M19 8v8 M15 12h8'
  };
  const ico = key => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>';
  root.querySelector('header').innerHTML = admin?'<div class="ff-owner-lockup"><img src="/resources/farber-brand-192.png" alt="FARBER FAMILY"><span>MANAGEMENT</span></div><span class="header-mark" aria-hidden="true"></span>':'<div class="ff-brand-lockup"><img src="/resources/farber-brand-192.png" alt="FARBER FAMILY"><small>PRIVATE MEMBERS CLUB</small></div><span class="header-mark" aria-hidden="true"></span>';
  if(root.classList.contains('ff-home-reference')){const brand=document.createElement('span');brand.className='ff-home-wordmark';brand.textContent='FARBER FAMILY';const lockup=root.querySelector('.ff-brand-lockup');lockup.insertBefore(brand,lockup.querySelector('small'));}
  if(serverUser&&(serverAccess?.allowed||paidAccess?.allowed)&&!serverLoading&&!serverError&&!admin){
    const unread=noticeRead===null?null:paidAccess?.released?(serverContent?.messages||[]).filter(m=>Date.parse(m.endAt)>Date.now()&&!noticeRead.includes('message:'+m.id+':'+m.version)).length:currentNotices().filter(n=>!noticeRead.includes(n.key)).length;
    const bell=document.createElement('button');bell.type='button';bell.className='notice-bell';bell.dataset.action='navהתראות';bell.setAttribute('aria-label','מרכז ההתראות'+(unread?' · '+unread+' שלא נקראו':''));if(page==='התראות')bell.setAttribute('aria-current','page');
    bell.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 20a2 2 0 0 0 4 0"/></svg>';
    if(unread){const count=document.createElement('span');count.textContent=String(unread);bell.append(count);}root.querySelector('.header-mark').replaceWith(bell);
  }
  if(admin){
    if(nav.dataset.ownerMode!=='true'){nav.replaceChildren();nav.dataset.ownerMode='true';}
    ownerNavigation(nav);
  }else{
    if(nav.dataset.ownerMode==='true'){nav.innerHTML=views.map(n=>btn(n,'nav'+n)).join('');nav.dataset.ownerMode='false';nav.setAttribute('aria-label','ניווט ראשי');}
    nav.querySelectorAll('button').forEach(b => {
      const name=b.dataset.action.slice(3);
      if(!b.querySelector('svg'))b.innerHTML=ico(name)+'<span></span>';
      const label=name==='מנויים'&&!admin?'מנוי':name;
      if(b.querySelector('span').textContent!==label)b.querySelector('span').textContent=label;
      const current=!admin&&page===name;
      b.classList.toggle('active',current);
      if(current)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
    });
  }
  let pill=nav.querySelector('.ff-nav-pill');
  if(!admin&&navIndex>=0){
    const destination='translateX('+(-100*navIndex)+'%)';
    if(!pill){
      pill=document.createElement('span');pill.className='ff-nav-pill';pill.setAttribute('aria-hidden','true');
      pill.style.transform=destination;
      nav.prepend(pill);
    }
    pill.hidden=false;
    if(pill.style.transform!==destination)pill.style.transform=destination;
  }else if(pill){pill.hidden=true;}
  root.querySelectorAll('.switch .ff-mode-link').forEach(b=>{const active=b.dataset.mode===(admin?'owner':'client');b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  if(serverUser&&!serverLoading&&!serverError&&inviteAccountMismatch){
    nav.hidden=true;const main=root.querySelector('main');main.innerHTML='<section class="panel"><h1>כניסה לחשבון המועדון</h1><p>הקישור מיועד ללקוח. יש להתחבר במייל האישי, ולא בחשבון המנהל.</p>'+btn('החלפת חשבון','serverLogout')+'</section>';return;
  }
  if(serverUser&&!serverLoading&&!serverError&&invitation&&(!trialSession||!trialSession.joined())&&(!selectedInviteTier()||onboardingState?.complete)){
    nav.hidden=true;root.querySelector('aside').textContent=trialSession?'חשבון ניסיון · ללא חיוב אמיתי':'פיילוט פרטי · תשלום במספרה בלבד';renderInvitationPlan(root.querySelector('main'));return;
  }
  if(serverUser&&!serverLoading&&!serverError&&onboardingState&&!onboardingState.complete){
    const management=document.querySelector('#server-management');if(management)management.hidden=true;
    root.querySelector('nav').hidden=true;root.querySelector('.notice-bell')?.remove();const main=root.querySelector('main');main.replaceChildren();
    const accountApi=trialSession?trialSession.api:api;
    if(invitation)root.querySelector('aside').textContent=trialSession?'חשבון ניסיון · ללא חיוב אמיתי':'פיילוט פרטי · תשלום במספרה בלבד';
    if(!onboardingState.consent?.accepted){mountConsent(main,{api:accountApi,mode:onboardingState.mode,state:onboardingState,refresh:refreshAccount});}
    else{mountOnboarding(main,{api:accountApi,user:serverUser,mode:onboardingState.mode,state:onboardingState,refresh:invitation?completeInvitation:refreshAccount});}
    // A customer may exercise rights under an existing purchase without accepting new terms.
    if(onboardingState.mode==='paid'&&paidAccess?.existing){
      const rights=document.createElement('details');rights.className='panel';const label=document.createElement('summary');label.textContent='ביטול, החזר ופרטיות — ללא אישור תנאים חדשים';rights.append(label);main.append(rights);
      rights.addEventListener('toggle',()=>{if(!rights.open||rights.dataset.mounted)return;rights.dataset.mounted='1';mountPaidPrivacy(rights,api);mountPaidCustomer(rights,api,{...paidAccess,allowed:false,rightsOnly:true},'פרופיל',bookingURL,serverUser.userId,refreshAccount,()=>{},'MEMBER');});
    }
    return;
  }
  if(!paidAccess?.released&&serverUser&&serverAccess?.allowed&&!serverAccess.owner&&!serverLoading&&!serverError&&new URLSearchParams(location.search).get('ff_rehearsal')==='1'){
    const main=root.querySelector('main');main.replaceChildren();root.querySelector('nav').hidden=true;
    const close=document.createElement('button');close.type='button';close.textContent='חזרה לפרופיל';close.onclick=()=>{const u=new URL(location.href);u.searchParams.delete('ff_rehearsal');history.replaceState(null,'',u);page='פרופיל';render();};main.append(close);mountCommercialRehearsalClient(main,api,serverUser);return;
  }
  const approvedPaid=serverUser&&!serverLoading&&!serverError?paidPresentation():null;
  if(approvedPaid&&['בית','כרטיס'].includes(page)){
    root.querySelector('aside').textContent=approvedPaid.trial?'חשבון ניסיון · ללא חיוב אמיתי':'פיילוט פרטי · תשלום במספרה בלבד';
    const main=root.querySelector('main');main.replaceChildren();
    if(page==='בית')renderApprovedPaidHome(main,approvedPaid,ico);else renderApprovedPaidCard(main,approvedPaid);return;
  }
  if(approvedPaid?.pending){const main=root.querySelector('main');main.replaceChildren();root.querySelector('aside').textContent=approvedPaid.trial?'חשבון ניסיון · ללא חיוב אמיתי':'פיילוט פרטי · תשלום במספרה בלבד';renderPendingPaidPage(main,approvedPaid);return;}
  if(trialSession&&serverUser&&!serverLoading&&!serverError&&trialSession.summary()){
    root.querySelector('aside').textContent='חשבון ניסיון · ללא חיוב אמיתי';
    const main=root.querySelector('main');main.replaceChildren();
    const el=(tag,t)=>{const n=document.createElement(tag);if(t!==undefined)n.textContent=t;return n;};
    if(page==='בית')main.append(el('h1','אהלן, '+memberName().split(/\s+/)[0]),el('p','הסטנדרט שלך. המחויבות שלי.'));
    if(page==='פרופיל'){mountOnboarding(main,{api:trialSession.api,user:serverUser,mode:'test',state:onboardingState,refresh:refreshAccount,editing:true});mountAcceptedDocuments(main,onboardingState);const box=document.createElement('section');box.className='panel';box.id='ff-paid-benefits';box.innerHTML='<h2>הטבות המועדון</h2><p>המחשת הטבות בלבד. אין זכאות מסחרית.</p>';main.append(box);}
    const mockAccess={allowed:true,existing:true,endAt:invitation.expiresAt,firstPaidPilotStage:false,trial:true};
    mountPaidCustomer(main,trialSession.api,mockAccess,page,'#',serverUser.userId,refreshAccount,undefined,'Dana Trial');
    for(const link of main.querySelectorAll('a[href="#"]')){link.removeAttribute('target');link.onclick=e=>{e.preventDefault();};link.textContent='קביעת תור · לא זמין בניסיון';}
    if(page==='כרטיס')main.append(el('p','קוד מימוש אמיתי אינו זמין בניסיון.'));
    if(page==='מנויים'&&approvedPaid?.m){const catalog=document.createElement('div');catalog.innerHTML=planCatalog(false);main.prepend(catalog);catalog.querySelectorAll('.member.plan').forEach((c,i)=>c.classList.toggle('selected',plans[i][0]===approvedPaid.tier));}
    if(['בית','פרופיל'].includes(page))mountInstallGuide(main,{prominent:true});
    return;
  }
  if(paidAccess?.released&&serverUser&&!serverLoading&&!serverError){
    root.querySelector('aside').textContent=paidAccess.pilotEnded?'הפיילוט הסתיים · זכאות לשירות לפי הרכישה':'פיילוט פרטי · תשלום במספרה בלבד';
    const management=document.querySelector('#server-management');if(management)management.hidden=true;
    const main=root.querySelector('main');main.replaceChildren();
    if(paidAccess.allowed&&paidAccess.selectedTier&&(!paidSummaryKnown||!paidSummary)){
      nav.hidden=true;root.querySelector('.notice-bell')?.remove();
      const title=document.createElement('h1');title.textContent=paidSummaryKnown?'המסלול שלך נבחר':'בדיקת מצב ההצטרפות';
      const box=document.createElement('section');box.className='panel';
      const label=document.createElement('h2');label.textContent=paidAccess.selectedTier;
      const note=document.createElement('p');note.textContent=paidSummaryKnown?'ממתינים לתשלום במספרה. לאחר אישור התקבול המנוי יופעל, ללא צורך בהתקנה.':'מצב המנוי טרם אומת. ניתן לרענן.';
      box.append(label,note);box.insertAdjacentHTML('beforeend',btn('בדיקת מצב התשלום','serverRefresh')+btn('התנתקות','serverLogout'));main.append(title,box);return;
    }
    if(page==='פרופיל'&&onboardingState?.complete){mountOnboarding(main,{api,user:serverUser,mode:'paid',state:onboardingState,refresh:refreshAccount,editing:true});mountAcceptedDocuments(main,onboardingState);if(approvedPaid?.m){const box=document.createElement('section');box.className='panel';box.id='ff-paid-benefits';box.innerHTML='<h2>הטבות המועדון</h2><p>תוספת זקן במימוש מנוי: 20 ₪. צירוף חבר ראשון שרכש מסלול בתשלום מאומת מזכה ב-30 ₪ בהתאם לתקנון.</p>';main.append(box);}}
    if(page==='בית'&&paidAccess.allowed){const greeting=document.createElement('h1');greeting.textContent='אהלן, '+memberName().split(/\s+/)[0];const tagline=document.createElement('p');tagline.textContent='הסטנדרט שלך. המחויבות שלי.';main.append(greeting,tagline);}
    if(page==='התראות'&&paidAccess.allowed){mountPaidNotices(main,api,serverUser.userId);return;}
    if(page==='פרופיל'&&paidAccess.existing)mountPaidPrivacy(main,api);
    mountPaidCustomer(main,api,paidAccess,page,bookingURL,serverUser.userId,refreshAccount,(container,id)=>renderMemberCode(container,id,'paid'),onboardingState?.profile?.cardNameEnglish||onboardingState?.profile?.firstName||'MEMBER');
    if(page==='מנויים'&&approvedPaid?.m){const catalog=document.createElement('div');catalog.innerHTML=planCatalog(false);main.prepend(catalog);catalog.querySelectorAll('.member.plan').forEach((c,i)=>c.classList.toggle('selected',plans[i][0]===approvedPaid.tier));}
    if(!admin&&paidAccess.allowed&&paidSummary?.status==='active'&&['בית','פרופיל'].includes(page))mountInstallGuide(main,{prominent:true});
    return;
  }
  if(!admin){
    const main=root.querySelector('main');
    const m=serverSummary;
    const activeFlex=!!(flexSummary&&!flexSummary.closed&&serverUser&&!serverLoading&&!serverError);
    const flexOptions=()=>({name:flexMemberName(),bookingURL,renderCode:renderMemberCode,userId:serverUser.userId,api,refresh:refreshAccount,page});
    root.querySelector('aside').textContent='חשבון שרת ניסיוני · ללא חיוב אמיתי';
    if(page==='התראות'){renderNotifications(main);}
    else if(page==='בית'){
      main.innerHTML=page==='בית'?'<small>PRIVATE MEMBERS CLUB</small><h1>אהלן, '+esc(memberName()==='חבר מועדון'?memberName():memberName().split(/\s+/)[0])+'.</h1><p>הסטנדרט שלך. המחויבות שלי.</p>':'<small>PRIVATE MEMBERS CLUB</small><h1>כרטיס החבר שלי.</h1>';
      if(activeFlex){const intro=main.querySelector('h1 + p');if(intro)intro.textContent='הקצב שלך. הסטנדרט שלך.';flexCard(main,flexSummary,flexOptions());}
      else if(flexSummary?.closed&&(!m||m.status==='inactive')){closedFlexNotice(main,flexSummary);}
      else if(m&&m.status!=='inactive'){
        const tierIndex=plans.findIndex(x=>x[0]===m.tier);
        main.insertAdjacentHTML('beforeend','<section class="ff-home-balance"><div class="ff-balance-row"><div><strong>חברות '+esc(m.tier)+'</strong><small>נותרו לך '+esc(m.remaining)+' מתוך '+esc(m.quota)+' תספורות</small></div><b dir="ltr">'+esc(m.remaining)+'/'+esc(m.quota)+'</b></div><div class="ff-remaining-progress" aria-label="יתרה זמינה '+esc(m.remaining)+' מתוך '+esc(m.quota)+'">'+Array.from({length:m.quota},(_,i)=>'<span class="'+(i<m.remaining?'available':'')+'"></span>').join('')+'</div></section>'+btn(ico('תורים')+'<span>קבע תור חדש</span>','booking')+'<div class="ff-home-actions"><button data-action="ffBenefits">'+ico('gift')+'הטבות המועדון</button><button data-action="ffReferral">'+ico('referral')+'צירוף חבר</button><button data-action="navמנויים">'+ico('מנויים')+'המנוי שלך</button></div><div class="savings-strip"><span class="ff-savings-label">'+ico('savings')+'<span>כמה חסכת עד היום?</span></span><strong>'+(m.actualSavings==null?'—':esc(m.actualSavings)+' ₪')+'</strong></div><button class="ff-home-link" data-action="navתורים"><span class="ff-calendar-tile">'+ico('תורים')+'</span><div><strong>התור הבא שלך</strong><small>לבדיקה מול יומן Calmark</small></div><span>‹</span></button><button class="ff-home-link" data-action="booking"><span class="ff-barber-pole" aria-hidden="true"></span><div><strong>מקום פנוי בשבילך?</strong><small>בדוק זמינות ביומן</small></div><span>‹</span></button><details class="ff-home-extra"><summary>פרטי חברות וביקור אחרון</summary><div class="stats"><div>תספורות שנוצלו<strong>'+esc(m.used)+'/'+esc(m.quota)+'</strong>יתרה: '+esc(m.remaining)+(m.penalty>0?'<br><small>הופחתו עקב ביטול מאוחר: '+esc(m.penalty)+'</small>':'')+'</div><div>מהתספורת האחרונה<strong>'+esc(m.lastVisit?daysSinceVisit(m.lastVisit)+' ימים':'—')+'</strong>'+esc(m.lastVisit?new Date(m.lastVisit).toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem'}):'אין ביקור מתועד')+'</div></div><div class="home-membership-meta"><span>סטטוס: '+esc(billingLabel(m.status))+(m.frozen?' · בהקפאה':'')+'</span><span>יתרת מתנות: '+esc(m.giftRemaining||0)+'</span><span>חידוש: '+esc(displayDate(m.renewalDate))+'</span>'+(m.freezeDays?'<span>ימי הארכה: '+esc(m.freezeDays)+'</span>':'')+'</div></details>');
        const progress=document.createElement('div');progress.className='cut-progress';progress.setAttribute('aria-label','נוצלו '+m.used+' מתוך '+m.quota+'; הופחתו '+(m.penalty||0)+'; יתרה זמינה '+m.remaining);
        for(let i=0;i<m.quota;i++){const bar=document.createElement('span');bar.className=i<m.used?'used':i<m.used+(m.penalty||0)?'penalty':'';progress.append(bar);}
        main.querySelector('.stats > div').append(progress);
      }else if(m?.status==='inactive')main.insertAdjacentHTML('beforeend','<section class="panel join-card"><h2>החברות שלך הסתיימה</h2><p>אפשר להצטרף מחדש במחירון העדכני. יתרות תספורת מהמחזור הקודם אינן מתחדשות.</p>'+btn('בחירת מסלול מחדש','navמנויים')+'</section>');
      else main.insertAdjacentHTML('beforeend','<section class="panel join-card"><small>PRIVATE MEMBERS CLUB</small><h2>ברוכים הבאים למשפחה</h2><p>בחר את המסלול שמתאים לתדירות התספורות שלך.</p>'+btn('למסלולי החברות','navמנויים')+'</section>');
      if(!activeFlex&&m&&m.status!=='inactive'){
        const notices=[];
        const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        const days=Math.round((Date.parse(m.renewalDate+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);
        if(m.failedAt)notices.push('תשלום הבדיקה ממתין להסדרה. אפשר לעדכן את אמצעי הבדיקה באזור האישי.');
        else if(m.frozen)notices.push('המנוי בהקפאה. מועד החידוש המעודכן: '+displayDate(m.renewalDate));
        else if(days>=0&&days<=7)notices.push((m.cancelAtRenewal||m.purchaseMode==='once'?'המנוי מסתיים':'חידוש המנוי')+(days===0?' היום':days===1?' מחר':' בעוד '+days+' ימים')+'.'+(m.manualPilot?' לחידוש פנה למנהל במספרה.':''));
        if(notices.length){
          const section=document.createElement('section');section.className='panel';
          const title=document.createElement('h2');title.textContent='עדכוני המועדון';section.append(title);
          for(const message of notices){const p=document.createElement('p');p.textContent=message;section.append(p);}
          section.insertAdjacentHTML('beforeend',btn('לאזור האישי','navפרופיל'));main.append(section);
        }
      }
      if(page==='בית')for(const msg of (serverContent?.messages||[])){
        if(Date.parse(msg.endAt)<=Date.now())continue;
        const notice=document.createElement('div');notice.className='panel';if(msg.title){const h=document.createElement('h3');h.textContent=msg.title;notice.append(h);}const body=document.createElement('p');body.textContent=msg.message;notice.append(body);main.append(notice);
      }
      if(page==='בית'&&!activeFlex&&(!m||m.status==='inactive'))main.insertAdjacentHTML('beforeend',btn('קבע תור חדש','booking'));
      if(!activeFlex){
        const more=main.querySelector('.ff-home-extra');
        if(more)more.insertAdjacentHTML('beforeend',btn('רענון נתוני החשבון','serverRefresh'));
        else main.insertAdjacentHTML('beforeend',btn('רענון נתוני החשבון','serverRefresh'));
      }
    }else if(page==='כרטיס'){
      main.innerHTML='<small>PRIVATE MEMBERS CLUB</small><h1>כרטיס החבר שלך</h1>';
      if(activeFlex){flexCard(main,flexSummary,flexOptions());main.insertAdjacentHTML('beforeend',btn('עדכון שם באנגלית על הכרטיס','serverCardName'));}
      else if(flexSummary?.closed&&(!m||m.status==='inactive')){closedFlexNotice(main,flexSummary);}
      else if(m&&m.status!=='inactive'){
        const tierIndex=plans.findIndex(x=>x[0]===m.tier);
        const displayMemberId=String(serverUser?.userId||'').slice(-8).toUpperCase();
        main.insertAdjacentHTML('beforeend','<div class="member personal-member ff-stage8-card ff-approved-card tier'+Math.max(0,tierIndex)+'"><div class="ff-approved-watermark" aria-hidden="true">FF</div><div class="ff-approved-tier"><svg aria-hidden="true" viewBox="0 0 32 28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M2 4l8 8 6-10 6 10 8-8-5 17H7z M7 25h18"/></svg><span>'+esc(m.tier)+'</span></div><div class="ff-approved-center"><div class="ff-approved-monogram" aria-hidden="true">FF</div><div class="ff-approved-brand">FARBER FAMILY</div><div class="ff-approved-subtitle">PRIVATE MEMBERS CLUB</div></div><div class="ff-approved-footer"><div class="ff-approved-name"><small>MEMBER NAME</small><strong dir="ltr">'+esc(cardNameEnglish())+'</strong></div><div class="ff-approved-id"><small>MEMBER ID</small><strong dir="ltr">'+(displayMemberId?'…'+esc(displayMemberId):'—')+'</strong></div></div></div><p class="ff-approved-flip-hint">↻ לחץ על הכרטיס כדי להפוך אותו</p>');
        main.insertAdjacentHTML('beforeend','<section class="card-code"><div id="serverQRBox" aria-live="polite"></div></section><section class="panel details member-card-details"><h2>פרטי החברות</h2><div>מסלול חברות <b>'+esc(m.tier)+'</b></div><div>סטטוס <b>'+esc(billingLabel(m.status))+'</b></div><div>תספורות שנוצלו <b>'+esc(m.used)+'/'+esc(m.quota)+'</b></div>'+(m.penalty?'<div>הופחתו בביטול מאוחר <b>'+esc(m.penalty)+'</b></div>':'')+'<div>יתרה זמינה <b>'+esc(m.remaining)+'</b></div><div>יתרת מתנות <b>'+esc(m.giftRemaining||0)+'</b></div><div>מועד חידוש <b>'+esc(displayDate(m.renewalDate))+'</b></div></section>'+btn('עדכון שם באנגלית על הכרטיס','serverCardName'));
        if(serverUser && !serverLoading && !serverError&&m.benefitsAvailable)void renderMemberCode(main.querySelector('#serverQRBox'),serverUser.userId);
        else{const box=main.querySelector('#serverQRBox');if(box)box.textContent='קוד המימוש אינו זמין כרגע. בדוק את מצב המנוי באזור האישי.';}
        const history=document.createElement('section');history.className='panel member-history';
        const title=document.createElement('h2');title.textContent='היסטוריית מימושים';history.append(title);
        const labels={redeem:'מימוש תספורת',giftRedeem:'מימוש תספורת במתנה',extraRedeem:'מימוש חריג',restored:'החזרת תספורת',deducted:'הפחתה עקב ביטול מאוחר'};
        for(const item of (m.redemptionHistory||[])){
          const line=document.createElement('div');line.className='history-line';
          const text=document.createElement('div'),name=document.createElement('strong'),date=document.createElement('small');
          name.textContent=labels[item.action]||'עדכון יתרה';date.textContent=new Date(item.at).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'});
          text.append(name,date);line.append(text);
          if(typeof item.remaining==='number'){const balance=document.createElement('span');balance.textContent='יתרה '+item.remaining;line.append(balance);}
          history.append(line);
        }
        if(!m.redemptionHistory?.length){const empty=document.createElement('p');empty.textContent='עדיין לא בוצעו מימושים.';history.append(empty);}
        main.append(history);
      }else main.insertAdjacentHTML('beforeend','<section class="panel join-card"><h2>אין חברות פעילה</h2><p>קוד מימוש זמין לאחר הצטרפות למסלול.</p>'+btn('למסלולי החברות','navמנויים')+'</section>');
      if(!activeFlex)main.insertAdjacentHTML('beforeend',btn('רענון נתוני החשבון','serverRefresh'));
    }else if(page==='מנויים'){
      main.querySelectorAll('.member').forEach((el,i)=>{
        if(activeFlex){el.classList.remove('selected');const b=el.querySelector('button');b.disabled=true;b.textContent='זמין לאחר סיום FLEX';return;}
        const current=m?.status!=='inactive'&&m?.tier===plans[i][0];el.classList.toggle('selected',current);
        el.querySelector('button').textContent=current?'המסלול הנוכחי':!m||m.status==='inactive'?'בחירת '+plans[i][0]:'בדיקת מעבר ל־'+plans[i][0];
        el.querySelector('button').dataset.action='serverTier'+i;
        el.querySelectorAll('p').forEach(p=>{if(p.textContent==='מתוכנן לחידוש הבא')p.remove();});
        if(m?.pendingTier===plans[i][0])el.insertAdjacentHTML('beforeend','<p>מתוכנן לחידוש הבא</p>');
      });
      if(serverAccess?.allowed && !serverError){if(activeFlex){const current=document.createElement('div');flexCard(current,flexSummary,flexOptions());main.querySelector('.member')?.before(current);const title=main.querySelector('h1');if(title)title.textContent='מסלולי החברות';}else{planActions(main,main.querySelectorAll('.member'),m,serverUser.userId,serverPrices,refreshAccount,!serverAccess.owner);renderRecommendation(main);}}
      for(const notice of serverContent?.priceNotices||[]){
        const p=document.createElement('p');p.className='panel';p.textContent='הודעת מחיר לבדיקה · תחולה מתוכננת '+new Date(notice.effectiveAt).toLocaleDateString('he-IL')+' · BASIC '+notice.basic+' ₪ · PLUS '+notice.plus+' ₪ · VIP '+notice.vip+' ₪ · זקן '+notice.beard+' ₪. ללא שינוי חיוב.';main.append(p);
      }
    }else if(page==='פרופיל'){
      main.innerHTML='<small>PRIVATE MEMBERS CLUB</small><h1>האזור האישי.</h1><section class="panel profile-summary"><h2>'+esc(serverProfile?.alias||'חשבון בדיקה')+'</h2><p>'+esc(flexSummary&&!flexSummary.closed?'FLEX '+flexSummary.size+' · חבר מועדון':m?.status==='active'?m.tier+' · חבר מועדון':m?billingLabel(m.status):'ללא מנוי')+'</p><p>השתתפות: '+(serverAccess?.owner?'חשבון מנהל':serverAccess?.endAt?'עד '+esc(new Date(serverAccess.endAt).toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem'})):'חשבון בדיקה')+'</p></section><section class="panel profile-editor" id="profileEditor"><h2>פרטי החשבון</h2><p>השתמש בפרטי בדיקה פיקטיביים בלבד.</p><label>כינוי בדיקה<input id="serverAlias" maxlength="45" autocomplete="off" dir="ltr" value="'+esc(serverProfile?.alias||'TEST-Member')+'"></label><label>שם על הכרטיס באנגלית (רשות)<input id="serverProfileCardName" maxlength="60" dir="ltr" autocomplete="off" value="'+esc(onboardingState?.profile?.cardNameEnglish??serverProfile?.cardNameEnglish??'')+'"></label><label><input id="serverMarketing" type="checkbox" '+(serverProfile?.marketingOptIn?'checked':'')+'> הסכמה שיווקית בהדמיה (רשות)</label>'+btn('שמירת פרטי החשבון','serverProfileSave')+'<p id="profileFeedback" role="status"></p></section>'+btn('התנתקות','serverLogout');
      if(serverUser && !serverError){
        const activeFlex=flexSummary&&!flexSummary.closed;
        if(activeFlex)flexCard(main,flexSummary,{name:flexMemberName(),bookingURL,renderCode:renderMemberCode,userId:serverUser.userId,api,refresh:refreshAccount,page:'פרופיל'});
        else if(flexSummary?.closed){closedFlexNotice(main,flexSummary,!m||m.status==='inactive');if(serverAccess?.allowed&&!serverAccess.owner){const box=document.createElement('section');box.className='panel';const title=document.createElement('h2');title.textContent='התראות · בדיקת מיתוג';const enable=document.createElement('button');enable.type='button';enable.textContent='הפעלת התראות בדיקה במכשיר זה';const status=document.createElement('p');status.setAttribute('role','status');const expectedUserId=serverUser.userId;const requireAccount=async()=>{if(!box.isConnected||(await auth.getUser())?.userId!==expectedUserId||!box.isConnected||serverUser?.userId!==expectedUserId)throw Error('Account changed');};enable.onclick=async()=>{if(!box.isConnected||showNotificationInstallGuide())return;enable.disabled=true;try{const permission=requestIOSNotificationPermission();if(permission&&await permission!=='granted')throw Error('Permission not granted');await requireAccount();const r=await notifications.subscribe();if(!r?.ok)throw Error('subscribe');await requireAccount();const {data}=await api.post('/api/flex/notices/preference',{enabled:true,expectedUserId});await requireAccount();if(data.mode!=='test'||data.enabled!==true)throw Error('Not verified');status.textContent='העדפה נשמרה. ניתן לשלוח התראת בדיקה מהמנהל.';}catch{status.textContent='הרשאת ההתראות לא אומתה. יש לפתוח מהאייקון במסך הבית ולאשר התראות.';}finally{enable.disabled=false;}};box.append(title,enable,status);main.append(box);}}
        if(!activeFlex||m)accountActions(main,m,serverUser.userId,refreshAccount,!!activeFlex,!serverAccess.owner,activeFlex?'היסטוריית המנוי הרגיל והתשלומים':'המנוי והתשלומים שלי');
      }
      if(onboardingState?.complete)mountOnboarding(main,{api,user:serverUser,mode:'test',state:onboardingState,refresh:refreshAccount,editing:true});
      if(onboardingState?.consent)mountAcceptedDocuments(main,onboardingState);else renderPilotDocuments(main);
      if(serverUser&&serverAccess?.allowed&&!serverAccess.owner&&!serverError&&onboardingState?.complete)mountCommercialRehearsalClient(main,api,serverUser);
      const business=serverContent?.settings;
      if(business){
        const details=document.createElement('div');details.className='panel';
        for(const [label,value] of [['שם העסק',business.name],['כתובת',business.address],['שעות פעילות',business.hours],['שעות מענה',business.supportHours],['טלפון',business.phone],['וואטסאפ',business.whatsapp]]){
          const p=document.createElement('p');p.textContent=label+': '+String(value||'');details.append(p);
        }main.append(details);
      }
      if(serverContent?.services){const catalog=document.createElement('section');catalog.className='panel';const title=document.createElement('h2');title.textContent='מחירון שירותים';catalog.append(title);for(const [k,label] of [['haircut','תספורת'],['soldier','תספורת חייל'],['scissors','תספורת מספריים'],['beardService','זקן'],['haircutBeard','תספורת וזקן']]){const value=serverContent.services[k];if(Number.isFinite(value)&&value>0){const row=document.createElement('p');row.textContent=label+' · '+value+' ₪';catalog.append(row);}}main.append(catalog);}
      main.insertAdjacentHTML('beforeend',btn('הצגת הטבות אישיות','serverBenefits')+'<div id="serverBenefitsBox"></div>');
      if(serverUser&&serverAccess?.allowed&&!serverLoading&&!serverError){
        const box=document.createElement('section');box.className='panel';const title=document.createElement('h2');title.textContent='צירוף חבר';box.id='ff-referral';
        const info=document.createElement('p');info.textContent='אפשר לצרף חברים ללא הגבלה. זיכוי חד־פעמי של 30 ₪ על החבר הראשון שרכש מנוי או FLEX בתשלום מאומת. אין זיכוי על חברים נוספים. יתרה שלא נוצלה נשמרת.';
        const result=document.createElement('p');result.setAttribute('role','status');result.textContent='טוען זיכויים…';box.append(title,info,result);main.append(box);
        const userId=serverUser.userId;
        const draw=state=>{
          if(!box.isConnected||serverUser?.userId!==userId)return;
          if(state?.mode!=='test'||state.lifetimeCap!==30||!Number.isFinite(state.balance)||typeof state.lifetimeRewarded!=='boolean')throw Error('Unverified referral');
          result.textContent='יתרת זיכוי: '+state.balance+' ₪ · '+(state.lifetimeRewarded?'ההטבה החד־פעמית כבר הוענקה':'זכאות להטבה חד־פעמית של 30 ₪');
          box.querySelectorAll('.referral-control').forEach(n=>n.remove());
          if(state.code){
            const input=document.createElement('input');input.value=state.code;input.readOnly=true;input.dir='ltr';input.className='referral-control';input.setAttribute('aria-label','קוד החבר שלי');box.append(input);
            const copy=document.createElement('button');copy.className='referral-control';copy.textContent='העתקת קוד חבר';copy.onclick=async()=>{try{await navigator.clipboard.writeText(state.code);copy.textContent='הקוד הועתק';}catch{input.select();result.textContent='בחר והעתק את הקוד ידנית.';}};box.append(copy);
          }else if(m?.benefitsAvailable||activeFlex){
            const create=document.createElement('button');create.className='referral-control';create.textContent='יצירת קוד חבר אישי';
            const candidate=newRequestId();
            create.onclick=async()=>{if(create.disabled)return;create.disabled=true;refresh.disabled=true;result.textContent='יוצר קוד חבר…';try{const {data}=await api.post('/api/referrals/code',{code:candidate});draw(data);}catch{result.textContent='יצירת הקוד לא אומתה. לחץ על רענון יתרת זיכוי לפני ניסיון נוסף.';}finally{create.disabled=false;refresh.disabled=false;}};box.append(create);
          }else{const note=document.createElement('p');note.className='referral-control';note.textContent='קוד אישי זמין לחברי מועדון פעילים.';box.append(note);}
        };
        const refresh=document.createElement('button');refresh.textContent='רענון יתרת זיכוי';
        async function loadReferral(){
          if(refresh.disabled)return;refresh.disabled=true;result.textContent='טוען זיכויים…';
          try{const {data}=await withDeadline(()=>api.get('/api/referrals/me'),10000);draw(data);}
          catch{if(box.isConnected)result.textContent='טעינת הזיכוי לא אומתה. אפשר ללחוץ על רענון יתרת זיכוי.';}
          finally{refresh.disabled=false;}
        }
        refresh.onclick=()=>void loadReferral();box.append(refresh);void loadReferral();
      }
      const pref=serverPreferences||{};
      main.insertAdjacentHTML('beforeend','<div class="panel"><h2>העדפות אישיות</h2><label>תדירות<select id="serverFreq">'+[7,14,21,30].map(n=>'<option value="'+n+'" '+(Number(pref.frequency||21)===n?'selected':'')+'>'+n+' ימים</option>').join('')+'</select></label><label>ערוץ עדכונים<select id="serverChannel">'+[['none','ללא'],['wallet','Wallet'],['whatsapp','וואטסאפ'],['both','שניהם']].map(([v,l])=>'<option value="'+v+'" '+((pref.channel||'none')===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label><label><input type="checkbox" id="serverNear" '+(pref.nearby?'checked':'')+'> עדכוני קרבה</label><label><input type="checkbox" id="serverVac" '+(pref.vacancy?'checked':'')+'> עדכוני מקום פנוי</label>'+btn('שמירת העדפות','serverPrefsSave')+'</div>');
      main.insertAdjacentHTML('beforeend','<div class="panel"><h2>בקשות ופרטיות</h2><select id="serverRequestKind"><option value="access">עיון במידע</option><option value="correct">תיקון מידע</option><option value="delete">מחיקת מידע</option></select><label>הערה פיקטיבית בלבד<textarea id="serverRequestReason" maxlength="1000"></textarea></label>'+btn('שליחת בקשה','serverRequest')+'<label>מזהה בקשה<input id="serverRequestId"></label>'+btn('בדיקת סטטוס','serverRequestStatus')+'<p>בקשות פרטיות לחשבון הבדיקה.</p></div><div class="panel"><h2>משוב ודיווח תקלה</h2><select id="serverFeedbackKind"><option value="feedback">משוב</option><option value="bug">תקלה</option></select><label>דירוג משוב<select id="serverRating">'+[1,2,3,4,5].map(n=>'<option>'+n+'</option>').join('')+'</select></label><label>תיאור ללא מידע אישי<textarea id="serverFeedbackText" maxlength="2000"></textarea></label>'+btn('שליחת דיווח','serverFeedback')+'</div>');
      main.insertAdjacentHTML('beforeend','<section class="panel"><h2>בקשות הפרטיות שלי</h2><p>סטטוס טיפול בלבד. בדיקת מנהל אינה מעידה על ביצוע מחיקה או מסירת מידע.</p><div id="privacyHistory" aria-live="polite">טוען בקשות…</div>'+btn('רענון בקשות פרטיות','serverPrivacyReload')+'<button id="privacyMore" data-action="serverPrivacyMore" hidden>בקשות נוספות</button></section>');
      if(serverUser&&serverAccess?.allowed&&!serverLoading&&!serverError)void loadPrivacyHistory().catch(()=>{const box=main.querySelector('#privacyHistory');if(box)box.textContent='לא ניתן לטעון כרגע. אפשר לרענן.';});
    }else if(page==='תורים'){
      main.innerHTML='<h1>התור הבא שלך.</h1><a class="gold" href="'+bookingURL+'" target="_blank" rel="noopener">קבע את התור שלך</a><p>Calmark הוא היומן הקובע. בקשות ותורים קבועים מטופלים ידנית מול הספר; אין סנכרון חי או זמינות מאומתת באפליקציה.</p>';
      if(activeFlex)main.insertAdjacentHTML('beforeend','<section class="panel"><h2>תכנון תורי FLEX</h2><p>מומלץ לקבוע מראש סדרת תורים בהתאם ליתרה וליעד שלך: '+esc(displayDate(flexSummary.goal))+' · יתרה '+esc(flexSummary.remaining)+'.</p></section>');
      main.insertAdjacentHTML('beforeend','<div class="panel"><h2>בקשה לתור קבוע</h2><label>תאריך ושעת תחילת התורים הקבועים<input type="datetime-local" id="serverFirst" required></label><label>תדירות<select id="serverWeeks">'+[1,2,3,4].map(n=>'<option value="'+n+'">'+frequencyLabel(n)+'</option>').join('')+'</select></label>'+btn('שליחת בקשה לאישור','serverFixed')+'<p id="fixedRequestFeedback" role="status" aria-live="polite"></p><p>בקשת בדיקה בלבד; אינה שומרת מקום ביומן.</p></div>');
      main.insertAdjacentHTML('beforeend','<div class="panel"><h2>שינוי או ביטול תור</h2><label>מועד התור<input id="serverAppointmentAt" type="datetime-local"></label><select id="serverAppointmentAction"><option value="cancel">ביטול</option><option value="reschedule">שינוי</option></select><label>מועד חלופי (לשינוי בלבד)<input id="serverProposedAt" type="datetime-local"></label>'+btn('שליחת בקשה לאימות','serverAppointmentChange')+'<p id="changeRequestFeedback" role="status" aria-live="polite"></p><p>אין שינוי ביומן עד אימות מול המספרה.</p></div>');
      main.insertAdjacentHTML('beforeend','<section class="panel"><h2>מעקב אחר בקשות</h2><label>סוג בקשה<select id="serverAppointmentKind"><option value="fixed">תור קבוע</option><option value="change">שינוי או ביטול</option></select></label><label>אסמכתא<input id="serverAppointmentRef" dir="ltr" autocomplete="off"></label>'+btn('בדיקת מצב בקשה','serverAppointmentStatus')+'<p id="serverAppointmentResult" role="status">העתק אסמכתא כדי לבדוק את ההחלטה גם ממכשיר אחר.</p></section>');
      main.insertAdjacentHTML('afterbegin','<section class="panel"><h2>הבקשות שלי</h2><p>בקשות שנשמרו במועדון, לא תורים שאושרו ביומן Calmark.</p><div id="serverAppointmentHistory" aria-live="polite">טוען בקשות…</div>'+btn('רענון בקשות','serverAppointmentReload')+'<button id="serverAppointmentMore" data-action="serverAppointmentMore" hidden>בקשות נוספות</button></section>');
      if(serverUser&&serverAccess?.allowed&&!serverLoading&&!serverError)void loadAppointmentHistory().catch(()=>{const box=main.querySelector('#serverAppointmentHistory');if(box)box.textContent='לא ניתן לטעון כרגע. אפשר לרענן.';});
      const kindSelect=main.querySelector('#serverAppointmentKind'),refInput=main.querySelector('#serverAppointmentRef');
      const fillRef=()=>{try{const key=requestKey(serverUser.userId,kindSelect.value);const pending=JSON.parse(sessionStorage.getItem(key+':pending')||'null');refInput.value=pending?.requestId||sessionStorage.getItem(key+':last')||'';}catch{refInput.value='';}};
      kindSelect.onchange=fillRef;
      if(serverUser)fillRef();
    }
    if(serverLoading||serverError){
      main.replaceChildren();
      const feedback=document.createElement('p');feedback.setAttribute('role','status');feedback.textContent=serverLoading?'טוען את נתוני החשבון המאומתים…':'לא הצלחנו לאמת את נתוני החשבון. לא ניתן לבצע פעולות עד לרענון.';main.append(feedback);
      if(serverError){
        main.insertAdjacentHTML('beforeend',btn(ownerWorkspaceNeedsReload?'פתיחת מסמך ניהול מחדש':'ניסיון טעינה חוזר','serverRefresh')+btn('התנתקות','serverLogout'));
        const retryLink=document.createElement('a');retryLink.href=modeLink(location.pathname,documentMode);retryLink.className='gold';retryLink.textContent='פתיחה מחדש של הממשק';main.append(retryLink);
        if(documentMode==='owner'){const client=document.createElement('a');client.href=modeLink(location.pathname,'client');client.className='gold';client.textContent='חזרה לממשק לקוח';main.append(client);}
        mountModeDiagnostics(main);
      }
      if(serverLoading){const retry=document.createElement('button');retry.type='button';retry.textContent='אם הטעינה נתקעה – רענון מלא';retry.onclick=()=>location.reload();main.append(retry);}
    }
    if(!main.querySelector('#status'))main.insertAdjacentHTML('beforeend','<p id="status" role="status"></p>');
  }
  if(admin){
    root.querySelector('aside').textContent='ניהול שרת ניסיוני בלבד';
    const main=root.querySelector('main');
    if(serverLoading){
      main.innerHTML='<h1>ניהול המועדון</h1><p role="status">מאמת הרשאת מנהל מול השרת…</p>'+btn('טעינה מחדש','reloadPage');
    }else renderOwnerHome(main,api,!serverError&&!!serverAccess?.owner);
  }
  const management=document.querySelector('#server-management');
  if(management){management.hidden=!(admin && serverAccess?.owner) || serverLoading || serverError;syncOwnerWorkspace(management);}
  const main=root.querySelector('main');
  if(serverAuthRequired){
    if(page==='מנויים') main.innerHTML=planCatalog();
    else {
      const signInHint = {
        'תורים': 'כדי לראות את הבקשות והתורים שלך, יש להיכנס לחשבון.',
        'כרטיס': 'כדי לראות את כרטיס החבר האישי שלך, יש להיכנס לחשבון.',
        'פרופיל': 'כדי לראות את פרטי הפרופיל שלך, יש להיכנס לחשבון.'
      };
      main.innerHTML = '<h1>כניסה לחשבון המועדון</h1><p>' +
        (signInHint[page] || 'הכניסה לפיילוט באמצעות קישור אישי למייל.') + '</p>';
    }
    const privacyIntro=document.createElement('details');privacyIntro.className='panel';privacyIntro.dir='rtl';const privacyTitle=document.createElement('summary');privacyTitle.textContent='מידע על פרטיות לפני התחברות';const privacyText=document.createElement('p');privacyText.textContent='ההתחברות משתמשת במייל ובמזהה חשבון לצורך זיהוי ואבטחה. מסירת המידע היא בחירה; בלעדיה אין גישה לחשבון. המועדון מופעל על ידי יהונתן פרבר. המידע מעובד בתשתית AppDeploy ובספקי ההתחברות, ועשוי להישמר בארצות הברית. אפשר לפנות למפעיל לעיון ולתיקון מידע. יהונתן פרבר | עוסק מורשה 214798431 | ירמיהו 26, תל אביב | טלפון 0547316065 | דוא״ל farberjonathan1310@gmail.com. בסביבת הבדיקה אין להזין פרטי לקוחות אמיתיים. מסמכי המועדון זמינים בקישורים שלהלן.';const privacyPhone=document.createElement('a');privacyPhone.href='tel:0547316065';privacyPhone.textContent='התקשר למפעיל';const privacyMail=document.createElement('a');privacyMail.href='mailto:farberjonathan1310@gmail.com';privacyMail.textContent='שלח מייל למפעיל';const privacyLinks=document.createElement('p');privacyLinks.append(privacyPhone,document.createTextNode(' · '),privacyMail);privacyIntro.append(privacyTitle,privacyText,privacyLinks);main.append(privacyIntro);
    const legalLinks=document.createElement('p');
    for(const [url,label] of [['/club-terms.html','תנאי שימוש'],['/club-privacy.html','מדיניות פרטיות']]){
      const link=document.createElement('a');link.href=url;link.textContent=label;
      if(legalLinks.childNodes.length)legalLinks.append(' · ');
      legalLinks.append(link);
    }
    privacyIntro.append(legalLinks);
    if(authSessionExpired)main.insertAdjacentHTML('beforeend','<p role="status">ההתחברות פגה. יש להיכנס מחדש לחשבון באמצעות המייל. לא בוצעה פעולה במנוי או בתשלום.</p>');
    main.insertAdjacentHTML('beforeend',btn(authSessionExpired?'כניסה מחדש באמצעות המייל':'כניסה לחשבון באמצעות המייל','serverSignIn')+'<p id="status" role="status"></p>');
  } else if(serverUser && !serverLoading && !serverError && !serverAccess?.allowed){
    const expired=serverAccess?.endAt && Date.parse(serverAccess.endAt)<=Date.now();
    main.innerHTML=(page==='מנויים'?planCatalog():'')+
      '<section class="panel"><h2>'+(expired?'תקופת הפיילוט הסתיימה':serverAccess?.suspended?'הגישה לפיילוט מושהית':'החשבון ממתין לצירוף לפיילוט')+'</h2>'+
      '<p>אפשר למסור ליהונתן את מזהה החשבון כדי לבדוק את ההשתתפות.</p><code dir="ltr">'+esc(serverUser.userId)+'</code></section>'+
      btn('בדיקת מצב ההשתתפות','serverRefresh')+btn('התנתקות','serverLogout')+'<p id="status" role="status"></p>';
    if(page==='פרופיל' && serverSummary) accountActions(main,serverSummary,serverUser.userId,refreshAccount,true);
  }
  if(!admin&&serverUser&&!serverLoading&&!serverError&&!paidAccess?.released){
    if(flexSummary&&!flexSummary.closed&&page==='פרופיל'){
      // Preserve the regular profile and its editable account, privacy and feedback controls.
      // Outside the pilot, retain only the original restricted view and FLEX service controls.
      if(!main.querySelector('#flexProfile'))flexCard(main,flexSummary,{name:flexMemberName(),bookingURL,renderCode:renderMemberCode,userId:serverUser.userId,api,refresh:refreshAccount,page});
    }else if(flexSummary&&!flexSummary.closed&&!serverAccess?.allowed&&!serverAccess?.suspended){
      // Keep service access after the pilot without re-enabling restricted pilot controls.
      if(['בית','כרטיס','מנויים'].includes(page))flexCard(main,flexSummary,{name:flexMemberName(),bookingURL,renderCode:renderMemberCode,userId:serverUser.userId,api,refresh:refreshAccount,page});
      if(page==='תורים'){const link=document.createElement('a');link.className='gold';link.href=bookingURL;link.target='_blank';link.rel='noopener';link.textContent='קביעת תור ב-Calmark';main.append(link);}
    }else if(page==='מנויים'&&serverAccess?.allowed){
      const activeFlex=!!(flexSummary&&!flexSummary.closed);
      flexCatalog(main,!!serverSummary&&serverSummary.status!=='inactive',api,activeFlex);
      mountProductComparison(main,activeFlex);
    }
  }
  if(!admin&&serverUser&&serverAccess?.allowed&&!serverLoading&&!serverError&&['בית','פרופיל'].includes(page))mountInstallGuide(main,{prominent:true});
  if(!admin&&!serverLoading&&!serverError&&page==='כרטיס'){
    const card=main.querySelector('.personal-member');
    if(card){
      const front=document.createElement('div');front.className='ff-card-front';
      while(card.firstChild)front.append(card.firstChild);
      const back=document.createElement('div');back.className='ff-card-back';
      const title=document.createElement('strong');title.textContent='FARBER FAMILY';
      const subtitle=document.createElement('small');subtitle.textContent='PRIVATE MEMBERS CLUB';
      const info=document.createElement('span');info.textContent='הקוד האישי נמצא מתחת לכרטיס';
      back.append(title,subtitle,info);
      card.append(front,back);card.classList.add('ff-flip-card');
      card.tabIndex=0;card.setAttribute('role','button');card.setAttribute('aria-label','היפוך כרטיס החבר');card.setAttribute('aria-pressed','false');
      const flip=()=>{const on=card.classList.toggle('ff-flipped');card.setAttribute('aria-pressed',String(on));front.setAttribute('aria-hidden',String(on));back.setAttribute('aria-hidden',String(!on));};
      back.setAttribute('aria-hidden','true');card.addEventListener('click',flip);
      card.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();flip();}});
    }
  }
  if(!admin&&!paidAccess?.released&&serverUser&&serverAccess?.owner===false&&!serverLoading&&!serverError&&(page==='פרופיל'||!serverAccess.allowed)){
    const id=serverUser.userId;
    mountAccessDiagnostic(main,api,()=>serverUser?.userId===id&&serverAccess?.owner===false&&!serverLoading&&!serverError);
  }
}

root.addEventListener('click', e => {
  const modeAnchor=e.target.closest('a[data-mode]');
  if(modeAnchor){
    if(modeAnchor.getAttribute('aria-current')==='page'){e.preventDefault();return;}
    const pendingEditor=document.querySelector('#owner-content-editor[data-unsaved="true"]');
    const activeStatus=root.querySelector('.ff-switch-status');
    if(customerActionBusy()){e.preventDefault();if(activeStatus)activeStatus.textContent='פעולה מתבצעת. יש להמתין לתוצאה לפני מעבר.';return;}
    if(pendingEditor&&!confirm('יש עריכה שלא נשמרה או שמירה שלא אומתה. לעבור בכל זאת?')){e.preventDefault();return;}
    modeTrace('switch-link');
    window.dispatchEvent(new Event('ff-close-member-code'));
    // Native browser navigation; the old document cannot block the new one.
    return;
  }
  const target=e.target.closest('button');
  const a=target?.dataset.action;
  if(!a||target.disabled)return;
  if(a==='reloadPage'){location.reload();return;}
  if(customerActionBusy()){
    const status=root.querySelector('.ff-switch-status')||root.querySelector('#status');if(status)status.textContent='פעולה מתבצעת. אין לבצע אותה שוב; לאחר קבלת התוצאה אפשר לעבור מסך.';
    return;
  }
  if(a==='serverRefresh'){
    if(ownerWorkspaceNeedsReload){location.reload();return;}
    accountRetryUsed=false;void refreshAccount();return;
  }
  if(a==='admin'||a==='client'){
    if(a==='admin'&&!serverAccess?.owner)return;
    modeTrace('switch-link');
    location.assign(modeLink(location.pathname,a==='admin'?'owner':'client'));
    return;
  }
  if(admin&&serverAccess?.owner&&!serverLoading&&!serverError){
    if(a==='ownerHome'){
      if(!openOwnerSection('home'))window.scrollTo({top:0,behavior:'auto'});return;
    }
    if(a==='ownerCamera'||a.startsWith('ownerSection:')){
      const key=a==='ownerCamera'?'scan':a.slice('ownerSection:'.length);
      if(!openOwnerSection(key)){const status=root.querySelector('#status');if(status)status.textContent='כלי הניהול עדיין נטענים. נסה שוב.';return;}
      if(a==='ownerCamera'||key==='scan')document.getElementById('owner-camera-start')?.click();
      return;
    }
  }
  if(a.startsWith('server')){
    const done=beginCustomerAction(target);if(!done)return;
    const actionPage=page,actionUser=serverUser?.userId;
    (async()=>{
      if(a==='serverRefresh'){await refreshAccount();return;}
      if(a==='serverSignIn'){if(authSessionExpired)await auth.signOut();await auth.signInWithRedirect();return;}
      if(!serverUser&&a!=='serverLogout')return;
      if(a==='serverLogout'){await auth.signOut();location.reload();return;}
      if(a==='serverCardName'){
        page='פרופיל';render();const editor=root.querySelector('#profileEditor');editor?.scrollIntoView({block:'start'});root.querySelector('#serverProfileCardName')?.focus();return;
      }
      if(a==='serverPrefsSave'){
        await api.post('/api/profile/preferences',{frequency:Number(root.querySelector('#serverFreq').value),channel:root.querySelector('#serverChannel').value,nearby:root.querySelector('#serverNear').checked,vacancy:root.querySelector('#serverVac').checked});
        await refreshAccount();root.querySelector('#status').textContent='העדפות נשמרו בבדיקה';return;
      }
      if(a==='serverFixed'){
        const value=root.querySelector('#serverFirst').value;if(!value)throw Error('יש לבחור מועד ראשון');
        const data=await sendAppointment('fixed',{weeks:Number(root.querySelector('#serverWeeks').value),firstAt:new Date(value).toISOString()});
        showAppointmentStatus('fixed',data.id,data.status);
        const feedback=root.querySelector('#fixedRequestFeedback');if(feedback)feedback.textContent=data.duplicate?'בקשה זהה כבר קיימת; מוצגת האסמכתא המקורית':'✓ הבקשה נשמרה וממתינה לאישור; לא שוריין תור';
        try{await loadAppointmentHistory();}catch{if(feedback?.isConnected)feedback.textContent='הבקשה נשמרה. לא ניתן לרענן היסטוריה כרגע.';}return;
      }
      if(a==='serverRequest'){
        const kind=root.querySelector('#serverRequestKind').value,reason=root.querySelector('#serverRequestReason').value;
        if(!confirm('לשלוח בקשת בדיקה בלבד?'))return;
        const key='ff:privacy:'+serverUser.userId,signature=JSON.stringify({kind,reason});
        const saved=JSON.parse(sessionStorage.getItem(key)||'null');
        const requestId=saved?.signature===signature?saved.requestId:newRequestId();
        sessionStorage.setItem(key,JSON.stringify({signature,requestId}));
        const {data}=await api.post('/api/customer-requests',{requestId,kind,reason});
        sessionStorage.removeItem(key);
        const ref=root.querySelector('#serverRequestId');if(ref)ref.value=data.id;
        const feedback=root.querySelector('#status');if(feedback)feedback.textContent='בקשה נשמרה: '+data.id;
        const input=root.querySelector('#serverRequestReason');if(input)input.value='';
        await loadPrivacyHistory().catch(()=>{});return;
      }
      if(a==='serverPrivacyReload'||a==='serverPrivacyMore'){await loadPrivacyHistory(a==='serverPrivacyReload');return;}
      if(a==='serverRequestStatus'){
        const id=root.querySelector('#serverRequestId').value.trim();if(!id)throw Error('יש להזין אסמכתא');
        const {data}=await api.get('/api/customer-requests/'+encodeURIComponent(id));
        root.querySelector('#status').textContent='מצב בקשה: '+(privacyStates[data.status]||billingLabel(data.status))+(data.proposedAmount!=null?' · סכום מוצע: '+data.proposedAmount+' ₪':'');return;
      }
      if(a==='serverFeedback'){
        const kind=root.querySelector('#serverFeedbackKind').value,message=root.querySelector('#serverFeedbackText').value.trim();
        if(!message)throw Error('יש להזין תיאור לפני השליחה');
        const fields={kind,message,...(kind==='feedback'?{rating:Number(root.querySelector('#serverRating').value)}:{})};
        const key='ff:feedback:'+serverUser.userId,signature=JSON.stringify(fields);
        let saved;try{saved=JSON.parse(sessionStorage.getItem(key)||'null');}catch{}
        const requestId=saved?.signature===signature?saved.requestId:newRequestId();
        sessionStorage.setItem(key,JSON.stringify({signature,requestId}));
        const {data}=await api.post('/api/pilot/feedback',{requestId,...fields});
        sessionStorage.removeItem(key);
        const input=root.querySelector('#serverFeedbackText');if(input)input.value='';
        const status=root.querySelector('#status');if(status)status.textContent='הדיווח נשמר · אסמכתא '+data.id;return;
      }
      if(a==='serverAppointmentChange'){
        const action=root.querySelector('#serverAppointmentAction').value,at=root.querySelector('#serverAppointmentAt').value,proposed=root.querySelector('#serverProposedAt').value;
        if(!at||(action==='reschedule'&&!proposed))throw Error('יש לבחור את מועד התור ואת המועד החלופי אם נדרש');
        const data=await sendAppointment('change',{action,appointmentAt:new Date(at).toISOString(),...(action==='reschedule'?{proposedAt:new Date(proposed).toISOString()}:{})});
        showAppointmentStatus('change',data.id,data.status);
        const feedback=root.querySelector('#changeRequestFeedback');if(feedback)feedback.textContent=data.duplicate?'בקשה זהה כבר קיימת; מוצגת האסמכתא המקורית':'✓ הבקשה נשמרה; היומן לא השתנה';
        try{await loadAppointmentHistory();}catch{if(feedback?.isConnected)feedback.textContent='הבקשה נשמרה. לא ניתן לרענן היסטוריה כרגע.';}return;
      }
      if(a==='serverAppointmentReload'||a==='serverAppointmentMore'){await loadAppointmentHistory(a==='serverAppointmentReload');return;}
      if(a==='serverAppointmentStatus'){
        const kind=root.querySelector('#serverAppointmentKind').value,id=root.querySelector('#serverAppointmentRef').value.trim();
        if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))throw Error('יש להזין אסמכתא תקינה');
        const {data}=await api.get('/api/appointment-requests/'+kind+'/'+encodeURIComponent(id));
        const key=requestKey(serverUser.userId,kind);
        const pending=JSON.parse(sessionStorage.getItem(key+':pending')||'null');
        if(pending?.requestId===id&&typeof data?.status==='string'){
          sessionStorage.setItem(key+':last',id);
          sessionStorage.removeItem(key+':pending');
        }
        showAppointmentStatus(kind,id,data.status);return;
      }
      if(a==='serverBenefits'){
        const {data}=await api.get('/api/membership/test-benefits');
        const box=root.querySelector('#serverBenefitsBox');box.replaceChildren();
        for(const b of data.items||[]){if(b.type==='gift')continue;const p=document.createElement('p');p.textContent=(b.type==='recurring'?'הנחה קבועה':'הנחה חד פעמית')+' · '+b.value+' ₪ · בדיקה בלבד';box.append(p);}
        if(!box.children.length)box.textContent='אין הנחות אישיות פעילות בבדיקה';return;
      }
      if(a==='serverProfileSave'){
        const alias=root.querySelector('#serverAlias').value.trim(),name=root.querySelector('#serverProfileCardName').value.trim().replace(/\s+/g,' ');
        const feedback=root.querySelector('#profileFeedback');
        if(!/^TEST-[A-Za-z0-9 -]{1,40}$/.test(alias)){feedback.textContent='כינוי הבדיקה חייב להתחיל ב-TEST- ולהכיל אותיות באנגלית או מספרים.';return;}
        if(name&&(!/^[A-Za-z][A-Za-z .'-]{0,59}$/.test(name)||!/[A-Za-z] [A-Za-z]/.test(name))){feedback.textContent='יש להזין שם פרטי ומשפחה באנגלית או להשאיר ריק.';return;}
        try{await api.post('/api/profile/me',{alias,cardNameEnglish:name,marketingOptIn:root.querySelector('#serverMarketing').checked,expectedRevision:serverProfile?.revision??-1});}
        catch(err){feedback.textContent=err?.response?.data?.error||'שמירת הפרופיל לא אומתה. יש לרענן.';return;}
        await refreshAccount();const next=root.querySelector('#profileFeedback');if(next)next.textContent='פרטי החשבון נשמרו בהצלחה.';return;
      }
      if(a.startsWith('serverTier')){
        await refreshAccount();
        const status=root.querySelector('#status');
        if(status)status.textContent='יש לבחור את המסלול מחדש במסך המעודכן.';
      }
    })().catch(err=>{if(page===actionPage&&(!actionUser||!serverUser||serverUser.userId===actionUser)){const status=root.querySelector('#status');if(status)status.textContent=uiError(err);}}).finally(done);
    return;
  }
  if((a==='ffBenefits'||a==='ffReferral')&&serverAccess?.allowed){
    admin=false;page='פרופיל';
    void refreshAccount().then(()=>{
      if(page!=='פרופיל'||admin)return;
      const dest=root.querySelector(a==='ffBenefits'?'[data-action="serverBenefits"]':'#ff-referral');
      if(dest){dest.scrollIntoView({block:'start',behavior:'auto'});if(a==='ffBenefits')dest.click();}
    });
    return;
  }
  if(a==='booking'&&(serverAccess?.allowed||paidAccess?.allowed||trialSession)){if(!trialSession)window.location.assign(bookingURL);return;}
  if((a==='ffBenefits'||a==='ffReferral')&&paidPresentation()){page='פרופיל';render();window.scrollTo(0,0);const dest=root.querySelector(a==='ffBenefits'?'#ff-paid-benefits':'#ff-paid-referral');dest?.scrollIntoView({block:'start'});return;}
  if(a.startsWith('nav')){
    admin=false;
    const next=a.slice(3);if(!['בית','כרטיס','תורים','מנויים','פרופיל','התראות'].includes(next))return;
    page=next;
    window.dispatchEvent(new Event('ff-close-member-code'));
    // Use only the recently verified in-memory account. Every write still goes through its server checks.
    if(serverLoading||(!serverError&&lastVerifiedAt>0&&Date.now()-lastVerifiedAt<30000))render();
    else void refreshAccount();
    window.scrollTo(0,0);
  }
});
// Platform-managed push URL plus bounded iOS resume fallback.
let contentSyncBusy=false,noticeResumePending=false,initialNoticeCheck=true;
const handledNoticeMemory=new Map();
function noticeAccountReady(){
  return !admin&&documentMode!=='owner'&&!serverLoading&&!serverError&&!!serverUser&&!!(paidAccess?.released?paidAccess.allowed:serverAccess?.allowed)&&(!onboardingState||onboardingState.complete);
}
function handledNoticeKeys(){
  const id=serverUser?.userId?(paidAccess?.released?'paid:':'test:')+serverUser.userId:null;if(!id)return [];
  let keys=handledNoticeMemory.get(id)||[];
  try{const stored=JSON.parse(localStorage.getItem('ff-notice-open-v1:'+id)||'[]');if(Array.isArray(stored))keys=[...new Set([...keys,...stored.filter(k=>typeof k==='string')])].slice(-32);}catch{}
  return keys;
}
function rememberNotice(msg){
  if(!msg||!serverUser)return;
  const id=(paidAccess?.released?'paid:':'test:')+serverUser.userId,key='message:'+msg.id+':'+msg.version;
  const keys=[...new Set([...handledNoticeKeys(),key])].slice(-32);
  handledNoticeMemory.set(id,keys);
  try{localStorage.setItem('ff-notice-open-v1:'+id,JSON.stringify(keys));}catch{}
}
function applyNoticeRoute(allowRecent){
  if(!noticeAccountReady()||customerActionBusy())return false;
  const explicit=hasNoticeRoute(location.href);
  const safeView=['בית','כרטיס','התראות'].includes(page);
  const fresh=(explicit||(allowRecent&&safeView))?recentUnreadPersonal(serverContent?.messages,noticeRead,handledNoticeKeys(),Date.now()):null;
  if(!explicit&&!fresh)return false;
  if(fresh)rememberNotice(fresh);
  if(explicit){try{history.replaceState(history.state,'',cleanNoticeRoute(location.href));}catch{}}
  if(page==='התראות')return false;
  page='התראות';window.dispatchEvent(new Event('ff-close-member-code'));
  window.scrollTo(0,0);return true;
}
function applyNoticeRouteAfterLoad(){
  if(!noticeAccountReady())return;
  const allow=initialNoticeCheck||noticeResumePending;
  initialNoticeCheck=false;noticeResumePending=false;
  applyNoticeRoute(allow);
}
function canSyncContent(){
  return document.visibilityState==='visible'&&navigator.onLine&&noticeAccountReady()&&!customerActionBusy()&&['בית','כרטיס','התראות'].includes(page);
}
async function syncMessageContent(resume=false){
  if(resume)noticeResumePending=true;
  if(!canSyncContent()||contentSyncBusy)return;
  contentSyncBusy=true;
  const id=serverUser.userId,generation=refreshGeneration,view=page;
  const current=()=>canSyncContent()&&serverUser?.userId===id&&refreshGeneration===generation&&page===view;
  try{
    const mode=paidAccess?.released?'paid':'test';
    const {data}=await getAccountData(mode==='paid'?'/api/paid-pilot/business/test-content':'/api/business/test-content',4000);
    if(!current()||data?.mode!==mode||!Array.isArray(data.messages))return;
    const changed=JSON.stringify(data.messages)!==JSON.stringify(serverContent?.messages);
    if(changed){serverContent=data;bookingURL=verifiedBookingLink(data.services?.bookingLink);}
    const allow=noticeResumePending;noticeResumePending=false;
    const navigated=applyNoticeRoute(allow);
    if(changed||navigated)render();
  }catch{/* keep last verified inbox */}
  finally{contentSyncBusy=false;}
}
setInterval(()=>void syncMessageContent(),15000);
function openNoticeInbox(){
  if(!noticeAccountReady()||customerActionBusy())return;
  const fresh=recentUnreadPersonal(serverContent?.messages,noticeRead,handledNoticeKeys(),Date.now());
  if(fresh)rememberNotice(fresh);
  page='התראות';window.dispatchEvent(new Event('ff-close-member-code'));
  render();window.scrollTo(0,0);void syncMessageContent();
}
function handleNoticeResume(){
  if(document.visibilityState!=='visible'||documentMode==='owner')return;
  if(hasNoticeRoute(location.href)&&noticeAccountReady()&&!customerActionBusy()){
    if(applyNoticeRoute(false))render();
  }
  if(!['בית','כרטיס','התראות'].includes(page))return;
  void syncMessageContent(true);
}
window.addEventListener('ff-paid-notice-count',event=>{if(paidAccess?.released&&noticeAccountReady()&&page==='התראות'&&Array.isArray(event.detail?.keys)){noticeRead=event.detail.keys;const bell=root.querySelector('.notice-bell');if(bell){bell.querySelector('span')?.remove();const n=event.detail.count;if(Number.isSafeInteger(n)&&n>0){const count=document.createElement('span');count.textContent=String(n);bell.append(count);}bell.setAttribute('aria-label','מרכז ההתראות'+(n?' · '+n+' שלא נקראו':''));}}});
window.addEventListener('hashchange',handleNoticeResume);
window.addEventListener('popstate',handleNoticeResume);
window.addEventListener('focus',handleNoticeResume);
notifications.onMessage(payload=>{
  const kinds=paidAccess?.released?['paid-personal-message','paid-renewal','paid-flex-service']:['test-personal-message'];
  if(!kinds.includes(payload?.data?.kind)||payload.data.target!==serverUser?.userId||!noticeAccountReady()||document.visibilityState!=='visible')return;
  void syncMessageContent();
  document.getElementById('ff-personal-push-banner')?.remove();
  const box=document.createElement('section');box.id='ff-personal-push-banner';box.className='ff-personal-push-banner';box.setAttribute('role','status');
  const heading=document.createElement('strong');heading.textContent='עדכון חדש מהמועדון';
  const open=document.createElement('button');open.type='button';open.textContent='למרכז ההתראות';open.onclick=()=>{box.remove();openNoticeInbox();};
  const close=document.createElement('button');close.type='button';close.textContent='×';close.className='ff-push-close';close.setAttribute('aria-label','סגירה');close.onclick=()=>box.remove();
  box.append(heading,open,close);document.body.append(box);setTimeout(()=>box.remove(),12000);
});
notifications.onMessage(payload=>{
  if(payload?.data?.kind!=='commercial-rehearsal'||payload.data.target!==serverUser?.userId||!noticeAccountReady()||paidAccess?.released||document.visibilityState!=='visible')return;
  document.getElementById('ff-commercial-test-banner')?.remove();const box=document.createElement('section');box.id='ff-commercial-test-banner';box.className='ff-personal-push-banner';box.setAttribute('role','status');
  const h=document.createElement('strong');h.textContent='התראת TEST מסחרית';const open=document.createElement('button');open.type='button';open.textContent='פתיחת תרגול';open.onclick=()=>{box.remove();const u=new URL(location.href);u.searchParams.set('ff_rehearsal','1');history.replaceState(null,'',u);render();};box.append(h,open);document.body.append(box);setTimeout(()=>box.remove(),12000);
});
// A visible test-only acknowledgement when the PWA itself is foregrounded.
notifications.onMessage(payload=>{
  const data=payload?.data;
  if(document.visibilityState!=='visible'||!noticeAccountReady()||paidAccess?.released||
    data?.kind!=='flex-test-lock-screen'||typeof data.key!=='string'||
    !data.key.startsWith(serverUser.userId+':'))return;
  const old=document.getElementById('ff-test-push-banner');old?.remove();
  const box=document.createElement('div');box.id='ff-test-push-banner';box.setAttribute('role','status');
  box.style.cssText='position:fixed;top:calc(env(safe-area-inset-top,0px) + 12px);left:12px;right:12px;z-index:12000;background:#201c15;color:#fff;border:1px solid #b99a5c;border-radius:12px;padding:14px;box-shadow:0 4px 20px #0009;direction:rtl';
  const title=document.createElement('strong');title.textContent=payload.notification?.title||'FARBER FAMILY';
  const message=document.createElement('p');message.textContent=payload.notification?.body||'התקבלה התראת בדיקה של FLEX';
  const close=document.createElement('button');close.type='button';close.textContent='סגירה';close.onclick=()=>box.remove();
  box.append(title,message,close);document.body.append(box);setTimeout(()=>box.remove(),8000);
});
window.addEventListener('ff-balance-updated',event=>{
  if(!admin&&!customerActionBusy() && serverUser?.userId===event.detail?.id) void refreshAccount();
});
let syncInFlight=false;
function canSync(){
  return document.visibilityState==='visible'&&navigator.onLine&&!admin&&!serverLoading&&!serverError&&!customerActionBusy()&&serverUser&&!invitation&&(!onboardingState||onboardingState.complete)&&(serverAccess?.allowed||paidAccess?.released||flexSummary&&!flexSummary.closed)&&['כרטיס','בית'].includes(page);
}
async function checkBalance(){
  if(!canSync()||syncInFlight)return;
  syncInFlight=true;
  const start={generation:refreshGeneration,id:serverUser.userId,page};
  const current=()=>syncContextCurrent(start,{generation:refreshGeneration,id:serverUser?.userId,page,eligible:!!canSync()});
  const reload=async()=>{
    if(!current())return;
    window.dispatchEvent(new Event('ff-close-member-code'));
    await refreshAccount();
  };
  try{
    if(paidAccess?.released){
      if(paidAccess.selectedTier&&paidSummaryKnown&&!paidSummary){const r=await getAccountData('/api/paid-pilot/me',4000);if(current()&&r.data?.mode==='paid'&&r.data.summary)await reload();return;}
      await reload();return;
    }
    // Recheck pilot permission even while a FLEX pass is active.
    const [access,flex]=await Promise.all([
      getAccountData('/api/pilot/access',4000),
      getAccountData('/api/flex/me',4000)
    ]);
    if(!current())return;
    if(accessChanged(serverAccess,access.data)){await reload();return;}
    if(!access.data.allowed)return;
    if(flex.data?.mode!=='test'||!Object.prototype.hasOwnProperty.call(flex.data,'summary')){await reload();return;}
    if(JSON.stringify(flex.data.summary)!==JSON.stringify(flexSummary)){
      const next=flex.data.summary;
      // Only update the currently verified active pass in place. Changes to
      // access, product identity or closure still require full verification.
      if(flexSummary&&!flexSummary.closed&&next&&next.closed===false&&
        next.passId===flexSummary.passId&&Number.isSafeInteger(next.revision)&&
        next.revision>=flexSummary.revision&&Number.isSafeInteger(next.remaining)&&
        Number.isSafeInteger(next.paidQuota)&&Number.isSafeInteger(next.paidUsed)&&
        next.remaining>=0&&next.paidUsed>=0&&next.remaining+next.paidUsed===next.paidQuota){
        window.dispatchEvent(new Event('ff-close-member-code'));
        flexSummary=next;
        render();
        return;
      }
      await reload();return;
    }
    if(flexSummary&&!flexSummary.closed)return;
    const {data}=await getAccountData('/api/membership/revision',4000);
    if(!current())return;
    if(balanceChanged(flexSummary,flex.data,serverSummary?.revision,data))await reload();
  }catch{
    await reload();
  }finally{syncInFlight=false;}
}
// Safari can suspend pending requests when switching between normal/private tabs.
let resumeTimer=null,backgroundAt=0;
function scheduleAccountResume(){
  if(document.visibilityState!=='visible'||!navigator.onLine)return;
  clearTimeout(resumeTimer);
  resumeTimer=setTimeout(()=>{
    if(document.visibilityState!=='visible'||!navigator.onLine||admin||customerActionBusy())return;
    if(serverError){scheduleAccountRecovery();return;}
    if(serverLoading){
      if(documentMode==='client'&&backgroundAt&&Date.now()-backgroundAt>1500){
        backgroundAt=0;
        void refreshAccount({restart:true});
      }
      return;
    }
    if(!serverAuthRequired&&serverUser&&(!onboardingState||onboardingState.complete)&&['כרטיס','בית'].includes(page)&&backgroundAt&&Date.now()-backgroundAt>1500){
      window.dispatchEvent(new Event('ff-close-member-code'));
      backgroundAt=0;
      void refreshAccount();
    }else if(backgroundAt&&canSync()){
      backgroundAt=0;
      void checkBalance();
    }
  },450);
}
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'){backgroundAt=Date.now();clearTimeout(resumeTimer);clearTimeout(accountRetryTimer);}
  else {handleNoticeResume();scheduleAccountResume();}
});
window.addEventListener('pageshow',event=>{if(event.persisted){modeTrace('restored-document');location.reload();}});
window.addEventListener('online',scheduleAccountResume);
window.addEventListener('focus',()=>{if(serverError)scheduleAccountRecovery();});
// Fast read-only refresh for active TEST FLEX on the visible home/card.
function fastFlexSync(){
  return !paidAccess?.released&&!!serverAccess?.allowed&&!!flexSummary&&!flexSummary.closed;
}
setInterval(()=>{if(fastFlexSync())void checkBalance();},2500);
setInterval(()=>{if(!fastFlexSync())void checkBalance();},45000);
setInterval(()=>{if(paidAccess?.allowed&&paidAccess.selectedTier&&paidSummaryKnown&&!paidSummary)void checkBalance();},8000);
render();
refreshAccount();
if(explicitMode){document.getElementById('boot-cover')?.remove();}else{
const splash=document.createElement('div');splash.className='splash';splash.innerHTML='<img class="splash-photo" src="/resources/splash.webp?v=17" alt="FARBER FAMILY"><div class="splash-light"></div>';document.body.append(splash);const photo=splash.querySelector('img');photo.addEventListener('error',()=>{if(!photo.dataset.fallback){photo.dataset.fallback='1';photo.src='/resources/splash.png';}},{once:true});let started=false;function startIntro(){if(started)return;started=true;requestAnimationFrame(()=>{requestAnimationFrame(()=>{splash.classList.add('intro-ready');document.getElementById('boot-cover')?.remove();setTimeout(()=>splash.classList.add('exit'),1700);setTimeout(()=>splash.remove(),2000);});});}if(photo.decode){photo.decode().then(startIntro,startIntro);}else if(photo.complete){startIntro();}else{photo.addEventListener('load',startIntro,{once:true});photo.addEventListener('error',startIntro,{once:true});}setTimeout(startIntro,1500);setTimeout(()=>{document.getElementById('boot-cover')?.remove();splash.remove();},4500);
}
