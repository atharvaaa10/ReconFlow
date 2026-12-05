# Architecture

## Stack and deployment

- React and TypeScript for import mapping, run history, case review, and reports.
- Node.js, Express, and TypeScript for HTTP APIs, validation, reconciliation rules, and the AI integration. Use MongoDB with Mongoose for application data.
- The deployment package runs the web app, Express API, and MongoDB-backed worker in a Node container behind Caddy. The verified portfolio setup uses local MongoDB for private bounded inputs and job records. The app port stays on the Compose network.
- The matching function stays independent of storage and transport. A separate queue or object store can be added if operating volume calls for either.

<a id="run-phase-1-locally"></a>

## Run locally

For the shortest path from setup to a worked example, use the [README quickstart and guided demo](README.md).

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

### Inventory and scheduled import

1. In **Imports**, choose **Inventory records**, download the sample, and finalize it. The columns are `record_id,inventory_type,sku,location,stock_date,quantity`. Dates are local calendar dates and quantities are whole units.
2. In **Runs**, choose **Inventory**, select the finalized file, enter warehouse `WH-01`, choose **Use sample dates**, and start reconciliation. The [inventory fixture](fixtures/phase-5/inventory.csv) yields SKU-A matched at 106, SKU-B short by 2 units, and SKU-C with insufficient movement evidence. Review the two cases and export the queue.
3. To schedule imports, create a writable folder you control and copy the sample into it as `inventory.csv`. Look up your workspace ID under **Members**. Set `INVENTORY_DROP_DIR` to the absolute folder path, `INVENTORY_WORKSPACE_ID` to that ID, and optionally `INVENTORY_POLL_SECONDS` to an interval from 10 to 86,400 seconds (default 60). Restart the API and look for **Scheduled inventory import** on the Imports page.
4. For later updates, prepare the complete CSV elsewhere in the drop folder and rename it to `inventory.csv` once the copy finishes. The scheduler reads that filename, finalizes a new upload when the bytes change, and saves check and success timestamps. An admin can select **Check now** after correcting a failed import. Scheduled imports prepare inputs. Runs are started separately from the Runs page.

### Review and explain a finding

From a completed run, select **Review run exceptions**. The sample combined run produces seven cases. Open **BAT-200** to see the settled amount and bank credit, expand its source rows, request an explanation, and record a resolution note. The queue can filter by run, workflow, finding group or type, case status, and age. **Export CSV** downloads all cases in the current filter, up to 5,000.

The default explanation uses the existing rules and computed facts. To enable model-assisted ranking, install Ollama separately, run it in local-only mode, and download a local model that supports structured outputs. Set `OLLAMA_MODEL` in the app's `.env` to the exact installed model name and restart the app. The server calls `http://127.0.0.1:11434/api/chat`. A timeout, invalid response, or absent model falls back to the rules-based explanation. [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

## Deploy a synthetic demo

