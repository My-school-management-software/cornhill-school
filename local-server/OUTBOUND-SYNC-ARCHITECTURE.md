# CHS-SOFTWARE-001 — revised outbound synchronization architecture
School-owned Windows PostgreSQL remains authoritative. Local/LAN operation does not depend on an internet relay. Staff clients and the main PC each initiate outbound HTTPS connections to a replaceable mailbox service. No permanent inbound gateway, public school PC address, router modification or public database listener is required. The relay is still a reachable external service and may have limits or costs.

## Separation and safety
- Per-device and per-direction encryption keys, protected local key storage and authenticated device provisioning. Device registration is approval of a staff device for a specific account, not a substitute for sign-in and not location tracking.
- Existing sign-in and role/class/subject authorization stay in force. Remote academic operations are queued; the authoritative main PC verifies current permissions, operation IDs and conflicts before commit. Relay transport acknowledgement is never an authoritative commit receipt.
- Official financial receipts and balances require authoritative transaction confirmation. Do not treat offline cash entries as posted transactions. Preserve pending drafts and mark stale reads.
- Parents use normal browser sign-in and their existing verified learner code/phone/PIN flow. A separately reviewed, minimal guardian read projection must enforce approved learner relationships, revocation, freshness and retention. No unrestricted staff mailbox or database access. A browser portal needs its own reachable service even with outbound-only synchronization.
- Do not deploy production information to a provider until authorized adult school administrators approve terms, privacy, data handling and key custody. Keep provider adapters replaceable and backups/restoration independent.

## Initial implementation
The new envelope module encrypts bounded payloads using AES-256-GCM with authenticated routing metadata. It is provider neutral. It does not perform networking, authenticate users, persist queues, prevent replay by itself, provision keys, or commit records. Durable message identity/deduplication, retry, authenticated authoritative receipts, key rotation, revocation, cloud retention, staff-scoped snapshots and guardian projections are next. Metadata (opaque mailbox ID, direction, times, traffic size) remains visible to the relay. The provider cannot read payloads if endpoint keys remain private. No school data or keys included in repository.

Existing gateway proof code is retained as optional direct connectivity research, not a compulsory production dependency. Existing readiness flags remain unchanged pending acceptance of the replacement architecture. No modification to the actual Windows installation or database.
