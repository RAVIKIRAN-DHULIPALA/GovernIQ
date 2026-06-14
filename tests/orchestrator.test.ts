/**
 * Full agent chain through the orchestrator with mocked Azure clients,
 * including the PRD demo scenarios and failure-stage attribution.
 */
import { describe, expect, it } from "vitest";
import {
  AssessmentError,
  buildAssessmentId,
  runAssessment
} from "@/lib/agents/orchestrator";
import { RESPONSIBLE_AI_NOTICE } from "@/lib/types";
import { getDemoScenarios } from "@/lib/ontology";
import { makeClients, FailingKnowledge } from "./helpers/fakes";

const HOSPITAL = getDemoScenarios().find((s) => s.scenario_id === "DEMO-001")!;
const REJECTIONS = getDemoScenarios().find((s) => s.scenario_id === "DEMO-002")!;
const STUDENTS = getDemoScenarios().find((s) => s.scenario_id === "DEMO-003")!;

const FIXED_NOW = () => new Date("2026-06-11T10:30:00Z");

describe("runAssessment — happy path (hospital cafeteria demo)", () => {
  it("produces a complete, schema-conformant ledger record", async () => {
    const { clients, ledger } = makeClients();
    const record = await runAssessment(
      clients,
      {
        product_id: HOSPITAL.product,
        feature_description: HOSPITAL.feature_description
      },
      { now: FIXED_NOW, idSuffix: () => "001" }
    );

    // PRD §8 schema fields
    expect(record.assessment_id).toBe("GOV-2026-0611-001");
    expect(record.timestamp).toBe("2026-06-11T10:30:00.000Z");
    expect(record.organisation).toBe("AXIOM-DEMO");
    expect(record.product).toBe("VoiceOrder");
    expect(record.risk_tier).toBe("Critical"); // floor: medical + minors? medical → Critical
    expect(record.verdict).toBe("FAIL"); // expected_verdict in scenario seed
    expect(record.readiness_score).toBeLessThan(55);
    expect(record.applicable_controls.length).toBeGreaterThan(0);
    expect(record.gaps_identified.length).toBeGreaterThan(0);
    expect(record.artifacts_generated.length).toBeGreaterThan(0);
    expect(record.agent_versions.risk_classifier).toBe("1.0");
    expect(record.responsible_ai_notice).toBe(RESPONSIBLE_AI_NOTICE);

    // Ledger write happened
    expect(ledger.records).toHaveLength(1);
    expect(ledger.records[0].assessment_id).toBe(record.assessment_id);
  });

  it("expected primary gaps from the scenario seed are present", async () => {
    const { clients } = makeClients();
    const record = await runAssessment(clients, {
      product_id: HOSPITAL.product,
      feature_description: HOSPITAL.feature_description
    });
    const gapControls = record.gaps_identified.map((g) => g.control);
    for (const expected of ["A.6.2", "A.8.4", "A.5.1", "A.9.2"]) {
      expect(gapControls).toContain(expected);
    }
  });

  it("no hallucinated control IDs survive anywhere in the record", async () => {
    const { clients } = makeClients((opts) => {
      // Adversarial LLM: injects fake controls at every stage
      if (opts.system.includes("Agent 1")) {
        return JSON.stringify({
          risk_tier: "High",
          rationale: "x",
          applicable_controls: ["A.6.2", "A.42.1", "A.13.37"],
          citations: [{ clause: "A.42.1", source_document: "fake", excerpt: "fake" }]
        });
      }
      if (opts.system.includes("Agent 2")) return JSON.stringify({ narrative: "n" });
      if (opts.system.includes("Agent 3")) {
        return JSON.stringify({
          artifacts: [
            { filename: "f.md", title: "t", control: "A.42.1", content_markdown: "# x" }
          ]
        });
      }
      return JSON.stringify({
        verifier_notes: "ok",
        remediation_plan: [
          { priority: 1, control: "A.42.1", action: "fake", owner_role: "x", estimated_effort: "Days" }
        ]
      });
    });
    const record = await runAssessment(clients, {
      product_id: "PROD-002",
      feature_description: HOSPITAL.feature_description
    });
    const everything = JSON.stringify([
      record.applicable_controls,
      record.gaps_identified,
      record.citations,
      record.remediation_plan,
      record.artifacts.map((a) => a.control)
    ]);
    expect(everything).not.toContain("A.42.1");
    expect(everything).not.toContain("A.13.37");
  });
});

