import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Windows shell exposes offline import and startup journal review",async()=>{
  const shell=await readFile(new URL("../desktop/shell.cjs",import.meta.url),"utf8");
  const build=await readFile(new URL("../desktop/main-release-build.cjs",import.meta.url),"utf8");
  assert.match(shell,/Import Offline Update/);
  assert.match(shell,/stageOfflineUpdatePackage/);
  assert.match(shell,/createUpdateRecoveryJournal/);
  assert.match(shell,/update-recovery-journal-observed/);
  assert.match(build,/update-recovery-journal\.mjs/);
  assert.match(build,/offline-update-package\.mjs/);
  assert.match(build,/production-update-lifecycle\.mjs/);
});

test("GitHub Actions builds private Universal ARM validation APK without production secrets",async()=>{
  const workflow=await readFile(new URL("../../.github/workflows/native-packages.yml",import.meta.url),"utf8");
  const review=workflow.slice(workflow.indexOf("android-review:"),workflow.length);
  assert.match(workflow,/android-review/);
  assert.match(workflow,/CORNHILL-Android-ARM-PRIVATE-REVIEW/);
  assert.match(workflow,/aarch64-linux-android,armv7-linux-androideabi/);
  assert.match(workflow,/ug\.co\.cornhill\.school\.validation/);
  assert.match(workflow,/retention-days: 7/);
  assert.doesNotMatch(review,/ANDROID_KEYSTORE_BASE64|WINDOWS_CERTIFICATE/);
  assert.match(review,/prepare-validation-profile\.mjs/);
  assert.match(review,/stage-validation-keystore\.mjs/);
  assert.match(review,/tauri\.validation\.conf\.json/);
  assert.match(review,/phase-ab-validation/);
});
