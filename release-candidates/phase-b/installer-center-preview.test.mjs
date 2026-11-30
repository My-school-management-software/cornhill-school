import test from 'node:test';
import assert from 'node:assert/strict';
import {installerCenterPreview} from './installer-center-preview.mjs';
test('public installer preview stays locked even with caller-supplied release claims',()=>{
 const p=installerCenterPreview({releaseAvailable:true,url:'https://example.org/setup.exe'});
 assert.equal(p.releaseAvailable,false);assert.equal(p.automaticUpdatesEnabled,false);assert.equal(p.packages.length,4);
 assert.ok(p.packages.every(x=>x.downloadUrl===null&&x.status==='REVIEW_REQUIRED'));
 assert.ok(p.codexReminder.includes('Codex'));assert.ok(Object.isFrozen(p.packages));
});
