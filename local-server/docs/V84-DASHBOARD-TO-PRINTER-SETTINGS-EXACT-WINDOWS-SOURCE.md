# CORNHILL V84 — Dashboard-to-Bursar receipt printer link

Evidence: User's successful V83 source collector result `SOURCE_FILES=8`, `READINESS=blocked`, zero database/finance/cloud/migration writes, file `CORNHILL-V83-DASHBOARD-SOURCE-20261129-014233.zip`.

## Review of exact installed Windows sources

- `public/app.html`: the main Dashboard Settings launcher currently exposes School Preferences, Report Card Settings, official school-wide receipt policy and legacy 58/80 mm paper width, but lacks a link to the new V82 printer choices.
- `public/app.js`: the authenticated `[data-permission-any]` guard controls the visibility of links; original Back/Forward/Home delegates to `window.cornhillNavigation`, preserved by V79.
- `public/offline-status.js`: V79 shared route stack and protected navigation exist.
- `public/bursar.js`: V82 defines task `printer` and maps the deep link `#v82-printer-settings`, while `v75CanAccess` and the signed-in finance session restrict destination access.
- `src/full-school-readiness.mjs`: five exact full-release blocker codes are present. `src/https-server.mjs` passes no evidence into `getFullSchoolReadiness()` at the readiness endpoint, so readiness remains properly `blocked` unless independent acceptance is implemented; never falsify status by setting booleans.

## Staged V84 artifact

`CORNHILL-V84-DASHBOARD-PRINTER-SETTINGS-LINK.zip` produced in ChatGPT. **No school Windows installation yet.** Uses current V83 `app.html` SHA-256 `f10dbef2ab50a0fc3f35a701589b2bd7d4034af649eef2cf4aa6fed2e027793d` and exact V82 `bursar.js` hash `0af2e6442729147090be35a315422a9167565a12d5192a12fe94d1f9a93b0b65`; checks `app.js`, `offline-status.js`, `bursar.html` and `full-school-readiness.mjs` remain compatible.

V84 modifies **only `local-server/public/app.html`**, installing three permission-gated, initially hidden links to `/bursar#v82-printer-settings`:

1. Settings launcher: Receipt printer settings tile.
2. School preferences: Advanced receipt printer settings.
3. Existing Director official receipt-layout settings: Open device printer settings, separate from official approval.

All links are guarded with `data-permission-any="finance.reports_read finance.payments_record finance.receipts_reprint"` and then pass through the existing V82 Bursar server-side authenticated access check. Director may change **device-local printer preferences** and approve official school-wide receipt appearance through an independent audited workflow but may **not collect payments**. No fee-collection links are added.

The Windows PowerShell 5.1 installation script requires exact source hashes, runs **19/19 focused Node source tests** before copy, backs up the original `app.html` and checks output hash with rollback on error; no database/payment/cloud writes. It prints a read-only readiness status after installation, or `READINESS=COULD_NOT_VERIFY_LOCAL_SERVER`. Static HTML updates normally require Ctrl+F5 but not a server restart. Read-only source checks have been done in the model environment, not yet on the user's Windows.

## Remaining work and release boundary

0/5 formal blockers independently accepted. User requires the main original Windows PostgreSQL computer, separately installed Windows/Android clients each using independent Internet, a provider-neutral HTTPS gateway, encrypted recoverable backups, and a quota-independent local system. 9 local vs 8 cloud posted payments are not reconciled. Cloud finance writes, offline finance sync and unverified EXE/APK releases must remain blocked. Require actual staff role and device acceptance, independently verified restoration on a disposable clone, and Director review before any working DB restore.

**This V84 patch does not implement cloud sync, backend division aggregate cutoffs, packaged Windows EXE or Android APK.**
