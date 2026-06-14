/**
 * Agent 2 — Gap Analyzer.
 * The gap list itself is deterministic (Fabric IQ ontology × AIMS register).
 * The LLM contributes only the audit narrative; if it fails, a deterministic
 * narrative is used so the chain never dies on a narration step.
 */
import type { LlmClient } from "../azure/interfaces";
import { deriveGaps, resolveScoredControls } from "../scoring";
import { getControlStatusForProduct } from "../ontology";
import { parseLlmJson } from "../validation";
import type { GapAnalysis, Product, RiskTier } from "../types";
import { GAP_ANALYZER_SYSTEM } from "./prompts";

export async function runGapAnalyzer(deps: {
  llm: LlmClient;
  product: Product;
  riskTier: RiskTier;
  applicableControls: string[];
  featureDescription: string;
}): Promise<GapAnalysis> {
  const { llm, product, riskTier, applicableControls, featureDescription } = deps;

  const scored = resolveScoredControls(riskTier, applicableControls);
  const gaps = deriveGaps(product, riskTier, scored);
  const satisfied_controls = scored.filter(
    (id) => getControlStatusForProduct(product, id) === "Implemented"
  );
  const partial_controls = scored.filter(
    (id) => getControlStatusForProduct(product, id) === "Partial"
  );

  const fallbackNarrative = buildFallbackNarrative(
    product.name,
    riskTier,
    gaps.length,
    satisfied_controls.length
  );

  let narrative = fallbackNarrative;
  try {
    const raw = await llm.complete({
      model: "mini",
      system: GAP_ANALYZER_SYSTEM,
      user: `FEATURE: ${featureDescription}
PRODUCT: ${product.name} (risk tier: ${riskTier})
COMPUTED GAP LIST (final, do not modify):
${JSON.stringify(gaps, null, 2)}
SATISFIED CONTROLS: ${satisfied_controls.join(", ") || "none"}`,
      json: true,
      agentRole: "gap_analyzer"
    });
    const parsed = parseLlmJson<{ narrative?: string }>(raw);
    if (parsed?.narrative && parsed.narrative.trim().length > 0) {
      narrative = parsed.narrative.trim();
    }
  } catch {
    // Narrative is non-essential; deterministic fallback stands.
  }

  return { gaps, satisfied_controls, partial_controls, narrative };
}

export function buildFallbackNarrative(
  productName: string,
  riskTier: RiskTier,
  gapCount: number,
  satisfiedCount: number
): string {
  return (
    `${productName} was assessed at risk tier ${riskTier}. ` +
    `${satisfiedCount} required control(s) are implemented; ${gapCount} control(s) show gaps ` +
    `against the AIMS register. Each gap is listed with severity, current status, and the ` +
    `evidence typically required to close it.`
  );
}
