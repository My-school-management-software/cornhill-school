import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createAndroidValidationProfile} from "../../native/cornhill-shell/scripts/prepare-validation-profile.mjs";

test("the Phase B Android validation profile isolates application ID, approved HTTPS and privileges",async()=>{
  const base=JSON.parse(await readFile(new URL("../../native/cornhill-shell/src-tauri/tauri.conf.json",import.meta.url)));
  const origin="https://chs-validation.example.test";
  const profile=createAndroidValidationProfile(base,origin,"REVIEWED_SYNTHETIC_ONLY");
  assert.equal(profile.app.windows[0].url,origin+"/app");
  assert.equal(profile.app.windows[0].create,false);
  assert.notEqual(profile.identifier,base.identifier);
  assert.deepEqual(profile.app.security.capabilities,[]);
  for(const other of ["https://localhost:4174","http://chs-validation.example.test",
    "https://chs-validation.example.test:4174","https://chs-validation.example.test/path",
    "https://user@chs-validation.example.test","https://chs-validation.vercel.app","https://main.example.test"]){
    assert.throws(()=>createAndroidValidationProfile(base,other,"REVIEWED_SYNTHETIC_ONLY"));
  }
  const cloudflare="https://chs-authority.info-cornhillnurandprisch2026.workers.dev";
  const connected=createAndroidValidationProfile(base,cloudflare,"REVIEWED_SYNTHETIC_ONLY");
  assert.equal(connected.app.windows[0].url,cloudflare+"/app");
  assert.throws(()=>createAndroidValidationProfile(base,"https://chs-authority.other.workers.dev","REVIEWED_SYNTHETIC_ONLY"));
  assert.throws(()=>createAndroidValidationProfile(base,origin,""));
  assert.throws(()=>createAndroidValidationProfile({...base,app:{...base.app,security:{capabilities:["unsafe"]}}},origin,"REVIEWED_SYNTHETIC_ONLY"));
});
