# Security and decisions

## Security requirements and release gates

- Scope every read and write to a workspace checked from the authenticated identity. Enforce admin and reviewer permissions on the server. Test with unrelated workspace IDs for uploads, runs, cases, AI requests, and exports.
- Use a mature authentication implementation with secure password hashing or a managed identity provider. If using browser cookies, use Secure, HttpOnly, SameSite settings and protect state changes against CSRF. Rate limit sign-in and expensive endpoints.
- Store original files privately. Use server-generated storage keys, reject unsupported file types, cap size and row count, and ensure malformed files cannot corrupt finalized data. Escape untrusted cells in exported CSVs to prevent spreadsheet formula execution.
- Minimize stored and transmitted data. Ask for transaction references and necessary business fields. Keep secrets, source rows, customer details, and unmasked bank information out of logs and model requests.
- Provide workspace-scoped deletion of imported files and derived records under a documented retention policy before any live-data pilot. Keep the public demo on synthetic data.
- Enforce backend validation for AI results. Treat uploaded field values as untrusted data, pass a small evidence payload, accept only the expected structured fields, and verify referenced row IDs against the selected case. Display computed amounts and source evidence from application data.
- Use TLS, least-privilege service identities, and managed secret storage in the deployed app. Set limits on AI calls and worker attempts.
- Audit workspace access changes, uploads and deletions, and case status changes. Record actor, action, and time without copying underlying financial data into the audit trail.

## Verified through Phase 3

- The workspace integration test checks that unrelated users cannot read imports or mappings, reviewers cannot manage members, and revocation removes access. The test also checks that a request from an unauthorized origin is rejected. [Workspace integration test](tests/workspace.test.ts)
- The queue integration test checks that another workspace cannot read findings or create a run using foreign uploads. It also verifies that partial results from an expired attempt stay hidden. [Run integration test](tests/runs.test.ts)
- Phase 3 cases, actions, explanation requests, and exports are workspace scoped. Tests cover foreign case IDs and export isolation. CSV export quotes fields and neutralizes formula-like text while preserving numeric values.
- Hosted account enrollment, import deletion and retention, and review of any future hosted model provider remain release gates. Use synthetic data for local demonstrations.

## Decision log

### D01 · Keep application code in MERN and TypeScript

**Accepted.** React, Express, Node.js, and MongoDB cover the web app and worker with one language. Keep the computation module independent of the HTTP framework so fixture checks can run directly.

### D02 · Launch with CSV and two commerce workflows

**Accepted.** Payout and refund reconciliation share the same data and analyst queue. Use a bank export when claiming that a deposit was verified. Inventory and live imports follow after the first release.

### D03 · Use deterministic rules for decisions and AI for investigation

**Accepted.** The engine owns match status, calculations, and evidence selection. AI summarizes evidence and offers next checks. Reviewers approve ambiguous matches and own case resolution.

### D04 · Keep input snapshots and provenance

**Accepted.** A run records finalized upload IDs and checksums, a copy and checksum of each mapping, reporting dates, and the algorithm version. Source references support explainability. Deletion follows workspace data policy.

### D05 · Grow infrastructure in phases

**Updated in Phase 4.** Deploy the API and MongoDB queue worker together for the synthetic demo. Store bounded inputs in the dedicated database. See D10 for the hosting and enrollment decision.

### D06 · Use opaque browser sessions

**Implemented.** Use Node's scrypt password hashing, random session tokens stored as hashes, and a seven-day MongoDB expiry. Use HttpOnly and SameSite=Strict cookies and reject changes from origins other than `PUBLIC_ORIGIN`. HTTPS origins enable Secure cookies. Reviewers receive access through named workspace membership. Granting or revoking access records the actor and time with the membership change.

### D07 · Store bounded Phase 1 imports in MongoDB

**Implemented.** Keep original CSV bytes, author, checksum, and normalized rows in one upload document so validated imports can finalize atomically. Limit file size and row count. Private external storage and import deletion policy stay on the deployment path.

### D08 · Publish only the winning worker attempt

**Implemented.** MongoDB claims are scoped to one attempt token and a lease expiry. Finding writes are private to their attempt until a conditional update publishes it. Run endpoints enforce membership, then filter by workspace and published attempt. Use a workspace-scoped idempotency key and request fingerprint for submissions. Do not log row contents on worker errors.

### D09 · Keep model input bounded and verify its output

**Implemented.** The optional model adapter uses a loopback-only endpoint with a timeout. It sends finding group and status, amount availability, and limited evidence metadata such as source type, entry type, and amount. It excludes filenames, references, comments, account details, and raw CSV rows. The model selects from a fixed list of next checks and numeric evidence IDs. Reject malformed output and unsupported selections. Render facts from the reconciliation engine. Explain requests are rate limited and concurrent requests from the same user are rejected.

### D10 · Use a private database and one-time enrollment for the hosted demo

**Implemented in the deployment package.** The production container runs without root and sits behind the HTTPS proxy. Production enrollment consumes a code tied to one email address and expiring after 24 hours. Store only the code hash. The operator proves delivery by sending the code directly to the intended recipient. Production sign-in and sessions reject unenrolled users. The test covers missing, expired, mismatched, and concurrently reused codes.

Use a dedicated demo database with restricted network access. Retain original bounded CSV and normalized rows in MongoDB for atomic finalization. Leave the model unset in the production package unless a local model runtime is configured. The demo uses synthetic data.

Phase 4 upgraded `csv-parse` to the patched 7.x release. The production dependency audit reported zero known vulnerabilities after the update.

### D11 · Keep the portfolio release local

**Accepted.** Use local MongoDB and synthetic files for the demo. GitHub carries the source and synthetic fixtures. Future scheduled imports use a local read-only source. The hosted package and host-specific security checks remain reference material.

### D12 · Schedule one read-only inventory source per app instance

**Implemented.** The operator configures an absolute folder and workspace ID. Only the fixed `inventory.csv` file is read. The reader checks file identity and size and rejects linked sources. The web API accepts no filesystem paths. Workspace members see status and admins can request a retry. Source files stay in the operator's folder. The UI reports validation line and field without exposing local paths.

## Open decisions

The [portfolio walkthrough](README.md#guided-demo) uses the bundled synthetic downloads and a local user account.

- Verify external export headers, source cutoff semantics, and settlement identifiers before adding a live data connector. The Phase 0 contract is for synthetic imports.
- Choose the local demo model when available. Review retention and access settings before considering any hosted provider.
- Confirm the hosting account, domain, Atlas access, alert destination, and delivery process for enrollment codes before external release. Local development still allows ordinary sign-up.
- Set retention, file limits, and currency scope defaults before accepting pilot data. Use INR for the initial synthetic demo.

Add new decisions with the status, alternatives considered, and the impact on implementation.
