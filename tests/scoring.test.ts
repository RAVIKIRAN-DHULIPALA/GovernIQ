/**
 * Deterministic scoring engine — exhaustive unit tests including
 * threshold boundaries, auto-fail rules, and degenerate inputs.
 */
import { describe, expect, it } from "vitest";
import {
  computeScore,
  deriveGaps,
  evaluateAutoFailRules,
  resolveScoredControls,
  scoreAssessment,
  severityFor,
  verdictForScore
} from "@/lib/scoring";
import { getProduct } from "@/lib/ontology";
import type { ControlStatus, Product } from "@/lib/types";

const voiceOrder = getProduct("PROD-002")!; // third_party_ai: true
const hireBot = getProduct("PROD-001")!;

function productWith(statuses: {
  implemented?: string[];
  partial?: string[];
}): Product {
  return {
    ...voiceOrder,
    compliance_status: {
      ...voiceOrder.compliance_status,
      implemented_controls: statuses.implemented ?? [],
      partial_controls: statuses.partial ?? [],
      gap_controls: []
    }
  };
}

describe("computeScore", () => {
  it("returns 0 for an empty control map (edge: no controls)", () => {
    expect(computeScore({})).toBe(0);
  });

  it("returns 100 when all controls are implemented", () => {
    expect(
      computeScore({ "A.2.1": "Implemented", "A.6.3": "Implemented" })
    ).toBe(100);
  });

  it("returns 0 when all controls are not started", () => {
    expect(
      computeScore({ "A.2.1": "Not Started", "A.6.3": "Not Started" })
    ).toBe(0);
  });

  it("weights Partial at 0.5", () => {
    expect(computeScore({ "A.2.1": "Partial" })).toBe(50);
    expect(
      computeScore({ "A.2.1": "Implemented", "A.6.3": "Partial" })
    ).toBe(75);
  });

  it("rounds to nearest integer", () => {
    // 2 of 3 implemented = 66.67 → 67
    expect(
      computeScore({
        a: "Implemented",
        b: "Implemented",
        c: "Not Started"
      } as Record<string, ControlStatus>)
    ).toBe(67);
  });
});

describe("verdictForScore — threshold boundaries", () => {
  it("PASS at exactly 80 (boundary)", () => {
    expect(verdictForScore(80)).toBe("PASS");
  });
  it("APPROVE_WITH_CONDITIONS at 79 (just below PASS)", () => {
    expect(verdictForScore(79)).toBe("APPROVE_WITH_CONDITIONS");
  });
  it("APPROVE_WITH_CONDITIONS at exactly 55 (boundary)", () => {
    expect(verdictForScore(55)).toBe("APPROVE_WITH_CONDITIONS");
  });
  it("FAIL at 54 (just below conditions threshold)", () => {
    expect(verdictForScore(54)).toBe("FAIL");
  });
  it("FAIL at 0 and PASS at 100 (extremes)", () => {
    expect(verdictForScore(0)).toBe("FAIL");
    expect(verdictForScore(100)).toBe("PASS");
  });
});

describe("resolveScoredControls", () => {
  it("unions tier-mandatory and applicable controls without duplicates", () => {
    const scored = resolveScoredControls("Low", ["A.2.1", "A.9.2"]);
    expect(scored).toContain("A.2.1"); // mandatory for Low AND applicable
    expect(scored).toContain("A.6.3"); // mandatory for Low
    expect(scored).toContain("A.9.2"); // applicable only
    expect(new Set(scored).size).toBe(scored.length); // no duplicates
  });

  it("returns only mandatory controls when applicable list is empty (edge)", () => {
    const scored = resolveScoredControls("Low", []);
    expect(scored).toEqual(["A.2.1", "A.6.3"]);
  });

  it("Critical tier pulls in all 20 mandatory controls", () => {
    expect(resolveScoredControls("Critical", []).length).toBe(20);
  });
});

