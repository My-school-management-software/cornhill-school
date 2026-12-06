import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { readFile, realpath, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

export const postgres17Bin = "C:\\Program Files\\PostgreSQL\\17\\bin";
const shell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(PG|CORNHILL_|NODE_OPTIONS$|NODE_PATH$)/i.test(key)));
const verifier = fileURLToPath(new URL("./verify-isolated-transfer-finance.mjs", import.meta.url));
const checks = new Map([
  ["workflows", ["--restoration-only"]],
  ["services", ["--services-only"]],
  ["materials-release", ["--services-only", "--materials-release-rehearsal"]],
  ["transfer", []],
  ["restore", ["--backup-only"]],
  ["sync", ["--phase-a-only", "--phase-c-external-origin"]],
  ["sync-portable", ["--phase-a-only", "--phase-c-external-origin", "--portable-sync-verification"]],
  ["electron45", ["--phase-a-only", "--portable-sync-verification", "--phase-ab-desktop-smoke", "--phase-ab-desktop",
    fileURLToPath(new URL("../release/final-electron-45-validation/win-unpacked/CORNHILL%20Validation.exe", import.meta.url))]],
  ["critical-electron45", ["--phase-a-only", "--phase-ab-desktop-smoke", "--phase-ab-desktop",
    fileURLToPath(new URL("../release/critical-electron-45-validation/win-unpacked/CORNHILL%20Validation.exe", import.meta.url))]]
]);

function pg(name, args, options = {}) {
  return execFileSync(join(postgres17Bin, name + ".exe"), args, {
    env, windowsHide: true, encoding: "utf8", timeout: 90_000, stdio: ["ignore", "pipe", "pipe"], ...options
  });
}

export function createPrivateDirectory(path) {
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "$p = $env:CHS_REGRESSION_PRIVATE_PATH",
    "if (Test-Path -LiteralPath $p) { exit 1 }",
    "$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User",
    "$acl = [Security.AccessControl.DirectorySecurity]::new()",
    "$acl.SetOwner($sid)",
    "$acl.SetAccessRuleProtection($true,$false)",
    "$rule = [Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')",
    "$acl.AddAccessRule($rule)",
    "[void][IO.Directory]::CreateDirectory($p,$acl)",
    "$verified = [IO.Directory]::GetAccessControl($p)",
    "$rules = @($verified.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))",
    "if (!$verified.AreAccessRulesProtected -or $verified.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid.Value -or $rules[0].AccessControlType -ne 'Allow') { exit 1 }"
  ].join("\n");
  const encoded = Buffer.from(command, "utf16le").toString("base64");
  execFileSync(shell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
    env: { ...env, CHS_REGRESSION_PRIVATE_PATH: path }, stdio: "ignore", windowsHide: true, timeout: 15_000
  });
}

async function availablePort(name) {
  const first = 55801 + (name === "main-recovery" ? checks.size : [...checks.keys()].indexOf(name)) * 12;
  for (let port = first; port < first + 12; port++) {
    const probe = createServer();
    const available = await new Promise(done => {
      probe.once("error", () => done(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => done(true)));
    });
    if (available) return port;
  }
  throw new Error("No free isolated port.");
}

