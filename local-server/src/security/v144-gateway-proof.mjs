// V144 candidate: proof endpoint only. No auth sessions, database, proxy or listening socket.
import {createPublicKey,sign} from 'node:crypto';
const PRODUCT='CHS-SOFTWARE-001',SCHOOL='cornhill-school';
const path='/.well-known/chs-gateway-proof';
const bad=()=>{throw new TypeError('Invalid gateway configuration')};
const fingerprint=key=>createPublicKey(key).export({type:'spki',format:'der'}).toString('base64');
function originOf(v){
  if(typeof v!=='string'||v.length>253)bad();
  let u;try{u=new URL(v)}catch{bad()}
  if(u.protocol!=='https:'||u.origin!==v||u.port||u.username||u.password||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)||
    ['localhost','local','internal','invalid','example','test','trycloudflare.com','vercel.app','supabase.co','supabase.in','supabase.com'].some(s=>u.hostname===s||u.hostname.endsWith('.'+s)))bad();
  return u;
}
function canonicalNonce(n){return typeof n==='string'&&/^[A-Za-z0-9_-]{43}$/.test(n)&&Buffer.from(n,'base64url').length===32&&Buffer.from(n,'base64url').toString('base64url')===n}
function send(res,code,data){
  const body=JSON.stringify(data);
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'Strict-Transport-Security':'max-age=86400'});
  res.end(body);
}
export function createGatewayProofPair({staff,guardian,revision,policyPublicKey,limitPerMinute=120,clock=Date.now}={}){
  if(!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(limitPerMinute)||limitPerMinute<1||limitPerMinute>1000||typeof clock!=='function')bad();
  const p=policyPublicKey;
  if(p?.type!=='public'||p.asymmetricKeyType!=='ec'||p.asymmetricKeyDetails?.namedCurve!=='prime256v1')bad();
  const policyFingerprint=p.export({type:'spki',format:'der'}).toString('base64');
  const routes=[staff,guardian].map((v,i)=>{
    const purpose=i===0?'staff':'guardian',u=originOf(v?.origin),key=v?.proofKey;
    if(key?.type!=='private'||key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')bad();
    const fp=fingerprint(key);if(fp===policyFingerprint)bad();
    return {purpose,origin:u.origin,host:u.host,key,fp};
  });
  if(routes[0].origin===routes[1].origin||routes[0].fp===routes[1].fp||routes[1].host.endsWith('.lan'))bad();
  function handler(route){
    let windowStart=0,count=0;
    return (req,res)=>{
      const reject=(status=400)=>send(res,status,{error:'Gateway proof unavailable'});
      // Deploy only behind separately reviewed TLS termination. Forwarded headers do not establish trust.
      if(req.socket?.encrypted!==true||req.headers?.host!==route.host)return reject(403);
      if(req.method!=='GET')return reject(405);
      if(req.headers.authorization!==undefined||req.headers.cookie!==undefined||req.headers['transfer-encoding']!==undefined||
        (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))return reject(400);
      const target=req.url;
      if(typeof target!=='string'||target.length>256||!target.startsWith(path+'?'))return reject(404);
      let u;try{u=new URL(target,route.origin)}catch{return reject()}
      if(u.origin!==route.origin||u.pathname!==path||u.hash||[...u.searchParams.keys()].length!==3)return reject();
      const nonce=u.searchParams.get('nonce'),purpose=u.searchParams.get('purpose'),rev=u.searchParams.get('revision');
      if(!canonicalNonce(nonce)||purpose!==route.purpose||rev!==String(revision)||
        target!==path+'?'+new URLSearchParams({nonce,purpose,revision:rev}).toString())return reject();
      const now=clock();
      if(!Number.isSafeInteger(now)||now<0)return reject(503);
      if(now<windowStart)return reject(503);
      if(now-windowStart>=60000){windowStart=now;count=0}
      if(count>=limitPerMinute)return reject(429);
      count++;
      try{
        const payload=Buffer.from(JSON.stringify(['CHS-GATEWAY-PROOF-V1',PRODUCT,SCHOOL,route.origin,revision,nonce,now,purpose]));
        const signature=sign('sha256',payload,{key:route.key,dsaEncoding:'ieee-p1363'}).toString('base64url');
        return send(res,200,{issuedAt:now,signature});
      }catch{return reject(503)}
    };
  }
  return Object.freeze({staff:handler(routes[0]),guardian:handler(routes[1])});
}
