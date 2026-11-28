# CORNHILL V88 — stamp image integrity and real installer-source audit

**Source:** Director-supplied V87 private stamp review ZIP and V87 release inventory JSON, 29 November 2026 (Uganda time). This is a safe investigation and release specification, NOT a signed stamp renderer, school database change, final installer, or completed acceptance.

## Findings (confirmed)

- `cornhill-school-stamp.jpg` and `cornhill-headteacher-stamp.jpg` in the uploaded archive match the hashes in the uploaded V87 inventory, but **both JPEG streams are incomplete**, without a terminating EOI marker. The 9,795-byte school stamp does not open in PIL or FFmpeg. The 6,566-byte Headteacher stamp only renders as invalid/blank under permissive decoding; neither is safe as an authoritative school seal/signature master. JPEG headers alone are insufficient.
- Both image byte streams match exactly the blobs found under `assets/` in the **public** GitHub repository. The fact that images were supplied through GitHub does not make them valid or private. Do not place them in school report cards, ZIP installers, Vercel, a public repository or parent portal.
- The inventory reports `softwareFiles: []`, `realDevicesTested: 0`, `ownerDatabase: NOT_QUERIED`, `cloudFinanceWritesEnabled: false`, and five release blockers still open. A zero-element list means the **inventory collector found no EXE/APK candidates**; it does not prove no binary exists elsewhere on disk.
- GitHub `native/cornhill-shell/src-tauri/tauri.conf.json` still uses `build.frontendDist: "https://cornhill-school-swart.vercel.app/"`. This native Tauri shell **wraps the hosted web service**, so even a successful Windows installer or Android APK built from that unchanged config would NOT package the current local Windows school server or free it from hosted dependencies.
- `local-server/windows/Install-CORNHILL-Local.ps1` is a developer database/runtime setup script requiring PostgreSQL 17; this must be treated separately from a tested consumer installer with verified upgrades, rollbacks, recovery and signed school software.

## Stamp authority and adjustable dates

Obtain a legible original scan or photo of the actual school stamp and the Headteacher stamp/signature, **without creating new fake ink, words, seals, dates or signatures**. Recommended 300–600 dpi PNG, full impression and white background, at least 1000 px across where practical, photographed/scanned without glare. Verify name, placement and authorization with the actual Headteacher and Director.

Keep raw masters immutable and stored **privately on the main Windows computer with encrypted offsite backup**. Create print derivatives only from validated originals. Generate the **date as separate, editable text in DD/MM/YYYY at authorised print preparation time**, not by rewriting ink pixels. Preserve the Director's requested school-stamp placement toward the upper right and the Headteacher's stamp adjacent to Headteacher remarks, while retaining the original report-card layout. After authorised report issuance, any stamp date or sign-off change must generate a new audited revision, never silently alter a saved historical report. Record actor, role, authorised approval, document version, date, stamp master hash and print event. Never render or automatically apply an unverified signature.

## Packaging architecture needed for independent Internet devices

1. **Main Windows school server:** signed installation bundles the reviewed local UI/API and PostgreSQL service prerequisites/configuration without any database or student records in public binary; preserves existing original DB, includes encrypted backup and tested clone restore. Use strict update/rollback and verified TLS.
2. **Windows/Android staff clients:** signed applications with independently provisioned device registration and authenticated provider-neutral HTTPS gateway connection. Clients use own Internet; are not mere Vercel webview wrappers. Cloud optional for read-only stale fallback; local server remains authoritative. Restrict data by role and guardian scope.
3. **Cloud finance:** hard stop on posting or automatic reconciliation pending verification of the existing 9 local vs 8 cloud payment identity mismatch.
4. **Installer site:** publish only verified binaries after role, restore, gateway, 30-device, and outage tests; supply SHA-256, signing status, release date and rollback instructions. Never put private stamp images or school records into the public build.

## Release gates

The five official flags remain blocked:
- frontend_not_integrated
- school_api_parity_incomplete
- hosted_dependencies_pending
- offline_sync_not_accepted
- multi_device_acceptance_pending

Do not mark any as ready based on static tests, plans, UI labels or unsigned binaries. V88 stage is source review and guard tests only. All real school finances/data unchanged.
