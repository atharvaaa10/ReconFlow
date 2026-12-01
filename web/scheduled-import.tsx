import { useEffect, useState } from "react";
import { api, message } from "./api.ts";

type Schedule = {
  enabled: boolean; canRetry: boolean; intervalSeconds?: number; status?: "imported" | "unchanged" | "failed";
  checkedAt?: string; lastSuccessAt?: string; uploadId?: string; message?: string;
};
const labels = { imported: "Imported", unchanged: "Source unchanged", failed: "Check failed" };

export function ScheduledImport({ base, onRefresh }: { base: string; onRefresh: () => Promise<void> }) {
  const [value, setValue] = useState<Schedule>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const route = base + "/scheduled-import";
  useEffect(() => {
    const controller = new AbortController();
    let seen: string | undefined;
    async function poll() {
      try {
        const status = await api<Schedule>(route, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setValue(status);
        if (status.lastSuccessAt && status.lastSuccessAt !== seen) {
          seen = status.lastSuccessAt;
          await onRefresh();
        }
      } catch (error) {
        if (!controller.signal.aborted) setError(message(error));
      }
    }
    void poll();
    const interval = setInterval(() => void poll(), 5000);
    return () => { controller.abort(); clearInterval(interval); };
  }, [route, onRefresh]);

  async function retry() {
    setBusy(true); setError("");
    try {
      setValue(await api<Schedule>(route + "/retry", { method: "POST" }));
      await onRefresh();
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }

  if (!value?.enabled && !error) return null;
  const when = (time?: string) => time ? new Date(time).toLocaleString() : "None yet";
  return <section className="card">
    <div className="card-head"><h2>Scheduled inventory import</h2>
      {value?.canRetry && <button type="button" className="secondary" disabled={busy} onClick={() => void retry()}>{busy ? "Checking…" : "Check now"}</button>}
    </div>
    {value?.enabled && <>
      <p>{value.status ? labels[value.status] : "Waiting for first check"} · Every {value.intervalSeconds} seconds</p>
      <p className="muted">Last checked {when(value.checkedAt)} · Last successful check {when(value.lastSuccessAt)}</p>
      {value.message && <p className="error" role="status">{value.message}</p>}
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
