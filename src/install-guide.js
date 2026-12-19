// Installation diagnostics only: public assets, never cache or upload customer data.
export function validateInstallManifest(m,origin){
  if(!m||m.name!=='FARBER FAMILY'||m.id!=='/'||m.lang!=='he'||m.dir!=='rtl'||m.start_url!=='/'||m.scope!=='/'||m.display!=='standalone'||!Array.isArray(m.icons)||m.icons.length!==2)throw Error('manifest');
  return [192,512].map(size=>{
    const matches=m.icons.filter(i=>i?.sizes===size+'x'+size&&i.type==='image/png'&&i.purpose==='any');
    if(matches.length!==1)throw Error('icon');
    const icon=matches[0],expected=['/resources/farber-brand-'+size+'.png','/resources/farber-centered-'+size+'.png'];
    if(!expected.includes(icon.src))throw Error('icon path');
    const url=new URL(icon.src,origin);
    if(url.origin!==origin||!expected.includes(url.pathname)||url.search||url.hash)throw Error('origin');
    return {url:url.href,size};
  });
}
// Only claim that the current window is standalone; another Safari tab cannot detect a separate installed copy.
export function isStandalone(navigatorLike,mediaMatches){
  return navigatorLike?.standalone===true||mediaMatches===true;
}
function appleMobileDevice() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent || '') ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

const appleInstallSteps = [
  'פתח את FARBER FAMILY ב־Safari ולחץ על כפתור השיתוף.',
  'בחר ״הוספה למסך הבית״. אם האפשרות מוסתרת, גלול ברשימת הפעולות.',
  'אם מופיעה האפשרות ״פתיחה כיישום אינטרנט״, השאר אותה פעילה ולחץ על ״הוסף״.'
];

// On iOS, start the origin-level permission prompt before asynchronous account
// checks consume the tap. Account-bound SDK registration still happens after verification.
export function requestIOSNotificationPermission() {
  if (!appleMobileDevice() || !isStandalone(navigator, window.matchMedia?.('(display-mode: standalone)').matches)) return null;
  const permission = globalThis.Notification;
  if (permission?.permission !== 'default' || typeof permission.requestPermission !== 'function') return null;
  return permission.requestPermission();
}

