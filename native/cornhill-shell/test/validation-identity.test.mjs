import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureValidationIdentity } from "../scripts/configure-validation-identity.mjs";

test("validation identity is isolated and preserves product configuration", async t => {
  const root = await mkdtemp(join(tmpdir(), "chs-validation-identity-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = join(root, "tauri.conf.json");
  const original = {
    productName: "CHS-SOFTWARE-001",
    identifier: "ug.co.cornhill.school",
    version: "1.0.0",
    bundle: { android: { minSdkVersion: 24 } }
  };
  await writeFile(configPath, JSON.stringify(original), "utf8");

  assert.equal(await configureValidationIdentity(configPath), "ug.co.cornhill.school.validation");
  const configured = JSON.parse(await readFile(configPath, "utf8"));
  assert.equal(configured.identifier, "ug.co.cornhill.school.validation");
  assert.equal(configured.productName, original.productName);
  assert.equal(configured.version, original.version);
  assert.deepEqual(configured.bundle, original.bundle);
  assert.equal(await configureValidationIdentity(configPath), "ug.co.cornhill.school.validation");
});

test("validation identity refuses an unknown app identity", async t => {
  const root = await mkdtemp(join(tmpdir(), "chs-validation-identity-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = join(root, "tauri.conf.json");
  await writeFile(configPath, JSON.stringify({
    productName: "CHS-SOFTWARE-001",
    identifier: "unexpected.application"
  }), "utf8");

  await assert.rejects(configureValidationIdentity(configPath), /identity did not match/);
});