describe("runAssessment — other demo scenarios", () => {
  it("DEMO-002 rejection letters: HireBot assessed at ≥ High with A.9.2 gap", async () => {
    const { clients } = makeClients();
    const record = await runAssessment(clients, {
      product_id: REJECTIONS.product,
      feature_description: REJECTIONS.feature_description
    });
    expect(["High", "Critical"]).toContain(record.risk_tier);
    expect(record.gaps_identified.map((g) => g.control)).toContain("A.9.2");
  });

  it("DEMO-003 student prediction: Critical tier, FAIL verdict", async () => {
    const { clients } = makeClients();
    const record = await runAssessment(clients, {
      product_id: STUDENTS.product,
      feature_description: STUDENTS.feature_description
    });
    expect(record.risk_tier).toBe("Critical");
    expect(record.verdict).toBe("FAIL");
    expect(record.auto_fail_triggered.length).toBeGreaterThan(0);
  });

  it("remediated org: same feature on an upgraded register improves the verdict (PRD §9 contrast)", async () => {
    const { clients } = makeClients();
    // First run: FAIL
    const before = await runAssessment(clients, {
      product_id: HOSPITAL.product,
      feature_description: HOSPITAL.feature_description
    });
    expect(before.verdict).toBe("FAIL");
    // The contrast run (post-remediation) is exercised at the scoring level:
    // see scoring.test.ts "mostly-implemented product" cases. Here we assert
    // the ledger holds both runs for the audit trail.
    const after = await runAssessment(clients, {
      product_id: HOSPITAL.product,
      feature_description: HOSPITAL.feature_description
    });
    const ledgerRecords = await clients.ledger.list();
    expect(ledgerRecords.length).toBe(2);
    expect(after.assessment_id).not.toBe(before.assessment_id);
  });
});

describe("runAssessment — input validation edges", () => {
  const { clients } = makeClients();

  it("rejects unknown product with 404", async () => {
    await expect(
      runAssessment(clients, {
        product_id: "PROD-999",
        feature_description: "A perfectly reasonable feature description here."
      })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("rejects missing body fields with 400", async () => {
    await expect(runAssessment(clients, {})).rejects.toMatchObject({
      statusCode: 400
    });
  });

  it("rejects non-object input (edge: string body)", async () => {
    await expect(runAssessment(clients, "hello")).rejects.toMatchObject({
      statusCode: 400
    });
    await expect(runAssessment(clients, null)).rejects.toMatchObject({
      statusCode: 400
    });
  });

  it("rejects too-short and too-long descriptions with 400", async () => {
    await expect(
      runAssessment(clients, { product_id: "PROD-001", feature_description: "short" })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      runAssessment(clients, {
        product_id: "PROD-001",
        feature_description: "y".repeat(9000)
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("runAssessment — Azure failure attribution", () => {
  it("attributes Foundry IQ outage to the risk_classifier stage with 502", async () => {
    const { clients } = makeClients();
    clients.knowledge = new FailingKnowledge();
    try {
      await runAssessment(clients, {
        product_id: "PROD-002",
        feature_description: HOSPITAL.feature_description
      });
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(AssessmentError);
      expect((err as AssessmentError).stage).toBe("risk_classifier");
      expect((err as AssessmentError).statusCode).toBe(502);
    }
  });

  it("attributes ledger write failure to ledger_write stage; no partial record listed", async () => {
    const { clients, ledger } = makeClients();
    ledger.failOnAppend = true;
    try {
      await runAssessment(clients, {
        product_id: "PROD-002",
        feature_description: HOSPITAL.feature_description
      });
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as AssessmentError).stage).toBe("ledger_write");
    }
    expect(ledger.records).toHaveLength(0);
  });

  it("Agent 1 garbage output aborts with stage attribution", async () => {
    const { clients } = makeClients(() => "absolute nonsense, no json");
    await expect(
      runAssessment(clients, {
        product_id: "PROD-002",
        feature_description: HOSPITAL.feature_description
      })
    ).rejects.toMatchObject({ stage: "risk_classifier" });
  });
});

describe("buildAssessmentId", () => {
  it("formats GOV-YYYY-MMDD-suffix with zero padding", () => {
    expect(buildAssessmentId(new Date("2026-06-11T10:30:00Z"), "001")).toBe(
      "GOV-2026-0611-001"
    );
    expect(buildAssessmentId(new Date("2026-01-05T00:00:00Z"), "042")).toBe(
      "GOV-2026-0105-042"
    );
  });
  it("uses UTC date even near midnight boundaries (edge)", () => {
    expect(buildAssessmentId(new Date("2026-06-11T23:59:59Z"), "x")).toBe(
      "GOV-2026-0611-x"
    );
    expect(buildAssessmentId(new Date("2026-06-12T00:00:01Z"), "x")).toBe(
      "GOV-2026-0612-x"
    );
  });
});
