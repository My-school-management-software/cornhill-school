import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,verify,createHash} from 'node:crypto';
import {createPilotRelayClient} from '../src/sync/pilot-relay-client.mjs';
const origin='https://bfzjanerrfdbzvxtsljh.supabase.co',url=origin+'/functions/v1/chs-synthetic-relay';
function fixture(handler,overrides={}){
 const mailbox=randomUUID(),actor=mailbox,now=Date.now(),keys=generateKeyPairSync('ed25519'),seen=[];
 const options={pilotOrigin:origin,mailbox,actor,side:'device',signingKey:keys.privateKey,gatewayJwt:'test.gateway.jwt',accessKey:randomBytes(32).toString('base64url'),syntheticOnly:true,clock:()=>now,fetchImpl:async(u,o)=>{
  assert.equal(u,url);assert.equal(o.method,'POST');assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');
  assert.equal(o.headers['x-chs-pilot-access'],options.accessKey);
  const c=JSON.parse(o.body);assert.equal(c.actor,actor);
  assert.equal(verify(null,Buffer.from(JSON.stringify(['CHS-SOFTWARE-001:RELAY-REFERENCE-V1',c.actor,c.requestId,c.issuedAt,c.action,c.payload])),keys.publicKey,Buffer.from(c.signature,'base64url')),true);
  assert.ok(!seen.includes(c.requestId));seen.push(c.requestId);
  const result=await handler(c);
  const r=new Response(JSON.stringify(result),{status:200,headers:{'content-type':'application/json'}});Object.defineProperty(r,'url',{value:url});return r;
 },...overrides};
 const env=(direction='to-main')=>({header:{product:'CHS-SOFTWARE-001',version:1,mailbox,messageId:randomUUID(),direction,createdAt:now,expiresAt:now+60000},nonce:'AA',ciphertext:'AQ',tag:'Ag'});
 return {options,env,seen,client:()=>createPilotRelayClient(options)};
}
test('upload and replay acknowledge transport only and retain local records',async()=>{
 let count=0;const f=fixture(c=>({state:count++?'ALREADY_QUEUED':'QUEUED',messageId:c.payload.envelope.header.messageId,authoritativeCommit:false}));
 const e=f.env(),client=f.client();const expected={messageId:e.header.messageId,transportStored:true,authoritativeCommitConfirmed:false,retainPendingLocalMessage:true};
 assert.deepEqual(await client.upload(e),expected);assert.deepEqual(await client.upload(e),expected);assert.equal(f.seen.length,2);
});
test('poll and verify received ciphertext digest; ack requires durable processing',async()=>{
 let e,item;const f=fixture(c=>c.action==='poll'?{state:'PENDING',messages:[item],authoritativeCommit:false}:c.action==='receive'?{state:'AVAILABLE',envelope:e,transportAcknowledged:false,authoritativeCommit:false}:{state:'TRANSPORT_ACKNOWLEDGED',authoritativeCommit:false});
 e=f.env('to-device');item={messageId:e.header.messageId,envelopeDigest:createHash('sha256').update(JSON.stringify(e)).digest('hex')};const client=f.client();
 assert.deepEqual(await client.poll(),[item]);assert.equal((await client.receive(item)).authoritativeCommitConfirmed,false);
 await assert.rejects(client.receive({...item,envelopeDigest:'0'.repeat(64)}));
 await assert.rejects(client.acknowledge(item));assert.equal(f.seen.length,3);
 assert.deepEqual(await client.acknowledge(item,{durablyProcessed:true}),{transportAcknowledged:true,authoritativeCommitConfirmed:false});
});
test('wrong origin and disabled synthetic mode rejected before network',()=>{
 const f=fixture(()=>{throw Error('network must not run')});
 assert.throws(()=>createPilotRelayClient({...f.options,pilotOrigin:'https://example.com'}));
 assert.throws(()=>createPilotRelayClient({...f.options,syntheticOnly:false}));
});
test('unexpected authoritative claim and wrong mailbox rejected',async()=>{
 const f=fixture(c=>({state:'QUEUED',messageId:c.payload.envelope.header.messageId,authoritativeCommit:true}));
 const c=f.client();await assert.rejects(c.upload(f.env()));const wrong=f.env();wrong.header.mailbox=randomUUID();await assert.rejects(c.upload(wrong));assert.equal(f.seen.length,1);
});
test('redirected or non-200 responses fail closed',async()=>{
 const f=fixture(()=>{}, {fetchImpl:async()=>new Response('disabled',{status:503})});await assert.rejects(f.client().upload(f.env()));
});
