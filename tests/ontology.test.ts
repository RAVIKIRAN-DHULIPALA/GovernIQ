/**
 * Ontology integrity — the seed data the whole system depends on.
 */
import { describe, expect, it } from "vitest";
import {
  getControl,
  getControlCatalogue,
  getControlStatusForProduct,
  getDemoScenarios,
  getMandatoryControls,
  getProduct,
  getProducts,
  getRiskTiers,
  getScoringThresholds,
  getSeverityWeights,
  getValidControlIds
} from "@/lib/ontology";

describe("control catalogue integrity", () => {
  it("has 28 controls, all with unique well-formed IDs", () => {
    const catalogue = getControlCatalogue();
    expect(catalogue.length).toBe(28);
    const ids = catalogue.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^A\.\d{1,2}\.\d{1,2}$/);
  });

  it("every mandatory control in every risk tier exists in the catalogue", () => {
    const validIds = getValidControlIds();
    for (const tier of getRiskTiers()) {
      for (const id of [...tier.mandatory_controls, ...tier.recommended_controls]) {
        expect(validIds.has(id), `${tier.tier} references unknown ${id}`).toBe(true);
      }
    }
  });

  it("risk tiers are strictly cumulative in mandatory control count", () => {
    const tiers = getRiskTiers();
    const counts = tiers.map((t) => t.mandatory_controls.length);
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
  });

  it("every control referenced by every product exists in the catalogue", () => {
    const validIds = getValidControlIds();
    for (const p of getProducts()) {
      const all = [
        ...p.compliance_status.implemented_controls,
        ...p.compliance_status.partial_controls,
        ...p.compliance_status.gap_controls
      ];
      for (const id of all) {
        expect(validIds.has(id), `${p.product_id} references unknown ${id}`).toBe(true);
      }
    }
  });

  it("no product lists the same control in two status buckets (data hygiene)", () => {
    for (const p of getProducts()) {
      const cs = p.compliance_status;
      const all = [
        ...cs.implemented_controls,
        ...cs.partial_controls,
        ...cs.gap_controls
      ];
      expect(new Set(all).size, p.product_id).toBe(all.length);
    }
  });
});

describe("scoring configuration", () => {
  it("thresholds are ordered PASS > AWC > FAIL", () => {
    const t = getScoringThresholds();
    expect(t.PASS.min_score).toBeGreaterThan(t.APPROVE_WITH_CONDITIONS.min_score);
    expect(t.APPROVE_WITH_CONDITIONS.min_score).toBeGreaterThan(t.FAIL.min_score);
  });
  it("severity weights are monotone: Implemented > Partial > Not Started", () => {
    const w = getSeverityWeights();
    expect(w.Implemented).toBeGreaterThan(w.Partial);
    expect(w.Partial).toBeGreaterThan(w["Not Started"]);
  });
});

describe("product lookups", () => {
  it("returns all 6 products and resolves each by id", () => {
    expect(getProducts().length).toBe(6);
    expect(getProduct("PROD-002")?.name).toBe("VoiceOrder");
    expect(getProduct("PROD-404")).toBeUndefined();
  });

  it("control status resolution covers all three states + unknown default", () => {
    const p = getProduct("PROD-002")!;
    expect(getControlStatusForProduct(p, "A.2.1")).toBe("Implemented");
    expect(getControlStatusForProduct(p, "A.6.2")).toBe("Partial");
    expect(getControlStatusForProduct(p, "A.8.4")).toBe("Not Started");
    // Control not listed anywhere → Not Started (edge)
    expect(getControlStatusForProduct(p, "A.6.7")).toBe("Not Started");
  });

  it("demo scenarios reference real products", () => {
    for (const s of getDemoScenarios()) {
      expect(getProduct(s.product), s.scenario_id).toBeDefined();
    }
  });

  it("getMandatoryControls returns empty for unknown tier cast (edge)", () => {
    expect(getMandatoryControls("Nonsense" as never)).toEqual([]);
  });

  it("getControl resolves names", () => {
    expect(getControl("A.9.2")?.name).toBe("Human Oversight");
    expect(getControl("A.0.0")).toBeUndefined();
  });
});
