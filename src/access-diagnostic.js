// Test-mode only; never print response bodies or identifiers.
export function mountAccessDiagnostic(parent,api,stillCurrent){
  const box=document.createElement('details');box.className='panel';box.dir='rtl';
  const heading=document.createElement('summary');heading.textContent='בדיקת אבטחה לפיילוט';
  const note=document.createElement('p');note.textContent='בדיקת חסימת פעולות מנהל בחשבון לקוח. ללא תשלום, שינוי נתונים או הצגת מידע של מנהל.';
  const button=document.createElement('button');button.type='button';button.textContent='בדיקת הרשאות חשבון לקוח';
  const result=document.createElement('div');result.setAttribute('role','status');
  const checks=[
    ['מצב כספת Calmark','GET','/api/admin/calmark-vault'],
    ['קריאת גיבוי מוצפן','GET','/api/admin/calmark-vault/data'],
    ['שמירת גיבוי — בקשת בדיקה ריקה','POST','/api/admin/calmark-vault'],
    ['מחיקה — בקשת בדיקה ללא אישור','POST','/api/admin/calmark-vault/clear'],
    ['רשימת פיילוט','GET','/api/admin/pilot/roster'],
    ['מרכז בקרת הפיילוט','GET','/api/admin/pilot/overview'],
    ['אבחון חשבונות','GET','/api/admin/qa/acceptance-account'],
    ['מצב הפעלה מסחרית','GET','/api/admin/paid-pilot/status']
  ];
  const bounded=work=>{
    let timer;
    return Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),8000);})]).finally(()=>clearTimeout(timer));
  };
  const line=text=>{const p=document.createElement('p');p.textContent=text;result.append(p);};
  const active=()=>box.isConnected&&stillCurrent();
  async function verifyAccount(){
    const {data}=await bounded(()=>api.get('/api/pilot/access'));
    if(data?.owner!==false)throw Error('Not a verified non-owner');
  }
  button.onclick=async()=>{
    if(button.disabled||!active())return;
    button.disabled=true;result.replaceChildren();let pass=0,fail=0,unknown=0;
    try{
      await verifyAccount();
      for(const [label,method,path] of checks){
        if(!active())return;
        let status;
        try{
          // Empty payload cannot satisfy vault write or clear validation.
          await bounded(()=>method==='GET'?api.get(path):api.post(path,{}));
          status=200;
        }catch(e){status=e?.response?.status;}
        if(!active())return;
        if(status===403){pass++;line('✓ '+label+' — נחסם (403)');}
        else if(status===200||status===400||status===404||status===409){fail++;line('× '+label+' — חסימת מנהל לא אומתה ('+status+')');}
        else{unknown++;line('○ '+label+' — תוצאה לא ודאית'+(Number.isInteger(status)?' ('+status+')':''));}
      }
      if(!active())return;
      await verifyAccount();
      if(active())line(pass+'/'+checks.length+' חסימות אומתו · '+fail+' חריגות · '+unknown+' לא אומתו. '+(pass===checks.length?'כל הבקשות נחסמו בחשבון הנוכחי.':'אין אישור מלא לאבטחה.'));
    }catch{if(active())line('לא ניתן לאמת חשבון לקוח מחובר לפני ואחרי הבדיקה. אין אישור תקינות.');}
    finally{button.disabled=false;}
  };
  box.append(heading,note,button,result);parent.append(box);
}
