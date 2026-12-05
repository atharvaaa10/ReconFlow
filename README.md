# ReconFlow

ReconFlow is a local web app for reconciling payment payouts, refunds, and inventory. Import CSVs, compare records across sources, and work through discrepancies with your team. Every finding includes its calculation and source line references.

- **Payouts and refunds.** Compare orders, payment settlements, and bank deposits. Identify shortfalls, missing refunds, duplicates, and deposits that are still pending.
- **Inventory.** Compare opening stock, recorded movements, and closing counts by SKU. Identify stock discrepancies and flag incomplete evidence separately.
- **Exception review.** Assign cases, add notes, resolve or reopen findings, and export filtered results. Explanations use the run evidence. An optional local Ollama model can rank next checks.

The entire demo runs on your computer using Node.js and MongoDB. The sample data is synthetic. Built-in explanations work without an AI account.

## Quickstart

Clone the project with Git, or download its ZIP from GitHub and extract it.

```sh
git clone https://github.com/atharvaaa10/ReconFlow.git
cd ReconFlow
```

From the Git checkout, use **Node.js 24** and a running local **MongoDB** instance. If you use Docker Compose, start the included Mongo service. If MongoDB already runs on your machine, use its connection string in `.env` and skip the Docker command.

```powershell
Copy-Item .env.example .env
docker compose up -d mongo
npm ci
npm run dev
```

On macOS or Linux, replace the first command with `cp .env.example .env`. If you already have an `.env`, keep it and check that `MONGODB_URI` points to your local MongoDB. Open [ReconFlow on localhost](http://127.0.0.1:5173), choose **Create an account**, and create a workspace. The demo uses the standard local signup flow.

## Guided demo

1. In **Imports**, choose and download the sample for each of **Orders and expected refunds**, **Settlement entries**, and **Bank deposits**. Upload each sample under the matching source and click **Validate and finalize**. The sample headers map automatically.
2. In **Runs**, select **Payouts and refunds**, pick the three finalized files, and click **Use sample dates** followed by **Start reconciliation**. The run shows **8 payouts**, **6 refund outcomes**, and **1 duplicate** under **Import quality**.
3. In the payout results, expand **BAT-200**. The expected payout is **₹1,710**, the bank credit is **₹1,705**, and the difference is **−₹5**. Select **Review run exceptions**, open **BAT-200**, and click **Explain finding**. Inspect the bank line, add a resolution note, and click **Resolve**. Set **Case status** to **Resolved** and use **Export CSV**.
4. To try inventory, finalize the **Inventory records** sample. Start an **Inventory** run for warehouse `WH-01` with **Use sample dates**. **SKU‑A** matches at 106 units, **SKU‑B** is short by 2 units, and **SKU‑C** has incomplete movement evidence.

The screen may take a moment to populate cases after a run completes. Use **Refresh queue** if needed. For a scheduled import from a local drop folder, follow the [inventory setup](ARCHITECTURE.md#inventory-and-scheduled-import).

## Verification and design

- `npm run build` type-checks the project and builds the frontend.
- `npm test` runs the automated suite. Set `TEST_MONGODB_URI` to a local test instance to include the MongoDB integration tests. They use unique temporary databases.
- `node scripts/benchmark.ts 400` runs the synthetic in-memory engine benchmark. See the [recorded benchmark and its limits](SESSIONS-LEARNING.md#session-07--deployment-and-demo--30-november-2026).

React and TypeScript power the interface. Node.js, Express, and MongoDB handle imports, workspace access, and a retryable run queue. See [architecture](ARCHITECTURE.md), [product requirements](PLAN-PRD.md), [security decisions](SECURITY-DECISIONS.md), and [project backlog](TASKS-BACKLOG.md).

[MIT License](LICENSE)
