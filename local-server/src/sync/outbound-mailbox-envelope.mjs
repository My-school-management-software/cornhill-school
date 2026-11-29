// Outbound-only, provider-independent encrypted mailbox envelope (candidate).
// Per-device, per-direction keys must be separately provisioned and rotated.
// This is not authentication, a durable outbox, or an authoritative commit receipt.
import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
const PRODUCT='CHS-SOFTWARE-001',VERSION=1,MAX_BYTES=65536,MAX_LIFETIME=7*86400000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fail=()=>{throw new Error('Invalid synchronization envelope')};
const exact=(x,fields)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...fields].sort().join(',');
function validKey(key){if(!Buffer.isBuffer(key)||key.length!==32)fail();return key}
function decode(value,max){
 if(typeof value!=='string'||value.length>max||!value.length||!/^[A-Za-z0-9_-]+$/.test(value))fail();
 const b=Buffer.from(value,'base64url');if(b.toString('base64url')!==value)fail();return b;
}
function header(h){
 if(!exact(h,['product','version','mailbox','messageId','direction','createdAt','expiresAt'])||
 h.product!==PRODUCT||h.version!==VERSION||!UUID.test(h.mailbox)||!UUID.test(h.messageId)||
 !['to-main','to-device'].includes(h.direction)||!Number.isSafeInteger(h.createdAt)||!Number.isSafeInteger(h.expiresAt)||
 h.createdAt<0||h.expiresAt<=h.createdAt||h.expiresAt-h.createdAt>MAX_LIFETIME)fail();
 return {product:PRODUCT,version:VERSION,mailbox:h.mailbox,messageId:h.messageId,direction:h.direction,createdAt:h.createdAt,expiresAt:h.expiresAt};
}
const aad=h=>Buffer.from(JSON.stringify(header(h)));
export function sealMailboxMessage({mailbox,direction,payload,key,now=Date.now(),lifetime=86400000,messageId=randomUUID()}={}){
 validKey(key);
 if(!Buffer.isBuffer(payload)||!payload.length||payload.length>MAX_BYTES)fail();
 const h=header({product:PRODUCT,version:VERSION,mailbox,messageId,direction,createdAt:now,expiresAt:now+lifetime});
 const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
 cipher.setAAD(aad(h));
 const ciphertext=Buffer.concat([cipher.update(payload),cipher.final()]);
 return Object.freeze({header:Object.freeze(h),nonce:nonce.toString('base64url'),ciphertext:ciphertext.toString('base64url'),tag:cipher.getAuthTag().toString('base64url')});
}
export function openMailboxMessage(envelope,{key,mailbox,direction,now=Date.now()}={}){
 try{
  validKey(key);
  if(!exact(envelope,['header','nonce','ciphertext','tag'])||!Number.isSafeInteger(now))fail();
  const h=header(envelope.header);
  if(h.mailbox!==mailbox||h.direction!==direction||h.expiresAt<=now||h.createdAt>now+60000)fail();
  const nonce=decode(envelope.nonce,16),tag=decode(envelope.tag,22),ciphertext=decode(envelope.ciphertext,Math.ceil(MAX_BYTES*4/3));
  if(nonce.length!==12||tag.length!==16||ciphertext.length>MAX_BYTES)fail();
  const decipher=createDecipheriv('aes-256-gcm',key,nonce);
  decipher.setAAD(aad(h));decipher.setAuthTag(tag);
  const payload=Buffer.concat([decipher.update(ciphertext),decipher.final()]);
  return {header:Object.freeze(h),payload,authoritativeCommitConfirmed:false};
 }catch{fail()}
}
// A relay receipt confirms transport storage ONLY. Even a matching ID cannot
// authorize a financial receipt, apply marks, or delete a durable local outbox.
export function classifyRelayReceipt(expectedId,receipt){
 if(!UUID.test(expectedId)||!exact(receipt,['messageId','stored'])||receipt.messageId!==expectedId||receipt.stored!==true)fail();
 return Object.freeze({transportStored:true,authoritativeCommitConfirmed:false,retainPendingLocalMessage:true});
}
