// Isolated real HTTPS rehearsal. No working database, network relay or school accounts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {request} from 'node:https';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createCornhillHttpsServer} from '../../local-server/src/https-server.mjs';
import {createAuthHttpHandler} from '../../local-server/src/security/auth-http-handler.mjs';
import {AuthenticationError,CsrfValidationError} from '../../local-server/src/security/auth-service.mjs';
import {createOpaqueSessionSecrets} from '../../local-server/src/security/session-tokens.mjs';
import {SESSION_COOKIE_NAME,CSRF_COOKIE_NAME} from '../../local-server/src/security/session-cookies.mjs';
const origin='https://localhost';
test('real local HTTPS shells, cookie isolation, logout and bounded 32-client rehearsal',{timeout:45000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'chs-c-https-'));
 const certPath=join(dir,'cert.pem'),keyPath=join(dir,'key.pem');
 let server;
 t.after(async()=>{if(server?.listening){server.closeAllConnections();await new Promise(r=>server.close(r))}await rm(dir,{recursive:true,force:true})});
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:10000});
 await chmod(keyPath,0o600);const ca=await readFile(certPath);
 // Only the auth service is a synthetic in-memory adapter; HTTP and TLS code are real.
 const sessions=new Map(),staffIds=new Map();
 function issue(kind){
  const s=createOpaqueSessionSecrets(),principal={id:randomUUID(),principalType:kind};
  sessions.set(s.sessionToken,{principal,csrf:s.csrfToken});
  return {...s,principal,cookieMaxAgeSeconds:60,expiresAt:new Date(Date.now()+60000)};
 }
 const authService={
  async loginStaff({username,password}){if(!/^synthetic-\d+$/.test(username)||password!=='synthetic-fixture-only')throw new AuthenticationError();const s=issue('staff');staffIds.set(username,s.principal.id);return s},
  async loginGuardian(){return issue('guardian')},
  async authenticate({sessionToken}){const s=sessions.get(sessionToken);if(!s)throw new AuthenticationError();return s.principal},
  async logout({sessionToken,csrfToken}){const s=sessions.get(sessionToken);if(!s)return false;if(s.csrf!==csrfToken)throw new CsrfValidationError();sessions.delete(sessionToken);return true}
 };
 server=await createCornhillHttpsServer({authHandler:createAuthHttpHandler({authService,expectedOrigin:origin}),expectedOrigin:origin,certPath,keyPath,host:'127.0.0.1'});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 assert.equal(server.address().address,'127.0.0.1');
 function call(path,{method='GET',headers={},body,trust=true}={}){
  return new Promise((resolve,reject)=>{
   const req=request({hostname:'127.0.0.1',port:server.address().port,servername:'localhost',ca:trust?ca:undefined,rejectUnauthorized:true,method,path,agent:false,headers:{host:'localhost',...headers}},res=>{
    const chunks=[];let bytes=0;
    res.on('data',c=>{bytes+=c.length;if(bytes>2*1024*1024){req.destroy(Error('response too large'));return}chunks.push(c)});
    res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')}));
    res.on('error',reject);
   });
   req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('request timeout')));req.end(body);
  });
 }
 const routes=['/','/app','/school','/academics','/bursar','/leadership','/staff-operations','/attendance-import','/guardian','/sw.js'];
 for(const route of routes){const r=await call(route);assert.equal(r.status,200);assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.headers['x-frame-options'],'DENY');assert.ok(r.headers['content-security-policy']);assert.ok(r.body.length>0)}
 const readiness=JSON.parse((await call('/api/v1/readiness')).body);assert.equal(readiness.status,'blocked');assert.equal(readiness.blockers.length,5);
 assert.equal((await call('/app',{method:'POST'})).status,405);
 assert.equal((await call('/api/v1/health',{headers:{host:'wrong.example'}})).status,421);
 assert.equal((await call('/api/v1/auth/session')).status,401);
 await assert.rejects(call('/api/v1/health',{trust:false}));
 const login=(i,from=origin)=>call('/api/v1/auth/staff/login',{method:'POST',headers:{origin:from,'content-type':'application/json'},body:JSON.stringify({username:'synthetic-'+i,password:'synthetic-fixture-only'})});
 assert.equal((await login(100,'https://wrong.example')).status,403);assert.equal(sessions.size,0);
 // Four groups of eight logins; exactly 32 synthetic concurrent sessions.
 const clients=[];
 for(let offset=0;offset<32;offset+=8){
  const group=await Promise.all(Array.from({length:8},(_,i)=>login(offset+i)));
  for(const r of group){assert.equal(r.status,200);const cookies=r.headers['set-cookie'];assert.equal(cookies.length,2);assert.match(cookies[0],/HttpOnly/i);assert.match(cookies[0],/Secure/i);assert.match(cookies[1],/Secure/i);
   const session=cookies.find(x=>x.startsWith(SESSION_COOKIE_NAME+'=')).split(';')[0];
   const csrf=cookies.find(x=>x.startsWith(CSRF_COOKIE_NAME+'=')).split(';')[0].slice(CSRF_COOKIE_NAME.length+1);
   clients.push({session,csrf,id:JSON.parse(r.body).principal.id});}
 }
 assert.equal(new Set(clients.map(x=>x.id)).size,32);assert.equal(sessions.size,32);
 const reads=await Promise.all(clients.map(c=>call('/api/v1/auth/session',{headers:{cookie:c.session}})));
 reads.forEach((r,i)=>{assert.equal(r.status,200);assert.equal(JSON.parse(r.body).principal.id,clients[i].id);assert.equal(r.headers['cache-control'],'no-store')});
 const out=(c,csrf=c.csrf)=>call('/api/v1/auth/logout',{method:'POST',headers:{origin,cookie:c.session,'x-cornhill-csrf':csrf}});
 assert.equal((await out(clients[0],'wrong')).status,403);
 const logged=await Promise.all(clients.map(c=>out(c)));assert.ok(logged.every(r=>r.status===200));assert.equal(sessions.size,0);
 const replay=await Promise.all(clients.map(c=>call('/api/v1/auth/session',{headers:{cookie:c.session}})));assert.ok(replay.every(r=>r.status===401));
 console.log(JSON.stringify({result:'ISOLATED_HTTPS_REHEARSAL_PASS',publicRoutes:routes.length,syntheticConcurrentSessions:32,sessionReads:32,logoutReplayDenied:32,physicalDevices:0,workingDatabaseWrites:0,productionCloudWrites:0,formalGatesCleared:0}));
});
