export const commerceSourceTypes = ["orders", "settlements", "bank-deposits"] as const;
export const sourceTypes = [...commerceSourceTypes, "inventory"] as const;
export type SourceType = (typeof sourceTypes)[number];
type Field = { key: string; label: string; optional?: boolean };
const orderId = { key: "order_id", label: "Order ID" };
const refundRef = { key: "refund_ref", label: "Refund reference", optional: true };
const occurredAt = { key: "occurred_at", label: "Event time" };
const moneyFields = [{ key: "currency", label: "Currency" }, { key: "amount", label: "Amount" }];
export const inventoryTypes = ["opening", "receipt", "fulfillment", "return", "adjustment_in", "adjustment_out", "closing", "movement_count"] as const;
export const sourceFields: Record<SourceType, Field[]> = {
  inventory: [
    { key: "record_id", label: "Record ID" }, { key: "inventory_type", label: "Inventory record type" },
    { key: "sku", label: "SKU" }, { key: "location", label: "Warehouse" },
    { key: "stock_date", label: "Stock date" }, { key: "quantity", label: "Quantity" },
  ],
  orders: [
    { key: "record_id", label: "Record ID" }, { key: "record_type", label: "Record type" },
    orderId, refundRef, occurredAt, ...moneyFields,
  ],
  settlements: [
    { key: "entry_id", label: "Entry ID" }, { key: "entry_type", label: "Entry type" },
    orderId, refundRef, { key: "batch_id", label: "Batch ID" },
    { key: "deposit_ref", label: "Deposit reference" },
    { key: "expected_deposit_date", label: "Expected deposit date" }, occurredAt, ...moneyFields,
  ],
  "bank-deposits": [
    { key: "deposit_id", label: "Deposit ID" }, { key: "deposit_ref", label: "Deposit reference" },
    { key: "posted_at", label: "Posting time" }, ...moneyFields,
  ],
};
export const sourceLabels: Record<SourceType, string> = {
  orders: "Orders and expected refunds",
  settlements: "Settlement entries",
  "bank-deposits": "Bank deposits",
  inventory: "Inventory records",
};
export const limits = { bytes: 1024 * 1024, rows: 10_000, columns: 40, displayedErrors: 100 };
export type Settings = { currency: "INR" | "USD" | "EUR"; amountFormat: "decimal" | "minor"; timeZone: string };
export type ColumnMapping = Record<string, string>;
export type MappingInput = { columns: ColumnMapping; settings: Settings };
export type RowError = { line: number; field: string; message: string };
export type Validation = { rowCount: number; validRows: number; errorCount: number; errors: RowError[] };
export type UploadSummary = {
  id: string; filename: string; source: SourceType; status: "draft" | "finalized";
  rowCount: number; createdAt: string;
};
export type UploadDetail = UploadSummary & {
  headers: string[]; preview: { line: number; values: string[] }[];
  finalizedMapping?: MappingInput; validation?: Validation;
};
export type SavedMapping = MappingInput & { id: string; name: string; source: SourceType; version: number };
