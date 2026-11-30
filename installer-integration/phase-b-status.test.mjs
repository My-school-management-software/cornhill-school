import test from 'node:test';
import assert from 'node:assert/strict';
import {phaseBStatus} from './phase-b-status.mjs';
test('installation centre status remains backward compatible and fails closed',()=>{
 const r=phaseBStatus({releaseAuthorized:true,windows:'https://example.org/setup.exe'});
 assert.equal(r.product,'CHS-SOFTWARE-001');assert.equal(r.preview,true);assert.equal(r.releaseAuthorized,false);
 assert.equal(r.windows,null);assert.equal(r.android,null);assert.equal(r.automaticUpdatesEnabled,false);
 assert.equal(r.publicGuardianAccessEnabled,false);assert.equal(r.schoolRecordsStored,false);
 assert.ok(Object.isFrozen(r.packageStatus));assert.ok(!JSON.stringify(r).includes('https://'));
});
