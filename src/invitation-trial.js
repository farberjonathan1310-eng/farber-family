// Isolated browser-session rehearsal. The server first verifies the specific
// authenticated account. This adapter never calls the network or payment APIs.
const memory=new Map();
const prices={BASIC:185,PLUS:270,VIP:360},quotas={BASIC:2,PLUS:3,VIP:4};
const validTier=t=>Object.prototype.hasOwnProperty.call(prices,t);
const sample={firstName:'דנה',lastName:'בדיקה',phone:'0000001234',birthDate:'',cardNameEnglish:'Dana Trial',revision:-1};
export function createInvitationTrial(invite,user){
 if(!invite?.trial||!user?.userId||Date.parse(invite.expiresAt)<=Date.now())throw Error('Trial unavailable');
 const key='ff-invite-rehearsal-v1:'+user.userId;
 let saved=memory.get(key);
 try{saved=JSON.parse(sessionStorage.getItem(key)||'null')||saved;}catch{}
 let state=saved?.schema===1?{...saved}:{schema:1,accepted:false,complete:false,tier:null,startedAt:null};
 if(!validTier(state.tier))state.tier=null;
 const persist=()=>{memory.set(key,{...state});try{sessionStorage.setItem(key,JSON.stringify(state));}catch{}};
 const live=()=>Date.parse(invite.expiresAt)>Date.now();
 const assertLive=()=>{if(!live())throw Error('Trial expired');};
 const consent=()=>({...invite.consent,accepted:state.accepted===true,acceptedAt:state.acceptedAt||null,marketing:false});
 const onboarding=()=>({mode:'test',complete:state.complete===true&&state.accepted===true,profileComplete:state.complete===true,profile:{...sample,revision:state.complete?0:-1},email:user.email||null,consent:consent()});
 const summary=()=>live()&&state.tier&&state.complete&&state.accepted?{tier:state.tier,status:'active',quota:quotas[state.tier],used:0,penalty:0,remaining:quotas[state.tier],renewalDate:new Date(Date.parse(state.startedAt)+30*86400000).toISOString().slice(0,10),revision:0,automaticRenewal:false}:null;
 const response=d=>({data:d});
 const api={
  async get(path){assertLive();const s=summary();
   if(path==='/api/onboarding/test')return response(onboarding());
   if(path==='/api/paid-pilot/me')return response({mode:'paid',summary:s});
   if(path==='/api/paid-pilot/flex/me')return response({mode:'paid',summary:null});
   if(path==='/api/paid-pilot/referrals/me')return response({mode:'paid',lifetimeCap:30,balance:0,lifetimeRewarded:false,code:null});
   if(path==='/api/paid-pilot/appointment-requests')return response({mode:'paid',items:[],next:null});
   if(path==='/api/paid-pilot/privacy')return response({mode:'paid',items:[],marketing:false,revision:0});
   if(path==='/api/paid-pilot/statement')return response({mode:'paid',entries:s?[{seq:1,at:state.startedAt,action:'purchase',amount:prices[s.tier],outcome:'approved',refundableAgorot:0}]:[],requests:[],next:null});
   throw Error('Trial read unavailable');
  },
  async post(path,b){assertLive();
   if(path!=='/api/onboarding/test')throw Error('פעולה זו אינה זמינה בחשבון הניסיון');
   if(b?.action==='acceptTerms'){
     if(b.terms!==true||b.privacy!==true||b.termsVersion!==invite.consent.termsVersion||b.privacyVersion!==invite.consent.privacyVersion)throw Error('Consent required');
     state.accepted=true;state.acceptedAt=new Date().toISOString();persist();
     return response({mode:'test',saved:true,consent:consent()});
   }
   if(!state.accepted||!/^000000\d{4}$/.test(String(b?.phone||'').replace(/[ ()-]/g,''))||!String(b?.firstName||'').trim()||!String(b?.lastName||'').trim())throw Error('יש להשתמש בפרטי ניסיון בלבד');
   // Deliberately discard entered names/phone; only fixed synthetic profile is shown.
   state.complete=true;persist();return response({mode:'test',saved:true,complete:true});
  }
 };
 return {api,onboarding,summary,joined(){return live()&&onboarding().complete?(state.joinedTier||state.tier||null):null;},join(tier){assertLive();if(!validTier(tier)||!onboarding().complete||!invite.allowedTiers.includes(tier))throw Error('Trial not ready');if(state.tier&&state.tier!==tier)throw Error('Trial already activated');state.joinedTier=tier;persist();return tier;},activate(tier){assertLive();if(!validTier(tier)||!onboarding().complete||!invite.allowedTiers.includes(tier))throw Error('Trial not ready');if((state.joinedTier&&state.joinedTier!==tier)||(state.tier&&state.tier!==tier))throw Error('Trial already activated or selected');state.joinedTier=tier;state.tier=tier;state.startedAt=state.startedAt||new Date().toISOString();persist();return summary();}};
}
