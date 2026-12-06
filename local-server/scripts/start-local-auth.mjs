import { createLocalAuthRuntime } from "../src/security/auth-runtime.mjs";
import { createCornhillHttpsServer } from "../src/https-server.mjs";
import { verifyTestInstallTarget } from "../src/db/test-install-target.mjs";
import { assertLocalAppTarget, assertMainDesktopStartup } from "../src/db/local-app-target.mjs";
import { resolveSyntheticTestFinanceWrites } from "../src/security/synthetic-test-finance-policy.mjs";

const host = process.env.CORNHILL_LOCAL_HOST ?? "127.0.0.1";
const port = Number(process.env.CORNHILL_LOCAL_PORT ?? "4174");
const keyPath = process.env.CORNHILL_TLS_KEY_PATH;
const certPath = process.env.CORNHILL_TLS_CERT_PATH;
const pfxPath = process.env.CORNHILL_TLS_PFX_PATH;
const pfxPassphrase = process.env.CORNHILL_TLS_PFX_PASSWORD;

let runtime;
let server;
let testDatabaseIdentityVerified = false;
let financeRuntimeTargetVerified = false;

async function start() {
  if (process.argv.includes("--desktop-main-startup")) assertMainDesktopStartup();
  else assertLocalAppTarget();
  const testInstallation = process.env.CORNHILL_TEST_INSTALLATION === "true";
  const rawFinanceOptIn = process.env.CORNHILL_TEST_FINANCE_WRITES;
  if (rawFinanceOptIn !== undefined && rawFinanceOptIn !== "true" && rawFinanceOptIn !== "false") {
    throw new TypeError("CORNHILL_TEST_FINANCE_WRITES must be true or false.");
  }
  const explicitOptIn = rawFinanceOptIn === "true";
  if (explicitOptIn && !testInstallation) {
    throw new Error("Synthetic Finance writes are available only in the isolated CORNHILL TEST installation.");
  }
  if (testInstallation) {
    const verification = await verifyTestInstallTarget();
    testDatabaseIdentityVerified = true;
    financeRuntimeTargetVerified = verification.financeRuntimeTargetVerified === true;
  }
  runtime = await createLocalAuthRuntime({
    testInstallation, testDatabaseIdentityVerified
  });
  const financeSyntheticWriteTestMode = resolveSyntheticTestFinanceWrites({
    testInstallation,
    explicitOptIn,
    testDatabaseIdentityVerified,
    financeRuntimeTargetVerified,
    financeApiEnabled: runtime.financeEnabled
  });
  server = await createCornhillHttpsServer({
    authHandler: runtime.authHandler,
    financeApiEnabled: runtime.financeEnabled,
    testInstallation,
    financeSyntheticWriteTestMode,
    testDatabaseIdentityVerified,
    expectedOrigin: process.env.CORNHILL_LOCAL_ORIGIN,
    keyPath,
    certPath,
    pfxPath,
    pfxPassphrase,
    host,
    port,
    fullSchoolEvidence: runtime.fullSchoolEvidence
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  console.log("CORNHILL local HTTPS service is listening at " + process.env.CORNHILL_LOCAL_ORIGIN);
  console.log("Bursar finance API enabled: " + (runtime.financeEnabled ? "yes" : "no"));
  if (financeSyntheticWriteTestMode) console.log("Synthetic Finance writes enabled for the verified isolated TEST database only.");
  console.log("Private financial evidence API enabled: " + (runtime.evidenceEnabled ? "yes" : "no"));
  console.log("V116 supervised local academic submission: " + (runtime.offlineAcademicLocalPilot ? "ENABLED" : "DISABLED"));
  console.log("Loopback-only. No LAN clients are accepted by this listener.");
  console.log("Press Ctrl+C to stop.");
}

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    if (server?.listening) {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  } finally {
    if (runtime) await runtime.close();
  }
}

process.once("SIGINT", () => { void stop().finally(() => process.exit(0)); });
process.once("SIGTERM", () => { void stop().finally(() => process.exit(0)); });

start().catch(async error => {
  console.error("CORNHILL local authentication API did not start:", error.message);
  try {
    if (server?.listening) {
      await new Promise(resolve => server.close(() => resolve()));
    }
  } finally {
    if (runtime) await runtime.close();
  }
  process.exitCode = 1;
});
