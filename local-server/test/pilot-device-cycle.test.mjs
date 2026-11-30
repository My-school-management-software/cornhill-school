import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,createHash,verify} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDurableOutbox} from '../src/sync/durable-outbox.mjs';
import {sealMailboxMessage} from '../src/sync/outbound-mailbox-envelope.mjs';
import {reconcileMainMessage} from '../src/sync/consolidated-sync-review.mjs';
import {createPilotRelayClient} from '../src/sync/pilot-relay-client.mjs';
import {createPilotDeviceCycle} from '../src/sync/pilot-device-cycle.mjs';
const origin='https://bfzjanerrfdbzvxtsljh.supabase.co';
test('synthetic device cycle retains outbound data, verifies signed receipt, and retries lost acknowledgement after restart',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'chs-cycle-')),filename=join(dir,'outbox.sqlite');
 const mailbox=randomUUID(),upKey=randomBytes(32),downKey=randomBytes(32);
 const main=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),device=generateKeyPairSync('ed25519');
 let now=Date.now(),queue,online=false,receiptEnvelope,item,ackCalls=0,sendCalls=0,ackLost=true;
 const operationId=randomUUID(),staffId=randomUUID(),body={batchId:operationId,assessmentId:randomUUID(),classId:randomUUID(),proposals:[{synthetic:true}]};
 const outbound=sealMailboxMessage({mailbox,direction:'to-main',payload:Buffer.from(JSON.stringify(body)),key:upKey,messageId:operationId,now});
 const open=()=>createDurableOutbox({filename,mailbox,key:upKey,trustedMainKey:main.publicKey,clock:()=>now});
 queue=open();t.after(()=>{queue?.close();rmSync(dir,{recursive:true,force:true})});
 queue.enqueue(outbound);
 const client=createPilotRelayClient({pilotOrigin:origin,mailbox,actor:mailbox,side:'device',signingKey:device.privateKey,gatewayJwt:'test.gateway.jwt',accessKey:randomBytes(32).toString('base64url'),syntheticOnly:true,clock:()=>now,fetchImpl:async(url,opts)=>{
  if(!online)throw Error('synthetic offline');
  const c=JSON.parse(opts.body);
  assert.equal(verify(null,Buffer.from(JSON.stringify(['CHS-SOFTWARE-001:RELAY-REFERENCE-V1',c.actor,c.requestId,c.issuedAt,c.action,c.payload])),device.publicKey,Buffer.from(c.signature,'base64url')),true);
  let response;
  if(c.action==='send'){sendCalls++;assert.deepEqual(c.payload.envelope,outbound);response={state:sendCalls>1?'ALREADY_QUEUED':'QUEUED',messageId:operationId,authoritativeCommit:false}}
  else if(c.action==='poll')response={state:'PENDING',messages:item?[item]:[],authoritativeCommit:false};
  else if(c.action==='receive')response={state:'AVAILABLE',envelope:receiptEnvelope,transportAcknowledged:false,authoritativeCommit:false};
  else if(c.action==='ack'){ackCalls++;assert.equal(queue.pending().length,0);assert.deepEqual(c.payload,{mailbox,...item});if(ackLost){ackLost=false;throw Error('synthetic lost acknowledgement')}item=undefined;response={state:'TRANSPORT_ACKNOWLEDGED',authoritativeCommit:false}}
  else throw Error('Unexpected command');
  const r=new Response(JSON.stringify(response),{headers:{'content-type':'application/json'}});Object.defineProperty(r,'url',{value:url});return r;
 }});
 const cycle=()=>createPilotDeviceCycle({queue,client,mailbox,downKey,clock:()=>now,syntheticOnly:true});
 const first=await cycle().run({retryMs:1000});assert.equal(first.uploadFailed,1);assert.equal(first.pollFailed,true);assert.equal(queue.pending()[0].state,'pending');
 online=true;now+=1001;
 const second=await cycle().run({retryMs:1000});assert.equal(second.stored,1);assert.equal(queue.pending()[0].state,'stored');
 const opts={envelope:outbound,mailbox,upKey,downKey,mainSigningKey:main.privateKey,now,authorizeMailbox:async()=>({active:true,deviceApproved:true,scope:'academic-marks',staffId})};
 const waiting=await reconcileMainMessage({...opts,readConfirmedJournal:async()=>({confirmed:false})});assert.equal(waiting.response,null);
 const confirmed=await reconcileMainMessage({...opts,readConfirmedJournal:async r=>({confirmed:true,operationId:r.operationId,operationDigest:r.operationDigest,journalId:randomUUID(),committedAt:now})});
 receiptEnvelope=confirmed.response;item={messageId:receiptEnvelope.header.messageId,envelopeDigest:createHash('sha256').update(JSON.stringify(receiptEnvelope)).digest('hex')};
 const third=await cycle().run({retryMs:1000});assert.equal(third.confirmedReceipts,1);assert.equal(third.ackFailed,1);assert.equal(third.state,'RETRY_REQUIRED');assert.equal(queue.pending().length,0);
 queue.close();queue=undefined;queue=open();
 const fourth=await cycle().run({retryMs:1000});assert.equal(fourth.acknowledged,1);assert.equal(fourth.state,'COMPLETE');assert.equal(ackCalls,2);assert.equal(queue.pending().length,0);
});
test('bad receipt is never acknowledged and concurrent cycle is refused',async()=>{
 let release;const barrier=new Promise(r=>release=r);let acks=0;
 const queue={claimDue:()=>[],confirm:()=>{throw Error('must not confirm')},recordTransport:()=>{}};
 const client={upload:async()=>{},poll:async()=>{await barrier;return [{}]},receive:async()=>({envelope:{}}),acknowledge:async()=>{acks++}};
 const cycle=createPilotDeviceCycle({queue,client,mailbox:randomUUID(),downKey:randomBytes(32),syntheticOnly:true});
 const first=cycle.run();assert.equal((await cycle.run()).state,'BUSY');release();
 assert.equal((await first).receiptFailed,1);assert.equal(acks,0);
});