export async function withPrivatePostgres(name, operation, { removeScratch = false } = {}) {
  const id = randomUUID().replaceAll("-", "");
  // TLS material must remain outside the candidate's source directory.
  const directory = join(await realpath(tmpdir()), "cornhill-rehearsal-" + id);
  let server, passwordFile, data, completed, verifiedPid, operationError, ownsDirectory = false;
  let stage = "owner-only directory";
  try {
    createPrivateDirectory(directory);
    ownsDirectory = true;
    stage = "disposable loopback port selection";
    const root = await realpath(directory);
    data = join(root, "data");
    const port = await availablePort(name);
    stage = "disposable PostgreSQL bootstrap credentials";
    const password = randomBytes(45).toString("base64url");
    passwordFile = join(root, "bootstrap-password");
    await writeFile(passwordFile, password, { flag: "wx" });
    stage = "disposable initdb";
    pg("initdb", ["-D", data, "-U", "postgres", "-A", "scram-sha-256", "--pwfile=" + passwordFile, "--encoding=UTF8", "--no-locale"]);
    await unlink(passwordFile);
    passwordFile = null;
    stage = "start and wait for disposable PostgreSQL";
    const log = openSync(join(root, "postgres.log"), "wx");
    try {
      server = spawn(join(postgres17Bin, "postgres.exe"), ["-D", data, "-h", "127.0.0.1", "-p", String(port)],
        { env, windowsHide: true, stdio: ["ignore", log, log] });
    } finally { closeSync(log); }
    let spawnFailed = false;
    server.once("error", () => { spawnFailed = true; });
    completed = new Promise(done => server.once("close", done));
    let ready = false;
    for (let attempt = 0; attempt < 25 && !spawnFailed && server.exitCode === null; attempt++) {
      try {
        pg("pg_isready", ["-h", "127.0.0.1", "-p", String(port), "-d", "postgres", "-U", "postgres", "-q"], { timeout: 3000 });
        ready = true;
        break;
      } catch { await delay(250); }
    }
    assert.ok(ready);
    stage = "disposable PostgreSQL ownership and identity";
    const marker = await readFile(join(data, "postmaster.pid"), "utf8");
    assert.equal(Number(marker.split(/\r?\n/, 1)[0]), server.pid);
    verifiedPid = server.pid;
    const systemId = /^Database system identifier:\s*([0-9]+)\s*$/m.exec(pg("pg_controldata", [data]))?.[1];
    assert.ok(systemId);
    stage = "isolated " + name + " verification";
    const isolated = {
      ...env, CORNHILL_DB_HOST: "127.0.0.1", CORNHILL_DB_PORT: String(port),
      CORNHILL_DB_TARGET: "isolated-test", CORNHILL_DB_NAME: "cornhill_isolated_test_" + id,
      CORNHILL_DB_ADMIN_USER: "postgres", CORNHILL_DB_ADMIN_PASSWORD: password,
      CORNHILL_DB_ISOLATED_SYSTEM_IDENTIFIER: systemId, CORNHILL_DB_ISOLATED_SERVER_PORT: String(port),
      CORNHILL_DB_ISOLATED_DATA_DIRECTORY: data, CORNHILL_ALLOW_ISOLATED_TEST_MIGRATIONS: "true",
      ...(name === "restore" ? { CORNHILL_VERIFY_MAIN_ARCHIVE_PATH: "true" } : {})
    };
    return await operation({ root, isolated, pg });
  } catch (error) {
    const failure = new Error("Recovery stopped during " + stage + ".", { cause: error });
    failure.stage = error?.stage ?? stage;
    operationError = failure;
    throw failure;
  } finally {
    if (passwordFile) await unlink(passwordFile).catch(() => {});
    if (server?.pid) {
      try {
        if (server.exitCode === null) {
          const marker = await readFile(join(data, "postmaster.pid"), "utf8");
          assert.equal(Number(marker.split(/\r?\n/, 1)[0]), verifiedPid);
          pg("pg_ctl", ["-D", data, "-m", "fast", "-w", "-t", "15", "stop"], { timeout: 20_000 });
        }
        const status = await Promise.race([completed, delay(5000, null, { ref: false })]);
        assert.equal(status, 0);
        const control = pg("pg_controldata", [data]);
        assert.match(control, /^Database cluster state:\s+shut down\s*$/m);
      } catch (cause) {
        if (server.exitCode === null) server.kill();
        const exited = await Promise.race([completed.then(() => true), delay(5000, false, { ref: false })]);
        if (exited && removeScratch && ownsDirectory) {
          try { await removePrivateScratch(directory); } catch { /* Report unverified shutdown and cleanup together. */ }
        }
        const error = new Error("Disposable PostgreSQL did not confirm a clean shutdown.", { cause });
        error.stage = "confirm clean shutdown of disposable PostgreSQL";
        error.operationError = operationError;
        error.cleanup = "unconfirmed";
        throw error;
      }
    }
    if (removeScratch && ownsDirectory) {
      try { await removePrivateScratch(directory); } catch (cause) {
        const error = new Error("Private scratch cleanup failed.", { cause });
        error.stage = "remove the private disposable cluster files";
        error.operationError = operationError;
        error.cleanup = "unconfirmed";
        throw error;
      }
    }
    if (operationError && removeScratch) operationError.cleanup = server?.pid ? "verified" : "cluster not started";
    if (!removeScratch && ownsDirectory) console.log("Private synthetic evidence directory: " + directory);
  }
}

async function removePrivateScratch(directory) {
  const { lstat, rm } = await import("node:fs/promises");
  const canonical = await realpath(directory);
  if (canonical.toLowerCase() !== directory.toLowerCase() ||
      !(await lstat(directory)).isDirectory()) throw Error("Private scratch directory identity changed.");
  await rm(directory, { recursive: true, maxRetries: 3, retryDelay: 250 });
}

async function runCheck(name, flags) {
  await withPrivatePostgres(name, async ({ root, isolated }) => {
    const out = openSync(join(root, name + ".log"), "wx");
    let child;
    try {
      child = spawn(process.execPath, [verifier, ...flags],
        { env: isolated, windowsHide: true, stdio: ["ignore", out, out], timeout: name==="restore"?420_000:180_000 });
    } finally { closeSync(out); }
    child.on("error", () => {});
    const code = await new Promise(done => child.once("close", done));
    const result = await readFile(join(root, name + ".log"), "utf8");
    console.log(result.trim());
    process.exitCode = code === 0 ? 0 : 1;
  });
}

const name = process.argv[2];
const main = process.argv[1] &&
  fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase();
if (main && (process.platform !== "win32" || process.argv.length !== 3 || !checks.has(name) ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" || process.env.NODE_OPTIONS || process.env.NODE_PATH)) {
  console.error("Choose one fresh Windows synthetic check: " + [...checks.keys()].join(", ") + ".");
  process.exitCode = 1;
} else if (main) {
  await runCheck(name, checks.get(name)).catch(error => {
    console.error("Synthetic regression stopped during " + (error.stage ?? "private scratch cleanup") + ".");
    process.exitCode = 1;
  });
}
