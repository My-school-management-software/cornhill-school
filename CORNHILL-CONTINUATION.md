# CORNHILL C4–C7 continuation

Worktree `C:/Users/hp/cornhill-school/local-server/.tmp/chs-001-final-integration-worktree`, branch `codex/chs-001-final-integration`. Starting commit `01a937de7a81ba1d633c2a945a4a2bd627a43af6`. The path with `local-server.tmp` did not exist on this computer. Preserve the other modified and untracked work already in this worktree. Review and commit only explicit milestone paths.

## Milestone 1 • Windows and recovery engineering

- `local-server/desktop/{package.json,package-lock.json,main-release-build.cjs,shell.cjs}` prepares MAIN 0.1.16 with Electron 45.6.0 and the existing production identity. The app checks the approved update channel at startup when production trust is provisioned.
- `local-server/src/{software-update.mjs,windows-validation-package.mjs,production-update-install.mjs}` provides HTTPS origin restrictions, RSA manifest verification, separate publisher pins, staging, and a queue-gated installation and rollback coordinator. Signing keys and publisher pins are intentionally empty until school approval. Live Windows installation, protected maintenance evidence and rollback adapters are pending.
- `local-server/scripts/{stage-main-windows-release,review-main-windows-installer,prepare-production-update-manifest}.mjs` stages source, extracts the NSIS payload for review and prepares signed release metadata using a detached administrator signature.
- `local-server/scripts/{run-native-pilot-regression,verify-isolated-transfer-finance}.mjs` gives the nested synthetic restore procedure a sufficient bounded budget. The first run timed out at 120 seconds. The retry verified all 142 migrations, backup integrity, roles and synthetic history.

Windows and recovery engineering milestone commit `7ae931cd3acc42c10dacdf44754331c78627edf7`.

## Milestone 2 • Package verification, release catalogue and handoff

- Android, installer catalogue and handoff milestone commit `a9a05446e5c817d2eb37d9b9d54776eff423cadd`. The follow-up documentation commit is identifiable with `git log -1 --format='%H %s' -- CORNHILL-CONTINUATION.md`.
- The isolated build produced `local-server/release/main-0.1.16-review/CORNHILL-0.1.16-Setup.exe` (113,510,513 bytes, SHA-256 `ddb693a4f6d56284307c8e03a15b9e9773ae7172088ac76a5bb43997ca598846`). NSIS was extracted without running Setup. The x64 app, embedded project, 341 backend hashes, 142 migration files, locked dependencies, and production app metadata were verified. Windows reports the installer as unsigned. The build bundles the milestone-1 installer coordinator. None of the real-school installations were updated.
- `native/cornhill-shell/scripts/{prepare-production-profile.mjs,verify-production-apk.sh}` and the Android job in `.github/workflows/native-packages.yml` prepare the authority and Universal ARM release gates. The validation Android bridge is coupled to verified synthetic health and authorization and cannot currently operate against a permanent production authority. The production workflow stops before signing until the native production device/offline contract is integrated. No production APK was compiled or signed. The existing validation APK remains available for synthetic acceptance.
- `FINAL-RELEASE-WEBSITE-PUBLIC-C2-1412e4d6/{artifacts.json,site.js}` is the local public catalogue with disabled download controls. The private review report records the actual candidate checksum. The public catalogue keeps metadata and links empty until approval. The 113.5 MB Windows package exceeds Vercel's documented 100 MB Hobby CLI static-source upload limit. Approve a compatible HTTPS artifact host and eligible plan before publishing. The installer site can carry the signed manifest separately.
- `CORNHILL-PERMANENT-COMPUTER.md` gives recovery, signing, staged-update and target-computer acceptance steps. `local-server/release/main-0.1.16-review/CORNHILL-0.1.16-Private-Migration-Tools.zip` contains the verified R3 companion, read-only candidate evidence and the handoff. SHA-256 `17242aed6f5f83345e7143be98af27e35c72871d6fc245ffb3021c419a8fb137`. School data and recovery keys are kept outside it.

## Recovery timeout comparison

The independent Downloads package `CORNHILL-RECOVERY-STARTUP-RETRY.zip` uses a private file descriptor for `pg_ctl` stdout/stderr, eliminating a Windows inherited-pipe wait, and allows a longer control-process startup window. Its supplied report records eight passing operational steps plus passing unit tests and explicitly leaves actual app sync, automatic application rollback, real-data transfer and production acceptance outside its test.

