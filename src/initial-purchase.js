// Shared owner-only controls; the server independently validates all amounts.
export function initialPurchaseControls(parent){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
 const box=el('div');box.className='panel';
 const cut=el('input');cut.type='checkbox';const cl=el('label',' התספורת של היום כלולה ברכישה');cl.prepend(cut);
 const paid=el('input');paid.type='checkbox';const pl=el('label',' כבר התקבלו 100 ₪ עבור התספורת');pl.prepend(paid);
 const channel=el('select');channel.add(new Option('מזומן','cash'));channel.add(new Option('מסוף אשראי','terminal'));
 const ref=el('input');ref.placeholder='אסמכתת התשלום הקודם';ref.maxLength=50;ref.dir='ltr';
 const details=el('div');details.append(pl,channel,ref);
 const summary=el('p');summary.setAttribute('role','status');box.append(cl,details,summary);parent.append(box);
 let total=null,available=true;
 function refresh(){box.hidden=!available;details.hidden=!cut.checked;channel.hidden=ref.hidden=!cut.checked||!paid.checked;
 const due=total===null?null:Math.round((total-(cut.checked&&paid.checked?100:0))*100)/100;
 summary.textContent=due===null?'יש לאמת את מחיר הרכישה':due<0?'נדרש בירור מנהל: התשלום הקודם גבוה מהמחיר לאחר ההטבות':'מחיר כולל: '+total+' ₪ · לתשלום עכשיו: '+due+' ₪'+(cut.checked?' · מימוש תספורת אחת':' · ללא מימוש');
 }
 cut.onchange=()=>{if(!cut.checked)paid.checked=false;refresh();};paid.onchange=refresh;
 function reset(){cut.checked=paid.checked=false;ref.value='';refresh();}
 return {box,cut,paid,channel,ref,refresh,reset,setQuote(value,can=true){total=value;available=can;if(!can)reset();refresh();},
 lock(v){cut.disabled=paid.disabled=channel.disabled=ref.disabled=v;},
 restore(b){cut.checked=b.initialCut===true;paid.checked=!!b.priorPayment;channel.value=b.priorPayment?.channel||'cash';ref.value=b.priorPayment?.reference||'';refresh();},
 payload(price){if(!available||!cut.checked)return {};if(!paid.checked)return {initialCut:true,collectedNow:price};if(!ref.value.trim()||price<100)throw Error('יש להזין אסמכתת תשלום קודם תקינה');return {initialCut:true,priorPayment:{amount:100,channel:channel.value,reference:ref.value.trim().toUpperCase()},collectedNow:Math.round((price-100)*100)/100};}};
}
