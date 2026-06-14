/**
 * Deterministic readiness scoring engine (Agent 4's math core).
 *
 * The LLM never computes the score. Scores, verdicts, and auto-fail rules are
 * pure functions over the Fabric IQ ontology — reproducible, auditable, and
 * unit-testable. The LLM layer only narrates.
 *
 * Scoring model (from ontology readiness_scoring):
 *   score = 100 * Σ weight(status of control) / |mandatory controls for tier|
 *   weight: Implemented = 1.0, Partial = 0.5, Not Started = 0
 *
 * Verdict thresholds: PASS ≥ 80, APPROVE_WITH_CONDITIONS ≥ 55, else FAIL.
 * Auto-fail rules (ontology critical_gap_auto_fail) force FAIL regardless of score.
 */
import {
  getControl,
  getControlStatusForProduct,
  getMandatoryControls,
  getScoringThresholds,
  getSeverityWeights
} from "./ontology";
import type {
  ControlStatus,
  Gap,
  GapSeverity,
  Product,
  RiskTier,
  Verdict
} from "./types";

export interface ScoreInput {
  product: Product;
  riskTier: RiskTier;
  /** Controls Agent 1 mapped to the feature (validated against catalogue). */
  applicableControls: string[];
  /** Flags derived from the feature: personal_data, biometric, minor_data, autonomous_decisions */
  dataSensitivityFlags: string[];
}

export interface ScoreOutput {
  readiness_score: number;
  verdict: Verdict;
  auto_fail_triggered: string[];
  control_statuses: Record<string, ControlStatus>;
  scored_controls: string[];
}

/** Union of tier-mandatory controls and feature-applicable controls. */
export function resolveScoredControls(
  riskTier: RiskTier,
  applicableControls: string[]
): string[] {
  const mandatory = getMandatoryControls(riskTier);
  return Array.from(new Set([...mandatory, ...applicableControls])).sort();
}

export function computeScore(
  controlStatuses: Record<string, ControlStatus>
): number {
  const ids = Object.keys(controlStatuses);
  if (ids.length === 0) return 0;
  const weights = getSeverityWeights();
  const total = ids.reduce((acc, id) => acc + weights[controlStatuses[id]], 0);
  return Math.round((total / ids.length) * 100);
}

export function verdictForScore(score: number): Verdict {
  const t = getScoringThresholds();
  if (score >= t.PASS.min_score) return "PASS";
  if (score >= t.APPROVE_WITH_CONDITIONS.min_score)
    return "APPROVE_WITH_CONDITIONS";
  return "FAIL";
}

/**
 * Ontology auto-fail rules, evaluated deterministically:
 *  1. A.6.2 Not Started + (personal_data | biometric | minor_data)
 *  2. A.9.2 Not Started + autonomous_decisions
 *  3. A.8.4 Not Started + third_party_ai + tier High/Critical
 *  4. A.5.1 Not Started + tier High/Critical
 */
export function evaluateAutoFailRules(input: {
  product: Product;
  riskTier: RiskTier;
  controlStatuses: Record<string, ControlStatus>;
  dataSensitivityFlags: string[];
}): string[] {
  const { product, riskTier, controlStatuses, dataSensitivityFlags } = input;
  const flags = new Set(dataSensitivityFlags.map((f) => f.toLowerCase()));
  const highOrCritical = riskTier === "High" || riskTier === "Critical";
  const notStarted = (id: string) => controlStatuses[id] === "Not Started";
  const triggered: string[] = [];

  if (
    notStarted("A.6.2") &&
    (flags.has("personal_data") || flags.has("biometric") || flags.has("minor_data"))
  ) {
    triggered.push(
      "A.6.2 Data Governance is Not Started while the feature handles personal, biometric, or minor data"
    );
  }
  if (notStarted("A.9.2") && flags.has("autonomous_decisions")) {
    triggered.push(
      "A.9.2 Human Oversight is Not Started while the feature makes autonomous decisions affecting individuals"
    );
  }
  if (notStarted("A.8.4") && product.third_party_ai && highOrCritical) {
    triggered.push(
      "A.8.4 Third-Party AI Systems is Not Started while a third-party AI vendor is used at High/Critical risk"
    );
  }
  if (notStarted("A.5.1") && highOrCritical) {
    triggered.push(
      "A.5.1 Impact Assessment Process is Not Started at High/Critical risk tier"
    );
  }
  return triggered;
}

export function scoreAssessment(input: ScoreInput): ScoreOutput {
  const scored = resolveScoredControls(input.riskTier, input.applicableControls);
  const control_statuses: Record<string, ControlStatus> = {};
  for (const id of scored) {
    control_statuses[id] = getControlStatusForProduct(input.product, id);
  }
  const readiness_score = computeScore(control_statuses);
  const auto_fail_triggered = evaluateAutoFailRules({
    product: input.product,
    riskTier: input.riskTier,
    controlStatuses: control_statuses,
    dataSensitivityFlags: input.dataSensitivityFlags
  });
  const verdict: Verdict =
    auto_fail_triggered.length > 0 ? "FAIL" : verdictForScore(readiness_score);
  return {
    readiness_score,
    verdict,
    auto_fail_triggered,
    control_statuses,
    scored_controls: scored
  };
}

/** Severity of a gap: driven by status, control complexity, and tier. */
export function severityFor(
  status: ControlStatus,
  controlId: string,
  riskTier: RiskTier
): GapSeverity {
  const complexity = getControl(controlId)?.complexity ?? "Medium";
  const highTier = riskTier === "High" || riskTier === "Critical";
  if (status === "Not Started") {
    if (complexity === "High" && highTier) return "Critical";
    if (complexity === "High" || highTier) return "High";
    return "Medium";
  }
  if (status === "Partial") {
    if (complexity === "High" && highTier) return "High";
    if (complexity === "High" || highTier) return "Medium";
    return "Low";
  }
  return "Low";
}

/** Build the deterministic gap list Agent 2 narrates over. */
export function deriveGaps(
  product: Product,
  riskTier: RiskTier,
  scoredControls: string[]
): Gap[] {
  const gaps: Gap[] = [];
  for (const id of scoredControls) {
    const status = getControlStatusForProduct(product, id);
    if (status === "Implemented") continue;
    const control = getControl(id);
    gaps.push({
      control: id,
      control_name: control?.name ?? "Unknown control",
      clause: `${id} — ${control?.name ?? "Unknown"}`,
      severity: severityFor(status, id, riskTier),
      status,
      detail:
        status === "Not Started"
          ? `${control?.name ?? id} has no implementation evidence in the AIMS register. Typical evidence required: ${control?.typical_evidence ?? "n/a"}.`
          : `${control?.name ?? id} is partially implemented; evidence is incomplete. Typical evidence required: ${control?.typical_evidence ?? "n/a"}.`
    });
  }
  const order: Record<GapSeverity, number> = {
    Critical: 0,
    High: 1,
    Medium: 2,
    Low: 3
  };
  return gaps.sort(
    (a, b) => order[a.severity] - order[b.severity] || a.control.localeCompare(b.control)
  );
}
