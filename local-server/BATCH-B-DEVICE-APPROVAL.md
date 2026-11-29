# Batch B: device approval candidate

Server-side proof-of-possession and Director approval contract using existing staff authorization helpers. Includes per-account binding, challenge expiry/replay denial, key separation from account credentials, rejection/revocation and bounded storage. Test-only in-memory implementation; no HTTP route, persistent registry, platform key custody, rate limiting across processes, or production deployment. A fresh authenticated staff principal from the real auth service is mandatory. Device proof never grants school sign-in or sync rights. Parents remain separate and are not enrolled through this flow.

Production needs a durable restricted database repository with transactions, audited Director decisions and deletion/retention policy, native OS key stores, actual authenticated integration and school-controlled reachable HTTPS infrastructure. All five formal release gates remain open. No real school data or keys in GitHub.
