import test from "node:test";
import assert from "node:assert/strict";
import {readFile,access} from "node:fs/promises";
import {hardenReviewGradle} from "../scripts/stage-validation-keystore.mjs";

const fixture=`android {
    compileSdk = 37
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
`;
test("Tauri debug cleartext disabled without downgrading WebKit",()=>{
  const actual=hardenReviewGradle(fixture);
  assert.equal((actual.match(/usesCleartextTraffic"\] = "false"/g)||[]).length,2);
  assert.doesNotMatch(actual,/usesCleartextTraffic"\] = "true"/);
  assert.equal((actual.match(/androidx\.webkit:webkit:/g)||[]).length,1);
  assert.match(actual,/webkit:1\.14\.0/);
  assert.equal(hardenReviewGradle(actual),actual);
});
test("Unexpected debug cleartext template rejected",()=>{
  assert.throws(()=>hardenReviewGradle('dependencies {\n}'),/cleartext policy/);
  assert.throws(()=>hardenReviewGradle(fixture.replace('getByName("debug")','getByName("other")')),/cleartext policy/);
});
test("Required Android contracts and validation feature exist",async()=>{
  const native=new URL("../",import.meta.url);
  const contracts=new URL("../../../local-server/docs/phase-a/",import.meta.url);
  for(const file of ["PhaseADeviceKeys.kt","PhaseARegistrationState.kt","PhaseARelaySigner.kt","PhaseACredentialVault.kt","PhaseAAndroidClient.kt","PhaseAAndroidBridge.kt"])
    await access(new URL(file,contracts));
  const cargo=await readFile(new URL("src-tauri/Cargo.toml",native),"utf8");
  assert.match(cargo,/^\s*phase-ab-validation\s*=\s*\[\]/m);
  const source=await readFile(new URL("src-tauri/src/lib.rs",native),"utf8");
  assert.match(source,/feature = "phase-ab-validation"/);
  const cfg=JSON.parse(await readFile(new URL("src-tauri/tauri.conf.json",native),"utf8"));
  assert.equal(cfg.identifier,"ug.co.cornhill.school");
  assert.deepEqual(cfg.app.security.capabilities,[]);
});
