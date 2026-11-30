// Disposable CI PostgreSQL only. Real Argon2, auth service, repositories and TLS.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,readFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {request} from 'node:https';
import {once} from 'node:events';
import pg from 'pg';
import {readLocalDatabaseConfig,readIsolatedTestDatabaseTarget} from '../../src/db/config.mjs';
import {createPostgresAuthRepositories} from '../../src/db/auth-repositories.mjs';
import {createArgon2PasswordHasher} from '../../src/security/argon2-password-hasher.mjs';
import {createAuthService} from '../../src/security/auth-service.mjs';
import {createAuthHttpHandler} from '../../src/security/auth-http-handler.mjs';
import {createCornhillHttpsServer} from '../../src/https-server.mjs';
import {SESSION_COOKIE_NAME,CSRF_COOKIE_NAME} from '../../src/security/session-cookies.mjs';
const target=readIsolatedTestDatabaseTarget();
if(!target||process.env.CI!=='true'||process.env.GITHUB_ACTIONS!=='true'||process.env.CORNHILL_DB_HOST!=='127.0.0.1'||process.env.CORNHILL_DB_PORT!=='54329'||process.env.CORNHILL_DB_ADMIN_USER!=='cornhill_test_admin')throw Error('Disposable CI service required');
const config=readLocalDatabaseConfig(),admin=new pg.Pool(config);
let runtime,server,dir;
try{
 const i=(await admin.query("SELECT current_database() AS db,current_setting('port')::int AS port,current_setting('data_directory') AS dir,(SELECT system_identifier::text FROM pg_control_system()) AS system,current_setting('server_version_num')::int/10000 AS major")).rows[0];
 assert.deepEqual(i,{db:target.database,port:target.serverPort,dir:target.dataDirectory,system:target.systemIdentifier,major:17});
 // CI-only connection with a reduced effective role. No production credential provisioning.
 runtime=new pg.Pool({...config,options:'-c role=cornhill_auth_api'});
 const r=(await runtime.query("SELECT current_user AS role, current_database() AS db")).rows[0];
 assert.deepEqual(r,{role:'cornhill_auth_api',db:target.database});
 const passwordHasher=await createArgon2PasswordHasher(),password=randomBytes(24).toString('base64url'),hash=await passwordHasher.hash(password);
 const accounts=Array.from({length:4},()=>({id:randomUUID(),username:'phase_c_'+randomBytes(8).toString('hex')}));
 for(const a of accounts){await admin.query("INSERT INTO cornhill_auth.staff_accounts(id,username,username_normalized,password_hash,account_status,must_change_password) VALUES($1,$2,$2,$3,'active',false)",[a.id,a.username,hash]);await admin.query("INSERT INTO cornhill_auth.staff_role_assignments(staff_account_id,role_code) VALUES($1,'teacher')",[a.id])}
 const authService=createAuthService({...createPostgresAuthRepositories(runtime),passwordHasher,dummyArgon2idHash:await passwordHasher.createDummyHash(),fingerprintSecret:randomBytes(32)});
 dir=await mkdtemp(join(tmpdir(),'chs-c-pg-'));
 const keyPath=join(dir,'key.pem'),certPath=join(dir,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:10000});
 await chmod(keyPath,0o600);const ca=await readFile(certPath),origin='https://localhost';
 server=await createCornhillHttpsServer({authHandler:createAuthHttpHandler({authService,expectedOrigin:origin}),expectedOrigin:origin,keyPath,certPath});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const call=(path,{method='GET',headers={},body}={})=>new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port:server.address().port,servername:'localhost',ca,rejectUnauthorized:true,method,path,agent:false,headers:{host:'localhost',...headers}},res=>{
   const chunks=[];res.on('data',c=>chunks.push(c));res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(Buffer.concat(chunks).toString('utf8'))}));
  });req.on('error',reject);req.setTimeout(15000,()=>req.destroy(Error('timeout')));req.end(body);
 });
 const clients=[];
 for(const a of accounts){
  const l=await call('/api/v1/auth/staff/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({username:a.username,password})});
  assert.equal(l.status,200);assert.equal(l.body.principal.id,a.id);assert.deepEqual(l.body.principal.roles,['teacher']);
  const cookies=l.headers['set-cookie'],cookie=cookies.find(c=>c.startsWith(SESSION_COOKIE_NAME+'=')).split(';')[0],csrf=cookies.find(c=>c.startsWith(CSRF_COOKIE_NAME+'=')).split(';')[0].slice(CSRF_COOKIE_NAME.length+1);
  clients.push({cookie,csrf,id:a.id});
 }
 const session=c=>call('/api/v1/auth/session',{headers:{cookie:c.cookie}});
 for(const c of clients){const s=await session(c);assert.equal(s.status,200);assert.equal(s.body.principal.id,c.id);assert.equal(s.headers['cache-control'],'no-store')}
 // Actual DB role removal and account disable are re-read on session access.
 await admin.query("DELETE FROM cornhill_auth.staff_role_assignments WHERE staff_account_id=$1 AND role_code='teacher'",[clients[0].id]);
 const removed=await session(clients[0]);assert.equal(removed.status,200);assert.deepEqual(removed.body.principal.roles,[]);
 await admin.query("UPDATE cornhill_auth.staff_accounts SET account_status='disabled' WHERE id=$1",[clients[1].id]);
 assert.equal((await session(clients[1])).status,401);
 const logout=c=>call('/api/v1/auth/logout',{method:'POST',headers:{origin,cookie:c.cookie,'x-cornhill-csrf':c.csrf}});
 for(const c of [clients[0],clients[2],clients[3]]){assert.equal((await logout(c)).status,200);assert.equal((await session(c)).status,401)}
 const audit=(await admin.query("SELECT count(*)::int AS n FROM cornhill_auth.auth_sessions WHERE staff_account_id=ANY($1::uuid[]) AND revoked_at IS NOT NULL",[accounts.map(x=>x.id)])).rows[0].n;
 assert.ok(audit>=3);
 console.log(JSON.stringify({result:'PHASE_C_POSTGRES_HTTPS_AUTH_PASS',syntheticAccounts:4,actualArgon2:true,restrictedEffectiveRole:true,roleRemovalObserved:true,disabledAccountDenied:true,logoutReplayDenied:3,workingDatabaseWrites:0,productionCloudWrites:0,formalGatesCleared:0}));
 // The fresh isolated CI database is destroyed by its service teardown.
}finally{
 if(server?.listening){server.closeAllConnections();await new Promise(r=>server.close(r))}
 if(dir)await rm(dir,{recursive:true,force:true});
 if(runtime)await runtime.end();await admin.end();
}
