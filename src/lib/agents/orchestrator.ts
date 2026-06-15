/**
 * Kestrel-style governance engine: Planner (Agent 1) → Executors (2, 3) →
 * Critic/Verifier (Agent 4) → Compliance Ledger write.
 */
import type { AzureClients } from "../azure/interfaces";
import { getOrganisation, getProduct } from "../ontology";
import { assessmentRequestSchema } from "../validation";
import {
  AGENT_VERSIONS,
  RESPONSIBLE_AI_NOTICE,
  type LedgerRecord
} from "../types";
import { runRiskClassifier } from "./riskClassifier";
import { runGapAnalyzer } from "./gapAnalyzer";
import { runEvidenceDrafter } from "./evidenceDrafter";
import { runReadinessScorer } from "./readinessScorer";

let idCounter = 0;

export class AssessmentError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly stage: string
  ) {
    super(message);
    this.name = "AssessmentError";
  }
}

export interface OrchestratorOptions {
  /** Injectable for deterministic tests. */
  now?: () => Date;
  idSuffix?: () => string;
}

export function buildAssessmentId(now: Date, suffix: string): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `GOV-${y}-${m}${d}-${suffix}`;
}

export async function runAssessment(
  clients: AzureClients,
  input: unknown,
  opts: OrchestratorOptions = {}
): Promise<LedgerRecord> {
  // ── Validate input ──────────────────────────────────────────────────
  const parsed = assessmentRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new AssessmentError(
      parsed.error.errors.map((e) => e.message).join("; "),
      400,
      "validation"
    );
  }
  const { product_id, feature_description, code_snippet } = parsed.data;
  const product = getProduct(product_id);
  if (!product) {
    throw new AssessmentError(
      `Unknown product ${product_id}. Valid products: PROD-001 … PROD-006.`,
      404,
      "validation"
    );
  }

  const now = (opts.now ?? (() => new Date()))();
  // Suffix combines millis with a monotonic counter so two assessments in
  // the same millisecond still get unique, immutable ledger ids.
  const idSuffix =
    opts.idSuffix ??
    (() =>
      `${String(now.getTime() % 100000).padStart(5, "0")}-${(++idCounter)
        .toString(36)
        .padStart(3, "0")}`);

  // ── Code pre-processing (optional) ─────────────────────────────────
  let enrichedDescription = feature_description;
  if (code_snippet?.trim()) {
    const codeAnalysis = await stage("code_analysis", () =>
      extractFeaturesFromCode(clients.llm, feature_description, code_snippet)
    );
    enrichedDescription = `${feature_description}\n\nCode Analysis:\n${codeAnalysis}`;
  }

  // ── Agent 1: Risk Classifier (Planner) ──────────────────────────────
  const classification = await stage("risk_classifier", () =>
    runRiskClassifier({
      llm: clients.llm,
      knowledge: clients.knowledge,
      product,
      featureDescription: enrichedDescription
    })
  );

  // ── Agent 2: Gap Analyzer ───────────────────────────────────────────
  const gapAnalysis = await stage("gap_analyzer", () =>
    runGapAnalyzer({
      llm: clients.llm,
      product,
      riskTier: classification.risk_tier,
      applicableControls: classification.applicable_controls,
      featureDescription: enrichedDescription
    })
  );

  // ── Agent 3: Evidence Drafter ───────────────────────────────────────
  const evidence = await stage("evidence_drafter", () =>
    runEvidenceDrafter({
      llm: clients.llm,
      knowledge: clients.knowledge,
      product,
      featureDescription: enrichedDescription,
      gaps: gapAnalysis.gaps
    })
  );

  // ── Agent 4: Readiness Scorer (Critic/Verifier) ─────────────────────
  const readiness = await stage("readiness_scorer", () =>
    runReadinessScorer({
      llm: clients.llm,
      product,
      riskTier: classification.risk_tier,
      applicableControls: classification.applicable_controls,
      dataSensitivityFlags: classification.data_sensitivity_flags,
      gaps: gapAnalysis.gaps,
      narrative: gapAnalysis.narrative,
      artifacts: evidence.artifacts
    })
  );

  // ── Compliance Ledger write ─────────────────────────────────────────
  const record: LedgerRecord = {
    assessment_id: buildAssessmentId(now, idSuffix()),
    timestamp: now.toISOString(),
    organisation: getOrganisation().id,
    product: product.name,
    product_id: product.product_id,
    feature: feature_description,
    risk_tier: classification.risk_tier,
    applicable_controls: classification.applicable_controls,
    gaps_identified: gapAnalysis.gaps,
    readiness_score: readiness.readiness_score,
    verdict: readiness.verdict,
    artifacts_generated: evidence.artifacts.map((a) => a.filename),
    artifacts: evidence.artifacts,
    remediation_plan: readiness.remediation_plan,
    citations: classification.citations,
    rationale: classification.rationale,
    verifier_notes: readiness.verifier_notes,
    auto_fail_triggered: readiness.auto_fail_triggered,
    reasoning_summary: readiness.reasoning_summary,
    responsible_ai_notice: RESPONSIBLE_AI_NOTICE,
    agent_versions: AGENT_VERSIONS
  };

  await stage("ledger_write", () => clients.ledger.append(record));
  return record;
}

async function stage<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AssessmentError) throw err;
    throw new AssessmentError(
      `Stage '${name}' failed: ${(err as Error).message}`,
      502,
      name
    );
  }
}

async function extractFeaturesFromCode(
  llm: import("../azure/interfaces").LlmClient,
  description: string,
  code: string
): Promise<string> {
  return llm.complete({
    model: "mini",
    system: `You are an AI compliance analyst. Analyse the provided code snippet and extract information relevant for ISO 42001 compliance assessment. Focus on:
- Data types processed (personal, biometric, medical, financial, minor-related, etc.)
- AI/ML model usage (model type, decision autonomy, human oversight present/absent)
- External APIs or data sources accessed
- User groups potentially affected
- Automated decisions made without human review
- Data retention or storage patterns
- Any hard-coded thresholds or scoring logic

Output a concise structured summary (max 300 words). Do not reproduce raw code.`,
    user: `Feature description: ${description}\n\nCode:\n\`\`\`\n${code}\n\`\`\``
  });
}
