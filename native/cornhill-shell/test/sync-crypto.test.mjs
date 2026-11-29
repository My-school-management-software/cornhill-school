import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import {importMailboxKey,sealNative,openNative,verifyNativeReceipt,syntheticNativeSelfTest} from '../connection/sync-crypto.mjs';
import {sealMailboxMessage,openMailboxMessage} from '../../../local-server/src/sync/outbound-mailbox-envelope.mjs';
import {authoritativeReceiptBytes,operationDigest} from '../../../local-server/src/sync/authoritative-receipt.mjs';
const mailbox=randomUUID(),raw=randomBytes(32),payload=Buffer.from('synthetic device submission'),now=Date.now();
test('portable encryption can be read by actual Node relay protocol',async()=>{
 const key=await importMailboxKey(raw);assert.equal(key.extractable,false);
 const e=await sealNative({mailbox,direction:'to-main',payload,key,now});
 assert.deepEqual(openMailboxMessage(e,{mailbox,direction:'to-main',key:raw,now}).payload,payload);
});
test('main Node response can be decrypted in a browser WebCrypto client',async()=>{
 const key=await importMailboxKey(raw),e=sealMailboxMessage({mailbox,direction:'to-device',payload,key:raw,now});
 assert.deepEqual(Buffer.from(await openNative(e,{mailbox,direction:'to-device',key,now})),payload);
 await assert.rejects(openNative(e,{mailbox,direction:'to-main',key,now}));
 await assert.rejects(openNative({...e,tag:randomBytes(16).toString('base64url')},{mailbox,direction:'to-device',key,now}));
});
test('main journal signature verified; modified data and wrong key refused',async()=>{
 const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const key=await globalThis.crypto.subtle.importKey('spki',pair.publicKey.export({type:'spki',format:'der'}),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 const operationId=randomUUID(),receipt={product:'CHS-SOFTWARE-001',mailbox,operationId,operationDigest:operationDigest(payload),journalId:randomUUID(),committedAt:now,outcome:'committed'};
 const proof={receipt,signature:sign('sha256',authoritativeReceiptBytes(receipt),{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
 const opts={mainKey:key,mailbox,operationId,payload,submittedAt:now,now};
 assert.equal((await verifyNativeReceipt(proof,opts)).authoritativeCommitConfirmed,true);
 assert.equal((await verifyNativeReceipt(proof,opts)).officialFinanceReceiptAuthorized,false);
 await assert.rejects(verifyNativeReceipt(proof,{...opts,payload:Buffer.from('changed')}));
 await assert.rejects(verifyNativeReceipt({...proof,signature:randomBytes(64).toString('base64url')},opts));
});
test('synthetic diagnostic',async()=>assert.equal(await syntheticNativeSelfTest(),true));
