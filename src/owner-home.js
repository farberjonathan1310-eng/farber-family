const icons={
  home:'M3 10 12 3l9 7v11H5V10 M9 21v-8h6v8',
  clients:'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8',
  scan:'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5 M3 12h18',
  finance:'M20 8V5H4v14h16v-5 M16 8h6v6h-6a3 3 0 0 1 0-6 M17 11h.1',
  appointments:'M4 6h16v15H4z M8 3v6 M16 3v6 M4 11h16 M8 15h2 M14 15h2',
  business:'M3 10h18v4H3z M5 14v7h14v-7 M12 10v11 M12 10C4 10 5 1 9 5l3 5 M12 10c8 0 7-9 3-5z',
  settings:'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',
  flex:'M3 5h18v14H3z M3 10h18 M7 15h4',
  overview:'M12 3 21 7v5c0 5-9 9-9 9s-9-4-9-9V7z M8 12l3 3 5-6',
  more:'M5 12h.1 M12 12h.1 M19 12h.1'
};
const ico=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>';
const navItems=[['home','בית'],['clients','לקוחות'],['scan','סריקה'],['finance','הכנסות'],['more','עוד']];
export function ownerNavigation(nav,active){
  if(!nav.querySelector('[data-owner-nav]')){
    nav.setAttribute('aria-label','ניווט מנהל');
    nav.innerHTML=navItems.map(([k,l])=>'<button type="button" data-owner-nav="'+k+'" data-action="'+(k==='home'?'ownerHome':'ownerSection:'+k)+'">'+ico(k)+'<span>'+l+'</span></button>').join('');
  }
  const current=active||nav.dataset.ownerActive||'home';
  nav.dataset.ownerActive=current;
  for(const b of nav.querySelectorAll('[data-owner-nav]')){
    const on=b.dataset.ownerNav===current;b.classList.toggle('active',on);
    if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
}
const workspaceNames={
  home:'ניהול המועדון',clients:'לקוחות ומנויים',scan:'סריקה וזיהוי חבר',
  finance:'תשלומים והכנסות',more:'עוד · כלי ניהול',flex:'FARBER FLEX',
  appointments:'תורים וחופשות',business:'הטבות והודעות',settings:'הגדרות העסק',
  overview:'מרכז הפיילוט',tools:'כלי בדיקה מתקדמים'
};
export function syncOwnerWorkspace(panel){
  const root=document.querySelector('#app');
  if(!root||!panel)return;
  const active=root.classList.contains('ff-owner-theme')&&!panel.hidden&&panel.dataset.workspaceReady==='true';
  const key=panel.dataset.ownerView||'home';
  root.classList.toggle('ff-owner-subpage',active&&key!=='home');
  if(active){
    const nav=root.querySelector('nav');
    if(nav)ownerNavigation(nav,['home','clients','scan','finance'].includes(key)?key:'more');
  }
}
export function openOwnerSection(key,scroll=true){
  const panel=document.getElementById('server-management'),root=document.querySelector('#app.ff-owner-theme');
  if(!root||!panel||panel.hidden||panel.dataset.workspaceReady!=='true'||!Object.prototype.hasOwnProperty.call(workspaceNames,key))return false;
  const section=key==='home'?null:document.getElementById('owner-'+key);
  if(key!=='home'&&(!section||section.parentElement!==panel))return false;
  // Hide siblings without destroying their DOM, open forms, or pending request state.
  if(panel.dataset.ownerView!==key){const status=panel.querySelector('.owner-workspace-status');if(status)status.textContent='';}
  panel.dataset.ownerView=key;
  for(const node of panel.querySelectorAll(':scope > [data-owner-workspace]')){
    node.hidden=node!==section;
  }
  if(section?.tagName==='DETAILS')section.open=true;
  const title=panel.querySelector('[data-workspace-title]');
  if(title)title.textContent=workspaceNames[key];
  syncOwnerWorkspace(panel);
  if(scroll)window.scrollTo({top:0,behavior:'auto'});
  panel.dispatchEvent(new CustomEvent('ff-owner-workspace-open',{detail:{key}}));
  return true;
}
export function renderOwnerHome(main,api,ready){
  const tiles=[['clients','לקוחות ומנויים','חיפוש, יתרות ופעולות'],['flex','FARBER FLEX','כרטיסיות ומימושים'],['finance','הכנסות ותשלומים','סקירה, יומן ותחזית'],['appointments','תורים וחופשות','בקשות, תורים קבועים והיעדרות'],['business','הטבות והודעות','מתנות, הנחות ותוכן'],['settings','הגדרות העסק','מחירון ופרטי העסק']];
  const metrics=[['regular','מנויים רגילים זמינים / מוקפאים'],['net','תקבולי מנויים החודש · דמה'],['used','מימושי מנויים במחזור'],['pending','מנויים ממתינים לתשלום']];
  main.innerHTML='<small>FARBER FAMILY · MANAGEMENT</small><h1>ניהול המועדון</h1><p>סביבת בדיקה פרטית · ללא חיוב אמיתי</p><div class="owner-home-metrics">'+metrics.map(([k,l])=>'<div><small>'+l+'</small><strong data-owner-metric="'+k+'">—</strong></div>').join('')+'</div><p class="owner-metric-note" role="status">'+(ready?'טוען נתוני שרת…':'הנתונים טרם אומתו')+'</p><button type="button" class="owner-scan-hero" data-action="ownerCamera">'+ico('scan')+'<span>סריקת חבר ומימוש תספורת<small>זיהוי בלבד עד לאישור מימוש</small></span></button><div class="owner-grid">'+tiles.map(([k,t,d])=>'<button type="button" data-action="ownerSection:'+k+'">'+ico(k)+'<strong>'+t+'</strong><small>'+d+'</small></button>').join('')+'</div><button type="button" class="owner-pilot-link" data-action="ownerSection:overview">'+ico('overview')+'מרכז הפיילוט וכלי בדיקה</button><p id="status" role="status"></p>';
  if(!ready)return;
  const grid=main.querySelector('.owner-home-metrics'),note=main.querySelector('.owner-metric-note');
  void api.get('/api/admin/dashboard-preview').then(({data})=>{
    if(!grid.isConnected)return;
    if(data.mode!=='test'||data.actualRevenue!==null||data.partial){note.textContent='הנתונים לא אומתו במלואם. פתח הכנסות ותשלומים לבדיקת הדוח.';return;}
    const counts=['BASIC','PLUS','VIP'].map(k=>data.counts?.[k]);
    const vals={regular:counts.every(Number.isFinite)?counts.reduce((s,n)=>s+n,0):null,net:data.testNet,used:data.usedCurrentPeriods,pending:data.pending};
    for(const [k,v] of Object.entries(vals)){if(Number.isFinite(v))grid.querySelector('[data-owner-metric="'+k+'"]').textContent=k==='net'?new Intl.NumberFormat('he-IL',{style:'currency',currency:'ILS'}).format(v):String(v);}
    note.textContent='נתוני מנויים רגילים מהשרת · FLEX בדוח נפרד';
  }).catch(()=>{if(note.isConnected)note.textContent='לא ניתן לאמת את הנתונים כעת. פתח את דוח ההכנסות לרענון.';});
}
