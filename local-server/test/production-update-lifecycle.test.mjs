import test from "node:test";
import assert from "node:assert/strict";
import { runControlledProductionUpdate } from "../src/production-update-lifecycle.mjs";

test("controlled production lifecycle refuses unsafe freeze and never invokes installer",async()=>{
  let installed=false;
  await assert.rejects(runControlledProductionUpdate({
    expected:{version:"0.1.17",sha256:"a".repeat(64)},approve:async()=>true,
    verifyStaged:async()=>({verified:true,version:"0.1.17",sha256:"a".repeat(64)}),
    prepareRecovery:async()=>({version:"0.1.16",verified:true,databaseCompatible:true,rollbackReady:true}),
    install:async()=>{installed=true;return true},verifyHealth:async()=>true,
    restore:async()=>true,reverifyRollback:async()=>true,record:async()=>{},
    writeFreeze:{acquire:async()=>{throw Object.assign(new Error("queue unsafe"),{code:"UPDATE_QUEUE_NOT_SAFE"})},
      verify:async()=>({}),release:async()=>true}
  }),/queue unsafe/);
  assert.equal(installed,false);
});

test("controlled production lifecycle releases freeze after install success",async()=>{
  let released=false,installed=false;
  const result=await runControlledProductionUpdate({
    expected:{version:"0.1.17",sha256:"a".repeat(64)},approve:async()=>true,
    verifyStaged:async()=>({verified:true,version:"0.1.17",sha256:"a".repeat(64),packagePath:"synthetic"}),
    prepareRecovery:async()=>({version:"0.1.16",verified:true,databaseCompatible:true,rollbackReady:true}),
    install:async()=>{installed=true;return true},verifyHealth:async()=>true,
    restore:async()=>true,reverifyRollback:async()=>true,record:async()=>{},
    writeFreeze:{acquire:async()=>({newWritesBlocked:true,pending:0,inFlight:0,needsReview:0}),
      verify:async()=>({newWritesBlocked:true,pending:0,inFlight:0,needsReview:0}),
      release:async()=>{released=true;return true}}
  });
  assert.deepEqual(result,{state:"INSTALLED",version:"0.1.17"});
  assert.equal(installed,true);
  assert.equal(released,true);
});
