import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
test('static preview has all device tracks and no download or credential collection',async()=>{
 const h=await readFile(new URL('./phase-b-preview/phase-b.html',import.meta.url),'utf8');
 for(const label of ['MAIN COMPUTER','WINDOWS','ANDROID','UPDATES','CHS-SOFTWARE-001','WE SHARE ONE DREAM'])assert.ok(h.includes(label));
 assert.doesNotMatch(h,/<(?:script|form|input|iframe|a)\b/i);assert.doesNotMatch(h,/https?:\/\//i);
 assert.match(h,/default-src 'none'/);assert.match(h,/noindex,nofollow/);
});
