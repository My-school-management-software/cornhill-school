# CORNHILL V80 — Local ownership, protected cloud, independent Internet devices

Date: 2026-11-29 (EAT). **Design directive, not an installed feature or an approved live data migration.**

## Director's non-negotiable requirements

- One authorised **main Windows school computer** owns the original CORNHILL PostgreSQL school database, migration history, official payment ledger, immutable receipts, learner academic history, staff and material records.
- Every Windows or Android client is a separately installed application and may use **its own Internet provider** (school Wi-Fi, personal Wi-Fi, MTN/Airtel mobile data or another connection); clients need not share the main PC's LAN.
- Authorised clients see the **same approved records** once synchronized, subject to role and learner/guardian scopes; no hidden independent writable database on every client.
- Remote access may work through a secure Internet gateway, with cloud-side *secondary* availability during main-computer outages if the last verified synchronized replica exists. **The cloud is not the authoritative ledger**, and last-synced time / stale-data mode must be visible.
- Preserve all existing distinctions: Director supervises accounts, balances, reports, bursaries and performance, **but does not collect fees/materials or enter marks**; Bursar/Deputy Bursar collect fees and physical requirements; teachers enter authorized marks for assigned classes.
- Continue avoiding dependence on Vercel and Supabase plan restrictions. Do not claim any free hosting provider is unlimited or that a free service offers guaranteed uptime.

## Provider boundaries

**Vercel:** optional static installer/release catalogue and a hosted fallback UI; NOT the mandatory path for routine local school database transactions, full learner backups or synchronization. The free Hobby tier has usage limits and is described in official pricing as personal/non-commercial only; review eligibility before using for school production.

**Supabase:** optional secondary replica, minimal metadata or read-only fallback while quotas permit, NOT the source of truth or only recovery backup. Published Free plan currently advertises approximately 500 MB database quota, 5 GB uncached egress with additional cached allotment, may pause for inactivity after 7 days, and does not include managed automatic database backups. Free tiers and limits may change. Verify official current pricing and project quotas before planning any traffic.

**Gateway:** design a **provider-neutral** authenticated, encrypted outbound-connected school gateway, minimizing cloud hosting requirements and avoiding a publicly exposed PostgreSQL port or default TCP port-forwarding. Evaluate network infrastructure and school Internet reliability. Choose and document a replaceable provider, exact costs, TLS certificate renewal and access policy before enabling it. Internet availability and a secure gateway are needed for live remote reads; neither free hosting nor tunneling removes bandwidth, uptime and power constraints.

## Protection and privacy

- Strict TLS between devices and gateway; authenticate staff/guardian sessions centrally with short expiry and server-side revocation. Per-device enrollment and revocation. Extra administrator verification for backup restores and risky changes.
- **Server-side role permissions at every API**, school/class/learner/guardian isolation, rate limiting, CSRF protections, audit of sensitive operations. Hiding UI controls alone is insufficient.
- For any exposed Supabase tables, **RLS with ownership/class scope**, no service-role key, signing key or backup passphrase in a browser or Android APK. No broad grants or unprotected SECURITY DEFINER functions.
- Encrypt backups before they leave the main school computer. Keep encryption keys separately from stored backups; verify integrity hashes and recovery instructions. At least one local protected backup plus one independently stored offsite encrypted copy. Periodically restore a copy to an isolated database; never assume a backup is restorable solely because upload succeeded.
- Minimize cloud-side learner and guardian data. Never publish sensitive learner profile records, guardian phone/PIN hashes, permanent codes, grades, raw receipts or account numbers to public deployment files, GitHub repositories, browser telemetry, analytics or logs. Signed release binaries and manifests are public-safe only after independent review.
- Signed application updates downloaded over TLS with pinned sha256/release manifest, rollback, and no silent unverified updater. Main PC installs/migrations only with Director authorization and verified pre-upgrade backup.

## Authority and synchronization design

