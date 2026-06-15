/**
 * GovernIQ — shared domain types.
 * Mirrors the PRD §7 Fabric IQ semantic model and §8 ledger schema.
 */

export type RiskTier = "Low" | "Medium" | "High" | "Critical";

export type ControlStatus = "Implemented" | "Partial" | "Not Started";

export type Verdict = "PASS" | "APPROVE_WITH_CONDITIONS" | "FAIL";

export type GapSeverity = "Critical" | "High" | "Medium" | "Low";

export interface ControlCatalogueEntry {
  id: string;
  name: string;
  domain: string;
  complexity: "Low" | "Medium" | "High";
  typical_evidence: string;
}

export interface RiskTierDefinition {
  tier: RiskTier;
  description: string;
  examples: string[];
  mandatory_controls: string[];
  recommended_controls: string[];
  assessment_frequency: string;
}

export interface ProductComplianceStatus {
  overall_score: number;
  last_assessed: string;
  implemented_controls: string[];
  partial_controls: string[];
  gap_controls: string[];
  critical_gaps: string[];
}

export interface Product {
  product_id: string;
  name: string;
  description: string;
  category: string;
  ai_components: string[];
  data_types: string[];
  third_party_ai: boolean;
  third_party_vendors: string[];
  deployment_status: string;
  user_count: number;
  compliance_status: ProductComplianceStatus;
}

export interface AssessmentRequest {
  product_id: string;
  feature_description: string;
}

export interface Citation {
  clause: string;
  source_document: string;
  excerpt: string;
}

/** Agent 1 output */
export interface RiskClassification {
  risk_tier: RiskTier;
  rationale: string;
  applicable_controls: string[];
  data_sensitivity_flags: string[];
  citations: Citation[];
}

/** Agent 2 output */
export interface Gap {
  control: string;
  control_name: string;
  clause: string;
  severity: GapSeverity;
  status: ControlStatus;
  detail: string;
}

export interface GapAnalysis {
  gaps: Gap[];
  satisfied_controls: string[];
  partial_controls: string[];
  narrative: string;
}

/** Agent 3 output */
export interface Artifact {
  filename: string;
  title: string;
  control: string;
  content_markdown: string;
}

export interface EvidenceDraft {
  artifacts: Artifact[];
}

/** Agent 4 output (post-verification) */
export interface ReadinessResult {
  readiness_score: number;
  verdict: Verdict;
  top_critical_gaps: Gap[];
  remediation_plan: RemediationItem[];
  verifier_notes: string;
  auto_fail_triggered: string[];
  /** Step-by-step reasoning chain from the o4-mini verifier pass. */
  reasoning_summary?: string;
}

export interface RemediationItem {
  priority: number;
  control: string;
  action: string;
  owner_role: string;
  estimated_effort: "Days" | "Weeks" | "Months";
}

/** PRD §8 — one ledger record per assessment */
export interface LedgerRecord {
  assessment_id: string;
  timestamp: string;
  organisation: string;
  product: string;
  product_id: string;
  feature: string;
  risk_tier: RiskTier;
  applicable_controls: string[];
  gaps_identified: Gap[];
  readiness_score: number;
  verdict: Verdict;
  artifacts_generated: string[];
  artifacts: Artifact[];
  remediation_plan: RemediationItem[];
  citations: Citation[];
  rationale: string;
  verifier_notes: string;
  auto_fail_triggered: string[];
  /** Step-by-step reasoning chain produced by the o4-mini verifier. */
  reasoning_summary?: string;
  responsible_ai_notice: string;
  agent_versions: Record<string, string>;
}

export const AGENT_VERSIONS: Record<string, string> = {
  risk_classifier: "1.0",
  gap_analyzer: "1.0",
  evidence_drafter: "1.0",
  readiness_scorer: "2.0-o4-mini"
};

export const RESPONSIBLE_AI_NOTICE =
  "GovernIQ outputs are decision-support artifacts, not final compliance verdicts. " +
  "This assessment must be reviewed by a qualified compliance professional before " +
  "being submitted as audit evidence (ISO/IEC 42001 Clause 5.1 — Leadership and Commitment).";
