import test from 'node:test';
import assert from 'node:assert/strict';
import {consolidatedReleaseStatus} from './consolidated-status.mjs';
test('all six tracks visible without enabling unsupported releases',()=>{const s=consolidatedReleaseStatus();assert.equal(s.tracks.length,6);assert.equal(s.formalGatesPassed,0);assert.equal(s.releaseAvailable,false);assert.equal(s.automaticUpdatesEnabled,false);assert.equal(s.windowsUrl,null);assert.equal(s.androidUrl,null)});
