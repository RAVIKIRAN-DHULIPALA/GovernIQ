/**
 * Input validation and the anti-hallucination guard.
 *
 * PRD success criterion: "All 4 agents complete without hallucinated clause
 * numbers." Every control ID an LLM emits is checked against the Fabric IQ
 * control catalogue; unknown IDs are stripped and logged, never propagated.
 */
import { z } from "zod";
import { getValidControlIds } from "./ontology";
import type { RiskTier } from "./types";

export const MAX_FEATURE_LENGTH = 8000;
export const MIN_FEATURE_LENGTH = 20;

export const MAX_CODE_LENGTH = 10000;

export const assessmentRequestSchema = z.object({
  product_id: z
    .string()
    .trim()
    .min(1, "product_id is required")
    .regex(/^PROD-\d{3}$/, "product_id must match PROD-NNN"),
  feature_description: z
    .string()
    .trim()
    .min(
      MIN_FEATURE_LENGTH,
      `feature_description must be at least ${MIN_FEATURE_LENGTH} characters — a one-word feature cannot be assessed meaningfully`
    )
    .max(
      MAX_FEATURE_LENGTH,
      `feature_description must be at most ${MAX_FEATURE_LENGTH} characters`
    ),
  code_snippet: z
    .string()
    .max(MAX_CODE_LENGTH, `code_snippet must be at most ${MAX_CODE_LENGTH} characters`)
    .optional()
});

export type ValidatedAssessmentRequest = z.infer<typeof assessmentRequestSchema>;

export const VALID_RISK_TIERS: RiskTier[] = ["Low", "Medium", "High", "Critical"];

export function isValidRiskTier(tier: string): tier is RiskTier {
  return (VALID_RISK_TIERS as string[]).includes(tier);
}

export interface ControlValidationResult {
  valid: string[];
  rejected: string[];
}

/**
 * Filter a list of control IDs emitted by an LLM down to IDs that exist in
 * the control catalogue. Deduplicates and normalises whitespace/case drift
 * (e.g. "a.6.2 ", "A. 6.2" → "A.6.2").
 */
export function validateControlIds(ids: unknown): ControlValidationResult {
  const validSet = getValidControlIds();
  const valid: string[] = [];
  const rejected: string[] = [];
  if (!Array.isArray(ids)) return { valid, rejected: [] };
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string") {
      rejected.push(String(raw));
      continue;
    }
    const normalised = raw.toUpperCase().replace(/\s+/g, "");
    if (validSet.has(normalised)) {
      if (!seen.has(normalised)) {
        seen.add(normalised);
        valid.push(normalised);
      }
    } else {
      rejected.push(raw);
    }
  }
  return { valid, rejected };
}

/**
 * Extract data-sensitivity flags deterministically from feature text and
 * product data types. Used by the auto-fail rules so a vague LLM answer
 * cannot bypass them. Word-boundary keyword matching, lowercased.
 */
export function deriveDataSensitivityFlags(
  featureDescription: string,
  productDataTypes: string[]
): string[] {
  const text = `${featureDescription} ${productDataTypes.join(" ")}`.toLowerCase();
  const flags = new Set<string>();

  const has = (...words: string[]) =>
    words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text));

  if (
    has(
      "personal data", "personal information", "pii", "customer preference",
      "employment data", "candidate", "patient", "user profile", "dietary preference"
    )
  ) {
    flags.add("personal_data");
  }
  if (has("voice", "biometric", "facial", "video proctoring", "fingerprint", "speech")) {
    flags.add("biometric");
  }
  if (has("minor", "child", "children", "student", "under 18", "k-12", "pupil")) {
    flags.add("minor_data");
  }
  if (
    has(
      "autonomous", "automatically send", "automatically generate", "auto-reject",
      "automated decision", "without human", "routes orders", "automatically flag",
      "rejection letter", "scores student", "flags at-risk"
    )
  ) {
    flags.add("autonomous_decisions");
  }
  if (has("medical", "health", "hospital", "allergy", "clinical", "diagnosis")) {
    flags.add("medical_context");
    flags.add("personal_data");
  }
  return Array.from(flags).sort();
}

/**
 * Parse a JSON object out of an LLM response that may be wrapped in
 * markdown fences or prose. Returns null on irrecoverable garbage.
 */
export function parseLlmJson<T = unknown>(raw: string): T | null {
  if (!raw || typeof raw !== "string") return null;
  const direct = tryParse<T>(raw);
  if (direct !== null) return direct;
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) {
    const fenced = tryParse<T>(fence[1]);
    if (fenced !== null) return fenced;
  }
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first !== -1 && last > first) {
    return tryParse<T>(raw.slice(first, last + 1));
  }
  return null;
}

function tryParse<T>(s: string): T | null {
  try {
    const v = JSON.parse(s.trim());
    return typeof v === "object" && v !== null ? (v as T) : null;
  } catch {
    return null;
  }
}
