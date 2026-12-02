import test from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createMemoryCredentialAdapter, createSecureCredentialStore } from "../src/secure-credentials.mjs";
import { createValidationClient } from "../desktop/validation-client.mjs";
import { offlineCommitDigest } from "../src/security/v34-offline-mark-commit.mjs";

test("validation client preserves exact queued marks across restart, reconciles lost responses and holds revoked work",async()=>{
  const identity=randomUUID(),staff=randomUUID(),director=randomUUID(),deviceId=randomUUID(),epoch=randomUUID();
  let actor=staff,role="teacher",state="pending_approval",bodySaved,commits=0,offline=false;
  const initialKey=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const publicKey=createPublicKey(initialKey.privateKey).export({type:"spki",format:"der"}).toString("base64url");
  const id="1".repeat(32),fp=createHash("sha256").update(Buffer.from(publicKey,"base64url")).digest("hex");
  const keys={
    async create(){return {id,publicKey};},
    async describe(){return {id,publicKey};},
    async sign(_id,bytes){return sign("sha256",bytes,{key:initialKey.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");},
    async retire(){throw Error("No key retirement expected.");}
  };
  const vault=createSecureCredentialStore(createMemoryCredentialAdapter());
  async function request(path,body,options){
    if(offline)throw Error("Offline test.");
    if(path.endsWith("/auth/session"))return {principal:{id:actor,principalType:"staff",roles:[role]}};
    const record={deviceId,staffId:staff,state,revision:4,fingerprint:fp,authorityEpoch:epoch,platform:"windows",
      proofExpiresAt:Date.now()+30000,productionSyncEnabled:false};
    const challenge={...record,operation:"verify",challengeId:randomUUID(),nonce:"A".repeat(43),expiresAt:Date.now()+30000};
    const envelope=result=>({result,productionSyncEnabled:false});
    if(path.endsWith("/request"))return envelope({...challenge,operation:"enroll"});
    if(path.endsWith("/complete"))return envelope({...record,ownershipVerified:state==="approved"});
    if(path.endsWith("/status"))return envelope(record);
    if(path.endsWith("/challenge"))return envelope(challenge);
    if(path.endsWith("/decide")){
      assert.equal(actor,director);
      assert.deepEqual(body,{deviceId,approve:true,revision:4});
      state="approved";return envelope({...record,state});
    }
    if(path.endsWith("/reconcile")){
      assert.equal(options.headers["x-cornhill-device-id"],deviceId);
      if(!bodySaved)return {state:"JOURNAL_NOT_CONFIRMED",batchId:body.batchId};
      assert.deepEqual(body,bodySaved);
      return {state:"JOURNAL_CONFIRMED",batchId:body.batchId,bodyDigest:offlineCommitDigest(bodySaved,staff),appliedCount:1};
    }
    if(path.endsWith("/commit")){
      assert.equal(options.headers["x-cornhill-device-id"],deviceId);
      bodySaved=body;
      commits++;
      throw Error("Response lost.");
    }
    throw Error("Unexpected request.");
  }
  const create=()=>createValidationClient({identity,keys,vault,request});
  const batch={batchId:randomUUID(),classId:randomUUID(),assessmentId:randomUUID(),proposals:[{
    operationId:randomUUID(),learnerId:randomUUID(),subjectId:randomUUID(),score:72,comment:null,baselineFingerprint:"b".repeat(64)
  }]};
  let client=create();
  assert.equal((await client.action("request")).state,"pending_approval");
  await assert.rejects(client.action("activate"));
  actor=director;role="director";
  assert.equal((await client.action("decide",{deviceId,revision:4,approve:true})).state,"approved");
  actor=staff;role="teacher";
  assert.equal((await client.action("activate")).state,"approved");
  offline=true;
  assert.equal((await client.action("queue",batch)).state,"queued");
  assert.equal((await client.action("queue",structuredClone(batch))).state,"queued");
  const changed=structuredClone(batch);changed.proposals[0].score++;
  await assert.rejects(client.action("queue",changed));
  await assert.rejects(client.action("sync"));
  offline=false;
  await assert.rejects(client.action("sync"),/Response lost/);
  client=create();
  assert.equal((await client.action("sync")).state,"SIGN_IN");
  await client.action("verify");
  assert.deepEqual(await client.action("sync"),{state:"CONNECTED",pending:0,review:0,confirmed:1});
  assert.equal(commits,1);
  state="revoked";
  await assert.rejects(client.action("sync"));
  await assert.rejects(client.action("queue",batch));
});

test("Windows vault requires OS encryption and stores only scoped ciphertext",async()=>{
  const {mkdtemp,readFile,rm,rmdir}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const {createWindowsValidationVault}=await import("../desktop/validation-vault.mjs");
  const folder=await mkdtemp(join(tmpdir(),"chs-native-"));
  const path=join(folder,"staff-queue.dpapi");
  const noEncryption={isEncryptionAvailable:()=>false};
  assert.throws(()=>createWindowsValidationVault(folder,noEncryption,{platform:"win32"}));
  const adapter={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value,"utf8").reverse(),
    decryptString:bytes=>Buffer.from(bytes).reverse().toString("utf8")};
  try{
    const store=createWindowsValidationVault(folder,adapter,{platform:"win32"});
    assert.equal(await store.load("staff-queue"),null);
    await store.save("staff-queue","synthetic record");
    assert.notEqual((await readFile(path)).toString(),"synthetic record");
    assert.equal(await store.load("staff-queue"),"synthetic record");
    await assert.rejects(store.save("../escaped","synthetic"));
    await store.remove("staff-queue");
    assert.equal(await store.load("staff-queue"),null);
  }finally{await rm(path,{force:true});await rmdir(folder);}
});
