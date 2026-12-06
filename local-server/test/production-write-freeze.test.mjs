import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProductionWriteFreeze } from "../src/production-write-freeze.mjs";

test("production write freeze fails closed on queue or adapter failure",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-write-freeze-"));
  try{
    let frozen=false,released=false,queue={newWritesBlocked:true,pending:0,inFlight:0,needsReview:0};
    const freeze=createProductionWriteFreeze({
      directory:join(root,"maintenance"),queueStatus:async()=>queue,
      freezeWrites:async()=>{frozen=true},releaseWrites:async()=>{released=true}
    });
    assert.deepEqual(await freeze.acquire(),queue);
    assert.equal(frozen,true);
    assert.equal((await freeze.status()).acquired,true);
    queue={newWritesBlocked:true,pending:1,inFlight:0,needsReview:0};
    await assert.rejects(freeze.verify(),/UPDATE_QUEUE_NOT_SAFE/);
    await freeze.release();
    assert.equal(released,true);
    assert.equal((await freeze.status()).acquired,false);
  }finally{await rm(root,{recursive:true,force:true});}
});

test("production write freeze releases if queue verification throws",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-write-freeze-"));
  try{
    let released=false;
    const freeze=createProductionWriteFreeze({
      directory:join(root,"maintenance"),
      queueStatus:async()=>({newWritesBlocked:false,pending:0,inFlight:0,needsReview:0}),
      freezeWrites:async()=>{},releaseWrites:async()=>{released=true}
    });
    await assert.rejects(freeze.acquire(),/UPDATE_QUEUE_NOT_SAFE/);
    assert.equal(released,true);
  }finally{await rm(root,{recursive:true,force:true});}
});
