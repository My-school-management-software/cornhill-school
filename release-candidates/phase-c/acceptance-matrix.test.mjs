import test from 'node:test';
import assert from 'node:assert/strict';
import {blankAcceptanceReport,reviewAcceptanceReport,acceptanceMatrix} from './acceptance-matrix.mjs';
import {getFullSchoolReadiness} from '../../local-server/src/full-school-readiness.mjs';
const commit='a'.repeat(40),digest='b'.repeat(64),opts={expectedCommit:commit,expectedMigrationCount:142,syntheticOnly:true};
const blank=()=>blankAcceptanceReport(commit,142);
test('matrix maps every real readiness blocker, empty evidence clears none',()=>{
 assert.deepEqual(Object.keys(acceptanceMatrix),getFullSchoolReadiness().blockers.map(x=>x.code));
 const r=reviewAcceptanceReport(blank(),opts);assert.equal(r.gates.length,5);assert.equal(r.reportedQualifiedChecks,0);assert.equal(r.formalGatesCleared,0);assert.equal(r.productionReleaseEnabled,false);
});
test('simulation PASS is not runtime or physical acceptance',()=>{
 const b=blank();for(const c of b.checks)Object.assign(c,{result:'PASS',mode:'SIMULATED',evidenceSha256:digest});
 const r=reviewAcceptanceReport(b,opts);assert.equal(r.reportedQualifiedChecks,0);assert.ok(r.gates.every(x=>!x.allRequiredReported));
});
test('runtime evidence cannot substitute for required physical checks',()=>{
 const b=blank();for(const c of b.checks)Object.assign(c,{result:'PASS',mode:'ISOLATED_RUNTIME',evidenceSha256:digest});
 const r=reviewAcceptanceReport(b,opts);assert.equal(r.gates.filter(x=>x.allRequiredReported).length,4);assert.equal(r.gates.at(-1).reportedQualified,0);
});
test('even a fully reported matrix cannot enable release or certify evidence',()=>{
 const b=blank();for(const c of b.checks)Object.assign(c,{result:'PASS',mode:'PHYSICAL',evidenceSha256:digest});
 const r=reviewAcceptanceReport(b,opts);assert.equal(r.reportedQualifiedChecks,r.requiredChecks);assert.ok(r.gates.every(x=>x.allRequiredReported&&!x.formalGateCleared));assert.equal(r.formalGatesCleared,0);
 b.checks[0].result='FAIL';assert.equal(reviewAcceptanceReport(b,opts).gates[0].allRequiredReported,false);
});
test('reject missing or duplicate checks, stale source, wrong migrations, extra fields, writes and unsafe metadata',()=>{
 const mutations=[
 b=>b.checks.pop(),b=>b.checks[1]={...b.checks[0]},b=>b.sourceCommit='c'.repeat(40),b=>b.migrationCount=100,b=>b.workingDatabaseWrites=1,b=>b.productionCloudWrites=1,b=>b.isolated=false,b=>b.syntheticRecordsOnly=false,b=>b.privateNotes='not permitted',b=>b.checks[0].details='not permitted',b=>b.checks[0].evidenceSha256='not a digest',b=>b.checks[0].result='PASS'
 ];
 for(const change of mutations){const b=blank();change(b);assert.throws(()=>reviewAcceptanceReport(b,opts))}
 assert.throws(()=>reviewAcceptanceReport(blank(),{...opts,syntheticOnly:false}));
});
