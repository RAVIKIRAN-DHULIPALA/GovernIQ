/**
 * Individual agent behaviour with mocked Azure clients — including
 * hallucination stripping, tier floors, and LLM failure fallbacks.
 */
import { describe, expect, it } from "vitest";
import { getProduct } from "@/lib/ontology";
import { maxTier, riskTierFloor, runRiskClassifier } from "@/lib/agents/riskClassifier";
import { buildFallbackNarrative, runGapAnalyzer } from "@/lib/agents/gapAnalyzer";
import {
  ensureReviewFooter,
  runEvidenceDrafter,
  sanitiseFilename,
  templateArtifact,
  MAX_ARTIFACTS
} from "@/lib/agents/evidenceDrafter";
import {
  deterministicRemediationPlan,
  runReadinessScorer
} from "@/lib/agents/readinessScorer";
import { deriveGaps } from "@/lib/scoring";
import {
  FakeKnowledge,
  FakeLlm,
  FailingKnowledge,
  wellBehavedResponder
} from "./helpers/fakes";

const voiceOrder = getProduct("PROD-002")!;
const FEATURE =
  "Voice ordering in a hospital cafeteria capturing patient dietary preferences and medical restrictions, routing orders via a third-party AI model.";

describe("riskTierFloor / maxTier", () => {
  it("medical or minor data floors at Critical", () => {
    expect(riskTierFloor(["medical_context"])).toBe("Critical");
    expect(riskTierFloor(["minor_data"])).toBe("Critical");
  });
  it("biometric or autonomous floors at High", () => {
    expect(riskTierFloor(["biometric"])).toBe("High");
    expect(riskTierFloor(["autonomous_decisions"])).toBe("High");
  });
  it("personal data floors at Medium; nothing floors at Low", () => {
    expect(riskTierFloor(["personal_data"])).toBe("Medium");
    expect(riskTierFloor([])).toBe("Low");
  });
  it("maxTier picks the higher tier in either order", () => {
    expect(maxTier("Low", "Critical")).toBe("Critical");
    expect(maxTier("Critical", "Low")).toBe("Critical");
    expect(maxTier("High", "High")).toBe("High");
  });
});

describe("Agent 1 — Risk Classifier", () => {
  it("strips hallucinated control IDs and reports them", async () => {
    const llm = new FakeLlm(() =>
      JSON.stringify({
        risk_tier: "High",
        rationale: "test",
        applicable_controls: ["A.6.2", "A.42.99", "A.0.0"],
        citations: []
      })
    );
    const result = await runRiskClassifier({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE
    });
    expect(result.applicable_controls).toContain("A.6.2");
    expect(result.applicable_controls).not.toContain("A.42.99");
    expect(result.rejected_controls).toEqual(["A.42.99", "A.0.0"]);
  });

  it("escalates an under-classified tier via the deterministic floor", async () => {
    // LLM says "Low" for a medical-context feature → floor forces Critical.
    const llm = new FakeLlm(() =>
      JSON.stringify({
        risk_tier: "Low",
        rationale: "seems fine",
        applicable_controls: [],
        citations: []
      })
    );
    const result = await runRiskClassifier({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE
    });
    expect(result.risk_tier).toBe("Critical");
  });

  it("falls back to flag-derived tier when LLM returns an invalid tier (edge)", async () => {
    const llm = new FakeLlm(() =>
      JSON.stringify({
        risk_tier: "Extreme",
        rationale: "",
        applicable_controls: ["A.6.2"],
        citations: []
      })
    );
    const result = await runRiskClassifier({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE
    });
    expect(["Low", "Medium", "High", "Critical"]).toContain(result.risk_tier);
  });

  it("unions tier-mandatory controls into the applicable set", async () => {
    const llm = new FakeLlm(wellBehavedResponder);
    const result = await runRiskClassifier({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE
    });
    // Critical tier (floored) mandatory controls must be present
    expect(result.applicable_controls).toContain("A.7.3");
    expect(result.applicable_controls).toContain("A.10.1");
  });

  it("throws when LLM output is unparseable (assessment must abort)", async () => {
    const llm = new FakeLlm(() => "I am unable to comply with that request.");
    await expect(
      runRiskClassifier({
        llm,
        knowledge: new FakeKnowledge(),
        product: voiceOrder,
        featureDescription: FEATURE
      })
    ).rejects.toThrow(/unparseable/);
  });

  it("drops citations whose clause is not a real control (edge)", async () => {
    const llm = new FakeLlm(() =>
      JSON.stringify({
        risk_tier: "High",
        rationale: "x",
        applicable_controls: ["A.6.2"],
        citations: [
          { clause: "A.6.2", source_document: "kb", excerpt: "real" },
          { clause: "A.77.7", source_document: "kb", excerpt: "fake" }
        ]
      })
    );
    const result = await runRiskClassifier({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE
    });
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0].clause).toBe("A.6.2");
  });

  it("propagates knowledge base failure (Foundry IQ down)", async () => {
    const llm = new FakeLlm(wellBehavedResponder);
    await expect(
      runRiskClassifier({
        llm,
        knowledge: new FailingKnowledge(),
        product: voiceOrder,
        featureDescription: FEATURE
      })
    ).rejects.toThrow(/Search unavailable/);
  });
});

