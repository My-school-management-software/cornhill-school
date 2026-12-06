import { createServer as createHttpsServer } from "node:https";
import { createSecureContext } from "node:tls";
import { X509Certificate } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import validationOrigin from '../desktop/validation-origin.cjs';
import { getFullSchoolReadiness } from "./full-school-readiness.mjs";
import { logFinanceFailure } from "./security/finance-diagnostics.mjs";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = resolve(MODULE_DIR, "../..");
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const SECURITY_HEADERS = Object.freeze({
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), display-capture=()",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "Strict-Transport-Security": "max-age=86400"
});

function assertLoopbackHost(host) {
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new TypeError("Local authentication HTTPS server must bind to loopback only.");
  }
}

function assertPort(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new TypeError("Local authentication HTTPS port must be between 1024 and 65535.");
  }
}

function assertHandler(handler) {
  if (typeof handler !== "function") {
    throw new TypeError("An HTTPS authentication route handler is required.");
  }
}

function assertOutsideRepository(filePath, label) {
  if (typeof filePath !== "string" || filePath.length === 0 || !isAbsolute(filePath)) {
    throw new TypeError(label + " must be an absolute path.");
  }
  const target = resolve(filePath);
  const relativePath = relative(REPOSITORY_ROOT, target);
  const insideRepository = relativePath === "" ||
    (!relativePath.startsWith(".." + sep) && relativePath !== ".." && !isAbsolute(relativePath));
  if (insideRepository) {
    throw new TypeError(label + " must be stored outside the source repository.");
  }
}

async function readTlsMaterial({ keyPath, certPath, pfxPath, pfxPassphrase, expectedHostname, exactHostname }) {
  assertOutsideRepository(certPath, "TLS certificate");
  const actualCertPath = await realpath(certPath);
  assertOutsideRepository(actualCertPath, "TLS certificate");
  const cert = await readFile(actualCertPath);
  const x509 = new X509Certificate(cert);
  const hostname = exactHostname ? x509.checkHost(expectedHostname, { subject: 'never', wildcards: false }) :
    x509.checkHost(expectedHostname);
  if (!hostname) {
    throw new Error("TLS certificate does not match the configured local HTTPS hostname.");
  }
  const now = Date.now();
  if (Date.parse(x509.validFrom) > now || Date.parse(x509.validTo) <= now) {
    throw new Error("TLS certificate is not currently valid.");
  }

  if (pfxPath) {
    assertOutsideRepository(pfxPath, "TLS PFX bundle");
    if (typeof pfxPassphrase !== "string" || pfxPassphrase.length < 12) {
      throw new TypeError("TLS PFX passphrase must contain at least 12 characters.");
    }
    const actualPfxPath = await realpath(pfxPath);
    assertOutsideRepository(actualPfxPath, "TLS PFX bundle");
    const pfxStats = await stat(actualPfxPath);
    const pfx = await readFile(actualPfxPath);
    if (process.platform !== "win32" && (pfxStats.mode & 0o077) !== 0) {
      throw new Error("TLS PFX file permissions are too broad.");
    }
    createSecureContext({ pfx, passphrase: pfxPassphrase, minVersion: "TLSv1.2", maxVersion: "TLSv1.3" });
    return { pfx, passphrase: pfxPassphrase };
  }

  assertOutsideRepository(keyPath, "TLS private key");
  const actualKeyPath = await realpath(keyPath);
  assertOutsideRepository(actualKeyPath, "TLS private key");
  const keyStats = await stat(actualKeyPath);
  const key = await readFile(actualKeyPath);
  if (process.platform !== "win32" && (keyStats.mode & 0o077) !== 0) {
    throw new Error("TLS private key file permissions are too broad.");
  }
  createSecureContext({ key, cert, minVersion: "TLSv1.2", maxVersion: "TLSv1.3" });
  return { key, cert };
}

function sendJson(response, statusCode, payload, method = "GET") {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length
  });
  response.end(method === "HEAD" ? undefined : body);
}

