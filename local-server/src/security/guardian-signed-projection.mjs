// Candidate for a separate, short-lived guardian read projection.
// The main school signs only currently authorized projections. The public
// portal must reauthenticate guardians and check current access before use.
// No provider credentials, production storage, or finance posting.
import {sign,verify} from 'node:crypto';
const PRODUCT='CHS-SOFTWARE-001',MAX_AGE=300000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const code=/^[A-Za-z0-9-]{3,30}$/;
const deny=()=>{throw new Error('Guardian information is temporarily unavailable')};
const exact=(x,k)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...k].sort().join(',');
function keyOK(k,type){if(k?.type!==type||k.asymmetricKeyType!=='ec'||k.asymmetricKeyDetails?.namedCurve!=='prime256v1')deny()}
function textOK(x){return typeof x==='string'&&x.trim().length>0&&x.length<=100&&!/[\x00-\x1f\x7f]/.test(x)}
function canonical(p){
 if(!exact(p,['product','version','guardianId','learnerId','pupilCode','issuedAt','expiresAt','accessRevision','profile'])||p.product!==PRODUCT||p.version!==1||!uuid.test(p.guardianId)||!uuid.test(p.learnerId)||!code.test(p.pupilCode)||!Number.isSafeInteger(p.issuedAt)||p.issuedAt<0||!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=p.issuedAt||p.expiresAt-p.issuedAt>MAX_AGE||!Number.isSafeInteger(p.accessRevision)||p.accessRevision<1||!exact(p.profile,['firstName','lastName','className'])||!Object.values(p.profile).every(textOK))deny();
 return Buffer.from(JSON.stringify(['CHS-GUARDIAN-PROJECTION-V1',p.product,p.version,p.guardianId,p.learnerId,p.pupilCode,p.issuedAt,p.expiresAt,p.accessRevision,p.profile.firstName,p.profile.lastName,p.profile.className]));
}
export async function createGuardianSnapshot({guardianId,pupilCode,repository,readAccess,signingKey,now=Date.now()}={}){
 keyOK(signingKey,'private');
 if(!uuid.test(guardianId)||!code.test(pupilCode)||!Number.isSafeInteger(now)||typeof repository?.listApprovedLearners!=='function'||typeof readAccess!=='function')deny();
 const rows=await repository.listApprovedLearners(guardianId,pupilCode);
 if(!Array.isArray(rows)||rows.length!==1)deny();
 const r=rows[0];
 if(!r||r.status==='Archived'||!uuid.test(r.learnerId)||typeof r.pupilCode!=='string'||r.pupilCode.toUpperCase()!==pupilCode.toUpperCase())deny();
 const access=await readAccess(guardianId,r.learnerId);
 if(access?.approved!==true||access.guardianId!==guardianId||access.learnerId!==r.learnerId)deny();
 const p={product:PRODUCT,version:1,guardianId,learnerId:r.learnerId,pupilCode:r.pupilCode,issuedAt:now,expiresAt:now+MAX_AGE,accessRevision:access.revision,profile:{firstName:r.firstName,lastName:r.lastName,className:r.className}};
 return {projection:p,signature:sign('sha256',canonical(p),{key:signingKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
}
export async function verifyGuardianSnapshot({envelope,principal,pupilCode,readAccess,trustedMainKey,now,clock=Date.now}={}){
 if(typeof clock!=='function')deny();
 const fixedTime=now!==undefined;
 const startedAt=now??clock();
 now=startedAt;
 keyOK(trustedMainKey,'public');
 if(!Number.isSafeInteger(now)||!exact(envelope,['projection','signature'])||!code.test(pupilCode)||principal?.principalType!=='guardian'||principal.accountStatus!=='active'||!uuid.test(principal.id)||!principal.session||principal.session.revokedAt!=null||!Number.isFinite(Date.parse(principal.session.expiresAt))||Date.parse(principal.session.expiresAt)<=now||typeof readAccess!=='function')deny();
 const p=envelope.projection,b=canonical(p),s=envelope.signature;
 if(typeof s!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(s)||p.guardianId!==principal.id||p.pupilCode.toUpperCase()!==pupilCode.toUpperCase()||p.issuedAt>now||p.expiresAt<=now)deny();
 const sig=Buffer.from(s,'base64url');
 if(sig.length!==64||sig.toString('base64url')!==s||!verify('sha256',b,{key:trustedMainKey,dsaEncoding:'ieee-p1363'},sig))deny();
 const access=await readAccess(principal.id,p.learnerId);
 const checkedAt=fixedTime?now:clock();
 if(!Number.isSafeInteger(checkedAt)||checkedAt<startedAt||p.expiresAt<=checkedAt||Date.parse(principal.session.expiresAt)<=checkedAt)deny();
 if(access?.approved!==true||access.guardianId!==principal.id||access.learnerId!==p.learnerId||access.revision!==p.accessRevision||!Number.isSafeInteger(access.verifiedAt)||access.verifiedAt>checkedAt||checkedAt-access.verifiedAt>MAX_AGE)deny();
 return Object.freeze({pupilCode:p.pupilCode,...p.profile,asOf:new Date(p.issuedAt).toISOString(),expiresAt:new Date(p.expiresAt).toISOString(),readOnly:true});
}
