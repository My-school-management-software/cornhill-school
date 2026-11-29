import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {sealMailboxMessage,openMailboxMessage,classifyRelayReceipt} from '../src/sync/outbound-mailbox-envelope.mjs';
const mailbox=randomUUID(),key=randomBytes(32),now=Date.now(),payload=Buffer.from('synthetic academic operation only');
const input={mailbox,key,now,direction:'to-main',payload};
const opts={mailbox,key,now,direction:'to-main'};
test('encrypted opaque message roundtrip; no plaintext or account identifiers in outer header',()=>{
 const e=sealMailboxMessage(input);assert.ok(!JSON.stringify(e).includes(payload.toString()));
 assert.deepEqual(Object.keys(e.header),['product','version','mailbox','messageId','direction','createdAt','expiresAt']);
 const r=openMailboxMessage(e,opts);assert.deepEqual(r.payload,payload);assert.equal(r.authoritativeCommitConfirmed,false);
});
test('fresh random nonces even for repeated operation IDs',()=>{
 const a=sealMailboxMessage(input),b=sealMailboxMessage({...input,messageId:a.header.messageId});assert.notEqual(a.nonce,b.nonce);assert.notEqual(a.ciphertext,b.ciphertext);
});
test('wrong key, mailbox, direction and expiration denied',()=>{
 const e=sealMailboxMessage(input);for(const patch of [{key:randomBytes(32)},{mailbox:randomUUID()},{direction:'to-device'},{now:e.header.expiresAt},{now:now-60001}])assert.throws(()=>openMailboxMessage(e,{...opts,...patch}));
});
test('tampering with authenticated header, ciphertext or tag rejected',()=>{
 const e=sealMailboxMessage(input);
 for(const patch of [{header:{...e.header,messageId:randomUUID()}},{header:{...e.header,expiresAt:e.header.expiresAt-1}},{ciphertext:randomBytes(payload.length).toString('base64url')},{tag:randomBytes(16).toString('base64url')},{nonce:randomBytes(12).toString('base64url')},{extra:true}])assert.throws(()=>openMailboxMessage({...e,...patch},opts));
});
test('strict bounds and malformed data refused',()=>{
 for(const patch of [{payload:Buffer.alloc(65537)},{payload:Buffer.alloc(0)},{key:Buffer.alloc(16)},{mailbox:'invalid'},{lifetime:8*86400000}])assert.throws(()=>sealMailboxMessage({...input,...patch}));
 const e=sealMailboxMessage(input);assert.throws(()=>openMailboxMessage({...e,tag:e.tag+'='},opts));
});
test('relay acknowledgement never permits clearing pending operation or issuing receipts',()=>{
 const id=randomUUID();assert.deepEqual(classifyRelayReceipt(id,{messageId:id,stored:true}),{transportStored:true,authoritativeCommitConfirmed:false,retainPendingLocalMessage:true});
 for(const r of [{messageId:randomUUID(),stored:true},{messageId:id,stored:false},{messageId:id,stored:true,committed:true}])assert.throws(()=>classifyRelayReceipt(id,r));
});