describe("evaluateAutoFailRules", () => {
  it("rule 1: A.6.2 Not Started + personal data triggers", () => {
    const triggered = evaluateAutoFailRules({
      product: productWith({}),
      riskTier: "Medium",
      controlStatuses: { "A.6.2": "Not Started" },
      dataSensitivityFlags: ["personal_data"]
    });
    expect(triggered.some((t) => t.startsWith("A.6.2"))).toBe(true);
  });

  it("rule 1 also fires for biometric and minor_data flags", () => {
    for (const flag of ["biometric", "minor_data"]) {
      const triggered = evaluateAutoFailRules({
        product: productWith({}),
        riskTier: "Low",
        controlStatuses: { "A.6.2": "Not Started" },
        dataSensitivityFlags: [flag]
      });
      expect(triggered.length).toBeGreaterThan(0);
    }
  });

  it("rule 1 does NOT fire when A.6.2 is Partial (only Not Started)", () => {
    const triggered = evaluateAutoFailRules({
      product: productWith({ partial: ["A.6.2"] }),
      riskTier: "Medium",
      controlStatuses: { "A.6.2": "Partial" },
      dataSensitivityFlags: ["personal_data"]
    });
    expect(triggered.some((t) => t.startsWith("A.6.2"))).toBe(false);
  });

  it("rule 2: A.9.2 Not Started + autonomous decisions triggers", () => {
    const triggered = evaluateAutoFailRules({
      product: productWith({}),
      riskTier: "Medium",
      controlStatuses: { "A.9.2": "Not Started" },
      dataSensitivityFlags: ["autonomous_decisions"]
    });
    expect(triggered.some((t) => t.startsWith("A.9.2"))).toBe(true);
  });

  it("rule 3: A.8.4 Not Started + third-party AI fires only at High/Critical", () => {
    const base = {
      product: productWith({}), // third_party_ai = true
      controlStatuses: { "A.8.4": "Not Started" as ControlStatus },
      dataSensitivityFlags: [] as string[]
    };
    expect(
      evaluateAutoFailRules({ ...base, riskTier: "Medium" }).some((t) =>
        t.startsWith("A.8.4")
      )
    ).toBe(false);
    expect(
      evaluateAutoFailRules({ ...base, riskTier: "High" }).some((t) =>
        t.startsWith("A.8.4")
      )
    ).toBe(true);
    expect(
      evaluateAutoFailRules({ ...base, riskTier: "Critical" }).some((t) =>
        t.startsWith("A.8.4")
      )
    ).toBe(true);
  });

  it("rule 3 does not fire when product has no third-party AI", () => {
    const noThirdParty = { ...productWith({}), third_party_ai: false };
    const triggered = evaluateAutoFailRules({
      product: noThirdParty,
      riskTier: "Critical",
      controlStatuses: { "A.8.4": "Not Started" },
      dataSensitivityFlags: []
    });
    expect(triggered.some((t) => t.startsWith("A.8.4"))).toBe(false);
  });

  it("rule 4: A.5.1 Not Started at High/Critical fires; at Low/Medium it does not", () => {
    const base = {
      product: productWith({}),
      controlStatuses: { "A.5.1": "Not Started" as ControlStatus },
      dataSensitivityFlags: [] as string[]
    };
    expect(evaluateAutoFailRules({ ...base, riskTier: "Low" }).some((t) => t.startsWith("A.5.1"))).toBe(false);
    expect(evaluateAutoFailRules({ ...base, riskTier: "Medium" }).some((t) => t.startsWith("A.5.1"))).toBe(false);
    expect(evaluateAutoFailRules({ ...base, riskTier: "High" }).some((t) => t.startsWith("A.5.1"))).toBe(true);
  });

  it("multiple rules can trigger simultaneously", () => {
    const triggered = evaluateAutoFailRules({
      product: productWith({}),
      riskTier: "Critical",
      controlStatuses: {
        "A.6.2": "Not Started",
        "A.9.2": "Not Started",
        "A.8.4": "Not Started",
        "A.5.1": "Not Started"
      },
      dataSensitivityFlags: ["personal_data", "autonomous_decisions"]
    });
    expect(triggered.length).toBe(4);
  });

  it("no rules trigger when everything is implemented", () => {
    const triggered = evaluateAutoFailRules({
      product: productWith({}),
      riskTier: "Critical",
      controlStatuses: {
        "A.6.2": "Implemented",
        "A.9.2": "Implemented",
        "A.8.4": "Implemented",
        "A.5.1": "Implemented"
      },
      dataSensitivityFlags: ["personal_data", "autonomous_decisions"]
    });
    expect(triggered).toEqual([]);
  });

  it("flag matching is case-insensitive", () => {
    const triggered = evaluateAutoFailRules({
      product: productWith({}),
      riskTier: "Low",
      controlStatuses: { "A.6.2": "Not Started" },
      dataSensitivityFlags: ["Personal_Data"]
    });
    expect(triggered.length).toBe(1);
  });
});

