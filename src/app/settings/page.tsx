"use client";

/**
 * Admin settings console: Ontology, Organisation, Documents, Users.
 * Config sections render a structured summary plus a validated JSON editor —
 * every save is checked server-side (schema + referential integrity) and
 * rejected edits return the full error list.
 */
import { useCallback, useEffect, useState } from "react";

type Tab = "ontology" | "organisation" | "documents" | "users";

interface Meta {
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  source: "seed" | "custom";
}

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>("ontology");
  const [me, setMe] = useState<{ role: string } | null>(null);

  useEffect(() => {
    fetch("/api/users/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setMe(d?.user ?? null))
      .catch(() => setMe(null));
  }, []);

  return (
    <>
      <h1 className="page-title rise">Settings</h1>
      <p className="page-lede rise-2">
        Adapt GovernIQ to your organisation: edit the semantic ontology, the
        AIMS register, the knowledge base, and user access. Every change is
        validated for referential integrity before it takes effect.
      </p>

      {me && me.role !== "admin" && (
        <div className="notice">
          You are signed in as a member. Settings are read-only for your role —
          ask an administrator for changes.
        </div>
      )}

      <div className="tab-row rise-3">
        {(
          [
            ["ontology", "Ontology"],
            ["organisation", "Organisation"],
            ["documents", "Documents"],
            ["users", "Users"]
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            className={`tab ${tab === key ? "active" : ""}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "ontology" && (
        <ConfigPanel
          endpoint="/api/config/ontology"
          title="Fabric IQ ontology"
          description="Risk tiers, control catalogue, scoring thresholds, and auto-fail rules. Controls referenced by a risk tier or product cannot be removed."
          summarise={(cfg: any) => [
            ["Controls", cfg.control_catalogue?.length],
            ["Risk tiers", cfg.risk_tiers?.length],
            ["PASS threshold", cfg.readiness_scoring?.thresholds?.PASS?.min_score],
            [
              "Conditions threshold",
              cfg.readiness_scoring?.thresholds?.APPROVE_WITH_CONDITIONS?.min_score
            ]
          ]}
        />
      )}
      {tab === "organisation" && (
        <ConfigPanel
          endpoint="/api/config/organisation"
          title="Organisation profile"
          description="Organisation identity, product portfolio, AIMS register status per product, and demo scenarios. Control references are validated against the ontology catalogue."
          summarise={(cfg: any) => [
            ["Organisation", cfg.organisation?.name],
            ["Products", cfg.products?.length],
            ["Demo scenarios", cfg.demo_scenarios?.length],
            ["AIMS readiness", `${cfg.organisation?.aims_overall_readiness}%`]
          ]}
        />
      )}
      {tab === "documents" && <DocumentsPanel />}
      {tab === "users" && <UsersPanel />}
    </>
  );
}

// ── Config sections ──────────────────────────────────────────────────────
function ConfigPanel({
  endpoint,
  title,
  description,
  summarise
}: {
  endpoint: string;
  title: string;
  description: string;
  summarise: (cfg: any) => [string, unknown][];
}) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [text, setText] = useState("");
  const [summary, setSummary] = useState<[string, unknown][]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(endpoint);
    if (!res.ok) {
      setErrors([(await res.json()).error ?? `HTTP ${res.status}`]);
      return;
    }
    const data = await res.json();
    setMeta(data.meta);
    setText(JSON.stringify(data.config, null, 2));
    setSummary(summarise(data.config));
    setErrors([]);
  }, [endpoint, summarise]);

  useEffect(() => {
    load();
  }, [load]);

  async function save() {
    setBusy(true);
    setErrors([]);
    setMessage(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      setErrors([`Invalid JSON: ${(e as Error).message}`]);
      setBusy(false);
      return;
    }
    const res = await fetch(endpoint, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed)
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setErrors(data.details ?? [data.error ?? `HTTP ${res.status}`]);
      return;
    }
    setMessage(`Saved — now version ${data.meta.version}`);
    load();
  }

  async function reset() {
    if (!confirm("Reset ALL configuration (ontology AND organisation) to the shipped seed data?")) return;
    setBusy(true);
    const res = await fetch("/api/config/reset", { method: "POST" });
    const data = await res.json();
    setBusy(false);
    setMessage(res.ok ? data.message : null);
    setErrors(res.ok ? [] : [data.error]);
    load();
  }

  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {meta && (
          <span className="kicker">
            v{meta.version} · {meta.source}
            {meta.updated_at
              ? ` · ${meta.updated_at.slice(0, 16).replace("T", " ")} by ${meta.updated_by}`
              : " (unmodified)"}
          </span>
        )}
      </div>
      <p style={{ margin: "14px 0", color: "var(--ink-soft)", maxWidth: "70ch" }}>
        {description}
      </p>

      <table className="ledger-table" style={{ marginBottom: 22 }}>
        <tbody>
          {summary.map(([k, v]) => (
            <tr key={k}>
              <td className="mono" style={{ width: 240 }}>
                {k.toUpperCase()}
              </td>
              <td style={{ fontWeight: 600 }}>{String(v ?? "—")}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <textarea
        className="json-editor"
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
      />
      {errors.length > 0 && (
        <div className="error-box" role="alert">
          <strong>Rejected — fix and retry:</strong>
          {errors.map((e) => (
            <div key={e}>· {e}</div>
          ))}
        </div>
      )}
      {message && <div className="success-box">{message}</div>}
      <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
        <button className="btn" onClick={save} disabled={busy}>
          Validate &amp; save
        </button>
        <button className="btn ghost" onClick={load} disabled={busy}>
          Discard edits
        </button>
        <button className="btn ghost" onClick={reset} disabled={busy}>
          Reset to seed
        </button>
      </div>
    </section>
  );
}

// ── Documents ────────────────────────────────────────────────────────────
interface DocInfo {
  name: string;
  size_bytes: number;
  uploaded_at: string;
  uploaded_by: string;
  chunk_count: number;
  warnings: string[];
}

function DocumentsPanel() {
  const [docs, setDocs] = useState<DocInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  const load = useCallback(() => {
    fetch("/api/documents")
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setDocs(d.documents);
        setError(null);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(load, [load]);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const form = new FormData();
    form.append("file", file);
    form.append("overwrite", String(overwrite));
    const res = await fetch("/api/documents", { method: "POST", body: form });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? `HTTP ${res.status}`);
      return;
    }
    const warnings = data.document.warnings?.length
      ? ` Warnings: ${data.document.warnings.join(" ")}`
      : "";
    setMessage(
      `Ingested ${data.document.name}: ${data.document.chunk_count} clause-level chunks indexed.${warnings}`
    );
    setFile(null);
    load();
  }

  async function remove(name: string) {
    if (!confirm(`Delete ${name} and remove its chunks from the index?`)) return;
    setBusy(true);
    const res = await fetch(`/api/documents/${encodeURIComponent(name)}`, {
      method: "DELETE"
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) setError(data.error);
    else setMessage(data.message);
    load();
  }

  return (
    <section className="section">
      <div className="section-head">
        <h2>Knowledge base documents</h2>
        <span className="kicker">Foundry IQ · Azure AI Search index</span>
      </div>
      <p style={{ margin: "14px 0", color: "var(--ink-soft)", maxWidth: "70ch" }}>
        Upload your organisation&apos;s policies, SOA, or the licensed ISO/IEC
        42001 PDF. Documents are split into clause-level chunks and indexed —
        agents cite only what is indexed here. Copyright reminder: indexed
        standard text stays in your private index; do not redistribute it.
      </p>

      <div className="panel panel-pad" style={{ marginBottom: 24 }}>
        <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="file"
            accept=".md,.txt,.pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="file-input"
          />
          <label className="mono-label" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(e) => setOverwrite(e.target.checked)}
            />
            overwrite existing
          </label>
          <button className="btn" onClick={upload} disabled={!file || busy}>
            {busy ? "Ingesting…" : "Upload & ingest"}
          </button>
        </div>
      </div>

      {error && <div className="error-box">{error}</div>}
      {message && <div className="success-box">{message}</div>}

      {docs && docs.length === 0 && (
        <p style={{ color: "var(--ink-soft)" }}>
          No documents uploaded via the API yet. (Documents indexed via the CLI
          scripts appear in the index but not in this list.)
        </p>
      )}
      {docs && docs.length > 0 && (
        <table className="ledger-table">
          <thead>
            <tr>
              <th>Document</th>
              <th>Chunks</th>
              <th>Size</th>
              <th>Uploaded</th>
              <th>By</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.name}>
                <td className="mono" style={{ fontWeight: 600 }}>
                  {d.name}
                  {d.warnings.length > 0 && (
                    <div style={{ color: "var(--warn)", fontSize: 12 }}>
                      ⚠ {d.warnings.join(" ")}
                    </div>
                  )}
                </td>
                <td className="mono">{d.chunk_count}</td>
                <td className="mono">{(d.size_bytes / 1024).toFixed(1)} KB</td>
                <td className="mono">{d.uploaded_at.slice(0, 16).replace("T", " ")}</td>
                <td>{d.uploaded_by}</td>
                <td>
                  <button className="linkish danger" onClick={() => remove(d.name)} disabled={busy}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// ── Users ────────────────────────────────────────────────────────────────
interface UserRow {
  id: string;
  username?: string;
  email?: string;
  name: string;
  role: string;
  source: string;
  disabled: boolean;
  daily_assessment_limit?: number;
}

function UsersPanel() {
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({
    username: "",
    password: "",
    name: "",
    email: "",
    role: "member",
    daily_assessment_limit: ""
  });

  const load = useCallback(() => {
    fetch("/api/users")
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setUsers(d.users);
        setError(null);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(load, [load]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        daily_assessment_limit:
          form.daily_assessment_limit === ""
            ? undefined
            : Number(form.daily_assessment_limit)
      })
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error);
      return;
    }
    setMessage(`User ${data.user.username} created`);
    setForm({ username: "", password: "", name: "", email: "", role: "member", daily_assessment_limit: "" });
    load();
  }

  async function patch(id: string, body: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) setError(data.error);
    else setMessage("User updated");
    load();
  }

  return (
    <section className="section">
      <div className="section-head">
        <h2>Users &amp; limits</h2>
        <span className="kicker">Local accounts + Azure AD auto-provisioned</span>
      </div>

      {error && <div className="error-box">{error}</div>}
      {message && <div className="success-box">{message}</div>}

      {users && (
        <table className="ledger-table" style={{ marginTop: 16 }}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Sign-in</th>
              <th>Source</th>
              <th>Role</th>
              <th>Daily limit</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} style={u.disabled ? { opacity: 0.5 } : undefined}>
                <td style={{ fontWeight: 600 }}>{u.name}</td>
                <td className="mono">{u.username ?? u.email ?? u.id.slice(0, 12)}</td>
                <td className="mono">{u.source}</td>
                <td className="mono">{u.role}</td>
                <td className="mono">
                  {u.daily_assessment_limit === -1
                    ? "unlimited"
                    : u.daily_assessment_limit ?? "default"}
                  <button
                    className="linkish"
                    onClick={() => {
                      const v = prompt(
                        "Daily assessment limit (-1 = unlimited):",
                        String(u.daily_assessment_limit ?? "")
                      );
                      if (v !== null && v !== "")
                        patch(u.id, { daily_assessment_limit: Number(v) });
                    }}
                  >
                    edit
                  </button>
                </td>
                <td className="mono">{u.disabled ? "disabled" : "active"}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button
                    className="linkish"
                    onClick={() =>
                      patch(u.id, { role: u.role === "admin" ? "member" : "admin" },
                        `Change ${u.name} to ${u.role === "admin" ? "member" : "admin"}?`)
                    }
                  >
                    {u.role === "admin" ? "demote" : "make admin"}
                  </button>{" "}
                  <button
                    className="linkish danger"
                    onClick={() =>
                      patch(u.id, { disabled: !u.disabled },
                        `${u.disabled ? "Enable" : "Disable"} ${u.name}?`)
                    }
                  >
                    {u.disabled ? "enable" : "disable"}
                  </button>
                  {u.source === "local" && (
                    <>
                      {" "}
                      <button
                        className="linkish"
                        onClick={() => {
                          const v = prompt("New password (min 10 chars, letter + digit):");
                          if (v) patch(u.id, { password: v });
                        }}
                      >
                        reset pw
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="section-head" style={{ marginTop: 44 }}>
        <h2>Create local user</h2>
      </div>
      <form
        onSubmit={createUser}
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, 1fr)",
          gap: 16,
          marginTop: 18,
          maxWidth: 760
        }}
      >
        <div className="field">
          <label className="kicker">Username</label>
          <input className="text-input" required value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })} />
        </div>
        <div className="field">
          <label className="kicker">Password</label>
          <input className="text-input" type="password" required value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </div>
        <div className="field">
          <label className="kicker">Full name</label>
          <input className="text-input" required value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="field">
          <label className="kicker">Email (optional)</label>
          <input className="text-input" type="email" value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div className="field">
          <label className="kicker">Role</label>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="member">member</option>
            <option value="admin">admin</option>
          </select>
        </div>
        <div className="field">
          <label className="kicker">Daily limit (blank = default)</label>
          <input className="text-input" type="number" min={-1} value={form.daily_assessment_limit}
            onChange={(e) => setForm({ ...form, daily_assessment_limit: e.target.value })} />
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <button className="btn">Create user</button>
        </div>
      </form>
    </section>
  );
}
