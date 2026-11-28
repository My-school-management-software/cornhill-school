# CORNHILL V78 — Five-server-file Director oversight guard and exact local UI-source collection

Date: 29 November 2026 EAT. This file documents a staged **Windows ZIP artifact**, not a merged GitHub deployment or confirmed installation on the Director's PC.

## Why V77 stopped

The Director's PowerShell output confirmed **22/22 V77 synthetic tests passed**, but the seven-file installer refused at `public/bursar.js: expected a single compatible source anchor`. The installer reports **no school source files changed**. V76 likewise refused to overwrite a different installed `bursar.js`. The exact current school Bursar JavaScript has changes not present in the previously reviewed V75 baseline; blindly resetting it would be unsafe.

The user then started the CORNHILL HTTPS server successfully at `https://localhost:4174` (loopback-only), but it is **still the previously installed code** until a new safe patch is actually applied and the active server is restarted once.

## Staged V78 artifact

The associated ChatGPT conversation contains `CORNHILL-V78-SERVER-ROLE-SAFETY-AND-UI-REVIEW.zip`, built directly from the V77 patch engine with ONLY these **five server files** in its authorized installation list:

- `src/security/authorization.mjs`
- `src/security/finance-http-handler.mjs`
- `src/security/school-requirements-http-handler.mjs`
- `src/security/admissions-http-handler.mjs`
- `src/security/staff-workspaces.mjs`

**The installed `public/bursar.js` and `public/academics.js` are untouched by V78.** This avoids the exact V77 conflict. The five-file installer checks all anchors and syntax **before edits**, creates full source backups and rollback hashes, and requires the active server to be restarted separately.

After source install and restart:
- Finance payment posting, credit allocation and routine receipt reprint cannot use the Director's historical broad permission grants.
- Direct academic marks entry is for explicitly authorised teacher roles, not Director.
- School Requirements material collection/handover and materials intake during admission are limited to Bursar/Deputy Bursar; authorised school catalogue management remains a separate action.
- Director retains authorised financial report and learner-account read-only access and academic results oversight. UI may still erroneously show payment and marks forms until source-specific V79 interface repair. **Visual hiding is not an authorization boundary.**

V78 stages a **source-only review ZIP** of the exact current Windows `public/bursar.js`, `public/academics.js`, `public/bursar.html`, `public/academics.html`, manifest only. User reviews it for embedded private data before sharing. Do not ask for or collect `.env`, DB dumps, learner sheets, receipts or PINs.

## Verification completed outside the user's Windows PC

- **13/13 focused V78 security/compatibility unit tests pass.**
- Simulated read-only five-file dry-run on the previously reviewed local-source snapshot: **five compatible files**.
- Simulated five-file installation with a synthetic Windows-style home directory: success, backup and report generated; subsequent repeated dry-run says ALREADY_PATCHED.
- Original user's Windows V77 attempt: safe stop, no files changed. V78 Windows installation not verified.

## Remaining tasks

1. Execute the guarded V78 package on working Windows source with one command. **If any source differs, stop; do not bypass.**
2. Stop the original `npm run start:auth` in its own PowerShell window via Ctrl+C and start exactly one new CORNHILL process. Avoid `EADDRINUSE`.
3. Verify Director's signed-in session cannot post payments/marks or receive materials even if the old UI still displays the buttons. **No real school financial or academic transaction to be made as a test.**
4. Review exact Bursar/Academics UI sources and prepare separate protected UI patch to remove/disable direct-operation controls for Director.
5. Reconcile V76 receipt paper-format settings against the newer actual finance source.
6. Division code `I, II, III, IV, U, X` and Nursery/P1–P5 positions remain **source-only academic review**, not activated as report-card or division database changes. Existing 140-migration Windows lineage remains protected; 9 local/8 hosted posted payments still lack verified identities.

The five formal full-release blockers remain **0/5 independently accepted**. The staged V78 archive is a **partial safety repair**, not a complete school software release or EXE/APK.
