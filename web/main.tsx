import { StrictMode, useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { api, ApiError, json, message } from "./api.ts";
import { Imports } from "./imports.tsx";
import { Runs } from "./runs.tsx";
import { Cases } from "./cases.tsx";
import "./style.css";

type Account = { email: string };
type Workspace = { id: string; name: string; role: "admin" | "reviewer" };
type Member = { id: string; email: string; role: Workspace["role"] };

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>ReconFlow</div>;
}

function SignIn({ onSignIn }: { onSignIn: (account: Account) => void }) {
  const [register, setRegister] = useState(false);
  const [enrollmentRequired, setEnrollmentRequired] = useState<boolean | undefined>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!register) return;
    const controller = new AbortController();
    void api<{ enrollmentRequired: boolean }>("/config", { signal: controller.signal })
      .then((config) => { if (!controller.signal.aborted) setEnrollmentRequired(config.enrollmentRequired); })
      .catch((reason) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [register]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try { onSignIn(await api<Account>(`/auth/${register ? "register" : "login"}`, json("POST", Object.fromEntries(data)))); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  return <main className="auth-layout">
    <section className="auth-intro">
      <Brand />
      <div><h1>A workspace for reconciliation</h1><p>Prepare orders, settlements, and bank deposits for review in one place.</p></div>
    </section>
    <section className="auth-panel">
      <form onSubmit={submit} className="auth-form">
        <h2>{register ? "Create an account" : "Sign in"}</h2>
        <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
        <label>Password<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={register ? 12 : undefined} maxLength={128} required /></label>
        {register && <p className="muted hint">Use at least 12 characters.</p>}
        {register && enrollmentRequired && <label>Enrollment code<input name="enrollmentCode" required maxLength={48} autoComplete="off" /></label>}
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={busy || (register && enrollmentRequired === undefined)} type="submit">{busy ? "Working…" : register ? "Create account" : "Sign in"}</button>
        <button className="text-button" type="button" disabled={busy} onClick={() => { setRegister(!register); setError(""); }}>{register ? "Back to sign in" : "Create an account"}</button>
      </form>
    </section>
  </main>;
}

function Members({ base }: { base: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => setMembers(await api<Member[]>(base + "/members")), [base]);
  useEffect(() => { void refresh().catch((reason) => setError(message(reason))); }, [refresh]);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      await api(base + "/members", json("POST", Object.fromEntries(new FormData(form))));
      form.reset();
      await refresh();
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  async function remove(memberId: string) {
    setBusy(true);
    setError("");
    try { await api(`${base}/members/${memberId}`, { method: "DELETE" }); await refresh(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <>
    <header className="page-heading"><p className="eyebrow">Workspace settings</p><h1>Members</h1><p>Give registered colleagues reviewer access to this workspace.</p></header>
    <section className="card">
      <h2>Add a reviewer</h2>
      <form className="inline-form" onSubmit={add}><label>Account email<input name="email" type="email" required maxLength={254} /></label><button disabled={busy}>Add reviewer</button></form>
      {error && <p role="alert" className="error">{error}</p>}
    </section>
    <section className="card">
      <h2>Workspace access</h2>
      <p className="muted hint">Workspace ID <code>{base.split("/").at(-1)}</code></p>
      <div className="table-scroll"><table><thead><tr><th>Account</th><th>Role</th><th>Actions</th></tr></thead>
        <tbody>{members.map((member) => <tr key={member.id}><td>{member.email}</td><td>{member.role === "admin" ? "Admin" : "Reviewer"}</td><td>{member.role === "reviewer" ? <button className="text-button" disabled={busy} aria-label={`Remove ${member.email}`} onClick={() => void remove(member.id)}>Remove</button> : "—"}</td></tr>)}</tbody>
      </table></div>
    </section>
  </>;
}

function WorkspaceApp({ account, onLogout }: { account: Account; onLogout: () => void }) {
  const [spaces, setSpaces] = useState<Workspace[]>([]);
  const [selected, setSelected] = useState("");
  const [page, setPage] = useState<"imports" | "runs" | "cases" | "members">("imports");
  const [reportRun, setReportRun] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<Workspace[]>("/workspaces").then((items) => {
      if (!active) return;
      setSpaces(items);
      setSelected(items[0]?.id ?? "");
    }).catch((reason) => { if (active) setError(message(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const workspace = spaces.find((item) => item.id === selected);
  const base = `/workspaces/${selected}`;

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const item = await api<Workspace>("/workspaces", json("POST", Object.fromEntries(new FormData(event.currentTarget))));
      setSpaces((items) => [...items, item]);
      setSelected(item.id);
      setPage("imports");
      setCreating(false);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  async function signOut() {
    setBusy(true);
    setError("");
    try { await api("/auth/logout", { method: "POST" }); onLogout(); }
    catch (reason) { setError(message(reason)); setBusy(false); }
  }

  return <div className="app-layout">
    <aside className="sidebar">
      <Brand />
      {spaces.length > 0 && <label>Workspace<select value={selected} onChange={(e) => { setSelected(e.target.value); setPage("imports"); setCreating(false); }}>
        {spaces.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>}
      <nav aria-label="Workspace">
        {workspace && <button aria-current={!creating && page === "imports" ? "page" : undefined} onClick={() => { setPage("imports"); setCreating(false); }}>Imports</button>}
        {workspace && <button aria-current={!creating && page === "runs" ? "page" : undefined} onClick={() => { setPage("runs"); setCreating(false); }}>Runs</button>}
        {workspace && <button aria-current={!creating && page === "cases" ? "page" : undefined} onClick={() => {
          setReportRun(undefined); setPage("cases"); setCreating(false);
        }}>Exceptions</button>}
        {workspace?.role === "admin" && <button aria-current={!creating && page === "members" ? "page" : undefined} onClick={() => { setPage("members"); setCreating(false); }}>Members</button>}
        {workspace && <button onClick={() => setCreating(true)} aria-current={creating ? "page" : undefined}>New workspace</button>}
      </nav>
      <div className="sidebar-footer"><span>{account.email}</span><button disabled={busy} onClick={() => void signOut()}>Sign out</button></div>
    </aside>
    <main className="content">
      {error && <p role="alert" className="error">{error}</p>}
      {loading ? <p role="status">Loading workspaces…</p> : creating || !workspace ? <>
        <header className="page-heading"><h1>Create a workspace</h1><p>Keep imports and teammate access together.</p></header>
        <section className="card"><form className="inline-form" onSubmit={create}>
          <label>Workspace name<input name="name" required minLength={2} maxLength={80} /></label><button disabled={busy}>Create workspace</button>
        </form></section>
      </> : page === "members" && workspace.role === "admin" ? <Members key={selected} base={base} />
        : page === "runs" ? <Runs key={selected} base={base} review={(run) => { setReportRun(run); setPage("cases"); }} />
        : page === "cases" ? <Cases key={selected} base={base} runId={reportRun} clearRun={() => setReportRun(undefined)} />
        : <Imports key={selected} base={base} />}
    </main>
  </div>;
}

function App() {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [error, setError] = useState("");
  useEffect(() => {
    void api<Account>("/me").then(setAccount).catch((reason) => {
      if (!(reason instanceof ApiError && reason.status === 401)) setError(message(reason));
      setAccount(null);
    });
  }, []);
  if (account === undefined) return <main className="loading" role="status">Loading ReconFlow…</main>;
  if (error) return <main className="loading"><p role="alert">{error}</p><button onClick={() => window.location.reload()}>Retry</button></main>;
  return account ? <WorkspaceApp account={account} onLogout={() => setAccount(null)} /> : <SignIn onSignIn={setAccount} />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
