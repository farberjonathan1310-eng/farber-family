export function mountOnboarding(parent,{api,user,mode,state,refresh,editing=false}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const section=el('section');section.className='panel profile-editor';section.id='memberOnboarding';section.dir='rtl';
 section.append(el('small','FARBER FAMILY'),el(editing?'h2':'h1',editing?'פרטי החברות שלי':'נעים להכיר!'),el('p',editing?'אפשר לעדכן את פרטי החשבון שלך כאן.':'לפני הכניסה למועדון, נשלים את הפרטים שלך פעם אחת.'));
 if(mode==='test')section.append(el('p','סביבת בדיקה בלבד: הזן שמות פיקטיביים ומספר בדיקה 0000001234. אין להזין פרטי לקוחות אמיתיים.'));
 const form=el('form');form.noValidate=true;section.append(form);
 const profile=state?.profile||{};
 const field=(label,key,type,required,placeholder)=>{const l=el('label',label),i=el('input');i.name=key;i.type=type;i.required=required;i.value=profile[key]||'';if(placeholder)i.placeholder=placeholder;i.autocomplete='off';l.append(i);form.append(l);return i;};
 const first=field('שם פרטי *','firstName','text',true,mode==='test'?'דניאל':'');first.maxLength=50;first.autocomplete=mode==='paid'?'given-name':'off';
 const last=field('שם משפחה *','lastName','text',true,mode==='test'?'ישראלי':'');last.maxLength=50;last.autocomplete=mode==='paid'?'family-name':'off';
 const mobile=field('מספר טלפון *','phone','tel',true,mode==='test'?'0000001234':'050-1234567');mobile.inputMode='tel';mobile.dir='ltr';mobile.maxLength=20;mobile.autocomplete=mode==='paid'?'tel':'off';
 const email=field('כתובת מייל (מההתחברות)','email','email',false,'');email.value=state?.email||user?.email||'';email.readOnly=true;email.dir='ltr';
 const birth=field('תאריך לידה (רשות)','birthDate','date',false,'');birth.max=new Date().toISOString().slice(0,10);birth.min='1900-01-01';
 const english=field('שם מלא באנגלית על הכרטיס (רשות)','cardNameEnglish','text',false,'Daniel Israeli');english.dir='ltr';english.maxLength=60;
 if(!editing)form.append(el('p','מספר הטלפון נשמר ליצירת קשר בלבד ואינו מאומת ב-SMS. ההתחברות נשארת דרך המייל.'));
 const submit=el('button',editing?'שמירת הפרטים':'שמירה והמשך למועדון');submit.type='submit';form.append(submit);
 const status=el('p');status.setAttribute('role','status');status.id='onboardingFeedback';form.append(status);
 const fields=[first,last,mobile,birth,english];for(const i of fields){i.setAttribute('aria-describedby',status.id);i.addEventListener('input',()=>{i.removeAttribute('aria-invalid');status.textContent='';});}
 const invalid=(i,message)=>{i.setAttribute('aria-invalid','true');status.textContent=message;i.focus();return false;};
 const validName=v=>v.length<=50&&/^[\p{L}\p{M}][\p{L}\p{M} .’'-]*$/u.test(v);
 const validate=()=>{for(const i of fields)i.removeAttribute('aria-invalid');if(!first.value.trim())return invalid(first,'יש למלא שם פרטי.');if(!validName(first.value.trim()))return invalid(first,'יש להזין שם פרטי תקין.');if(!last.value.trim())return invalid(last,'יש למלא שם משפחה.');if(!validName(last.value.trim()))return invalid(last,'יש להזין שם משפחה תקין.');let n=mobile.value.trim().replace(/[ ()-]/g,'');if(mode==='paid'){if(n.startsWith('+972'))n='0'+n.slice(4);else if(n.startsWith('972'))n='0'+n.slice(3);}if(!(mode==='test'?/^000000\d{4}$/:/^05\d{8}$/).test(n))return invalid(mobile,mode==='test'?'יש להזין מספר בדיקה תקין, לדוגמה 0000001234.':'יש להזין מספר טלפון נייד ישראלי תקין.');if(birth.validity.badInput||(birth.value&&(birth.value<birth.min||birth.value>birth.max)))return invalid(birth,'יש לבחור תאריך לידה תקין או להשאיר ריק.');const en=english.value.trim().replace(/\s+/g,' ');if(en&&(!/^[A-Za-z][A-Za-z .'-]{0,59}$/.test(en)||!/[A-Za-z] [A-Za-z]/.test(en)))return invalid(english,'יש להזין שם פרטי ומשפחה באנגלית או להשאיר ריק.');return true;};
 if(!editing){const logout=el('button','התנתקות');logout.type='button';logout.dataset.action='serverLogout';section.append(logout);}
 form.onsubmit=async e=>{e.preventDefault();if(submit.disabled||!validate())return;submit.disabled=true;status.textContent='שומר פרטים…';try{
   const {data}=await api.post('/api/onboarding/'+mode,{firstName:first.value,lastName:last.value,phone:mobile.value,birthDate:birth.value,cardNameEnglish:english.value,expectedRevision:profile.revision??-1});
   if(data.mode!==mode||data.saved!==true||data.complete!==true)throw Error('Unverified');
   status.textContent='הפרטים נשמרו';await refresh();
 }catch(err){status.textContent=err?.response?.data?.error||'שמירת הפרטים לא אומתה. יש לבדוק את הפרטים ולנסות שוב.';}finally{submit.disabled=false;}};
 parent.append(section);
}
