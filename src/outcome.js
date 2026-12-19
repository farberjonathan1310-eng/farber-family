export function showOutcome(title,message,kind='success',options={}){
  const prior=document.querySelector('.ff-outcome');if(prior?.open)prior.close();if(prior)prior.remove();
  const dialog=document.createElement('dialog');dialog.className='ff-outcome '+kind+(kind==='success'&&options.signature?' ff-signature':'');dialog.dir='rtl';dialog.setAttribute('aria-labelledby','ff-outcome-title');
  const close=document.createElement('button');close.type='button';close.className='ff-outcome-close';close.textContent='×';close.setAttribute('aria-label','סגירה');
  const emblem=document.createElement('div');emblem.className='ff-outcome-emblem';emblem.setAttribute('aria-hidden','true');
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 64 64');
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',kind==='success'?'M16 33l11 11 22-25':'M32 15v22 M32 46v2');path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','4');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');svg.append(path);emblem.append(svg);
  if(kind==='success'&&options.signature){for(let i=0;i<16;i++){const ray=document.createElement('span');ray.className='ff-signature-ray';ray.style.setProperty('--angle',i*22.5+'deg');ray.style.setProperty('--len',(18+i*7%24)+'px');ray.style.setProperty('--delay',(.78+i%4*.035)+'s');emblem.append(ray);}for(let i=0;i<32;i++){const dot=document.createElement('span');dot.className='ff-signature-particle';dot.style.setProperty('--angle',i*137.5+'deg');dot.style.setProperty('--distance',(75+i*17%53)+'px');dot.style.setProperty('--size',(2+i%3)+'px');dot.style.setProperty('--delay',(.8+i%5*.04)+'s');emblem.append(dot);}}else if(kind==='success'){for(let i=0;i<12;i++){const dot=document.createElement('span');dot.className='ff-outcome-spark';dot.style.setProperty('--angle',i*30+'deg');dot.style.setProperty('--distance',(i%2?67:87)+'px');emblem.append(dot);}}
  const heading=document.createElement('h2');heading.id='ff-outcome-title';heading.textContent=title;
  const detail=document.createElement('p');detail.textContent=message;
  const note=document.createElement('small');note.textContent=options.note||'סביבת בדיקה · ללא חיוב אמיתי';
  const done=document.createElement('button');done.type='button';done.className='ff-outcome-done';done.textContent='סיום';
  dialog.append(close,emblem,heading,detail,note,done);document.body.append(dialog);
  close.onclick=done.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  try{dialog.showModal();done.focus({preventScroll:true});}catch{dialog.remove();alert(title+'\n'+message);}
}
