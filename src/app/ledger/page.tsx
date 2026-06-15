"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { TierPill, VerdictStamp } from "@/components/marks";
import type { LedgerRecord } from "@/lib/types";

export default function LedgerPage() {
  const [records, setRecords] = useState<LedgerRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/users/me")
      .then((r) => r.ok ? r.json() : null)
      .then((d) => setIsAdmin(d?.user?.role === "admin"))
      .catch(() => {});
  }, []);

  function load() {
    fetch("/api/ledger")
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
        setRecords(d.records);
      })
      .catch((e) => setError((e as Error).message));
  }

  useEffect(load, []);

  async function deleteRecord(id: string) {
    if (!confirm(`Delete assessment ${id}? This cannot be undone.`)) return;
    setDeleting(id);
    try {
      const res = await fetch(`/api/ledger/${encodeURIComponent(id)}`, { method: "DELETE" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeleting(null);
    }
  }

  return (
    <>
      <h1 className="page-title rise">Compliance Ledger</h1>
      <p className="page-lede rise-2">
        The living audit trail. Every assessment is written as an immutable,
        timestamped record to Azure Blob Storage — evidence that the AI
        management system is operational, not just documented.
      </p>

      {error && (
        <div className="error-box" role="alert">
          Could not read the ledger: {error}
        </div>
      )}

      {!error && records === null && (
        <p className="kicker" style={{ padding: "24px 0" }}>
          Reading ledger…
        </p>
      )}

      {records !== null && records.length === 0 && (
        <div className="panel panel-pad rise-3">
          <p>
            The ledger is empty.{" "}
            <Link href="/assess" style={{ borderBottom: "1px solid var(--accent)" }}>
              Run the first assessment →
            </Link>
          </p>
        </div>
      )}

      {records !== null && records.length > 0 && (
        <table className="ledger-table rise-3">
          <thead>
            <tr>
              <th>Assessment</th>
              <th>Timestamp (UTC)</th>
              <th>Product</th>
              <th>Feature</th>
              <th>Tier</th>
              <th style={{ textAlign: "right" }}>Score</th>
              <th>Verdict</th>
              {isAdmin && <th></th>}
            </tr>
          </thead>
          <tbody>
            {records.map((r) => (
              <tr key={r.assessment_id}>
                <td className="mono">
                  <Link
                    href={`/ledger/${r.assessment_id}`}
                    style={{ fontWeight: 600, borderBottom: "1px solid var(--rule-dark)" }}
                  >
                    {r.assessment_id}
                  </Link>
                </td>
                <td className="mono">{r.timestamp.replace("T", " ").slice(0, 19)}</td>
                <td style={{ fontWeight: 600 }}>{r.product}</td>
                <td style={{ maxWidth: 280, fontSize: 13, color: "var(--ink-soft)" }}>
                  {r.feature.length > 110 ? r.feature.slice(0, 110) + "…" : r.feature}
                </td>
                <td>
                  <TierPill tier={r.risk_tier} />
                </td>
                <td className="mono" style={{ textAlign: "right", fontWeight: 600 }}>
                  {r.readiness_score}
                </td>
                <td>
                  <VerdictStamp verdict={r.verdict} small />
                </td>
                {isAdmin && (
                  <td>
                    <button
                      className="linkish danger"
                      onClick={() => deleteRecord(r.assessment_id)}
                      disabled={deleting === r.assessment_id}
                    >
                      {deleting === r.assessment_id ? "…" : "Delete"}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