const PUBLIC_ASSETS = new Map([
  ["/validation-android.js", { file: new URL("../public/validation-android.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/validation-device.js", { file: new URL("../public/validation-device.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/pilot-status.js", { file: new URL("../public/pilot-status.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/validation-device.css", { file: new URL("../public/validation-device.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/", { file: new URL("../public/app.html", import.meta.url), type: "text/html; charset=utf-8" }],
  // CORNHILL V109: dedicated Fee Collection page using the existing protected payment and receipt workflow.
  ["/fee-collection", { file: new URL("../public/bursar.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/bursar", { file: new URL("../public/bursar.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/bursar.html", { file: new URL("../public/bursar.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/bursar.js", { file: new URL("../public/bursar.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/finance-receipt-format.mjs", { file: new URL("../public/finance-receipt-format.mjs", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/latest-request-guard.mjs", { file: new URL("../public/latest-request-guard.mjs", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/bursar.css", { file: new URL("../public/bursar.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/app", { file: new URL("../public/app.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/app.html", { file: new URL("../public/app.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/app.js", { file: new URL("../public/app.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/termly-projection.mjs", { file: new URL("../public/termly-projection.mjs", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/app.css", { file: new URL("../public/app.css", import.meta.url), type: "text/css; charset=utf-8" }],
  // These public paths let installed profiles load the corrected shell even
  // while an older cache-first service worker is still controlling the page.
  ["/staff-entry.js", { file: new URL("../public/app.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/staff-entry.css", { file: new URL("../public/app.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/cornhill-school-badge.png", { file: new URL("../public/cornhill-school-badge.png", import.meta.url), type: "image/png" }],
  ["/cornhill.webmanifest", { file: new URL("../public/cornhill.webmanifest", import.meta.url), type: "application/manifest+json; charset=utf-8" }],
  ["/cornhill-school-pwa-192.svg", { file: new URL("../public/cornhill-school-pwa-192.svg", import.meta.url), type: "image/svg+xml" }],
  ["/cornhill-school-pwa-512.svg", { file: new URL("../public/cornhill-school-pwa-512.svg", import.meta.url), type: "image/svg+xml" }],
  ["/workspace-nav.css", { file: new URL("../public/workspace-nav.css", import.meta.url), type: "text/css; charset=utf-8" }],
  // Read-only public system acceptance page: never exposes private learner/Finance data.
  ["/status", { file: new URL("../public/status.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/status.html", { file: new URL("../public/status.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/status.css", { file: new URL("../public/status.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/status.js", { file: new URL("../public/status.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/sw.js", { file: new URL("../public/sw.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/offline-status.js", { file: new URL("../public/offline-status.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/offline-status.css", { file: new URL("../public/offline-status.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/workspace-navigation.js", { file: new URL("../public/offline-status.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/workspace-navigation.css", { file: new URL("../public/offline-status.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/school", { file: new URL("../public/school.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/school-requirements", { file: new URL("../public/school-requirements.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/school-requirements.js", { file: new URL("../public/school-requirements.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/school-requirements.css", { file: new URL("../public/school-requirements.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/school.html", { file: new URL("../public/school.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/school.js", { file: new URL("../public/school.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/school-office.js", { file: new URL("../public/school.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/school.css", { file: new URL("../public/school.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/academics", { file: new URL("../public/academics.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/academics.html", { file: new URL("../public/academics.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/academics.js", { file: new URL("../public/academics.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/cornhill-academic-coverage.js", { file: new URL("../public/cornhill-academic-coverage.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/cornhill-lifecycle-planner.js", { file: new URL("../public/cornhill-lifecycle-planner.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/academics.css", { file: new URL("../public/academics.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/bursar-invitation", { file: new URL("../public/bursar-invitation.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/bursar-invitation.js", { file: new URL("../public/bursar-invitation.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/leadership", { file: new URL("../public/leadership.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/leadership.html", { file: new URL("../public/leadership.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/leadership.js", { file: new URL("../public/leadership.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/leadership.css", { file: new URL("../public/leadership.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/staff-operations", { file: new URL("../public/staff-operations.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/staff-operations.html", { file: new URL("../public/staff-operations.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/staff-operations.js", { file: new URL("../public/staff-operations.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/staff-operations.css", { file: new URL("../public/staff-operations.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/attendance-import", { file: new URL("../public/attendance-import.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/attendance-import.html", { file: new URL("../public/attendance-import.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/attendance-import.js", { file: new URL("../public/attendance-import.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/attendance-import.css", { file: new URL("../public/attendance-import.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/guardian", { file: new URL("../public/guardian.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/guardian.html", { file: new URL("../public/guardian.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/guardian.js", { file: new URL("../public/guardian.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/guardian.css", { file: new URL("../public/guardian.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/admissions-office", { file: new URL("../public/admissions-office.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/admissions-office.html", { file: new URL("../public/admissions-office.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/admissions-office.js", { file: new URL("../public/admissions-office.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/admissions-office.css", { file: new URL("../public/admissions-office.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/admissions", { file: new URL("../public/parent-admissions.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/admissions.html", { file: new URL("../public/parent-admissions.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/parent-admissions.js", { file: new URL("../public/parent-admissions.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/records", { file: new URL("../public/records-centre.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/records.html", { file: new URL("../public/records-centre.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/records-centre.js", { file: new URL("../public/records-centre.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/school-services", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/school-services.html", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/school-calendar", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/school-communications", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/school-communications.html", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/notifications", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/notifications.html", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/inventory", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/learning-resources", { file: new URL("../public/school-services.html", import.meta.url), type: "text/html; charset=utf-8" }],
  ["/school-services.js", { file: new URL("../public/school-services.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/vicconnect.js", { file: new URL("../public/vicconnect.js", import.meta.url), type: "text/javascript; charset=utf-8" }],
  ["/school-services.css", { file: new URL("../public/school-services.css", import.meta.url), type: "text/css; charset=utf-8" }],
  ["/original-workflows.css", { file: new URL("../public/original-workflows.css", import.meta.url), type: "text/css; charset=utf-8" }]
]);

const STATIC_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
  "img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; " +
  "form-action 'self'; frame-ancestors 'none'";

async function servePublicAsset(request, response, path) {
  const asset = PUBLIC_ASSETS.get(path);
  if (!asset) return false;
  const method = String(request.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    response.writeHead(405, { ...SECURITY_HEADERS, Allow: "GET, HEAD", "Content-Length": 0 });
    response.end();
    return true;
  }
  const body = await readFile(asset.file);
  const vicPage = path === "/school-communications" || path === "/school-communications.html";
  response.writeHead(200, {
    ...SECURITY_HEADERS,
    "Permissions-Policy": vicPage
      ? "camera=(self), microphone=(self), geolocation=(), payment=(), display-capture=()"
      : SECURITY_HEADERS["Permissions-Policy"],
    "Content-Security-Policy": STATIC_CONTENT_SECURITY_POLICY + (vicPage ? "; media-src 'self'" : ""),
    "Content-Type": asset.type,
    "Content-Length": body.length
  });
  response.end(method === "HEAD" ? undefined : body);
  return true;
}

export async function createCornhillHttpsServer({
  authHandler,
  expectedOrigin,
  keyPath,
  certPath,
  pfxPath,
  pfxPassphrase,
  host = "127.0.0.1",
  port = 4174,
  financeApiEnabled = false,
  testInstallation = false,
  financeSyntheticWriteTestMode = false,
  testDatabaseIdentityVerified = false,
  validationRunId,
  externalValidationOrigin,
  pilotEndsAt,
  checkAuthority,
  fullSchoolEvidence
} = {}) {
  const validation = validationRunId !== undefined;
  if (validation && (!testInstallation || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(validationRunId) ||
      port < 49152 || financeSyntheticWriteTestMode)) throw new Error("Validation requires a unique high loopback port and read-only Finance.");
  assertHandler(authHandler);
  assertLoopbackHost(host);
  assertPort(port);

  let origin;
  try {
    origin = new URL(expectedOrigin);
  } catch {
    throw new TypeError("Expected local HTTPS origin must be a valid HTTPS URL.");
  }
  if (origin.protocol !== "https:" || origin.origin !== expectedOrigin ||
      origin.username || origin.password || origin.pathname !== "/" ||
      origin.search || origin.hash) {
    throw new TypeError("Expected local HTTPS origin must be an exact HTTPS origin.");
  }

  if (typeof testInstallation !== "boolean" || typeof financeSyntheticWriteTestMode !== "boolean" ||
      typeof testDatabaseIdentityVerified !== "boolean") {
    throw new TypeError("TEST installation and database evidence must be explicit booleans.");
  }
  if (port === 4177 && !testInstallation) {
    throw new Error("Port 4177 is reserved for the isolated CORNHILL TEST service.");
  }
  const external = externalValidationOrigin !== undefined;
  if (external && (!validation || externalValidationOrigin !== expectedOrigin ||
      !validationOrigin.isSyntheticExternalOrigin(externalValidationOrigin))) {
    throw new Error('External HTTPS requires a separate synthetic validation authority.');
  }
  if (pilotEndsAt !== undefined && (!external || typeof pilotEndsAt !== "function"))
    throw new Error("A pilot deadline requires an isolated external authority.");
  const wrongTestOrigin = validation ? !external && expectedOrigin !== `https://localhost:${port}` :
    port !== 4177 || expectedOrigin !== "https://localhost:4177";
  if (testInstallation && (host !== "127.0.0.1" || wrongTestOrigin || testDatabaseIdentityVerified !== true)) {
    throw new Error("CORNHILL TEST must use its verified isolated database and exact loopback HTTPS origin.");
  }
  const syntheticFinanceWritesEnabled = testInstallation && financeSyntheticWriteTestMode &&
    testDatabaseIdentityVerified && financeApiEnabled === true;
  if (financeSyntheticWriteTestMode && !syntheticFinanceWritesEnabled) {
    throw new Error("Synthetic Finance writes require the verified isolated CORNHILL TEST database and Finance API.");
  }
  const financeReadOnlyTestMode = testInstallation && !syntheticFinanceWritesEnabled;

  const tls = await readTlsMaterial({
    keyPath,
    certPath,
    pfxPath,
    pfxPassphrase,
    expectedHostname: origin.hostname,
    exactHostname: external
  });

  const server = createHttpsServer({
    ...tls,
    minVersion: "TLSv1.2",
    maxVersion: "TLSv1.3",
    requestCert: false,
    rejectUnauthorized: true
  }, (request, response) => {
    // Apply this browser capability policy centrally so every API handler inherits it.
    response.setHeader("Permissions-Policy", SECURITY_HEADERS["Permissions-Policy"]);
    const path = new URL(request.url ?? "/", expectedOrigin).pathname;
    void (async () => {
      const method = String(request.method ?? "GET").toUpperCase();

      if (request.headers.host !== origin.host || (external && request.socket.remoteAddress !== '127.0.0.1')) {
        sendJson(response, 421, { error: "Request host is not authorised." }, method);
        return;
      }

      const end = pilotEndsAt?.();
      const now = Date.now();
      if (end !== undefined && now >= end) {
        sendJson(response, 404, { code: "PILOT_EXPIRED" }, method);
        return;
      }
      if (pilotEndsAt && end === undefined && path !== "/api/v1/health") {
        sendJson(response, 503, { code: "PILOT_STARTING" }, method);
        return;
      }
      if (checkAuthority && !(await checkAuthority())) {
        sendJson(response, 503, { code: "AUTHORITY_FENCED" }, method);
        return;
      }

      if (path === "/api/v1/readiness") {
        if (method !== "GET" && method !== "HEAD") {
          response.writeHead(405, { ...SECURITY_HEADERS, Allow: "GET, HEAD", "Content-Length": 0 });
          response.end();
          return;
        }
        sendJson(response, 200, getFullSchoolReadiness(fullSchoolEvidence), method);
        return;
      }
      if (path === "/api/v1/health") {
        if (method !== "GET" && method !== "HEAD") {
          response.writeHead(405, { ...SECURITY_HEADERS, Allow: "GET, HEAD", "Content-Length": 0 });
          response.end();
          return;
        }
        sendJson(response, 200, {
          status: "ok",
          service: "cornhill-local-api",
          transport: "https",
          bind: "loopback-only",
          financeApiEnabled: financeApiEnabled === true,
          testInstallationMode: testInstallation,
          financeReadOnlyTestMode,
          financeSyntheticWriteTestMode: syntheticFinanceWritesEnabled,
          testDatabaseIdentityVerified: testDatabaseIdentityVerified === true,
          ...(validation ? { validationRunId, productionSyncEnabled: false } : {}),
          ...(pilotEndsAt ? { pilotEndsAt: end ?? null, pilotRemainingMs: end === undefined ? null : end - now } : {}),
          fullSchoolManagementEnabled: getFullSchoolReadiness(fullSchoolEvidence).enabled,
          fullSchoolReadiness: getFullSchoolReadiness(fullSchoolEvidence).status
        }, method);
        return;
      }

      if (request.headers.cookie?.includes("__Host-cornhill_session=") &&
          PUBLIC_ASSETS.get(path)?.type.startsWith("text/html") && await authHandler(request,response)) return;
      if (await servePublicAsset(request, response, path)) return;

      // Test installations must not be able to post real financial operations,
      // even if a page is manipulated or a caller bypasses the UI controls.
      if (financeReadOnlyTestMode === true && path.startsWith("/api/v1/finance/") &&
          !["GET", "HEAD", "OPTIONS"].includes(method)) {
        sendJson(response, 423, { error: "Finance changes are disabled in the CORNHILL TEST installation." }, method);
        return;
      }

      const handled = await authHandler(request, response);
      if (handled) return;
      sendJson(response, 404, { error: "Local API route not found." }, method);
    })().catch(error => {
      if (path.startsWith("/api/v1/finance/")) {
        logFinanceFailure("http.route_dispatch", error);
      }
      if (response.headersSent) {
        response.destroy();
      } else {
        sendJson(response, 503, { error: "Local API service is temporarily unavailable." });
      }
    });
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.timeout = 30_000;
  server.maxHeadersCount = 50;
  return server;
}
