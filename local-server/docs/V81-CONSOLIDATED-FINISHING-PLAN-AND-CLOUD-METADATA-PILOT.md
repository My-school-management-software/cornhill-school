# CORNHILL V81 — Controlled finishing programme and metadata-sync foundation

**Status:** Source-only GitHub development, not active Windows installation, not an Android APK, not live/cloud synchronisation.

## School architecture approved

The school has one authoritative Windows PostgreSQL 17 server containing original learner, academic, finance and staff information. Each separately installed Windows/Android client may use its **own independent Internet connection** via an authenticated, provider-neutral HTTPS gateway. It does NOT require LAN connection to the main school computer, but when the main computer is offline only a last-verified, explicitly stale cloud **read-only** mirror can be available until controlled failover is separately accepted.

Vercel remains optional for the installer catalogue; Supabase remains optional for a protected mirror. Free-plan quotas, commercial eligibility, rate limits and service outages must not block the main Windows school server. A backup is not live synchronisation. Never open PostgreSQL port 5432 directly to the public Internet.

## What this PR adds

- `src/sync/replica-contract.mjs` — Pure, provider-neutral signed metadata envelope; fixed aggregate-only fields (active learner count, class count, subject count, assessment count, migration count). No names, IDs, phones, marks, balances, receipts, PINs or other school records.
- Reject unapproved fields, malformed sequences, invalid timestamps, expired/replayed data and altered signatures. HMAC keys must be server-only and at least 32 bytes. Does not log or store secrets. The receiving server must securely preserve last accepted sequence outside this module.
- `test/replica-contract.test.mjs` — Unit cases for exact schema, signature, replay, cache fallback and failure of finance cloud writes.
- `getReplicaAccessMode`: authenticated clients may read directly from the main server; if main PC is offline, a previously verified cloud mirror is read-only and flagged stale. It is a pure policy helper and does **not** grant any user permission or establish a network connection.
- `getRemoteSyncAcceptance`: five additional **pilot** prerequisites, all explicit boolean evidence, are separate from the established five full-school release blockers. No API, database migration, networking, payment posting or production configuration is included.

## Consolidated remaining repairs — require actual installed Windows source

1. **V78 operational role authority**: Director supervises all accounts and sees reports, pupil balances, bursaries and academics but may not collect fees/materials, issue payment receipts or enter marks; Bursar and Deputy collect fees/materials; authorised teachers enter marks only for assigned classes. Check API *and* every relevant UI control under real roles.
2. **V79 navigation**: Back/Forward/Home coordinate Dashboard and workspaces; no cross-account browser history; Sign Out separate. Already reported as installed source, but still needs browser acceptance.
3. **V76 receipt controls**: Formats 58×80, 80×80, 80×100, 82×100, longer options, A4, custom; default, use-until-changed, preview and print driver compatibility. Previous V76 installer **stopped safely** due unexpected `public/bursar.js` drift; do not force old source over new.
4. **Finance workspaces**: separate Income A (school fees, meals, boarding, uniforms, approved school charge), Income B (graduation/trips, Western Paradise, mock/pre-mock, municipality), Expense A (food, firewood, salaries, medical, development, maintenance, sanitation, supplies, communication, transport, academics, miscellaneous), Expense B for activities; compact cards and verified summaries. Director oversight only.
5. **Academics**: divisions `I II III IV U X`; Math F9 one-division downgrade; English F9 two; English P8 one; `X` for missing required examination. Division aggregate cutoffs remain unseeded in known local migration and must be verified before computing. Nursery and P1–P5 complete-report positions with tie handling; P6–P7 division/aggregate only per approved prior rule. Academic records remain immutable where required. No invented cutoffs or grades.
6. **Single learner editor**: guard and parent fields editable directly through proper authorised services, not cross-workspace links except Parent code/phone/PIN login. School requirements collected individually by authorised Bursar at office; director can view.
7. **Protected backup and restore**: private CA/TLS; encryption, hashes, retention, restore into disposable PostgreSQL clone; Director confirmation for actual restoration; no upload of unencrypted learner data.
8. **Cloud gateway and read-only mirror pilot**: each device independent Internet; per-device registration, session revocation, least privilege, rate limiting, signed updates, cloud outage fallback; force clear stale-data banner. Main PC original DB is authoritative. Never duplicate receipt/payment identities.
9. **Full school parity and installer**: five blockers: frontend integration, API parity, hosted dependencies, offline sync, multi-device acceptance. Do not clear without independent Windows/Android + 30-device + outage + role acceptance. Sign Windows EXE and Android APK, verify hashes and rollback, then publish official downloads on the installation centre. Unverified download buttons stay disabled.

## Highest risk still unresolved

Prior read-only comparison found 484 local/cloud learner source IDs aligned, but **9 local posted payments vs 8 cloud**, with receipt identities unverified. Finance automatic synchronisation remains disabled. Earlier Windows local migration lineage reached 140 applied, older GitHub post-095 lineage may differ. Do not run unrelated migrations or overwrite working PostgreSQL.

## Next verified input

The user previously generated `CORNHILL-V78-ACTUAL-UI-SOURCE-REVIEW-20261129-005656.zip` on the Windows computer. This exact ZIP is not available in the current chat attachment collection. The user's next action is to check the ZIP for any embedded credentials/private data and attach the source-only review, **not** a database backup, `.env`, student records or finance ledgers. Do not generate a new blind source-replacement ZIP without reviewing this current installed snapshot.

## Acceptance conditions

Every change: reproducible diff against exact Windows source; backups/rollback; source syntax and automated tests; independent read-only database preflight; disposable clone tests for migration; manual role-account acceptance; documented pass/fail and blocker disposition. No payment/test receipts in production merely for testing. Main local Windows computer continues running when the cloud and installer centre are unavailable.

**No actual network sync, file uploads, database writes or finance records are changed in V81.** Formal full-system blockers still 0/5 independently verified.
