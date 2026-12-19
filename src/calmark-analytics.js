export function calmarkAnalytics(accepted,cutoff){
  const start=new Date(cutoff+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-90);
  const from=start.toISOString().slice(0,10);
  const grouped=new Map();
  for(const row of accepted){
    if(row.date<from||row.date>=cutoff)continue;
    const c=grouped.get(row.phone)||{name:row.name,phone:row.phone,days:new Set(),visits:0,total:0,full:true,last:''};
    c.days.add(row.date);c.visits++;c.total+=row.price;
    c.full=c.full&&row.price===100&&!/חייל|סטודנט|זקן|ילד/.test(row.service);
    if(row.date>=c.last){c.name=row.name;c.last=row.date;}
    grouped.set(row.phone,c);
  }
  return [...grouped.values()].map(c=>{
    const dates=[...c.days].sort(),gaps=dates.slice(1).map((d,i)=>(Date.parse(d)-Date.parse(dates[i]))/86400000).sort((a,b)=>a-b);
    const mid=Math.floor(gaps.length/2),median=gaps.length?(gaps.length%2?gaps[mid]:(gaps[mid-1]+gaps[mid])/2):null;
    const prior=c.total/3;
    let plan='בדיקה ידנית',price=null;
    if(c.full&&median!==null&&c.visits>=3&&c.visits<=5&&median>=16&&prior<185){plan='BASIC';price=185;}
    else if(c.full&&median!==null&&c.visits>=6&&c.visits<=8&&prior<270){plan='PLUS — רק אם יגדיל תדירות';price=270;}
    return {name:c.name,phone:c.phone,visits:c.visits,days:dates.length,last:c.last,median,prior,plan,gain:price===null?null:price-prior};
  }).sort((a,b)=>(b.gain??-1)-(a.gain??-1)||b.last.localeCompare(a.last)||a.name.localeCompare(b.name,'he'));
}
export function mountCalmarkAnalytics(panel,el){
  const heading=el('h3','ניתוח 90 ימים · מאגר מקומי');
  const note=el('p','המלצה בלבד על בסיס תורים מאושרים ומחיר 100 ₪. גיל, הסכמה ונכונות להגדלת תדירות נבדקים ידנית. אין שינוי ברשימות הפיילוט.');
  const search=el('input');search.type='search';search.placeholder='חיפוש לפי שם או טלפון';search.autocomplete='off';
  const result=el('div');let list=[];
  function draw(){
    const q=search.value.trim().toLowerCase();
    const matches=list.filter(c=>c.name.toLowerCase().includes(q)||c.phone.includes(q));
    result.replaceChildren(el('p','לקוחות ב־90 ימים: '+list.length+' · מועמדים ראשוניים: '+list.filter(c=>c.gain!==null).length+' · מוצגים '+Math.min(matches.length,100)+' מתוך '+matches.length));
    for(const c of matches.slice(0,100)){
      const p=el('p',c.name+' · טלפון מסתיים '+c.phone.slice(-4)+' · '+c.visits+' תורים · מרווח חציוני '+(c.median??'—')+' ימים · '+Math.round(c.prior)+' ₪ ל־30 יום · '+c.plan+(c.gain===null?'':' · תוספת משוערת '+Math.round(c.gain)+' ₪'));
      result.append(p);
    }
  }
  search.addEventListener('input',draw);
  panel.append(heading,note,search,result);
  return {set(value){list=value;search.value='';draw();},clear(){list=[];search.value='';result.replaceChildren();}};
}
