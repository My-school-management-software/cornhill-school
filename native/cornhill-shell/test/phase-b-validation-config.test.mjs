import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validationConfig} from '../scripts/phase-b-validation-config.mjs';
test('validation package cannot overwrite school application identity',()=>{
 const config=JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json',import.meta.url),'utf8'));
 const v=validationConfig(config);
 assert.equal(v.identifier,'ug.co.cornhill.school.validation');assert.equal(config.identifier,'ug.co.cornhill.school');assert.equal(v.build.frontendDist,'../connection');assert.deepEqual(v.app.security.capabilities,[]);assert.throws(()=>validationConfig({...config,identifier:'other.app'}));assert.throws(()=>validationConfig({...config,app:{...config.app,security:{capabilities:['unexpected']}}}));
});
