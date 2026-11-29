import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {sealMailboxMessage} from '../src/sync/outbound-mailbox-envelope.mjs';
import {authoritativeReceiptBytes} from '../src/sync/authoritative-receipt.mjs';
import {createDurableOutbox} from '../src/sync/durable-outbox.mjs';
test('durable encrypted queue with separate authoritative receipt (synthetic)',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'chs-outbox-')),filename=join(dir,'queue.sqlite'),mailbox=randomUUID(),key=randomBytes(32),kp=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 let now=Date.now(),q;
 const opts={filename,mailbox,key,trustedMainKey:kp.publicKey,clock:()=>now,capacity:3};
 const reopen=()=>{q?.close();q=createDurableOutbox(opts)};
 t.after(()=>{q?.close();rmSync(dir,{recursive:true,force:true})});reopen();
 const payload=Buffer.from('synthetic-only secret marker for outbox');
 const make=(patch={})=>sealMailboxMessage({mailbox,direction:'to-main',payload,key,now,...patch});
 const e=make(),id=e.header.messageId;let digest;
 await t.test('encrypted queue survives reopen; transport ack never commits',()=>{
  const r=q.enqueue(e);digest=r.operationDigest;
  assert.equal(q.recordTransport(id,{messageId:id,transportStored:true,authoritativeCommitConfirmed:false,retainPendingLocalMessage:true}).state,'stored');
  reopen();assert.deepEqual(q.pending()[0].envelope,e);assert.equal(q.pending()[0].authoritativeCommitConfirmed,false);
  assert.ok(!readFileSync(filename).includes(payload));assert.equal(q.enqueue(e).state,'stored');
 });
 await t.test('changed duplicate and wrong mailbox refused',()=>{
  assert.throws(()=>q.enqueue(make({messageId:id})));assert.throws(()=>q.enqueue(make({mailbox:randomUUID()})));
 });
 const r={product:'CHS-SOFTWARE-001',mailbox,operationId:id,operationDigest:digest,journalId:randomUUID(),committedAt:now,outcome:'committed'};
 const receipt=(v,k=kp.privateKey)=>({receipt:v,signature:sign('sha256',authoritativeReceiptBytes(v),{key:k,dsaEncoding:'ieee-p1363'}).toString('base64url')});
 await t.test('wrong signature or operation digest leaves pending data intact',()=>{
  assert.throws(()=>q.confirm(receipt(r,generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey)));
  assert.throws(()=>q.confirm(receipt({...r,operationDigest:'0'.repeat(64)})));assert.equal(q.pending().length,1);
 });
 await t.test('correct receipt persisted; no automatic deletion',()=>{
  const proof=receipt(r);assert.equal(q.confirm(proof).authoritativeCommitConfirmed,true);reopen();assert.equal(q.pending().length,0);assert.equal(q.confirm(proof).retainLocalEnvelope,true);assert.equal(q.enqueue(e).state,'confirmed');
 });
 await t.test('expiry preserves queued data and capacity fails closed',()=>{
  q.enqueue(make({lifetime:1000}));now+=1001;reopen();assert.equal(q.pending()[0].expired,true);q.enqueue(make());assert.throws(()=>q.enqueue(make()));
  assert.throws(()=>createDurableOutbox({...opts,mailbox:randomUUID()}));
 });
});
