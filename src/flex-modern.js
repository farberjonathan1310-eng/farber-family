import './flex-modern.css';

const node = (tag, cls, value) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (value !== undefined) n.textContent = String(value);
  return n;
};
const icon = (kind) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  n.setAttribute('viewBox', '0 0 32 32');
  n.setAttribute('fill', 'none');
  n.setAttribute('stroke', 'currentColor');
  n.setAttribute('stroke-width', '1.7');
  n.setAttribute('stroke-linecap', 'round');
  n.setAttribute('stroke-linejoin', 'round');
  n.setAttribute('aria-hidden', 'true');
  const paths = {
    gift: 'M5 13h22v15H5z M3 8h26v5H3z M16 8v20 M16 8C5 9 5-2 12 3L16 8 M16 8C27 9 27-2 20 3L16 8',
    lock: 'M7 14h18v15H7z M10 14V9a6 6 0 0 1 12 0v5 M16 20v4',
    unlock: 'M7 14h18v15H7z M10 14V9a6 6 0 0 1 12 0 M16 20v4',
    check: 'M7 16l6 6L26 9',
    cross: 'M9 9l14 14 M23 9L9 23',
    clock: 'M16 3a13 13 0 1 0 0 26 13 13 0 1 0 0-26 M16 8v9l6 3',
    layers: 'M16 4 29 11 16 18 3 11Z M3 17l13 7 13-7 M3 23l13 7 13-7'
  };
  const p = document.createElementNS(n.namespaceURI, 'path');
  p.setAttribute('d', paths[kind] || paths.clock);
  n.append(p);
  return n;
};
export function flexDisplay(m) {
  const paid = Math.max(0, Number(m.remaining) || 0);
  const gift = m.review ? 'review' : m.giftState;
  const bonus = !m.closed && !m.review && (gift === 'locked' || gift === 'available') ? 1 : 0;
  return { paid, gift, count: m.closed ? 0 : paid + bonus,
    pct: Math.min(100, Math.max(0, Math.round(100*(m.paidCompleted??m.paidUsed)/m.paidQuota))),
    countdown: gift === 'available' ? m.giftDaysLeft : m.daysLeft };
}
export function modernFlexCard(m, name, userId, flip = false) {
  const d = flexDisplay(m);
  const card = node(flip ? 'button' : 'div', 'ff-flex-modern');
  if (flip) { card.type = 'button'; card.setAttribute('aria-label', 'היפוך כרטיס FLEX'); card.setAttribute('aria-pressed','false'); }
  card.dir = 'ltr';
  const front = node('div','ff-flex-face ff-flex-front');
  const watermark = icon('layers');
  watermark.setAttribute('class','ff-flex-watermark');
  watermark.setAttribute('stroke-width','0.75');
  const diagonal = node('div','ff-flex-diagonal');
  const left = node('div','ff-flex-left');
  left.append(node('small','','FARBER FAMILY'),node('strong','','FLEX'),node('span','','YOUR OWN PACE'));
  const right = node('div','ff-flex-right');
  const label = m.closed ? 'COMPLETED' : d.gift==='available' ? 'GIFT AVAILABLE' : d.gift==='locked' && !m.review ? 'REMAINING*' : 'PAID REMAINING';
  right.append(node('strong','ff-flex-number',d.count),node('small','',label));
  if(d.gift==='available'&&!m.closed)right.append(icon('gift'));
  const foot = node('div','ff-flex-foot');
  const member = node('div','ff-flex-name');
  const displayName=node('strong','',String(name||'MEMBER').toUpperCase());displayName.dir='auto';
  member.append(node('small','','MEMBER NAME'),displayName);
  const id = node('div','ff-flex-id');
  id.append(node('small','','MEMBER ID'),node('strong','',userId?'…'+String(userId).slice(-8).toUpperCase():'—'));
  foot.append(member,id);
  front.append(watermark,diagonal,left,right,foot);
  card.append(front);
  if (flip) {
    const back = node('div','ff-flex-face ff-flex-back');
    back.append(node('small','','FARBER FLEX'),node('strong','ff-flex-number',d.paid),node('span','','PAID CUTS REMAINING'),node('small','','הקוד האישי נמצא מתחת לכרטיס'));
    back.setAttribute('aria-hidden','true');
    card.append(back);
    card.addEventListener('click',()=>{
      const on=card.classList.toggle('ff-flex-flipped');
      card.setAttribute('aria-pressed',String(on));
      front.setAttribute('aria-hidden',String(on));
      back.setAttribute('aria-hidden',String(!on));
    });
  }
  return card;
}
export function flexProgress(m) {
  const d=flexDisplay(m);
  const section=node('div','ff-flex-stamps-panel');
  const completed=m.paidCompleted??m.paidUsed,penalties=m.penaltyCount||0;
  const row=node('div','ff-flex-progress-head');
  const copy=node('div');
  copy.append(node('strong','','יתרת תספורות בתשלום'),node('small','','בוצעו '+completed+' מתוך '+m.paidQuota));
  if(penalties)copy.append(node('small','','הופחתו עקב אי הגעה: '+penalties));
  const balance=node('strong','ff-flex-progress-count',d.paid+'/'+m.paidQuota);balance.dir='ltr';
  row.append(copy,balance);
  const stamps=node('div','ff-flex-stamps');
  stamps.dir='ltr';
  for(let i=0;i<m.paidQuota;i++){
    const used=i<completed,penalty=!used&&i<completed+penalties;
    const stamp=node('span','ff-flex-stamp'+(used?' is-filled':penalty?' is-penalty':''));
    stamp.setAttribute('aria-label','תספורת '+(i+1)+(used?' בוצעה':penalty?' הופחתה עקב אי הגעה':' טרם נוצלה'));
    stamp.append(used?icon('check'):penalty?icon('cross'):document.createTextNode(String(i+1)));
    stamps.append(stamp);
  }
  const gift=node('span','ff-flex-stamp ff-flex-bonus'+(['available','used'].includes(d.gift)?' is-filled':''));
  gift.setAttribute('aria-label','מתנה: '+d.gift);
  gift.append(icon(d.gift==='used'?'check':d.gift==='available'?'gift':d.gift==='locked'?'lock':'cross'));
  stamps.append(gift);
  const progress=node('div','ff-flex-meter');
  progress.setAttribute('role','progressbar');progress.setAttribute('aria-label','התקדמות התספורות');progress.setAttribute('aria-valuenow',String(d.pct));
  const bar=node('div');bar.style.width=d.pct+'%';progress.append(bar);
  const desc=node('div','ff-flex-progress-caption','תספורות שהושלמו · '+d.pct+'%');
  section.append(row,stamps,desc,progress);return section;
}
const played = new Set();
export function flexGiftPanel(m,userId,animate=false,preview=false) {
  const d=flexDisplay(m),state=d.gift;
  const active=state==='available'&&!m.closed;
  const panel=node('div','ff-flex-gift-panel'+(active?' is-open':''));
  panel.setAttribute('role','status');
  const visual=node('div','ff-flex-gift-visual');
  visual.append(icon(active?'gift':state==='used'?'check':state==='locked'?'lock':state==='review'?'clock':'cross'));
  const title={available:'הרווחת את זה.',used:'הכרטיסייה הושלמה',missed:m.penaltyCount?'המתנה לא תיפתח בעקבות אי הגעה':'יעד המתנה הסתיים',expired:'תוקף המתנה הסתיים',review:'המתנה בבירור מנהל',locked:'המתנה שלך מחכה לך'}[state]||'מצב המתנה בבירור';
  const detail={available:'תספורת המתנה שלך נפתחה!',used:'כל התספורות והמתנה מומשו.',missed:m.penaltyCount?'תספורת שהופחתה עקב אי הגעה אינה נחשבת כתספורת שבוצעה. יתרת התספורות שלא הופחתו נשמרת.':'התספורות ששילמת עליהן נשארות שלך.',expired:'חלון מימוש המתנה הסתיים.',review:'פנה למנהל לבירור.',locked:'עוד '+d.paid+' תספורות לפתיחת המתנה'}[state]||'';
  panel.append(visual,node('h3','',title),node('p','',detail));
  if((active||state==='locked')&&!m.closed){
    const countdown=node('div','ff-flex-countdown');
    countdown.append(node('small','',active?'זמן שנותר למימוש המתנה':'זמן שנותר להשלמת היעד'),node('strong','',Number.isFinite(d.countdown)?String(Math.max(0,d.countdown)).padStart(2,'0'):'—'),node('span','','ימים נותרו'));
    if(Number.isFinite(d.countdown)&&d.countdown<=3)countdown.classList.add('is-urgent');
    countdown.append(node('small','',active?'תוקף עד '+(m.giftExpiry||'—'):'יעד '+(m.goal||'—')));
    panel.append(countdown);
  }
  if(active&&animate&&(preview||(userId&&m.passId))){
    let first=preview;
    if(!preview){
      const key='ff-flex-unlock-v1:'+userId+':'+m.passId;
      try{if(!played.has(key)&&!localStorage.getItem(key)){localStorage.setItem(key,'1');first=true;}}catch{first=!played.has(key);}
      played.add(key);
    }
    if(first){
      const lock=node('div','ff-flex-lock-animation');
      const drawing=icon('lock');
      drawing.firstChild.setAttribute('d','M7 14h18v15H7z M16 20v4');
      const shackle=document.createElementNS(drawing.namespaceURI,'path');
      shackle.setAttribute('d','M10 14V9a6 6 0 0 1 12 0v5');
      shackle.setAttribute('class','ff-flex-shackle');
      drawing.append(shackle);
      lock.append(drawing);visual.prepend(lock);
      panel.classList.add('ff-flex-animate');
    }
  }
  return panel;
}
