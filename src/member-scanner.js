import {showOutcome} from './outcome.js';
// Cache only the decoder, never the camera stream. Load it before the owner opens the scanner.
let decoderPromise=null;
export function prepareMemberScanner(){
  if(!decoderPromise)decoderPromise=import('jsqr').then(m=>m.default).catch(e=>{decoderPromise=null;throw e;});
  return decoderPromise;
}
export const isMemberCode=value=>typeof value==='string'&&/^FF-TEST:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const isPaidMemberCode=value=>typeof value==='string'&&/^FF-PAID:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export function createMemberImagePicker(parent, identify, report, {validator=isMemberCode,note='סביבת בדיקה · זיהוי בלבד'}={}) {
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = 'image/*';
  picker.hidden = true;
  parent.append(picker);

  const visible = () => parent.isConnected && !parent.closest('[hidden]');
  let sequence = 0;
  picker.onchange = async () => {
    const selection = ++sequence;
    const file = picker.files?.[0];
    picker.value = '';
    if (!file || !visible()) return;
    if (!file.type.startsWith('image/') || file.size > 15000000) {
      report('יש לבחור תמונה עד 15MB');
      return;
    }

    const current = () => selection === sequence && visible();
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (!current()) return;
      const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) throw Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decode = await prepareMemberScanner();
      if (!current()) return;
      const result = decode(frame.data, frame.width, frame.height);
      if (!validator(result?.data)) {
        report('לא נמצא קוד חבר תקין בתמונה');
        return;
      }
      await identify(result.data);
      if (current()) {
        showOutcome('הקוד זוהה בהצלחה', 'חבר המועדון זוהה. לא בוצע מימוש.', 'success',
          {signature: true, note});
      }
    } catch {
      if (current()) report('לא ניתן לזהות קוד מהתמונה. אפשר להשתמש בקוד ידני.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  return picker;
}
export async function openMemberScanner({panel,anchor,identify,chooseImage,report,validator=isMemberCode,note='סביבת בדיקה · זיהוי בלבד'}){
  if(document.querySelector('dialog.ff-scanner[open]'))return;
  const dialog=document.createElement('dialog');dialog.className='ff-scanner';dialog.dir='rtl';dialog.setAttribute('aria-labelledby','ff-scan-title');
  dialog.innerHTML='<button type="button" class="ff-scan-x" aria-label="סגירה">×</button><div class="ff-scan-brand">FARBER<small>FAMILY</small></div><h2 id="ff-scan-title">סריקת קוד במצלמה</h2><p>מקם את קוד החבר בתוך המסגרת</p><div class="ff-scan-frame"><video muted autoplay playsinline></video><span class="ff-scan-corner tl"></span><span class="ff-scan-corner tr"></span><span class="ff-scan-corner bl"></span><span class="ff-scan-corner br"></span><div class="ff-scan-laser"></div></div><p class="ff-scan-state" role="status">ממתין לאישור גישה למצלמה…</p><button type="button" class="ff-scan-photo">בחירת צילום מסך</button><button type="button" class="ff-scan-done">סגירה</button>';
  const video=dialog.querySelector('video'),state=dialog.querySelector('.ff-scan-state');
  video.muted=true;video.playsInline=true;
  let resolveClosed;const finished=new Promise(resolve=>{resolveClosed=resolve;});
  let stream=null,closed=false,raf=0,busy=false,timer=0,observer=null,lastFrame=-Infinity;
  const valid=()=>panel.isConnected&&!panel.closest('[hidden]')&&anchor.isConnected&&document.visibilityState==='visible';
  const release=()=>{cancelAnimationFrame(raf);clearTimeout(timer);video.pause();video.srcObject=null;stream?.getTracks().forEach(t=>t.stop());stream=null;};
  const close=()=>{if(closed)return;closed=true;release();observer?.disconnect();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',close);if(dialog.open)dialog.close();dialog.remove();resolveClosed();};
  const visibility=()=>{if(!valid())close();};
  const fail=(message)=>{if(closed)return;release();busy=true;dialog.classList.add('ff-scan-failed');state.textContent=message;};
  dialog.querySelector('.ff-scan-x').onclick=close;dialog.querySelector('.ff-scan-done').onclick=close;
  dialog.querySelector('.ff-scan-photo').onclick=()=>{close();chooseImage();};
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('close',close,{once:true});
  document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',close);
  observer=new MutationObserver(visibility);observer.observe(panel,{attributes:true,attributeFilter:['hidden'],childList:true,subtree:true});
  document.body.append(dialog);
  try{dialog.showModal();}catch{close();report('לא ניתן לפתוח את הסורק. אפשר לבחור צילום מסך.');return;}
  async function startCamera() {
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera unavailable');
      // Request permission immediately from the user gesture, before loading the decoder.
      const camera=navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      const decoding=prepareMemberScanner();
      // Avoid an unhandled rejection if permission takes longer than decoder loading.
      void decoding.catch(()=>{});
      stream=await camera;
      if(closed||!valid()){stream.getTracks().forEach(t=>t.stop());stream=null;close();return;}
      video.srcObject=stream;state.textContent='מפעיל מצלמה…';
      // Playback and decoding initialization run concurrently; start with the first real frame.
      const playback=video.play();
      void Promise.resolve(playback).catch(()=>{if(!closed&&!busy&&video.readyState<2)fail('לא ניתן להציג את המצלמה. בדוק הרשאות ונסה שוב.');});
      const decoder=await decoding;
      if (closed || !valid()) { close(); return; }
      if (busy) return;
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('Canvas unavailable');
      let announced=false;
      timer=setTimeout(()=>fail('לא זוהה קוד. אפשר לפתוח מחדש או לבחור צילום מסך.'),120000);
      const tick=async(ts)=>{
        if(closed||busy)return;if(!valid()){close();return;}
        try{
          if(ts-lastFrame>=85&&video.readyState>=2&&video.videoWidth&&video.videoHeight){
            if(!announced){announced=true;state.textContent='הסריקה מתבצעת אוטומטית';dialog.classList.add('ff-scan-ready');}
            lastFrame=ts;const size=Math.min(video.videoWidth,video.videoHeight),scale=Math.min(1,720/size),side=Math.max(1,Math.round(size*scale));
            if(canvas.width!==side||canvas.height!==side){canvas.width=canvas.height=side;}
            ctx.drawImage(video,(video.videoWidth-size)/2,(video.videoHeight-size)/2,size,size,0,0,canvas.width,canvas.height);
            const frame=ctx.getImageData(0,0,canvas.width,canvas.height);
            const result=decoder(frame.data,frame.width,frame.height);
            if(validator(result?.data)){
              busy=true;release();dialog.classList.remove('ff-scan-ready');state.textContent='הקוד נקרא, מאמת חבר מועדון…';
              try{await identify(result.data);if(closed)return;if(!valid()){close();return;}close();showOutcome('הקוד זוהה בהצלחה','חבר המועדון זוהה. לא בוצע מימוש.','success',{signature:true,note});}
              catch{fail('לא ניתן לאמת את החבר. נסה שוב או בחר צילום מסך.');}
              return;
            }
          }
          raf=requestAnimationFrame(tick);
        }catch{fail('הסריקה הופסקה. אפשר לבחור צילום מסך או לפתוח מחדש.');}
      };raf=requestAnimationFrame(tick);
    }catch{fail('לא ניתן להפעיל את המצלמה. בדוק הרשאות או בחר צילום מסך.');}
  }
  void startCamera();
  return finished;
}
