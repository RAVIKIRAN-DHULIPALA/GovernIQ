/**
 * Ledger semantics (immutability, ordering, id hygiene) and the
 * retry/backoff helper for transient Azure failures.
 */
import { describe, expect, it } from "vitest";
import { FakeLedger, makeClients } from "./helpers/fakes";
import { runAssessment } from "@/lib/agents/orchestrator";
import { withRetry, AzureServiceError, isTransientError } from "@/lib/azure/interfaces";
import type { LedgerRecord } from "@/lib/types";

function record(id: string, ts: string): LedgerRecord {
  return {
    assessment_id: id,
    timestamp: ts,
    organisation: "AXIOM-DEMO",
    product: "VoiceOrder",
    product_id: "PROD-002",
    feature: "f",
    risk_tier: "High",
    applicable_controls: [],
    gaps_identified: [],
    readiness_score: 50,
    verdict: "FAIL",
    artifacts_generated: [],
    artifacts: [],
    remediation_plan: [],
    citations: [],
    rationale: "",
    verifier_notes: "",
    auto_fail_triggered: [],
    responsible_ai_notice: "",
    agent_versions: {}
  };
}

describe("ledger semantics", () => {
  it("rejects duplicate assessment ids (immutability)", async () => {
    const ledger = new FakeLedger();
    await ledger.append(record("GOV-1", "2026-06-11T10:00:00Z"));
    await expect(
      ledger.append(record("GOV-1", "2026-06-11T11:00:00Z"))
    ).rejects.toThrow(/already exists/);
  });

  it("lists newest first", async () => {
    const ledger = new FakeLedger();
    await ledger.append(record("GOV-old", "2026-06-10T10:00:00Z"));
    await ledger.append(record("GOV-new", "2026-06-11T10:00:00Z"));
    const list = await ledger.list();
    expect(list[0].assessment_id).toBe("GOV-new");
  });

  it("get returns null for unknown id", async () => {
    const ledger = new FakeLedger();
    expect(await ledger.get("GOV-nope")).toBeNull();
  });

  it("two assessments in the same run get distinct ids (timestamp suffix)", async () => {
    const { clients } = makeClients();
    const a = await runAssessment(clients, {
      product_id: "PROD-002",
      feature_description: "Voice ordering for a hospital cafeteria with patient data."
    });
    const b = await runAssessment(clients, {
      product_id: "PROD-002",
      feature_description: "Voice ordering for a hospital cafeteria with patient data."
    });
    expect(a.assessment_id).not.toBe(b.assessment_id);
  });
});

describe("withRetry — transient Azure failure handling", () => {
  const noSleep = () => Promise.resolve();

  it("retries transient errors and eventually succeeds", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 3) throw new AzureServiceError("429", "openai", true);
        return "ok";
      },
      { attempts: 3, sleeper: noSleep }
    );
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });

  it("does NOT retry non-retryable errors (e.g. bad credentials)", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new AzureServiceError("401 unauthorized", "openai", false);
        },
        { attempts: 3, sleeper: noSleep }
      )
    ).rejects.toThrow(/401/);
    expect(calls).toBe(1);
  });

  it("gives up after max attempts on persistent transient failure", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new AzureServiceError("503", "search", true);
        },
        { attempts: 3, sleeper: noSleep }
      )
    ).rejects.toThrow(/503/);
    expect(calls).toBe(3);
  });

  it("treats raw 429/500 status objects as transient", () => {
    expect(isTransientError({ status: 429 })).toBe(true);
    expect(isTransientError({ status: 503 })).toBe(true);
    expect(isTransientError({ statusCode: 500 })).toBe(true);
    expect(isTransientError({ code: "ECONNRESET" })).toBe(true);
  });

  it("treats 4xx (non-429) as permanent", () => {
    expect(isTransientError({ status: 400 })).toBe(false);
    expect(isTransientError({ status: 401 })).toBe(false);
    expect(isTransientError({ status: 404 })).toBe(false);
    expect(isTransientError(new Error("plain"))).toBe(false);
  });
});
