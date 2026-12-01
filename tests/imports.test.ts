import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { sourceFields, commerceSourceTypes as sourceTypes } from "../shared/imports.ts";
import type { MappingInput, SourceType } from "../shared/imports.ts";
import { parseCsv, validateCsv } from "../server/csv.ts";

function fixtureMapping(source: SourceType): MappingInput {
  return {
    columns: Object.fromEntries(sourceFields[source].map(({ key }) => [key, key])),
    settings: { currency: "INR", amountFormat: "decimal", timeZone: "Asia/Kolkata" },
  };
}

test("normalizes all three fixture formats, keeping IDs, duplicate evidence and physical lines", async () => {
  const counts = [13, 23, 6];
  for (const [i, source] of sourceTypes.entries()) {
    const bytes = await readFile(new URL(`../fixtures/phase-0/${source}.csv`, import.meta.url));
    const parsed = parseCsv(bytes);
    const { validation, normalized } = validateCsv(source, parsed, fixtureMapping(source));
    assert.deepEqual(validation, { rowCount: counts[i], validRows: counts[i], errorCount: 0, errors: [] });
    assert.equal(normalized[0].line, 2);
    if (source === "orders") {
      assert.equal(normalized[0].fields.order_id, "00100");
      assert.equal(normalized[0].fields.amount_minor, 100000);
      assert.equal(normalized[0].fields.occurred_at, "2026-11-02T03:30:00.000Z");
    }
    if (source === "settlements") {
      assert.deepEqual(normalized.filter((row) => row.fields.entry_id === "PAY-300").map((row) => row.line), [9, 10]);
    }
  }
});

test("a rejected row identifies its line after a blank line and does not round an invalid amount", () => {
  const csv = parseCsv(Buffer.from("deposit_id,deposit_ref,posted_at,currency,amount\r\n\r\nD-1,R-1,2026-11-14T10:00:00+05:30,INR,1.999\r\n"));
  const { validation, normalized } = validateCsv("bank-deposits", csv, fixtureMapping("bank-deposits"));
  assert.equal(normalized.length, 0);
  assert.deepEqual(validation.errors.map(({ line, field }) => ({ line, field })), [{ line: 3, field: "amount" }]);
});

test("rejects duplicate headers, ragged rows, non-UTF-8 and too many records", () => {
  assert.throws(() => parseCsv(Buffer.from("reference,reference\na,b")), /unique/);
  assert.throws(() => parseCsv(Buffer.from("reference,amount\na")), /Malformed CSV on line 2/);
  assert.throws(() => parseCsv(Buffer.from([255])), /valid UTF-8/);
  assert.throws(() => parseCsv(Buffer.from("reference\n" + "example\n".repeat(10_001))), /10000 data rows/);
});
