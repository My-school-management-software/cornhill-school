import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {sealMailboxMessage,openMailboxMessage} from '../src/sync/outbound-mailbox-envelope.mjs';
import {createAuthenticatedRpcCycleBridge} from '../src/sync/authenticated-rpc-cycle-bridge.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
function fixture(){
 const mailbox=randomUUID(),slot=randomUUID(),key=randomBytes(32),data=new Map(),reservations=new Map();
 const rpc={async send(slot,encoded){const digest=hash(encoded),old=data.get(slot);if(old&&old.digest!==digest)throw Error('conflict');if(!old)data.set(slot,{slot,digest,encoded});return {slot,digest,transportStored:true,authoritativeCommitConfirmed:false}},async pending(){return [...data.values()].filter(x=>x.encoded).map(({slot,digest})=>({slot,digest}))},async receive({slot,digest}){const r=data.get(slot);if(!r?.encoded||r.digest!==digest)throw Error('denied');return {encoded:r.encoded,transportStored:true,authoritativeCommitConfirmed:false}},async acknowledge({slot,digest},{durablyProcessed}){const r=data.get(slot);if(!durablyProcessed||r?.digest!==digest)throw Error('denied');r.encoded=null;return {transportAcknowledged:true,authoritativeCommitConfirmed:false}}};
 const reserveSlot=async x=>{const old=reservations.get(x.messageId);if(old&&old.digest!==x.digest)throw Error('conflict');if(!old)reservations.set(x.messageId,{slot,digest:x.digest});return slot};
 const make=side=>createAuthenticatedRpcCycleBridge({rpc,mailbox,side,reserveSlot,syntheticOnly:true});
 const envelope=sealMailboxMessage({mailbox,direction:'to-main',key,payload:Buffer.from('synthetic')});
 return {mailbox,slot,key,data,rpc,make,envelope};
}
test('encrypted envelope survives bridge, repeat upload and durable acknowledgement',async()=>{const f=fixture(),device=f.make('device'),main=f.make('main');const a=await device.upload(f.envelope);assert.equal(a.messageId,f.envelope.header.messageId);assert.equal(a.authoritativeCommitConfirmed,false);await f.make('device').upload(f.envelope);assert.equal(f.data.size,1);const [item]=await main.poll();const r=await main.receive(item);assert.equal(openMailboxMessage(r.envelope,{mailbox:f.mailbox,direction:'to-main',key:f.key}).payload.toString(),'synthetic');await assert.rejects(main.acknowledge(item));assert.ok(f.data.get(f.slot).encoded);await main.acknowledge(item,{durablyProcessed:true});assert.equal(f.data.get(f.slot).encoded,null);assert.deepEqual(await main.poll(),[])});
test('wrong direction, mutated data and invented receipt rejected',async()=>{const f=fixture(),device=f.make('device'),main=f.make('main');await assert.rejects(main.upload(f.envelope));await device.upload(f.envelope);let [item]=await main.poll();await assert.rejects(main.acknowledge({...item,envelopeDigest:'0'.repeat(64)},{durablyProcessed:true}));f.data.get(f.slot).encoded='dGFtcGVy';await assert.rejects(main.poll());await assert.rejects(main.receive(item))});
test('oversized encoded payload is not truncated',async()=>{const f=fixture();const e=sealMailboxMessage({mailbox:f.mailbox,direction:'to-main',key:f.key,payload:Buffer.alloc(65536,1)});await assert.rejects(f.make('device').upload(e));assert.equal(f.data.size,0)});
