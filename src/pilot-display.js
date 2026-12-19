export function frequencyLabel(n){return ({1:'כל שבוע',2:'כל שבועיים',3:'כל שלושה שבועות',4:'כל ארבעה שבועות'})[n]||'תדירות לא ידועה';}

export function calendarStatus(s){return ({pending:'ממתין לאישור',approved:'סדרה פנימית מאושרת',rejected:'נדחה',cancelled:'בוטלה',withdrawn:'נמשכה',holding:'מושהית זמנית',cancelledMembership:'בוטלה בעקבות סיום חברות',cancelledNoShows:'בוטלה עקב אי־הגעה',suspended:'מושהה',pendingVerification:'ממתין לאימות',verified:'אומת ידנית',draft:'טיוטה',published:'פורסם',hidden:'מוסתר'})[s]||'מצב לא ידוע';}

export function calendarDateTime(value){const t=Date.parse(value);return Number.isFinite(t)?new Date(t).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem',day:'numeric',month:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'}):'מועד לא תקין';}

export function restoreChoices(m){return (Array.isArray(m?.visits)?m.visits:[]).filter(v=>v&&!v.reversed&&typeof v.id==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v.id)&&['paid','gift'].includes(v.kind)).slice().reverse();}
