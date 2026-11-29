import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,webcrypto} from 'node:crypto';
import {createGatewayProofPair} from '../src/security/v144-gateway-proof.mjs';
import {verifyConnectionPolicy} from '../../native/cornhill-shell/connection/connection-policy.mjs';
import {probeGateway} from '../../native/cornhill-shell/connection/gateway-probe.mjs';
const key=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const policyKey=key(),staffKey=key(),guardianKey=key(),revision=12;
const staff='https://staff.school.edu',guardian='https://parents.school.edu';
const config={staff:{origin:staff,proofKey:staffKey.privateKey},guardian:{origin:guardian,proofKey:guardianKey.privateKey},policyPublicKey:policyKey.publicKey,revision};
const pair=createGatewayProofPair(config);
const nonce=randomBytes(32).toString('base64url');
const path='/.well-known/chs-gateway-proof?'+new URLSearchParams({nonce,purpose:'staff',revision:String(revision)});
function call(handler,req={}){
  let status,headers,body;
  handler({method:'GET',url:path,headers:{host:'staff.school.edu'},socket:{encrypted:true},...req},{writeHead:(s,h)=>{status=s;headers=h},end:b=>{body=b}});
  return {status,headers,body};
}
test('missing, wrong and shared keys or origins rejected',()=>{
 for(const patch of [{policyPublicKey:null},{staff:{...config.staff,proofKey:policyKey.privateKey}},{guardian:{...config.guardian,proofKey:staffKey.privateKey}},{guardian:{...config.guardian,origin:staff}},{staff:{...config.staff,origin:'http://staff.school.edu'}},{staff:{...config.staff,origin:'https://x.trycloudflare.com'}}])assert.throws(()=>createGatewayProofPair({...config,...patch}));
});
test('plain transport, wrong host and proxy-header impersonation rejected',()=>{
 for(const req of [{socket:{encrypted:false}},{headers:{host:'attacker.school.edu','x-forwarded-host':'staff.school.edu'}},{socket:{encrypted:false},headers:{host:'staff.school.edu','x-forwarded-proto':'https'}}])assert.equal(call(pair.staff,req).status,403);
});
test('method, credentials and request body rejected',()=>{
 assert.equal(call(pair.staff,{method:'POST'}).status,405);
 for(const h of [{cookie:'secret'},{authorization:'Bearer secret'},{'content-length':'1'},{'transfer-encoding':'chunked'}])assert.equal(call(pair.staff,{headers:{host:'staff.school.edu',...h}}).status,400);
});
test('unknown route, duplicate keys, noncanonical nonce, wrong purpose and revision rejected',()=>{
 for(const url of ['/app',path+'&nonce='+nonce,path.replace(nonce,'abc'),path.replace('purpose=staff','purpose=guardian'),path.replace('revision=12','revision=11'),path+'&extra=1'])assert.ok(call(pair.staff,{url}).status>=400);
});
test('only proof fields are returned and caching prohibited',()=>{
 const r=call(pair.staff);assert.equal(r.status,200);assert.deepEqual(Object.keys(JSON.parse(r.body)),['issuedAt','signature']);assert.equal(r.headers['Cache-Control'],'no-store');assert.equal(JSON.parse(r.body).signature.length,86);
});
test('guardian endpoint cannot serve a staff proof',()=>{assert.equal(call(pair.guardian,{headers:{host:'parents.school.edu'}}).status,400)});
test('rate bound and time rollback fail closed',()=>{
 let now=Date.now();const limited=createGatewayProofPair({...config,clock:()=>now,limitPerMinute:1});
 assert.equal(call(limited.staff).status,200);assert.equal(call(limited.staff).status,429);now-=1;assert.equal(call(limited.staff).status,503);now+=60001;assert.equal(call(limited.staff).status,200);
});
const subtle=webcrypto.subtle;
const importKey=k=>subtle.importKey('spki',k.export({type:'spki',format:'der'}),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
const policyPub=await importKey(policyKey.publicKey),staffPub=await importKey(staffKey.publicKey),guardianPub=await importKey(guardianKey.publicKey);
const now=Date.now(),raw={schema:1,product:'CHS-SOFTWARE-001',school:'cornhill-school',revision,issuedAt:now-1000,expiresAt:now+600000,lan:null,staff,guardian};
const bytes=Buffer.from(JSON.stringify(raw));
const {sign}=await import('node:crypto');
const policy=await verifyConnectionPolicy({payload:bytes.toString('base64url'),signature:sign('sha256',bytes,{key:policyKey.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')},{trustedPublicKey:policyPub,minimumRevision:revision,subtle});
function adapter(handler){return async (url,opts)=>{assert.equal(opts.credentials,'omit');const u=new URL(url);const r=call(handler,{url:u.pathname+u.search,headers:{host:u.host}});const res=new Response(r.body,{status:r.status,headers:r.headers});Object.defineProperty(res,'url',{value:url});return res}}
test('real Node signature interoperates with existing client WebCrypto verifier for staff and guardian',async()=>{
 for(const [purpose,mode,k,handler] of [['staff','remote',staffPub,pair.staff],['guardian','guardian',guardianPub,pair.guardian]]){
 const result=await probeGateway({policy,purpose,mode,trustedProofKey:k,cryptoImpl:webcrypto,fetchImpl:adapter(handler)});assert.equal(result.gatewayIdentityVerified,true);assert.equal(result.loginAuthorized,false);assert.equal(result.releaseAuthorized,false);}
});
test('wrong role signing key and wrong route denied by existing client',async()=>{
 await assert.rejects(probeGateway({policy,mode:'remote',trustedProofKey:guardianPub,cryptoImpl:webcrypto,fetchImpl:adapter(pair.staff)}));
 await assert.rejects(probeGateway({policy,mode:'remote',trustedProofKey:staffPub,cryptoImpl:webcrypto,fetchImpl:adapter(pair.guardian)}));
});
