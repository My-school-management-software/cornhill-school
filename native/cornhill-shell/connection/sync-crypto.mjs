// Portable WebCrypto synchronization format, compatible with Node main-server envelope.
// Validation build only: no network, no key persistence, no school records.
const utf8=new TextEncoder();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deny=()=>{throw new Error('Synchronization verification failed')};
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...k].sort().join(',');
const encode=b=>{let s='';for(const x of b)s+=String.fromCharCode(x);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
function decode(s,min,max){if(typeof s!=='string'||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))deny();const b=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));if(b.length<min||b.length>max||encode(b)!==s)deny();return b}
function header(h){
 if(!exact(h,['product','version','mailbox','messageId','direction','createdAt','expiresAt'])||h.product!=='CHS-SOFTWARE-001'||h.version!==1||!uuid.test(h.mailbox)||!uuid.test(h.messageId)||!['to-main','to-device'].includes(h.direction)||!Number.isSafeInteger(h.createdAt)||h.createdAt<0||!Number.isSafeInteger(h.expiresAt)||h.expiresAt<=h.createdAt||h.expiresAt-h.createdAt>604800000)deny();
 return {product:h.product,version:h.version,mailbox:h.mailbox,messageId:h.messageId,direction:h.direction,createdAt:h.createdAt,expiresAt:h.expiresAt};
}
export async function importMailboxKey(raw){
 if(!(raw instanceof Uint8Array)||raw.length!==32)deny();
 return globalThis.crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt']);
}
function validKey(key){if(key?.type!=='secret'||key.algorithm?.name!=='AES-GCM'||key.algorithm.length!==256||key.extractable!==false)deny()}
export async function sealNative({mailbox,direction,payload,key,now=Date.now(),messageId=globalThis.crypto.randomUUID()}){
 validKey(key);
 if(!(payload instanceof Uint8Array)||payload.length<1||payload.length>65536)deny();
 const h=header({product:'CHS-SOFTWARE-001',version:1,mailbox,messageId,direction,createdAt:now,expiresAt:now+86400000});
 const nonce=globalThis.crypto.getRandomValues(new Uint8Array(12));
 const result=new Uint8Array(await globalThis.crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:utf8.encode(JSON.stringify(h)),tagLength:128},key,payload));
 return {header:h,nonce:encode(nonce),ciphertext:encode(result.slice(0,-16)),tag:encode(result.slice(-16))};
}
export async function openNative(e,{mailbox,direction,key,now=Date.now()}){
 validKey(key);
 if(!exact(e,['header','nonce','ciphertext','tag'])||!Number.isSafeInteger(now))deny();
 const h=header(e.header);
 if(h.mailbox!==mailbox||h.direction!==direction||h.createdAt>now+60000||h.expiresAt<=now)deny();
 const nonce=decode(e.nonce,12,12),ciphertext=decode(e.ciphertext,1,65536),tag=decode(e.tag,16,16);
 const data=new Uint8Array(ciphertext.length+tag.length);data.set(ciphertext);data.set(tag,ciphertext.length);
 try{return new Uint8Array(await globalThis.crypto.subtle.decrypt({name:'AES-GCM',iv:nonce,additionalData:utf8.encode(JSON.stringify(h)),tagLength:128},key,data))}catch{deny()}
}
export async function verifyNativeReceipt(proof,{mainKey,mailbox,operationId,payload,submittedAt,now=Date.now()}){
 if(!exact(proof,['receipt','signature'])||mainKey?.type!=='public'||mainKey.algorithm?.name!=='ECDSA'||mainKey.algorithm.namedCurve!=='P-256'||!(payload instanceof Uint8Array)||payload.length<1||payload.length>65536||!Number.isSafeInteger(submittedAt)||!Number.isSafeInteger(now))deny();
 const r=proof.receipt;
 if(!exact(r,['product','mailbox','operationId','operationDigest','journalId','committedAt','outcome'])||r.product!=='CHS-SOFTWARE-001'||!uuid.test(mailbox)||!uuid.test(operationId)||r.mailbox!==mailbox||r.operationId!==operationId||!uuid.test(r.journalId)||r.outcome!=='committed'||!Number.isSafeInteger(r.committedAt)||r.committedAt<submittedAt||r.committedAt>now+60000)deny();
 const digest=Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',payload)),b=>b.toString(16).padStart(2,'0')).join('');
 if(r.operationDigest!==digest)deny();
 const bytes=utf8.encode(JSON.stringify(['CHS-AUTHORITATIVE-COMMIT-V1',r.product,r.mailbox,r.operationId,r.operationDigest,r.journalId,r.committedAt,r.outcome]));
 if(!await globalThis.crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},mainKey,decode(proof.signature,64,64),bytes))deny();
 return {authoritativeCommitConfirmed:true,officialFinanceReceiptAuthorized:false,retainAuditRecord:true};
}
export async function syntheticNativeSelfTest(){
 const raw=globalThis.crypto.getRandomValues(new Uint8Array(32));
 try{const key=await importMailboxKey(raw),mailbox=globalThis.crypto.randomUUID(),payload=utf8.encode('CHS synthetic diagnostic only');
 const envelope=await sealNative({mailbox,direction:'to-main',payload,key});
 const opened=await openNative(envelope,{mailbox,direction:'to-main',key});
 return new TextDecoder().decode(opened)==='CHS synthetic diagnostic only';}finally{raw.fill(0)}
}
