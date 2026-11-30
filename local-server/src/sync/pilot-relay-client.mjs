// Synthetic pilot only. No school records, no automatic commits, no production enable switch.
// Adapter for the hosted signed POST relay; compatible with the durable outbox's upload result.
import {createHash,randomUUID,sign} from 'node:crypto';
const PRODUCT='CHS-SOFTWARE-001:RELAY-REFERENCE-V1';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HEX=/^[a-f0-9]{64}$/;
const fail=()=>{throw new Error('Synthetic relay unavailable')};
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...k].sort().join(',');
const safeId=x=>typeof x==='string'&&UUID.test(x);
function envelopeDigest(e,mailbox,direction){
 const h=e?.header;
 if(!exact(e,['header','nonce','ciphertext','tag'])||!exact(h,['product','version','mailbox','messageId','direction','createdAt','expiresAt'])||h.product!=='CHS-SOFTWARE-001'||h.version!==1||h.mailbox!==mailbox||h.direction!==direction||!safeId(h.messageId)||!Number.isSafeInteger(h.createdAt)||!Number.isSafeInteger(h.expiresAt)||h.expiresAt<=h.createdAt||![e.nonce,e.ciphertext,e.tag].every(x=>typeof x==='string'&&/^[A-Za-z0-9_-]+$/.test(x)))fail();
 return createHash('sha256').update(JSON.stringify({header:{product:h.product,version:h.version,mailbox:h.mailbox,messageId:h.messageId,direction:h.direction,createdAt:h.createdAt,expiresAt:h.expiresAt},nonce:e.nonce,ciphertext:e.ciphertext,tag:e.tag})).digest('hex');
}
export function createPilotRelayClient({pilotOrigin,mailbox,actor,side,signingKey,gatewayJwt,accessKey,fetchImpl=globalThis.fetch,clock=Date.now,timeoutMs=10000,syntheticOnly=false}={}){
 // Pin the separate pilot, never the original school database/project.
 if(syntheticOnly!==true||pilotOrigin!=='https://bfzjanerrfdbzvxtsljh.supabase.co'||!safeId(mailbox)||!safeId(actor)||!['main','device'].includes(side)||(side==='device'&&actor!==mailbox)||signingKey?.type!=='private'||signingKey.asymmetricKeyType!=='ed25519'||typeof gatewayJwt!=='string'||gatewayJwt.length>4096||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(gatewayJwt)||typeof accessKey!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(accessKey)||Buffer.from(accessKey,'base64url').toString('base64url')!==accessKey||typeof fetchImpl!=='function'||typeof clock!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)fail();
 const url=pilotOrigin+'/functions/v1/chs-synthetic-relay';
 const outgoing=side==='main'?'to-device':'to-main',incoming=side==='main'?'to-main':'to-device';
 async function command(action,payload){
  const issuedAt=clock();if(!Number.isSafeInteger(issuedAt)||issuedAt<0)fail();
  const requestId=randomUUID();
  const c={actor,requestId,issuedAt,action,payload};
  const signature=sign(null,Buffer.from(JSON.stringify([PRODUCT,actor,requestId,issuedAt,action,payload])),signingKey).toString('base64url');
  const body=JSON.stringify({...c,signature});if(Buffer.byteLength(body)>100000)fail();
  const ctl=new AbortController();let timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(new Error('Synthetic relay unavailable'))},timeoutMs)});
  try{return await Promise.race([deadline,(async()=>{
   const r=await fetchImpl(url,{method:'POST',body,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:ctl.signal,headers:{Authorization:'Bearer '+gatewayJwt,'x-chs-pilot-access':accessKey,'Content-Type':'application/json',Accept:'application/json'}});
   if(r.status!==200||r.redirected||r.url!==url||r.headers.get('content-type')?.split(';')[0].trim()!=='application/json'||!r.body)fail();
   const reader=r.body.getReader(),chunks=[];let size=0;
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>120000){await reader.cancel();fail()}chunks.push(value)}}finally{reader.releaseLock()}
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  })()]);}catch{fail()}finally{clearTimeout(timer);ctl.abort()}
 }
 return Object.freeze({
  async listMailboxes(){
   if(side!=='main')fail();
   const r=await command('listMailboxes',{});
   if(!exact(r,['state','mailboxes'])||r.state!=='MAILBOXES'||!Array.isArray(r.mailboxes)||r.mailboxes.length>64||r.mailboxes.some(x=>!safeId(x))||new Set(r.mailboxes).size!==r.mailboxes.length)fail();
   return Object.freeze([...r.mailboxes]);
  },
  async upload(envelope){
   envelopeDigest(envelope,mailbox,outgoing);
   const r=await command('send',{mailbox,envelope});
   if(!exact(r,['state','messageId','authoritativeCommit'])||!['QUEUED','ALREADY_QUEUED'].includes(r.state)||r.messageId!==envelope.header.messageId||r.authoritativeCommit!==false)fail();
   return Object.freeze({messageId:r.messageId,transportStored:true,authoritativeCommitConfirmed:false,retainPendingLocalMessage:true});
  },
  async poll(limit=8){
   if(!Number.isInteger(limit)||limit<1||limit>32)fail();
   const r=await command('poll',{mailbox,limit});
   if(!exact(r,['state','messages','authoritativeCommit'])||r.state!=='PENDING'||r.authoritativeCommit!==false||!Array.isArray(r.messages)||r.messages.length>limit)fail();
   const ids=new Set();
   for(const m of r.messages){if(!exact(m,['messageId','envelopeDigest'])||!safeId(m.messageId)||!HEX.test(m.envelopeDigest??'')||ids.has(m.messageId))fail();ids.add(m.messageId)}
   return Object.freeze(r.messages.map(m=>Object.freeze({...m})));
  },
  async receive(item){
   if(!exact(item,['messageId','envelopeDigest'])||!safeId(item.messageId)||!HEX.test(item.envelopeDigest??''))fail();
   const r=await command('receive',{mailbox,messageId:item.messageId});
   if(!exact(r,['state','envelope','transportAcknowledged','authoritativeCommit'])||r.state!=='AVAILABLE'||typeof r.transportAcknowledged!=='boolean'||r.authoritativeCommit!==false||r.envelope?.header?.messageId!==item.messageId||envelopeDigest(r.envelope,mailbox,incoming)!==item.envelopeDigest)fail();
   return Object.freeze({envelope:r.envelope,transportAcknowledged:r.transportAcknowledged,authoritativeCommitConfirmed:false});
  },
  // Call only after durable local processing. Never acknowledge on receipt alone.
  async acknowledge(item,{durablyProcessed=false}={}){
   if(durablyProcessed!==true||!exact(item,['messageId','envelopeDigest'])||!safeId(item.messageId)||!HEX.test(item.envelopeDigest??''))fail();
   const r=await command('ack',{mailbox,messageId:item.messageId,envelopeDigest:item.envelopeDigest});
   if(!exact(r,['state','authoritativeCommit'])||r.state!=='TRANSPORT_ACKNOWLEDGED'||r.authoritativeCommit!==false)fail();
   return Object.freeze({transportAcknowledged:true,authoritativeCommitConfirmed:false});
  }
 });
}
