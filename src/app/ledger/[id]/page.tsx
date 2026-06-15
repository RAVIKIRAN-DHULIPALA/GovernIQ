"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AssessmentResult } from "@/components/AssessmentResult";
import type { LedgerRecord } from "@/lib/types";

export default function LedgerDetailPage({
  params
}: {
  params: { id: string };
}) {
  const router = useRouter();
  const [record, setRecord] = useState<LedgerRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    fetch("/api/users/me")
      .then((r) => r.ok ? r.json() : null)
      .then((d) => setIsAdmin(d?.user?.role === "admin"))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch(`/api/ledger/${encodeURIComponent(params.id)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
        setRecord(d);
      })
      .catch((e) => setError((e as Error).message));
  }, [params.id]);

  async function deleteRecord() {
    if (!confirm(`Delete assessment ${params.id}? This cannot be undone.`)) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/ledger/${encodeURIComponent(params.id)}`, { method: "DELETE" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      router.push("/ledger");
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  }

  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: 24, marginTop: 44 }}>
        <p className="kicker">
          <Link href="/ledger">← Compliance Ledger</Link>
        </p>
        {isAdmin && record && (
          <button
            className="linkish danger"
            onClick={deleteRecord}
            disabled={deleting}
            style={{ marginLeft: "auto" }}
          >
            {deleting ? "Deleting…" : "Delete record"}
          </button>
        )}
      </div>
      <h1 className="page-title" style={{ marginTop: 6 }}>
        {params.id}
      </h1>

      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}
      {!error && !record && (
        <p className="kicker" style={{ padding: "24px 0" }}>
          Reading record…
        </p>
      )}
      {record && (
        <>
          <p className="page-lede">
            {record.product} · {record.feature}
          </p>
          <AssessmentResult record={record} />
        </>
      )}
    </>
  );
}
