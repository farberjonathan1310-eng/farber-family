import {auth,notifications} from '@appdeploy/client';
import {requestIOSNotificationPermission,showNotificationInstallGuide} from './install-guide.js';
// Only verified manual appointments can create appointment reminders; personal service pushes are separate.
export function paidNotices(m,content,appointments,now=Date.now()){
 const result=[],add=(key,title,body)=>{if(typeof key==='string'&&/^[a-zA-Z0-9:_+.-]{1,200}$/.test(key)&&!result.some(x=>x.key===key))result.push({key,title,body});};
 if(m&&m.status==='active'&&!m.cancelAtRenewal&&m.renewalDate){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
  const days=Math.round((Date.parse(m.renewalDate+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);
  if(days>=0&&days<=7){const stage=days<=1?'1':'7';if(content?.services?.[stage==='1'?'renewal1d':'renewal7d']!==false)add('renew:'+m.renewalDate+':'+stage,'תזכורת לסיום המנוי','המנוי מסתיים ב־'+m.renewalDate+'. לחידוש פנה לספר; אין חיוב אוטומטי.');}
 }
 for(const msg of content?.messages||[])if(msg.id&&Date.parse(msg.endAt)>now)add('message:'+msg.id+':'+msg.version,msg.title||'הודעה מהמועדון',String(msg.message));
 const names={approved:'בקשת הסדרה אושרה פנימית',verified:'הטיפול בבקשה אומת ידנית',rejected:'הבקשה נדחתה',cancelled:'הבקשה בוטלה',withdrawn:'הבקשה נמשכה',cancelledNoShows:'הסדרה בוטלה לאחר אי הגעה',holding:'הסדרה מושהית',cancelledMembership:'הסדרה בוטלה עם סיום חברות'};
 for(const item of appointments||[]){
  if(names[item.status])add('appointment:'+item.id+':'+item.status,'עדכון בקשת תור',names[item.status]+' · Calmark הוא היומן הקובע.');
  if(item.kind!=='fixed'||item.status!=='approved')continue;
  for(const o of item.occurrences||[]){
   const at=Date.parse(o.at),hours=(at-now)/3600000;if(!Number.isFinite(hours)||hours<=0)continue;
   const key='fixed:'+item.id+':'+at,date=new Date(at).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'});
   if(o.needsRecoordination){add(key+':absence','נדרש תיאום מחדש',date+' · יש לפנות לספר.');continue;}
   const stage=hours<=2?'2h':hours<=24?'24h':null;
   if(o.manualVerified===true&&stage&&content?.services?.[stage==='2h'?'appointment2h':'appointment24h']!==false)add(key+':'+stage,'תזכורת לתור שאומת ידנית',date+' · לפי אימות הספר; אין סנכרון חי.');
  }
 }
 return result.slice(0,80);
}
export function mountPaidNotices(parent,api,userId){
 const el=(tag,t)=>{const n=document.createElement(tag);if(t!==undefined)n.textContent=t;return n;};
 const section=el('section');section.className='panel';section.dir='rtl';parent.append(section);
 const status=el('p','טוען התראות…'),list=el('div');status.setAttribute('role','status');section.append(el('h2','מרכז ההתראות'),el('p','הודעות אישיות ועדכוני שירות. אין חיוב או סנכרון תורים חיצוני.'),status,list);
 const read=async(path,params)=>{const {data}=await api.get('/api/paid-pilot'+path,params?{params}:undefined);if(data?.mode!=='paid')throw Error('Wrong mode');return data;};
 const prefStatus=el('p','בודק הרשאת התראות…');prefStatus.setAttribute('role','status');
 const enable=el('button','הפעלת התראות שירות'),disable=el('button','כיבוי התראות שירות');enable.type=disable.type='button';enable.disabled=disable.disabled=true;
 section.append(prefStatus,enable,disable);
 async function preference(){const {data}=await api.get('/api/paid-pilot/notice-preference');if(data?.mode!=='paid'||!Number.isSafeInteger(data.revision))throw Error('Wrong preference');return data;}
 async function requireCurrentAccount(){
  if(!section.isConnected)throw Error('Notification panel closed');
  const user=await auth.getUser();
  if(!section.isConnected||user?.userId!==userId)throw Error('Notification account changed');
 }
 async function showPreference(){
  try{
   const d=await preference();
   await requireCurrentAccount();
   prefStatus.textContent=d.enabled?'התראות שירות מאושרות בחשבון':'התראות שירות כבויות בחשבון';
   enable.disabled=false;disable.disabled=!d.enabled;
  }catch{if(section.isConnected)prefStatus.textContent='מצב הרשאה לא אומת';}
 }
 async function changePreference(enabled){
  if(!section.isConnected||(enabled&&showNotificationInstallGuide()))return;
  enable.disabled=disable.disabled=true;
  try{
   const permission=enabled?requestIOSNotificationPermission():null;
   if(permission&&await permission!=='granted')throw Error('Permission not granted');
   await requireCurrentAccount();
   if(enabled){
    const subscription=await notifications.subscribe();
    if(subscription?.ok!==true)throw Error('Subscription not verified');
   }
   await requireCurrentAccount();
   const d=await preference();
   await requireCurrentAccount();
   const r=await api.post('/api/paid-pilot/notice-preference',{enabled,revision:d.revision,expectedUserId:userId});
   if(r.data?.mode!=='paid'||r.data.enabled!==enabled)throw Error('Unverified');
   if(!enabled){
    await requireCurrentAccount();
    await notifications.unsubscribe();
   }
  }catch{
   if(section.isConnected)prefStatus.textContent=enabled?'הפעלת התראות לא אומתה':'כיבוי התראות לא אומת';
  }finally{if(section.isConnected)await showPreference();}
 }
 enable.onclick=()=>changePreference(true);
 disable.onclick=()=>changePreference(false);
 void showPreference();
 let busy=false;
 async function load(){
  if(busy)return;busy=true;status.textContent='טוען עדכונים…';
  try{
   const [member,content,first,seen,flex]=await Promise.all([read('/me'),read('/business/test-content'),read('/appointment-requests'),read('/notifications/read'),read('/flex/notices')]);
   if(!Array.isArray(first.items)||!Array.isArray(seen.keys))throw Error('Invalid notice data');
   let appointments=first.items,next=first.next;
   for(let i=0;i<3&&next!==null&&next!==undefined;i++){const p=await read('/appointment-requests',{offset:String(next)});if(!Array.isArray(p.items))throw Error('Invalid page');appointments.push(...p.items);next=p.next;}
   await requireCurrentAccount();
   const extra=Array.isArray(flex.items)?flex.items.filter(x=>typeof x.key==='string'&&x.key.startsWith('flex:')&&typeof x.title==='string'&&typeof x.body==='string'):[];
   const items=[...paidNotices(member.summary,content,appointments),...extra].slice(0,100),marked=new Set(seen.keys),unread=items.filter(i=>!marked.has(i.key));list.replaceChildren();
   status.textContent=unread.length+' עדכונים שלא נקראו'+(next!=null?' · היסטוריה חלקית':'');
   window.dispatchEvent(new CustomEvent('ff-paid-notice-count',{detail:{count:unread.length,keys:seen.keys}}));
   const save=async(keys,control)=>{if(busy)return;control.disabled=true;try{await requireCurrentAccount();const {data}=await api.post('/api/paid-pilot/notifications/read',{keys,expectedUserId:userId});if(data?.mode!=='paid'||!Array.isArray(data.keys)||!keys.every(k=>data.keys.includes(k)))throw Error('Unverified');await load();}catch{status.textContent='שמירת מצב הקריאה לא אומתה';control.disabled=false;}};
   if(unread.length){const all=el('button','סימון הכל כנקרא');all.type='button';all.onclick=()=>save(unread.map(i=>i.key),all);list.append(all);}
   for(const i of items){const row=el('article');row.className='panel';row.append(el('strong',i.title),el('p',i.body),el('small',marked.has(i.key)?'נקרא':'חדש'));if(!marked.has(i.key)){const b=el('button','סימון כנקרא');b.type='button';b.onclick=()=>save([i.key],b);row.append(b);}list.append(row);}
   if(!items.length)list.append(el('p','אין התראות כרגע'));
  }catch{if(section.isConnected)status.textContent='טעינת ההתראות לא אומתה. אפשר לרענן.';}finally{busy=false;}
 }
 const refresh=el('button','רענון התראות');refresh.type='button';refresh.onclick=()=>load();section.append(refresh);void load();
}