1. **Main PC online, clients online:** clients submit role-authorized actions to the **main CORNHILL API**, over a secure provider-independent gateway. Responses/read views originate from authoritative records. Audit and operation IDs are generated centrally.
2. **Main PC online, cloud online:** replicate **validated, versioned, necessary data** to an encrypted cloud secondary/read-only mirror (or approved live gateway cache) using a separate least-privilege service. Explicit last-sync timestamp, version and integrity check; no cloud-to-main write-back without an audited conflict protocol.
3. **Main PC offline, cloud online:** remote clients may see only the **last verified read-only snapshot**, clearly marked as potentially stale. New official payment receipts, financial adjustments, mark approvals and material receipts are **blocked** unless the school has separately accepted a transaction-consistent failover protocol. Do not call read-only cached data “live.”
4. **Client offline:** encrypted, access-scoped cache may show limited permitted data. Offline writes (especially finance) are disabled until a tested queue, permission expiry, unique operation IDs, conflict resolution, idempotent replay and rollback have been accepted. No PIN/credential plaintext cache.
5. **Cloud down, main PC online:** staff on the school LAN should still be able to operate the local app directly over trusted HTTPS, provided the school network permits it; independent Internet clients may temporarily lose remote access. No core school data loss or local finance blockage caused by cloud quota/pause.
6. **Recovery:** restore on clone first; compare learner IDs, academic snapshots, receipt identity and finance ledger consistency; restore to the original main DB only after Director approval, a fresh backup and signed acceptance. **Backup ≠ live sync**.
7. **Change detection:** use versioned changes, safe high-water marks, restrictive table allow-lists, and bounded batches with exponential retry/traffic quotas. Avoid full database dumps/downloads per device; use pagination, deltas and compression after testing.
8. **Quota controls:** meter daily/weekly/monthly cloud egress, database size, API calls, storage and request failures; configure warning thresholds and a hard halt for optional cloud mirroring. Keep the main system operational if the cloud reaches a limit; do not attempt to bypass providers' limits.

## Existing CORNHILL blockers before live cloud synchronization

- Read-only evidence from the local/candidate comparison showed **484 learner source IDs aligned**, but posted payments **9 local versus 8 cloud**, with no independently verified receipt identity matches. No transfer of real payment postings, no “last write wins,” and no automatic receipt replay until independently reconciled.
- Working Windows PostgreSQL migration lineage was reported as 140 applied; older GitHub candidate after 095 diverges. Do not replay older 096–100 migrations or replace the working data with hosted copies.
- Five formal release gates remain: frontend integration, school API parity, hosted-only dependencies, offline sync acceptance, multi-device acceptance. **0/5 independently cleared** in the latest conversation reports.
- Local HTTPS `https://localhost:4174` is loopback-only; remote devices cannot use that URI directly. Do not open database port 5432 to the Internet.

## Acceptance phases before broad deployment

**Phase A — no data writes:** verify exact installed Windows source/state, current database lineage and school workspaces; model cloud costs/quotas; threat-model teacher/guardian isolation and emergency shutoff. Run full read-only parity checks.

**Phase B — encrypted gateway:** issue and revoke one test device, validate role-based remote reads using different Internet networks, verify TLS, rate limits and offline cloud failure while main PC stays authoritative.

**Phase C — backup drills:** encrypted scheduled full/incremental backups (as supported), immutable manifest checksums, separate offsite copy, isolated restore and simulated PC outage. No live DB replacement.

**Phase D — scoped replication:** one-way idempotent sync of **non-financial, verified** data into cloud mirror. Ensure same learner IDs and per-record revision tracking; count/filter before enabling new record categories.

**Phase E — financial/sensitive records:** reconcile 9 local vs 8 cloud posted payment identities and verify reversal, credit and receipt semantics in a disposable clone; independent Bursar, Director and multi-device role acceptance. Only then consider limited approved financial sync/failover.

**Phase F — packaging and rollout:** signed main Windows installer and staff Windows/Android client installers, secure updates and rollbacks, independent Internet tests with 30+ devices, outage/power and quota tests, then publish verified downloads on the installer site with package SHA-256. No fake release links or public student information.

## Implementation status

**This document captures the approved design, not functional cloud synchronization.** No Supabase project, Vercel deployment, school database or financial record was changed by authoring it. Current cloud/remote sync remains disabled until accepted tests are complete.
