// Owner-only rehearsal. All example records live in this component, never in a customer database.
export function mountPaidRehearsal(parent,api){
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const section=el('section');section.className='panel';section.dir='rtl';
  section.append(el('h3','תרגול ניהול הפיילוט בתשלום'),el('p','תרגול מקומי עם נתונים פיקטיביים בלבד. אין גבייה, אין צירוף לקוחות ואין שינוי בשרת.'));
  const gate=el('p','ממתין לאימות נעילת סביבת האמת');gate.setAttribute('role','status');
  const area=el('div');area.hidden=true;section.append(gate,area);parent.append(section);
  const prices={BASIC:185,PLUS:270,VIP:360},quotas={BASIC:2,PLUS:3,VIP:4};
  let members=[],ledger=[],paused=false,selected='',serial=0;
  const announce=el('p');announce.setAttribute('role','status');
  const select=el('select');select.setAttribute('aria-label','משתתף פיקטיבי');
  const plan=el('select');plan.setAttribute('aria-label','מסלול');
  for(const name of Object.keys(prices)){const o=el('option',name+' · '+prices[name]+' ₪');o.value=name;plan.append(o);}
  const channel=el('select');channel.setAttribute('aria-label','אמצעי תשלום מדומה');
  for(const [v,t] of [['cash','מזומן'],['terminal','מסוף']]){const o=el('option',t);o.value=v;channel.append(o);}
  const amount=el('p'),summary=el('p'),statement=el('div');
  const add=el('button','צירוף משתתף פיקטיבי'),pay=el('button','אישור תשלום מדומה'),redeem=el('button','מימוש מדומה'),suspend=el('button','השעיה / חידוש גישה'),pause=el('button','עצירת תשלומים וצירוף'),refund=el('button','ביטול והחזר מדומה מלא'),reset=el('button','איפוס התרגול');
  const buttons=[add,pay,redeem,suspend,pause,refund,reset];for(const b of buttons)b.type='button';
  area.append(add,pause,select,plan,channel,amount,pay,redeem,suspend,refund,summary,statement,reset,announce);
  const member=()=>members.find(m=>m.id===selected);
  const quote=()=>{const m=member();return !m||m.suspended||paused?null:!m.plan?prices[plan.value]:quotas[plan.value]>quotas[m.plan]?prices[plan.value]-prices[m.plan]:null;};
  function render(){
    select.replaceChildren();const empty=el('option','בחר משתתף לדוגמה');empty.value='';select.append(empty);
    for(const m of members){const o=el('option',m.name);o.value=m.id;select.append(o);}select.value=selected;
    const m=member(),q=quote();amount.textContent=q===null?'אין הצעת מחיר זמינה':'הצעת תשלום מדומה: '+q+' ₪';
    summary.textContent='משתתפים: '+members.length+'/15 · '+(paused?'מושהה':'פתוח לתרגול')+(m?' · '+m.name+' · '+(m.suspended?'מושעה':m.plan||'ללא מנוי')+' · יתרה: '+(m.plan&&!m.suspended?quotas[m.plan]-m.used:0):'');
    pause.textContent=paused?'חידוש תרגול':'עצירת תשלומים וצירוף';add.disabled=paused||members.length>=15;pay.disabled=q===null;redeem.disabled=!m||m.suspended||!m.plan||m.used>=quotas[m.plan];suspend.disabled=!m;refund.disabled=!m||!m.plan||m.used!==0||m.suspended;
    statement.replaceChildren(el('h4','דוח התאמות מדומה בלבד'));
    let net=0;for(const r of ledger){net+=r.amount;statement.append(el('p',r.ref+' · '+r.name+' · '+r.label+' · '+r.amount+' ₪'));}
    statement.append(el('p','נטו מדומה: '+net+' ₪ · לא מסמך חשבונאי'));
  }
  function event(label,value,m){ledger.push({ref:'DEMO-'+(++serial),name:m.name,label,amount:value});}
  add.onclick=()=>{if(paused||members.length>=15)return;const m={id:'example-'+(++serial),name:'משתתף לדוגמה '+(members.length+1),used:0,plan:null,suspended:false,paid:0};members.push(m);selected=m.id;announce.textContent='נוסף משתתף פיקטיבי לתרגול בלבד';render();};
  select.onchange=()=>{selected=select.value;render();};plan.onchange=render;
  pay.onclick=()=>{const m=member(),q=quote();if(!m||q===null)return;event(channel.value==='cash'?'מזומן מדומה':'מסוף מדומה',q,m);m.plan=plan.value;m.paid+=q;announce.textContent='נרשם תשלום מדומה בלבד';render();};
  redeem.onclick=()=>{const m=member();if(!m||m.suspended||!m.plan||m.used>=quotas[m.plan])return;m.used++;announce.textContent='מימוש מדומה הצליח';render();};
  suspend.onclick=()=>{const m=member();if(!m)return;m.suspended=!m.suspended;render();};
  pause.onclick=()=>{paused=!paused;render();};
  refund.onclick=()=>{const m=member();if(!m||!m.plan||m.used!==0||m.suspended)return;event('החזר מדומה',-m.paid,m);m.plan=null;m.paid=0;announce.textContent='בוצע ביטול מדומה בלבד';render();};
  reset.onclick=()=>{members=[];ledger=[];selected='';paused=false;serial=0;announce.textContent='התרגול אופס';render();};
  const verify=el('button','אימות נעילה ופתיחת תרגול');verify.type='button';section.insertBefore(verify,area);
  verify.onclick=async()=>{verify.disabled=true;area.hidden=true;try{const {data}=await api.get('/api/admin/paid-pilot/status');if(data?.released!==false||data?.writesEnabled!==false||data?.automaticCharges!==false)throw Error('Gate not verified');gate.textContent='סביבת אמת נעולה · תרגול מקומי בלבד';area.hidden=false;render();}catch{gate.textContent='הנעילה לא אומתה; התרגול לא נפתח.';}finally{verify.disabled=false;}};
  return section;
}
