# CORNHILL Final Automated Acceptance Matrix

Synthetic automated acceptance is separate from physical and production acceptance.

| # | Requirement | Evidence | Automated status |
|---|---|---|---|
| 1 | Restored isolated school workflows | 143 migrations plus admissions, finance, receipts, academic, staff, guardian and archive workflow rehearsal | Passed |
| 2 | Individual and bulk admissions and learner transfer | Transactional workbook, replay, rollback, LIN conflict and progression tests | Passed |
| 3 | Exactly-once finance posting and duplicate receipt prevention | Idempotency-key, payment recovery, receipt snapshot and reversal tests | Passed |
| 4 | UNEB and competency grading | Nursery, P.1-P.3, P.4-P.7, aggregate, division and class position tests | Passed after migration 143 reconciliation |
| 5 | Conflict and stale-record detection | Baseline mismatch, stale preview, duplicate operation and changed record tests | Passed |
| 6 | Offline encrypted application restart | DPAPI/Android Keystore, queued marks and restart/reconciliation tests | Passed synthetic |
| 7 | Device registration, revocation and authority | Synthetic enrollment, approval, stale approval, revocation and journal tests | Passed |
| 8 | 32, 50 and 100 synthetic clients | 32 application/session and 32/50/100 queue client tests | Passed |
| 9 | Guardian, class and staff permissions | Cross-class denials, guardian isolation/revocation and role-gated handler tests | Passed |
| 10 | Android review source and workflow | ARM64/ARM32 targets, separate identity, synthetic authority/relay, Keystore staging and private review workflow | Source and workflow passed; APK execution and artifact verification require authorization |
| 11 | Windows and source artifact safety | x64 payload, 143-migration manifest, private-key scan, unsigned review status and Git scope review | Passed automated; production signing remains approved-administrator work |

## Physical acceptance not claimed

One Windows computer, one compatible Android phone, independent internet connections and the relevant printer are still required.

## Production acceptance not claimed

Adult-administrator approval is required for signing, publication, production installation, actual database migration and school-record transfer.
