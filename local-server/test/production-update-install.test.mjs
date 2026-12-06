import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { inspectInterruptedProductionUpdate,installReviewedProductionUpdate } from "../src/production-update-install.mjs";
import { createUpdateRecoveryJournal } from "../src/update-recovery-journal.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHS_PRODUCTION_APP_ID, signValidationManifest, verifyUpdateManifest,
  stageProductionUpdate } from "../src/software-update.mjs";

function plan(){
  const expected={version:"0.1.17",sha256:"a".repeat(64)};
  const prior={version:"0.1.16",verified:true,databaseCompatible:true,rollbackReady:true};
  const events=[];
  return {events,options:{expected,approve:async()=>true,
    queueStatus:async()=>({newWritesBlocked:true,pending:0,inFlight:0,needsReview:0}),
    prepareRecovery:async()=>prior,verifyStaged:async()=>({...expected,verified:true,packagePath:"approved"}),
    install:async()=>{events.push("execute");return true;},verifyHealth:async()=>true,
    reverifyRollback:async()=>true,restore:async()=>{events.push("restore");return true;},
    record:async ({phase})=>{events.push(phase);}
  }};
}

test("production installation requires approval, an isolated queue boundary, and recovery readiness",async()=>{
  const {events,options}=plan();
  await assert.rejects(installReviewedProductionUpdate({...options,approve:async()=>false}),/APPROVAL/);
  for(const status of [{pending:0},{newWritesBlocked:true,pending:0,inFlight:1,needsReview:0}]){
    await assert.rejects(installReviewedProductionUpdate({...options,queueStatus:async()=>status}),/QUEUE/);
  }
  await assert.rejects(installReviewedProductionUpdate({...options,prepareRecovery:async()=>({verified:true})}),/RECOVERY/);
  assert.deepEqual(events,[]);
});

test("a changed stage is refused and a failed health check uses only reverified rollback",async()=>{
  const {events,options}=plan();
  let verify=0;
  const original=options.verifyStaged;
  await assert.rejects(installReviewedProductionUpdate({...options,verifyStaged:async()=>
    ++verify===1?original():{verified:true,version:"0.1.16",sha256:"b".repeat(64)}}),/STAGE_CHANGED/);
  assert.deepEqual(events,["prepared"]);
  events.length=0;
  assert.deepEqual(await installReviewedProductionUpdate({...options,verifyHealth:async version=>version==="0.1.16"}),
    {state:"ROLLED_BACK",version:"0.1.16"});
  assert.deepEqual(events,["prepared","execute","restore","rolled-back"]);
});

test("an interruption with an untrusted rollback stops for external recovery",async()=>{
  const {events,options}=plan();
  assert.deepEqual(await installReviewedProductionUpdate({...options,install:async()=>{throw Error("interrupted");},
    reverifyRollback:async()=>false}),{state:"RECOVERY_REQUIRED",version:"0.1.16"});
  assert.deepEqual(events,["prepared","recovery-required"]);
});

test("restart inspection leaves an unidentified installation for recovery review",async()=>{
  const journal={phase:"prepared",previousVersion:"0.1.16",version:"0.1.17"};
  const verifyHealth=async()=>true;
  assert.deepEqual(await inspectInterruptedProductionUpdate({journal,verifyHealth,
    inspectInstalled:async()=>({verified:true,version:"0.1.17"})}),
    {state:"HEALTHY_REVIEW_REQUIRED",version:"0.1.17"});
  assert.deepEqual(await inspectInterruptedProductionUpdate({journal,verifyHealth,
    inspectInstalled:async()=>({verified:true,version:"0.2.0"})}),
    {state:"RECOVERY_REQUIRED",version:"0.1.16"});
});

test("durable owner-only recovery journal survives interruption and clears only after success or rollback",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-update-journal-"));
  try{
    const journal=createUpdateRecoveryJournal(join(root,"owner","updates"));
    assert.equal(await journal.read(),null);
    await journal.prepare({previousVersion:"0.1.16",version:"0.1.17",sha256:"a".repeat(64)});
    const prepared=await journal.read();
    assert.equal(prepared.phase,"prepared");
    assert.equal(prepared.previousVersion,"0.1.16");
    assert.equal(prepared.version,"0.1.17");
    assert.equal(prepared.sha256,"a".repeat(64));
    assert.equal(await journal.clear(),true);
    assert.equal(await journal.read(),null);
  }finally{
    await rm(root,{recursive:true,force:true});
  }
});

test("production manifests require an independently approved publisher and reject revoked or validation keys",async()=>{
  const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const now=Date.now(), pin="f".repeat(64);
  const claims={applicationId:CHS_PRODUCTION_APP_ID,applicationName:"CHS-SOFTWARE-001",arch:"x64",os:"win32",
    packageSize:128000,compatibleFrom:"0.1.15",expiresAt:new Date(now+60000).toISOString(),keyId:"review-rsa",
    previousVersion:"0.1.16",sha256:"a".repeat(64),version:"0.1.17",packageFormat:"nsis-offline-v1",
    launcherArch:"ia32",payloadSha256:"b".repeat(64),publisherCertificateSha256:pin};
  const keyring={keys:[{id:claims.keyId,state:"active",validFrom:now-1000,validUntil:now+60000,
    publicKey:publicKey.export({type:"spki",format:"pem"})}],revokedKeyIds:[],publisherCertificateSha256s:[pin],
    packageOrigins:["https://download.example.test"]};
  const manifest=signValidationManifest(claims,privateKey);
  assert.equal(verifyUpdateManifest(manifest,keyring,"0.1.16",{production:true,now}).version,"0.1.17");
  assert.throws(()=>verifyUpdateManifest(manifest,keyring,"0.1.16",{now}));
  assert.throws(()=>verifyUpdateManifest(manifest,{...keyring,publisherCertificateSha256s:[]},"0.1.16",{production:true,now}));
  assert.throws(()=>verifyUpdateManifest(manifest,{...keyring,revokedKeyIds:[claims.keyId]},"0.1.16",{production:true,now}));
  assert.throws(()=>verifyUpdateManifest({...manifest,packageSize:129000},keyring,"0.1.16",{production:true,now}));
  let contacted=false;
  await assert.rejects(stageProductionUpdate({keyring,currentVersion:"0.1.16",packageOrigin:"https://unapproved.example.test",
    fetchImpl:async()=>{contacted=true;}}));
  assert.equal(contacted,false);
});
