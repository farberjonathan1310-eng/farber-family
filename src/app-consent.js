import './app-consent.css';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
function documents(parent,state){const c=state?.consent;if(!c||!Array.isArray(c.terms)||!Array.isArray(c.privacy)){parent.append(el('p','לא ניתן לטעון את המסמכים. יש לרענן.'));return false;}for(const [title,parts] of [['תנאי שימוש ותקנון המועדון 2027',c.terms],['מדיניות הפרטיות',c.privacy]]){const detail=el('details');detail.className='ff-consent-document';detail.append(el('summary',title));for(const [name,body] of parts)detail.append(el('h3',name),el('p',body));parent.append(detail);}return true;}
export function mountConsent(parent,{api,state,mode,refresh}){
 const box=el('section');box.className='panel ff-consent';box.dir='rtl';parent.append(box);
 box.append(el('div','FARBER FAMILY'),el('small','PRIVATE MEMBERS CLUB'),el('h1','ברוכים הבאים למועדון'),el('p','לפני שמתחילים, יש לאשר את תנאי השימוש ומדיניות הפרטיות.'));
 if(mode==='test'||state?.consent?.draft)box.append(el('p','טיוטת 2027 לצורכי בדיקה בלבד. טרם אושרה להפעלה מסחרית; אין התחייבות מסחרית או חיוב.'));
 if(!documents(box,state))return;
 const form=el('form');box.append(form);
 const field=label=>{const l=el('label'),i=el('input');i.type='checkbox';i.checked=false;l.className='ff-consent-choice';l.append(i,el('span',label));form.append(l);return i;};
 const terms=field('קראתי ואני מסכים לתנאי השימוש ולתקנון המועדון.'),privacy=field('קראתי את מדיניות הפרטיות.'),marketing=field('אני מעוניין לקבל מבצעים והטבות (לא חובה).');
 const button=el('button','אישור והמשך');button.type='submit';button.disabled=true;form.append(button);const status=el('p');status.setAttribute('role','status');form.append(status);
 let busy=false;const sync=()=>{button.disabled=busy||!terms.checked||!privacy.checked;};terms.onchange=privacy.onchange=sync;
 form.onsubmit=async e=>{e.preventDefault();if(busy||!terms.checked||!privacy.checked)return;busy=true;sync();status.textContent='שומר את האישור…';try{const c=state.consent,{data}=await api.post('/api/onboarding/'+mode,{action:'acceptTerms',terms:true,privacy:true,marketing:marketing.checked,termsVersion:c.termsVersion,privacyVersion:c.privacyVersion});if(data?.mode!==mode||data.saved!==true||data.consent?.accepted!==true||data.consent.termsVersion!==c.termsVersion||data.consent.privacyVersion!==c.privacyVersion)throw Error('Consent not verified');await refresh();}catch{status.textContent='האישור לא אומת. אפשר לנסות שוב או לרענן.';}finally{busy=false;sync();}};
 const logout=el('button','התנתקות');logout.type='button';logout.dataset.action='serverLogout';logout.className='ff-consent-logout';box.append(logout,el('small','TERMS & CONDITIONS · 2027'));
}
export function mountAcceptedDocuments(parent,state){const box=el('section');box.className='panel ff-consent-profile';box.dir='rtl';box.append(el('h2','תנאי שימוש ופרטיות'));if(state?.consent?.draft)box.append(el('p','טיוטה לצורכי בדיקה בלבד; טרם אושרה להפעלה מסחרית.'));if(documents(box,state)&&state.consent.acceptedAt)box.append(el('small','אושר: '+new Date(state.consent.acceptedAt).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'})+' · '+state.consent.termsVersion));parent.append(box);}
