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

- [ ] P3-01 Build the exception queue, evidence detail, assignments, comments, and resolution history. **R07**
- [ ] P3-02 Add run summaries, filters, and CSV export. **R09**
- [ ] P3-03 Add on-demand AI explanations, evidence validation, and a deterministic fallback display. **R08**
- [ ] P3-04 Evaluate explanations on synthetic exceptions, including conflicting evidence and model unavailability. **R08, R10**

**Exit:** A reviewer can go from upload through documented resolution. An explanation links to evidence and a provider failure leaves the case usable.

## Phase 4 · Deployment and demo

- [ ] P4-01 Deploy the web app, API, and worker with private input storage and managed MongoDB. Configure logs, alarms, verified pilot account enrollment, and a test recovery procedure.
- [ ] P4-02 Document setup, generate demo fixtures, and verify the deployed browser workflow, workspace isolation, exports, and job retries. **R01–R10**
- [ ] P4-03 Record labeled fixture accuracy, a synthetic throughput baseline, and a short demo. If a pilot is available, observe a second reporting cycle. **R10, R12**

**Exit:** The portfolio demo runs from synthetic files and has documented measurements and reproduction steps.

## Phase 5 · Expansion

- [ ] P5-01 Add inventory import and comparison for one warehouse and reporting window, then test missing movement evidence. **R11**
- [ ] P5-02 Add one read-only scheduled import based on the export source a pilot can provide. Track freshness and failed syncs. **R12**

**Exit:** The third workflow reuses the same review and evidence screens, and a recurring import can be inspected and retried.

When changing scope, update [Plan and PRD](PLAN-PRD.md). Record tradeoffs in [Security and decisions](SECURITY-DECISIONS.md) and summarize verified work in [Sessions and learning](SESSIONS-LEARNING.md).
