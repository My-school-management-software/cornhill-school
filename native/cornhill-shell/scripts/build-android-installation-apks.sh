#!/usr/bin/env bash
set -euo pipefail

out=${1:?Pass a new absolute artifact directory}
[[ "$out" = /* && ! -e "$out" && "$CORNHILL_SYNTHETIC_AUTHORITY" = REVIEWED_SYNTHETIC_ONLY ]]
tools="${ANDROID_HOME:?Android SDK is required}/build-tools/35.0.0"
test -x "$tools/apksigner"
test -x "$tools/aapt"
test -x "$tools/zipalign"
root=src-tauri/gen/android/app/build/outputs/apk
test ! -e "$root"
mkdir "$out"
report="$out/APK-VERIFICATION.txt"
certificate=""
native_paths() {
  unzip -Z1 "$1" | awk -F/ '/^lib\/[^/]+\/libcornhill_school_shell_lib\.so$/ { print $2 }' | LC_ALL=C sort
}

verify_apk() {
  local apk=$1 expected=$2 label=$3 native badging xml sig current manifest_id manifest_api abi header
  "$tools/zipalign" -c -P 16 -v 4 "$apk" >> "$report"
  sig=$("$tools/apksigner" verify --verbose --print-certs "$apk")
  grep -Fx "Verified using v2 scheme (APK Signature Scheme v2): true" <<< "$sig"
  grep -F "CN=Android Debug" <<< "$sig" > /dev/null
  current=$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' <<< "$sig")
  [[ "$current" =~ ^[0-9a-f]{64}$ ]]
  if [[ -n "$certificate" ]]; then [[ "$current" = "$certificate" ]]; fi
  certificate=$current
  badging=$("$tools/aapt" dump badging "$apk")
  grep -F "package: name='ug.co.cornhill.school.validation'" <<< "$badging"
  grep -Fx "sdkVersion:'24'" <<< "$badging"
  manifest_id=$(sed -n "s/^package: name='\([^']*\)'.*/\1/p" <<< "$badging")
  manifest_api=$(sed -n "s/^targetSdkVersion:'\([0-9]*\)'$/\1/p" <<< "$badging")
  [[ "$manifest_id" = ug.co.cornhill.school.validation && "$manifest_api" =~ ^[0-9]+$ && "$manifest_api" -ge 24 ]]
  xml=$("$tools/aapt" dump xmltree "$apk" AndroidManifest.xml)
  grep -E 'A: android:usesCleartextTraffic.*\(type 0x12\)0x0([[:space:]]|$)' <<< "$xml" > /dev/null
  native=$(native_paths "$apk")
  [[ "$native" = "$expected" ]]
  while IFS= read -r abi; do
    header=$(unzip -p "$apk" "lib/$abi/libcornhill_school_shell_lib.so" | { od -An -N20 -v -tx1 && cat > /dev/null; })
    header=${header//[[:space:]]/}
    case "$abi" in
      arm64-v8a) [[ "$header" = 7f454c460201* && "${header:36:4}" = b700 ]] ;;
      armeabi-v7a) [[ "$header" = 7f454c460101* && "${header:36:4}" = 2800 ]] ;;
    esac
  done <<< "$native"
  printf '\n%s\n%s\n%s\n%s\n' "$label" "$sig" "$badging" "$native" >> "$report"
  cp "$apk" "$out/CORNHILL-Validation-$label.apk"
}

build=(cargo tauri android build --config src-tauri/tauri.validation.conf.json --features phase-ab-validation --debug --apk --target aarch64 --target armv7 --ci)
test ! -e "$root.verified-universal"
"${build[@]}"
mapfile -t apks < <(find "$root" -type f -name '*.apk' -print)
[[ "${#apks[@]}" -eq 1 ]]
verify_apk "${apks[0]}" $'arm64-v8a\narmeabi-v7a' universal-arm
mv "$root" "$root.verified-universal"

"${build[@]}" --split-per-abi
mapfile -t apks < <(find "$root" -type f -name '*.apk' -print)
[[ "${#apks[@]}" -eq 2 ]]
declare -A seen
for apk in "${apks[@]}"; do
  native=$(native_paths "$apk")
  [[ "$native" = arm64-v8a || "$native" = armeabi-v7a ]]
  [[ ! -v "seen[$native]" ]]
  seen[$native]=1
  verify_apk "$apk" "$native" "$native"
done
printf '%s\n' "${GITHUB_SHA:-local}" > "$out/SOURCE_COMMIT.txt"
printf '%s\n' "$certificate" > "$out/DEBUG-PUBLISHER-SHA256.txt"
printf '%s\n' 'Synthetic validation only. The new debug publisher may differ from earlier builds. Preserve existing app data and use a separate approved test device if publishers differ.' > "$out/README.txt"
(cd "$out" && sha256sum ./*.apk > SHA256SUMS.txt)
