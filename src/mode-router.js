// Presentation routing does not grant authorization. Native links create
// independent documents rather than retaining the other mode's DOM and locks.
export function requestedView(search){const field=String(search).replace(/^\?/,'').split('&').find(x=>x.split('=')[0]==='ff_view');return field==='ff_view=owner'?'owner':'client';}
export function modeLink(pathname,mode){return pathname+'?ff_view='+(mode==='owner'?'owner':'client');}
export function canOpenOwner(user,access,mode){return mode==='owner'&&user?.role==='owner'&&access?.owner===true&&access?.allowed===true;}
const TRACE_KEY='ff:mode-trace:v1';
const EVENT_NAMES=new Set(['boot','auth-start','auth-ready','owner-check','owner-denied','owner-mount-start','owner-mount-ready','client-ready','read-timeout','read-error','render-error','switch-link','restored-document','script-error','promise-error','auto-retry','commercial-check','client-access-check','onboarding-check','client-data-check']);
let events=[];
try{
  const stored=JSON.parse(sessionStorage.getItem(TRACE_KEY)||'[]');
  if(Array.isArray(stored))events=stored.filter(e=>EVENT_NAMES.has(e?.event)&&['client','owner'].includes(e.mode)&&Number.isFinite(e.at)).slice(-40).map(e=>({event:e.event,mode:e.mode,at:e.at}));
}catch{}
export function modeTrace(event){
  if(!EVENT_NAMES.has(event))return;
  events.push({event,mode:requestedView(location.search),at:Date.now()});
  events=events.slice(-40);
  try{sessionStorage.setItem(TRACE_KEY,JSON.stringify(events));}catch{}
}
export function mountModeDiagnostics(parent){
  const box=document.createElement('details');box.className='panel ff-mode-diagnostics';
  const heading=document.createElement('summary');heading.textContent='אבחון מעבר לקוח / ניהול';
  const note=document.createElement('p');note.textContent='דוח מקומי בלבד: מצבים, שלבי טעינה וזמנים. ללא שמות, מזהי חשבון, פרטי תשלום או שליחה לשרת.';
  const output=document.createElement('textarea');output.readOnly=true;output.rows=7;output.setAttribute('aria-label','יומן אבחון מעבר');
  const render=()=>{output.value=JSON.stringify({schema:1,mode:requestedView(location.search),online:navigator.onLine,visibility:document.visibilityState,events},null,2);};
  const refresh=document.createElement('button');refresh.type='button';refresh.textContent='רענון יומן אבחון';refresh.onclick=render;
  const copy=document.createElement('button');copy.type='button';copy.textContent='העתקת יומן אבחון';copy.onclick=async()=>{render();try{await navigator.clipboard.writeText(output.value);copy.textContent='היומן הועתק';}catch{output.focus();output.select();}};
  box.append(heading,note,output,refresh,copy);parent.append(box);render();
}
