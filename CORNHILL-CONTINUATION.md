# CORNHILL C4–C7 continuation

Worktree `C:/Users/hp/cornhill-school/local-server/.tmp/chs-001-final-integration-worktree`, branch `codex/chs-001-final-integration`. Starting commit `01a937de7a81ba1d633c2a945a4a2bd627a43af6`. The path with `local-server.tmp` did not exist on this computer. Preserve the other modified and untracked work already in this worktree. Review and commit only explicit milestone paths.

## Milestone 1 • Windows and recovery engineering

- `local-server/desktop/{package.json,package-lock.json,main-release-build.cjs,shell.cjs}` prepares MAIN 0.1.16 with Electron 45.6.0 and the existing production identity. The app checks the approved update channel at startup when production trust is provisioned.
- `local-server/src/{software-update.mjs,windows-validation-package.mjs,production-update-install.mjs}` provides HTTPS origin restrictions, RSA manifest verification, separate publisher pins, staging, and a queue-gated installation and rollback coordinator. Signing keys and publisher pins are intentionally empty until school approval. Live Windows installation, protected maintenance evidence and rollback adapters are pending.
- `local-server/scripts/{stage-main-windows-release,review-main-windows-installer,prepare-production-update-manifest}.mjs` stages source, extracts the NSIS payload for review and prepares signed release metadata using a detached administrator signature.
- `local-server/scripts/{run-native-pilot-regression,verify-isolated-transfer-finance}.mjs` gives the nested synthetic restore procedure a sufficient bounded budget. The first run timed out at 120 seconds. The retry verified all 142 migrations, backup integrity, roles and synthetic history.

Milestone commit identifiers and final artifact hashes are recorded below after verification.
