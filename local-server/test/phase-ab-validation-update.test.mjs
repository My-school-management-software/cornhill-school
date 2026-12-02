import test from "node:test";
import assert from "node:assert/strict";
import { createHash,generateKeyPairSync } from "node:crypto";
import { mkdtemp,writeFile,readFile,readdir,unlink,rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHS_VALIDATION_APP_ID,signValidationManifest,verifyUpdateManifest,stageValidationUpdate } from "../src/software-update.mjs";

test("validation updater uses rotated keys and preserves the installed version on interruption",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-update-"));
  const folder=join(root,"stage"),installed=join(root,"installed.exe");
  await writeFile(installed,"existing binary");
  const old=generateKeyPairSync("rsa",{modulusLength:2048});
  const current=generateKeyPairSync("rsa",{modulusLength:2048});
  const now=Date.now(),publicKey=pair=>pair.publicKey.export({type:"spki",format:"pem"});
  const keyring={keys:[{id:"retiring",state:"retired",publicKey:publicKey(old),validFrom:now-1000,validUntil:now+60000},
    {id:"current",state:"active",publicKey:publicKey(current),validFrom:now-1000,validUntil:now+60000}],revokedKeyIds:[]};
  const bytes=Buffer.alloc(96);
  bytes.write("MZ");bytes.writeUInt32LE(64,60);bytes.writeUInt32LE(0x4550,64);bytes.writeUInt16LE(0x8664,68);
  const sha256=createHash("sha256").update(bytes).digest("hex");
  const fields={applicationId:CHS_VALIDATION_APP_ID,applicationName:"CHS-SOFTWARE-001",arch:"x64",os:"win32",packageSize:bytes.length,
    compatibleFrom:"0.1.0",expiresAt:new Date(now+60000).toISOString(),keyId:"current",previousVersion:"0.1.0",sha256,version:"0.2.0"};
  const manifest=signValidationManifest(fields,current.privateKey);
  const origin="https://chs-update.example.test";
  function options(fetchImpl){return {origin,keyring,currentVersion:"0.1.0",directory:folder,fetchImpl,clock:()=>now};}
  try{
    assert.equal(verifyUpdateManifest(manifest,keyring,"0.1.0",{now}).version,"0.2.0");
    assert.throws(()=>verifyUpdateManifest(manifest,{...keyring,revokedKeyIds:["current"]},"0.1.0",{now}));
    assert.throws(()=>verifyUpdateManifest(signValidationManifest({...fields,keyId:"retiring"},old.privateKey),keyring,"0.1.0",{now}));
    assert.throws(()=>verifyUpdateManifest({...manifest,sha256:"a".repeat(64)},keyring,"0.1.0",{now}));
    assert.throws(()=>verifyUpdateManifest(manifest,keyring,"0.2.0",{now}));
    assert.throws(()=>verifyUpdateManifest(manifest,keyring,"0.1.0",{now:now+61000}));
    const wrongPackage=Buffer.from(bytes);wrongPackage[82]=1;
    const fetcher=payload=>async url=>url.endsWith(".json")?Response.json(manifest):new Response(payload);
    await assert.rejects(stageValidationUpdate(options(fetcher(wrongPackage))));
    await assert.rejects(stageValidationUpdate(options(fetcher(bytes.subarray(0,90)))));
    await assert.rejects(stageValidationUpdate(options(async url=>url.endsWith(".json")?Response.json(manifest):Response.redirect("https://elsewhere.example.test/"))));
    assert.deepEqual(await readdir(root),["installed.exe"]);
    const result=await stageValidationUpdate(options(fetcher(bytes)));
    assert.equal(result.staged,true);
    const selected=join(folder,"0.2.0-"+sha256);
    assert.deepEqual(await readFile(join(selected,"validation.exe")),bytes);
    assert.equal(await readFile(installed,"utf8"),"existing binary");
    assert.equal((await readdir(folder)).length,1);
    await assert.rejects(stageValidationUpdate(options(fetcher(bytes))));
  }finally{
    const target=join(folder,"0.2.0-"+sha256);
    for(const name of ["validation.exe","manifest.json"])await unlink(join(target,name)).catch(()=>{});
    await rmdir(target).catch(()=>{});await rmdir(folder).catch(()=>{});
    await unlink(installed);await rmdir(root);
  }
});
