import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {stageAndroidKeystore} from "../scripts/stage-validation-keystore.mjs";

test("Android validation staging requires the generated validation application identity",async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-android-source-"));
  const contracts=resolve(dirname(fileURLToPath(import.meta.url)),"../../../local-server/docs/phase-a");
  try{
    const src=join(root,"src-tauri");
    const java=join(src,"gen","android","app","src","main","java");
    await mkdir(java,{recursive:true});
    await writeFile(join(src,"tauri.validation.conf.json"),JSON.stringify({
      identifier:"ug.co.cornhill.school.validation",app:{security:{capabilities:[]},windows:[{url:"https://chs-validation.example.test/app"}]}
    }));
    const gradle=join(src,"gen","android","app","build.gradle.kts");
    await writeFile(gradle,`android {
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
        }
    }
}
dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
}
`);
    const activity=join(java,"MainActivity.kt");
    const opts={nativeRoot:root,contracts,approval:"REVIEWED_SYNTHETIC_ONLY"};
    await writeFile(activity,"package ug.co.cornhill.school\n");
    await assert.rejects(stageAndroidKeystore(opts),/not initialized/);
    await writeFile(activity,"package ug.co.cornhill.school.validation\nclass MainActivity : TauriActivity() {\n}\n");
    const linked={...opts,relayOrigin:"https://chs-relay.example.test"};
    await assert.rejects(stageAndroidKeystore({...linked,relayOrigin:"https://wrong.example.test"}),/validation relay/);
    assert.equal(await stageAndroidKeystore(linked),6);
    assert.equal(await stageAndroidKeystore(linked),6);
    await assert.rejects(stageAndroidKeystore(opts),/origin changed/);
    const build=await readFile(gradle,"utf8");
    assert.match(build,/androidx.webkit:webkit:1.14.0/);
    assert.doesNotMatch(build,/usesCleartextTraffic"\] = "true"/);
    const host=await readFile(activity,"utf8");
    assert.equal(host.match(/override fun onWebViewCreate/g)?.length,1);
    assert.match(host,/chs-validation\.example\.test/);
    assert.match(host,/chs-relay\.example\.test/);
    const vault=await readFile(join(java,"ug","org","cornhill","connectivity","PhaseACredentialVault.kt"),"utf8");
    assert.match(vault,/AndroidKeyStore/);
    assert.match(vault,/noBackupFilesDir/);
    assert.match(vault,/updateAAD/);
    const profilePath=join(src,"tauri.validation.conf.json");
    const cfg=JSON.parse(await readFile(profilePath,"utf8"));
    const authority="https://chs-authority.info-cornhillnurandprisch2026.workers.dev";
    const relayOrigin="https://chs-relay.info-cornhillnurandprisch2026.workers.dev";
    cfg.app.windows[0].url=authority+"/app";
    await writeFile(profilePath,JSON.stringify(cfg));
    await writeFile(activity,"package ug.co.cornhill.school.validation\nclass MainActivity : TauriActivity() {\n}\n");
    await assert.rejects(stageAndroidKeystore(opts),/validation relay/);
    await assert.rejects(stageAndroidKeystore({...opts,relayOrigin:"https://chs-relay.other.workers.dev"}),/validation relay/);
    assert.equal(await stageAndroidKeystore({...opts,relayOrigin}),6);
    assert.ok((await readFile(activity,"utf8")).includes(JSON.stringify(authority)+", "+JSON.stringify(relayOrigin)));
  }finally{
    // Scratch directory created by this test, outside all application data.
    await rm(root,{recursive:true,force:true});
  }
});
