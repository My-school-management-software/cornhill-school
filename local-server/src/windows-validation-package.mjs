import { execFile } from "node:child_process";
import { promisify } from "node:util";

export const NSIS_VALIDATION_FORMAT = "nsis-offline-v1";
export const MAX_VALIDATION_PACKAGE_BYTES = 256 * 1024 * 1024;
const execute = promisify(execFile);
const nsisMarker = Buffer.from("efbeadde4e756c6c736f6674496e7374", "hex");

function peOffset(bytes) {
  const offset = bytes.length >= 64 ? bytes.readUInt32LE(60) : 0;
  if (offset < 64 || offset + 6 > bytes.length || bytes.toString("ascii", 0, 2) !== "MZ" ||
      bytes.readUInt32LE(offset) !== 0x4550) throw new Error("Invalid Windows executable header.");
  return offset;
}

export function requireNativeX64(bytes) {
  if (bytes.readUInt16LE(peOffset(bytes) + 4) !== 0x8664) throw new Error("Expected a native x64 executable.");
}

export function requireX64PayloadImage(bytes) {
  requireNativeX64(bytes);
  const pe = peOffset(bytes);
  if (pe + 26 > bytes.length || bytes.readUInt16LE(pe + 20) < 112 ||
      pe + 24 + bytes.readUInt16LE(pe + 20) > bytes.length ||
      bytes.readUInt16LE(pe + 24) !== 0x20b) throw new Error("Expected an x64 PE32+ payload.");
}

// NSIS puts its first header at the end of the PE sections. Authenticode can append a certificate table.
export function requireOfflineNsisLauncher(bytes) {
  const pe = peOffset(bytes);
  if (pe + 24 > bytes.length || bytes.readUInt16LE(pe + 4) !== 0x14c) throw new Error("Expected an x86 NSIS launcher.");
  const optional = pe + 24;
  const sectionCount = bytes.readUInt16LE(pe + 6);
  const sections = optional + bytes.readUInt16LE(pe + 20);
  const sectionEnd = sections + sectionCount * 40;
  if (sectionCount < 1 || sectionCount > 96 || sections < optional + 136 || sectionEnd > bytes.length ||
      bytes.readUInt16LE(optional) !== 0x10b || bytes.readUInt32LE(optional + 92) < 5) {
    throw new Error("Invalid NSIS launcher sections.");
  }
  let overlay = sectionEnd;
  for (let i = sections; i < sectionEnd; i += 40) {
    const size = bytes.readUInt32LE(i + 16);
    const offset = bytes.readUInt32LE(i + 20);
    if (size > 0 && offset < sectionEnd) throw new Error("Invalid NSIS raw section offset.");
    overlay = Math.max(overlay, offset + size);
  }
  if (overlay + 28 > bytes.length || !bytes.subarray(overlay + 4, overlay + 20).equals(nsisMarker) ||
      (bytes.readUInt32LE(overlay) & ~10) !== 0) throw new Error("Invalid NSIS installer header.");
  const headerSize = bytes.readUInt32LE(overlay + 20);
  const archiveSize = bytes.readUInt32LE(overlay + 24);
  const archiveEnd = overlay + archiveSize;
  const certOffset = bytes.readUInt32LE(optional + 128);
  const certSize = bytes.readUInt32LE(optional + 132);
  if (!headerSize || archiveSize <= 28 || archiveEnd > bytes.length ||
      (certOffset ? certOffset < archiveEnd || certOffset - archiveEnd > 7 ||
        certOffset % 8 !== 0 || certSize < 8 || certOffset + certSize !== bytes.length :
        certSize !== 0 || archiveEnd !== bytes.length)) throw new Error("Invalid NSIS archive boundary.");
}

export async function verifyWindowsPublisher(executable, expectedFingerprint, expectedHash) {
  if (process.platform !== "win32" || !/^[a-f0-9]{64}$/i.test(expectedFingerprint ?? "") ||
      !/^[a-f0-9]{64}$/i.test(expectedHash ?? "")) throw new Error("Approved Windows publisher or digest is missing.");
  const command = [
    "$ErrorActionPreference='Stop'",
    "$path=$env:CHS_REVIEW_EXE",
    "$sig=Get-AuthenticodeSignature -LiteralPath $path",
    "if ($sig.Status -ne 'Valid' -or !$sig.SignerCertificate -or !$sig.TimeStamperCertificate) { exit 1 }",
    "$hash=[Security.Cryptography.SHA256]::Create()",
    "try { $cert=[BitConverter]::ToString($hash.ComputeHash($sig.SignerCertificate.RawData)).Replace('-','') } finally { $hash.Dispose() }",
    "if ($cert -ne $env:CHS_REVIEW_CERT -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $env:CHS_REVIEW_SHA256) { exit 1 }"
  ].join("\n");
  try {
    await execute("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", command],
      { env: { ...process.env, CHS_REVIEW_EXE: executable, CHS_REVIEW_CERT: expectedFingerprint,
        CHS_REVIEW_SHA256: expectedHash }, windowsHide: true, timeout: 30_000 });
  } catch { throw new Error("Windows publisher, timestamp or file digest could not be verified."); }
}
