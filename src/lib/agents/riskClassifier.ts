/**
 * Agent 1 — Risk Classifier.
 * Grounded by Foundry IQ retrieval; output hardened by the validation layer:
 *  - unknown control IDs are stripped (anti-hallucination)
 *  - invalid risk tiers fall back to a deterministic floor derived from
 *    data-sensitivity flags, never to silent acceptance
 */
import type { KnowledgeClient, LlmClient } from "../azure/interfaces";
import { getControlCatalogue, getMandatoryControls } from "../ontology";
import {
  deriveDataSensitivityFlags,
  isValidRiskTier,
  parseLlmJson,
  validateControlIds
} from "../validation";
import type { Citation, Product, RiskClassification, RiskTier } from "../types";
import { RISK_CLASSIFIER_SYSTEM } from "./prompts";

interface RawClassification {
  risk_tier?: string;
  rationale?: string;
  applicable_controls?: unknown;
  citations?: Array<Partial<Citation>>;
}

/**
 * Deterministic floor: even if the LLM under-classifies, sensitivity flags
 * push the tier up. Minors/medical → Critical; biometric or autonomous
 * decisions → at least High; personal data → at least Medium.
 */
export function riskTierFloor(flags: string[]): RiskTier {
  const f = new Set(flags);
  if (f.has("minor_data") || f.has("medical_context")) return "Critical";
  if (f.has("biometric") || f.has("autonomous_decisions")) return "High";
  if (f.has("personal_data")) return "Medium";
  return "Low";
}

const TIER_ORDER: RiskTier[] = ["Low", "Medium", "High", "Critical"];

export function maxTier(a: RiskTier, b: RiskTier): RiskTier {
  return TIER_ORDER.indexOf(a) >= TIER_ORDER.indexOf(b) ? a : b;
}

export async function runRiskClassifier(deps: {
  llm: LlmClient;
  knowledge: KnowledgeClient;
  product: Product;
  featureDescription: string;
}): Promise<RiskClassification & { rejected_controls: string[] }> {
  const { llm, knowledge, product, featureDescription } = deps;

  const flags = deriveDataSensitivityFlags(
    featureDescription,
    product.data_types
  );

  // Foundry IQ grounding: retrieve clause excerpts relevant to the feature.
  const groundingDocs = await knowledge.search(
    `${featureDescription} risk tier applicable controls ${flags.join(" ")}`,
    6
  );

  const catalogue = getControlCatalogue()
    .map((c) => `${c.id} — ${c.name} (${c.domain})`)
    .join("\n");

  const grounding = groundingDocs
    .map(
      (d) =>
        `[${d.clause} | ${d.source_document}]\n${d.content.slice(0, 1200)}`
    )
    .join("\n\n---\n\n");

  const user = `PRODUCT: ${product.name} — ${product.description}
PRODUCT DATA TYPES: ${product.data_types.join(", ")}
THIRD-PARTY AI: ${product.third_party_ai ? `yes (${product.third_party_vendors.join(", ")})` : "no"}

NEW FEATURE UNDER ASSESSMENT:
${featureDescription}

DETECTED DATA-SENSITIVITY FLAGS: ${flags.length ? flags.join(", ") : "none"}

VALID CONTROL CATALOGUE (the ONLY permissible control IDs):
${catalogue}

GROUNDING EXCERPTS FROM ISO 42001 KNOWLEDGE BASE:
${grounding || "(no excerpts retrieved)"}`;

  const raw = await llm.complete({
    model: "mini",
    system: RISK_CLASSIFIER_SYSTEM,
    user,
    json: true,
    agentRole: "risk_classifier"
  });

  const parsed = parseLlmJson<RawClassification>(raw);
  if (!parsed) {
    throw new Error(
      "Agent 1 (Risk Classifier) returned unparseable output; assessment aborted"
    );
  }

  // Tier: validate, then apply deterministic floor.
  const llmTier: RiskTier = isValidRiskTier(parsed.risk_tier ?? "")
    ? (parsed.risk_tier as RiskTier)
    : riskTierFloor(flags);
  const risk_tier = maxTier(llmTier, riskTierFloor(flags));

  // Controls: strip hallucinated IDs, union with tier-mandatory controls.
  const { valid, rejected } = validateControlIds(parsed.applicable_controls);
  const applicable_controls = Array.from(
    new Set([...valid, ...getMandatoryControls(risk_tier)])
  ).sort();

  // Citations: keep only citations whose clause is a real control/clause id.
  const citations: Citation[] = (parsed.citations ?? [])
    .filter(
      (c): c is Citation =>
        typeof c.clause === "string" &&
        typeof c.excerpt === "string" &&
        validateControlIds([c.clause]).valid.length === 1
    )
    .map((c) => ({
      clause: c.clause,
      source_document: c.source_document ?? "ISO 42001 knowledge base",
      excerpt: c.excerpt
    }));

  return {
    risk_tier,
    rationale:
      parsed.rationale?.trim() ||
      `Tier ${risk_tier} assigned from data-sensitivity flags: ${flags.join(", ") || "none"}.`,
    applicable_controls,
    data_sensitivity_flags: flags,
    citations,
    rejected_controls: rejected
  };
}
