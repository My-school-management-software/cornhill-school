import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import {
  assertCompleteTestMigrationLedger,
  assertInstalledTestMigrationApproval,
  assertTestDatabaseIdentity,
  assertTestInstallConfiguration,
  assertTestMigration140Plan,
  loadCurrentTestMigrationDefinitions
} from "../src/db/test-install-target.mjs";
import { migrationChecksum } from "../src/db/migrations.mjs";

const target = {
  database: "cornhill_isolated_test_0123456789abcdef0123456789abcdef",
  serverPort: 54329,
  systemIdentifier: "7483921045823049182",
  dataDirectory: process.platform === "win32" ? "C:\\temp\\cornhill-pg17-test" : "/tmp/cornhill-pg17-test"
};
const isolatedEnvironment = {
  CORNHILL_TEST_INSTALLATION: "true",
  CORNHILL_DB_TARGET: "isolated-test",
  CORNHILL_DB_HOST: "127.0.0.1",
  CORNHILL_DB_PORT: "54329",
  CORNHILL_DB_NAME: target.database,
  CORNHILL_DB_ADMIN_USER: "postgres",
  CORNHILL_DB_ADMIN_PASSWORD: "synthetic-test-only-password-long-enough",
  CORNHILL_DB_ISOLATED_SYSTEM_IDENTIFIER: target.systemIdentifier,
  CORNHILL_DB_ISOLATED_SERVER_PORT: "54329",
  CORNHILL_DB_ISOLATED_DATA_DIRECTORY: target.dataDirectory
};

test("TEST install config requires a dedicated isolated cluster and rejects the working database", () => {
  assert.equal(assertTestInstallConfiguration(isolatedEnvironment).target.database, target.database);
  assert.throws(() => assertTestInstallConfiguration({
    ...isolatedEnvironment,
    CORNHILL_TEST_INSTALLATION: "false"
  }), /explicitly configured isolated-test/);
  assert.throws(() => assertTestInstallConfiguration({
    ...isolatedEnvironment,
    CORNHILL_DB_TARGET: "local-development",
    CORNHILL_DB_NAME: "cornhill_local"
  }), /explicitly configured isolated-test/);
  assert.throws(() => assertTestInstallConfiguration({
    ...isolatedEnvironment,
    CORNHILL_DB_PORT: "5432",
    CORNHILL_DB_ISOLATED_SERVER_PORT: "5432"
  }), /dedicated non-default port/);
});

test("migration 140 preflight accepts only the exact pending file and verified 139-entry ledger", async () => {
  const repositoryDefinitions = await loadCurrentTestMigrationDefinitions();
  const definitions = repositoryDefinitions.filter(file => Number(file.fileName.split("_", 1)[0]) <= 140);
  const ledgerRows = definitions.slice(0, -1).map(file => ({
    migration_name: file.fileName.slice(0, -4), checksum: migrationChecksum(file.sql)
  }));
  assert.equal(assertTestMigration140Plan(ledgerRows, definitions).installedMigrations, 139);
  assert.throws(() => assertTestMigration140Plan(ledgerRows.slice(1), definitions), /not complete/);
  assert.throws(() => assertTestMigration140Plan([{ ...ledgerRows[0], checksum: "0".repeat(64) }, ...ledgerRows.slice(1)], definitions), /ledger mismatch/i);
  const extra = { fileName: "141_unreviewed.sql", sql: "BEGIN; COMMIT;" };
  assert.throws(() => assertTestMigration140Plan(ledgerRows, [...definitions, extra]), /reviewed/);
  assert.throws(() => assertTestMigration140Plan(ledgerRows, repositoryDefinitions), /reviewed/);
  assert.throws(() => assertTestMigration140Plan(ledgerRows, [...definitions.slice(0, -1), {
    ...definitions.at(-1), sql: definitions.at(-1).sql + "\n-- Unexpected change"
  }]), /reviewed/);
});

