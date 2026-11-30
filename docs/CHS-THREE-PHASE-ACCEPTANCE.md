# CHS-SOFTWARE-001 consolidated acceptance plan

## Phase A — authenticated sync and guardian access
- Pilot: actual four-message synthetic HTTPS roundtrip passed; authenticated RPC database authorization rehearsal passed using synthetic JWT claim contexts.
- Existing academic journal remains authoritative. A transport acknowledgement does not prove an academic or finance commit.
- New cycle bridge connects the authenticated RPC contract to the existing envelope and durable cycle interface, with explicit persistent slot reservation dependency. Do not substitute an in-memory reservation for real persistence. An oversized envelope is rejected; batching and retention must be addressed.
- Before enrollment: independently verify real Supabase Auth sessions, revoke sessions and pairings, device possession proof, per-device secure key storage, expiry, durable allocation and rate/storage budgets.
- Guardian release requires verified learner-code/guardian-number/PIN authentication, current scope checks, consent, session revocation, and synthetic cross-family negative tests. No school data in pilot.

## Phase B — installers and updates
- Keep Windows/Android validation packages separate from release builds. No release links until platform signatures and signed update manifests are independently verified.
- Do not open the existing native shell's network permissions broadly; integrate narrowly scoped authenticated client with protected native key storage first.
- Test fresh install, upgrade, rollback, offline launch, rejection of tampered packages, and update interruption on isolated devices. Installer website remains status-only.

## Phase C — physical acceptance
- Authorized school administrator approves synthetic testing only, with separate test database and verified backup/restore.
- Test main Windows computer and two physical devices on independent networks, restart, reconnect, duplicate retry, offline backlog, permission removal, and parent isolation. Then run 30+ device capacity acceptance with bounded load.
- Check admissions, fee collection, reports and academic workflows using synthetic records, and compare authoritative data after reconnect.
- All five formal gates remain blocked until evidence from the exact working installation is independently reviewed. No production migration, school records or credentials are requested by this plan.
