// Restricted pilot only. Uses caller-owned authenticated Supabase sessions.
// No service key, password, token persistence, device enrollment or production enable switch.
// Slots must be provisioned by a separate approved enrollment process.
import {createHash} from 'node:crypto';
const ORIGIN='https://bfzjanerrfdbzvxtsljh.supabase.co';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX=/^[0-9a-f]{64}$/;
const deny=()=>{throw Error('Authenticated relay candidate rejected')};
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...k].sort().join(',');
const sha=s=>createHash('sha256').update(s).digest('hex');
function claims(t){
 if(typeof t!=='string'||t.length>8192||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(t))deny();
 try{return JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString('utf8'))}catch{deny()}
}
function payload(s){if(typeof s!=='string'||s.length<1||s.length>90000||!/^[A-Za-z0-9_-]+$/.test(s))deny();return s}
export function createAuthenticatedRpcCandidate({origin,publicKey,getAccessToken,mailbox,fetchImpl=globalThis.fetch,clock=Date.now,syntheticOnly=false}={}){
 if(syntheticOnly!==true||origin!==ORIGIN||!UUID.test(mailbox??'')||typeof getAccessToken!=='function'||typeof fetchImpl!=='function'||typeof clock!=='function'||typeof publicKey!=='string'||publicKey.length>8192)deny();
 if(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publicKey)&&claims(publicKey)?.role!=='anon')deny();
 async function call(name,params){
  const token=await getAccessToken(),c=claims(token),now=clock();
  // This local check is only a guard against misconfiguration. The hosted gateway
  // verifies JWT signatures, and PostgreSQL RLS authorizes the paired session.
  if(c?.role!=='authenticated'||c.is_anonymous!==false||!UUID.test(c.sub??'')||!UUID.test(c.session_id??'')||!Number.isSafeInteger(now)||!Number.isSafeInteger(c.exp)||c.exp<=Math.floor(now/1000))deny();
  const url=origin+'/rest/v1/rpc/chs_auth_candidate_'+name;
  const controller=new AbortController();let timer;
  try{
   const result=await Promise.race([new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Timeout'))},10000)}),(async()=>{
    const r=await fetchImpl(url,{method:'POST',headers:{apikey:publicKey,Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(params),signal:controller.signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
    if(r.status!==200||r.url!==url||r.redirected||r.headers.get('content-type')?.split(';')[0].trim()!=='application/json'||!r.body)deny();
    const reader=r.body.getReader(),chunks=[];let n=0;
    try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>125000){await reader.cancel();deny()}chunks.push(x.value)}}finally{reader.releaseLock()}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    if(data?.productionSyncEnabled!==false)deny();return data;
   })()]);
   return result;
  }catch{deny()}finally{clearTimeout(timer);controller.abort()}
 }
 return Object.freeze({
  async send(slot,encoded){if(!UUID.test(slot??''))deny();const r=await call('send',{p_slot:slot,p_encoded:payload(encoded)});if(!exact(r,['state','productionSyncEnabled'])||!['STORED','ALREADY_STORED'].includes(r.state))deny();return Object.freeze({transportStored:true,slot,digest:sha(encoded),authoritativeCommitConfirmed:false})},
  async pending(){const r=await call('pending',{p_mailbox:mailbox});if(!exact(r,['state','messages','productionSyncEnabled'])||r.state!=='PENDING'||!Array.isArray(r.messages)||r.messages.length>32||new Set(r.messages.map(x=>x?.slot)).size!==r.messages.length||r.messages.some(x=>!exact(x,['slot','digest'])||!UUID.test(x.slot)||!HEX.test(x.digest)))deny();return Object.freeze(r.messages.map(x=>Object.freeze({...x})))},
  async receive(item){if(!exact(item,['slot','digest'])||!UUID.test(item.slot)||!HEX.test(item.digest))deny();const r=await call('receive',{p_slot:item.slot});if(!exact(r,['state','digest','encoded','productionSyncEnabled'])||r.state!=='AVAILABLE'||r.digest!==item.digest||sha(payload(r.encoded))!==item.digest)deny();return Object.freeze({encoded:r.encoded,transportStored:true,authoritativeCommitConfirmed:false})},
  async acknowledge(item,{durablyProcessed=false}={}){if(durablyProcessed!==true||!exact(item,['slot','digest'])||!UUID.test(item.slot)||!HEX.test(item.digest))deny();const r=await call('ack',{p_slot:item.slot,p_digest:item.digest});if(!exact(r,['state','productionSyncEnabled'])||!['ACKNOWLEDGED','ALREADY_ACKNOWLEDGED'].includes(r.state))deny();return Object.freeze({transportAcknowledged:true,authoritativeCommitConfirmed:false})}
 });
}
