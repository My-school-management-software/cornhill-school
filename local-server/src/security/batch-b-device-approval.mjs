// Batch B: staff device approval candidate. In-memory reference implementation only.
// Callers must supply a fresh server-authenticated principal, never a request-body principal.
import {createPublicKey,createHash,randomBytes,randomUUID,verify} from 'node:crypto';
import {isLocalUuid,staffHasPermission} from './authorization.mjs';
const denied=()=>{throw new Error('Device authorization denied')};
const PRODUCT='CHS-SOFTWARE-001',SCHOOL='cornhill-school';
function live(p,now){
 if(p?.principalType!=='staff'||!isLocalUuid(p.id)||p.accountStatus!=='active'||!p.session||p.session.revokedAt!=null||!Array.isArray(p.roles)||!p.roles.length)denied();
 const expires=typeof p.session.expiresAt==='number'?p.session.expiresAt:Date.parse(p.session.expiresAt);
 if(!Number.isFinite(expires)||expires<=now)denied();
 return p.id.toLowerCase();
}
function director(p,now){
 const id=live(p,now);
 if(!p.roles.includes('director')||!staffHasPermission({principal:p,permissionCode:'staff.accounts_manage',nowMs:now}))denied();
 return id;
}
function canonical(value,max){
 if(typeof value!=='string'||value.length>max||!value.length||!/^[A-Za-z0-9_-]+$/.test(value))denied();
 const b=Buffer.from(value,'base64url');if(b.toString('base64url')!==value)denied();return b;
}
function keyOf(spki){
 const bytes=canonical(spki,256);let key;
 try{key=createPublicKey({key:bytes,type:'spki',format:'der'})}catch{denied()}
 if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1'||!key.export({type:'spki',format:'der'}).equals(bytes))denied();
 return {key,fingerprint:createHash('sha256').update(bytes).digest('hex')};
}
export function deviceChallengeBytes(c){
 return Buffer.from(JSON.stringify(['CHS-DEVICE-PROOF-V1',PRODUCT,SCHOOL,c.operation,c.id,c.accountId,c.deviceId,c.fingerprint,c.nonce,c.expiresAt]));
}
export function createDeviceApprovalCandidate({clock=Date.now,capacity=500}={}){
 if(typeof clock!=='function'||!Number.isSafeInteger(capacity)||capacity<1||capacity>5000)denied();
 const devices=new Map(),challenges=new Map();let lastNow=0;
 function now(){const n=clock();if(!Number.isSafeInteger(n)||n<lastNow)denied();lastNow=n;for(const [id,c] of challenges)if(c.expiresAt<=n)challenges.delete(id);return n}
 const view=d=>Object.freeze({deviceId:d.deviceId,accountId:d.accountId,platform:d.platform,state:d.state,fingerprint:d.fingerprint,loginAuthorized:false,productionSyncEnabled:false});
 function issue(d,operation,n){
  if(challenges.size>=capacity)denied();
  // One challenge per device, superseding previous requests.
  for(const [id,c] of challenges)if(c.deviceId===d.deviceId)challenges.delete(id);
  const c=Object.freeze({operation,id:randomUUID(),accountId:d.accountId,deviceId:d.deviceId,fingerprint:d.fingerprint,nonce:randomBytes(32).toString('base64url'),expiresAt:n+120000});
  challenges.set(c.id,c);return c;
 }
 function consume(p,{challengeId,signature},operation,n){
  const accountId=live(p,n),c=challenges.get(challengeId);
  if(!c||c.operation!==operation||c.accountId!==accountId||c.expiresAt<=n)denied();
  challenges.delete(challengeId);
  const d=devices.get(c.deviceId);
  if(!d||d.state!==(operation==='enroll'?'awaiting_proof':'approved'))denied();
  const sig=canonical(signature,86);
  if(sig.length!==64||!verify('sha256',deviceChallengeBytes(c),{key:d.key,dsaEncoding:'ieee-p1363'},sig))denied();
  return d;
 }
 return Object.freeze({
  beginEnrollment(p,{publicKey,platform}={}){
   const n=now(),accountId=live(p,n);
   if(!['windows','android'].includes(platform)||devices.size>=capacity||challenges.size>=capacity)denied();
   const {key,fingerprint}=keyOf(publicKey);
   if([...devices.values()].some(d=>d.fingerprint===fingerprint))denied();
   const d={deviceId:randomUUID(),accountId,platform,key,fingerprint,state:'awaiting_proof'};
   devices.set(d.deviceId,d);return issue(d,'enroll',n);
  },
  completeEnrollment(p,proof){const n=now(),d=consume(p,proof,'enroll',n);d.state='pending_approval';return view(d)},
  decide(p,{deviceId,approve}={}){
   const n=now(),approver=director(p,n),d=devices.get(deviceId);
   if(!d||d.state!=='pending_approval'||typeof approve!=='boolean'||d.accountId===approver)denied();
   d.state=approve?'approved':'revoked';return view(d);
  },
  beginVerification(p,{deviceId}={}){
   const n=now(),accountId=live(p,n),d=devices.get(deviceId);
   if(!d||d.state!=='approved'||d.accountId!==accountId)denied();
   return issue(d,'verify',n);
  },
  verifyDevice(p,proof){const n=now(),d=consume(p,proof,'verify',n);return Object.freeze({...view(d),deviceProofVerified:true})},
  revoke(p,{deviceId}={}){
   const n=now(),d=devices.get(deviceId);director(p,n);
   if(!d||d.state==='revoked')denied();d.state='revoked';
   for(const [id,c] of challenges)if(c.deviceId===deviceId)challenges.delete(id);
   return view(d);
  }
 });
}
