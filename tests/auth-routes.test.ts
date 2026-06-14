/**
 * Auth + quota enforcement at the API layer — 401/403/429 paths, and the
 * config endpoints' validation responses. The guard module is mocked with
 * a mutable session so each test controls who is "signed in".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeClients } from "./helpers/fakes";
import { NextResponse } from "next/server";
import seedOntology from "@/data/ontology.json";

// Mutable mock session state
const session: { user: { id: string; name: string; role: "admin" | "member" } | null } =
  { user: { id: "u-admin", name: "Admin", role: "admin" } };

vi.mock("@/lib/auth/guard", () => ({
  getCurrentUser: async () => session.user,
  requireUser: async () =>
    session.user
      ? { ok: true, user: session.user }
      : {
          ok: false,
          response: NextResponse.json({ error: "Authentication required" }, { status: 401 })
        },
  requireAdmin: async () => {
    if (!session.user)
      return {
        ok: false,
        response: NextResponse.json({ error: "Authentication required" }, { status: 401 })
      };
    if (session.user.role !== "admin")
      return {
        ok: false,
        response: NextResponse.json({ error: "Admin role required" }, { status: 403 })
      };
    return { ok: true, user: session.user };
  }
}));

const azureState = { ...makeClients() };
vi.mock("@/lib/azure", () => ({
  getAzureClients: () => azureState.clients,
  __resetAzureClients: () => undefined
}));

import { POST as assessPost } from "@/app/api/assess/route";
import { GET as ontologyConfigGet, PUT as ontologyConfigPut } from "@/app/api/config/ontology/route";
import { POST as resetPost } from "@/app/api/config/reset/route";
import { __setUsageService } from "@/lib/usage";
import { UsageService, utcDay } from "@/lib/usage";
import { MemoryJsonBackend } from "@/lib/azure/jsonBlob";
import { __setConfigService, makeMemoryConfigService } from "@/lib/config/store";
import { __setUserStore, UserStore } from "@/lib/auth/users";

const VALID_BODY = {
  product_id: "PROD-002",
  feature_description:
    "Voice ordering extension for a hospital cafeteria capturing patient dietary preferences."
};

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/assess", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

let usage: UsageService;

beforeEach(() => {
  Object.assign(azureState, makeClients());
  session.user = { id: "u-admin", name: "Admin", role: "admin" };
  usage = new UsageService(new MemoryJsonBackend());
  __setUsageService(usage);
  __setConfigService(makeMemoryConfigService());
  __setUserStore(new UserStore(new MemoryJsonBackend()));
  delete process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT;
});

describe("POST /api/assess — auth & quota", () => {
  it("401 when unauthenticated", async () => {
    session.user = null;
    const res = await assessPost(jsonRequest(VALID_BODY));
    expect(res.status).toBe(401);
  });

  it("members can run assessments (not admin-only)", async () => {
    session.user = { id: "u-member", name: "Member", role: "member" };
    const res = await assessPost(jsonRequest(VALID_BODY));
    expect(res.status).toBe(201);
  });

  it("429 once the daily limit is exhausted, with usage detail", async () => {
    process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = "2";
    session.user = { id: "u-member", name: "Member", role: "member" };
    expect((await assessPost(jsonRequest(VALID_BODY))).status).toBe(201);
    expect((await assessPost(jsonRequest(VALID_BODY))).status).toBe(201);
    const res = await assessPost(jsonRequest(VALID_BODY));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toContain("Daily assessment limit");
    expect(body.usage.used).toBe(2);
  });

  it("successful responses include remaining quota (_usage)", async () => {
    process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = "5";
    const res = await assessPost(jsonRequest(VALID_BODY));
    const body = await res.json();
    expect(body._usage.limit).toBe(5);
    expect(body._usage.used).toBe(1);
    expect(body._usage.remaining).toBe(4);
  });

  it("quota is per-user: one user's exhaustion does not block another", async () => {
    process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = "1";
    session.user = { id: "u-a", name: "A", role: "member" };
    expect((await assessPost(jsonRequest(VALID_BODY))).status).toBe(201);
    expect((await assessPost(jsonRequest(VALID_BODY))).status).toBe(429);
    session.user = { id: "u-b", name: "B", role: "member" };
    expect((await assessPost(jsonRequest(VALID_BODY))).status).toBe(201);
  });

  it("usage is only consumed on successful assessments (failed validation is free)", async () => {
    process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = "1";
    session.user = { id: "u-c", name: "C", role: "member" };
    const bad = await assessPost(jsonRequest({ product_id: "PROD-002", feature_description: "x" }));
    expect(bad.status).toBe(400);
    expect(await usage.getCount("u-c", utcDay())).toBe(0);
    expect((await assessPost(jsonRequest(VALID_BODY))).status).toBe(201);
  });
});

describe("config endpoints — roles & validation", () => {
  it("GET requires authentication; members may read", async () => {
    session.user = null;
    expect((await ontologyConfigGet()).status).toBe(401);
    session.user = { id: "u-m", name: "M", role: "member" };
    const res = await ontologyConfigGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.config.control_catalogue.length).toBe(28);
    expect(body.meta.source).toBe("seed");
  });

  it("PUT is admin-only (403 for members)", async () => {
    session.user = { id: "u-m", name: "M", role: "member" };
    const res = await ontologyConfigPut(
      new Request("http://x", { method: "PUT", body: JSON.stringify(seedOntology) })
    );
    expect(res.status).toBe(403);
  });

  it("PUT accepts a valid edit and bumps version", async () => {
    const edited = JSON.parse(JSON.stringify(seedOntology));
    edited.control_catalogue[0].name = "AI Policy (Axiom custom)";
    const res = await ontologyConfigPut(
      new Request("http://x", { method: "PUT", body: JSON.stringify(edited) })
    );
    expect(res.status).toBe(200);
    expect((await res.json()).meta.version).toBe(1);
    const after = await (await ontologyConfigGet()).json();
    expect(after.config.control_catalogue[0].name).toContain("Axiom custom");
  });

  it("PUT rejects integrity-breaking edits with 422 and a detail list", async () => {
    const edited = JSON.parse(JSON.stringify(seedOntology));
    edited.control_catalogue = edited.control_catalogue.filter(
      (c: any) => c.id !== "A.6.2"
    );
    const res = await ontologyConfigPut(
      new Request("http://x", { method: "PUT", body: JSON.stringify(edited) })
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.details.some((d: string) => d.includes("A.6.2"))).toBe(true);
  });

  it("PUT rejects malformed JSON bodies with 400", async () => {
    const res = await ontologyConfigPut(
      new Request("http://x", { method: "PUT", body: "{broken" })
    );
    expect(res.status).toBe(400);
  });

  it("reset is admin-only and restores seed", async () => {
    session.user = { id: "u-m", name: "M", role: "member" };
    expect((await resetPost()).status).toBe(403);
    session.user = { id: "u-admin", name: "Admin", role: "admin" };
    expect((await resetPost()).status).toBe(200);
  });
});

describe("assessment uses the edited configuration", () => {
  // QueryMind: no biometric/minor/medical data types, no third-party AI —
  // the only product whose deterministic tier floor stays at Low, so the
  // LLM's "Medium" stands and no auto-fail rule can fire.
  const BENIGN = {
    product_id: "PROD-003",
    feature_description:
      "A small internal dashboard improvement that renders existing query metrics."
  };

  function useMediumTierLlm() {
    // Agent 1 answers Medium so no auto-fail rule can fire — the verdict is
    // then decided purely by the (editable) thresholds.
    const custom = makeClients((opts) => {
      if (opts.system.includes("Agent 1")) {
        return JSON.stringify({
          risk_tier: "Medium",
          rationale: "internal tool",
          applicable_controls: [],
          citations: []
        });
      }
      if (opts.system.includes("Agent 2")) return JSON.stringify({ narrative: "n" });
      if (opts.system.includes("Agent 3")) return JSON.stringify({ artifacts: [] });
      return JSON.stringify({ verifier_notes: "ok", remediation_plan: [] });
    });
    Object.assign(azureState, custom);
  }

  it("baseline under seed thresholds: HireBot at Medium is not a FAIL", async () => {
    useMediumTierLlm();
    const record = await (await assessPost(jsonRequest(BENIGN))).json();
    expect(record.auto_fail_triggered).toEqual([]);
    expect(["PASS", "APPROVE_WITH_CONDITIONS"]).toContain(record.verdict);
  });

  it("raising the AWC threshold via the config API flips the same feature to FAIL", async () => {
    useMediumTierLlm();
    const edited = JSON.parse(JSON.stringify(seedOntology));
    edited.readiness_scoring.thresholds.PASS.min_score = 100;
    edited.readiness_scoring.thresholds.APPROVE_WITH_CONDITIONS.min_score = 99;
    const put = await ontologyConfigPut(
      new Request("http://x", { method: "PUT", body: JSON.stringify(edited) })
    );
    expect(put.status).toBe(200);

    const record = await (await assessPost(jsonRequest(BENIGN))).json();
    expect(record.auto_fail_triggered).toEqual([]);
    expect(record.verdict).toBe("FAIL"); // same feature, stricter configured thresholds
  });
});
