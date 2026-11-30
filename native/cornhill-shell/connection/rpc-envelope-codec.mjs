// Offline native codec for the bounded authenticated RPC candidate. No network or keys stored.
import {sealNative,openNative,importMailboxKey} from './sync-crypto.mjs';
const utf8=new TextEncoder();
const deny=()=>{throw Error('Native RPC codec rejected')};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...k].sort().join(',');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
function canonical(e,mailbox,direction){
 const h=e?.header;
 if(!exact(e,['header','nonce','ciphertext','tag'])||!exact(h,['product','version','mailbox','messageId','direction','createdAt','expiresAt'])||h.product!=='CHS-SOFTWARE-001'||h.version!==1||!uuid.test(mailbox)||h.mailbox!==mailbox||h.direction!==direction||!['to-main','to-device'].includes(direction)||!uuid.test(h.messageId)||!Number.isSafeInteger(h.createdAt)||!Number.isSafeInteger(h.expiresAt)||h.expiresAt<=h.createdAt||![e.nonce,e.ciphertext,e.tag].every(x=>typeof x==='string'&&x.length<=90000&&/^[A-Za-z0-9_-]+$/.test(x)))deny();
 return JSON.stringify({header:{product:h.product,version:h.version,mailbox:h.mailbox,messageId:h.messageId,direction:h.direction,createdAt:h.createdAt,expiresAt:h.expiresAt},nonce:e.nonce,ciphertext:e.ciphertext,tag:e.tag});
}
const b64=b=>{let s='';for(const x of b)s+=String.fromCharCode(x);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
export async function encodeRpcEnvelope(e,{mailbox,direction}={}){
 const raw=canonical(e,mailbox,direction),encoded=b64(utf8.encode(raw));
 if(encoded.length>90000)deny();
 return Object.freeze({encoded,digest:await hash(encoded),envelopeDigest:await hash(raw),messageId:e.header.messageId});
}
export async function decodeRpcEnvelope({encoded,digest},{mailbox,direction,key,now=Date.now()}={}){
 if(typeof encoded!=='string'||encoded.length<1||encoded.length>90000||!/^[A-Za-z0-9_-]+$/.test(encoded)||!hex.test(digest??'')||await hash(encoded)!==digest)deny();
 let raw,e;try{raw=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(encoded.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)));e=JSON.parse(raw)}catch{deny()}
 if(canonical(e,mailbox,direction)!==raw||b64(utf8.encode(raw))!==encoded)deny();
 const payload=await openNative(e,{mailbox,direction,key,now});
 return {payload,messageId:e.header.messageId,envelopeDigest:await hash(raw),authoritativeCommitConfirmed:false};
}
export async function syntheticRpcCodecSelfTest(){
 const raw=crypto.getRandomValues(new Uint8Array(32)),mailbox=crypto.randomUUID();
 try{const key=await importMailboxKey(raw),direction='to-main',payload=utf8.encode('CHS synthetic RPC codec'),e=await sealNative({mailbox,direction,key,payload}),wire=await encodeRpcEnvelope(e,{mailbox,direction}),opened=await decodeRpcEnvelope(wire,{mailbox,direction,key});try{return new TextDecoder().decode(opened.payload)==='CHS synthetic RPC codec'&&opened.authoritativeCommitConfirmed===false}finally{opened.payload.fill(0)}}finally{raw.fill(0)}
}