This worktree already launches the disposable `postgres.exe` with a private file for both output streams and verifies it through `pg_isready`. Its observed failure came later from the nested Node.js backup verifier exceeding 120 seconds, after the disposable cluster was started and migrated. The failure modes are separate. The bounded verifier allowance change passed this project's encrypted restore. The independent rehearsal results were recorded from the supplied report.

## Tests and open gates

- Broad local-server test directory run: 1,769 passed, zero failed, one Windows-inapplicable POSIX skip. After the last change, 13 focused updater and Android tests passed with zero failures or skips. The sets overlap and should not be added together.
- First package inspection falsely required `chrome_elf.dll`, which the cached Electron distribution lacked. The corrected inspection requires the dependencies present in the reviewed distribution and passed.
- Windows production signing, the final Android production device contract, APK build/signing, package hosting and publisher/keyring enrollment are pending adult administrator approval and verification.
- Production update installation still needs real maintenance/queue adapters, a durable journal, a verified rollback package, and a supervised Windows failed-install rehearsal. The candidate predates the isolated restart-journal inspection helper. Include that helper when building and signing the next candidate for apply acceptance.
- MAIN pinned HTTPS returned 200 with nine workspace routes and twelve signed-out API denials. Its five formal release conditions remain open. Physical acceptance of the updated candidates is pending.
- The intended installer website responded over HTTPS with HTTP 200. The updated catalogue is a local staging copy.

## Exact resume commands

From the existing worktree:

```powershell
git log -4 --format='%H %s'
Set-Location -LiteralPath '.\local-server'
node --test test/production-update-install.test.mjs test/phase-ab-validation-update.test.mjs test/prepare-validation-update.test.mjs
node --test ../native/cornhill-shell/test/production-profile.test.mjs
node scripts/check-main-install-health.mjs
```

To rehearse the encrypted synthetic restore again only when changing its code, run `node scripts/run-native-pilot-regression.mjs restore` from `local-server`. To verify a new signed installer, run `node scripts/review-main-windows-installer.mjs "<setup.exe>" "<7z.exe>" "<new review JSON>" "<approved publisher SHA-256>"`. Generate a new candidate in a fresh reviewed output folder to preserve the versioned evidence already collected. Use the detailed handoff for signing and release acceptance.

For the next update apply milestone, supply an administrator-controlled write freeze covering all staff devices, integrate its queue counts into `installReviewedProductionUpdate`, and use an owner-only durable journal before invoking Windows Setup. The main app currently wires automatic checking and verified staging. The apply coordinator is tested with isolated adapters and requires this production wiring.

## Milestone 3 • Durable update recovery journal

- `local-server/src/update-recovery-journal.mjs` now provides an isolated content-addressed owner-only recovery journal with atomic temporary-file creation, sync-before-rename, strict version/digest validation and bounded reads.
- `local-server/src/production-update-install.mjs` accepts an optional `recoveryJournal`, writes the prepared phase before installer invocation, verifies the persisted version/digest, and clears the journal only after installation health success or verified rollback.
- The recovery-required state remains durable by design: no journal is cleared when rollback cannot be verified.
- A synthetic journal test passes, including interruption persistence and cleanup after success.
- This is an application-level recovery primitive, not a claim of live Windows Setup rollback or real-school write-freeze acceptance.

## Milestone 4 • Production write-freeze and queue adapter

- `local-server/src/production-write-freeze.mjs` provides an owner-only update maintenance lock.
- It requires explicit successful synchronization queue evidence: writes blocked, no pending writes, no in-flight writes and no review holds.
- Queue or adapter failure releases the freeze and prevents update installation.
- Synthetic tests cover successful freeze, unsafe queue rejection and automatic release.
- Live staff-write adapters and a production queue endpoint remain separate authorized infrastructure work.

## Milestone 5 • Controlled lifecycle and offline/release distribution

- `local-server/src/production-write-freeze.mjs` is now the fail-closed write-freeze adapter.
- `local-server/src/production-update-lifecycle.mjs` combines administrator approval, queue/write-freeze verification, staged update verification, recovery readiness and installer callbacks.
- `local-server/src/offline-update-package.mjs` stages a USB, SD-card or external-drive installer only after size, SHA-256, manifest and publisher verification.
- `local-server/src/github-release-package.mjs` provides exact HTTPS GitHub Releases URL and redirect policy without adding upload or deployment capability.
- Focused tests pass for unsafe queue rejection, lifecycle freeze release, offline removable-media staging and GitHub Releases URL/redirect security.
- 32 concurrent SQLite device allocation and 13 concurrent relay/native-client tests pass. Production Android/Windows signing and live physical acceptance remain externally gated.