describe("Agent 2 — Gap Analyzer", () => {
  it("produces a deterministic gap list regardless of LLM narrative", async () => {
    const llm = new FakeLlm(wellBehavedResponder);
    const result = await runGapAnalyzer({
      llm,
      product: voiceOrder,
      riskTier: "Critical",
      applicableControls: ["A.6.2", "A.8.4"],
      featureDescription: FEATURE
    });
    expect(result.gaps.length).toBeGreaterThan(0);
    expect(result.gaps.some((g) => g.control === "A.8.4")).toBe(true);
    // A.2.1 implemented for VoiceOrder → must not be a gap
    expect(result.gaps.some((g) => g.control === "A.2.1")).toBe(false);
  });

  it("uses fallback narrative when the LLM throws (chain must not die)", async () => {
    const llm = new FakeLlm(() => {
      throw new Error("429 rate limit");
    });
    const result = await runGapAnalyzer({
      llm,
      product: voiceOrder,
      riskTier: "High",
      applicableControls: ["A.6.2"],
      featureDescription: FEATURE
    });
    expect(result.narrative).toContain("VoiceOrder");
    expect(result.gaps.length).toBeGreaterThan(0);
  });

  it("uses fallback narrative when LLM returns junk (edge)", async () => {
    const llm = new FakeLlm(() => "not json at all");
    const result = await runGapAnalyzer({
      llm,
      product: voiceOrder,
      riskTier: "High",
      applicableControls: [],
      featureDescription: FEATURE
    });
    expect(result.narrative.length).toBeGreaterThan(20);
  });

  it("fallback narrative includes gap and satisfied counts", () => {
    const n = buildFallbackNarrative("X", "High", 5, 3);
    expect(n).toContain("5");
    expect(n).toContain("3");
  });
});

describe("Agent 3 — Evidence Drafter", () => {
  const gaps = deriveGaps(voiceOrder, "Critical", [
    "A.5.1",
    "A.6.2",
    "A.8.4",
    "A.9.2",
    "A.7.3",
    "A.6.6"
  ]);

  it("caps artifacts at MAX_ARTIFACTS even with many gaps", async () => {
    const llm = new FakeLlm(wellBehavedResponder);
    const result = await runEvidenceDrafter({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE,
      gaps
    });
    expect(result.artifacts.length).toBeGreaterThan(0);
    expect(result.artifacts.length).toBeLessThanOrEqual(MAX_ARTIFACTS);
  });

  it("falls back to template artifacts when LLM fails", async () => {
    const llm = new FakeLlm(() => {
      throw new Error("503");
    });
    const result = await runEvidenceDrafter({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE,
      gaps
    });
    expect(result.artifacts.length).toBeGreaterThan(0);
    for (const a of result.artifacts) {
      expect(a.content_markdown).toContain("qualified compliance professional");
    }
  });

  it("rejects artifacts citing hallucinated controls, falls back to templates", async () => {
    const llm = new FakeLlm(() =>
      JSON.stringify({
        artifacts: [
          {
            filename: "fake.md",
            title: "Fake",
            control: "A.99.1",
            content_markdown: "# Fake"
          }
        ]
      })
    );
    const result = await runEvidenceDrafter({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE,
      gaps
    });
    expect(result.artifacts.every((a) => a.control !== "A.99.1")).toBe(true);
    expect(result.artifacts.length).toBeGreaterThan(0);
  });

  it("returns empty artifact list when there are no gaps (edge)", async () => {
    const llm = new FakeLlm(wellBehavedResponder);
    const result = await runEvidenceDrafter({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE,
      gaps: []
    });
    expect(result.artifacts).toEqual([]);
    expect(llm.calls.length).toBe(0); // no LLM spend on a clean assessment
  });

  it("drafts for the top gap even when no gap is Critical/High (edge)", async () => {
    const lowGaps = deriveGaps(voiceOrder, "Low", ["A.2.2"]).filter(
      (g) => g.severity === "Medium" || g.severity === "Low"
    );
    const llm = new FakeLlm(() => {
      throw new Error("force template path");
    });
    const result = await runEvidenceDrafter({
      llm,
      knowledge: new FakeKnowledge(),
      product: voiceOrder,
      featureDescription: FEATURE,
      gaps: lowGaps
    });
    expect(result.artifacts.length).toBe(1);
  });

  it("sanitises dangerous filenames", () => {
    expect(sanitiseFilename("../../etc/passwd.md")).not.toContain("..");
    expect(sanitiseFilename("My File (v2).md")).toBe("my_file_v2.md");
    expect(sanitiseFilename("")).toBe("evidence_artifact.md");
  });

  it("appends the review footer when missing", () => {
    expect(ensureReviewFooter("# Doc")).toContain("qualified compliance professional");
    const already = "# Doc\n> DRAFT — requires review by a qualified compliance professional before submission as audit evidence.";
    expect(ensureReviewFooter(already)).toBe(already);
  });

  it("template artifact embeds product, feature, and evidence requirements", () => {
    const a = templateArtifact(gaps[0], "VoiceOrder", FEATURE);
    expect(a.content_markdown).toContain("VoiceOrder");
    expect(a.content_markdown).toContain("hospital cafeteria");
  });
});

