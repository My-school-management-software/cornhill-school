'use strict';

const { X509Certificate } = require('node:crypto');

const APPROVED_ROOT_FINGERPRINT = '48:E9:D3:28:7E:B7:57:CF:76:27:9F:22:24:E8:C0:30:BE:93:94:5F:FB:7F:2D:2A:86:87:85:0B:EE:F5:59:52';
const MAIN_ROOT_FINGERPRINT = 'E5:3B:53:F3:C4:93:49:F9:D4:3E:82:D3:75:AE:D3:6E:22:B8:E8:A1:DA:26:84:56:70:81:B3:E8:B6:F9:1D:A3';
const SERVER_AUTH_OID = '1.3.6.1.5.5.7.3.1';

function verifyPinnedCertificate(certificateData, issuerData, hostname, now = Date.now(), rootFingerprint = APPROVED_ROOT_FINGERPRINT) {
  try {
    if (hostname !== 'localhost' || !certificateData || !issuerData ||
        ![MAIN_ROOT_FINGERPRINT, APPROVED_ROOT_FINGERPRINT].includes(rootFingerprint)) return false;

    const leaf = new X509Certificate(certificateData);
    const root = new X509Certificate(issuerData);
    const leafValid = Date.parse(leaf.validFrom) <= now && now < Date.parse(leaf.validTo);
    const rootValid = Date.parse(root.validFrom) <= now && now < Date.parse(root.validTo);

    return leaf.ca === false && root.ca === true &&
      root.fingerprint256 === rootFingerprint && rootValid &&
      leaf.checkHost('localhost', { subject: 'never', wildcards: false }) === 'localhost' && leafValid &&
      leaf.keyUsage?.includes(SERVER_AUTH_OID) === true &&
      leaf.checkIssued(root) && leaf.verify(root.publicKey) && root.verify(root.publicKey);
  } catch {
    return false;
  }
}

module.exports = { APPROVED_ROOT_FINGERPRINT, MAIN_ROOT_FINGERPRINT, verifyPinnedCertificate };
