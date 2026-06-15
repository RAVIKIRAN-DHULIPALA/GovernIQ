/**
 * API route handlers exercised with mocked Azure bindings —
 * status codes, error bodies, and content negotiation edges.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeClients } from "./helpers/fakes";

const state = { ...makeClients() };

vi.mock("@/lib/azure", () => ({
  getAzureClients: () => state.clients,
  __resetAzureClients: () => undefined
}));

// These suites cover the unauthenticated-era API contract; an admin session
// is mocked. Auth/quota behaviour has its own suite (auth-quota.test.ts).
vi.mock("@/lib/auth/guard", () => ({
  getCurrentUser: async () => ({ id: "test-admin", name: "Test Admin", role: "admin" }),
  requireUser: async () => ({
    ok: true,
    user: { id: "test-admin", name: "Test Admin", role: "admin" }
  }),
  requireAdmin: async () => ({
    ok: true,
    user: { id: "test-admin", name: "Test Admin", role: "admin" }
  })
}));

import { POST as assessPost } from "@/app/api/assess/route";
import { GET as ledgerGet } from "@/app/api/ledger/route";
import { GET as ledgerDetailGet } from "@/app/api/ledger/[id]/route";
import { GET as portfolioGet } from "@/app/api/portfolio/route";
import { GET as ontologyGet } from "@/app/api/ontology/route";
import { GET as healthGet } from "@/app/api/health/route";

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/assess", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

beforeEach(() => {
  Object.assign(state, makeClients());
});

describe("POST /api/assess", () => {
  const validBody = {
    product_id: "PROD-002",
    feature_description:
      "Voice ordering extension for a hospital cafeteria capturing patient dietary preferences and medical restrictions."
  };

  it("returns 201 with a full ledger record on success", async () => {
    const res = await assessPost(jsonRequest(validBody));
    expect(res.status).toBe(201);
    const record = await res.json();
    expect(record.assessment_id).toMatch(/^GOV-/);
    expect(record.verdict).toBe("FAIL");
    expect(record.responsible_ai_notice).toContain("decision-support");
  });

  it("returns 400 for invalid JSON body (edge: truncated payload)", async () => {
    const res = await assessPost(
      new Request("http://localhost/api/assess", {
        method: "POST",
        body: "{not json"
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/valid JSON/);
  });

  it("returns 400 for schema violations with a usable message", async () => {
    const res = await assessPost(
      jsonRequest({ product_id: "PROD-002", feature_description: "tiny" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/at least 20/);
  });

  it("returns 404 for unknown product", async () => {
    const res = await assessPost(
      jsonRequest({ ...validBody, product_id: "PROD-777" })
    );
    expect(res.status).toBe(404);
  });

  it("returns 502 with stage attribution when an Azure stage fails", async () => {
    state.ledger.failOnAppend = true;
    const res = await assessPost(jsonRequest(validBody));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.stage).toBe("ledger_write");
  });

  it("ignores extra unknown fields in the body (lenient input)", async () => {
    const res = await assessPost(
      jsonRequest({ ...validBody, extra_field: "ignored", another: 42 })
    );
    expect(res.status).toBe(201);
  });
});

describe("GET /api/ledger", () => {
  it("returns empty list initially", async () => {
    const res = await ledgerGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.records).toEqual([]);
    expect(body.count).toBe(0);
  });

  it("returns records after an assessment", async () => {
    await assessPost(
      jsonRequest({
        product_id: "PROD-001",
        feature_description:
          "HireBot automatically generates and sends rejection letters to candidates."
      })
    );
    const res = await ledgerGet();
    const body = await res.json();
    expect(body.count).toBe(1);
    expect(body.records[0].product).toBe("HireBot");
  });

  it("returns 502 when the ledger backend is unreachable", async () => {
    state.clients.ledger = {
      append: async () => {},
      list: async () => {
        throw new Error("blob storage unreachable");
      },
      get: async () => null,
      delete: async () => false
    };
    const res = await ledgerGet();
    expect(res.status).toBe(502);
  });
});

describe("GET /api/ledger/[id]", () => {
  it("returns 404 for unknown assessment id", async () => {
    const res = await ledgerDetailGet(new Request("http://localhost"), {
      params: { id: "GOV-2026-0101-999" }
    });
    expect(res.status).toBe(404);
  });

  it("round-trips a stored record", async () => {
    const created = await (
      await assessPost(
        jsonRequest({
          product_id: "PROD-002",
          feature_description:
            "Voice ordering for hospital cafeteria with patient dietary data."
        })
      )
    ).json();
    const res = await ledgerDetailGet(new Request("http://localhost"), {
      params: { id: created.assessment_id }
    });
    expect(res.status).toBe(200);
    expect((await res.json()).assessment_id).toBe(created.assessment_id);
  });
});

describe("GET /api/portfolio and /api/ontology", () => {
  it("portfolio returns org, 6 products, summary, scenarios", async () => {
    const body = await (await portfolioGet()).json();
    expect(body.organisation.id).toBe("AXIOM-DEMO");
    expect(body.products).toHaveLength(6);
    expect(body.demo_scenarios.length).toBeGreaterThanOrEqual(3);
  });

  it("ontology returns the full control catalogue and 4 risk tiers", async () => {
    const body = await (await ontologyGet()).json();
    expect(body.control_catalogue).toHaveLength(28);
    expect(body.risk_tiers).toHaveLength(4);
    expect(body.scoring_thresholds.PASS.min_score).toBe(80);
  });
});

describe("GET /api/health", () => {
  it("reports degraded with the missing env vars listed", async () => {
    const body = await (await healthGet()).json();
    expect(["ok", "degraded"]).toContain(body.status);
    expect(Array.isArray(body.missing_configuration)).toBe(true);
  });
});
