"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AssessmentResult } from "@/components/AssessmentResult";
import type { LedgerRecord } from "@/lib/types";

export default function LedgerDetailPage({
  params
}: {
  params: { id: string };
}) {
  const [record, setRecord] = useState<LedgerRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/ledger/${encodeURIComponent(params.id)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
        setRecord(d);
      })
      .catch((e) => setError((e as Error).message));
  }, [params.id]);

  return (
    <>
      <p className="kicker" style={{ marginTop: 44 }}>
        <Link href="/ledger">← Compliance Ledger</Link>
      </p>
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
