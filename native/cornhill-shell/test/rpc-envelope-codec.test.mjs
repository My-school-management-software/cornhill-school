import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {importMailboxKey,sealNative} from '../connection/sync-crypto.mjs';
import {encodeRpcEnvelope,decodeRpcEnvelope,syntheticRpcCodecSelfTest} from '../connection/rpc-envelope-codec.mjs';
import {createAuthenticatedRpcCycleBridge} from '../../../local-server/src/sync/authenticated-rpc-cycle-bridge.mjs';
import {sealMailboxMessage} from '../../../local-server/src/sync/outbound-mailbox-envelope.mjs';
test('native RPC codec and real Node bridge produce identical encoded envelope and digest',async()=>{
 const mailbox=randomUUID(),raw=randomBytes(32),key=await importMailboxKey(raw),direction='to-main',slot=randomUUID(),e=await sealNative({mailbox,direction,key,payload:new TextEncoder().encode('synthetic')});
 const wire=await encodeRpcEnvelope(e,{mailbox,direction});
 const rpc={async send(id,encoded){assert.equal(id,slot);assert.equal(encoded,wire.encoded);return {slot,digest:createHash('sha256').update(encoded).digest('hex'),transportStored:true,authoritativeCommitConfirmed:false}},pending(){},receive(){},acknowledge(){}};
 const client=createAuthenticatedRpcCycleBridge({mailbox,side:'device',rpc,reserveSlot:async x=>{assert.equal(x.digest,wire.digest);return slot},syntheticOnly:true});
 assert.equal((await client.upload(e)).authoritativeCommitConfirmed,false);
});
test('native can decode Node envelope and denies changed digest, scope and oversized data',async()=>{
 const mailbox=randomUUID(),raw=randomBytes(32),key=await importMailboxKey(raw),direction='to-device',e=sealMailboxMessage({mailbox,direction,key:raw,payload:Buffer.from('synthetic')});
 const wire=await encodeRpcEnvelope(e,{mailbox,direction}),opts={mailbox,direction,key};
 assert.equal(Buffer.from((await decodeRpcEnvelope(wire,opts)).payload).toString(),'synthetic');
 await assert.rejects(decodeRpcEnvelope({...wire,digest:'0'.repeat(64)},opts));await assert.rejects(decodeRpcEnvelope(wire,{...opts,mailbox:randomUUID()}));
 const big=sealMailboxMessage({mailbox,direction,key:raw,payload:Buffer.alloc(65536,1)});await assert.rejects(encodeRpcEnvelope(big,{mailbox,direction}));
 assert.equal(await syntheticRpcCodecSelfTest(),true);
});
