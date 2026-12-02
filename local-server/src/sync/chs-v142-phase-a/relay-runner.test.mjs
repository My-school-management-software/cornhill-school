import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { prepareSyntheticBatch } from "../chs-v142-pilot/reconciliation.mjs";
import { createSyntheticTransportStore } from "../chs-v142-transport/durable-cycle.mjs";
import { createIsolatedRelayRunner } from "./relay-runner.mjs";

test("runner renews an expired session, preserves one operation through a lost response and holds revoked work", {timeout:7000}, async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-relay-runner-"));
  const filename=join(root,"pending.sqlite");
  const mailbox=randomUUID(),staffId=randomUUID(),deviceId=randomUUID(),authorityEpoch=randomUUID();
  const {publicKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const upKey=randomBytes(32),downKey=randomBytes(32);
  const store=createSyntheticTransportStore({filename,mailbox,side:"device",syntheticOnly:true});
  const batch=prepareSyntheticBatch({mailbox,upKey,syntheticOnly:true,body:{
    batchId:randomUUID(),assessmentId:randomUUID(),classId:randomUUID(),proposals:[{
      operationId:randomUUID(),learnerId:randomUUID(),subjectId:randomUUID(),score:70,comment:null,baselineFingerprint:"a".repeat(64)
    }]
  }});
  store.enqueue(batch,{upKey});
  let expired=true,revoked=false,renewals=0;
  const writes=[],waits=[];
  const reached=Promise.withResolvers();
  const runner=createIsolatedRelayRunner({mailbox,staffId,deviceId,store,downKey,mainPublicKey:publicKey,
    intervalMs:1000,maxBackoffMs:1000,random:()=>0.5,isolatedTestVerified:true,
    async connect(){
      if(expired)throw Object.assign(new Error("Synthetic session expired"),{code:"CHS_SESSION_EXPIRED"});
      if(revoked)throw Object.assign(new Error("Synthetic device revoked"),{code:"CHS_DEVICE_HELD"});
      return {state:"approved",staffId,deviceId,authorityEpoch,revision:3,proofExpiresAt:Date.now()+30000,
        ownershipVerified:true,productionSyncEnabled:false};
    },
    async renewSession(){renewals++;expired=false;},
    client:{async command(action,payload){
      if(action==="poll")return {state:"PENDING",messages:[],authoritativeCommit:false};
      assert.equal(action,"send");
      writes.push(payload.envelope);
      if(writes.length===1)throw new Error("Synthetic reply lost");
      return {state:"ALREADY_QUEUED",messageId:payload.envelope.header.messageId,authoritativeCommit:false};
    }},
    async wait(ms,signal){
      waits.push(ms);
      if(waits.length===2)revoked=true;
      if(waits.length===3){
        reached.resolve();
        await new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
      }
      await setImmediate();
    }
  });
  try{
    assert.equal(runner.start(),true);
    assert.equal(runner.start(),false);
    await reached.promise;
    assert.equal(renewals,1);
    assert.equal(runner.status().state,"AUTHORIZATION_REQUIRED");
    assert.equal(runner.status().pending,1);
    assert.equal(store.counts().confirmed,0);
    assert.deepEqual(writes,[batch.envelope,batch.envelope]);
    assert.deepEqual(waits,[1000,1000,1000]);
  }finally{
    await runner.stop();
    store.close();
    for(const name of ["pending.sqlite","pending.sqlite-wal","pending.sqlite-shm"])await rm(join(root,name),{force:true});
    await rmdir(root);
  }
});
