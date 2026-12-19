// Classify SDK authentication failures without reading or manipulating tokens.
export function authSessionInvalid(error){
 const status=Number(error?.response?.status??error?.status??error?.statusCode??0);
 if(status===401)return true;
 if(status!==0&&status!==400)return false;
 const body=error?.response?.data;
 const codes=[error?.code,error?.error,body?.error,body?.code];
 return codes.some(c=>c==='invalid_grant'||c==='auth/invalid-refresh-token') ||
  /\binvalid_grant\b|\binvalid refresh token\b/i.test(typeof error?.message==='string'?error.message:'');
}

export function transientAccountRead(error){
 if(authSessionInvalid(error))return false;
 const status=Number(error?.response?.status??error?.status??error?.statusCode??0);
 return status===0||status===408||status===425||status===429||status>=500;
}
