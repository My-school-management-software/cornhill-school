import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createProductionProfile } from "../scripts/prepare-production-profile.mjs";

const base=JSON.parse(await readFile(new URL("../src-tauri/tauri.conf.json",import.meta.url)));
test("Android release configuration keeps the production identity and tests only a clean approved HTTPS origin",()=>{
  const result=createProductionProfile(base,"https://school-authority.example.org");
  assert.equal(result.app.windows[0].url,"https://school-authority.example.org/app");
  assert.equal(result.app.windows[0].create,false);
  assert.deepEqual(result.app.security.capabilities,[]);
  for(const invalid of ["http://school-authority.example.org","https://localhost","https://127.0.0.1",
    "https://school-authority.example.org:9443","https://school-authority.example.org/app",
    "https://test.vercel.app","https://chs-authority.info-cornhillnurandprisch2026.workers.dev",
    "https://chs-validation.example.org","https://name@school-authority.example.org"])
    assert.throws(()=>createProductionProfile(base,invalid),/approved production authority/);
  assert.throws(()=>createProductionProfile({...base,identifier:"ug.co.cornhill.school.validation"},"https://school-authority.example.org"));
});
