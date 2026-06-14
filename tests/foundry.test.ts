/**
 * Foundry agent backend — pure routing/parsing logic.
 * (Live SDK calls are exercised by scripts/smoke-test + the deployed app;
 * here we verify everything that doesn't need credentials.)
 */
import { describe, expect, it } from "vitest";
import {
  agentNameForRole,
  extractOutputText,
  inferRoleFromSystem,
  AGENT_ROLES
} from "@/lib/azure/foundryAgents";
import {
  EVIDENCE_DRAFTER_SYSTEM,
  GAP_ANALYZER_SYSTEM,
  READINESS_SCORER_SYSTEM,
  RISK_CLASSIFIER_SYSTEM
} from "@/lib/agents/prompts";

describe("agentNameForRole", () => {
  it("maps every role to a stable, portal-friendly name", () => {
    expect(agentNameForRole("risk_classifier", "governiq")).toBe("governiq-risk-classifier");
    expect(agentNameForRole("readiness_scorer", "governiq")).toBe("governiq-readiness-scorer");
    for (const role of AGENT_ROLES) {
      expect(agentNameForRole(role, "acme")).toMatch(/^acme-[a-z-]+$/);
    }
  });
});

describe("inferRoleFromSystem (fallback routing)", () => {
  it("recognises all four shipped prompts", () => {
    expect(inferRoleFromSystem(RISK_CLASSIFIER_SYSTEM)).toBe("risk_classifier");
    expect(inferRoleFromSystem(GAP_ANALYZER_SYSTEM)).toBe("gap_analyzer");
    expect(inferRoleFromSystem(EVIDENCE_DRAFTER_SYSTEM)).toBe("evidence_drafter");
    expect(inferRoleFromSystem(READINESS_SCORER_SYSTEM)).toBe("readiness_scorer");
  });
  it("returns null for unknown prompts (edge)", () => {
    expect(inferRoleFromSystem("You are a poetry assistant.")).toBeNull();
    expect(inferRoleFromSystem("")).toBeNull();
  });
});

describe("extractOutputText", () => {
  it("prefers the output_text convenience field", () => {
    expect(extractOutputText({ output_text: '{"ok":true}' })).toBe('{"ok":true}');
  });
  it("walks output items when output_text is absent", () => {
    const response = {
      output: [
        { type: "reasoning", content: [] },
        {
          type: "message",
          content: [
            { type: "output_text", text: "part one" },
            { type: "output_text", text: "part two" }
          ]
        }
      ]
    };
    expect(extractOutputText(response)).toBe("part one\npart two");
  });
  it("returns empty string for malformed/empty responses (edge)", () => {
    expect(extractOutputText({})).toBe("");
    expect(extractOutputText(null)).toBe("");
    expect(extractOutputText({ output: [{ type: "message", content: null }] })).toBe("");
  });
});
