"""Read-only Android APK verification for administrator review, not installation."""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import sys

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def run(tool, args):
    result = subprocess.run([str(tool), *args], check=True, capture_output=True,
                            text=True, timeout=120)
    if len(result.stdout) > 200000:
        raise ValueError("Unexpected verifier output")
    return result.stdout

def verify(path, tools, expected, signer):
    if path.is_symlink() or not path.is_file() or path.suffix.lower() != ".apk":
        raise ValueError("Invalid APK")
    if not re.fullmatch(r"[a-f0-9]{64}", expected) or not re.fullmatch(r"[a-f0-9]{64}", signer):
        raise ValueError("Trusted digests required")
    if digest(path) != expected:
        raise ValueError("APK digest mismatch")
    report = run(tools / "apksigner", ["verify", "--verbose", "--print-certs", str(path)])
    signers = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$", report, re.M)
    if [s.lower() for s in signers] != [signer]:
        raise ValueError("Unexpected Android signer")
    if not re.search(r"^Verified using v(?:2|3|3\.1) scheme .*: true$", report, re.M):
        raise ValueError("Modern APK signature required")
    badging = run(tools / "aapt", ["dump", "badging", str(path)])
    if not re.search(r"^package: name='ug\.co\.cornhill\.school' ", badging, re.M):
        raise ValueError("Unexpected application identity")
    if not re.search(r"^native-code:.*'arm64-v8a'", badging, re.M):
        raise ValueError("Missing ARM64 native code")
    if digest(path) != expected:
        raise ValueError("APK changed during verification")
    return dict(product="CHS-SOFTWARE-001", platform="android-arm64",
                sha256=expected, signerCertificateSha256=signer,
                nativeSignatureVerified=True, installAllowed=False,
                productionReleaseEnabled=False)

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--package", required=True, type=pathlib.Path)
    p.add_argument("--trusted-build-tools", required=True, type=pathlib.Path)
    p.add_argument("--expected-sha256", required=True)
    p.add_argument("--trusted-signer-sha256", required=True)
    a = p.parse_args()
    try:
        if not a.trusted_build_tools.is_absolute():
            raise ValueError("Absolute trusted Android SDK path required")
        print(json.dumps(verify(a.package.absolute(), a.trusted_build_tools,
                                a.expected_sha256.lower(), a.trusted_signer_sha256.lower())))
    except (OSError, ValueError, subprocess.SubprocessError):
        print("ANDROID_PACKAGE_REVIEW_DENIED", file=sys.stderr)
        sys.exit(1)
