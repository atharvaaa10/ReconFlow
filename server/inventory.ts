import type { Finding } from "../shared/runs.ts";
import type { Row } from "./reconcile.ts";

const stockKinds = new Set(["opening", "closing", "movement_count"]);
const additions = new Set(["receipt", "return", "adjustment_in"]);
const kind = (row: Row) => String(row.fields.inventory_type);
const quantity = (row: Row) => Number(row.fields.quantity);

export function compareInventory(data: { rows: Row[]; conflicting: Row[] }, from: string, through: string, location: string): Finding[] {
  const inScope = ({ fields }: Row) => fields.location === location && String(fields.stock_date) >= from && String(fields.stock_date) <= through;
  const conflicting = data.conflicting.filter(inScope);
  const blocked = new Set(conflicting.map((row) => String(row.fields.sku)));
  const grouped = new Map<string, Row[]>();
  for (const row of [...data.rows.filter(inScope), ...conflicting]) {
    const sku = String(row.fields.sku);
    const rows = grouped.get(sku) ?? [];
    rows.push(row);
    grouped.set(sku, rows);
  }
  function result(reference: string, rows: Row[], expected: number | null, observed: number | null, detail?: string): Finding {
    const difference = expected === null || observed === null ? null : observed - expected;
    return {
      group: "inventory", reference, status: difference === null ? "insufficient_evidence" : difference === 0 ? "matched" : "quantity_mismatch",
      detail: detail ?? (difference === 0 ? "Opening stock and movements agree with the closing count." : "Closing stock differs from the expected quantity."),
      expectedMinor: null, observedMinor: null, differenceMinor: null, units: { expected, observed, difference },
      evidence: rows.map((row) => ({ source: "inventory", line: row.line })),
      identifiers: [location],
    };
  }
  if (!grouped.size) return [result(location, [], null, null, "No inventory rows cover this warehouse and period.")];
  return [...grouped].map(([sku, rows]) => {
    const opening = rows.filter((row) => kind(row) === "opening");
    const closing = rows.filter((row) => kind(row) === "closing");
    const coverage = rows.filter((row) => kind(row) === "movement_count");
    const moves = rows.filter((row) => !stockKinds.has(kind(row)));
    const observed = closing.length === 1 && closing[0].fields.stock_date === through && !blocked.has(sku) ? quantity(closing[0]) : null;
    if (opening.length !== 1 || opening[0].fields.stock_date !== from || observed === null ||
      coverage.length !== 1 || coverage[0].fields.stock_date !== through || quantity(coverage[0]) !== moves.length) {
      return result(sku, rows, null, observed, "Confirm unique opening and closing counts at the period boundaries and verify the declared movement count.");
    }
    const expected = moves.reduce((total, row) => total + quantity(row) * (additions.has(kind(row)) ? 1 : -1), quantity(opening[0]));
    return result(sku, rows, expected, observed);
  });
}
