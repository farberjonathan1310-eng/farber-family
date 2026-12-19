import {describeSlot,isFlexPlan} from './pilot-roster-model.js';
const labels={unset:'טרם נקבע',none:'ללא מנוי',BASIC:'BASIC',PLUS:'PLUS',VIP:'VIP',FLEX10:'FLEX 10',FLEX11:'FLEX 11',FLEX12:'FLEX 12',once:'תשלום ידני למחזור אחד',recurring:'הצעה ישנה — לשנות לידני',weekly:'שבועי',biweekly:'דו שבועי',threeWeeks:'כל 3 שבועות',monthly:'חודשי',unknown:'טרם אומת',adult:'18 ומעלה',minor:'מתחת ל-18'};
const stages={incomplete:'חסרים פרטים',minorReview:'נדרש בירור קטין',consentPending:'טרם תועדה הסכמה',prepared:'פרטי הכנה הושלמו'};
export function mountPilotRoster(panel,api){
  const box=document.createElement('section');box.className='panel ff-roster';box.dir='rtl';
  box.innerHTML='<h3>הכנת רשימת הפיילוט</h3><p>15 מקומות · 30 ימים · עד 3 מקומות FLEX. אין הגבלת גיל עסקית; הצטרפות קטינים כפופה לבירור משפטי. טיוטה פרטית למנהל בלבד. השתמש בכינויים בלבד, בלי טלפון או מייל. מסלולים ראשוניים הם הצעה לעריכה; הרשימה אינה מצרפת משתתפים, שולחת הזמנות או מפעילה מנוי.</p><div class="ff-roster-metrics"></div><p role="status" class="ff-roster-status">טרם נטענה רשימה</p><button type="button" class="ff-roster-load">טעינת רשימת הכנה</button><div class="ff-roster-rows"></div>';
  panel.append(box);
  const rows=box.querySelector('.ff-roster-rows'),metrics=box.querySelector('.ff-roster-metrics'),status=box.querySelector('.ff-roster-status'),load=box.querySelector('.ff-roster-load');
  let snapshot=null,busy=false;
  const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
  function setBusy(value){busy=value;load.disabled=value;rows.querySelectorAll('button,input,select').forEach(e=>e.disabled=value);}
  function render(data,selected=0){
    if(data.mode!=='test'||data.grantsAccess!==false||data.externalReleaseApproved!==false||data.slots?.length!==15||data.flexCapacity!==3||!Number.isSafeInteger(data.flexPlanned)||data.flexPlanned<0||data.flexPlanned>3||!Number.isInteger(data.revision))throw Error('Invalid roster');
    snapshot=data;metrics.replaceChildren();rows.replaceChildren();
    for(const [name,value] of [['FLEX מתוכננים',data.flexPlanned+'/'+data.flexCapacity],['הכנה מלאה',data.counts.prepared],['בירור קטינים',data.counts.minorReview],['הסכמה חסרה',data.counts.consentPending],['פרטים חסרים',data.counts.incomplete]]){
      const cell=el('div');cell.append(el('strong',String(value)),el('small',name));metrics.append(cell);
    }
    for(const s of data.slots){
      const card=el('details');card.className='ff-roster-seat';card.open=s.slot===selected;
      const heading=el('summary',s.slot+'. '+(s.alias||'מקום ללא כינוי')+' · '+(labels[s.plan]||'')+' · '+stages[describeSlot(s)]);card.append(heading);
      const form=el('form');const alias=el('input');alias.value=s.alias;alias.maxLength=32;alias.placeholder='כינוי פנימי';alias.autocomplete='off';
      const field=(name,input)=>{const l=el('label',name);l.append(input);form.append(l);return input;};field('כינוי',alias);
      function select(name,options,value){const control=el('select');for(const v of options)control.add(new Option(v==='none'&&name==='סוג חיוב'?'ללא חיוב':labels[v],v));control.value=value;return field(name,control);}
      const plan=select('מסלול',['unset','BASIC','PLUS','VIP','FLEX10','FLEX11','FLEX12','none'],s.plan),bill=select('סוג חיוב',['unset','once','none',...(s.billing==='recurring'?['recurring']:[])],s.billing),freq=select('תדירות',['unset','weekly','biweekly','threeWeeks','monthly'],s.frequency),age=select('גיל לפי בירור',['unknown','adult','minor'],s.age);
      plan.onchange=()=>{bill.value=plan.value==='none'?'none':plan.value==='unset'?'unset':isFlexPlan(plan.value)?'once':bill.value==='none'?'unset':bill.value;};
      const consent=el('input');consent.type='checkbox';consent.checked=s.consent;field('תועדה הסכמה להשתתפות (סימון ידני בלבד)',consent);
      const note=el('p','בפיילוט אין חיוב אוטומטי; אם נשמרה הצעה ישנה, יש לשנות לתשלום ידני. קטינים נשארים בבירור גם אם סומנה הסכמה. אין כאן אישור משפטי או אישור שחרור.');form.append(note);
      const save=el('button','שמירת טיוטה');save.type='submit';form.append(save);card.append(form);rows.append(card);
      form.onsubmit=async e=>{
        e.preventDefault();if(busy||!snapshot)return;if(bill.value==='recurring'){status.textContent='יש לבחור תשלום ידני או ללא מנוי';return;}setBusy(true);status.textContent='שומר טיוטה…';
        try{const {data:next}=await api.post('/api/admin/pilot/roster',{expectedRevision:snapshot.revision,slot:{slot:s.slot,alias:alias.value.trim(),plan:plan.value,billing:bill.value,frequency:freq.value,age:age.value,consent:consent.checked}});render(next,s.slot);status.textContent='הטיוטה נשמרה · לא ניתנה גישה';}
        catch(e){status.textContent=e?.response?.data?.error||'השמירה לא אומתה. בדוק פרטים וכינוי ייחודי, או טען מחדש אם הרשימה השתנתה.';}finally{setBusy(false);}
      };
    }
  }
  load.onclick=async()=>{if(busy)return;setBusy(true);status.textContent='טוען רשימה…';try{const {data}=await api.get('/api/admin/pilot/roster');render(data);status.textContent='רשימת הכנה נטענה · '+data.counts.prepared+'/15 מוכנים מבחינת פרטים בלבד · אין אישור שחרור';}catch{status.textContent='לא ניתן לטעון את הרשימה';}finally{setBusy(false);}};
  return {box,loadIfNeeded:()=>{if(!snapshot&&!busy)load.click();}};
}
