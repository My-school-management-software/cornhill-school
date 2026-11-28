# CORNHILL V82 — Actual Windows source reconciliation and safe UI repair

**Source reviewed:** Director-provided `CORNHILL-V78-ACTUAL-UI-SOURCE-REVIEW-20261129-005656.zip` containing `public/bursar.js`, `public/bursar.html`, `public/academics.js`, `public/academics.html`; source hashes saved inside V82 package manifest. No user learner, payment or credential files were requested.

**Staged Windows artifact:** `CORNHILL-V82-CONSOLIDATED-UI-REPAIR.zip` (created in ChatGPT conversation). It is NOT installed in Windows and should not be merged directly over the divergent GitHub UI lineage. Contains a strict source-hash-bound, PowerShell 5.1 installer, source backups/rollback, four exact-source UI replacements, additive Bursar CSS, 35 focused tests, read-only academic policy references, one large Codex master finishing prompt.

## Source-level scope completed and verified

- Director Bursar UI no longer grants payment entry, credit allocation, routine receipt reprints/reversals or Fee Collection shortcuts merely due stale broad permissions. Director's permitted balances, statements, bursaries and finance reports remain visible. V78 backend denial is a separate already-installed source update; real-role API acceptance after server restart still required.
- Director Academics UI no longer offers Teacher Mark Entry; only explicitly authorised teacher roles can edit assigned classes; Director continues reviewing results and managing approved calendar actions.
- Receipt settings are a distinct Finance card and also accessible directly from standalone daily `/fee-collection`. Sizes: 58×80/100, 80×80/100/120/150, 82×100/120/150, A4, custom width/length; choose text, margins and spacing; set device default / selected until changed / temporary for one print / restore default. These are **device/browser-only** printer preferences, not ledger or server-approved receipt-template changes. Main Dashboard Settings entry remains pending exact current `app.html/app.js` review.
- The authorised Bursar Fee Collection workspace offers a selected-learner **read-only** scholastic/general materials summary (required, received, outstanding), retrieved only via existing protected GET School Requirements routes; no new posting/custody endpoint.
- Existing report-card division values are presented using I, II, III, IV, U and explicit X for missing exams, without fabricating unconfigured aggregate cutoffs. Nursery/P1–P5 historical comparison displays **provisional**, tie-aware ranks only for complete source marks; class-results previews show only with complete class coverage; missing official ranks are labelled not published, never silently saved. P6/P7 remain aggregate/division only. Separate source-only grade rule tests (Math F9 one division lower; English F9 two; English P8 one) are NOT activated against real school reports.

**Verification:** 35/35 focused Node tests pass; `bursar.js` and `academics.js` pass Node syntax; synthetic 1280px and 390px Chromium printer settings tests pass with no runtime errors/overflow. Windows real-device/role/receipt printer acceptance is still pending. No database, financial, learner, marks, migration or cloud data writes performed.

## Safety / next phase

- Windows installation checks exact four uploaded source SHA-256 hashes against live files, checks staged code and independent CSS hash, backs up original five files, attempts rollback on error. Stops if live files have changed. No forced overwrites.
- V78 operator role backend checks must be running after one server restart before relying on UI changes. Test with Director, Bursar/Deputy and authorised class teachers using READ-ONLY interactions; never post synthetic finance or mark records to production.
- Five full release blockers remain **0/5 independently accepted**. Pending: live API parity, backup restore clone drill, signed Windows and Android binaries, independent Internet/cloud gateway, offline/cross-device conflict handling, and 9-local vs 8-cloud posted payment identity reconciliation. Do not enable financial replication.
- V82 artifact includes ready-to-copy Codex finishing prompt for one coordinated batch, not claims of completed installers.
