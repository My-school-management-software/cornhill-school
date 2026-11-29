// V143: credential-free, signed gateway reachability candidate. Never grants login.
import {availableModes,PRODUCT_ID,SCHOOL_ID} from './connection-policy.mjs';
const enc=new TextEncoder();
const fail=()=>{throw new Error('Gateway identity not verified')};
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
function un64(value){
  if(typeof value!=='string'||!(/^[A-Za-z0-9_-]{86}$/).test(value))fail();
  let bytes;try{bytes=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))}catch{fail()}
  if(bytes.length!==64||b64(bytes)!==value)fail();return bytes;
}
export function proofBytes({origin,revision,nonce,issuedAt,purpose}){
  return enc.encode(JSON.stringify(['CHS-GATEWAY-PROOF-V1',PRODUCT_ID,SCHOOL_ID,origin,revision,nonce,issuedAt,purpose]));
}
async function boundedJson(response){
  if(!response.body||response.headers.get('content-type')?.split(';')[0].trim()!=='application/json')fail();
  const reader=response.body.getReader();let size=0;const parts=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();fail()}parts.push(value)}}finally{reader.releaseLock()}
  const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength}
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes),p=JSON.parse(raw);
  if(!p||Array.isArray(p)||Object.keys(p).join(',')!=='issuedAt,signature'||JSON.stringify(p)!==raw)fail();
  return p;
}
export async function probeGateway({device='client',purpose='staff',policy,mode,trustedProofKey,fetchImpl=globalThis.fetch,cryptoImpl=globalThis.crypto,timeoutMs=5000}={}){
  // Trust key and policy must come from protected school provisioning, not a network response.
  const route=availableModes({device,purpose,policy}).routes.find(r=>r.mode===mode&&mode!=='local');
  if(!route||!cryptoImpl?.subtle||trustedProofKey?.type!=='public'||trustedProofKey?.algorithm?.name!=='ECDSA'||trustedProofKey?.algorithm?.namedCurve!=='P-256'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)fail();
  const nonce=b64(cryptoImpl.getRandomValues(new Uint8Array(32)));
  const url=new URL('/.well-known/chs-gateway-proof',route.origin);url.searchParams.set('nonce',nonce);url.searchParams.set('purpose',purpose);url.searchParams.set('revision',String(policy.revision));
  const ctl=new AbortController();const started=Date.now();
  let timer;const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(new Error('Gateway identity not verified'))},timeoutMs)});
  try{
    const check=async()=>{
      const res=await fetchImpl(url.href,{method:'GET',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:ctl.signal,headers:{Accept:'application/json'}});
      if(res.status!==200||res.redirected||res.url!==url.href)fail();
      const {issuedAt,signature}=await boundedJson(res);
      const now=Date.now();
      if(!Number.isSafeInteger(issuedAt)||issuedAt<started-30000||issuedAt>now+30000||policy.expiresAt<=now)fail();
      if(!await cryptoImpl.subtle.verify({name:'ECDSA',hash:'SHA-256'},trustedProofKey,un64(signature),proofBytes({origin:route.origin,revision:policy.revision,nonce,issuedAt,purpose})))fail();
      return Object.freeze({mode,origin:route.origin,gatewayIdentityVerified:true,loginAuthorized:false,automaticSyncEnabled:false,releaseAuthorized:false});
    };
    return await Promise.race([check(),deadline]);
  }catch{fail()}finally{clearTimeout(timer);ctl.abort()}
}
