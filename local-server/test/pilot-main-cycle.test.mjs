import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sealMailboxMessage} from '../src/sync/outbound-mailbox-envelope.mjs';
import {createPilotReceiptStore,createPilotMainCycle} from '../src/sync/pilot-main-cycle.mjs';
test('wait for journal, persist exact encrypted response across restart, retry lost acknowledgement',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'chs-main-')),filename=join(dir,'receipt.sqlite');
 let store=createPilotReceiptStore({filename,syntheticOnly:true});
 t.after(()=>{store?.close();rmSync(dir,{recursive:true,force:true})});
 const now=Date.now(),mailbox=randomUUID(),upKey=randomBytes(32),downKey=randomBytes(32),keys=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const batchId=randomUUID(),staffId=randomUUID(),journalId=randomUUID();
 const envelope=sealMailboxMessage({mailbox,direction:'to-main',payload:Buffer.from(JSON.stringify({batchId,assessmentId:randomUUID(),classId:randomUUID(),proposals:[{synthetic:true}]})),key:upKey,messageId:batchId,now});
 const item={messageId:batchId,envelopeDigest:createHash('sha256').update(JSON.stringify(envelope)).digest('hex')};
 let journal=false,authorized=true,ackCalls=0,ackLost=true,uploaded=[],pending=true,changed=false;
 const client={poll:async()=>pending?[item]:[],receive:async()=>({envelope}),upload:async e=>{uploaded.push(e);return {messageId:e.header.messageId,transportStored:true,authoritativeCommitConfirmed:false}},acknowledge:async(i,o)=>{assert.deepEqual(i,item);assert.equal(o.durablyProcessed,true);ackCalls++;if(ackLost){ackLost=false;throw Error('lost ack')}pending=false;return {transportAcknowledged:true,authoritativeCommitConfirmed:false}}};
 const cycle=()=>createPilotMainCycle({client,receiptStore:store,mailbox,upKey,downKey,mainSigningKey:keys.privateKey,clock:()=>now,syntheticOnly:true,authorizeMailbox:async()=>({active:authorized,deviceApproved:true,scope:'academic-marks',staffId}),readConfirmedJournal:async r=>journal?{confirmed:true,operationId:r.operationId,operationDigest:r.operationDigest,journalId:changed?randomUUID():journalId,committedAt:now}:{confirmed:false}});
 assert.equal((await cycle().run()).state,'AWAITING_AUTHORITATIVE_COMMIT');assert.equal(uploaded.length,0);assert.equal(ackCalls,0);
 journal=true;const first=await cycle().run();assert.equal(first.receiptsQueued,1);assert.equal(first.failed,1);
 store.close();store=undefined;store=createPilotReceiptStore({filename,syntheticOnly:true});
 authorized=false;assert.equal((await cycle().run()).failed,1);assert.equal(uploaded.length,1);
 authorized=true;changed=true;assert.equal((await cycle().run()).failed,1);assert.equal(uploaded.length,1);
 changed=false;const final=await cycle().run();assert.equal(final.acknowledged,1);assert.equal(ackCalls,2);assert.deepEqual(uploaded[0],uploaded[1]);assert.equal((await cycle().run()).receiptsQueued,0);
});
test('production activation is not available and receipt identity conflicts are refused',()=>{
 assert.throws(()=>createPilotReceiptStore({filename:':memory:'}));
 const s=createPilotReceiptStore({filename:':memory:',syntheticOnly:true});
 try{
 const mailbox=randomUUID(),operationId=randomUUID(),e=sealMailboxMessage({mailbox,direction:'to-device',payload:Buffer.from('synthetic'),key:randomBytes(32)});
 const row={mailbox,operationId,inputDigest:'a'.repeat(64),receiptDigest:'b'.repeat(64),envelope:e};
 assert.deepEqual(s.retain(row),e);assert.throws(()=>s.retain({...row,inputDigest:'c'.repeat(64)}));
 }finally{s.close()}
});
