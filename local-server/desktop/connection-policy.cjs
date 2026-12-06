'use strict';

const { X509Certificate } = require('node:crypto');
const { isAbsolute, resolve } = require('node:path');
const { readFileSync } = require('node:fs');
const { get } = require('node:https');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { cloudflareAuthority, isSyntheticExternalOrigin, matchesSyntheticRelay } = require('./validation-origin.cjs');
const { APPROVED_ROOT_FINGERPRINT, MAIN_ROOT_FINGERPRINT, verifyPinnedCertificate } = require('./certificate-policy.cjs');

const validationRunId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

const connections = Object.freeze({
  main: Object.freeze({
    name: 'CORNHILL', appId: 'ug.org.cornhill.school', origin: 'https://localhost:4174',
    certificateFile: 'cornhill-main-root.pem', rootFingerprint: MAIN_ROOT_FINGERPRINT
  }),
  test: Object.freeze({
    name: 'CORNHILL TEST', appId: 'ug.org.cornhill.school.test', origin: 'https://localhost:4177',
    certificateFile: 'cornhill-local-root.pem', rootFingerprint: APPROVED_ROOT_FINGERPRINT
  })
});

function getDesktopConnection(mode) {
  if (!Object.hasOwn(connections, mode)) throw new Error('Unknown CORNHILL desktop profile.');
  return connections[mode];
}

function isExpectedServiceHealth(mode, health) {
  if (health?.service !== 'cornhill-local-api' || health.status !== 'ok' ||
      health.transport !== 'https' || health.bind !== 'loopback-only') return false;
  if (mode === 'test') {
    return health.testInstallationMode === true && health.testDatabaseIdentityVerified === true &&
      health.financeReadOnlyTestMode === true && health.financeSyntheticWriteTestMode === false;
  }
  if (mode !== 'main') return false;
  // The existing main service predates the optional TEST health fields.
  return health.financeReadOnlyTestMode === false &&
    [health.testInstallationMode, health.testDatabaseIdentityVerified, health.financeSyntheticWriteTestMode]
      .every(value => value === undefined || value === false);
}

function readDesktopRoot(mode) {
  const connection = getDesktopConnection(mode);
  const data = readFileSync(join(__dirname, 'certs', connection.certificateFile));
  const root = new X509Certificate(data);
  const now = Date.now();
  if (root.fingerprint256 !== connection.rootFingerprint || root.ca !== true ||
      !root.verify(root.publicKey) || !(Date.parse(root.validFrom) <= now && now < Date.parse(root.validTo))) {
    throw Object.assign(new Error('The packaged CORNHILL certificate authority did not match the approved identity.'), {
      code: 'TLS_ROOT_PIN_MISMATCH'
    });
  }
  return data;
}

function probeDesktopHealth(mode, rootData, validation, getRequest = get, timeout = validation?.external ? 14_000 : 3_000) {
  const connection = validation || getDesktopConnection(mode);
  if (!validation && rootData === undefined) rootData = readDesktopRoot(mode);
  return new Promise(resolve => {
    const signal = AbortSignal.timeout(timeout);
    const req = getRequest(connection.origin + '/api/v1/health', {
      ca: rootData, family: validation?.external ? undefined : 4, agent: false, rejectUnauthorized: true, signal
    }, response => {
      const leafData = response.socket.getPeerCertificate()?.raw;
      const protocol = response.socket.getProtocol();
      const authorized = response.socket.authorized;
      const httpStatus = response.statusCode;
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk;
        if (body.length > 4096) req.destroy(Object.assign(new Error('Health response too large.'), { code: 'HEALTH_RESPONSE_INVALID' }));
      });
      response.on('error', () => resolve({ healthy: false, errorCode: 'HEALTH_RESPONSE_INVALID' }));
      response.on('end', () => {
        try {
          const tlsVerified = validation?.external ? authorized === true : validation ?
            validation.acceptCertificate(leafData, 'localhost') :
            verifyPinnedCertificate(leafData, rootData, 'localhost', Date.now(), connection.rootFingerprint);
          if (!tlsVerified) {
            return resolve({ healthy: false, errorCode: 'TLS_UNTRUSTED' });
          }
          if (httpStatus !== 200) return resolve({ healthy: false, httpStatus, errorCode: 'SERVICE_HTTP_STATUS' });
          const health = JSON.parse(body);
          const expectedRun = !validation || (health.productionSyncEnabled === false &&
            (validation.discoverRun === true && connection.origin === cloudflareAuthority ?
              typeof health.validationRunId === 'string' && validationRunId.test(health.validationRunId) :
              health.validationRunId === validation.runId));
          const healthy = isExpectedServiceHealth(validation ? 'test' : mode, health) && expectedRun;
          resolve({
            healthy, httpStatus, errorCode: healthy ? null : 'SERVICE_IDENTITY_INVALID',
            protocol, leafFingerprint: leafData ? new X509Certificate(leafData).fingerprint256 : undefined,
            ...(healthy && validation?.external ? { health } : {})
          });
        } catch {
          resolve({ healthy: false, errorCode: 'HEALTH_RESPONSE_INVALID' });
        }
      });
    });
    req.on('error', error => resolve({
      healthy: false, errorCode: signal.aborted ? 'ETIMEDOUT' : error.code || error.name || 'UNKNOWN'
    }));
  });
}

