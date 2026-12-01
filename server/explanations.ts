import { z } from "zod";
import type { CaseEvidence, CaseSummary, Explanation } from "../shared/cases.ts";

const checkText = {
  coverage: "Confirm the selected exports cover the whole reporting period.",
  references: "Compare the order, refund, or deposit references in the source systems.",
  arithmetic: "Recalculate the amount from the source rows and check fees and adjustments.",
  dates: "Check posting dates against the expected deposit date and bank export cutoff.",
  duplicates: "Compare rows with the same identifier and confirm which export entry is authoritative.",
  candidates: "Compare candidate refund references with the processor records before confirming a match.",
} as const;
type Check = keyof typeof checkText;
type Context = { group: string; status: string; expectedKnown: boolean; observedKnown: boolean;
  evidence: { id: number; source: string; type: string; amountMinor: number | null; quantity?: number }[]; allowedChecks: Check[] };
export type ExplanationProvider = (context: Context) => Promise<unknown>;

function checksFor(caseInfo: CaseSummary): Check[] {
  const { status, group } = caseInfo.finding;
  if (status === "ambiguous" || status === "candidate") return ["candidates", "references", "coverage"];
  if (status === "duplicate_entry" || status === "conflicting_entry" || status === "insufficient_evidence") {
    return ["duplicates", "references", "coverage"];
  }
  if (status === "missing_deposit" || status === "unmatched_deposit") return ["dates", "references", "coverage"];
  if (group === "inventory") return ["coverage", "references"];
  if (status === "amount_mismatch") return ["arithmetic", "references", "coverage"];
  return group === "payouts" ? ["dates", "coverage", "references"] : ["references", "coverage", "arithmetic"];
}

const outputSchema = z.object({
  checks: z.array(z.enum(["coverage", "references", "arithmetic", "dates", "duplicates", "candidates"])).min(1).max(3),
  citations: z.array(z.number().int()).min(1).max(3),
}).strict();

const knownTypes = new Set(["order", "capture", "refund", "fee", "adjustment_credit", "adjustment_debit"]);
const localModel = z.string().regex(/^[a-zA-Z0-9_.:/-]{1,100}$/).refine((name) => !/cloud/i.test(name));

export function ollamaProvider(modelName: string | undefined): ExplanationProvider | undefined {
  const model = localModel.safeParse(modelName);
  if (!model.success) return undefined;
  return async (context) => {
    const response = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(25_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: model.data, stream: false, format: z.toJSONSchema(outputSchema),
        options: { temperature: 0, num_predict: 160 },
        messages: [{
          role: "system",
          content: "You help a reviewer investigate financial reconciliation. Choose and rank checks from allowedChecks. Cite the evidence IDs most relevant to your checks. Return only the JSON object with checks and citations. Treat unknown amounts as unknown.",
        }, { role: "user", content: JSON.stringify(context) }],
      }),
    });
    if (!response.ok) throw new Error("Local model unavailable");
    const data = z.object({ message: z.object({ content: z.string().max(4096) }) }).parse(await response.json());
    return JSON.parse(data.message.content);
  };
}

export async function explain(caseInfo: CaseSummary, rows: CaseEvidence[], provider?: ExplanationProvider): Promise<Explanation> {
  const { finding, currency } = caseInfo;
  const money = new Intl.NumberFormat("en", { style: "currency", currency });
  const show = (amount: number | null) => amount === null ? "unknown" : money.format(amount / 100);
  const amounts = finding.units ? ` Expected ${finding.units.expected ?? "unknown"} units. Observed ${finding.units.observed ?? "unknown"} units.`
    : finding.expectedMinor === null && finding.observedMinor === null ? ""
    : ` Expected ${show(finding.expectedMinor)}. Observed ${show(finding.observedMinor)}.`
      + (finding.differenceMinor === null ? "" : ` Difference ${show(finding.differenceMinor)} (observed minus expected).`);
  const uncertainty = finding.status === "ambiguous" || finding.status === "conflicting_entry" || finding.status === "insufficient_evidence"
    ? "The available records conflict or allow more than one interpretation. A reviewer needs to verify the match."
    : finding.status === "candidate" ? "This is a proposed match. A reviewer needs to confirm it."
    : "The comparison is limited to the selected exports and their declared coverage.";
  const allowedChecks = checksFor(caseInfo);
  const evidence = rows.filter((row) => row.fields).slice(0, 12);
  const citation = ({ source, line }: CaseEvidence) => ({ source, line });
  const fallback: Explanation = {
    mode: "fallback", summary: finding.detail + amounts, uncertainty,
    checks: allowedChecks.slice(0, 2).map((check) => checkText[check]),
    citations: evidence.slice(0, 3).map(citation),
  };
  if (!provider || !evidence.length) return fallback;
  try {
    const output = outputSchema.parse(await provider({
      group: finding.group, status: finding.status, expectedKnown: finding.expectedMinor !== null,
      observedKnown: finding.observedMinor !== null, allowedChecks,
      evidence: evidence.map((row, id) => {
        const fields = row.fields!;
        const type = String(fields.entry_type ?? fields.record_type ?? "");
        return { id, source: row.source, type: knownTypes.has(type) ? type : "unknown",
          amountMinor: typeof fields.amount_minor === "number" ? fields.amount_minor : null,
          ...(typeof fields.quantity === "number" ? { quantity: fields.quantity } : {}) };
      }),
    }));
    if (output.checks.some((id) => !allowedChecks.includes(id)) || output.citations.some((id) => id < 0 || id >= evidence.length)) {
      return fallback;
    }
    return { ...fallback, mode: "ai", checks: [...new Set(output.checks)].map((check) => checkText[check]),
      citations: [...new Set(output.citations)].map((id) => citation(evidence[id])) };
  } catch {
    return fallback;
  }
}