test("TEST Finance runtime may be enabled only for the exact isolated database target", () => {
  assert.equal(assertTestInstallConfiguration(isolatedEnvironment).financeRuntimeTargetVerified, false);
  const withFinance = {
    ...isolatedEnvironment,
    CORNHILL_DB_FINANCE_RUNTIME_PASSWORD: "f".repeat(40)
  };
  assert.equal(assertTestInstallConfiguration(withFinance).financeRuntimeTargetVerified, true);
  assert.throws(() => assertTestInstallConfiguration({
    ...withFinance,
    CORNHILL_DB_PORT: "54328"
  }), /approved local PostgreSQL port/);
});

test("TEST identity requires the exact database, PostgreSQL cluster, directory, port and major version", () => {
  const actual = {
    database: target.database,
    server_address: "127.0.0.1",
    port: "54329",
    data_directory: target.dataDirectory,
    system_identifier: target.systemIdentifier,
    major_version: 17,
    user_object_count: 7
  };
  assert.equal(assertTestDatabaseIdentity(actual, target), true);
  for (const changed of [
    { database: "cornhill_local" },
    { server_address: "192.168.1.10" },
    { port: "5432" },
    { system_identifier: "1" },
    { data_directory: "C:\\postgres\\production" },
    { major_version: 16 },
    { user_object_count: 0 }
  ]) {
    assert.throws(() => assertTestDatabaseIdentity({ ...actual, ...changed }, target));
  }
});

test("generic migrations cannot update an existing installed TEST database", () => {
  const installed = { port: 54329, user_object_count: 7 };
  assert.throws(() => assertInstalledTestMigrationApproval(installed, false), /approved upgrade procedure/);
  assert.doesNotThrow(() => assertInstalledTestMigrationApproval(installed, true));
  assert.doesNotThrow(() => assertInstalledTestMigrationApproval({ ...installed, user_object_count: 0 }, false));
  assert.doesNotThrow(() => assertInstalledTestMigrationApproval({ ...installed, port: 55801 }, false));
});

test("TEST ledger must exactly match every current migration and checksum", () => {
  const definitions = [
    { fileName: "001_identity.sql", sql: "BEGIN; SELECT 1; COMMIT;" },
    { fileName: "002_school.sql", sql: "BEGIN; SELECT 2; COMMIT;" }
  ];
  const rows = definitions.map(definition => ({
    migration_name: definition.fileName.slice(0, -4),
    checksum: migrationChecksum(definition.sql)
  }));
  assert.equal(assertCompleteTestMigrationLedger(rows, definitions), true);
  assert.throws(() => assertCompleteTestMigrationLedger(rows.slice(0, 1), definitions), /not complete/);
  assert.throws(() => assertCompleteTestMigrationLedger([
    ...rows,
    { migration_name: "003_extra", checksum: "0".repeat(64) }
  ], definitions), /not complete/);
  assert.throws(() => assertCompleteTestMigrationLedger([
    rows[0], { ...rows[1], checksum: "0".repeat(64) }
  ], definitions), /ledger mismatch/);
  assert.throws(() => assertCompleteTestMigrationLedger(rows, [
    definitions[0], { ...definitions[1], fileName: "003_gap.sql" }
  ]), /complete sequence/);
});

test("the complete repository migration sequence passes the isolated-target ledger validator", async () => {
  const directory = new URL("../migrations/", import.meta.url);
  const files = (await readdir(directory)).filter(fileName => fileName.endsWith(".sql")).sort();
  const definitions = await Promise.all(files.map(async fileName => ({
    fileName,
    sql: await readFile(new URL(fileName, directory), "utf8")
  })));
  const rows = definitions.map(definition => ({
    migration_name: definition.fileName.slice(0, -4),
    checksum: migrationChecksum(definition.sql)
  }));
  assert.equal(definitions.length, 143);
  assert.equal(assertCompleteTestMigrationLedger(rows, definitions), true);
});
