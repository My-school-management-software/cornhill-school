// V130: transport-independent, signed endpoint policy. No I/O or credential handling.
import {approvedGateway} from './startup.mjs';
export const SCHOOL_ID='cornhill-school';
export const PRODUCT_ID='CHS-SOFTWARE-001';
export const MAIN_ORIGIN='https://localhost:4174';
const own=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
const fail=()=>{throw new Error('Untrusted school connection policy')};
const td=new TextDecoder('utf-8',{fatal:true});
const verifiedPolicies=new WeakSet();
function decode(s,max){
  if(typeof s!=='string'||s.length>max||!s.length||!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)fail();
  let raw;try{raw=atob(s.replace(/-/g,'+').replace(/_/g,'/'));}catch{fail();}
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  const round=btoa(raw).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  if(round!==s)fail();
  return bytes;
}
function lanOrigin(s){
  if(typeof s!=='string'||s.length>253)return false;
  try{
    const u=new URL(s);
    return s===u.origin&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+lan$/.test(u.hostname);
  }catch{return false;}
}
export async function verifyConnectionPolicy(envelope,{trustedPublicKey,minimumRevision,now=Date.now(),subtle=globalThis.crypto?.subtle}={}){
  // trustedPublicKey and revision floor MUST originate in protected local provisioning,
  // never from the envelope, user-entered URL, provider or unauthenticated network.
  if(!subtle||!trustedPublicKey||!Number.isSafeInteger(minimumRevision)||minimumRevision<1||
    !Number.isSafeInteger(now)||!own(envelope,['payload','signature']))fail();
  const bytes=decode(envelope.payload,8192),sig=decode(envelope.signature,128);
  if(sig.length!==64)fail();
  let valid=false;
  try{
    valid=trustedPublicKey.type==='public'&&trustedPublicKey.algorithm.name==='ECDSA'&&
      trustedPublicKey.algorithm.namedCurve==='P-256'&&
      await subtle.verify({name:'ECDSA',hash:'SHA-256'},trustedPublicKey,sig,bytes);
  }catch{fail();}
  if(!valid)fail();
  let p;try{p=JSON.parse(td.decode(bytes));}catch{fail();}
  if(!own(p,['schema','product','school','revision','issuedAt','expiresAt','lan','staff','guardian'])||
    p.schema!==1||p.product!==PRODUCT_ID||p.school!==SCHOOL_ID||
    !Number.isSafeInteger(p.revision)||p.revision<minimumRevision||
    !Number.isSafeInteger(p.issuedAt)||!Number.isSafeInteger(p.expiresAt)||
    p.issuedAt>now+60_000||p.expiresAt<=now||p.expiresAt<=p.issuedAt||
    p.expiresAt-p.issuedAt>30*86400_000)fail();
  if(p.lan!==null&&!lanOrigin(p.lan))fail();
  if(p.staff!==null&&!approvedGateway(p.staff))fail();
  if(p.guardian!==null&&!approvedGateway(p.guardian))fail();
  if(p.staff!==null&&p.staff===p.guardian)fail();
  const result=Object.freeze({...p});
  verifiedPolicies.add(result);
  return result;
}
export function availableModes({device,purpose,policy,now=Date.now()}){
  if(!['main','client'].includes(device)||!['staff','guardian'].includes(purpose))fail();
  // Only a freshly verified policy is to be supplied by the provisioning layer.
  // This function plans modes; it never opens a URL or authenticates a user.
  const active=policy&&verifiedPolicies.has(policy)&&policy.expiresAt>now;
  const routes=[];
  if(purpose==='staff'&&device==='main')routes.push(Object.freeze({mode:'local',origin:MAIN_ORIGIN}));
  if(active&&purpose==='staff'&&policy.lan)routes.push(Object.freeze({mode:'lan',origin:policy.lan}));
  if(active&&purpose==='staff'&&policy.staff)routes.push(Object.freeze({mode:'remote',origin:policy.staff}));
  if(active&&purpose==='guardian'&&policy.guardian)routes.push(Object.freeze({mode:'guardian',origin:policy.guardian}));
  return Object.freeze({routes:Object.freeze(routes),automaticSyncEnabled:false,automaticFailoverOfWrites:false,
    recoveryRequiresAdministrator:true,releaseAuthorized:false});
}
export function transitionPlan({currentOrigin,nextOrigin,hasPendingWrite}){
  if(typeof nextOrigin!=='string'||!nextOrigin||typeof hasPendingWrite!=='boolean')fail();
  if(hasPendingWrite)return Object.freeze({action:'stop_and_reconcile',forwardCredentials:false,retryWrite:false});
  if(currentOrigin===nextOrigin)return Object.freeze({action:'stay',forwardCredentials:false,retryWrite:false});
  return Object.freeze({action:'reauthenticate',forwardCredentials:false,retryWrite:false});
}
