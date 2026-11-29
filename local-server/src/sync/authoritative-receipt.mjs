// Candidate authoritative receipt verification. Receipt creation belongs ONLY
// inside the main school's committed transaction/reconciliation path.
import {createHash,verify} from 'node:crypto';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const fail=()=>{throw new Error('Authoritative receipt not verified')};
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===[...k].sort().join(',');
export function operationDigest(bytes){if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>65536)fail();return createHash('sha256').update(bytes).digest('hex')}
export function authoritativeReceiptBytes(r){
 if(!exact(r,['product','mailbox','operationId','operationDigest','journalId','committedAt','outcome'])||r.product!=='CHS-SOFTWARE-001'||!UUID.test(r.mailbox)||!UUID.test(r.operationId)||!HASH.test(r.operationDigest)||!UUID.test(r.journalId)||!Number.isSafeInteger(r.committedAt)||r.committedAt<0||r.outcome!=='committed')fail();
 return Buffer.from(JSON.stringify(['CHS-AUTHORITATIVE-COMMIT-V1',r.product,r.mailbox,r.operationId,r.operationDigest,r.journalId,r.committedAt,r.outcome]));
}
export function verifyAuthoritativeReceipt(envelope,{trustedMainKey,mailbox,operationId,operationDigest:hash,submittedAt,now=Date.now()}={}){
 if(!exact(envelope,['receipt','signature'])||trustedMainKey?.type!=='public'||trustedMainKey.asymmetricKeyType!=='ec'||trustedMainKey.asymmetricKeyDetails?.namedCurve!=='prime256v1'||!Number.isSafeInteger(submittedAt)||!Number.isSafeInteger(now)||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))fail();
 const r=envelope.receipt,b=authoritativeReceiptBytes(r),sig=Buffer.from(envelope.signature,'base64url');
 if(sig.length!==64||sig.toString('base64url')!==envelope.signature||r.mailbox!==mailbox||r.operationId!==operationId||r.operationDigest!==hash||r.committedAt<submittedAt||r.committedAt>now+60000||!verify('sha256',b,{key:trustedMainKey,dsaEncoding:'ieee-p1363'},sig))fail();
 return Object.freeze({authoritativeCommitConfirmed:true,journalId:r.journalId,operationId:r.operationId,retainAuditRecord:true,officialFinanceReceiptAuthorized:false});
}
