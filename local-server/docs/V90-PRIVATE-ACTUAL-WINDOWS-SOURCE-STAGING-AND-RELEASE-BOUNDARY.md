# CORNHILL V90 — actual Windows local source private test bundling (not a signed installer)

Date: 29 November 2026 (Uganda).

## Why V90 exists

V87 is installed on the main Windows computer, but the GitHub native shell still needed conversion away from Vercel (V89 draft). The real Windows local source includes V78–V87 in-place UI updates not necessarily present on GitHub. Building a native installer from the older hosted repository would package the **wrong app**. V90 safely inventories and stages the **real installed Windows local-server source** so future main-PC installer work can use the current version.

## V90 exact deliverable provided in this conversation

`CORNHILL-V90-PRIVATE-MAIN-WINDOWS-SOURCE-STAGING.zip` contains:
- `build-main-server-candidate.mjs` — Node 22-compatible read-only source copier with explicit safe directory/extension allowlists, embedded-secrets pattern guard, source-tree symlink rejection, required live-source checks, 80 MiB cap, 8 MiB per-file cap, hash-verified copied files, and a per-file SHA-256 manifest.
- `Run-CORNHILL-V90-PREPARE-MAIN-WINDOWS-TEST-CANDIDATE.ps1` — PowerShell 5.1 wrapper: checks the script, runs safety tests, stages private candidate, checks syntax of four runtime JavaScript files, writes safe metadata manifest to Downloads, and privately compresses the source ZIP. It does **not** execute the staged server.
- `v90-guard.test.mjs` — 8 unit tests run against synthetic fixtures including src handlers whose names include learner/private, required-file enforcement, password detection, symlink rejection and excluding .env, uploads, photos, stamps, backups and node_modules.
- `README.txt`.

Eight fixture guard tests passed in the build environment. The school Windows staging and 4 real-runtime source syntax checks are **not yet run**; only Windows PowerShell command output can confirm this step.

## Windows command / expected output

Extract ZIP and run the wrapper with `-RepoDirectory 'C:\Users\hp\cornhill-school'`.
The wrapper creates in Downloads:
1. `CORNHILL-V90-PRIVATE-MAIN-WINDOWS-SOURCE-CANDIDATE-<timestamp>.zip` — **PRIVATE source code only**; contains no .env/db/stamps and no Node/PostgreSQL runtime; do **not** upload to GitHub, public installer site, or school guardians.
2. `CORNHILL-V90-SAFE-RELEASE-MANIFEST-<timestamp>.json` — file paths/hashes/counts only (but review for private names before sharing).

Every source file copied must match its SHA-256 manifest. The package is not an installable Windows EXE, an Android APK, signed binary, network gateway or functional cloud sync. Sensitive data exclusions are defense in depth; scanning is not a comprehensive security audit.

## Remaining release boundaries

Five formal gate codes remain independently unaccepted. The school Windows DB is authoritative. Main-PC offline operation must survive cloud outages. Clients independently use mobile data or Wi-Fi through an authorised and independently verified HTTPS gateway. No public port-forward of PostgreSQL. Existing local/cloud 9 vs 8 financial posting mismatch still prevents automatic payment replay. Windows EXE/APK packaging and 30-device acceptance are future milestones, not claims.

## Recommended next actions for actual installer engineering

1. Capture and review **manifest metadata only** from V90; compare source counts and exact patched source hashes against the V78–V87 verified working source.
2. Assemble a separate **main-Windows application installer** from that source with Node runtime/dependencies, PostgreSQL 17 preflight, reliable working-directory policy, encrypted backup and isolated restore, per-machine TLS, and rollback. Do not bundle a populated database or private secrets in public binary.
3. Build two separate **installed clients**, Windows and Android, using V89 secure-gateway startup after backend enrollment/TLS identity controls exist. Do not call this real connectivity until independent mobile-data tests have passed.
4. Validate local-only school operation, role separation, restore, offline behavior and resource use before publishing signed download URLs and verified hashes on the installer site.

This document is a developer source audit. **No live school database, payments, Supabase, Vercel deployment or production app was modified** by writing it.
