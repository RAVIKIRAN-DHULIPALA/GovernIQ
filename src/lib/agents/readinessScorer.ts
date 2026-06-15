/**
 * Agent 4 — Readiness Scorer (Critic/Verifier, gpt-4o).
 * Score/verdict/auto-fail are computed deterministically (scoring.ts).
 * The gpt-4o pass verifies upstream coherence and produces the remediation
 * plan. If it fails, a deterministic remediation plan is derived from gaps.
 */
import type { LlmClient } from "../azure/interfaces";
import { scoreAssessment } from "../scoring";
import { getControl } from "../ontology";
import { parseLlmJson, validateControlIds } from "../validation";
import type {
  Artifact,
  Gap,
  Product,
  ReadinessResult,
  RemediationItem,
  RiskTier
} from "../types";
import { READINESS_SCORER_SYSTEM } from "./prompts";

const VALID_EFFORTS = ["Days", "Weeks", "Months"] as const;

export async function runReadinessScorer(deps: {
  llm: LlmClient;
  product: Product;
  riskTier: RiskTier;
  applicableControls: string[];
  dataSensitivityFlags: string[];
  gaps: Gap[];
  narrative: string;
  artifacts: Artifact[];
}): Promise<ReadinessResult> {
  const {
    llm, product, riskTier, applicableControls,
    dataSensitivityFlags, gaps, narrative, artifacts
  } = deps;

  const score = scoreAssessment({
    product,
    riskTier,
    applicableControls,
    dataSensitivityFlags
  });

  const top_critical_gaps = gaps
    .filter((g) => g.severity === "Critical")
    .slice(0, 3);
  // PRD: "Top 3 critical gaps flagged" — pad with High severity if < 3 Critical.
  if (top_critical_gaps.length < 3) {
    top_critical_gaps.push(
      ...gaps
        .filter((g) => g.severity === "High")
        .slice(0, 3 - top_critical_gaps.length)
    );
  }

  let verifier_notes = "";
  let remediation_plan: RemediationItem[] | null = null;
  let reasoning_summary: string | undefined;

  try {
    const raw = await llm.complete({
      model: "reasoning",
      system: READINESS_SCORER_SYSTEM,
      user: `COMPUTED RESULT (final):
score=${score.readiness_score}, verdict=${score.verdict}, auto_fail=${JSON.stringify(score.auto_fail_triggered)}

RISK TIER (Agent 1): ${riskTier}
DATA SENSITIVITY FLAGS: ${JSON.stringify(dataSensitivityFlags)}
GAPS (deterministic): ${JSON.stringify(gaps, null, 2)}
GAP NARRATIVE (Agent 2): ${narrative}
ARTIFACTS DRAFTED (Agent 3): ${JSON.stringify(artifacts.map((a) => ({ filename: a.filename, control: a.control })))}`,
      json: true,
      agentRole: "readiness_scorer"
    });
    const parsed = parseLlmJson<{
      reasoning_summary?: string;
      verifier_notes?: string;
      remediation_plan?: Array<Partial<RemediationItem>>;
    }>(raw);
    if (parsed) {
      reasoning_summary = parsed.reasoning_summary?.trim() || undefined;
      verifier_notes = parsed.verifier_notes?.trim() ?? "";
      if (Array.isArray(parsed.remediation_plan)) {
        const cleaned = parsed.remediation_plan
          .filter(
            (r): r is RemediationItem =>
              typeof r.control === "string" &&
              typeof r.action === "string" &&
              validateControlIds([r.control]).valid.length === 1 &&
              gaps.some((g) => g.control === r.control)
          )
          .map((r, i) => ({
            priority: typeof r.priority === "number" ? r.priority : i + 1,
            control: r.control,
            action: r.action,
            owner_role: r.owner_role ?? "Compliance Officer",
            estimated_effort: VALID_EFFORTS.includes(r.estimated_effort as any)
              ? r.estimated_effort
              : "Weeks"
          }))
          .sort((a, b) => a.priority - b.priority);
        if (cleaned.length > 0) remediation_plan = cleaned;
      }
    }
  } catch {
    // deterministic fallback below
  }

  if (!remediation_plan) {
    remediation_plan = deterministicRemediationPlan(gaps);
    if (!verifier_notes) {
      verifier_notes =
        "Verifier pass unavailable; remediation plan derived deterministically from the computed gap list.";
    }
  }
  if (!verifier_notes) {
    verifier_notes = "Upstream agent outputs are consistent with the computed gap list.";
  }

  return {
    readiness_score: score.readiness_score,
    verdict: score.verdict,
    top_critical_gaps,
    remediation_plan,
    verifier_notes,
    auto_fail_triggered: score.auto_fail_triggered,
    reasoning_summary
  };
}

export function deterministicRemediationPlan(gaps: Gap[]): RemediationItem[] {
  return gaps.slice(0, 8).map((g, i) => {
    const control = getControl(g.control);
    return {
      priority: i + 1,
      control: g.control,
      action:
        g.status === "Not Started"
          ? `Stand up ${control?.name ?? g.control}: produce ${control?.typical_evidence ?? "required evidence"} and register it in the AIMS.`
          : `Complete partial implementation of ${control?.name ?? g.control}: close evidence gaps (${control?.typical_evidence ?? "see control"}).`,
      owner_role: "Compliance Officer",
      estimated_effort:
        (control?.complexity === "High" ? "Months" : control?.complexity === "Medium" ? "Weeks" : "Days") as RemediationItem["estimated_effort"]
    };
  });
}
