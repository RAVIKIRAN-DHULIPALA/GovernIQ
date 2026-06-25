import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { LedgerRecord } from "@/lib/types";
import { ScoreBar, SeverityPill, StatusPill, TierPill, VerdictStamp } from "./marks";

export function AssessmentResult({ record }: { record: LedgerRecord }) {
  return (
    <div className="rise">
      <section className="section" style={{ marginTop: 36 }}>
        <div className="section-head">
          <h2>Assessment result</h2>
          <span className="kicker">
            {record.assessment_id} ·{" "}
            {new Date(record.timestamp).toUTCString()}
          </span>
        </div>

        <div
          className="panel panel-pad"
          style={{
            display: "flex",
            gap: 32,
            alignItems: "center",
            flexWrap: "wrap",
            marginTop: 24
          }}
        >
          <VerdictStamp verdict={record.verdict} />
          <div style={{ flex: 1, minWidth: 280 }}>
            <ScoreBar score={record.readiness_score} verdict={record.verdict} />
          </div>
          <div>
            <span className="kicker">Risk tier&nbsp;&nbsp;</span>
            <TierPill tier={record.risk_tier} />
          </div>
        </div>

        {record.auto_fail_triggered.length > 0 && (
          <div className="error-box" role="alert">
            <strong>Auto-fail rules triggered:</strong>
            {record.auto_fail_triggered.map((r) => (
              <div key={r}>· {r}</div>
            ))}
          </div>
        )}

        <div className="chat-text" style={{ marginTop: 18, maxWidth: "70ch", color: "var(--ink-soft)" }}>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{record.rationale}</ReactMarkdown>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Gaps identified ({record.gaps_identified.length})</h2>
          <span className="kicker">
            {record.applicable_controls.length} controls in scope
          </span>
        </div>
        {record.gaps_identified.length === 0 ? (
          <p style={{ padding: "18px 0", color: "var(--pass)" }}>
            No gaps — all controls in scope are implemented.
          </p>
        ) : (
          <table className="ledger-table">
            <thead>
              <tr>
                <th>Control</th>
                <th>Name</th>
                <th>Status</th>
                <th>Severity</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {record.gaps_identified.map((g) => (
                <tr key={g.control}>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {g.control}
                  </td>
                  <td style={{ fontWeight: 600 }}>{g.control_name}</td>
                  <td>
                    <StatusPill status={g.status} />
                  </td>
                  <td>
                    <SeverityPill severity={g.severity} />
                  </td>
                  <td style={{ fontSize: 13, color: "var(--ink-soft)", maxWidth: 360 }}>
                    {g.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Remediation plan</h2>
        </div>
        <table className="ledger-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Control</th>
              <th>Action</th>
              <th>Owner</th>
              <th>Effort</th>
            </tr>
          </thead>
          <tbody>
            {record.remediation_plan.map((r) => (
              <tr key={`${r.priority}-${r.control}`}>
                <td className="mono">{r.priority}</td>
                <td className="mono" style={{ fontWeight: 600 }}>
                  {r.control}
                </td>
                <td style={{ maxWidth: 420 }}>{r.action}</td>
                <td>{r.owner_role}</td>
                <td className="mono">{r.estimated_effort}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Generated evidence artifacts ({record.artifacts.length})</h2>
        </div>
        <div style={{ marginTop: 18 }}>
          {record.artifacts.map((a) => (
            <details className="artifact" key={a.filename}>
              <summary>
                {a.title}
                <span className="mono">
                  {a.filename} · {a.control}
                </span>
              </summary>
              <div className="chat-text" style={{ padding: "16px 18px 20px" }}>
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{a.content_markdown}</ReactMarkdown>
              </div>
            </details>
          ))}
        </div>
      </section>

      {record.citations.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Grounding citations</h2>
            <span className="kicker">Foundry IQ · ISO 42001 knowledge base</span>
          </div>
          <table className="ledger-table">
            <tbody>
              {record.citations.map((c, i) => (
                <tr key={i}>
                  <td className="mono" style={{ width: 90, fontWeight: 600 }}>
                    {c.clause}
                  </td>
                  <td style={{ fontStyle: "italic", color: "var(--ink-soft)" }}>
                    “{c.excerpt}”
                    <div className="mono" style={{ fontStyle: "normal", fontSize: 11, marginTop: 4 }}>
                      {c.source_document}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {record.reasoning_summary && (
        <section className="section">
          <div className="section-head">
            <h2>Reasoning trace — Agent 4</h2>
            <span className="kicker">o4-mini · advanced reasoning</span>
          </div>
          <details
            className="artifact"
            style={{ marginTop: 18 }}
          >
            <summary style={{ fontWeight: 600 }}>
              View step-by-step reasoning
              <span className="mono" style={{ fontWeight: 400 }}>
                Tier · Gaps · Artifacts · Prioritisation
              </span>
            </summary>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {record.reasoning_summary}
            </pre>
          </details>
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <h2>Verifier notes — Agent 4</h2>
        </div>
        <div className="chat-text" style={{ padding: "16px 0", maxWidth: "70ch" }}>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{record.verifier_notes}</ReactMarkdown>
        </div>
      </section>

      <p className="notice">{record.responsible_ai_notice}</p>
    </div>
  );
}
