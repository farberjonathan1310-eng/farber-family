export function mountCalmarkVault(panel,el,api,cryptoHelpers){
  const {seal,unseal,getRows,setRows}=cryptoHelpers;
  const title=el('h3','כספת Calmark מוצפנת · מנהל בלבד');
  const note=el('p','שמירה אופציונלית של גיבוי מוצפן בשרת. סיסמת הגיבוי ופרטים גלויים נשארים במכשיר. יש לוודא שיש לך הרשאה לשימוש ולאחסון המידע. אין יצירת חשבונות או מנויים.');
  const status=el('p','טרם נבדק מצב הכספת');status.setAttribute('role','status');
  const secret=el('input');secret.type='password';secret.autocomplete='new-password';secret.placeholder='סיסמת הצפנה פרטית, לפחות 14 תווים';
  const check=el('input');check.type='checkbox';const label=el('label',' אני מאשר שמירה של המאגר המוצפן בשרת');label.prepend(check);
  let current=null,busy=false,generation=0,pending=null;
  const buttons=[];
  const base='/api/admin/calmark-vault';
  const toBase64=bytes=>{let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(raw);};
  const fromBase64=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
  const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),c=>c.toString(16).padStart(2,'0')).join('');
  function show(data){
    if(!data||data.encryptedOnly!==true||!Number.isSafeInteger(data.revision)||typeof data.exists!=='boolean')throw Error('Invalid vault response');
    current=data;status.textContent=data.exists?'גיבוי מוצפן שמור · גרסה '+data.revision+' · '+data.updatedAt:'אין גיבוי שמור בכספת';
  }
  function button(text,fn){
    const b=el('button',text);b.type='button';buttons.push(b);
    b.onclick=async()=>{
      if(busy)return;
      const password=secret.value,confirmed=check.checked,token=++generation;
      busy=true;buttons.forEach(x=>x.disabled=true);status.textContent='בודק…';
      try{await fn(password,confirmed,()=>token===generation&&panel.isConnected);}
      catch{if(token===generation)status.textContent='הפעולה לא אומתה. בדוק הרשאה, סיסמה ומצב הכספת. אין לבצע שמירה נוספת לפני בדיקת מצב.';}
      finally{secret.value='';check.checked=false;busy=false;buttons.forEach(x=>x.disabled=false);}
    };return b;
  }
  const refresh=button('בדיקת מצב הכספת',async(_,__,valid)=>{
    const {data}=await api.get(base);
    if(valid()){
      show(data);
      if(pending&&data.digest===pending.digest){pending=null;status.textContent+=' · השמירה הקודמת אותרה';}
      else if(pending){status.textContent+=' · שמירה קודמת לא אומתה; ניתן לבדוק שוב או לנסות את אותה בקשה';}
    }
  });
  const save=button('שמירת גיבוי מוצפן בשרת',async(password,confirmed,valid)=>{
    if(!confirmed){status.textContent='נדרש אישור שמירה מפורש';return;}
    const {data:before}=await api.get(base);
    if(!valid())return;show(before);
    if(pending){
      if(before.digest===pending.digest){pending=null;status.textContent+=' · שמירה אומתה';return;}
      if(before.revision!==pending.revision){status.textContent='גרסת הכספת השתנתה; השמירה הקודמת דורשת בירור';return;}
    }else{
      const rows=getRows();
      if(!rows.length||Array.from(password).length<14){status.textContent='יש לטעון מאגר ולהזין סיסמה באורך 14 תווים לפחות';return;}
      if(before.exists&&!confirm('להחליף את הגיבוי השמור בכספת? שמור קודם עותק מקומי.'))return;
      const bytes=await seal(rows,password),restored=await unseal(bytes,password);
      if(!valid())return;
      if(JSON.stringify(restored)!==JSON.stringify(rows))throw Error('Local restore mismatch');
      const ciphertext=toBase64(bytes);
      if(ciphertext.length>960000){status.textContent='הגיבוי גדול ממגבלת הכספת. שמור גיבוי מקומי.';return;}
      pending={ciphertext,digest:await digest(ciphertext),revision:before.revision};
    }
    if(!valid())return;
    const {data}=await api.post(base,{ciphertext:pending.ciphertext,expectedRevision:pending.revision,confirmed:true});
    if(!valid())return;
    if(data.digest!==pending.digest||data.encryptedOnly!==true)throw Error('Unverified save');
    const {data:verified}=await api.get(base+'/data');
    if(!valid())return;
    if(verified.ciphertext!==pending.ciphertext||verified.digest!==pending.digest)throw Error('Readback mismatch');
    pending=null;show(data);status.textContent+=' · קריאה חוזרת זהה אומתה';
  });
  const open=button('שחזור מהכספת לניתוח מקומי',async(password,_,valid)=>{
    if(Array.from(password).length<14){status.textContent='נדרשת סיסמת הגיבוי';return;}
    const {data}=await api.get(base+'/data');
    if(!valid())return;
    if(data.encryptedOnly!==true||typeof data.ciphertext!=='string'||data.digest!==await digest(data.ciphertext))throw Error('Integrity failed');
    const rows=await unseal(fromBase64(data.ciphertext),password);
    if(valid()){setRows(rows);show(data);status.textContent+=' · '+rows.length+' רשומות שוחזרו במכשיר';}
  });
  const remove=button('מחיקת הגיבוי מהכספת הפעילה',async(_,__,valid)=>{
    if(pending){status.textContent='יש לברר תחילה את השמירה הקודמת';return;}
    const {data:before}=await api.get(base);
    if(!valid())return;
    if(!before.exists){show(before);return;}
    if(!confirm('למחוק את הגיבוי מהכספת הפעילה? עותק מקומי לא יימחק.'))return;
    const {data}=await api.post(base+'/clear',{expectedRevision:before.revision,confirmed:true});
    if(valid()){show(data);if(data.exists)throw Error('Not removed');status.textContent='הכספת הפעילה נוקתה. אין אימות מחיקה מגיבויי תשתית.';}
  });
  window.addEventListener('pagehide',()=>{generation++;secret.value='';check.checked=false;pending=null;current=null;},{once:true});
  panel.append(title,note,refresh,secret,label,save,open,remove,status);
}