describe("Agent 4 — Readiness Scorer", () => {
  const gaps = deriveGaps(voiceOrder, "Critical", ["A.5.1", "A.6.2", "A.8.4"]);

  it("score and verdict are deterministic even if the LLM lies about them", async () => {
    const llm = new FakeLlm(() =>
      JSON.stringify({
        verifier_notes: "Everything is fine, score should be 100, PASS.",
        remediation_plan: []
      })
    );
    const result = await runReadinessScorer({
      llm,
      product: voiceOrder,
      riskTier: "Critical",
      applicableControls: ["A.5.1", "A.6.2", "A.8.4"],
      dataSensitivityFlags: ["personal_data", "biometric", "medical_context"],
      gaps,
      narrative: "n",
      artifacts: []
    });
    expect(result.verdict).toBe("FAIL"); // auto-fail rules, not LLM opinion
    expect(result.readiness_score).toBeLessThan(80);
  });

  it("filters remediation items citing controls outside the gap list", async () => {
    const llm = new FakeLlm(() =>
      JSON.stringify({
        verifier_notes: "ok",
        remediation_plan: [
          { priority: 1, control: "A.6.2", action: "Do the work properly", owner_role: "Data Owner", estimated_effort: "Weeks" },
          { priority: 2, control: "A.3.1", action: "Not in gap list", owner_role: "CTO", estimated_effort: "Days" },
          { priority: 3, control: "A.88.8", action: "Hallucinated", owner_role: "x", estimated_effort: "Days" }
        ]
      })
    );
    const result = await runReadinessScorer({
      llm,
      product: voiceOrder,
      riskTier: "Critical",
      applicableControls: [],
      dataSensitivityFlags: [],
      gaps,
      narrative: "n",
      artifacts: []
    });
    expect(result.remediation_plan).toHaveLength(1);
    expect(result.remediation_plan[0].control).toBe("A.6.2");
  });

  it("falls back to a deterministic remediation plan when LLM fails", async () => {
    const llm = new FakeLlm(() => {
      throw new Error("timeout");
    });
    const result = await runReadinessScorer({
      llm,
      product: voiceOrder,
      riskTier: "High",
      applicableControls: [],
      dataSensitivityFlags: [],
      gaps,
      narrative: "n",
      artifacts: []
    });
    expect(result.remediation_plan.length).toBeGreaterThan(0);
    expect(result.verifier_notes).toContain("deterministically");
  });

  it("normalises invalid estimated_effort values (edge)", async () => {
    const llm = new FakeLlm(() =>
      JSON.stringify({
        verifier_notes: "ok",
        remediation_plan: [
          { priority: 1, control: "A.6.2", action: "Fix it", owner_role: "DO", estimated_effort: "Eons" }
        ]
      })
    );
    const result = await runReadinessScorer({
      llm,
      product: voiceOrder,
      riskTier: "High",
      applicableControls: [],
      dataSensitivityFlags: [],
      gaps,
      narrative: "n",
      artifacts: []
    });
    expect(["Days", "Weeks", "Months"]).toContain(
      result.remediation_plan[0].estimated_effort
    );
  });

  it("flags top 3 critical gaps, padding with High severity", async () => {
    const llm = new FakeLlm(wellBehavedResponder);
    const result = await runReadinessScorer({
      llm,
      product: voiceOrder,
      riskTier: "Critical",
      applicableControls: ["A.5.1", "A.6.2", "A.8.4", "A.9.2"],
      dataSensitivityFlags: [],
      gaps: deriveGaps(voiceOrder, "Critical", ["A.5.1", "A.6.2", "A.8.4", "A.9.2"]),
      narrative: "n",
      artifacts: []
    });
    expect(result.top_critical_gaps.length).toBeLessThanOrEqual(3);
    expect(result.top_critical_gaps.length).toBeGreaterThan(0);
  });

  it("deterministic plan maps complexity to effort", () => {
    const plan = deterministicRemediationPlan(gaps);
    const a62 = plan.find((p) => p.control === "A.6.2");
    expect(a62?.estimated_effort).toBe("Months"); // High complexity
  });
});
