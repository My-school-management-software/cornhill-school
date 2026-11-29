import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {verifyConnectionPolicy} from '../connection/connection-policy.mjs';
import {probeGateway,proofBytes} from '../connection/gateway-probe.mjs';
import {networkStatus,attachNetworkStatus} from '../connection/network-status.mjs';
const subtle=webcrypto.subtle;
const keys=await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
const proof=await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
const now=Date.now();
const raw={schema:1,product:'CHS-SOFTWARE-001',school:'cornhill-school',revision:9,issuedAt:now-1000,expiresAt:now+3600000,lan:'https://school.lan',staff:'https://staff.school.edu',guardian:'https://parents.school.edu'};
const bytes=Buffer.from(JSON.stringify(raw));
const policy=await verifyConnectionPolicy({payload:bytes.toString('base64url'),signature:Buffer.from(await subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,bytes)).toString('base64url')},{trustedPublicKey:keys.publicKey,minimumRevision:9});
const defaults={policy,mode:'remote',trustedProofKey:proof.publicKey,cryptoImpl:webcrypto};
function reply(fn=async p=>p,{redirect=false,status=200,wrongUrl=false,key=proof.privateKey}={}){
 return async (url,options)=>{
  assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');assert.equal(options.referrerPolicy,'no-referrer');assert.equal(options.method,'GET');
  const u=new URL(url);assert.equal(u.pathname,'/.well-known/chs-gateway-proof');
  const issuedAt=Date.now();const p=await fn({origin:u.origin,revision:Number(u.searchParams.get('revision')),nonce:u.searchParams.get('nonce'),issuedAt,purpose:u.searchParams.get('purpose')});
  const signature=Buffer.from(await subtle.sign({name:'ECDSA',hash:'SHA-256'},key,proofBytes(p))).toString('base64url');
  const response=new Response(JSON.stringify({issuedAt:p.issuedAt,signature}),{status,headers:{'content-type':'application/json'}});
  Object.defineProperties(response,{url:{value:wrongUrl?'https://wrong.school.edu/':url},redirected:{value:redirect}});return response;
 }
}
test('signed fresh staff proof verifies reachability only',async()=>{const s=await probeGateway({...defaults,fetchImpl:reply()});assert.equal(s.gatewayIdentityVerified,true);assert.equal(s.loginAuthorized,false);assert.equal(s.automaticSyncEnabled,false);assert.equal(s.releaseAuthorized,false)});
test('LAN and guardian signed routes remain separate',async()=>{assert.equal((await probeGateway({...defaults,mode:'lan',fetchImpl:reply()})).origin,raw.lan);assert.equal((await probeGateway({...defaults,purpose:'guardian',mode:'guardian',fetchImpl:reply()})).origin,raw.guardian);await assert.rejects(probeGateway({...defaults,purpose:'guardian',fetchImpl:reply()}))});
test('unsigned raw policy and absent trust never cause network I/O',async()=>{let calls=0;const fetchImpl=()=>{calls++};await assert.rejects(probeGateway({...defaults,policy:raw,fetchImpl}));await assert.rejects(probeGateway({...defaults,trustedProofKey:null,fetchImpl}));assert.equal(calls,0)});
test('wrong signer, nonce, origin, revision and purpose fail closed',async()=>{await assert.rejects(probeGateway({...defaults,fetchImpl:reply(undefined,{key:keys.privateKey})}));for(const patch of [{nonce:'replayed'},{origin:raw.guardian},{revision:8},{purpose:'guardian'}])await assert.rejects(probeGateway({...defaults,fetchImpl:reply(async p=>({...p,...patch}))}))});
test('old and future proofs fail closed',async()=>{for(const issuedAt of [Date.now()-60000,Date.now()+60000])await assert.rejects(probeGateway({...defaults,fetchImpl:reply(async p=>({...p,issuedAt}))}))});
test('redirect, alternate response URL and HTTP error denied',async()=>{for(const opts of [{redirect:true},{wrongUrl:true},{status:403}])await assert.rejects(probeGateway({...defaults,fetchImpl:reply(undefined,opts)}))});
test('oversized and malformed responses fail closed',async()=>{for(const body of ['x'.repeat(2049),'{"issuedAt":1,"issuedAt":1,"signature":"x"}'])await assert.rejects(probeGateway({...defaults,fetchImpl:async url=>{const r=new Response(body,{headers:{'content-type':'application/json'}});Object.defineProperty(r,'url',{value:url});return r}}))});
test('timeout rejects a hung transport',async()=>{await assert.rejects(probeGateway({...defaults,timeoutMs:10,fetchImpl:()=>new Promise(()=>{})}))});
test('each connection uses a different nonce',async()=>{const nonces=[];const fetchImpl=reply(async p=>{nonces.push(p.nonce);return p});await probeGateway({...defaults,fetchImpl});await probeGateway({...defaults,fetchImpl});assert.notEqual(nonces[0],nonces[1])});
test('online status never authorizes gateway or login',()=>{for(const value of [true,false,undefined]){const s=networkStatus(value);assert.equal(s.gatewayVerified,false);assert.equal(s.loginAuthorized,false);assert.equal(s.automaticSyncEnabled,false)}});
test('online and offline events update visible advisory and detach',()=>{let online=false;const target={textContent:''},events=new EventTarget();const detach=attachNetworkStatus({target,events,online:()=>online});assert.match(target.textContent,/unavailable/);online=true;events.dispatchEvent(new Event('online'));assert.match(target.textContent,/not been verified/);online=false;events.dispatchEvent(new Event('offline'));assert.match(target.textContent,/unavailable/);detach();online=true;events.dispatchEvent(new Event('online'));assert.match(target.textContent,/unavailable/)});
