// Synthetic pairing reference. Caller owns trusted school and Supabase session verification.
// No authentication bypass, production grants, cloud account creation or private-key storage.
import {DatabaseSync} from 'node:sqlite';
import {createPublicKey,createHash,randomBytes,randomUUID,verify} from 'node:crypto';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const deny=()=>{throw Error('Synthetic pairing denied')};
const digest=b=>createHash('sha256').update(b).digest('hex');
function keyOf(s){
 if(typeof s!=='string'||!/^[A-Za-z0-9_-]{122}$/.test(s))deny();
 const b=Buffer.from(s,'base64url');if(b.length!==91||b.toString('base64url')!==s)deny();
 const k=createPublicKey({key:b,type:'spki',format:'der'});if(k.asymmetricKeyType!=='ec'||k.asymmetricKeyDetails?.namedCurve!=='prime256v1'||!k.export({type:'spki',format:'der'}).equals(b))deny();
 return {key:k,fingerprint:digest(b)};
}
export const pairingProofBytes=c=>Buffer.from(JSON.stringify(['CHS-RPC-PAIRING-PROOF-V1',c.id,c.deviceId,c.staffId,c.mailbox,c.deviceUser,c.deviceSession,c.mainUser,c.mainSession,c.fingerprint,c.nonce,c.expiresAt]));
export function createRpcPairingProofCandidate({filename,resolveApprovedDevice,verifyBoundSessions,clock=Date.now,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof filename!=='string'||!filename||typeof resolveApprovedDevice!=='function'||typeof verifyBoundSessions!=='function'||typeof clock!=='function')deny();
 const db=new DatabaseSync(filename);
 try{db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS pairing_challenges(id TEXT PRIMARY KEY,device_id TEXT NOT NULL,challenge TEXT NOT NULL,expires INTEGER NOT NULL,consumed INTEGER NOT NULL DEFAULT 0 CHECK(consumed IN(0,1)));")}catch(e){db.close();throw e}
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};
 async function current(deviceId,sessionContext){
  if(!uuid.test(deviceId??''))deny();
  const d=await resolveApprovedDevice(deviceId);
  if(d?.deviceId!==deviceId||d.active!==true||d.deviceApproved!==true||!uuid.test(d.staffId??'')||d.scope!=='academic-marks')deny();
  const key=keyOf(d.publicKey);
  // The injected verifier authenticates both sessions and the school account binding.
  // It must never accept identity objects supplied by the client as proof.
  const s=await verifyBoundSessions({deviceId,staffId:d.staffId,sessionContext});
  const now=clock();
  if(s?.verified!==true||s.staffId!==d.staffId||![s.deviceUser,s.deviceSession,s.mainUser,s.mainSession].every(x=>uuid.test(x??''))||s.deviceUser===s.mainUser||s.deviceSession===s.mainSession||!Number.isSafeInteger(now)||!Number.isSafeInteger(s.expiresAt)||s.expiresAt<=now)deny();
  return {staffId:d.staffId,deviceUser:s.deviceUser,deviceSession:s.deviceSession,mainUser:s.mainUser,mainSession:s.mainSession,fingerprint:key.fingerprint,key:key.key,expiresAt:s.expiresAt};
 }
 function same(c,s){return ['staffId','deviceUser','deviceSession','mainUser','mainSession','fingerprint'].every(k=>c[k]===s[k])}
 return Object.freeze({
  async begin({deviceId,sessionContext}={}){
   const s=await current(deviceId,sessionContext),now=clock();
   const c={id:randomUUID(),deviceId,staffId:s.staffId,mailbox:randomUUID(),deviceUser:s.deviceUser,deviceSession:s.deviceSession,mainUser:s.mainUser,mainSession:s.mainSession,fingerprint:s.fingerprint,nonce:randomBytes(32).toString('base64url'),expiresAt:Math.min(now+120000,s.expiresAt)};
   if(c.expiresAt<=now)deny();
   tx(()=>{db.prepare('DELETE FROM pairing_challenges WHERE expires<=?').run(now);if(db.prepare('SELECT count(*) AS n FROM pairing_challenges').get().n>=64)deny();db.prepare('DELETE FROM pairing_challenges WHERE device_id=? AND consumed=0').run(deviceId);db.prepare('INSERT INTO pairing_challenges(id,device_id,challenge,expires) VALUES(?,?,?,?)').run(c.id,deviceId,JSON.stringify(c),c.expiresAt)});
   return Object.freeze(c);
  },
  async complete({id,signature,sessionContext}={}){
   if(!uuid.test(id??'')||typeof signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(signature))deny();
   const r=db.prepare('SELECT * FROM pairing_challenges WHERE id=?').get(id);if(!r||r.consumed||r.expires<=clock())deny();
   const c=JSON.parse(r.challenge),sig=Buffer.from(signature,'base64url');
   const s=await current(c.deviceId,sessionContext);
   if(!same(c,s)||sig.length!==64||sig.toString('base64url')!==signature||!verify('sha256',pairingProofBytes(c),{key:s.key,dsaEncoding:'ieee-p1363'},sig))deny();
   const now=clock(),expiry=Math.min(c.expiresAt,s.expiresAt);
   if(expiry<=now)deny();
   tx(()=>{if(db.prepare('UPDATE pairing_challenges SET consumed=1 WHERE id=? AND consumed=0 AND expires>?').run(id,now).changes!==1)deny()});
   // Descriptor only; a separately reviewed server-side enrollment transaction must
   // recheck active approval, real session existence, capacity and pairing uniqueness.
   return Object.freeze({state:'PROOF_VERIFIED',mailbox:c.mailbox,deviceId:c.deviceId,staffId:c.staffId,deviceUser:c.deviceUser,deviceSession:c.deviceSession,mainUser:c.mainUser,mainSession:c.mainSession,fingerprint:c.fingerprint,expiresAt:expiry,cloudProvisioned:false,productionSyncEnabled:false});
  },
  close(){db.close()}
 });
}
