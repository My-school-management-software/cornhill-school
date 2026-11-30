import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createPilotMainSupervisor} from '../src/sync/pilot-main-supervisor.mjs';
test('32 devices are visited in bounded rounds, and one failure cannot stop other devices',async()=>{
 const ids=Array.from({length:32},randomUUID),seen=[];
 const s=createPilotMainSupervisor({syntheticOnly:true,listMailboxes:async()=>ids,cycleForMailbox:async id=>({run:async limit=>{assert.equal(limit,4);seen.push(id);if(id===ids[0])throw Error('offline');return {state:'COMPLETE',productionSyncEnabled:false}}})});
 let failures=0;
 for(let i=0;i<4;i++){const r=await s.run();assert.equal(r.visited,8);failures+=r.failed}
 assert.equal(new Set(seen).size,32);assert.equal(failures,1);
});
test('invalid registry and concurrent cycle rejected',async()=>{
 const id=randomUUID();let release;const wait=new Promise(r=>release=r);
 const s=createPilotMainSupervisor({syntheticOnly:true,listMailboxes:async()=>{await wait;return [id,id]},cycleForMailbox:async()=>{throw Error('not called')}});
 const run=s.run();assert.equal((await s.run()).state,'BUSY');release();await assert.rejects(run);
});
