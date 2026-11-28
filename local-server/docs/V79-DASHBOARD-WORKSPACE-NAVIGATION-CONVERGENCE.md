# CORNHILL V79 — Unified Back, Forward and Home

Director requested 29 November 2026 EAT that the Dashboard Back/Forward/Home buttons and the staff workspace toolbar all work **together**, including stepping through visited authorised sections without accidentally reaching sign-in or a previous account. V69 previously forced Back directly to Dashboard and disabled Forward; the Dashboard V47 ribbon independently called unrestricted `history.back()` and `history.forward()`. These were inconsistent.

## V79 staged local Windows source-only package
`CORNHILL-V79-UNIFIED-BACK-FORWARD-HOME-NAVIGATION.zip` was created as a ChatGPT artifact from the Director's **installed V73** `public/offline-status.js` and **installed V71** `public/app.js`. It changes only those two source files and preserves compact V71/V73 role navigation, other GUI and V78 server-side authorisation rules.

A single bounded `sessionStorage` history for the current verified staff account/role dashboard tracks **sanitised same-origin section URLs** (no PINs, tokens, learner codes, or phone numbers in stored query parameters). New section links append visits, Back goes to the previous visited permitted screen stopping at Dashboard, Forward re-opens the next visited permitted screen after Back or Home; a fresh navigation removes an old Forward branch. Home opens the current role's own authorised landing Dashboard (Director `/app`; Bursar `/bursar`; DOS/Headteacher their existing role home). All buttons call the same `window.cornhillNavigation.move()` interface. No navigation action invokes `history.back()`, `history.forward()` or `/auth/logout`, and all jumps revalidate the authenticated account and check permitted server workspace destinations. Actual Sign Out remains separate and erases the navigation state.

The patched session identity uses stable principal type and ID rather than treating a renewed expiry timestamp as a different account. The app's session validation also accepts securely renewed expiry without falsely interpreting it as sign-out, while genuine expired/revoked accounts still require sign-in.

**Local tests:** Node VM simulation of Dashboard → Learners → Academics → Back → Back at Dashboard → Forward → Forward, Home/Forward interaction, forward-branch replacement, transient auth failures, sign-out reset, permission revocation and malicious external route rejection. **10/10 passed**; both complete JS sources passed Node syntax checks. A PowerShell 5.1 BOM-safe installer checks exact current SHA256 + payload/test SHA256, makes source backups and rolls back on failure. Browser/real-account acceptance on Director's Windows PC remains unverified.

## Critical deployment status

The user's V78 backend Director operation guard was **source installed but a server restart was required** in the latest report. V79 only updates static client navigation; to activate both correctly, stop the original process with Ctrl+C then start *one* CORNHILL `npm run start:auth` instance on HTTPS localhost:4174. Do not accidentally start two servers (previous EADDRINUSE). Clear browser cache with Ctrl+F5 on Dashboard, School Office, Academics.

The source patch does not change permissions, staff accounts, school records, marks, fees, payments, SQL migrations or cloud sync. The local 140-migration working database must not be migrated using the divergent V50/V70 100-migration GitHub lineage. No real Windows EXE/Android APK was published. Full-system release blockers **0/5 independently accepted**.
