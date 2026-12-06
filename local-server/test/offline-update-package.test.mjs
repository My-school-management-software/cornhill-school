import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { stageOfflineUpdatePackage } from "../src/offline-update-package.mjs";

test("offline removable-media package stages only after SHA-256, manifest and publisher verification",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-offline-update-"));
  try{
    const source=join(root,"USB","CHS.exe"),manifest=join(root,"USB","manifest.json");
    await rm(join(root,"USB"),{recursive:true,force:true}).catch(()=>{});
    const fs=await import("node:fs/promises");
    await fs.mkdir(join(root,"USB"),{recursive:true});
    const bytes=Buffer.from("synthetic signed installer");
    await writeFile(source,bytes);
    const sha=createHash("sha256").update(bytes).digest("hex");
    const record={packageFormat:"nsis-offline-v1",version:"0.1.17",sha256:sha,
      packageSize:bytes.length,publisherCertificateSha256:"f".repeat(64)};
    await writeFile(manifest,JSON.stringify(record));
    let publisherVerified=false;
    const staged=await stageOfflineUpdatePackage({
      packagePath:source,manifestPath:manifest,destination:join(root,"owner","updates"),
      currentVersion:"0.1.16",verifyManifest:(manifest)=>manifest,
      verifyPublisher:async(path,pin,digest)=>{
        assert.equal(pin,"f".repeat(64));assert.equal(digest,sha);
        assert.equal((await readFile(path)).toString(),"synthetic signed installer");
        publisherVerified=true;
      }
    });
    assert.equal(publisherVerified,true);
    assert.equal(staged.version,"0.1.17");
    assert.equal(staged.sha256,sha);
  }finally{await rm(root,{recursive:true,force:true});}
});

test("offline removable-media package rejects digest mismatch",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-offline-update-"));
  try{
    const source=join(root,"CHS.exe"),manifest=join(root,"manifest.json");
    await writeFile(source,"changed package");
    await writeFile(manifest,JSON.stringify({packageFormat:"nsis-offline-v1",version:"0.1.17",
      sha256:"a".repeat(64),packageSize:14,publisherCertificateSha256:"f".repeat(64)}));
    await assert.rejects(stageOfflineUpdatePackage({
      packagePath:source,manifestPath:manifest,destination:join(root,"owner"),
      currentVersion:"0.1.16",verifyManifest:(record)=>record,verifyPublisher:async()=>{}
    }),/OFFLINE_UPDATE_PACKAGE_UNTRUSTED/);
  }finally{await rm(root,{recursive:true,force:true});}
});
