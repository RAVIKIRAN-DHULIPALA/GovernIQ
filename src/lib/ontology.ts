/**
 * Fabric IQ semantic ontology accessor.
 *
 * Reads from the runtime-configurable ConfigService (seeded from
 * src/data/*.json, optionally overridden by admin edits persisted in blob
 * storage). Accessors stay synchronous so the deterministic scoring core
 * remains pure; API entry points call getConfigService().ensureFresh()
 * before invoking the engine.
 *
 * This module remains the single source of truth for valid control IDs —
 * the anti-hallucination guard validates agent output against it.
 */
import { getConfigService } from "./config/store";
import type {
  ControlCatalogueEntry,
  ControlStatus,
  Product,
  RiskTier,
  RiskTierDefinition
} from "./types";

function ontology() {
  return getConfigService().get().ontology;
}

function orgProfile() {
  return getConfigService().get().orgProfile;
}

export function getControlCatalogue(): ControlCatalogueEntry[] {
  return ontology().control_catalogue as ControlCatalogueEntry[];
}

export function getControl(id: string): ControlCatalogueEntry | undefined {
  return getControlCatalogue().find((c) => c.id === id);
}

export function getValidControlIds(): Set<string> {
  return new Set(getControlCatalogue().map((c) => c.id));
}

export function getRiskTiers(): RiskTierDefinition[] {
  return ontology().risk_tiers as RiskTierDefinition[];
}

export function getRiskTier(tier: RiskTier): RiskTierDefinition | undefined {
  return getRiskTiers().find((t) => t.tier === tier);
}

export function getMandatoryControls(tier: RiskTier): string[] {
  return getRiskTier(tier)?.mandatory_controls ?? [];
}

export function getScoringThresholds() {
  return ontology().readiness_scoring.thresholds;
}

export function getSeverityWeights(): Record<ControlStatus, number> {
  const w = ontology().readiness_scoring.severity_weights;
  return {
    "Not Started": w["Not Started"] ?? 0,
    Partial: w["Partial"] ?? 0.5,
    Implemented: w["Implemented"] ?? 1.0
  };
}

export function getOrganisation() {
  return orgProfile().organisation as {
    id: string;
    name: string;
    industry: string;
    ai_maturity: string;
    aims_overall_readiness: number;
  };
}

export function getProducts(): Product[] {
  return orgProfile().products as unknown as Product[];
}

export function getProduct(productId: string): Product | undefined {
  return getProducts().find((p) => p.product_id === productId);
}

export interface PortfolioSummary {
  total_products: number;
  in_production: number;
  in_beta: number;
  in_development: number;
  internal_only: number;
  average_compliance_score: number;
  products_below_50_percent: number;
  most_common_gap: string;
  second_most_common_gap: string;
  highest_risk_product: string;
  most_compliant_product: string;
}

export function getPortfolioSummary(): PortfolioSummary {
  return orgProfile().portfolio_summary as unknown as PortfolioSummary;
}

export function getDemoScenarios() {
  return orgProfile().demo_scenarios as Array<{
    scenario_id: string;
    title: string;
    product: string;
    feature_description: string;
    expected_risk_tier?: RiskTier;
    expected_verdict?: string;
  }>;
}

/**
 * Resolve a control's status within a product's AIMS register.
 * Controls absent from every list are treated as "Not Started" —
 * an unregistered control cannot have evidence behind it.
 */
export function getControlStatusForProduct(
  product: Product,
  controlId: string
): ControlStatus {
  const cs = product.compliance_status;
  if (cs.implemented_controls.includes(controlId)) return "Implemented";
  if (cs.partial_controls.includes(controlId)) return "Partial";
  return "Not Started";
}
