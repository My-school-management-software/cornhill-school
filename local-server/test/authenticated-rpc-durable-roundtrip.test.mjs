import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash,generateKeyPairSync} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDurableOutbox} from '../src/sync/durable-outbox.mjs';
import {createPilotReceiptStore,createPilotMainCycle} from '../src/sync/pilot-main-cycle.mjs';
import {createPilotDeviceCycle} from '../src/sync/pilot-device-cycle.mjs';
import {createAuthenticatedRpcCycleBridge} from '../src/sync/authenticated-rpc-cycle-bridge.mjs';
import {createRpcSlotReservations} from '../src/sync/rpc-slot-reservations.mjs';
import {sealMailboxMessage} from '../src/sync/outbound-mailbox-envelope.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
test('authenticated RPC contract, durable reservations, outbox and signed journal receipt integrate across restarts',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'chs-rpc-full-')),mailbox=randomUUID(),upKey=randomBytes(32),downKey=randomBytes(32),pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),staffId=randomUUID(),journalId=randomUUID(),batchId=randomUUID();
 let now=Date.now(),online=false,confirmed=false,authorized=true,lostAck=true,opened=[],cloud=new Map();
 const slotPlan={main:[randomUUID(),randomUUID()],device:[randomUUID(),randomUUID()]};
 let queue,receipts,main,device;
 function make(side){
  const direction=side==='main'?'to-device':'to-main',own=slotPlan[side],incoming=slotPlan[side==='main'?'device':'main'];
  const store=createRpcSlotReservations({filename:join(dir,side+'.sqlite'),mailbox,direction,slots:own,syntheticOnly:true});opened.push(store);
  const gate=()=>{if(!online)throw Error('offline')};
  const rpc={
   async send(slot,encoded){gate();assert.ok(own.includes(slot));const digest=hash(encoded),old=cloud.get(slot);if(old&&old.digest!==digest)throw Error('conflict');if(!old)cloud.set(slot,{digest,encoded});return {slot,digest,transportStored:true,authoritativeCommitConfirmed:false}},
   async pending(){gate();return incoming.filter(s=>cloud.get(s)?.encoded).map(slot=>({slot,digest:cloud.get(slot).digest}))},
   async receive({slot,digest}){gate();const r=cloud.get(slot);if(!incoming.includes(slot)||r?.digest!==digest||!r.encoded)throw Error('denied');return {encoded:r.encoded,transportStored:true,authoritativeCommitConfirmed:false}},
   async acknowledge({slot,digest},{durablyProcessed}){gate();const r=cloud.get(slot);if(!incoming.includes(slot)||!durablyProcessed||r?.digest!==digest)throw Error('denied');if(side==='device'&&lostAck){lostAck=false;throw Error('lost ack')}r.encoded=null;return {transportAcknowledged:true,authoritativeCommitConfirmed:false}}
  };
  return createAuthenticatedRpcCycleBridge({rpc,mailbox,side,reserveSlot:x=>store.reserve(x),syntheticOnly:true});
 }
 function start(){
  queue=createDurableOutbox({filename:join(dir,'queue.sqlite'),mailbox,key:upKey,trustedMainKey:pair.publicKey,clock:()=>now});opened.push(queue);
  receipts=createPilotReceiptStore({filename:join(dir,'receipts.sqlite'),syntheticOnly:true});opened.push(receipts);
  device=createPilotDeviceCycle({queue,client:make('device'),mailbox,downKey,clock:()=>now,syntheticOnly:true});
  main=createPilotMainCycle({receiptStore:receipts,client:make('main'),mailbox,upKey,downKey,mainSigningKey:pair.privateKey,clock:()=>now,syntheticOnly:true,authorizeMailbox:async()=>({active:authorized,deviceApproved:authorized,scope:'academic-marks',staffId}),readConfirmedJournal:async x=>confirmed?{confirmed:true,operationId:x.operationId,operationDigest:x.operationDigest,journalId,committedAt:now}:{confirmed:false}});
 }
 function stop(){for(const x of opened.reverse())x.close();opened=[]}
 t.after(()=>{stop();rmSync(dir,{recursive:true,force:true})});
 start();
 const payload=Buffer.from(JSON.stringify({batchId,assessmentId:randomUUID(),classId:randomUUID(),proposals:[{synthetic:true}]}));
 queue.enqueue(sealMailboxMessage({mailbox,direction:'to-main',payload,key:upKey,messageId:batchId,now}));
 assert.equal((await device.run({retryMs:1000})).uploadFailed,1);assert.equal(queue.pending()[0].state,'pending');assert.equal(cloud.size,0);
 stop();start();online=true;now+=1001;
 assert.equal((await device.run({retryMs:1000})).stored,1);assert.equal(queue.pending()[0].state,'stored');
 assert.equal((await main.run()).state,'AWAITING_AUTHORITATIVE_COMMIT');assert.equal(cloud.size,1);
 authorized=false;assert.equal((await main.run()).failed,1);assert.equal(cloud.size,1);
 confirmed=true;authorized=true;assert.equal((await main.run()).acknowledged,1);assert.equal(cloud.size,2);
 const first=await device.run({retryMs:1000});assert.equal(first.confirmedReceipts,1);assert.equal(first.ackFailed,1);assert.equal(queue.pending().length,0);
 stop();start();const retry=await device.run({retryMs:1000});assert.equal(retry.acknowledged,1);assert.equal(queue.pending().length,0);assert.equal([...cloud.values()].filter(x=>x.encoded).length,0);
});
