# CHS Software — installer integration candidate
This directory supplies a public-data-only status contract for integration into the existing installer site. It is not a replacement website and is not deployed. No student, staff, payment, credential, backup or production package data is stored here.
The status module intentionally cannot return a download URL or enable updates, even if a manifest claims to be released. A later reviewed signed-package distribution implementation is required.
The production software remains CHS-SOFTWARE-001 for CORNHILL NURSERY AND PRIMARY SCHOOL. Keep the existing database, application IDs, backup history and production website unchanged.
The V126 workflow builds a separate ARM64 debug validation APK with the CHS display name. It has no login capability and must not be distributed to staff or parents. It uses the existing verified V124 SDK setup. This is not the signed release APK.
Run node --test native/cornhill-shell/test/startup.test.mjs installer-integration/release-status.test.mjs.
