import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRpcSlotReservations} from '../src/sync/rpc-slot-reservations.mjs';
test('persist exact reservations across restart and refuse mutation or exhaustion',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chs-rpc-slots-')),mailbox=randomUUID(),slots=[randomUUID(),randomUUID()],opts={filename:join(dir,'slots.sqlite'),mailbox,direction:'to-main',slots,syntheticOnly:true};
 let s=createRpcSlotReservations(opts);
 t.after(()=>{s?.close();rmSync(dir,{recursive:true,force:true})});
 const first={mailbox,direction:'to-main',messageId:randomUUID(),digest:'a'.repeat(64)},second={...first,messageId:randomUUID()};
 const a=s.reserve(first);s.close();s=undefined;
 s=createRpcSlotReservations({...opts,slots:[...slots].reverse()});assert.equal(s.reserve(first),a);assert.throws(()=>s.reserve({...first,digest:'b'.repeat(64)}));assert.notEqual(s.reserve(second),a);
 assert.throws(()=>s.reserve({...first,messageId:randomUUID()}));assert.throws(()=>s.reserve({...first,mailbox:randomUUID()}));assert.deepEqual(s.status(),{allocated:2,capacity:2,productionSyncEnabled:false});
 s.close();s=undefined;assert.throws(()=>createRpcSlotReservations({...opts,slots:[randomUUID()]}));s=createRpcSlotReservations(opts);assert.equal(s.reserve(first),a);
});
test('reserve only explicit synthetic plans',()=>{assert.throws(()=>createRpcSlotReservations({filename:':memory:'}));assert.throws(()=>createRpcSlotReservations({filename:':memory:',mailbox:randomUUID(),direction:'to-main',slots:Array(2).fill(randomUUID()),syntheticOnly:true}))});
