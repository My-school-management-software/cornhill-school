# CORNHILL V77 — Director oversight-only, Bursar operations, academic divisions and class positions

**Director correction received:** 29 November 2026 EAT. **Priority:** privilege separation is a security issue, not just a navigation design preference.

## What was wrong

The Director opened the local Finance workspace and saw a working-looking **Record payment and issue receipt** form, learner credit-allocation forms, and full finance payment controls. The V75/V76 designs did not adequately separate Director oversight from operational collection. Roles granted in the historical school permission catalogue included `finance.payments_record` and `academics.marks_enter` on the Director principal; a form's visibility does **not prove a posting succeeded**, but the API must deny these actions regardless of any stale broad role grant.

V76 installer reported a source mismatch in **public/bursar.js** and **stopped safely with zero file changes**. Never disable checks or force the older V76 files on top of newer local source.

## School role authority (Director-approved behaviour)

| Action | Director | Bursar/Deputy | Assigned teacher |
| --- | --- | --- | --- |
| Learner balances, payments and reports | Read, investigate, oversee | Read and operate | Only explicitly permitted |
| Record fees / issue payment receipts | **Deny** | **Allow if existing explicit permission** | Deny |
| Allocate retained payment credit | **Deny** | Allow if existing explicit permission | Deny |
| Routine receipt reprints | **Deny** | Allow if explicitly permitted | Deny |
| Edit approved fee schedule / review bursaries | Manage or oversee by existing permissions, no collection | Existing permissions | Deny unless explicit |
| Collect learner's physical scholastic materials | **Deny** | **Allow if authorised**, at the School Office | Deny |
| Teacher withdrawals from learner materials | Oversight | Inventory accountability | Assigned-class requests only after approved custody ledger, not yet active |
| Record academic marks | **Deny** | Deny | Allow if explicitly permitted for assigned classes |
| Review academic performance, divisions and results | Allow by existing permissions | No automatic change | Assigned-class read/entry if permitted |
| School material requirements *catalogue* configuration | Existing management permission (separate from collection) | Existing rights | Read only where permitted |

**Office location ≠ user role:** Materials can physically arrive at the School Office while the system records receipt under the authorised Bursar/Deputy Bursar staff account.

## V77 safety patch staged as local ZIP in ChatGPT

`CORNHILL-V77-DIRECTOR-OVERSIGHT-ROLE-GUARD.zip` was built from the installed local V54 finance+academics source, V63 school materials/admissions/staff navigation, and V75 Bursar UI. Patches exactly seven sources with strict anchors, Node syntax checks, 22 focused source/policy tests, SHA-256 package manifest, Windows PowerShell 5.1 BOM-safe wrapper, complete source backup/rollback, no migrations, no real financial/learner writes.

- `authorization.mjs` operator-role gate refuses payment posting, credit allocation and receipt-reprint for Director or non-Bursar accounts regardless of historic grants; marks entry is teacher-role only, Director barred.
- `finance-http-handler.mjs` retains Director reports and read-only learner account/statement routes without reintroducing payment posting permission.
- `school-requirements-http-handler.mjs` refuses collection/handover/clearance unless Bursar or Deputy Bursar (but leaves materials catalogue management separate).
- `admissions-http-handler.mjs` prevents physical materials intake in the same admission request under a Director/Office/non-Bursar session; learner admissions may proceed without supplied material intake.
- `staff-workspaces.mjs` displays Fee collection as an explicitly authorised Bursar daily task. Director retains Finance reports.
- `bursar.js` hides Director collections and retained credit actions, preserves read-only account reporting and Director statements.
- `academics.js` hides mark editing controls in Director account. Backend authorization is also deny-by-role.
- **Source-only**, not activated in school PC until user installs and restarts the one running server. Tested via local Node synthetic installation; 22/22 focused tests and syntax checks passed. Repeated application is detected and avoids duplicate edits. **Real browser/API acceptance after restart still required.**

The patch addresses the named school APIs, but **a separate exhaustive review is needed** for every hosted/local route and PostgreSQL SECURITY DEFINER function. Never assert the whole system has been privilege-audited based on seven patched sources alone.

## Academic divisions and position corrections (not live)

User-required display codes: **I, II, III, IV, U, X**. `X` means missing one or more required examination marks; `U` means ungraded. Math F9 downgrades one division, English F9 downgrades two, English P8 downgrades one. Apply subject rules *after verified base aggregate band* and never claim a division if the band cutoffs remain unconfigured.

The old `095_local_academic_results_and_progression.sql` source explicitly says division aggregate cutoffs are **not seeded**. V61 local read-only audit found **zero materialized academic_report_cards** on the working local database; that does not imply zero source assessments/marks, and does not establish what the hosted version displays. A separate actual-DB read of `academic_division_bands` is needed to determine configured rules. Do not fabricate division I–IV cut-offs or auto-write records.

Positions: Nursery (Baby/Middle/Top) and P1–P5 should show rank when a complete authorised class assessment is available. Rank ties using shared positions; incomplete learners are not ranked; display missing data appropriately. The previously approved school preference was **P6 and P7 aggregates/divisions, without class positions**. Discuss and explicitly update this rule only if the Director changes it.

The V77 ZIP includes **`academic-policy-source-only.mjs`** with the display code mapper, English/Math adjustments, and tie-aware class ranking logic for future integration. **It is test-only: NOT installed into the active grade/report-card generation**, pending verified division cut-off rows, complete assessments, class acceptance and backend integration.

## Next acceptance

1. Install guarded source-only V77 patch and **restart the existing port 4174 CORNHILL server once**. Do not run a second copy (previous EADDRINUSE).
2. Test Director: Finance may read verified learner balances and reports, but **no payment/receipt issuance/credit allocation**, and Academics marks cannot be edited. Do NOT make a real payment to test this.
3. Test Bursar: Fee Collection appears prominently; real receipt/materiel changes only after explicit approval and an authorised role.
4. Test staff: Teachers can edit only assigned class assessments where permitted; other roles see results without marks-write buttons.
5. Read-only actual academic band and report generation integration audit, and controlled clone rehearsal for division/position updates.
6. Rebase V76 receipt format settings on the *exact newer* V77 Bursar source to resolve the legitimate source-mismatch stop; do not force V76 as-is.
7. Release blockers still **0/5 independently cleared**; 9 local vs 8 cloud posted payments unresolved, cloud financial sync disabled.
