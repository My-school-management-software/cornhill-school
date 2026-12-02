import {Buffer} from 'node:buffer';
// Outbound-only candidate. No automatic retry, local writes, or authority to post school records.
import {signedCommand,signRelayCommand,envelopeDigest} from './relay-cloud-core.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest=/^[a-f0-9]{64}$/;
const MAX=100000;
const states={register:['REGISTERED','ALREADY_REGISTERED'],revoke:['REVOKED'],listMailboxes:['MAILBOXES'],send:['QUEUED','ALREADY_QUEUED'],poll:['PENDING'],receive:['AVAILABLE','WAITING','EXPIRED','TRANSPORT_ACKNOWLEDGED'],ack:['TRANSPORT_ACKNOWLEDGED'],status:['UNKNOWN','QUEUED','TRANSPORT_ACKNOWLEDGED','EXPIRED_UNACKNOWLEDGED'],compact:['COMPACTED'],usage:['USAGE'],globalUsage:['GLOBAL_USAGE'],renewGrant:['GRANT_RENEWED']};
const fail=code=>{throw Object.assign(Error(code),{code});};
function validate(action,p,r,expectedDigest){
 if(!r||typeof r!=='object'||Array.isArray(r)||!states[action].includes(r.state)||('authoritativeCommit' in r&&r.authoritativeCommit!==false))fail('RESPONSE_INVALID');
 const out={state:r.state,authoritativeCommit:false};
 if(action==='send'){if(r.messageId!==p.envelope?.header?.messageId)fail('RESPONSE_MISMATCH');out.messageId=r.messageId;}
 if(action==='listMailboxes'){if(!Array.isArray(r.mailboxes)||r.mailboxes.length>64||!r.mailboxes.every(x=>uuid.test(x))||new Set(r.mailboxes).size!==r.mailboxes.length)fail('RESPONSE_INVALID');out.mailboxes=r.mailboxes;}
 if(action==='poll'){if(!Array.isArray(r.messages)||r.messages.length>p.limit||r.messages.length>32||!r.messages.every(x=>x&&uuid.test(x.messageId)&&digest.test(x.envelopeDigest))||new Set(r.messages.map(x=>x.messageId)).size!==r.messages.length)fail('RESPONSE_INVALID');out.messages=r.messages.map(({messageId,envelopeDigest})=>({messageId,envelopeDigest}));}
 if(action==='receive'&&r.state==='AVAILABLE'){const e=r.envelope;if(e?.header?.mailbox!==p.mailbox||e?.header?.messageId!==p.messageId||envelopeDigest(e)!==expectedDigest||typeof r.transportAcknowledged!=='boolean')fail('RESPONSE_MISMATCH');out.envelope=e;out.transportAcknowledged=r.transportAcknowledged;}
 if(action==='status'&&r.state!=='UNKNOWN'){if(r.envelopeDigest!==expectedDigest)fail('RESPONSE_MISMATCH');out.envelopeDigest=r.envelopeDigest;}
 if(action==='compact'){if(!Number.isInteger(r.compacted)||r.compacted<0||r.compacted>p.limit)fail('RESPONSE_INVALID');out.compacted=r.compacted;}
 if(action==='usage'){for(const k of ['identities','retained','pending','expiredUnacknowledged','payloadLimit','identityLimit']){if(!Number.isSafeInteger(r[k])||r[k]<0)fail('RESPONSE_INVALID');out[k]=r[k];}}
 if(action==='globalUsage'){for(const k of ['identities','payloadBytes','identityLimit','payloadByteLimit']){if(!Number.isSafeInteger(r[k])||r[k]<0)fail('RESPONSE_INVALID');out[k]=r[k];}}
 return out;
}
export function createOutboundRelayClient({url,approvedOrigin,actor,privateKey,signCommand,timeoutMs=10000,fetchImpl=globalThis.fetch,readGatewayToken}={}){
 const u=new URL(url);const native=typeof signCommand==='function'&&privateKey===undefined;
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/relay/v1/command'||!uuid.test(actor??'')||(!native&&(signCommand!==undefined||privateKey?.type!=='private'||privateKey.asymmetricKeyType!=='ed25519'))||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>30000||typeof fetchImpl!=='function')fail('CONFIG_INVALID');
 const destination=u.href;
 if(approvedOrigin!==u.origin)fail('ORIGIN_NOT_APPROVED');
 if(readGatewayToken!==undefined&&typeof readGatewayToken!=='function')fail('CONFIG_INVALID');
 const headers={'content-type':'application/json','accept':'application/json'};
 async function read(path,options,signal){
  if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')fail('TLS_DISABLED');
  signal?.throwIfAborted();
  const deadline=AbortSignal.timeout(timeoutMs);
  const requestSignal=signal?AbortSignal.any([signal,deadline]):deadline;
  const target=new URL(path,destination).href;
  if(readGatewayToken){
   const token=await readGatewayToken({signal:requestSignal});
   if(typeof token!=='string'||token.length>4096||!/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))fail('CHS_DEVICE_HELD');
   options={...options,headers:{...options.headers,authorization:'Bearer '+token}};
  }
  requestSignal.throwIfAborted();
  let response;
  try{response=await fetchImpl(target,{...options,redirect:'error',cache:'no-store',signal:requestSignal});}catch{signal?.throwIfAborted();fail('OUTCOME_UNKNOWN');}
  if(response.redirected||response.url&&response.url!==target){await response.body?.cancel();fail('OUTCOME_UNKNOWN');}
  if(response.status!==200){await response.body?.cancel();fail(response.status===429?'BACKPRESSURE_OR_UNKNOWN':response.status===403?'CHS_DEVICE_HELD':'OUTCOME_UNKNOWN');}
  if(response.headers.get('content-type')?.split(';')[0].trim()!=='application/json'||!response.body){await response.body?.cancel();fail('OUTCOME_UNKNOWN');}
  let parsed;
  try{
   const reader=response.body.getReader(),chunks=[];
   let total=0;
   while(true){
    const {done,value}=await reader.read();
    if(done)break;
    total+=value.byteLength;
    if(total>MAX){await reader.cancel();fail('RESPONSE_TOO_LARGE');}
    chunks.push(Buffer.from(value));
   }
   const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
   parsed=JSON.parse(raw);
   if(JSON.stringify(parsed)!==raw)fail('RESPONSE_INVALID');
  }catch{fail('OUTCOME_UNKNOWN');}
  signal?.throwIfAborted();
  if(parsed?.productionSyncEnabled===true)fail('CHS_UNSAFE_SYNC_RESULT');
  return parsed;
 }
 return Object.freeze({async readEpoch({signal}={}){
  const value=await read('/relay/v1/epoch',{method:'GET',headers:{accept:'application/json'}},signal);
  if(!uuid.test(value?.epoch??'')||value.productionSyncEnabled!==false)fail('RESPONSE_INVALID');
  return value.epoch;
 },async command(action,payload,{expectedDigest,signal}={}){
  if(!Object.hasOwn(states,action)||!payload||typeof payload!=='object'||Array.isArray(payload))fail('COMMAND_INVALID');
  if(['status','receive'].includes(action)&&!digest.test(expectedDigest??''))fail('EXPECTED_DIGEST_REQUIRED');
  if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')fail('TLS_DISABLED');
  signal?.throwIfAborted();
  const body=JSON.stringify(native?await signRelayCommand({actor,signCommand:bytes=>signCommand(bytes,{signal}),action,payload}):signedCommand({actor,privateKey,action,payload}));if(Buffer.byteLength(body)>MAX)fail('COMMAND_TOO_LARGE');
  signal?.throwIfAborted();
  const parsed=await read(destination,{method:'POST',headers,body},signal);
  try{return validate(action,payload,parsed,expectedDigest);}catch{fail('OUTCOME_UNKNOWN');}
 }});
}
