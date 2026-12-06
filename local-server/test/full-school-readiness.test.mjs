import test from "node:test";
import assert from "node:assert/strict";
import { getFullSchoolReadiness, getPlatformReadiness } from "../src/full-school-readiness.mjs";

test("full school remains disabled while integration blockers exist", () => {
  const result = getFullSchoolReadiness();
  assert.equal(result.enabled, false);
  assert.equal(result.status, "blocked");
  assert.equal(result.stage, "local-integration");
  assert.ok(result.blockers.length >= 5);
});

test("readiness reports the actual integration work still outstanding", () => {
  const codes = getFullSchoolReadiness().blockers.map(item => item.code);
  for (const expected of ["frontend_not_integrated", "school_api_parity_incomplete", "hosted_dependencies_pending", "offline_sync_not_accepted", "multi_device_acceptance_pending"]) {
    assert.ok(codes.includes(expected), "Missing blocker: " + expected);
  }
});

test("readiness response does not expose credentials or local paths", () => {
  const serialized = JSON.stringify(getFullSchoolReadiness());
  assert.doesNotMatch(serialized, /password|secret|token|private[.]key|C:[\\\\/]Users/i);
});

test("each readiness call returns independent blocker objects", () => {
  const first = getFullSchoolReadiness();
  const second = getFullSchoolReadiness();
  assert.notEqual(first.blockers, second.blockers);
  assert.notEqual(first.blockers[0], second.blockers[0]);
  assert.ok(first.checkedAt);
});

test("readiness can become ready only when every required proof is explicitly true", () => {
  const evidence = { frontendIntegrated: true, schoolApiParity: true, hostedDependenciesRemoved: true, offlineSyncAccepted: true, multiDeviceAccepted: true };
  const result = getFullSchoolReadiness(evidence);
  assert.equal(result.enabled, true);
  assert.equal(result.status, "ready");
  assert.equal(result.blockers.length, 0);
});

test("partial or truthy non-boolean evidence cannot enable the full school app", () => {
  const result = getFullSchoolReadiness({ frontendIntegrated: true, schoolApiParity: "yes", hostedDependenciesRemoved: 1, offlineSyncAccepted: true });
  assert.equal(result.enabled, false);
  assert.equal(result.status, "blocked");
  assert.ok(result.blockers.some(item => item.code === "school_api_parity_incomplete"));
  assert.ok(result.blockers.some(item => item.code === "multi_device_acceptance_pending"));
});

test("local runtime can prove frontend and local dependency removal without clearing acceptance gates", () => {
  const evidence = {
    frontendIntegrated: true,
    hostedDependenciesRemoved: true,
    schoolApiParity: false,
    offlineSyncAccepted: false,
    multiDeviceAccepted: false
  };
  const result = getFullSchoolReadiness(evidence);
  assert.equal(result.enabled, false);
  assert.equal(result.status, "blocked");
  assert.deepEqual(
    result.blockers.map(item => item.code).sort(),
    ["multi_device_acceptance_pending", "offline_sync_not_accepted", "school_api_parity_incomplete"].sort()
  );
});

test("Windows and Android readiness are reported separately and remain fail closed",()=>{
  const result=getPlatformReadiness({
    windows:true,android:true,
    reviewEvidence:{windowsFrontend:true,windowsHosted:true,androidFrontend:true,androidHosted:true}
  });
  assert.equal(result.overallReady,false);
  assert.equal(result.windows.ready,false);
  assert.equal(result.android.ready,false);
  assert.ok(result.windows.blockers.every(item=>item.platform==="windows"));
  assert.ok(result.android.blockers.every(item=>item.platform==="android"));
  assert.equal(result.android.blockers.some(item=>item.code==="offline_sync_not_accepted"),true);
});
