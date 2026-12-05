# Sessions and learning

## Current handoff

Phase 6 is complete for the free local release in [Tasks and backlog](TASKS-BACKLOG.md). The [README](README.md) is the starting point for trying the project.

## Session 10 · Portfolio walkthrough · 5 December 2026

- Added the README with local setup, a guided walkthrough, and links to test and architecture notes.
- Verified `npm ci`, `npm run dev`, `npm run build`, and all 13 automated tests using local MongoDB. Chrome verified the walkthrough from sample downloads through CSV export and inventory results.

## Session 09 · Inventory and scheduled imports · 1 December 2026

- Added warehouse and period inventory runs, quantity-aware cases and exports, and a local scheduled CSV import with freshness and admin retry.
- Defined a movement count declaration to distinguish a suspicious stock difference from an incomplete export. The fixture covers both outcomes alongside a valid stock count.
- The production build and all 13 automated tests passed with MongoDB. Chrome verified scheduled import failure and retry, unchanged-file deduplication, inventory runs, evidence, explanations, CSV export, and mobile width. A live merchant pilot remains outside the local portfolio scope.

## Session 08 · Local release scope · 1 December 2026

- Closed Phase 4 against the existing local HTTPS and test evidence. The portfolio release runs locally and uses GitHub to share source and docs.
- Defined the next scheduled import as a free local workflow using synthetic CSVs.

## Session 07 · Deployment and demo · 30 November 2026

- Prepared the production image, Caddy Compose deployment, CloudWatch log override, one-time account enrollment, and the deployment and recovery walkthrough.
- The labeled fixture checks agree on eight payout outcomes, six refund outcomes, one duplicate, and eight matched capture comparisons. These checks use synthetic data.
- Synthetic engine baseline on Node.js 24.13.0 and an Intel Core i5-13420H: 16,800 normalized rows and 9,200 findings in a median of 29.1 ms across five warm runs. This measures the engine in memory. CSV parsing, queue work, database writes, and HTTP are outside the measurement. Reproduce with `node scripts/benchmark.ts 400`.
- Chrome verified enrollment, secure cookies, imports, review, CSV export, and case history after restarting the app container over the local HTTPS proxy.
- All 11 automated tests passed with MongoDB enabled. The CloudWatch Compose override passed local validation. The production dependency audit reported zero known vulnerabilities after updating the CSV parser.
- The AWS CLI reported missing credentials. The public address, managed Atlas database, and live CloudWatch alarm verification remain open.

## Session 06 · Exception review and explanations · 30 November 2026

- Completed **P3-01** through **P3-04**. Added the exception queue and evidence panes, assignments and activity history, filtered reporting and CSV export, and local model assistance with a rules-based fallback.
- The production build and all ten automated tests passed with MongoDB. Verified case projection for completed runs and retries, run-scoped totals, evidence access, case actions, export isolation, and explanation contracts on synthetic data. Browser verification covered the review workflow from import through resolution and reopening.
- A case needs separate status and history from its immutable run finding. When different categories refer to the same event, keep their financial totals separate. Bind model citations to actual evidence and compute displayed amounts in the application.
- A live local model was unavailable. Tested the explanation logic with a simulated response and verified the fallback in the browser.
- Next after approval is deployment preparation, starting with **P4-01**.

## Session 05 · Documentation audit · 29 November 2026

- Reviewed all five documents against the Phase 0 fixtures, workspace and import handlers, reconciliation worker, and run endpoints.
- Updated product status by requirement, current API paths, validation and result behavior, security evidence, and the phase approval gate.
- The last Phase 2 implementation verification passed the production build, all seven automated tests with MongoDB enabled, and the Chrome workflow. This session reviewed documentation only.
- Next after user confirmation is **P3-01**, the exception review workspace.

## Session 04 · Matching and run history · 29 November 2026

- Completed **P2-01** through **P2-04**. Implemented payout and refund rules, workspace-scoped runs, lease recovery, and the browser results page with input and line references.
- Verified the build and seven automated tests. The fixture oracle matched eight payouts, six refund outcomes, and one duplicate. The API test exercised duplicate submissions, concurrent workers, interruption recovery, explicit retry, and cross-workspace isolation.
- Chrome verified a combined run, a refund-only run, source line references, history after reload, and the narrow-width layout.
- Bank coverage needed a separate date from the reconciliation window. An attempt token let the API present only a complete result after interruption.
- Next after approval is the exception review workspace, followed by reporting and evidence-based AI explanations.

## Session 03 · Workspace and imports · 29 November 2026

- Completed **P1-01** through **P1-04**. Added the React interface, Express API, MongoDB models, workspace accounts, reviewer access, the CSV import and mapping workflow, and [local startup instructions](ARCHITECTURE.md#run-locally).
- Verified `npm run build` and four automated tests, including an HTTP integration check against MongoDB 8. Verified the production bundle in Chrome with all three fixtures, sample download, mapping reuse, invalid line 2, finalized import history, and a narrow viewport.
- Keeping bounded CSV bytes and normalized rows together makes finalization atomic. Keeping duplicate records with both source lines leaves the engine enough evidence to distinguish duplicates from separate entries.
- Next after approval is queued reconciliation runs, followed by payout and refund matching against the Phase 0 expected results.

## Session 02 · Reconciliation fixtures · 29 November 2026

- Completed **P0-02** with three synthetic CSVs and [machine-readable expectations](fixtures/phase-0/expected-results.json).
- Independently parsed and checked 42 source rows, eight payout outcomes, six refund outcomes, and one duplicate finding using the Python standard library. Verification checked fixture totals and references. Application tests begin when the implementation exists.
- The bank coverage date distinguishes pending deposits from overdue deposits. A repeated source row and two distinct plausible refund candidates require different handling.
- Real export formats remain to be checked before building live connectors. The next task is **P1-01** after confirmation.

## Session 01 · Project definition · 29 November 2026

- Broadened PayoutLens into an operations reconciliation web app for online sellers while retaining payout and refund checks.
- Defined a MERN and TypeScript architecture with source evidence, reproducible runs, an exception queue, and AI explanations grounded in the findings.
- Planned inventory and recurring imports after the first release. The initial demonstration uses synthetic data.
- Created and linked the five planning files. Implementation and product measurements are pending.

## Questions to answer while building

- Which IDs reliably join orders, payments, refunds, settlement batches, and deposits in an actual export?
- How do payout timing and source completeness change what the engine can call a confirmed mismatch?
- Which indexes and batch sizes make imports and report filters responsive on synthetic workloads?
- Can a reviewer follow an AI explanation to its evidence and identify the correct next action?
- What happens when a worker restarts while processing a run? Capture observed behavior and the verification steps.

## How to maintain these files

- Update [Plan and PRD](PLAN-PRD.md) when requirements, acceptance criteria, or release scope change.
- Update [Architecture](ARCHITECTURE.md) when the implementation changes data flow, storage, interfaces, or deployment assumptions.
- Keep [Tasks and backlog](TASKS-BACKLOG.md) current as tasks start, finish, or become blocked.
- Record security requirements and durable technical decisions in [Security and decisions](SECURITY-DECISIONS.md).
- Append a dated session entry for meaningful work. Include completed tasks, verification and results, what was learned, open questions, and the next task ID.

## Session entry template

### Session NN · Topic · Date

- **Completed.** Task IDs and links to changed files.
- **Verified.** Commands or demo steps and observed results.
- **Learned.** What changed in our understanding and why.
- **Open.** Issues or decisions still pending.
- **Next.** The next actionable task ID.
