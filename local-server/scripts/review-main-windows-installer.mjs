import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { lstat, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { CHS_PRODUCTION_APP_ID } from "../src/software-update.mjs";
import { requireOfflineNsisLauncher, requireX64PayloadImage, verifyWindowsPublisher } from "../src/windows-validation-package.mjs";

const [setupPath, extractor, report] = process.argv.slice(2,5).map(value=>resolve(value));
const publisher=process.argv[5];
assert.ok(setupPath&&extractor&&report&&[5,6].includes(process.argv.length));
const setup=await readFile(setupPath);
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
requireOfflineNsisLauncher(setup);
const temp=await mkdtemp(join(resolve(report,".."),".rv-"));
const run=promisify(execFile);
try {
  const options={cwd:temp,windowsHide:true,timeout:120_000,maxBuffer:8*1024*1024};
  const {stdout}=await run(extractor,["l","-slt",setupPath],options);
  const payloads=[...stdout.matchAll(/^Path = (.+\.7z)\r?$/gm)].map(match=>match[1].trim());
  assert.deepEqual(payloads,["$PLUGINSDIR\\app-64.7z"]);
  await run(extractor,["e","-y",setupPath,payloads[0]],options);
  const archive=join(temp,"app-64.7z");
  const extracted=join(temp,"app");
  await run(extractor,["x","-y","-o"+extracted,archive],options);
  const files=[];
  async function inspect(folder, prefix=""){
    for(const item of await readdir(folder,{withFileTypes:true})){
      const name=prefix+item.name;
      const path=join(folder,item.name);
      assert.ok(!(await lstat(path)).isSymbolicLink());
      if(item.isDirectory())await inspect(path,name+"/");
      else {
        assert.ok(item.isFile()&&!/(?:^|\/)(?:\.env[^/]*|[^/]+\.(?:pfx|key|jks|dump|chsbak|sqlite|bak))$/i.test(name));
        files.push(name);
      }
    }
  }
  await inspect(extracted);
  for(const name of ["CORNHILL.exe","ffmpeg.dll","icudtl.dat","resources.pak","resources/app.asar",
    "resources/update-runtime/software-update.mjs","resources/update-runtime/production-update-install.mjs"])
    assert.ok(files.includes(name),name);
  const exe=await readFile(join(extracted,"CORNHILL.exe"));
  requireX64PayloadImage(exe);
  if(publisher){
    assert.match(publisher,/^[a-f0-9]{64}$/);
    await verifyWindowsPublisher(setupPath,publisher,sha256(setup));
    await verifyWindowsPublisher(join(extracted,"CORNHILL.exe"),publisher,sha256(exe));
  }
  const asar=createRequire(import.meta.url)("@electron/asar");
  const pkg=JSON.parse(asar.extractFile(join(extracted,"resources/app.asar"),"package.json"));
  assert.equal(pkg.name,"cornhill-desktop");
  assert.equal(pkg.main,"main.cjs");
  assert.equal(pkg.private,true);
  assert.ok(asar.extractFile(join(extracted,"resources/app.asar"),"shell.cjs").toString().includes("checkProductionUpdate"));
  const backend=join(extracted,"resources/reviewed-backend");
  const ledger=JSON.parse(await readFile(join(backend,"release-manifest.json"),"utf8"));
  assert.equal(ledger.version,pkg.version);
  assert.equal(ledger.expectedMigrations,142);
  assert.equal(ledger.applyMigrations,false);
  for(const item of ledger.files){
    assert.ok(files.includes("resources/reviewed-backend/"+item.file));
    assert.equal(sha256(await readFile(join(backend,item.file))),item.sha256);
  }
  const deps=JSON.parse(await readFile(join(backend,"package-lock.json"),"utf8")).packages;
  assert.ok(deps["node_modules/pg"]?.integrity&&deps["node_modules/@node-rs/argon2"]?.integrity);
  const result={releaseStatus:"review-only",applicationId:CHS_PRODUCTION_APP_ID,version:pkg.version,
    launcherArchitecture:"x86",applicationArchitecture:"x64",electron:ledger.electron,sha256:sha256(setup),
    packageSize:setup.length,applicationSha256:sha256(exe),backendFiles:ledger.files.length,
    migrations:ledger.expectedMigrations,installerRunsMigrations:false,verifiedFiles:files.length,
    publisherVerified:Boolean(publisher),publisherCertificateSha256:publisher??null,
    requiredBackendRuntime:["Node.js","PostgreSQL 17","locked npm dependencies"]};
  await writeFile(report,JSON.stringify(result,null,2)+"\n",{flag:"wx"});
  console.log(JSON.stringify(result));
} finally {
  assert.equal(await import("node:fs/promises").then(fs=>fs.realpath(temp)),temp);
  await rm(temp,{recursive:true,force:true});
}
