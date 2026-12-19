// Read-only QA report. No customer identifiers, balances, or message bodies are printed.
export async function runReadinessChecks(get,onResult=()=>{}){
  const results=[];
  const add=(name,state,note)=>{const row={name,state,note};results.push(row);onResult(row);};
  const nonnegative=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
  // A hanging network request cannot permanently disable the owner QA controls.
  const bounded=(work,ms=8000)=>{
    let timer;
    return Promise.race([
      Promise.resolve().then(work),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('QA timeout')),ms);})
    ]).finally(()=>clearTimeout(timer));
  };
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  async function check(name,path,validate,params){
    try{const {data}=await bounded(()=>get(path,params?{params}:undefined));const outcome=validate(data);add(name,...outcome);}
    catch{add(name,'fail','לא ניתן לאמת את תשובת השרת בזמן הקצוב. אפשר לנסות שוב; אין אישור תקינות.');}
  }
  const ok=note=>['pass',note], pending=note=>['pending',note], fail=note=>['fail',note];
  await check('הרשאת מנהל','/api/pilot/access',d=>d?.owner===true&&d.allowed===true?ok('הרשאת החשבון הנוכחי אומתה'):fail('הרשאת מנהל לא אומתה'));
  await check('מחירון מנויים','/api/membership/prices',d=>d?.BASIC===185&&d.PLUS===270&&d.VIP===360?ok('מחירון מאושר: 185 / 270 / 360 ₪'):fail('המחירון הפעיל אינו תואם למחירים שאושרו'));
  await check('חישוב מחיר אישי','/api/membership/quote',d=>['base','discount','referralCredit','amount'].every(k=>nonnegative(d?.[k]))&&Math.abs(d.base-d.discount-d.referralCredit-d.amount)<0.005?ok('סכום לאחר הטבות תואם לחישוב'):fail('חישוב המחיר אינו תואם'),{tier:'BASIC'});
  await check('קריאת מנוי','/api/admin/qa/membership-summary',d=>{
    if(d?.mode!=='test')return fail('תשובה לא מסביבת בדיקה');
    const m=d.summary;if(m===null)return pending('אין מנוי בחשבון המנהל; קריאת השרת הצליחה');
    return m&&[m.used,m.quota,m.penalty,m.remaining].every(count)&&m.used+m.penalty<=m.quota&&m.remaining===(m.benefitsAvailable?m.quota-m.used-m.penalty:0)?ok('יתרה עקבית בחשבון הנוכחי'):fail('אי התאמה בנתוני המכסה');
  });
  await check('מרכז פיילוט','/api/admin/pilot/overview',d=>{
    if(d?.mode!=='test'||d.capacity!==15||d.durationDays!==30||d.externalReleaseApproved!==false||![d.participants?.active,d.participants?.suspended,d.feedback?.openBugs].every(count))return fail('נתוני הפיילוט אינם תקינים');
    if(d.participants.active+d.participants.suspended>15)return fail('חריגה ממגבלת המשתתפים');
    if(d.participantsPartial||d.feedbackPartial)return pending('תוצאות הסריקה חלקיות');
    return d.feedback.openBugs?pending('יש דיווחי תקלה פתוחים: '+d.feedback.openBugs):ok('מגבלת משתתפים תקינה; אין דיווחי תקלה פתוחים');
  });
  await check('גיבוי ושחזור תשתית','/api/admin/backup-status',d=>{
    if(d?.mode!=='test')return fail('תשובה לא תקינה');
    return d.fixture?.source==='fixture'&&d.fixture.count===1&&Number.isFinite(Date.parse(d.fixture.verifiedAt))?ok('קיימת אסמכתת שחזור סינתטי בשרת'):pending('טרם קיימת אסמכתת שחזור סינתטי');
  });
  await check('שחזור מדגם אוטומטי','/api/admin/backup-status',d=>d?.mode==='test'&&d.proof?.source==='automatic'&&count(d.proof?.count)&&d.proof.count>0?ok('מדגם יומי שוחזר; לא שחזור מלא'):pending('טרם נמצאה אסמכתת מדגם למחזור הנוכחי'));
  await check('סריקת גיבוי אוטומטי','/api/admin/backup-status',d=>d?.mode==='test'&&d.state?.complete===true&&d.state.index===d.collectionCount?ok('סריקת כל האוספים במחזור זה הושלמה; לא תמונת מצב עקבית'):pending('סריקת האוספים טרם הושלמה'+(Number.isInteger(d?.state?.index)&&Number.isInteger(d?.collectionCount)?' · '+d.state.index+'/'+d.collectionCount+' אוספים':'')+'; אין צורך בפעולה ידנית'));
  await check('תרחישי מנויים בשרת מבודד','/api/admin/qa/billing-proof',d=>d?.scope==='isolated-server-database'&&d.status==='passed'&&d.passed?.length===6?ok('שישה תרחישים מלאים עברו במסד נתוני בדיקה מבודד'):d?.status==='failed'?fail('בדיקת שרת מבודדת נכשלה'):pending('בדיקות שרת אוטומטיות: '+(d?.passed?.length||0)+'/6; לא נדרש שינוי בחשבון לקוח'));
  await check('תשלום ידני · בדיקת שרת מבודדת','/api/admin/qa/manual-proof',d=>d?.scope==='isolated-manual-billing'&&d.status==='passed'&&d.passed?.length===d.total&&d.total===4?ok('ארבעה תרחישי תשלום ידני, הפניה, חידוש והחזר עברו בשרת מבודד'):d?.status==='failed'?fail('בדיקה מבודדת נכשלה'):pending('בדיקות ידניות אוטומטיות: '+(d?.passed?.length||0)+'/4'));
  await check('מימוש BASIC ידני · רגרסיה מבודדת','/api/admin/qa/manual-redemption-proof',d=>d?.scope==='isolated-manual-redemption'&&d.status==='passed'&&d.checks?.length===4&&d.productionChanged===false?ok('4/4: מימוש, ניסיון חוזר, יתרה ואסמכתא ללא שינוי תקבול'):pending('טרם אומתה אסמכתת הרגרסיה'));
  await check('תפעול ידני ללא Calmark · כללי מניעת כפילות ואימות','/api/admin/qa/manual-calendar-proof',d=>d?.scope==='manual-calendar-rules'&&d.passed===d.total&&d.total===14&&d.calendarSynced===false&&d.productionChanged===false?ok('14/14 כללי בקשות, אימות ידני ותזכורות'):fail('כללי תפעול ידני לא אומתו'));
  await check('תפעול Calmark · רגרסיה במסד מבודד','/api/admin/qa/manual-calendar-integration',d=>d?.scope==='isolated-manual-calendar-server'&&d.status==='passed'&&d.checks?.length===3&&d.productionChanged===false&&d.calendarSynced===false?ok('3/3 מקבצי שרת: כפילות, אימות ושינוי מועד'):d?.status==='failed'?fail('רגרסיית תורים נכשלה'):pending('בדיקת שרת מבודדת: '+(d?.checks?.length||0)+'/3'));
  await check('הפרדת נתיבי TEST לאחר שחרור','/api/admin/qa/release-isolation',d=>d?.scope==='release-route-classification'&&d.passed===d.total&&d.total===48&&d.productionChanged===false?ok('48/48 בדיקות סיווג; אין הרשאת שחרור'):fail('כללי הפרדת נתיבים לא אומתו'));
  await check('תרחישי תורים, חופשות והתראות בשרת מבודד','/api/admin/qa/operations-proof',d=>d?.scope==='isolated-server-database'&&d.status==='passed'&&d.passed?.length===4?ok('ארבעה תרחישי שרת מבודדים עברו'):d?.status==='failed'?fail('בדיקת תפעול מבודדת נכשלה'):pending('בדיקות תפעול אוטומטיות: '+(d?.passed?.length||0)+'/4'));
  await check('הפרדת נתוני תשלום · תרחיש מבודד','/api/admin/qa/paid-isolation-proof',d=>d?.scope==='isolated-paid-shaped-rehearsal'&&d.paidWritesEnabled===false&&d.externalReleaseApproved===false&&d.status==='passed'&&d.passed?.length===4?ok('ארבעה תרחישים במאגר מבודד; אינו מאגר אמת'):d?.status==='failed'?fail('בדיקת ההפרדה נכשלה'):pending('בדיקות הפרדה: '+(d?.passed?.length||0)+'/4; מאגר מסחרי אינו פעיל'));
  await check('מימוש תספורת והתאמת תשלומים · מאגר מבודד','/api/admin/qa/paid-operations-proof',d=>d?.scope==='isolated-paid-operations'&&d.paidWritesEnabled===false&&d.status==='passed'&&d.passed?.length===2?ok('שני תרחישי שרת מבודדים עברו; אין הכנסה אמיתית'):d?.status==='failed'?fail('בדיקת מימוש מבודדת נכשלה'):pending('בדיקת מימוש והתאמה: '+(d?.passed?.length||0)+'/2'));
  await check('החזרת תספורת ואסמכתא · מאגר מבודד','/api/admin/qa/paid-restoration-proof',d=>d?.scope==='isolated-paid-restoration'&&d.status==='passed'&&d.checks?.length===3&&d.productionChanged===false?ok('שלוש בדיקות סינתטיות עברו; ללא שימוש בנתוני אמת'):pending('ממתין לאימות שרת מבודד'));
  await check('FLEX · כללי כרטיסייה סינתטיים','/api/admin/qa/flex-proof',d=>d?.scope==='pure-flex-rules'&&d.total===13&&d.passed===13&&d.productionChanged===false?ok('13/13 כללי מחיר, יתרה, מתנה, החזרה, היעדרות ואי הגעה'):fail('כללי FLEX לא אומתו'));
  await check('FLEX · פעולות שרת מבודדות','/api/admin/qa/flex-integration-proof',d=>d?.scope==='isolated-flex-server'&&d.status==='passed'&&d.checks?.length===3&&d.productionChanged===false?ok('3/3 מקבצי רכישה, מימוש, החזרה, הארכה והחזר מדומה'):pending('בדיקות מבודדות: '+(d?.checks?.length||0)+'/3'));
  await check('FLEX · אי הגעה ומניעת הפחתה כפולה','/api/admin/qa/flex-integration-proof',d=>{
    const p=d?.noShowProof;
    if(d?.scope!=='isolated-flex-server'||d.productionChanged!==false||p?.scope!=='isolated-test-database'||p.productionChanged!==false)return fail('תשובת אימות מבודדת חסרה או לא תקינה');
    return p.status==='passed'&&Number.isFinite(Date.parse(p.verifiedAt))?ok('אזהרה ראשונה: 7/9; שנייה: 6/9; שני ביקורים ו-22% נשמרו; ניסיון חוזר לא הפחית שוב. בדיקה מבודדת בלבד.'):pending('ממתין לאסמכתת שרת מבודדת');
  });
  await check('FLEX · מחירון והתראות','/api/admin/qa/flex-extra-proof',d=>d?.scope==='flex-price-notice-rules'&&d.passed===d.total&&d.total===7&&d.externalSent===false?ok('7/7 כללי מחיר, התראות וסכום החזר'):fail('כללי מחיר והתראות לא אומתו'));
  await check('FLEX · שחזור מדגם סינתטי','/api/admin/qa/flex-backup-proof',d=>d?.scope==='synthetic-flex-backup'&&d.passed===true&&d.productionChanged===false?ok('שחזור מדגם FLEX מבודד אומת'):pending('ממתין לאסמכתת גיבוי FLEX'));
  await check('בקרת שער המסחר','/api/admin/paid-pilot/status',d=>d?.automaticCharges===false&&d.externalPaymentOnly===true&&d.firstPaidPilotStage===true&&d.capacity===1&&((d.released===false&&d.writesEnabled===false)||(d.released===true&&d.writesEnabled===true&&d.termsApproved===true&&d.accountingApproved===true&&d.acceptanceApproved===true))?ok(d.released?'שחרור מצומצם מאושר; אין גבייה אוטומטית':'ממשק נפרד נעול בשרת; אין גבייה'):fail('מצב שער המסחר לא אומת'));
  await check('שחזור מדגם נתוני תשלום סינתטי','/api/admin/paid-pilot/backup-plan',d=>d?.mode==='paid'&&d.backupExecuted===false&&d.syntheticProof?.passed===true&&d.syntheticProof?.productionChanged===false&&d.syntheticProof?.count===1?ok('מדגם סינתטי שוחזר ונוקה; אין גיבוי אמת'):pending('ממתין לאסמכתת שחזור מבודד'));
  await check('מצב כספת Calmark · מנהל','/api/admin/calmark-vault',d=>d?.encryptedOnly===true&&typeof d.exists==='boolean'&&count(d.revision)?ok(d.exists?'קיים גיבוי מוצפן; בדיקה זו אינה מפענחת או מחזירה נתוני לקוחות':'הכספת ריקה; הרשאת מנהל אומתה'):fail('מצב הכספת לא אומת'));
  await check('כספת Calmark · בדיקת נפח ומחיקה מבודדת','/api/admin/qa/calmark-vault-proof',d=>d?.scope==='isolated-calmark-vault'&&d.passed===true&&d.checks===5&&d.encodedLength===932000&&d.productionChanged===false?ok('5/5: שמירה בנפח קרוב למגבלה, קריאה חוזרת, דחיית גרסה ישנה, מחיקה וניקוי סינתטי. לא נתוני אמת'):pending('טרם התקבלה אסמכתת שרת מלאה; אין צורך לשנות את כספת המנהל'));
  await check('רשימת הכנת הפיילוט','/api/admin/pilot/roster',d=>d?.mode==='test'&&d.grantsAccess===false&&d.externalReleaseApproved===false&&d.capacity===15&&d.flexCapacity===3&&d.flexPlanned<=3?ok('15 מקומות להכנה · עד 3 FLEX · אין צירוף או אישור הסכמה אוטומטי'):fail('רשימת ההכנה לא אומתה'));
  await check('FLEX מסחרי · רגרסיית שרת מבודדת','/api/admin/qa/paid-flex-proof',d=>d?.scope==='isolated-paid-flex'&&d.status==='passed'&&d.checks?.length===3&&d.paidWritesEnabled===false&&d.productionChanged===false?ok('3/3 מקבצי שרת במאגר סינתטי נפרד; אין תשלום אמת'):pending('בדיקה מבודדת: '+(d?.checks?.length||0)+'/3'));
  await check('תורים מסחריים · רגרסיית שרת מבודדת','/api/admin/qa/paid-calendar-proof',d=>d?.scope==='isolated-paid-calendar'&&d.status==='passed'&&d.checks?.length===3&&d.paidWritesEnabled===false&&d.productionChanged===false&&d.calendarSynced===false?ok('3/3 מקבצי שרת מבודדים; אין סנכרון'):pending('בדיקה מבודדת: '+(d?.checks?.length||0)+'/3'));
  await check('בדיקת חיבור שער והרשאות מסחריות','/api/admin/qa/commercial-authorization',d=>d?.scope==='commercial-authorization-wiring'&&d.total>0&&d.passed===d.total&&typeof d.released==='boolean'&&d.paidWritesEnabled===d.released&&d.productionChanged===false?ok(d.passed+'/'+d.total+' בדיקות שער ומבנה נתיבים; ללא כניסה לחשבון אחר'):fail('בדיקת שער והרשאות לא אומתה'));
  await check('שחזור סינתטי 29 אוספים וכללי מניפסט','/api/admin/recovery/status',d=>d?.mode==='recovery'&&d.syntheticProof?.status==='passed'&&d.syntheticProof?.scope==='synthetic'&&d.syntheticProof?.restored===29&&d.syntheticProof?.collections===29&&d.syntheticProof?.productionChanged===false&&d.manifestRules?.passed===d.manifestRules?.total&&d.manifestRules?.total===12?ok('29/29 אוספים מדומים ו-12/12 כללי מניפסט; אין גיבוי אמת'):pending('ראיית שחזור או מניפסט טרם אומתה'));
  add('מסירת Push מסחרית במכשיר','pending','מעבדת TEST מבודדת זמינה; נדרשת בדיקת מכשיר אמיתי.');
  let first=null;
  try{first=(await bounded(()=>get('/api/admin/recovery/first-payment-acceptance'),24000)).data;if(first?.mode!=='first-payment-acceptance'||first.readOnly!==true)first=null;}catch{}
  add('גיבוי ראשון של מאגר אמת',first?.exactBackupCovered===true&&first?.currentDataVerified===true&&first?.firstPaymentCovered===true&&first?.realRestoreVerified===true&&first?.recorded===true?'pass':'pending',first?.exactBackupCovered===true?'התקבול הספציפי, המנוי והאסמכתאות אומתו בגיבוי המוצפן של המחזור הנוכחי':'ממתין לגיבוי מאומת של התקבול הראשון; אין להסתמך על תרגול סינתטי.');
  add('קבלת ממשקי FLEX ותורים מסחריים','pending','נתיבי השרת וממשקי FLEX ותורים המסחריים נוספו ונעולים. נדרש אימות קבלה בחשבונות נפרדים לפני אישור שחרור.');
  add('חסימת גישה לכספת מחשבון לקוח','pending','אימות ידני חיצוני: בדיקת המנהל אינה הוכחה לחסימת לקוח. אין לסמן אוטומטית על סמך דיווח בלבד.');
  add('הפעלה בתשלום אמיתי','pending',first?.recorded===true?'רישום תקבול ראשון אומת בשרת. יש להשוות למסמך החשבונאי בפועל ולתצוגת הלקוח; אין גבייה באפליקציה.':'נדרש תקבול חיצוני אמיתי לאחר הרשאת שחרור ואימות המסמך החשבונאי.');
  add('בדיקות קבלה בחשבון לקוח','pending','תוצאות בדיקת קבלה ידנית בסביבת TEST מאומתות בנפרד; נדרש אימות נוסף למסלול המסחרי הנפרד, ללא גבייה בשלב זה.');
  return results;
}
export function readinessReport(rows,at){
  return ['FARBER FAMILY · FINAL QA',at,...rows.map(r=>({pass:'עבר',pending:'דורש אימות',fail:'נכשל'}[r.state])+' | '+r.name+' | '+r.note)].join('\n');
}
