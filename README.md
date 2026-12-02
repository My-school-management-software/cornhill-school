# CORNHILL synthetic Android validation

This snapshot contains the Android client, its shared validation controls, and synthetic tests for enrollment, queued marks, relay transport, journal reconciliation, update verification and recovery. It includes source and a relay configuration template with reserved example addresses.

The Linux job runs the isolated tests with Node.js 24 and OpenSSL. The ARM64 Android job checks the validation package ID, minimum API, signature and checksum. Its artifact uses the reserved hostname `chs-validation.example.test` and is suitable for build and package validation. Connected acceptance requires a separately reviewed synthetic authority, valid TLS, approved relay and session configuration, and supervised physical testing.

Run local build-preparation and synthetic tests from the source root with:

```text
node --test
```
