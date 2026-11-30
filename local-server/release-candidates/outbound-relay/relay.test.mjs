import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {createServer,request} from 'node:https';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {createLoopbackRelayHandler} from './relay-handler.mjs';
import {sealMailboxMessage,openMailboxMessage,classifyRelayReceipt} from '../../src/sync/outbound-mailbox-envelope.mjs';

test('outbound-only encrypted mailbox over real TLS and PostgreSQL 17 (synthetic)',{skip:process.env.CHS_ISOLATED_RELAY_TEST!=='1'?'Requires dedicated disposable PostgreSQL relay service':false},async t=>{
 const admin=new pg.Pool({host:'127.0.0.1',port:5432,database:'chs_relay_rehearsal',user:'rehearsal',password:'synthetic-ci-only'});
 const dir=mkdtempSync(join(tmpdir(),'chs-relay-'));
 const servers=[];
 let pool;
 t.after(async()=>{for(const s of servers){s.closeAllConnections();if(s.listening)await new Promise(r=>s.close(r))}if(pool)await pool.end();await admin.end();rmSync(dir,{recursive:true,force:true})});
 const db=await admin.query("SELECT current_database() AS db, current_setting('server_version_num')::integer AS v");
 assert.equal(db.rows[0].db,'chs_relay_rehearsal');assert.equal(Math.floor(db.rows[0].v/10000),17);
 const clean=await admin.query("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_%'");
 assert.equal(clean.rows[0].n,0,'Rehearsal requires a fresh disposable database');
 const role=await admin.query("SELECT count(*)::int AS n FROM pg_roles WHERE rolname='chs_relay_api'");assert.equal(role.rows[0].n,0,'Rehearsal requires a fresh disposable cluster');
 await admin.query(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
 await admin.query("CREATE ROLE chs_relay_api LOGIN PASSWORD 'synthetic-api-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS");
 await admin.query('GRANT USAGE ON SCHEMA chs_relay_review TO chs_relay_api; GRANT SELECT ON chs_relay_review.access_keys TO chs_relay_api; GRANT SELECT,INSERT ON chs_relay_review.messages TO chs_relay_api; GRANT USAGE ON ALL SEQUENCES IN SCHEMA chs_relay_review TO chs_relay_api');
 pool=new pg.Pool({host:'127.0.0.1',port:5432,database:'chs_relay_rehearsal',user:'chs_relay_api',password:'synthetic-api-only'});
 const mailbox=randomUUID(),other=randomUUID(),token=()=>randomBytes(32).toString('base64url'),mainToken=token(),deviceToken=token(),otherToken=token();
 const hash=s=>createHash('sha256').update(s,'ascii').digest();
 for(const [box,side,secret] of [[mailbox,'main',mainToken],[mailbox,'device',deviceToken],[other,'device',otherToken]])await admin.query('INSERT INTO chs_relay_review.access_keys(mailbox,side,token_digest) VALUES($1,$2,$3)',[box,side,hash(secret)]);
 const cert=join(dir,'cert.pem'),keyfile=join(dir,'key.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',keyfile,'-out',cert,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 const tls={key:readFileSync(keyfile),cert:readFileSync(cert)};
 let port;
 async function start(){
  const s=createServer(tls,createLoopbackRelayHandler({pool,maxMessages:3}));s.requestTimeout=5000;s.headersTimeout=5000;servers.push(s);
  await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve)});port=s.address().port;return s;
 }
 const s=await start();
 function call({secret=deviceToken,box=mailbox,method='GET',after='0',data,trust=true}={}){
  return new Promise((resolve,reject)=>{
   const body=data===undefined?null:Buffer.from(JSON.stringify(data));
   const headers={Authorization:'Bearer '+secret};if(body){headers['Content-Type']='application/json';headers['Content-Length']=body.length}
   const path='/v1/mailboxes/'+box+'/messages'+(method==='GET'?'?after='+after:'');
   const req=request({hostname:'127.0.0.1',port,ca:trust?tls.cert:undefined,rejectUnauthorized:true,path,method,headers,agent:false},res=>{
    const chunks=[];res.on('data',b=>chunks.push(b));res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks))}));
   });req.on('error',reject);req.end(body);
  });
 }
 const upKey=randomBytes(32),downKey=randomBytes(32);
 const draft=Buffer.from('synthetic marks draft');
 const up=sealMailboxMessage({mailbox,direction:'to-main',payload:draft,key:upKey});
 let cursor;
 await t.test('device uploads opaque ciphertext; delivery is not database commitment',async()=>{
  const r=await call({method:'POST',data:up});assert.equal(r.status,200);assert.equal(classifyRelayReceipt(up.header.messageId,r.body).retainPendingLocalMessage,true);
  assert.equal((await call()).body.messages.length,0);
  const p=await call({secret:mainToken});assert.equal(p.status,200);assert.equal(p.body.messages.length,1);cursor=p.body.nextCursor;
  assert.deepEqual(openMailboxMessage(p.body.messages[0].envelope,{mailbox,direction:'to-main',key:upKey}).payload,draft);
  const stored=await admin.query('SELECT envelope::text FROM chs_relay_review.messages WHERE mailbox=$1',[mailbox]);assert.ok(!stored.rows[0].envelope.includes(draft.toString()));
 });
 await t.test('exact retry idempotent; altered same ID and wrong direction rejected',async()=>{
  assert.equal((await call({method:'POST',data:up})).status,200);
  const changed=sealMailboxMessage({mailbox,direction:'to-main',payload:draft,key:upKey,messageId:up.header.messageId});
  assert.equal((await call({method:'POST',data:changed})).status,409);
  assert.equal((await call({method:'POST',secret:mainToken,data:up})).status,400);
 });
 await t.test('independent outbound pull; wrong mailbox/token and untrusted TLS denied',async()=>{
  assert.equal((await call({secret:otherToken})).status,403);assert.equal((await call({box:other})).status,403);assert.equal((await call({secret:token()})).status,403);
  await assert.rejects(call({trust:false}));
 });
 await t.test('relay restart preserves ciphertext and cursor; no destructive pull',async()=>{
  s.closeAllConnections();await new Promise(r=>s.close(r));await pool.end();
  pool=new pg.Pool({host:'127.0.0.1',port:5432,database:'chs_relay_rehearsal',user:'chs_relay_api',password:'synthetic-api-only'});
  await start();
  assert.equal((await call({secret:mainToken})).body.messages[0].cursor,cursor);
  assert.equal((await call({secret:mainToken,after:cursor})).body.messages.length,0);
 });
 await t.test('main sends separate encrypted response to device; no plaintext and no commit claim',async()=>{
  const response=sealMailboxMessage({mailbox,direction:'to-device',payload:Buffer.from('synthetic response, not an authoritative receipt'),key:downKey});
  assert.equal((await call({secret:mainToken,method:'POST',data:response})).status,200);
  const r=await call();assert.equal(r.body.messages.length,1);
  assert.equal(openMailboxMessage(r.body.messages[0].envelope,{mailbox,direction:'to-device',key:downKey}).authoritativeCommitConfirmed,false);
 });
 await t.test('quota and role restrictions fail closed; revocation blocks future access',async()=>{
  const create=()=>sealMailboxMessage({mailbox,direction:'to-main',payload:draft,key:upKey});
  const r=await Promise.all([call({method:'POST',data:create()}),call({method:'POST',data:create()})]);assert.deepEqual(r.map(x=>x.status).sort(),[200,429]);
  await assert.rejects(pool.query('DELETE FROM chs_relay_review.messages'));
  await assert.rejects(pool.query('UPDATE chs_relay_review.access_keys SET revoked=false'));
  await admin.query("UPDATE chs_relay_review.access_keys SET revoked=true WHERE mailbox=$1 AND side='device'",[mailbox]);
  assert.equal((await call()).status,403);assert.equal((await call({method:'POST',data:up})).status,403);
 });
});
