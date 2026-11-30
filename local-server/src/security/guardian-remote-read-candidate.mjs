// CHS-SOFTWARE-001: server-side remote guardian read contract. Not a production HTTP route.
// The caller must supply real server-authenticated sessions and a trusted access reader.
import {verifyGuardianSnapshot} from './guardian-signed-projection.mjs';
const unavailable=()=>{throw Error('Guardian information is temporarily unavailable')};
function current(principal,now){
 const expires=Date.parse(principal?.session?.expiresAt);
 if(principal?.principalType!=='guardian'||principal.accountStatus!=='active'||principal.session?.revokedAt!=null||!Number.isFinite(expires)||!Number.isSafeInteger(now)||expires<=now)unavailable();
 return principal;
}
export function createGuardianRemoteReadCandidate({authenticate,loadSnapshot,readAccess,trustedMainKey,clock=Date.now,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof authenticate!=='function'||typeof loadSnapshot!=='function'||typeof readAccess!=='function'||typeof clock!=='function')throw Error('Guardian portal unavailable');
 return async function read({sessionToken,pupilCode}={}){
  try{
   if(typeof sessionToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(sessionToken)||typeof pupilCode!=='string'||!/^[A-Za-z0-9-]{3,30}$/.test(pupilCode))unavailable();
   const auth=()=>authenticate({sessionToken,method:'GET'});
   const first=current(await auth(),clock());
   const envelope=await loadSnapshot(first.id,pupilCode);
   // Never rely on an authenticated principal cached across network/database waits.
   const fresh=current(await auth(),clock());
   if(fresh.id!==first.id)unavailable();
   const result=await verifyGuardianSnapshot({envelope,principal:fresh,pupilCode,readAccess,trustedMainKey,clock});
   const final=current(await auth(),clock());
   if(final.id!==first.id||Date.parse(result.expiresAt)<=clock())unavailable();
   return result;
  }catch{unavailable()}
 };
}
