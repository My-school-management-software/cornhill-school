import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile,writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { CHS_PRODUCTION_APP_ID,verifyUpdateManifest } from "../src/software-update.mjs";
import { MAX_VALIDATION_PACKAGE_BYTES,NSIS_VALIDATION_FORMAT,requireOfflineNsisLauncher,
  verifyWindowsPublisher } from "../src/windows-validation-package.mjs";

const [requestPath,output,signaturePath]=process.argv.slice(2);
assert.ok(requestPath&&output&&process.argv.length<=5,"Use <request.json> <output.json> [RSA-signature.bin].");
const request=JSON.parse(await readFile(requestPath,"utf8"));
const setup=resolve(request.signedInstaller);
const review=JSON.parse(await readFile(request.signedInstallerReview,"utf8"));
const keyring=JSON.parse(await readFile(request.keyring,"utf8"));
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const binary=await readFile(setup);
assert.ok(binary.length<=MAX_VALIDATION_PACKAGE_BYTES);
assert.equal(review.applicationId,CHS_PRODUCTION_APP_ID);
assert.equal(review.applicationArchitecture,"x64");
assert.equal(review.launcherArchitecture,"x86");
assert.equal(review.publisherVerified,true);
assert.equal(review.publisherCertificateSha256,request.publisherCertificateSha256);
assert.equal(review.version,request.version);
assert.equal(review.sha256,hash(binary));
assert.match(review.applicationSha256,/^[a-f0-9]{64}$/);
assert.ok(Array.isArray(keyring.publisherCertificateSha256s)&&keyring.publisherCertificateSha256s.includes(request.publisherCertificateSha256));
requireOfflineNsisLauncher(binary);
await verifyWindowsPublisher(setup,request.publisherCertificateSha256,review.sha256);
const fields={applicationId:CHS_PRODUCTION_APP_ID,applicationName:"CHS-SOFTWARE-001",os:"win32",arch:"x64",
  packageFormat:NSIS_VALIDATION_FORMAT,launcherArch:"ia32",payloadSha256:review.applicationSha256,
  publisherCertificateSha256:request.publisherCertificateSha256,version:request.version,
  previousVersion:request.previousVersion,compatibleFrom:request.compatibleFrom,expiresAt:request.expiresAt,
  keyId:request.keyId,packageSize:binary.length,sha256:review.sha256};
const canonical=JSON.stringify(Object.fromEntries(Object.keys(fields).sort().map(key=>[key,fields[key]])));
let result=canonical;
if(signaturePath){
  const manifest={...fields,manifestSignature:(await readFile(signaturePath)).toString("base64")};
  verifyUpdateManifest(manifest,keyring,request.previousVersion,{production:true});
  result=JSON.stringify(manifest,null,2)+"\n";
}
await writeFile(output,result,{flag:"wx"});
