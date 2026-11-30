// CHS-SOFTWARE-001: server-side remote guardian read contract. Not an HTTP route.
// The caller must supply real server-authenticated sessions and a trusted access reader.
import {verifyGuardianSnapshot} from './guardian-signed-projection.mjs';
export function createGuardianRemoteReadCandidate({authenticate,loadSnapshot,readAccess,trustedMainKey,clock=Date.now,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof authenticate!=='function'||typeof loadSnapshot!=='function'||typeof readAccess!=='function'||typeof clock!=='function')throw Error('Guardian portal unavailable');
 return async function read({sessionToken,pupilCode}={}){
  try{
   if(typeof sessionToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(sessionToken)||typeof pupilCode!=='string'||!/^[A-Za-z0-9-]{3,30}$/.test(pupilCode))throw Error();
   const principal=await authenticate({sessionToken,method:'GET'});
   if(principal?.principalType!=='guardian'||principal.accountStatus!=='active'||principal.session?.revokedAt!=null||!principal.session||Date.parse(principal.session.expiresAt)<=clock())throw Error();
   const envelope=await loadSnapshot(principal.id,pupilCode);
   return await verifyGuardianSnapshot({envelope,principal,pupilCode,readAccess,trustedMainKey,clock});
  }catch{throw Error('Guardian information is temporarily unavailable')}
 };
}