The portfolio release uses [local startup](#run-locally). The hosting configuration below is retained as an optional reference.

The [Dockerfile](Dockerfile) builds the React bundle and ships the API, worker, and synthetic sample CSVs in a non-root image. The [deployment Compose file](deploy/compose.yaml) serves it through Caddy. Runtime configuration lives in `deploy/.env` on the host. Copy [the deployment example](deploy/.env.example) on the host and grant access only to the user operating Docker.

1. Prepare a Linux host with Docker and Docker Compose v2.24.4 or later. Point a domain at the host, expose HTTP and HTTPS, and restrict host administration. The app's internal port 3000 stays private. Caddy issues and renews the certificate when DNS and inbound routing are in place. [Caddy HTTPS requirements](https://caddyserver.com/docs/automatic-https)
2. Set `RECONFLOW_DOMAIN`, its exact HTTPS `PUBLIC_ORIGIN`, and `TRUST_PROXY_HOPS=1` for the provided proxy. Set `MONGODB_URI` to a dedicated TLS database URI. On Atlas grant the app user read/write on the demo database and allowlist the host's stable egress IP. Start with a fresh demo database for enrolled users. [Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
3. Run `docker compose --env-file deploy/.env -f deploy/compose.yaml up -d --build`. Check `docker compose --env-file deploy/.env -f deploy/compose.yaml ps` and request `/api/ready` on the HTTPS origin. Readiness pings MongoDB and returns 503 if unavailable. `/api/health` checks whether the API process is responding.
4. Issue an enrollment code with `docker compose --env-file deploy/.env -f deploy/compose.yaml exec app node server/enroll.ts reviewer@example.com`. Deliver it privately to that address. The recipient enters the email, their chosen password, and the code when creating an account. Reissuing a code invalidates the previous one. Use synthetic files and a separate demo database.
5. The base Compose configuration uses bounded container logs. On EC2, pre-create a CloudWatch log group with a retention period. Grant the instance role permission to create log streams and put events for that group. Set `AWS_REGION` and `RECONFLOW_LOG_GROUP` in `deploy/.env`, and pass `-f deploy/compose.cloudwatch.yaml` after the base Compose file. Set an EC2 `StatusCheckFailed` alarm and an HTTPS monitor for `/api/ready` with an alert destination you control. [CloudWatch status check alarms](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/monitoring-system-instance-status-check.html)

### Demo and recovery check

- Enroll a demo reviewer, create a workspace, and import the three sample exports. Run the combined workflow using **Use sample dates**.
- Show the separate pending and overdue deposits, then open **BAT-200**. The run should show a ₹5 shortfall. The review queue should show seven cases. Open the bank record, request an explanation, add a note, resolve the case, filter to resolved, and download the CSV. Reopen the case and check its activity history.
- Restart the app with `docker compose --env-file deploy/.env -f deploy/compose.yaml restart app`. Request `/api/ready` again and confirm the case history survived. A run interrupted during processing can resume after its lease expires. Review the run attempt count and check that only one complete set of findings is visible. The MongoDB integration test covers an expired lease with partial writes.
- For rollback, restore the last known good source release and rebuild the app. Keep the current demo database and TLS volumes. Check readiness and repeat the sample walkthrough after rollback.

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

## Phase 3 implementation

- The worker creates one case per actionable finding in a completed run. It reads the published attempt only and upserts by finding ID, with insert-only defaults. This backfills Phase 2 runs and preserves existing review actions on retries. Matching records and pending deposits remain in run results. Deliberate reruns receive separate cases.
- Cases keep an assignee, a review status, and up to 200 activity entries. An assignment or status change updates the case and appends the event atomically. Resolution requires a note. An assignee must belong to the workspace.
- Case detail resolves up to 30 normalized rows from the run's finalized uploads and checks the source checksum. CSV includes all source line references. The report counts unresolved cases and sums known absolute differences separately by finding group and currency. Related findings can overlap.
- Explain requests read computed facts and a bounded evidence list. A local model can rank approved next checks and cite numbered evidence. The server validates the output and renders authoritative facts, uncertainty, and checked citations. Requests are on demand and the response is returned to the browser.

## Phase 5 implementation

- Inventory compares one warehouse over inclusive dates. For each SKU it requires one opening row dated at the start, one closing row and a `movement_count` declaration dated at the end. The declaration must match the number of distinct movement rows. Expected units are opening plus receipts, returns and positive adjustments minus fulfillments and negative adjustments. A missing or conflicting input yields insufficient evidence.
- The worker stores inventory results in the existing run and case models under a separate engine version. It sends unit discrepancies to the exception queue and reports them separately from money. CSV has separate quantity columns.
- `GET /scheduled-import` reports status inside the workspace. `POST /scheduled-import/retry` is admin-only. Scheduler configuration comes from the host environment. It reads a bounded fixed-name file and hashes it. A unique workspace and content key prevents repeated checks from duplicating an upload. Failure preserves the prior successful upload and timestamp.

## Data flow

1. Upload a file, store its bytes and checksum, and preview headers and sample rows.
2. Confirm a saved or new mapping. Validate rows and persist normalized records with upload ID and source row number. Show rejected rows by source line and keep the upload in draft. Run creation requires finalized inputs.
3. Queue a run with finalized input IDs, a copy and checksum of each finalized mapping, reporting window, currency, and algorithm version. A worker claims the job and writes results under that run ID.
4. Publish completed results after output persistence. Expose progress and failure states. Expired claims can be retried. Use idempotent result writes and ensure only the current claimed attempt can publish final status.
5. Publish actionable findings to the exception queue. Reviewers can inspect source rows, record an action, export the filtered queue, or request an explanation.

## Storage model

- **Users and memberships** hold identity, workspace, and role. **Workspaces** own uploads, runs, evidence, and review history.
- **Uploads and mappings** hold source type, original file reference, checksum, validation summary, field mapping, and mapping version. **Normalized records** hold typed values and a source row reference.
- **Runs and findings** hold input snapshots, status, execution metadata, rule results, and expected versus observed values. **Cases** hold the actionable finding and its review history. The finding ID identifies the case across retries within one run.
- Explanations are generated on demand from the current case and are held in browser state for that view.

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

The browser has **Imports**, **Runs**, **Exceptions**, and an admin-only **Members** view. It polls the selected run while it is queued or running.

- Accounts use `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, and `GET /api/me`. Use `GET /api/workspaces` to list memberships and `POST /api/workspaces` to create a workspace.
- The following paths are relative to `/api/workspaces/:workspaceId`. Admins list or add members with `GET/POST /members` and remove reviewers with `DELETE /members/:memberId`.
- Use `GET /samples/:source` to download a fixture, `GET/POST /uploads` to list or upload files, and `GET /uploads/:uploadId` for a preview. Uploads use multipart fields `source` and `file`. Submit `columns` and `settings` to `POST /uploads/:uploadId/finalize`. A validation failure returns HTTP 422 and errors with source line numbers.
- Use `GET /mappings?source=...` to list saved mappings and `PUT /mappings` to save a named mapping.
- Use `POST /runs` with a UUID `Idempotency-Key` to queue work and `GET /runs?page=...` for history. Read status with `GET /runs/:runId`, load a completed result with `GET /runs/:runId/findings?group=...&page=...`, or requeue a failed run with `POST /runs/:runId/retry`.
- Use `GET /cases` for the filtered queue and totals, `GET /cases/export` for CSV, `GET /cases/assignees` for workspace members, and `GET /cases/:caseId` for evidence and activity. Use `POST /cases/:caseId/actions` to assign, comment, or change status, and `POST /cases/:caseId/explain` for an explanation.

Security choices and deferred questions are in [Security and decisions](SECURITY-DECISIONS.md).
