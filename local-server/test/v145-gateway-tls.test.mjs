import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,webcrypto} from 'node:crypto';
import {createServer,request} from 'node:https';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createGatewayProofPair} from '../src/security/v144-gateway-proof.mjs';
import {verifyConnectionPolicy} from '../../native/cornhill-shell/connection/connection-policy.mjs';
import {probeGateway} from '../../native/cornhill-shell/connection/gateway-probe.mjs';
test('V145 real TLS loopback transport, distinct staff/guardian identities and certificate validation',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'chs-v145-tls-'));
 const servers=[];
 t.after(async()=>{for(const server of servers){server.closeAllConnections();await new Promise(r=>server.close(r))}rmSync(dir,{recursive:true,force:true})});
 const cert=join(dir,'test-cert.pem'),priv=join(dir,'test-key.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',priv,'-out',cert,'-days','1','-subj','/CN=staff.school.edu','-addext','subjectAltName=DNS:staff.school.edu,DNS:parents.school.edu'],{stdio:'ignore'});
 const tls={key:readFileSync(priv),cert:readFileSync(cert)};
 const makeKey=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const p=makeKey(),s=makeKey(),g=makeKey();
 const staff='https://staff.school.edu',guardian='https://parents.school.edu',revision=15;
 const handlers=createGatewayProofPair({staff:{origin:staff,proofKey:s.privateKey},guardian:{origin:guardian,proofKey:g.privateKey},policyPublicKey:p.publicKey,revision});
 const ports=new Map();
 for(const [origin,handler] of [[staff,handlers.staff],[guardian,handlers.guardian]]){
  const server=createServer(tls,handler);servers.push(server);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  ports.set(origin,server.address().port);
 }
 const subtle=webcrypto.subtle;
 const pub=k=>subtle.importKey('spki',k.export({type:'spki',format:'der'}),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 const now=Date.now(),raw={schema:1,product:'CHS-SOFTWARE-001',school:'cornhill-school',revision,issuedAt:now-1000,expiresAt:now+600000,lan:null,staff,guardian};
 const bytes=Buffer.from(JSON.stringify(raw));
 const policy=await verifyConnectionPolicy({payload:bytes.toString('base64url'),signature:sign('sha256',bytes,{key:p.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')},{trustedPublicKey:await pub(p.publicKey),minimumRevision:revision,subtle});
 // Explicitly loopback-only synthetic DNS mapping. Never contacts the named public hosts.
 function transport({trust=true,hostMismatch=false,wrongPort=false}={}){
  return (url,opts)=>new Promise((resolve,reject)=>{
   assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');
   const u=new URL(url),port=ports.get(wrongPort?guardian:u.origin);
   assert.ok(port);
   const req=request({hostname:'127.0.0.1',port,servername:hostMismatch?'unrelated.school.edu':u.hostname,ca:trust?tls.cert:undefined,rejectUnauthorized:true,method:'GET',path:u.pathname+u.search,headers:{Host:u.host,Accept:'application/json'},signal:opts.signal,agent:false},res=>{
    const chunks=[];let size=0;
    res.on('data',chunk=>{size+=chunk.length;if(size>2048){req.destroy(new Error('oversized'));return}chunks.push(chunk)});
    res.on('error',reject);res.on('end',()=>{const result=new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers});Object.defineProperty(result,'url',{value:url});resolve(result)});
   });
   req.on('error',reject);req.end();
  });
 }
 const staffPublic=await pub(s.publicKey),guardianPublic=await pub(g.publicKey);
 const opts={policy,mode:'remote',trustedProofKey:staffPublic,cryptoImpl:webcrypto};
 await t.test('staff over authenticated TLS',async()=>{const r=await probeGateway({...opts,fetchImpl:transport()});assert.equal(r.gatewayIdentityVerified,true);assert.equal(r.loginAuthorized,false)});
 await t.test('guardian over separate authenticated TLS',async()=>{const r=await probeGateway({...opts,purpose:'guardian',mode:'guardian',trustedProofKey:guardianPublic,fetchImpl:transport()});assert.equal(r.gatewayIdentityVerified,true);assert.equal(r.releaseAuthorized,false)});
 await t.test('untrusted certificate rejected',async()=>await assert.rejects(probeGateway({...opts,fetchImpl:transport({trust:false})})));
 await t.test('TLS hostname mismatch rejected',async()=>await assert.rejects(probeGateway({...opts,fetchImpl:transport({hostMismatch:true})})));
 await t.test('wrong gateway and wrong role key rejected',async()=>{await assert.rejects(probeGateway({...opts,fetchImpl:transport({wrongPort:true})}));await assert.rejects(probeGateway({...opts,trustedProofKey:guardianPublic,fetchImpl:transport()}))});
});
