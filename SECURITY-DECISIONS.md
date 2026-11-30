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

## Verified through Phase 2

- The workspace integration test checks that unrelated users cannot read imports or mappings, reviewers cannot manage members, and revocation removes access. The test also checks that a request from an unauthorized origin is rejected. [Workspace integration test](tests/workspace.test.ts)
- The queue integration test checks that another workspace cannot read findings or create a run using foreign uploads. It also verifies that partial results from an expired attempt stay hidden. [Run integration test](tests/runs.test.ts)
- Account enrollment for a hosted pilot, import deletion and retention, safe CSV export, and model data handling remain release gates. Use synthetic data for local demonstrations.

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

**Accepted.** Use one codebase and a local worker first. Add cloud file storage, managed database, and AWS queueing at deployment. Revisit hosting and budgets at Phase 4.

### D06 · Use opaque browser sessions

**Implemented.** Use Node's scrypt password hashing, random session tokens stored as hashes, and a seven-day MongoDB expiry. Use HttpOnly and SameSite=Strict cookies and reject changes from origins other than `PUBLIC_ORIGIN`. HTTPS origins enable Secure cookies. Reviewers receive access through named workspace membership. Granting or revoking access records the actor and time with the membership change.

### D07 · Store bounded Phase 1 imports in MongoDB

**Implemented.** Keep original CSV bytes, author, checksum, and normalized rows in one upload document so validated imports can finalize atomically. Limit file size and row count. Private external storage and import deletion policy stay on the deployment path.

### D08 · Publish only the winning worker attempt

**Implemented.** MongoDB claims are scoped to one attempt token and a lease expiry. Finding writes are private to their attempt until a conditional update publishes it. Run endpoints enforce membership, then filter by workspace and published attempt. Use a workspace-scoped idempotency key and request fingerprint for submissions. Do not log row contents on worker errors.

## Open decisions

- Verify external export headers, source cutoff semantics, and settlement identifiers before adding a live data connector. The Phase 0 contract is for synthetic imports.
- Select the AI model and verify provider retention options before Phase 3.
- Verify account email ownership or use invitations with proof of delivery before a hosted pilot. The local Phase 1 sign-up accepts unverified email addresses.
- Set retention, file limits, and currency scope defaults before accepting pilot data. Use INR for the initial synthetic demo.

Add new decisions with the status, alternatives considered, and the impact on implementation.
