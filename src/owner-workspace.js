// Reuse the exact existing form nodes. A tab change never submits or clears a form.
export function ownerRange(parent,first,last){
  const nodes=Array.from(parent.children).filter(n=>n.tagName!=='SUMMARY');
  const a=nodes.indexOf(first),b=nodes.indexOf(last);
  return a>=0&&b>=a?nodes.slice(a,b+1):[];
}
export function ownerTabs(parent,groups){
  if(!parent)return null;
  const children=Array.from(parent.children).filter(n=>n.tagName!=='SUMMARY');
  const seen=new Set();
  for(const g of groups)for(const n of g.nodes){
    if(!children.includes(n)||seen.has(n))return null;
    seen.add(n);
  }
  const rest=children.filter(n=>!seen.has(n));
  if(rest.length)groups=[...groups,{id:'extra',label:'כלים נוספים',nodes:rest}];
  const tabs=document.createElement('div');tabs.className='ff-owner-tabs';tabs.setAttribute('role','tablist');
  const content=document.createElement('div');content.className='ff-owner-tabcontent';
  const entries=groups.map(g=>{
    const b=document.createElement('button');b.type='button';b.textContent=g.label;b.setAttribute('role','tab');
    const pane=document.createElement('section');pane.className='ff-owner-pane';pane.setAttribute('role','tabpanel');
    pane.dataset.ownerPane=g.id;pane.append(...g.nodes);tabs.append(b);content.append(pane);
    return {g,b,pane};
  });
  const choose=id=>{
    const current=entries.find(e=>e.g.id===id);
    if(!current)return false;
    for(const e of entries){const active=e===current;e.pane.hidden=!active;e.b.classList.toggle('active',active);e.b.setAttribute('aria-selected',String(active));}
    return true;
  };
  entries.forEach(e=>e.b.onclick=()=>choose(e.g.id));
  parent.append(tabs,content);choose(groups[0].id);
  return {choose};
}
export function ownerText(tag,text,cls=''){
  const node=document.createElement(tag);node.textContent=text;if(cls)node.className=cls;return node;
}
export function ownerAction(label,action){
  const b=ownerText('button',label);b.type='button';b.onclick=action;return b;
}
export function ownerCSV(value){
  let s=String(value??'');
  if(/^[\s]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
}
export function jerusalemDay(date){
  const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
  return ['year','month','day'].map(k=>p.find(v=>v.type===k).value).join('-');
}
export function shiftDay(value,days){
  const t=Date.parse(value+'T00:00:00Z');
  return new Date(t+days*86400000).toISOString().slice(0,10);
}
