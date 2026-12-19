// Compare only the account and view which started the read. Never initiate a write.
export function syncContextCurrent(start,current){
  return current.eligible===true&&start.generation===current.generation&&start.id===current.id&&start.page===current.page;
}
export function accessChanged(previous,next){
  if(!previous||!next||typeof next.owner!=='boolean'||typeof next.allowed!=='boolean'||typeof next.suspended!=='boolean')return true;
  return ['owner','allowed','suspended','endAt'].some(k=>(previous[k]??null)!==(next[k]??null));
}
export function balanceChanged(previousFlex,nextFlex,previousRevision,nextRevision){
  if(nextFlex?.mode!=='test'||!Object.prototype.hasOwnProperty.call(nextFlex,'summary'))return true;
  if(JSON.stringify(nextFlex.summary)!==JSON.stringify(previousFlex))return true;
  if(previousFlex&&!previousFlex.closed)return false;
  if(nextRevision?.mode!=='test'||!Object.prototype.hasOwnProperty.call(nextRevision,'revision'))return true;
  const revision=nextRevision.revision;
  if(revision!==null&&(!Number.isSafeInteger(revision)||revision<0))return true;
  return revision!==(previousRevision??null);
}