describe("scoreAssessment — end-to-end deterministic scoring", () => {
  it("auto-fail forces FAIL verdict even with a passing score", () => {
    // All mandatory Low-tier controls implemented except A.6.2 missing entirely
    const product = productWith({
      implemented: ["A.2.1", "A.6.3", "A.9.2", "A.5.1", "A.8.4"]
    });
    const result = scoreAssessment({
      product,
      riskTier: "Low",
      applicableControls: ["A.2.1", "A.6.3", "A.6.2"],
      dataSensitivityFlags: ["biometric"]
    });
    expect(result.auto_fail_triggered.length).toBeGreaterThan(0);
    expect(result.verdict).toBe("FAIL");
  });

  it("hospital cafeteria demo scenario: VoiceOrder at Critical FAILs", () => {
    const result = scoreAssessment({
      product: voiceOrder,
      riskTier: "Critical",
      applicableControls: ["A.5.1", "A.6.1", "A.6.2", "A.8.4"],
      dataSensitivityFlags: ["personal_data", "biometric", "medical_context"]
    });
    expect(result.verdict).toBe("FAIL");
    expect(result.readiness_score).toBeLessThan(55);
    // A.5.1 and A.8.4 are gap controls for VoiceOrder at Critical tier
    expect(result.auto_fail_triggered.length).toBeGreaterThanOrEqual(2);
  });

  it("a mostly-implemented product at Medium tier gets APPROVE_WITH_CONDITIONS or PASS", () => {
    const result = scoreAssessment({
      product: hireBot,
      riskTier: "Medium",
      applicableControls: [],
      dataSensitivityFlags: []
    });
    expect(["PASS", "APPROVE_WITH_CONDITIONS"]).toContain(result.verdict);
  });

  it("score is reproducible (same input → same output)", () => {
    const input = {
      product: voiceOrder,
      riskTier: "High" as const,
      applicableControls: ["A.6.2"],
      dataSensitivityFlags: ["personal_data"]
    };
    expect(scoreAssessment(input)).toEqual(scoreAssessment(input));
  });
});

describe("severityFor", () => {
  it("Not Started + High complexity + High tier = Critical", () => {
    expect(severityFor("Not Started", "A.6.2", "High")).toBe("Critical");
  });
  it("Not Started + Low complexity + Low tier = Medium", () => {
    expect(severityFor("Not Started", "A.2.1", "Low")).toBe("Medium");
  });
  it("Partial + High complexity + Critical tier = High", () => {
    expect(severityFor("Partial", "A.6.2", "Critical")).toBe("High");
  });
  it("Partial + Low complexity + Low tier = Low", () => {
    expect(severityFor("Partial", "A.2.1", "Low")).toBe("Low");
  });
  it("unknown control id defaults to Medium complexity without throwing (edge)", () => {
    expect(() => severityFor("Not Started", "A.99.9", "Low")).not.toThrow();
  });
});

describe("deriveGaps", () => {
  it("excludes implemented controls and sorts by severity", () => {
    const gaps = deriveGaps(voiceOrder, "High", [
      "A.2.1", // implemented → excluded
      "A.6.2", // partial
      "A.8.4" // not started, high complexity → Critical first
    ]);
    expect(gaps.map((g) => g.control)).toEqual(["A.8.4", "A.6.2"]);
    expect(gaps[0].severity).toBe("Critical");
  });

  it("returns empty array when all scored controls are implemented (edge)", () => {
    const gaps = deriveGaps(voiceOrder, "Low", ["A.2.1", "A.9.1", "A.6.3"]);
    expect(gaps).toEqual([]);
  });

  it("every gap carries the control name and typical evidence detail", () => {
    const gaps = deriveGaps(voiceOrder, "High", ["A.8.4"]);
    expect(gaps[0].control_name).toBe("Third-Party AI Systems");
    expect(gaps[0].detail).toContain("Vendor assessment records");
  });
});
