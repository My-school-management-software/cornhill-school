// Synthetic-only bridge: existing durable sync cycles over the authenticated RPC transport.
// reserveSlot must persist the same reservation for the same message across process restarts.
import {createHash} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const deny=()=>{throw Error('RPC cycle bridge rejected')};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...k].sort().join(',');
const hash=v=>createHash('sha256').update(v).digest('hex');
function canonical(e,mailbox,direction){
 const h=e?.header;
 if(!exact(e,['header','nonce','ciphertext','tag'])||!exact(h,['product','version','mailbox','messageId','direction','createdAt','expiresAt'])||h.product!=='CHS-SOFTWARE-001'||h.version!==1||h.mailbox!==mailbox||h.direction!==direction||!uuid.test(h.messageId)||!Number.isSafeInteger(h.createdAt)||!Number.isSafeInteger(h.expiresAt)||h.expiresAt<=h.createdAt||![e.nonce,e.ciphertext,e.tag].every(x=>typeof x==='string'&&x.length<=90000&&/^[A-Za-z0-9_-]+$/.test(x)))deny();
 return JSON.stringify({header:{product:h.product,version:h.version,mailbox:h.mailbox,messageId:h.messageId,direction:h.direction,createdAt:h.createdAt,expiresAt:h.expiresAt},nonce:e.nonce,ciphertext:e.ciphertext,tag:e.tag});
}
export function createAuthenticatedRpcCycleBridge({rpc,mailbox,side,reserveSlot,syntheticOnly=false}={}){
 if(syntheticOnly!==true||!uuid.test(mailbox??'')||!['main','device'].includes(side)||typeof reserveSlot!=='function'||['send','pending','receive','acknowledge'].some(k=>typeof rpc?.[k]!=='function'))deny();
 const outgoing=side==='main'?'to-device':'to-main',incoming=side==='main'?'to-main':'to-device';
 let polled=new Map(),polling=false;
 function lookup(item){if(!exact(item,['messageId','envelopeDigest'])||!uuid.test(item.messageId)||!hex.test(item.envelopeDigest))deny();const v=polled.get(item.messageId);if(!v||v.digest!==item.envelopeDigest)deny();return v}
 return Object.freeze({
 async upload(envelope){
  const bytes=canonical(envelope,mailbox,outgoing),encoded=Buffer.from(bytes).toString('base64url'),messageId=envelope.header.messageId,digest=hash(encoded);
  if(encoded.length>90000)deny(); // finite RPC limit; never silently truncate.
  const slot=await reserveSlot(Object.freeze({mailbox,direction:outgoing,messageId,digest}));
  if(!uuid.test(slot??''))deny();
  const r=await rpc.send(slot,encoded);
  if(r?.slot!==slot||r.digest!==digest||r.transportStored!==true||r.authoritativeCommitConfirmed!==false)deny();
  return Object.freeze({messageId,transportStored:true,authoritativeCommitConfirmed:false,retainPendingLocalMessage:true});
 },
 async poll(limit=8){
  if(!Number.isInteger(limit)||limit<1||limit>32||polling)deny();
  polling=true;polled=new Map();
  try{
   const listed=await rpc.pending();
   if(!Array.isArray(listed)||listed.length>32)deny();
   const next=new Map(),slots=new Set();
   for(const item of listed.slice(0,limit)){
    if(!exact(item,['slot','digest'])||!uuid.test(item.slot)||!hex.test(item.digest)||slots.has(item.slot))deny();
    slots.add(item.slot);
    const r=await rpc.receive(item);
    if(r?.transportStored!==true||r.authoritativeCommitConfirmed!==false||typeof r.encoded!=='string'||r.encoded.length>90000||hash(r.encoded)!==item.digest)deny();
    const bytes=Buffer.from(r.encoded,'base64url');if(bytes.toString('base64url')!==r.encoded)deny();
    let e;try{e=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}catch{deny()}
    const raw=canonical(e,mailbox,incoming);if(Buffer.from(raw).toString('base64url')!==r.encoded||next.has(e.header.messageId))deny();
    next.set(e.header.messageId,{item:Object.freeze({...item}),digest:hash(raw),raw});
   }
   polled=next;return Object.freeze([...next].map(([messageId,v])=>Object.freeze({messageId,envelopeDigest:v.digest})));
  }finally{polling=false}
 },
 async receive(item){const v=lookup(item);return Object.freeze({envelope:JSON.parse(v.raw),transportAcknowledged:false,authoritativeCommitConfirmed:false})},
 async acknowledge(item,{durablyProcessed=false}={}){
  if(durablyProcessed!==true)deny();const v=lookup(item);
  const r=await rpc.acknowledge(v.item,{durablyProcessed:true});
  if(r?.transportAcknowledged!==true||r.authoritativeCommitConfirmed!==false)deny();
  return Object.freeze({transportAcknowledged:true,authoritativeCommitConfirmed:false});
 }
 });
}
