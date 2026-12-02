import {Buffer} from 'node:buffer';
// Cloud relay candidate: storage transaction required. Not a deployed service.
import {createPublicKey,createHash,sign,verify,randomUUID} from 'node:crypto';
const product='CHS-SOFTWARE-001:RELAY-REFERENCE-V1';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const DAY=86400000,WINDOW=120000,MAX_DEVICES=64,MAX_MESSAGES=256,MAX_REQUESTS=8192,MAX_IDENTITIES=100000,MAX_GLOBAL_IDENTITIES=100000,MAX_GLOBAL_PAYLOAD_BYTES=16*1024*1024;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...k].sort().join(',');
const fail=(code='DENIED')=>{throw Object.assign(new Error(code),{code})};
const sha=x=>createHash('sha256').update(x).digest('hex');
function bytes(x,min,max){if(typeof x!=='string'||x.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(x))fail('FORMAT');const b=Buffer.from(x,'base64url');if(b.length<min||b.length>max||b.toString('base64url')!==x)fail('FORMAT');return b;}
const signingAlgorithm=key=>key?.asymmetricKeyType==='ed25519'?null:
 key?.asymmetricKeyType==='ec'&&key.asymmetricKeyDetails?.namedCurve==='prime256v1'?'sha256':undefined;
export function publicIdentity(key){if(key?.type!=='public'||signingAlgorithm(key)===undefined)fail('KEY');return key.export({type:'spki',format:'der'}).toString('base64url')}
function publicKey(x){const der=bytes(x,44,91);if(![44,91].includes(der.length))fail('KEY');const k=createPublicKey({key:der,format:'der',type:'spki'});if(publicIdentity(k)!==x)fail('KEY');return k;}
function proofBytes(id,key,adminId){return Buffer.from(JSON.stringify([product,'enrollment',adminId,id,key]));}
export const relayEnrollmentBytes=({deviceId,devicePublic,adminId})=>proofBytes(deviceId,devicePublic,adminId);
const signatureKey=key=>signingAlgorithm(key)==='sha256'?{key,dsaEncoding:'ieee-p1363'}:key;
export function enrollmentProof({deviceId,devicePublic,adminId,devicePrivate}){return sign(signingAlgorithm(devicePrivate),proofBytes(deviceId,devicePublic,adminId),signatureKey(devicePrivate)).toString('base64url')}
function commandBytes(c){return Buffer.from(JSON.stringify([product,c.actor,c.requestId,c.issuedAt,c.action,c.payload]));}
function proofForCommand(c,algorithm){
 const wire=commandBytes(c);
 if(wire.length>100000)fail('FORMAT');
 return algorithm==='sha256'?Buffer.from(JSON.stringify([product,'p256-command',sha(wire)])):wire;
}
export function signedCommand({actor,action,payload,privateKey,issuedAt=Date.now(),requestId=randomUUID()}){const c={actor,requestId,issuedAt,action,payload};const algorithm=signingAlgorithm(privateKey);return {...c,signature:sign(algorithm,proofForCommand(c,algorithm),signatureKey(privateKey)).toString('base64url')};}
export async function signRelayCommand({actor,action,payload,signCommand,issuedAt=Date.now(),requestId=randomUUID()}){
 const c={actor,requestId,issuedAt,action,payload};
 const signature=await signCommand(proofForCommand(c,'sha256'));
 bytes(signature,64,64);
 return {...c,signature};
}
function validatedEnvelope(e,mailbox,direction,now){
 if(!exact(e,['header','nonce','ciphertext','tag']))fail('FORMAT');const h=e.header;
 if(!exact(h,['product','version','mailbox','messageId','direction','createdAt','expiresAt'])||h.product!=='CHS-SOFTWARE-001'||h.version!==1||h.mailbox!==mailbox||!UUID.test(h.messageId??'')||h.direction!==direction||!Number.isSafeInteger(h.createdAt)||!Number.isSafeInteger(h.expiresAt)||h.createdAt<0||h.createdAt>now+60000||h.expiresAt<=now||h.expiresAt-h.createdAt>DAY||h.expiresAt<=h.createdAt)fail('ENVELOPE');
 bytes(e.nonce,12,12);bytes(e.ciphertext,1,65536);bytes(e.tag,16,16);
 return JSON.stringify({header:{product:h.product,version:h.version,mailbox:h.mailbox,messageId:h.messageId,direction:h.direction,createdAt:h.createdAt,expiresAt:h.expiresAt},nonce:e.nonce,ciphertext:e.ciphertext,tag:e.tag});
}
export function createRelayHandler({store,adminId,adminPublic,mainId,mainPublic,clock=Date.now,requireCurrentGrant=false,grantEpoch,globalIdentityLimit=MAX_GLOBAL_IDENTITIES,globalPayloadByteLimit=MAX_GLOBAL_PAYLOAD_BYTES}){
 if(requireCurrentGrant&&!UUID.test(grantEpoch??''))fail('CONFIG');
 if(!Number.isSafeInteger(globalIdentityLimit)||globalIdentityLimit<1||globalIdentityLimit>MAX_GLOBAL_IDENTITIES||!Number.isSafeInteger(globalPayloadByteLimit)||globalPayloadByteLimit<1||globalPayloadByteLimit>MAX_GLOBAL_PAYLOAD_BYTES)fail('CONFIG_QUOTA');
 if(!UUID.test(adminId??'')||!UUID.test(mainId??'')||adminId===mainId||adminPublic===mainPublic||typeof store?.transaction!=='function')fail('CONFIG');publicKey(adminPublic);publicKey(mainPublic);
 async function handle(c){return store.transaction(async (tx,transactionTime)=>{
  const pin=await tx.get('SELECT * FROM authority WHERE id=1');if(!pin||pin.adminid!==adminId||pin.adminkey!==adminPublic||pin.mainid!==mainId||pin.mainkey!==mainPublic)fail('AUTHORITY_MISMATCH');
 const device=async id=>(await tx.get('SELECT * FROM devices WHERE id=?',id));
 // Keep message identities/digests even after payload removal. Never recycle IDs.
 async function compact(mailbox,limit){
  const eligible=(await tx.all("SELECT direction,id FROM messages WHERE mailbox=? AND encoded<>'' AND ack=1 ORDER BY seq LIMIT ?",mailbox,limit));
  for(const row of eligible)(await tx.run("UPDATE messages SET encoded='' WHERE mailbox=? AND direction=? AND id=?",mailbox,row.direction,row.id));
  return eligible.length;
 }

  const now=transactionTime??clock();if(!exact(c,['actor','requestId','issuedAt','action','payload','signature'])||!UUID.test(c.actor??'')||!UUID.test(c.requestId??'')||!Number.isSafeInteger(c.issuedAt)||!Number.isSafeInteger(now)||Math.abs(now-c.issuedAt)>WINDOW||typeof c.action!=='string')fail('COMMAND');
  const actorDevice=c.actor===adminId||c.actor===mainId?null:await device(c.actor);
  const role=c.actor===adminId?'admin':c.actor===mainId?'main':actorDevice&&!actorDevice.revoked?'device':null;
  if(!role)fail('AUTHORIZATION');const key=role==='admin'?adminPublic:role==='main'?mainPublic:actorDevice.publickey;
  const verificationKey=publicKey(key),algorithm=signingAlgorithm(verificationKey);
  if(!verify(algorithm,proofForCommand(c,algorithm),signatureKey(verificationKey),bytes(c.signature,64,64)))fail('SIGNATURE');
  (await tx.run('DELETE FROM requests WHERE expires < ?',now)); // old signatures outside the allowed time window
  if((await tx.get('SELECT 1 FROM requests WHERE actor=? AND id=?',c.actor,c.requestId)))fail('REPLAY');
  if((await tx.get('SELECT count(*) AS n FROM requests')).n>=MAX_REQUESTS)fail('REQUEST_QUOTA');
  (await tx.run('INSERT INTO requests VALUES(?,?,?)',c.actor,c.requestId,c.issuedAt+WINDOW));
  const p=c.payload;
  if(c.action==='register'){
   if(role!=='admin'||!exact(p,['deviceId','devicePublic','proof'])||!UUID.test(p.deviceId??'')||[adminId,mainId].includes(p.deviceId)||[adminPublic,mainPublic].includes(p.devicePublic))fail('AUTHORIZATION');
   const k=publicKey(p.devicePublic);if(!verify(signingAlgorithm(k),proofBytes(p.deviceId,p.devicePublic,adminId),signatureKey(k),bytes(p.proof,64,64)))fail('ENROLLMENT_PROOF');
   const existing=await device(p.deviceId);if(existing){if(existing.revoked||existing.publickey!==p.devicePublic)fail('DEVICE_EXISTS');return {state:'ALREADY_REGISTERED'};}
   if((await tx.get('SELECT count(*) AS n FROM devices')).n>=MAX_DEVICES)fail('DEVICE_QUOTA');
   if((await tx.get('SELECT 1 FROM devices WHERE publicKey=?',p.devicePublic)))fail('DEVICE_EXISTS');
   (await tx.run('INSERT INTO devices(id,publicKey) VALUES(?,?)',p.deviceId,p.devicePublic));return {state:'REGISTERED'};
  }
  if(c.action==='revoke'){
   if(role!=='admin'||!exact(p,['deviceId'])||!UUID.test(p.deviceId??'')||!(await device(p.deviceId)))fail('AUTHORIZATION');
   (await tx.run('UPDATE devices SET revoked=1 WHERE id=?',p.deviceId));return {state:'REVOKED'};
  }
  if(c.action==='renewGrant'){
   if(!requireCurrentGrant||role!=='main'||!exact(p,['mailbox','revision','expiresAt','epoch'])||p.epoch!==grantEpoch||!UUID.test(p.mailbox??'')||
      !Number.isSafeInteger(p.revision)||p.revision<1||!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=now||p.expiresAt>now+120000)fail('AUTHORIZATION');
   const target=await device(p.mailbox);
   if(!target||target.revoked)fail('AUTHORIZATION');
   const previous=await tx.get('SELECT revision,expires FROM grants WHERE mailbox=?',p.mailbox);
   if(previous&&(previous.revision>p.revision||(previous.revision===p.revision&&previous.expires>p.expiresAt)))fail('STALE_GRANT');
   await tx.run('INSERT INTO grants(mailbox,revision,expires,epoch) VALUES(?,?,?,?) ON CONFLICT(mailbox) DO UPDATE SET revision=excluded.revision,expires=excluded.expires,epoch=excluded.epoch',p.mailbox,p.revision,p.expiresAt,grantEpoch);
   return {state:'GRANT_RENEWED',authoritativeCommit:false};
  }
  // Only the pinned main server may discover registered active mailboxes.
  if(c.action==='listMailboxes'){
   if(role!=='main'||!exact(p,[]))fail('AUTHORIZATION');
   return {state:'MAILBOXES',mailboxes:(await tx.all('SELECT id FROM devices WHERE revoked=0 ORDER BY id')).map(r=>r.id)};
  }
  if(c.action==='globalUsage'){
   if(role!=='main'||!exact(p,[]))fail('AUTHORIZATION');
   const n=await tx.get("SELECT count(*) AS identities,coalesce(sum(length(encoded)),0) AS payloadbytes FROM messages");
   return {state:'GLOBAL_USAGE',identities:n.identities,payloadBytes:n.payloadbytes,identityLimit:globalIdentityLimit,payloadByteLimit:globalPayloadByteLimit,authoritativeCommit:false};
  }
  if(!['device','main'].includes(role)||!p||!UUID.test(p.mailbox??'')||(role==='device'&&p.mailbox!==c.actor))fail('AUTHORIZATION');
  const target=await device(p.mailbox);if(!target||target.revoked)fail('AUTHORIZATION');
  if(requireCurrentGrant&&role==='device'&&!(await tx.get('SELECT 1 FROM grants WHERE mailbox=? AND epoch=? AND expires>?',p.mailbox,grantEpoch,now)))fail('GRANT_EXPIRED');
  const outgoing=role==='main'?'to-device':'to-main',incoming=role==='main'?'to-main':'to-device';
  if(c.action==='send'){
   if(!exact(p,['mailbox','envelope']))fail('FORMAT');const encoded=validatedEnvelope(p.envelope,p.mailbox,outgoing,now),id=p.envelope.header.messageId,digest=sha(encoded);
   const old=(await tx.get('SELECT digest FROM messages WHERE mailbox=? AND direction=? AND id=?',p.mailbox,outgoing,id));
   if(old){if(old.digest!==digest)fail('MESSAGE_CONFLICT');return {state:'ALREADY_QUEUED',messageId:id,authoritativeCommit:false};}
   // Identity history is never automatically deleted. The bound is explicit, not silent data loss.
   if((await tx.get('SELECT count(*) AS n FROM messages WHERE mailbox=?',p.mailbox)).n>=MAX_IDENTITIES)fail('IDENTITY_QUOTA');
   let active=(await tx.get("SELECT count(*) AS n FROM messages WHERE mailbox=? AND encoded<>''",p.mailbox)).n;
   if(active>=MAX_MESSAGES){await compact(p.mailbox,32);active=(await tx.get("SELECT count(*) AS n FROM messages WHERE mailbox=? AND encoded<>''",p.mailbox)).n;}
   if(active>=MAX_MESSAGES)fail('MAILBOX_QUOTA');
   // Envelope encoding is ASCII-only, so SQL length equals payload bytes.
   // Authority row lock in the store serializes these limits across cloud instances.
   const global=await tx.get("SELECT count(*) AS identities,coalesce(sum(length(encoded)),0) AS payloadbytes FROM messages");
   if(global.identities>=globalIdentityLimit)fail('GLOBAL_IDENTITY_QUOTA');
   if(global.payloadbytes+Buffer.byteLength(encoded)>globalPayloadByteLimit)fail('GLOBAL_PAYLOAD_QUOTA');
   (await tx.run('INSERT INTO messages(mailbox,direction,id,encoded,digest,expires) VALUES(?,?,?,?,?,?)',p.mailbox,outgoing,id,encoded,digest,p.envelope.header.expiresAt));
   return {state:'QUEUED',messageId:id,authoritativeCommit:false};
  }
  // Only the main authority may request bounded cleanup or mailbox usage.
  if(c.action==='compact'){
   if(role!=='main'||!exact(p,['mailbox','limit'])||!Number.isInteger(p.limit)||p.limit<1||p.limit>256)fail('AUTHORIZATION');
   return {state:'COMPACTED',compacted:await compact(p.mailbox,p.limit),authoritativeCommit:false};
  }
  if(c.action==='usage'){
   if(role!=='main'||!exact(p,['mailbox']))fail('AUTHORIZATION');
   const n=(await tx.get("SELECT count(*) AS identities,coalesce(sum(CASE WHEN encoded<>'' THEN 1 ELSE 0 END),0) AS retained,coalesce(sum(CASE WHEN ack=0 AND encoded<>'' AND expires>? THEN 1 ELSE 0 END),0) AS pending,coalesce(sum(CASE WHEN ack=0 AND (encoded='' OR expires<=?) THEN 1 ELSE 0 END),0) AS expiredunacknowledged FROM messages WHERE mailbox=?",now,now,p.mailbox));
   return {state:'USAGE',identities:n.identities,retained:n.retained,pending:n.pending,expiredUnacknowledged:n.expiredunacknowledged,payloadLimit:MAX_MESSAGES,identityLimit:MAX_IDENTITIES,authoritativeCommit:false};
  }
  // Status is visible to the original sender only; an expired item is not a commit.
  if(c.action==='status'){
   if(!exact(p,['mailbox','messageId'])||!UUID.test(p.messageId??''))fail('FORMAT');
   const row=(await tx.get('SELECT digest,ack,expires,encoded FROM messages WHERE mailbox=? AND direction=? AND id=?',p.mailbox,outgoing,p.messageId));
   if(!row)return {state:'UNKNOWN',authoritativeCommit:false};
   return {state:row.ack?'TRANSPORT_ACKNOWLEDGED':(!row.encoded||row.expires<=now)?'EXPIRED_UNACKNOWLEDGED':'QUEUED',envelopeDigest:row.digest,authoritativeCommit:false};
  }
  // Discovery is receiver-specific, bounded, and never a commit or acknowledgement.
  if(c.action==='poll'){
   if(!exact(p,['mailbox','limit'])||!Number.isInteger(p.limit)||p.limit<1||p.limit>32)fail('FORMAT');
   const rows=(await tx.all("SELECT id,digest FROM messages WHERE mailbox=? AND direction=? AND ack=0 AND encoded<>'' AND expires>? ORDER BY seq LIMIT ?",p.mailbox,incoming,now,p.limit));
   return {state:'PENDING',messages:rows.map(r=>({messageId:r.id,envelopeDigest:r.digest})),authoritativeCommit:false};
  }
  if(c.action==='receive'){
   if(!exact(p,['mailbox','messageId'])||!UUID.test(p.messageId??''))fail('FORMAT');
   const row=(await tx.get('SELECT encoded,ack,expires FROM messages WHERE mailbox=? AND direction=? AND id=?',p.mailbox,incoming,p.messageId));
   if(!row)return {state:'WAITING'};if(!row.encoded)return {state:row.ack?'TRANSPORT_ACKNOWLEDGED':'EXPIRED',authoritativeCommit:false};if(row.expires<=now)return {state:'EXPIRED'};return {state:'AVAILABLE',envelope:JSON.parse(row.encoded),transportAcknowledged:!!row.ack,authoritativeCommit:false};
  }
  if(c.action==='ack'){
   if(!exact(p,['mailbox','messageId','envelopeDigest'])||!UUID.test(p.messageId??'')||!/^[a-f0-9]{64}$/.test(p.envelopeDigest??''))fail('FORMAT');
   const row=(await tx.get('SELECT digest,expires,ack,encoded FROM messages WHERE mailbox=? AND direction=? AND id=?',p.mailbox,incoming,p.messageId));
   if(!row||row.digest!==p.envelopeDigest||(!row.ack&&(!row.encoded||row.expires<=now)))fail('ACK_MISMATCH');
   (await tx.run('UPDATE messages SET ack=1 WHERE mailbox=? AND direction=? AND id=?',p.mailbox,incoming,p.messageId));return {state:'TRANSPORT_ACKNOWLEDGED',authoritativeCommit:false};
  }
  fail('ACTION');
 });}
 return Object.freeze({handle});
}
export const envelopeDigest=(e)=>sha(JSON.stringify({header:{product:e.header.product,version:e.header.version,mailbox:e.header.mailbox,messageId:e.header.messageId,direction:e.header.direction,createdAt:e.header.createdAt,expiresAt:e.header.expiresAt},nonce:e.nonce,ciphertext:e.ciphertext,tag:e.tag}));
