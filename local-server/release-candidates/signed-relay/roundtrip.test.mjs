import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,generateKeyPairSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {createRelayHandler,publicIdentity,enrollmentProof,signedCommand} from './relay-cloud-core.mjs';
import {createRelayEndpoint} from './relay-endpoint.mjs';
import {createPostgresRelayStore} from './postgres-store.mjs';
import {createPilotRelayClient} from '../../src/sync/pilot-relay-client.mjs';
import {createPilotMainCycle,createPilotReceiptStore} from '../../src/sync/pilot-main-cycle.mjs';
import {createPilotDeviceCycle} from '../../src/sync/pilot-device-cycle.mjs';
import {createDurableOutbox} from '../../src/sync/durable-outbox.mjs';
import {sealMailboxMessage} from '../../src/sync/outbound-mailbox-envelope.mjs';

test('32 simulated devices: actual v9 relay handler, restricted PostgreSQL and encrypted receipt roundtrip',{skip:process.env.CHS_SIGNED_RELAY_CI!=='1'?'Dedicated disposable CI only':false},async t=>{
 const cfg={host:'127.0.0.1',port:5432,database:'chs_signed_relay_ci',user:'rehearsal',password:'ci-signed-relay-only'};
 const admin=new pg.Pool(cfg);let pool,store;
 t.after(async()=>{store?.close();await pool?.end();await admin.end()});
 const check=await admin.query("SELECT current_database() AS db, current_setting('server_version_num')::int AS version,to_regnamespace('chs_relay_candidate') IS NULL AS clean");
 assert.equal(check.rows[0].db,cfg.database);assert.equal(Math.floor(check.rows[0].version/10000),17);assert.equal(check.rows[0].clean,true);
 await admin.query(readFileSync(new URL('./fixture.sql',import.meta.url),'utf8'));
 const a=generateKeyPairSync('ed25519'),m=generateKeyPairSync('ed25519'),signer=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),adminId=randomUUID(),mainId=randomUUID();
 const authority={adminId,mainId,adminPublic:publicIdentity(a.publicKey),mainPublic:publicIdentity(m.publicKey)};
 await admin.query('INSERT INTO chs_relay_candidate.authority VALUES (1,$1,$2,$3,$4)',[adminId,authority.adminPublic,mainId,authority.mainPublic]);
 pool=new pg.Pool({...cfg,user:'chs_relay_ci_runtime',password:'ci-relay-runtime-only',max:4});
 const handler=createRelayHandler({...authority,store:createPostgresRelayStore(pool)});
 const endpoint=createRelayEndpoint(handler,{trustedSupabaseGateway:true});
 const origin='https://bfzjanerrfdbzvxtsljh.supabase.co';
 const fetchImpl=async(url,opts)=>{const response=await endpoint(new Request(url,opts));Object.defineProperty(response,'url',{value:url});return response};
 const accessKey=randomBytes(32).toString('base64url'),gatewayJwt='test.gateway.jwt';
 const make=(mailbox,actor,side,signingKey)=>createPilotRelayClient({pilotOrigin:origin,mailbox,actor,side,signingKey,gatewayJwt,accessKey,fetchImpl,syntheticOnly:true});
 store=createPilotReceiptStore({filename:':memory:',syntheticOnly:true});
 const devices=Array.from({length:32},()=>({mailbox:randomUUID(),key:generateKeyPairSync('ed25519'),up:randomBytes(32),down:randomBytes(32),staffId:randomUUID(),batchId:randomUUID()}));
 for(const d of devices){
  const devicePublic=publicIdentity(d.key.publicKey),proof=enrollmentProof({deviceId:d.mailbox,devicePublic,adminId,devicePrivate:d.key.privateKey});
  assert.equal((await handler.handle(signedCommand({actor:adminId,action:'register',payload:{deviceId:d.mailbox,devicePublic,proof},privateKey:a.privateKey}))).state,'REGISTERED');
 }
 async function roundtrip(d){
  const queue=createDurableOutbox({filename:':memory:',mailbox:d.mailbox,key:d.up,trustedMainKey:signer.publicKey});
  try{
   const body={batchId:d.batchId,assessmentId:randomUUID(),classId:randomUUID(),proposals:[{synthetic:true}]};
   queue.enqueue(sealMailboxMessage({mailbox:d.mailbox,direction:'to-main',payload:Buffer.from(JSON.stringify(body)),key:d.up,messageId:d.batchId}));
   const device=createPilotDeviceCycle({queue,client:make(d.mailbox,d.mailbox,'device',d.key.privateKey),mailbox:d.mailbox,downKey:d.down,syntheticOnly:true});
   const first=await device.run();assert.equal(first.stored,1);assert.equal(queue.pending()[0].state,'stored');
   let confirmed=false;
   const main=createPilotMainCycle({client:make(d.mailbox,mainId,'main',m.privateKey),receiptStore:store,mailbox:d.mailbox,upKey:d.up,downKey:d.down,mainSigningKey:signer.privateKey,syntheticOnly:true,authorizeMailbox:async()=>({active:true,deviceApproved:true,scope:'academic-marks',staffId:d.staffId}),readConfirmedJournal:async r=>{assert.deepEqual(r.body,body);return confirmed?{confirmed:true,operationId:r.operationId,operationDigest:r.operationDigest,journalId:d.batchId,committedAt:Date.now()-1}:{confirmed:false}}});
   assert.equal((await main.run()).state,'AWAITING_AUTHORITATIVE_COMMIT');
   confirmed=true;const reconciled=await main.run();assert.equal(reconciled.acknowledged,1);
   const final=await device.run();assert.equal(final.confirmedReceipts,1);assert.equal(final.acknowledged,1);assert.equal(queue.pending().length,0);
  }finally{queue.close()}
 }
 for(let i=0;i<devices.length;i+=4)await Promise.all(devices.slice(i,i+4).map(roundtrip));
 const counts=(await admin.query('SELECT count(*)::int AS total,count(*) FILTER (WHERE ack=1)::int AS acknowledged FROM chs_relay_candidate.messages')).rows[0];
 assert.deepEqual(counts,{total:64,acknowledged:64});
 await assert.rejects(pool.query('DELETE FROM chs_relay_candidate.messages'),{code:'42501'});
 const revoked=devices[0];await handler.handle(signedCommand({actor:adminId,action:'revoke',payload:{deviceId:revoked.mailbox},privateKey:a.privateKey}));
 await assert.rejects(make(revoked.mailbox,revoked.mailbox,'device',revoked.key.privateKey).poll());
 console.log('CHS_SIGNED_RELAY_32_DEVICE_ROUNDTRIP_PASS: 64 acknowledged ciphertexts; synthetic journal only');
});
