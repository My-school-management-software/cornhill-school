#!/usr/bin/env bash
set -euo pipefail

apk=${1:?Supply the signed CORNHILL production APK}
publisher=${CORNHILL_ANDROID_PUBLISHER_SHA256:?Supply the approved publisher certificate SHA-256}
tools="${ANDROID_HOME:?Android SDK required}/build-tools/35.0.0"
[[ -f "$apk" && "$publisher" =~ ^[0-9a-f]{64}$ ]]
"$tools/zipalign" -c -P 16 4 "$apk"
signature=$("$tools/apksigner" verify --verbose --print-certs "$apk")
grep -Fxq 'Verified using v2 scheme (APK Signature Scheme v2): true' <<< "$signature"
[[ $(sed -n 's/^Signer #[0-9][0-9]* certificate SHA-256 digest: //p' <<< "$signature") == "$publisher" ]]
if grep -q 'CN=Android Debug' <<< "$signature"; then exit 1; fi

badging=$("$tools/aapt" dump badging "$apk")
[[ $(sed -n "s/^package: name='\([^']*\)'.*/\1/p" <<< "$badging") == ug.co.cornhill.school ]]
grep -Fxq "sdkVersion:'24'" <<< "$badging"
native=$(unzip -Z1 "$apk" | awk -F/ '/^lib\/[^/]+\/libcornhill_school_shell_lib\.so$/ { print $2 }' | LC_ALL=C sort)
[[ "$native" = $'arm64-v8a\narmeabi-v7a' ]]
for abi in arm64-v8a armeabi-v7a; do
  header=$(unzip -p "$apk" "lib/$abi/libcornhill_school_shell_lib.so" | { od -An -N20 -v -tx1 && cat >/dev/null; })
  header=${header//[[:space:]]/}
  case "$abi" in
    arm64-v8a) [[ "$header" = 7f454c460201* && "${header:36:4}" = b700 ]] ;;
    armeabi-v7a) [[ "$header" = 7f454c460101* && "${header:36:4}" = 2800 ]] ;;
  esac
done
xml=$("$tools/aapt" dump xmltree "$apk" AndroidManifest.xml)
grep -Eq 'A: android:usesCleartextTraffic.*\(type 0x12\)0x0([[:space:]]|$)' <<< "$xml"
if grep -Eq 'A: android:debuggable.*\(type 0x12\)0xffffffff([[:space:]]|$)' <<< "$xml"; then exit 1; fi
sha256sum "$apk"
