"use client";

import { useEffect, useMemo, useState } from "react";
import { AssessmentResult } from "@/components/AssessmentResult";
import type { LedgerRecord } from "@/lib/types";

interface Product {
  product_id: string;
  name: string;
  category: string;
  description: string;
}

interface Scenario {
  scenario_id: string;
  title: string;
  product: string;
  feature_description: string;
}

const AGENT_STEPS = [
  { key: "risk_classifier", idx: "AGENT 1", name: "Risk Classifier", desc: "Maps feature to controls, assigns risk tier (Foundry IQ grounded)" },
  { key: "gap_analyzer", idx: "AGENT 2", name: "Gap Analyzer", desc: "Compares required controls against the AIMS register" },
  { key: "evidence_drafter", idx: "AGENT 3", name: "Evidence Drafter", desc: "Drafts pre-filled audit evidence artifacts" },
  { key: "readiness_scorer", idx: "AGENT 4", name: "Readiness Scorer", desc: "Verifies chain coherence, scores readiness, plans remediation" },
  { key: "ledger_write", idx: "LEDGER", name: "Compliance Ledger", desc: "Timestamped record written to Azure Blob Storage" }
];

export default function AssessPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [productId, setProductId] = useState("");
  const [feature, setFeature] = useState("");
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [running, setRunning] = useState(false);
  const [stepIndex, setStepIndex] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LedgerRecord | null>(null);

  useEffect(() => {
    fetch("/api/portfolio")
      .then((r) => r.json())
      .then((d) => {
        setProducts(d.products ?? []);
        setScenarios(d.demo_scenarios ?? []);
        if (d.products?.length) setProductId(d.products[0].product_id);
      })
      .catch(() => setError("Failed to load product portfolio."));
  }, []);

  // Cosmetic stage ticker while the API call is in flight. The API is a
  // single call; real stage state lives server-side.
  useEffect(() => {
    if (!running) return;
    setStepIndex(0);
    const t = setInterval(
      () => setStepIndex((i) => Math.min(i + 1, AGENT_STEPS.length - 1)),
      2800
    );
    return () => clearInterval(t);
  }, [running]);

  const charCount = feature.trim().length;
  const valid = useMemo(
    () => productId !== "" && charCount >= 20 && charCount <= 8000,
    [productId, charCount]
  );

  async function run() {
    setError(null);
    setResult(null);
    setRunning(true);
    try {
      const payload: Record<string, string> = {
        product_id: productId,
        feature_description: feature.trim()
      };
      if (code.trim()) payload.code_snippet = code.trim();

      const res = await fetch("/api/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? `Assessment failed (HTTP ${res.status})`);
      }
      setResult(data as LedgerRecord);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
      setStepIndex(-1);
    }
  }

  return (
    <>
      <h1 className="page-title rise">New Assessment</h1>
      <p className="page-lede rise-2">
        Describe the feature being added to a product. Four specialised agents
        will classify risk, find control gaps, draft evidence, and score
        readiness — every clause citation grounded in the indexed ISO 42001
        standard.
      </p>

      <div className="rise-3" style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 36 }}>
        <div>
          <div className="field">
            <label className="kicker" htmlFor="product">
              Product
            </label>
            <select
              id="product"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              disabled={running}
            >
              {products.map((p) => (
                <option key={p.product_id} value={p.product_id}>
                  {p.product_id} — {p.name} ({p.category})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="kicker" htmlFor="feature">
              Feature description
            </label>
            <textarea
              id="feature"
              value={feature}
              placeholder="e.g. VoiceOrder is being extended to a hospital cafeteria. The feature captures patient dietary preferences and medical restrictions via voice…"
              onChange={(e) => setFeature(e.target.value)}
              disabled={running}
              maxLength={8000}
            />
            <div className="hint">
              {charCount < 20
                ? `${20 - charCount} more characters required — describe data types, autonomy, and users affected.`
                : `${charCount} / 8000 characters`}
            </div>
          </div>

          <div className="field">
            <button
              type="button"
              className="code-toggle"
              onClick={() => setShowCode((v) => !v)}
            >
              {showCode ? "▾" : "▸"} Code snippet{" "}
              <span className="kicker" style={{ fontWeight: 400 }}>optional — paste relevant implementation for deeper analysis</span>
            </button>
            {showCode && (
              <>
                <textarea
                  id="code"
                  value={code}
                  placeholder="Paste code here — the system will extract data flows, model usage, and decision patterns to enrich the assessment…"
                  onChange={(e) => setCode(e.target.value)}
                  disabled={running}
                  maxLength={10000}
                  style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, minHeight: 160 }}
                />
                <div className="hint">{code.length} / 10000 characters</div>
              </>
            )}
          </div>

          <button className="btn" onClick={run} disabled={!valid || running}>
            {running ? "Assessing…" : "Run governance assessment"}
          </button>

          {error && (
            <div className="error-box" role="alert">
              {error}
            </div>
          )}
        </div>

        <aside>
          <p className="kicker" style={{ marginBottom: 10 }}>
            Demo scenarios
          </p>
          <div style={{ display: "grid", gap: 8 }}>
            {scenarios.map((s) => (
              <button
                key={s.scenario_id}
                className="scenario-chip"
                disabled={running}
                onClick={() => {
                  setProductId(s.product);
                  setFeature(s.feature_description);
                }}
              >
                <strong>{s.scenario_id}</strong> — {s.title}
              </button>
            ))}
          </div>
        </aside>
      </div>

      {running && (
        <section className="section">
          <div className="section-head">
            <h2>Agent chain</h2>
            <span className="kicker">Kestrel-style governance engine</span>
          </div>
          <div className="agent-rail" style={{ marginTop: 20 }}>
            {AGENT_STEPS.map((s, i) => {
              const state =
                i < stepIndex ? "done" : i === stepIndex ? "running" : "pending";
              return (
                <div key={s.key} className={`agent-step ${state}`}>
                  <span className="idx">{s.idx}</span>
                  <span className="name">
                    {s.name}
                    <span
                      style={{
                        display: "block",
                        fontWeight: 400,
                        fontSize: 12.5,
                        color: "var(--ink-faint)"
                      }}
                    >
                      {s.desc}
                    </span>
                  </span>
                  <span className="state">
                    {state === "done" ? "complete" : state === "running" ? "working" : "queued"}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {result && <AssessmentResult record={result} />}
    </>
  );
}