## Milestone 6 • Application integration surfaces

- The Windows Electron shell now exposes a validation-only `Import Offline Update` action that requires both the package and `manifest.json`, stages only verified content, and never launches the installer.
- Production startup inspects the owner-only update recovery journal and reports an interrupted prepared update for administrator review.
- The MAIN release build packages write-freeze, lifecycle, journal, offline-package and GitHub-Releases compatibility modules in the update runtime.
- The native Android workflow now has an isolated ARM64/ARM32 private review job with no production keystore or authority credentials.
- The Android review job remains a synthetic `.validation` build and cannot produce or sign a production APK until authority and signing gates are approved.

## Milestone 7 • Formal local-release readiness evidence

- The local HTTPS runtime now passes explicit full-school evidence into the readiness endpoint.
- A running local runtime proves `frontendIntegrated` and `hostedDependenciesRemoved` because the complete local assets and school route composition are served without hosted frontend dependencies.
- `schoolApiParity`, `offlineSyncAccepted` and `multiDeviceAccepted` remain false until their separate acceptance evidence exists.
- The readiness endpoint cannot become globally ready from truthy or partial evidence; every gate requires an explicit boolean proof.
- Targeted readiness and navigation tests pass. Remote/Android operation remains outside the initial local Windows release gate.

## Milestone 8 • Remaining formal-blocker source integration

- Added `src/school-acceptance-matrix.mjs`, a 13-area essential-workflow inventory covering admissions, learner records, finance, academics, staff, guardians, settings and recovery. It reports source integration separately from supervised operational acceptance and never claims ready.
- Added `src/production-sync-queue.mjs`, a SQLite WAL-backed application queue with exactly-one-operation identity, restart-safe counts, duplicate rejection and confirmed/conflict/review states.
- Synthetic tests verify 32 concurrent clients enqueue 32 unique operations and the queue retains duplicate identity across the restart boundary.
- Existing V142 relay tests verify offline restart, lost replies, revocation and exactly-once confirmation.
- `school_api_parity_incomplete` remains open until complete synthetic or supervised UI-to-database workflow acceptance.
- `offline_sync_not_accepted` remains open until the full application authority, restart, reconnection and physical-device sequence is accepted.
- `multi_device_acceptance_pending` remains open until more than 32 independent real/synthetic clients are accepted together with device revocation and guardian/class isolation.

## Consolidated candidate 0.1.19

- The next private unsigned review candidate includes the school acceptance matrix and SQLite production queue modules.
- The 0.1.19 package remains review-only until formal API-parity, offline and multi-device acceptance evidence is complete and the adult administrator approves production signing.

## Milestone 9 • Windows and Android platform separation

- Windows and Android readiness are now reported independently with separate blocker lists.
- The Android private review workflow stages the synthetic authority and relay profile, Android Keystore contracts and ARM64/ARM32 native targets.
- The Android production profile remains gated behind an approved production HTTPS origin and production device/offline contract.
- The Windows 0.1.19 unsigned x64 review installer has 434 verified payload files, 348 backend files and 142 migrations.
- Its SHA-256 is `742dd0edb7e7aa9cb40f5f94e200527e7add2036d8167695535bdd19928fd72a`; it is not signed and must not be published or installed as production.
- No Android review APK was built locally or claimed. Remote build execution requires authorized branch push/workflow approval.
- The formal blockers remain open separately for Windows and Android until their applicable UI, authority, offline and physical-device evidence is approved.

## Milestone 10 • Actual Windows/Android queue and authority integration

- The Windows validation host now creates the SQLite production queue repository, passes it to `createValidationClient`, and closes it with the native host.
- Windows queued marks are inserted into the SQLite queue by batch identity and digest, confirmed only after the authoritative journal response, and moved to conflict/review for server conflict or timeout.
- The existing Windows DPAPI vault still retains the exact queued mark payload and survives application restart.
- Android retains its AndroidKeyStore-encrypted queue, P-256 device key, registration state and relay signer in trusted Kotlin contracts. The WebView receives only operation responses and never receives private keys.
- The Android review workflow stages the synthetic authority and relay profile, then stages the native Keystore and device bridge before building ARM64/ARM32.
- Targeted tests confirm the Windows host/queue wiring, Android workflow authority/relay wiring, duplicate queue identity and 32 concurrent synthetic clients.
- `school_api_parity_incomplete` remains source-level blocker work only where supervised UI/database acceptance is absent; the core route composition is already present.
- `offline_sync_not_accepted` is not cleared by component tests; physical restart/reconnect/journal acceptance is still required.
- `multi_device_acceptance_pending` is not cleared by synthetic concurrency; independent real networks and 32 or more devices remain required.

