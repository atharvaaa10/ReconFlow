# Tasks and backlog

Each phase ends with a working demonstration or a measurable result. Checked items record completed work. Update task status and attach verification evidence as work progresses. Stop after each phase and obtain user confirmation before starting the next.

## Phase 0 · Product baseline

- [x] P0-01 Define requirements, architecture, phases, security decisions, and session notes.
- [x] P0-02 Define synthetic export contracts and verify expected outcomes for payouts and refunds. See the [fixture catalog](fixtures/phase-0/expected-results.json) and [Session 02](SESSIONS-LEARNING.md#session-02--reconciliation-fixtures--29-november-2026).

**Passed.** Independently checked 42 input rows, eight payout outcomes, six refund outcomes, and one duplicate against the synthetic contracts.

## Phase 1 · Application foundation and imports

- [x] P1-01 Set up React, Express, MongoDB, shared TypeScript contracts, environment configuration, and local startup instructions.
- [x] P1-02 Implement accounts, workspace membership, admin and reviewer access, and cross-workspace access tests. **R01**
- [x] P1-03 Implement CSV upload, previews, validation, source references, and failure feedback. **R02**
- [x] P1-04 Build the column mapping wizard and reusable mappings with normalization settings. **R03**

**Passed.** Chrome verified imports for all three files, mapping save and reuse, and an invalid-row message on line 2. The MongoDB integration test verified reviewer permissions and workspace boundaries.

## Phase 2 · Matching engine and run history

- [x] P2-01 Implement queued runs with input snapshots, progress, retries, and history. **R06**
- [x] P2-02 Reconcile order and settlement entries, then match batches to bank deposits. **R04**
- [x] P2-03 Reconcile refund entries and handle partial refunds, duplicate records, ambiguity, and timing gaps. **R05**
- [x] P2-04 Verify financial calculations, replay consistency, and duplicate prevention with labeled fixtures. **R10**

**Passed.** The test oracle matched all expected payout, refund, and duplicate outcomes. The MongoDB test reclaimed an interrupted run and verified that previously written and late-arriving partial findings remained hidden. Chrome verified combined and refund-only runs and reopening history.

Verification details and test commands are in [Sessions and learning](SESSIONS-LEARNING.md) and [Architecture](ARCHITECTURE.md#run-locally).

## Phase 3 · Review workspace and AI

- [x] P3-01 Build the exception queue, evidence detail, assignments, comments, and resolution history. **R07**
- [x] P3-02 Add run summaries, filters, and CSV export. **R09**
- [x] P3-03 Add on-demand AI explanations, evidence validation, and a deterministic fallback display. **R08**
- [x] P3-04 Evaluate explanations on synthetic exceptions, including conflicting evidence and model unavailability. **R08, R10**

**Passed locally.** Tested import through resolution and reopening in Chrome, with filtered CSV and source evidence. Automated checks cover valid model output through a test provider, conflicting evidence, invalid citations, and model unavailability. A live Ollama model still needs a manual check when installed.

## Phase 4 · Local packaging and demo

- [x] P4-01 Package the app and worker, verify local MongoDB and HTTPS, and document enrollment, logs, and recovery.
- [x] P4-02 Document local setup and verify the synthetic browser workflow, workspace isolation, exports, and job retries. **R01–R10**
- [x] P4-03 Record labeled fixture accuracy, a synthetic throughput baseline, and a short demo walkthrough. **R10**
- [ ] Observe a second reporting cycle when a pilot is available. **R12**

**Passed for the local release.** The production container, local HTTPS proxy, enrollment, browser workflow, and recovery passed verification. Setup is documented in [Run locally](ARCHITECTURE.md#run-locally).

## Phase 5 · Expansion

- [x] P5-01 Add inventory import and comparison for one warehouse and reporting window, then test missing movement evidence. **R11**
- [x] P5-02 Add a read-only scheduled import from a local drop folder using synthetic CSVs. Track freshness and failed syncs. **R12**

**Passed locally.** The inventory fixture distinguishes matched, mismatched, and insufficient evidence outcomes. The scheduled import test checks periodic polling, validation failure, correction, deduplication, workspace access, and the inventory run through CSV export. All 13 tests passed with MongoDB and Chrome verified the browser flow.

## Phase 6 · Portfolio walkthrough

- [x] P6-01 Publish a GitHub README with free local setup, features, test commands, and project links.
- [x] P6-02 Verify the guided walkthrough from a fresh local database with the sample downloads.

**Passed locally.** Chrome verified the README path from signup through four sample imports, payout and refund results, case resolution and CSV export, and warehouse inventory. The build and all 13 automated tests passed.

When changing scope, update [Plan and PRD](PLAN-PRD.md). Record tradeoffs in [Security and decisions](SECURITY-DECISIONS.md) and summarize verified work in [Sessions and learning](SESSIONS-LEARNING.md).
