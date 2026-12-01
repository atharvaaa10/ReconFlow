import { parse } from "csv-parse/sync";
import { z } from "zod";
import { inventoryTypes, limits, sourceFields } from "../shared/imports.ts";
import type { MappingInput, SourceType, Validation } from "../shared/imports.ts";

export class InputError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

type RawRecord = { record: string[]; info: { lines: number } };
export type ParsedCsv = { headers: string[]; rows: { line: number; values: string[] }[] };

export function parseCsv(bytes: Buffer): ParsedCsv {
  let records: RawRecord[];
  try {
    const csv = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    records = parse(csv, {
      bom: true, skip_empty_lines: true, relax_column_count: false,
      info: true, to: limits.rows + 2, max_record_size: 32_768,
    }) as unknown as RawRecord[];
  } catch (error) {
    const line = typeof error === "object" && error && "lines" in error && typeof error.lines === "number"
      ? error.lines : undefined;
    throw new InputError(line ? `Malformed CSV on line ${line}.` : "Upload a valid UTF-8 CSV file.");
  }
  const headers = records[0]?.record.map((header) => header.trim()) ?? [];
  if (!headers.length || headers.length > limits.columns || headers.some((header) => !header || header.length > 100 || /[\u0000-\u001f]/.test(header))) {
    throw new InputError(`Provide 1 to ${limits.columns} nonempty column headers of up to 100 characters.`);
  }
  if (new Set(headers).size !== headers.length) throw new InputError("Column headers must be unique.");
  const rows = records.slice(1).map(({ record, info }) => ({ line: info.lines, values: record }));
  if (!rows.length || rows.length > limits.rows) throw new InputError(`Provide 1 to ${limits.rows} data rows.`);
  return { headers, rows };
}

export const mappingSchema = z.object({
  columns: z.record(z.string().max(50), z.string().min(1).max(100)),
  settings: z.object({
    currency: z.enum(["INR", "USD", "EUR"]),
    amountFormat: z.enum(["decimal", "minor"]),
    timeZone: z.string().max(80).refine((value) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }, "Enter a valid time zone such as Asia/Kolkata."),
  }),
});

export function checkMapping(source: SourceType, mapping: MappingInput, headers?: string[]) {
  const fields = sourceFields[source];
  const mapped = Object.entries(mapping.columns);
  const used = mapped.map(([, header]) => header);
  if (mapped.some(([key]) => !fields.some((field) => field.key === key))) {
    throw new InputError("Mapping includes an unsupported field.");
  }
  for (const field of fields) {
    if (!field.optional && !Object.hasOwn(mapping.columns, field.key)) {
      throw new InputError(`Choose a column for ${field.label}.`);
    }
  }
  if (new Set(used).size !== used.length) throw new InputError("Map each field to a different column.");
  if (headers && used.some((header) => !headers.includes(header))) {
    throw new InputError("One or more saved columns are absent from this CSV.");
  }
}

function minorUnits(value: string, format: MappingInput["settings"]["amountFormat"]) {
  const match = (format === "decimal" ? /^(\d{1,10})(?:\.(\d{1,2}))?$/ : /^(\d{1,12})$/).exec(value);
  if (!match) return null;
  if (format === "minor") return Number(match[1]);
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

const timestamp = z.iso.datetime({ offset: true });
const calendarDate = z.iso.date();
const types: Partial<Record<string, readonly string[]>> = {
  inventory_type: inventoryTypes,
  record_type: ["order", "refund"],
  entry_type: ["capture", "fee", "refund", "adjustment_credit", "adjustment_debit"],
};

export function validateCsv(source: SourceType, csv: ParsedCsv, mapping: MappingInput) {
  checkMapping(source, mapping, csv.headers);
  const errors: Validation["errors"] = [];
  let errorCount = 0;
  const normalized = [];
  const positions = sourceFields[source].map((field) => ({
    ...field,
    index: csv.headers.indexOf(mapping.columns[field.key] ?? ""),
  }));
  for (const row of csv.rows) {
    const fields: Record<string, string | number | null> = {};
    const startErrors = errorCount;
    const error = (field: string, message: string) => {
      errorCount++;
      if (errors.length < limits.displayedErrors) errors.push({ line: row.line, field, message });
    };
    for (const field of positions) {
      const value = (row.values[field.index] ?? "").trim();
      if (!value) {
        if (!field.optional) error(field.key, "A value is required.");
        fields[field.key] = null;
      } else if (field.key === "amount") {
        const amount = minorUnits(value, mapping.settings.amountFormat);
        if (amount === null) error(field.key, "Enter a nonnegative amount in the selected format.");
        fields.amount_minor = amount;
      } else if (field.key === "currency") {
        const currency = value.toUpperCase();
        if (currency !== mapping.settings.currency) error(field.key, `Expected ${mapping.settings.currency}.`);
        fields[field.key] = currency;
      } else if (field.key.endsWith("_at")) {
        if (!timestamp.safeParse(value).success) error(field.key, "Use an ISO timestamp with a UTC offset.");
        else fields[field.key] = new Date(value).toISOString();
      } else if (field.key === "quantity") {
        if (!/^\d{1,9}$/.test(value)) error(field.key, "Enter a whole number from 0 to 999999999.");
        else fields.quantity = Number(value);
      } else if (field.key === "expected_deposit_date" || field.key === "stock_date") {
        if (!calendarDate.safeParse(value).success) error(field.key, "Use a valid date in YYYY-MM-DD format.");
        fields[field.key] = value;
      } else {
        const allowed = types[field.key];
        if (allowed && !allowed.includes(value)) error(field.key, `Use one of ${allowed.join(", ")}.`);
        if (value.length > 120 || /[\u0000-\u001f]/.test(value)) error(field.key, "Use at most 120 characters without control codes.");
        fields[field.key] = value;
      }
    }
    if (errorCount === startErrors) normalized.push({ line: row.line, fields });
  }
  const validation: Validation = { rowCount: csv.rows.length, validRows: normalized.length, errorCount, errors };
  return { validation, normalized };
}