export function showNotificationInstallGuide() {
  const standalone = isStandalone(navigator, window.matchMedia?.('(display-mode: standalone)').matches);
  if (standalone || !appleMobileDevice()) return false;
  if (document.querySelector('dialog.ff-notification-install[open]')) return true;
  const dialog = document.createElement('dialog');
  if (typeof dialog.showModal !== 'function') return false;
  dialog.className = 'panel ff-notification-install';
  dialog.dir = 'rtl';
  dialog.lang = 'he';
  dialog.setAttribute('aria-labelledby', 'ff-notification-install-title');
  const heading = document.createElement('h2');
  heading.id = 'ff-notification-install-title';
  heading.textContent = 'התקנת האפליקציה לקבלת התראות';
  const list = document.createElement('ol');
  for (const text of [...appleInstallSteps, 'פתח את האפליקציה מהסמל החדש, לחץ על הפעלת התראות ובחר ״אפשר״.']) {
    const step = document.createElement('li');
    step.textContent = text;
    list.append(step);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'סגירה';
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.append(heading, list, close);
  (document.getElementById('app') || document.body).append(dialog);
  dialog.showModal();
  return true;
}

export function mountInstallGuide(parent,{prominent=false}={}){
  if(!parent||parent.querySelector('[data-ff-install]'))return;
  const installed=()=>isStandalone(navigator,typeof window.matchMedia==='function'&&window.matchMedia('(display-mode: standalone)').matches);
  if(installed())return;
  const box=document.createElement('section');box.className='panel ff-install-panel';box.dir='rtl';box.dataset.ffInstall='true';
  const el=(tag,value)=>{const e=document.createElement(tag);e.textContent=value;return e;};
  const toggle=el('button','התקנת FARBER FAMILY');toggle.type='button';toggle.className='ff-install-toggle';toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','ff-install-instructions');
  const recommended=el('h3','מומלץ!');recommended.style.cssText='font-size:14px;color:#e9d5b4;text-align:center;margin:0 0 6px';
  const intro=el('p','המועדון שלך, ישירות ממסך הבית. ההתקנה אינה חובה.');intro.className='ff-install-intro';
  const instructions=document.createElement('div');instructions.id='ff-install-instructions';instructions.hidden=true;
  const list=document.createElement('ol');
  const steps=appleMobileDevice()?[...appleInstallSteps,'פתח את האפליקציה מהסמל החדש במסך הבית.']:['ב-iPhone: פתח את האתר ב-Safari, לחץ על שיתוף ובחר ״הוספה למסך הבית״.','ב-Android או במחשב: פתח את תפריט הדפדפן ובחר התקנת אפליקציה או הוספה למסך הבית, אם האפשרות זמינה.'];
  for(const step of steps)list.append(el('li',step));
  const note=el('p','ההתקנה אופציונלית וללא חיוב. אין הורדה מחנות אפליקציות ואין שינוי במנוי.');
  const status=el('p','');status.setAttribute('role','status');
  const diagnostic=el('button','בדיקת תקינות קובצי התקנה');diagnostic.type='button';diagnostic.className='ff-install-check';
  diagnostic.onclick=async()=>{
    if(diagnostic.disabled)return;diagnostic.disabled=true;status.textContent='בודק קובצי התקנה…';
    const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),10000);
    try{
      const link=document.querySelector('link[rel="manifest"]'),touch=document.querySelector('link[rel="apple-touch-icon"]');
      if(!link||!touch)throw Error('missing');
      const manifestURL=new URL(link.href,location.origin),touchURL=new URL(touch.href,location.origin);
      if(manifestURL.origin!==location.origin||manifestURL.pathname!=='/manifest.json'||manifestURL.search||manifestURL.hash||touchURL.origin!==location.origin)throw Error('origin');
      const response=await fetch(manifestURL.href,{cache:'no-store',signal:abort.signal,credentials:'omit'});
      if(!response.ok||new URL(response.url).origin!==location.origin||new URL(response.url).pathname!==manifestURL.pathname)throw Error('manifest response');
      const icons=validateInstallManifest(await response.json(),location.origin);
      if(touchURL.href!==icons.find(x=>x.size===512)?.url)throw Error('touch icon mismatch');
      await Promise.all(icons.map(async item=>{
        const res=await fetch(item.url,{cache:'no-store',signal:abort.signal,credentials:'omit'});
        if(!res.ok||res.url!==item.url)throw Error('image response');
        const bytes=await res.arrayBuffer(),v=new DataView(bytes);
        if(bytes.byteLength<24||v.getUint32(0)!==0x89504e47||v.getUint32(4)!==0x0d0a1a0a||v.getUint32(12)!==0x49484452||v.getUint32(16)!==item.size||v.getUint32(20)!==item.size)throw Error('image dimensions');
      }));
      status.textContent='✓ קובץ ההתקנה והאייקונים אומתו. יש להשלים את ההוספה דרך הדפדפן.';
    }catch{status.textContent='לא ניתן לאמת את כל קובצי ההתקנה. ניתן לנסות שוב.';}
    finally{clearTimeout(timer);diagnostic.disabled=false;}
  };
  const close=el('button','סגירה');close.type='button';close.className='ff-install-check';
  function expand(open){instructions.hidden=!open;toggle.setAttribute('aria-expanded',String(open));if(!open)toggle.focus();}
  toggle.onclick=()=>expand(instructions.hidden);
  close.onclick=()=>expand(false);
  instructions.append(list,note,diagnostic,status,close);
  box.append(recommended,toggle,intro,instructions);
  // Position immediately after the greeting when available, otherwise at the top.
  const heading=parent.querySelector(':scope > h1');const tagline=heading?.nextElementSibling;
  if(prominent&&heading)(tagline?.tagName==='P'?tagline:heading).after(box);else if(prominent)parent.prepend(box);else parent.append(box);
}
