import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Windows validation host connects encrypted vault, device connection and SQLite queue",async()=>{
  const host=await readFile(new URL("../desktop/validation-host.mjs",import.meta.url),"utf8");
  const client=await readFile(new URL("../desktop/validation-client.mjs",import.meta.url),"utf8");
  assert.match(host,/createProductionSyncQueue/);
  assert.match(host,/createProductionWriteFreeze/);
  assert.match(host,/queueRepository:queue/);
  assert.match(host,/queue\.close\(\)/);
  assert.match(client,/queueRepository\?\.enqueue/);
  assert.match(client,/queueRepository\?\.markConfirmed/);
  assert.match(client,/queueRepository\?\.markReview/);
});

test("Android review build stages authority, relay and native credential contracts",async()=>{
  const workflow=await readFile(new URL("../../.github/workflows/native-packages.yml",import.meta.url),"utf8");
  const review=workflow.slice(workflow.indexOf("android-review:"));
  assert.match(review,/CORNHILL_VALIDATION_AUTHORITY/);
  assert.match(review,/CORNHILL_VALIDATION_RELAY_ORIGIN/);
  assert.match(review,/prepare-validation-profile\.mjs/);
  assert.match(review,/stage-validation-keystore\.mjs/);
  assert.match(review,/aarch64 --target armv7/);
  assert.doesNotMatch(review,/ANDROID_KEYSTORE_BASE64|ANDROID_KEYSTORE_PASSWORD|ANDROID_KEY_ALIAS/);
});
