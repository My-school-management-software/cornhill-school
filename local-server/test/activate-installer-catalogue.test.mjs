import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activateInstallerCatalogue } from "../scripts/activate-installer-catalogue.mjs";

test("installer catalogue activates only with an exact approval identity and package hash",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-catalogue-"));
  try{
    const catalogue=join(root,"artifacts.json"),pkg=join(root,"CHS-Setup.exe");
    await writeFile(catalogue,JSON.stringify({schemaVersion:1,channel:"public",status:"awaiting-release-approval",
      platforms:[{id:"windows",status:"pending",version:null,sha256:null,publisherCertificateSha256:null,downloadUrl:null}]}));
    await writeFile(pkg,"synthetic approved installer");
    await assert.rejects(activateInstallerCatalogue({cataloguePath:catalogue,packagePath:pkg,
      platform:"windows",version:"0.1.20",publisherCertificateSha256:"a".repeat(64)}),/ACTIVATION_BLOCKED/);
    const result=await activateInstallerCatalogue({cataloguePath:catalogue,packagePath:pkg,
      platform:"windows",version:"0.1.20",publisherCertificateSha256:"a".repeat(64),
      approvalId:"adult-admin-approval-2026"});
    assert.equal(result.platform,"windows");
    assert.equal(result.version,"0.1.20");
    assert.match(result.sha256,/^[a-f0-9]{64}$/);
    const after=JSON.parse(await readFile(catalogue,"utf8"));
    assert.equal(after.platforms[0].status,"approved");
  }finally{await rm(root,{recursive:true,force:true});}
});
