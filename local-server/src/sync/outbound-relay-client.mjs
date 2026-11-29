// Outbound client transport candidate. The origin and token must be provisioned
// by a trusted school administrator; never use a URL supplied by a relay response.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const cursorOK=s=>typeof s==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(s)&&BigInt(s)<=9223372036854775807n;
const fail=()=>{throw new Error('Synchronization transport unavailable')};
const exact=(x,fields)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...fields].sort().join(',');
const directionFor=side=>side==='main'?'to-device':'to-main';
export function createOutboundRelayClient({origin,mailbox,side,token,fetchImpl=globalThis.fetch,timeoutMs=10000}={}){
 let u;try{u=new URL(origin)}catch{fail()}
 if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password||!UUID.test(mailbox)||!['main','device'].includes(side)||typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token)||Buffer.from(token,'base64url').toString('base64url')!==token||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)fail();
 const path=origin+'/v1/mailboxes/'+mailbox+'/messages';
 async function call(url,method,body){
  const ctl=new AbortController();let timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(new Error('Synchronization transport unavailable'))},timeoutMs)});
  try{
   return await Promise.race([deadline,(async()=>{
    const r=await fetchImpl(url,{method,body,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:ctl.signal,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{})}});
    if(r.status!==200||r.redirected||r.url!==url||!r.body||r.headers.get('content-type')?.split(';')[0].trim()!=='application/json')fail();
    const reader=r.body.getReader(),parts=[];let n=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>800000){await reader.cancel();fail()}parts.push(value)}}finally{reader.releaseLock()}
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
   })()]);
  }catch{fail()}finally{clearTimeout(timer);ctl.abort()}
 }
 return Object.freeze({
  async upload(envelope){
   if(envelope?.header?.mailbox!==mailbox||envelope.header.direction!==directionFor(side)||!UUID.test(envelope.header.messageId))fail();
   const body=JSON.stringify(envelope);if(Buffer.byteLength(body)>90000)fail();
   const r=await call(path,'POST',body);
   if(!exact(r,['messageId','stored'])||r.messageId!==envelope.header.messageId||r.stored!==true)fail();
   return Object.freeze({messageId:r.messageId,transportStored:true,authoritativeCommitConfirmed:false,retainPendingLocalMessage:true});
  },
  async pull(after='0'){
   if(!cursorOK(after))fail();const r=await call(path+'?after='+after,'GET');
   if(!exact(r,['messages','nextCursor'])||!Array.isArray(r.messages)||r.messages.length>8||!cursorOK(r.nextCursor))fail();
   let cursor=after;const direction=side==='main'?'to-main':'to-device';
   for(const m of r.messages){
    if(!exact(m,['cursor','envelope'])||!cursorOK(m.cursor)||BigInt(m.cursor)<=BigInt(cursor)||m.envelope?.header?.mailbox!==mailbox||m.envelope.header.direction!==direction||!UUID.test(m.envelope.header.messageId))fail();
    cursor=m.cursor;
   }
   if(cursor!==r.nextCursor)fail();
   // The receiver must authenticate/decrypt and durably process every envelope
   // before persisting this proposed cursor. No automatic cursor advancement.
   return Object.freeze({messages:r.messages,proposedCursor:cursor,persistCursorAutomatically:false});
  }
 });
}