function isTransientExternalHealth(result) {
  return [502, 503, 504, 520, 521, 522, 523, 524].includes(result.httpStatus) ||
    ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN'].includes(result.errorCode);
}

async function retryExternalHealth(probe, { sleep = delay, now = () => performance.now(), onRetry } = {}) {
  const deadline = now() + 45_000;
  let result;
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    if (attempt > 1 && now() >= deadline) break;
    result = await probe(Math.max(1, Math.floor(Math.min(14_000, deadline - now()))), attempt);
    if (result.healthy || !isTransientExternalHealth(result) || attempt === 12) break;
    const wait = Math.min(4_000, 1_000 * 2 ** (attempt - 1), deadline - now());
    if (wait <= 0) break;
    onRetry?.(result);
    await sleep(wait);
  }
  return result;
}

function readValidationProfile(filename) {
  if (typeof filename !== 'string' || !isAbsolute(filename) || resolve(filename) !== filename ||
      !/[\\/]phase-ab-validation\.json$/i.test(filename)) throw new Error('Select the generated validation profile.');
  const encoded = readFileSync(filename);
  if (encoded.byteLength > 8192) throw new Error('Invalid validation profile.');
  const data = JSON.parse(encoded);
  const { runId, origin, certificate, updates, transport, relayOrigin } = data;
  const url = new URL(origin);
  if (transport !== undefined) {
    if (transport !== 'external-synthetic-v1' || !isSyntheticExternalOrigin(origin) ||
        !validationRunId.test(runId) ||
        certificate !== undefined || updates !== undefined || Object.keys(data).length !== (relayOrigin === undefined ? 3 : 4) ||
        !matchesSyntheticRelay(origin, relayOrigin)) {
      throw new Error('Invalid external synthetic validation profile.');
    }
    return Object.freeze({ name: 'CORNHILL Validation', appId: 'ug.org.cornhill.school.validation',
      origin, runId, external: true, ...(origin===cloudflareAuthority?{requireApprovedStaffDevice:true}:{}), ...(relayOrigin === undefined ? {} : { relayOrigin }) });
  }
  if (!validationRunId.test(runId) ||
      url.origin !== origin || url.protocol !== 'https:' || url.hostname !== 'localhost' || Number(url.port) < 49152 ||
      typeof certificate !== 'string' || !certificate.startsWith('-----BEGIN CERTIFICATE-----')) {
    throw new Error('Invalid isolated validation destination.');
  }
  const root = new X509Certificate(certificate);
  if (!root.checkIssued(root) || !root.verify(root.publicKey)) throw new Error('Invalid validation certificate.');
  function acceptCertificate(data, hostname) {
    if (hostname !== 'localhost') return false;
    try {
      const leaf = new X509Certificate(data);
      const now = Date.now();
      return leaf.fingerprint256 === root.fingerprint256 &&
        leaf.checkHost('localhost', { subject: 'never', wildcards: false }) === 'localhost' &&
        Date.parse(leaf.validFrom) <= now && now < Date.parse(leaf.validTo) &&
        leaf.keyUsage?.includes('1.3.6.1.5.5.7.3.1') === true;
    } catch { return false; }
  }
  if (!acceptCertificate(root.raw, 'localhost')) throw new Error('Invalid validation certificate.');
  return Object.freeze({ name: 'CORNHILL Validation', appId: 'ug.org.cornhill.school.validation', origin,
    certificate, runId, acceptCertificate, ...(updates===undefined?{}:{updates}) });
}

module.exports = {
  getDesktopConnection, isExpectedServiceHealth, readDesktopRoot, probeDesktopHealth,
  isTransientExternalHealth, retryExternalHealth, readValidationProfile
};