## Milestone 11 • Isolated end-to-end and 32/50/100-client acceptance

- The isolated restored-school workflow rehearsal passed with 142 migrations and synthetic admissions, finance, receipts, reversals, academics, report batches, staff, guardians and archive workflows.
- The isolated Phase-A rehearsal passed application authority/device/relay/sync/recovery checks: 32 session-isolated clients, 32 cross-class denials, revocation, lost commit reconciliation, exactly-once V35 journal, guardian isolation and synthetic PostgreSQL/SQLite restoration.
- The initial Phase-A runner failure was caused by an isolated scratch-directory naming assertion. The runner now uses `synthetic-<32-hex>` owner-only scratch directories and the rerun passed.
- Synthetic 32, 50 and 100 concurrent queue-client tests are being used to separate synthetic load acceptance from physical device acceptance.

## Milestone 12 • Remaining conflict, finance and grading verification

- Stale-mark preview, duplicate operation, changed baseline and unauthorized mark conflicts pass.
- Finance idempotency, immutable receipt recovery, reprint/reversal separation and replay-safe SQL pass.
- All UNEB bands, Nursery/P.1-P.3 A-E bands, report-card positions, aggregates and divisions have explicit tests.
- Migration 143 is additive and reconciles P.4-P.7 UNEB bands to the approved report-card reference without rewriting migration 095 or historical report-card snapshots.
- The final 11-item automated acceptance matrix is `local-server/docs/FINAL_AUTOMATED_ACCEPTANCE_MATRIX.md`.

## Milestone 15 • Disposable migration 143 and final source evidence

- Migration 143 executed in a disposable PostgreSQL 17 transfer rehearsal; the rehearsal reported 143 migrations passed.
- The UNEB additive migration reconciles D1 through F9 boundaries and the P.4-P.7 subject/grade bands while preserving historical report-card snapshots.
- Android review source and workflow integration is complete for the synthetic ARM64/ARM32 build; artifact construction awaits authorized branch push and Actions execution.
- Windows source/package integration is complete; the unchanged 0.1.20 installer remains private and unsigned.

## Seven-task release-preparation handoff

1. **Android APK:** The ARM64/ARM32 private review workflow is complete locally. A branch push and GitHub Actions run are required by authorization. APK identity, native libraries, signature and checksum cannot be verified until runner artifacts exist.
2. **Permanent HTTPS:** Synthetic relay and authority implementation is complete and fail-closed. Production HTTPS requires approved DNS, public TLS certificates, a free hosting/relay environment, issuer public key, writer-fencing and administrator configuration.
3. **Physical testing:** The single-device procedure covers one Windows computer, one Android phone, two networks and a printer. Physical execution remains supervised Phase C.
4. **Signing:** Windows signing requires a CA-issued Authenticode OV certificate and protected GitHub Environment. Android signing requires a long-lived upload keystore and protected publisher fingerprint. No free option removes code-signing identity review.
5. **Installer website:** Static fallback download controls remain disabled. Fail-closed catalogue activation now requires approval identity, publisher fingerprint and package SHA-256.
6. **Database migration:** 143 migrations passed in disposable PostgreSQL. Real backup comparison, source/target reconciliation and transfer require administrator approval.
7. **Operational release:** A private 0.1.20 Windows candidate and private migration/recovery tooling exist. Publication and installation remain blocked until signing and physical acceptance.

## Milestone 13 • Consolidated 0.1.20 review candidate

- A final 0.1.20 unsigned Windows review installer will be built once after migration 143, native queue integration and final evidence matrix changes are complete.
- It will contain an 143-migration manifest and remain unsigned/private until authorized adult-administrator signing acceptance.

## Milestone 14 • Final conflict, finance, grading and package evidence

- Conflict stale-baseline and duplicate-operation tests pass.
- Finance exactly-once, receipt recovery, reversal and reprint tests pass.
- P.4-P.7 UNEB bands are reconciled by additive migration 143 to the approved report-card scale.
- The 11-item matrix is in `local-server/docs/FINAL_AUTOMATED_ACCEPTANCE_MATRIX.md`.
- The minimum physical procedure is in `local-server/docs/SINGLE_DEVICE_PHYSICAL_ACCEPTANCE.md`.
- The final Windows review candidate is 0.1.20, unsigned, private and not production-signed.
- Android APK review execution remains blocked only by authorization to push and run the private CI job.
