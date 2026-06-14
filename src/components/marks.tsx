import type { GapSeverity, RiskTier, Verdict } from "@/lib/types";

export function TierPill({ tier }: { tier: RiskTier }) {
  return <span className={`pill tier-${tier}`}>{tier}</span>;
}

export function SeverityPill({ severity }: { severity: GapSeverity }) {
  return <span className={`pill sev-${severity}`}>{severity}</span>;
}

export function StatusPill({ status }: { status: string }) {
  const cls = status.replace(/\s+/g, "");
  return <span className={`pill st-${cls}`}>{status}</span>;
}

export function VerdictStamp({
  verdict,
  small
}: {
  verdict: Verdict;
  small?: boolean;
}) {
  return (
    <span className={`stamp v-${verdict}${small ? " small" : ""}`}>
      {verdict.replace(/_/g, " ")}
    </span>
  );
}

export function ScoreBar({
  score,
  verdict
}: {
  score: number;
  verdict: Verdict;
}) {
  return (
    <div className="scorebar">
      <div className="track">
        <div
          className={`fill v-${verdict}`}
          style={{ width: `${Math.max(0, Math.min(100, score))}%` }}
        />
      </div>
      <div className="value">
        {score}
        <small> /100</small>
      </div>
    </div>
  );
}
