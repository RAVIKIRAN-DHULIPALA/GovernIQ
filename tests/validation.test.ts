/**
 * Validation layer — input schema, anti-hallucination guard,
 * sensitivity-flag derivation, and LLM JSON parsing edge cases.
 */
import { describe, expect, it } from "vitest";
import {
  assessmentRequestSchema,
  deriveDataSensitivityFlags,
  isValidRiskTier,
  parseLlmJson,
  validateControlIds,
  MAX_FEATURE_LENGTH
} from "@/lib/validation";

describe("assessmentRequestSchema", () => {
  const valid = {
    product_id: "PROD-002",
    feature_description:
      "Voice ordering extension for a hospital cafeteria capturing dietary needs."
  };

  it("accepts a valid request", () => {
    expect(assessmentRequestSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects missing product_id", () => {
    const r = assessmentRequestSchema.safeParse({
      feature_description: valid.feature_description
    });
    expect(r.success).toBe(false);
  });

  it("rejects malformed product_id (edge: SQL-ish injection string)", () => {
    const r = assessmentRequestSchema.safeParse({
      ...valid,
      product_id: "PROD-001'; DROP TABLE--"
    });
    expect(r.success).toBe(false);
  });

  it("rejects empty feature description", () => {
    expect(
      assessmentRequestSchema.safeParse({ ...valid, feature_description: "" })
        .success
    ).toBe(false);
  });

  it("rejects a too-short feature description (< 20 chars)", () => {
    expect(
      assessmentRequestSchema.safeParse({
        ...valid,
        feature_description: "voice stuff"
      }).success
    ).toBe(false);
  });

  it("rejects whitespace-only feature description (edge)", () => {
    expect(
      assessmentRequestSchema.safeParse({
        ...valid,
        feature_description: "                              "
      }).success
    ).toBe(false);
  });

  it("rejects oversized feature description (> 8000 chars, edge)", () => {
    expect(
      assessmentRequestSchema.safeParse({
        ...valid,
        feature_description: "x".repeat(MAX_FEATURE_LENGTH + 1)
      }).success
    ).toBe(false);
  });

  it("accepts a description at exactly the max length (boundary)", () => {
    expect(
      assessmentRequestSchema.safeParse({
        ...valid,
        feature_description: "x".repeat(MAX_FEATURE_LENGTH)
      }).success
    ).toBe(true);
  });

  it("trims surrounding whitespace before length checks", () => {
    const r = assessmentRequestSchema.safeParse({
      ...valid,
      feature_description: `   ${valid.feature_description}   `
    });
    expect(r.success).toBe(true);
    if (r.success)
      expect(r.data.feature_description).toBe(valid.feature_description);
  });
});

describe("validateControlIds — anti-hallucination guard", () => {
  it("accepts known control IDs", () => {
    const { valid, rejected } = validateControlIds(["A.6.2", "A.8.4"]);
    expect(valid).toEqual(["A.6.2", "A.8.4"]);
    expect(rejected).toEqual([]);
  });

  it("rejects hallucinated clause numbers", () => {
    const { valid, rejected } = validateControlIds([
      "A.6.2",
      "A.42.1", // hallucinated
      "B.1.1", // wrong annex
      "6.1.2" // management clause, not Annex A control
    ]);
    expect(valid).toEqual(["A.6.2"]);
    expect(rejected).toEqual(["A.42.1", "B.1.1", "6.1.2"]);
  });

  it("normalises case and whitespace drift", () => {
    const { valid } = validateControlIds(["a.6.2 ", "A. 8.4"]);
    expect(valid).toEqual(["A.6.2", "A.8.4"]);
  });

  it("deduplicates repeated IDs", () => {
    const { valid } = validateControlIds(["A.6.2", "a.6.2", "A.6.2"]);
    expect(valid).toEqual(["A.6.2"]);
  });

  it("handles non-array input without throwing (edge: LLM returned a string)", () => {
    expect(validateControlIds("A.6.2" as unknown)).toEqual({
      valid: [],
      rejected: []
    });
    expect(validateControlIds(null)).toEqual({ valid: [], rejected: [] });
    expect(validateControlIds(undefined)).toEqual({ valid: [], rejected: [] });
  });

  it("handles non-string array members (edge: numbers, objects)", () => {
    const { valid, rejected } = validateControlIds([42, { id: "A.6.2" }, "A.6.2"]);
    expect(valid).toEqual(["A.6.2"]);
    expect(rejected.length).toBe(2);
  });

  it("empty array yields empty results", () => {
    expect(validateControlIds([])).toEqual({ valid: [], rejected: [] });
  });
});

describe("isValidRiskTier", () => {
  it("accepts the four canonical tiers", () => {
    for (const t of ["Low", "Medium", "High", "Critical"]) {
      expect(isValidRiskTier(t)).toBe(true);
    }
  });
  it("rejects casing drift and invented tiers", () => {
    for (const t of ["low", "HIGH", "Severe", "Extreme", "", "Medium "]) {
      expect(isValidRiskTier(t)).toBe(false);
    }
  });
});

describe("deriveDataSensitivityFlags", () => {
  it("detects the hospital cafeteria scenario flags", () => {
    const flags = deriveDataSensitivityFlags(
      "Captures patient dietary preferences and medical restrictions via voice and routes orders to the kitchen using a third-party AI model.",
      ["Voice data", "Order data"]
    );
    expect(flags).toContain("personal_data");
    expect(flags).toContain("biometric"); // voice
    expect(flags).toContain("medical_context");
    expect(flags).toContain("autonomous_decisions"); // routes orders
  });

  it("detects minor data for student-facing features", () => {
    const flags = deriveDataSensitivityFlags(
      "Predictive model that scores student exam readiness and flags at-risk students.",
      ["Learning data"]
    );
    expect(flags).toContain("minor_data");
    expect(flags).toContain("autonomous_decisions");
  });

  it("returns no flags for a benign internal tool (edge)", () => {
    const flags = deriveDataSensitivityFlags(
      "An internal dashboard that renders build duration metrics for the platform team.",
      ["Build metrics"]
    );
    expect(flags).toEqual([]);
  });

  it("derives flags from product data types even when the feature text is vague", () => {
    const flags = deriveDataSensitivityFlags("A small UX improvement to flows.", [
      "Biometric-adjacent (video)",
      "Employment data"
    ]);
    expect(flags).toContain("biometric");
  });

  it("is case-insensitive", () => {
    const flags = deriveDataSensitivityFlags("HOSPITAL VOICE ordering", []);
    expect(flags).toContain("medical_context");
    expect(flags).toContain("biometric");
  });
});

describe("parseLlmJson — malformed LLM output handling", () => {
  it("parses clean JSON", () => {
    expect(parseLlmJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("parses JSON wrapped in markdown fences", () => {
    expect(parseLlmJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseLlmJson('```\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it("parses JSON embedded in prose (edge)", () => {
    expect(
      parseLlmJson('Sure! Here is the result: {"risk_tier":"High"} Hope that helps.')
    ).toEqual({ risk_tier: "High" });
  });

  it("returns null for irrecoverable garbage", () => {
    expect(parseLlmJson("I cannot answer that question.")).toBeNull();
    expect(parseLlmJson("{broken json")).toBeNull();
    expect(parseLlmJson("")).toBeNull();
  });

  it("returns null for non-object JSON (edge: bare number/string)", () => {
    expect(parseLlmJson("42")).toBeNull();
    expect(parseLlmJson('"hello"')).toBeNull();
  });

  it("returns null for null/undefined input (edge)", () => {
    expect(parseLlmJson(null as unknown as string)).toBeNull();
    expect(parseLlmJson(undefined as unknown as string)).toBeNull();
  });
});
