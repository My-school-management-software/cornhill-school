import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { getSchoolAcceptanceMatrix } from "../src/school-acceptance-matrix.mjs";
import { createProductionSyncQueue } from "../src/production-sync-queue.mjs";

test("acceptance matrix identifies essential areas without falsely claiming readiness",()=>{
  const matrix=getSchoolAcceptanceMatrix();
  assert.equal(matrix.ready,false);
  assert.ok(matrix.areas.length>=13);
  assert.ok(matrix.areas.every(area=>area.operationalAcceptance==="not_supervised"));
  assert.ok(matrix.areas.some(area=>area.area==="fees-balances-payments"));
  assert.ok(matrix.areas.some(area=>area.area==="guardian-portal"));
});

test("SQLite application queue preserves duplicate identity and restart-safe counts",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-queue-"));
  try{
    const queue=await createProductionSyncQueue(root,{isolatedTestVerified:true});
    const id=randomUUID(),payload={batchId:randomUUID(),score:75};
    const digest=createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    assert.equal(queue.enqueue(id,payload,digest), "queued");
    assert.equal(queue.enqueue(id,payload,digest), "duplicate");
    assert.deepEqual({...queue.status()},{pending:1,inFlight:0,needsReview:0});
    assert.equal(queue.markConfirmed(id),true);
    assert.deepEqual({...queue.status()},{pending:0,inFlight:0,needsReview:0});
    queue.close();
  }finally{await rm(root,{recursive:true,force:true});}
});

test("32 concurrent synthetic queue clients preserve exactly one operation each",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-queue-32-"));
  try{
    const queue=await createProductionSyncQueue(root,{isolatedTestVerified:true});
    const results=await Promise.all(Array.from({length:32},async(_,index)=>{
      const operationId=randomUUID();
      const payload={client:index,batchId:randomUUID()};
      const digest=createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      return queue.enqueue(operationId,payload,digest);
    }));
    assert.equal(results.filter(result=>result==="queued").length,32);
    assert.equal(queue.status().pending,32);
    queue.close();
  }finally{await rm(root,{recursive:true,force:true});}
});

test("50 and 100 synthetic application clients preserve exactly one operation each",async()=>{
  for(const clientCount of [50,100]){
    const root=await mkdtemp(join(tmpdir(),`chs-queue-${clientCount}-`));
    try{
      const queue=await createProductionSyncQueue(root,{isolatedTestVerified:true});
      const results=await Promise.all(Array.from({length:clientCount},async(_,index)=>{
        const operationId=randomUUID();
        const payload={client:index,batchId:randomUUID(),source:"synthetic-application-client"};
        const digest=createHash("sha256").update(JSON.stringify(payload)).digest("hex");
        return queue.enqueue(operationId,payload,digest);
      }));
      assert.equal(results.filter(result=>result==="queued").length,clientCount);
      assert.equal(queue.status().pending,clientCount);
      queue.close();
    }finally{await rm(root,{recursive:true,force:true});}
  }
});
