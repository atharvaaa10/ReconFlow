# Operations Reconciliation Platform

**Status** · Phase 5 adds inventory reconciliation and scheduled local imports to the free portfolio release. The app imports records, runs reconciliation, and supports exception review, CSV export, and optional local AI assistance. See [local startup](ARCHITECTURE.md#run-locally).

## Product

Online sellers use separate systems for orders, payment settlements, refunds, bank deposits, and stock. A finance or operations analyst needs to find where those records disagree, verify the evidence, and track the issue through resolution. The web app lets a team import those records, run predefined checks, and work the exceptions from a shared queue.

The first user is an analyst or owner at a small online seller who currently reconciles exports in spreadsheets. A workspace admin manages access and saved import mappings. The same person may fill both roles.

## First release requirements

| ID | Requirement | Acceptance |
| --- | --- | --- |
| R01 | Workspace and accounts | Users sign in and see only their workspace. Admins manage reviewer access. |
| R02 | CSV import | Import orders, settlement entries, and bank deposits for payouts, or orders and settlement entries for refunds. Validate required fields, report errors by row, and preserve original row references. Provide synthetic example files for both workflows. |
| R03 | Column mapping | Users preview headers, map supported fields, and save mappings by source for reuse. Confirm date, currency, and amount formats before running checks. |
| R04 | Payout reconciliation | Match orders to payment entries and settlement batches to bank deposits. Explain expected net using recorded captures, refunds, fees, and supported adjustments. Flag missing records, duplicates, and amount differences. |
| R05 | Refund reconciliation | Compare expected refunds from order records with refund entries from the payment source. Support multiple partial refunds where the source provides enough evidence. Flag missing, extra, ambiguous, or mismatched refunds. |
| R06 | Runs and history | Users select input files and a reporting period, start a run, see its status, and reopen its results. An identical retry creates one set of results. A deliberate rerun has its own record. |
| R07 | Exception review | Filter by workflow, type, status, and age. Show known financial impact and source rows. Reviewers can assign, comment on, resolve, and reopen cases with recorded history. |
| R08 | AI investigation | On demand, explain a case using its source references and computed findings. State what is uncertain and suggest a next check. Review remains usable during model failure. |
| R09 | Reporting | Show matched counts, unresolved counts, and known unmatched amounts per run. Export filtered exceptions with identifiers and source references. |
| R10 | Demo and quality | A synthetic dataset demonstrates both workflows end to end, including a match, a mismatch, an ambiguous item, and a timing case. |

The [Phase 0 fixtures](fixtures/phase-0/expected-results.json) define expected outputs for the first browser demo. The sample exports are synthetic and the demo uses INR.

## Delivered through Phase 3

- **Phase 0.** Defined the three synthetic input formats and a machine-readable set of expected outcomes.
- **Phase 1 · R01–R03.** Implemented local accounts, workspace membership, CSV sample downloads and uploads, saved column mappings, and validation by source line. A file must pass validation before it can be used in a run.
- **Phase 2 · R04–R06 and synthetic verification for R10.** Implemented payout, refund, and combined runs with progress, retry, and persistent history. Findings show expected and observed amounts, the signed difference when both are known, and file-and-line references.
- **Phase 3 · R07–R09.** Reviewers filter exceptions, inspect normalized source rows, assign cases, comment, resolve with a note, and reopen cases. Run results link to filtered exception reports with CSV export. Explanation requests use validated evidence and a rules-based fallback when the local model is unavailable.

## Phase 4 release status

The portfolio release runs locally with Node.js and MongoDB. The synthetic demo, production container, HTTPS proxy, and enrollment were verified on a local test stack. The release uses local tooling and GitHub for source distribution. Ollama is optional and explanations have a rules-based fallback. See [deployment and demo](ARCHITECTURE.md#deploy-a-synthetic-demo).

## Portfolio handoff

The [GitHub README](README.md) gives a reviewer the local setup and a guided walkthrough using synthetic payout, refund, and inventory data.

## Expansion requirements

- **R11 · Inventory reconciliation.** Compare expected closing stock against a closing count by SKU for one warehouse and period. Account for opening quantity, receipts, fulfilled units, returns received, and recorded adjustments. Flag missing inputs separately from confirmed quantity differences.
- **R12 · Recurring use.** Pilot a repeatable workflow with saved mappings and run history. Add one scheduled, read-only import from a local drop folder using synthetic CSVs. The operator sees the last check, last successful check, and any validation error. A workspace admin can retry. A live pilot is optional.

## Release boundaries

The first release targets one currency per commerce run, whole units for inventory, and submitted exports. The app reads records and records review decisions. Payment initiation, refunds, accounting postings, cross-currency conversion, and a general-purpose rule builder are outside the first release scope.

When the selected period or source completeness prevents a conclusion, show the item as pending or insufficient evidence. For example, a settlement near the end of the period can still be awaiting a deposit.

## How to judge the release

- On labeled synthetic files, verify match precision, exception recall, and exact amount calculations. Report fixture results and benchmark sizes in the README or session log when measured.
- Observe a pilot user review a case and trace it back to the source. Track time to investigate and whether they use the app for a second reporting period.
- For AI, check that amounts and references agree with the case evidence and that uncertain explanations are marked as such.

See [Architecture](ARCHITECTURE.md), [Tasks and backlog](TASKS-BACKLOG.md), [Security and decisions](SECURITY-DECISIONS.md), and [Sessions and learning](SESSIONS-LEARNING.md).
