# CORNHILL permanent computer handoff

Keep this package inside school-controlled storage. It contains release and recovery tools. Store encrypted school backups, configuration secrets, and their passphrases separately under authorized adult administrator control. The first run below is on a disposable Windows environment using synthetic information.

## Before Windows installation

1. Record the source commit, installation version and SHA-256. Review `INSTALLER-REVIEW.json`. The x86 NSIS launcher contains an x64 MAIN app with identity `ug.org.cornhill.school`. It bundles a backend source manifest for administrator review. The installer leaves the working backend, database schema, and private configuration in place. A backend replacement has its own approval.
2. Verify Windows x64 and support on the target Windows 10/11 edition, Node.js 22.12+ for the separate local backend and PostgreSQL 17. Review TLS certificate dates and expected identity. Preserve the approved private CA and key custody process if moving computers. Do not copy raw credentials into the worktree or into this archive.
3. An authorized adult administrator approves the exact production publisher. Sign and timestamp the staged Windows application, package the signed application, then sign and timestamp the setup executable. Validate both signatures using Windows trust and the approved publisher SHA-256. Use the production publisher in the review command below. Validation signing material remains private. After signing, recalculate the package and payload hashes.
4. Preserve the prior installation, the prior reviewed rollback setup, the existing service and configuration and a recent verified encrypted PostgreSQL and evidence backup. Compare the data and migration ledger from an isolated restore. An authorized administrator determines compatibility before scheduling any cutover. Keep the old school computer as the sole writer until a replacement is explicitly approved.

## Recovery rehearsal on a clean Windows test system

1. Use the companion's README and verify the stated SHA-256 before extracting it to a short, owner-only path. For the school archive, the authorized administrator holds the encrypted archive and enters its existing passphrase privately. Backups supplied to this batch were synthetic. The existing real-school R3 verification remains separate historical evidence.
2. From the development source, the synthetic test command is `node scripts/run-native-pilot-regression.mjs restore` from `local-server`. It makes a disposable loopback cluster and checks the migration ledger, archive integrity, protected roles, and synthetic records.
3. For a separately approved offline check of the school archive, in the extracted R3 companion run `node scripts/rehearse-main-encrypted-backup.mjs "<private .chsbak path>" "<recorded SHA-256>" --verify-existing-encrypted-backup`. Check the sanitized result. The rehearsal restores to a new disposable database and verifies shutdown. Never target the working database with the rehearsal.

## Production update and recovery

The built-in updater trusts the installation centre at `https://cornhill-install-center.vercel.app/windows/manifest.json`. Package URLs are versioned as `/windows/<version>/package.exe` on an independently approved HTTPS origin. The reviewer records the allowed package origin, public RSA keys, key validity, revocations and publisher SHA-256 in the packaged production update policy. An empty policy disables network checking. A validation manifest cannot authorize MAIN. An interrupted download restarts verification and a new transfer. Partial files are ineligible for apply.

Generate detached claims with `node scripts/prepare-production-update-manifest.mjs request.json claims.json`. Supply the signed installer path, the signed installer review report, the approved public keyring path, publisher certificate SHA-256, version, previous version, oldest compatible version, key ID and UTC expiry in the request. The custodian signs the exact claims bytes with the approved RSA key using SHA-256. Finalize with `node scripts/prepare-production-update-manifest.mjs request.json manifest.json signature.bin`. This tool verifies Windows trust and the resulting signature. It performs no signing and publishes nothing.

Keep apply gated until the production integration can hold a write freeze across participating devices and verify the queues, including held and in-flight work. The installer must be reverified immediately before execution. The prior candidate needs a reviewed installer or verified recovery snapshot, compatibility proof, and checksummed configuration evidence. The workstation acceptance should cover early interruption, the wrong publisher, an altered stage, application restart, health failure and verified rollback. A failed recovery is a maintenance incident. Preserve evidence and obtain separate authorization for any database restoration.

## Final adult administrator acceptance

1. Approve exact artifact hashes, the Windows publisher, Android signing identity, update origins, and a maintenance window. Keep both applications separate from the synthetic pilot builds.
2. On the target Windows computer verify the expected user and install location. Verify the pinned MAIN HTTPS service, protected routes, Director sign-in and sign-out, approved staff roles and database aggregate reconciliation. Carry out a successful update and a controlled failed update against synthetic information before installing with live school data present.
3. On Android use the approved production authority and both ARM targets. Verify the APK with `verify-production-apk.sh` after authorized signing. Confirm Android Keystore and offline storage, registration, revocation, one authoritative receipt after restart and network reconnection, and physical device acceptance.
4. Keep public download controls closed until the approved installer and Android APK have passed signing, publisher verification, checksums and supervised acceptance. Preserve the existing hosted CORNHILL application. Choose hosting in line with the school’s plan and size limits before enabling any download URL.
