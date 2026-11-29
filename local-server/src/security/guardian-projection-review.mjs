// Guardian projection boundary, read-only and minimal. No public hosting or credentials.
// The injected adapter must be the real server-side guardian authorization service.
export async function readGuardianProjection({principal,pupilCode,repository,now=Date.now()}={}){
 const deny=()=>{throw new Error('Guardian access unavailable')};
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if(principal?.principalType!=='guardian'||principal.accountStatus!=='active'||!uuid.test(principal.id)||!principal.session||principal.session.revokedAt!=null||!Number.isSafeInteger(now)||!Number.isFinite(Date.parse(principal.session.expiresAt))||Date.parse(principal.session.expiresAt)<=now||typeof pupilCode!=='string'||!/^[A-Za-z0-9-]{3,30}$/.test(pupilCode)||typeof repository?.listApprovedLearners!=='function')deny();
 const rows=await repository.listApprovedLearners(principal.id,pupilCode);
 if(!Array.isArray(rows)||rows.length!==1||String(rows[0].pupilCode).toUpperCase()!==pupilCode.toUpperCase())deny();
 const r=rows[0];
 if(r.status==='Archived'||!uuid.test(r.learnerId)||typeof r.firstName!=='string'||typeof r.lastName!=='string'||typeof r.className!=='string')deny();
 // Deliberately omit LIN, birth date, admission date, contacts and staff/finance records.
 return Object.freeze({pupilCode:r.pupilCode,firstName:r.firstName,lastName:r.lastName,className:r.className,asOf:new Date(now).toISOString(),readOnly:true});
}
