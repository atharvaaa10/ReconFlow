# Architecture

## Stack and deployment

- React and TypeScript for import mapping, run history, case review, and reports.
- Node.js, Express, and TypeScript for HTTP APIs, validation, reconciliation rules, and the AI integration. Use MongoDB with Mongoose for application data.
- Run the API and a Node worker from one repository. Phase 1 stores bounded imports in local MongoDB. Deploy with MongoDB Atlas, private S3 input storage, an SQS-backed worker, and CloudWatch logs and alarms. Choose web hosting at the deployment phase.
- Start with a MongoDB-backed job record and one local worker. Keep the matching function independent of transport so the AWS deployment can use SQS without rewriting the rules.

<a id="run-phase-1-locally"></a>

## Run locally

From the project directory, use Node.js 24 and a local MongoDB instance. Run the following in PowerShell.

```powershell
Copy-Item .env.example .env
docker compose up -d mongo
npm ci
npm run dev
```

Open [ReconFlow on localhost](http://127.0.0.1:5173). Create an account and workspace, select a record source, and download or upload its sample CSV. The import screen previews rows, lets you save a named mapping, and validates the file before finalizing it. A colleague with an existing account can be granted reviewer access through **Members**. If MongoDB already runs locally, set `MONGODB_URI` and skip the Docker command.

To try Phase 2, finalize all three sample CSVs, open **Runs**, select those files, and choose **Use sample dates**. The combined run should show eight payout outcomes, six refund outcomes, eight capture comparisons, and one duplicate finding. Open a reference to see its source lines. A refund-only run uses orders and settlements.

Run `npm run build` to check TypeScript and bundle the UI. Run `npm test` for the CSV contracts. For the HTTP integration check, set `TEST_MONGODB_URI` to a local test server where the test can create and drop its own randomly named database, then run `npm test`. The integration checks cover workspace isolation, idempotent run creation, and recovery from an expired worker lease.

## Phase 1 implementation

- The React UI and Express API share TypeScript import contracts. Vite proxies same-origin API requests during development. Express serves the built UI from `dist`. When running the built app directly on port 3000, set `PUBLIC_ORIGIN=http://127.0.0.1:3000`.
- Workspace memberships and access history live in the workspace document. Authorization is checked on every workspace route. Opaque session tokens are hashed in MongoDB with expiration.
- Caps are 1 MiB, 10,000 rows, 40 columns, and 100 reported errors per validation response. The API parses each CSV in memory within those bounds and stores the original bytes and finalized normalized rows together in MongoDB. Source row numbers use the last physical line of a CSV record, including quoted records spanning multiple lines.
- Finalization is an atomic state change with a copied mapping and settings. The initial profiles support INR, USD, and EUR with one currency per file, unsigned amounts as decimals or minor units, and explicit offsets on timestamps. Duplicate source records remain available as evidence for Phase 2.

## Phase 2 implementation

- A workspace starts a payout, refund, or combined run against finalized uploads in one currency and reporting time zone. The run freezes source hashes, mappings and mapping hashes, reporting dates, and the engine version. A request key retries one submission. A new key records a deliberate replay.
- The API polls MongoDB locally for queued jobs. A worker claims a run atomically, renews a 60-second lease while processing, and can reclaim an expired lease up to three attempts. The run publishes one attempt token after every finding has been saved. Queries filter on that token and workspace, so partial and stale results stay hidden. Failed runs can be requeued from the browser.
- The reporting window uses inclusive local dates. A batch with activity in the window uses all of its entries from the selected settlement file. A bank credit can post later than the reporting window if the declared bank coverage includes it. Run comparisons assume the selected files cover the activity being reconciled.
- Findings hold computed values and file-and-line references. Pagination is available for run history and each finding group. The counts in each group describe its own comparisons since a single refund can also affect a payout.
- Refunds with an expected processor reference use that reference and order ID. An expected refund with no reference can yield a candidate by order, amount, and local date. A reviewer still needs to confirm the candidate. Conflicting records suppress definitive conclusions for the affected comparison.

## Data flow

1. Upload a file, store its bytes and checksum, and preview headers and sample rows.
2. Confirm a saved or new mapping. Validate rows and persist normalized records with upload ID and source row number. Show rejected rows by source line and keep the upload in draft. Run creation requires finalized inputs.
3. Queue a run with finalized input IDs, a copy and checksum of each finalized mapping, reporting window, currency, and algorithm version. A worker claims the job and writes results under that run ID.
4. Publish completed results after output persistence. Expose progress and failure states. Expired claims can be retried. Use idempotent result writes and ensure only the current claimed attempt can publish final status.
5. Let reviewers inspect amounts and source line references. Phase 3 adds case actions and AI explanations.

## Storage model

- **Users and memberships** hold identity, workspace, and role. **Workspaces** own uploads, runs, evidence, and review history.
- **Uploads and mappings** hold source type, original file reference, checksum, validation summary, field mapping, and mapping version. **Normalized records** hold typed values and a source row reference.
- **Runs and findings** hold input snapshots, status, execution metadata, rule results, and expected versus observed values. Phase 3 plans **cases and case events** for assignment, status, comments, and resolution history. Use a stable case fingerprint when reliable business identifiers let repeated imports surface the same issue.
- Phase 3 plans to store **AI explanations** with structured output, model and prompt versions, the evidence fingerprint, and generation status. A changed fingerprint signals that the explanation needs refreshing.

## Matching and amounts

- Normalize identifiers according to the source profile. Retain original identifiers and leading zeros. Use currency minor units and validate ranges before arithmetic. Keep the original timestamp in the CSV, normalize explicit offsets to UTC, and use the run's reporting time zone for date comparisons.
- Join orders to payment entries by exact reference. Group entries by batch and join the batch to a bank deposit by an explicit reference. Reconcile totals using signed normalized entry types. The engine uses fees and adjustments present in the selected export. It relies on the operator to select complete source data.
- Use an exact refund reference where available. Otherwise offer a unique order, currency, amount, and date match as a candidate for review. Leave competing candidates unresolved. Account for partial refunds without counting an entry twice.
- Classify pending timing gaps separately from confirmed mismatches. Keep amount and count metrics separate, and avoid double counting a linked payout and refund issue in totals.
- Findings are written in batches. Run creation has a unique workspace and request key. Finding writes have a unique run, attempt, and ordinal. A synthetic throughput baseline is planned for Phase 4.

## Synthetic input contracts

Use these sample files to build the first import mappings and reconciliation checks. The headers live in the files themselves.

- [Orders](fixtures/phase-0/orders.csv) has one order or expected refund per row. An order row is keyed by its record ID and order ID. Each expected refund has its own record ID and may carry a provider refund reference.
- [Settlements](fixtures/phase-0/settlements.csv) has one capture, fee, or refund per row. Join to orders by order ID, group by batch ID, and join to bank deposits by deposit reference. The batch shares a declared expected deposit date.
- [Bank deposits](fixtures/phase-0/bank-deposits.csv) has one credit per deposit reference. A run records the uploaded bank export's coverage end separately from the newest posted transaction.
- [Expected results](fixtures/phase-0/expected-results.json) sets the reporting window and covers exact partial refunds, amount mismatches, an identical duplicate, an ambiguous refund, an extra refund, a missing refund, a pending deposit, and an overdue deposit.

The fixture uses UTF-8 CSV, INR, and timestamps with a UTC offset. Treat IDs as text and convert unsigned amounts with two decimal places to paise before applying signs. In this fixture, captures add to settlement totals and fees and refunds subtract. Compare observed payout minus expected payout for the signed difference. A missing observed amount yields an unknown difference.

For an identical entry repeated within one export, retain the first occurrence for arithmetic and report all duplicate row locations. A repeated ID with conflicting values needs review before drawing a definitive conclusion. Reserve both ambiguous refund candidates for review to avoid creating a second finding from the same evidence. Treat an absent deposit as pending when its expected date is after the bank export's coverage. An absent deposit due on or before that date is overdue for this complete synthetic export.

## HTTP and browser flow

The browser has **Imports**, **Runs**, and an admin-only **Members** view. It polls the selected run while it is queued or running.

- Accounts use `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, and `GET /api/me`. Use `GET /api/workspaces` to list memberships and `POST /api/workspaces` to create a workspace.
- The following paths are relative to `/api/workspaces/:workspaceId`. Admins list or add members with `GET/POST /members` and remove reviewers with `DELETE /members/:memberId`.
- Use `GET /samples/:source` to download a fixture, `GET/POST /uploads` to list or upload files, and `GET /uploads/:uploadId` for a preview. Uploads use multipart fields `source` and `file`. Submit `columns` and `settings` to `POST /uploads/:uploadId/finalize`. A validation failure returns HTTP 422 and errors with source line numbers.
- Use `GET /mappings?source=...` to list saved mappings and `PUT /mappings` to save a named mapping.
- Use `POST /runs` with a UUID `Idempotency-Key` to queue work and `GET /runs?page=...` for history. Read status with `GET /runs/:runId`, load a completed result with `GET /runs/:runId/findings?group=...&page=...`, or requeue a failed run with `POST /runs/:runId/retry`.
- Phase 3 will add the exception review and reporting interfaces, including CSV export and explanation requests.

Security choices and deferred questions are in [Security and decisions](SECURITY-DECISIONS.md).
