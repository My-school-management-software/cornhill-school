import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createUpdateReviewJournal} from './update-review-journal.mjs';
const platform='main-windows-x64',sha256='a'.repeat(64),backupSha256='b'.repeat(64);
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'chs-update-review-'));
 const opts={filename:join(dir,'update.sqlite'),platform,installedSequence:4,syntheticOnly:true};
 let j=createUpdateReviewJournal(opts);
 t.after(()=>{j?.close();rmSync(dir,{recursive:true,force:true})});
 return {get j(){return j},restart(){j.close();j=undefined;j=createUpdateReviewJournal(opts)},opts};
}
const adapters={verifyNativePackage:async x=>({...x,verified:true}),verifyIsolatedRestore:async()=>({verified:true,isolated:true,workingDatabaseWrites:0,backupSha256,sourceSequence:4}),runIsolatedUpgrade:async x=>({...x,passed:true,isolated:true,workingDatabaseWrites:0,rollbackVerified:true})};
test('review evidence is durable and cannot activate release or advance installed version',async t=>{
 const s=setup(t);
 const r=s.j.stage({sequence:5,sha256,platform});
 assert.equal(s.j.stage({sequence:5,sha256,platform}).reviewId,r.reviewId);
 assert.throws(()=>s.j.stage({sequence:5,sha256:'c'.repeat(64),platform}));
 assert.throws(()=>s.j.stage({sequence:4,sha256,platform}));
 assert.throws(()=>s.j.stage({sequence:6,sha256,platform}));
 const done=await s.j.rehearse({reviewId:r.reviewId,...adapters});assert.equal(done.state,'rehearsed');assert.equal(done.installAllowed,false);
 s.restart();assert.equal(s.j.stage({sequence:5,sha256,platform}).state,'rehearsed');
 assert.equal(s.j.status().installedSequence,4);assert.equal(s.j.status().highestReviewedSequence,5);
 await assert.rejects(s.j.rehearse({reviewId:r.reviewId,...adapters}));
 assert.throws(()=>createUpdateReviewJournal({...s.opts,installedSequence:5}));
});
test('wrong signature evidence prevents backup or upgrade; no reuse of failed sequence',async t=>{
 const s=setup(t);const r=s.j.stage({sequence:5,sha256,platform});let calls=0;
 await assert.rejects(s.j.rehearse({reviewId:r.reviewId,...adapters,verifyNativePackage:async x=>({...x,verified:true,sha256:'f'.repeat(64)}),verifyIsolatedRestore:async()=>{calls++}}));
 assert.equal(calls,0);s.restart();assert.throws(()=>s.j.stage({sequence:5,sha256,platform}));assert.equal(s.j.stage({sequence:6,sha256,platform}).state,'staged');
});
test('failed backup verification and missing rollback evidence both prevent acceptance',async t=>{
 const s=setup(t);let calls=0;
 const r=s.j.stage({sequence:5,sha256,platform});
 await assert.rejects(s.j.rehearse({reviewId:r.reviewId,...adapters,verifyIsolatedRestore:async()=>({verified:true,isolated:false}),runIsolatedUpgrade:async()=>{calls++}}));assert.equal(calls,0);
 const q=s.j.stage({sequence:6,sha256,platform});
 await assert.rejects(s.j.rehearse({reviewId:q.reviewId,...adapters,runIsolatedUpgrade:async x=>({...x,passed:true,isolated:true,workingDatabaseWrites:0,rollbackVerified:false})}));
 assert.equal(s.j.status().installedSequence,4);assert.equal(s.j.status().highestReviewedSequence,6);
});
test('recovery of interrupted review retains anti-rollback sequence and never grants install',async t=>{
 const s=setup(t);const r=s.j.stage({sequence:5,sha256,platform});
 let unblock;const barrier=new Promise(resolve=>unblock=resolve);
 const task=s.j.rehearse({reviewId:r.reviewId,...adapters,verifyNativePackage:async x=>{await barrier;return {...x,verified:true}}});
 // Simulate a second process opening the same journal while the earlier work is paused.
 const second=createUpdateReviewJournal(s.opts);
 try{assert.throws(()=>second.recoverInterrupted());assert.equal(second.recoverInterrupted({previousProcessStopped:true}).failedReviews,1);assert.throws(()=>second.stage({sequence:5,sha256,platform}));}finally{second.close()}
 unblock();await assert.rejects(task);assert.equal(s.j.status().installAllowed,false);
});
