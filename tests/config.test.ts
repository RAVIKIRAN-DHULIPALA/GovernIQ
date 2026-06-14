/**
 * Configurable ontology/org profile — schema validation, referential
 * integrity, versioning, corruption resilience, reset.
 */
import { describe, expect, it } from "vitest";
import seedOntology from "@/data/ontology.json";
import seedOrg from "@/data/org_profile.json";
import {
  ontologySchema,
  orgProfileSchema,
  validateCrossReferences
} from "@/lib/config/schemas";
import {
  ConfigService,
  ConfigValidationError
} from "@/lib/config/store";
import { MemoryJsonBackend } from "@/lib/azure/jsonBlob";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe("ontology schema validation", () => {
  it("accepts the shipped seed", () => {
    expect(ontologySchema.safeParse(seedOntology).success).toBe(true);
  });

  it("rejects duplicate control ids", () => {
    const bad = clone(seedOntology) as any;
    bad.control_catalogue.push({ ...bad.control_catalogue[0] });
    const r = ontologySchema.safeParse(bad);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r)).toContain("Duplicate control ids");
  });

  it("rejects a tier referencing a deleted control (referential integrity)", () => {
    const bad = clone(seedOntology) as any;
    bad.control_catalogue = bad.control_catalogue.filter(
      (c: any) => c.id !== "A.6.2"
    );
    const r = ontologySchema.safeParse(bad);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r)).toContain("A.6.2");
  });

  it("rejects a missing canonical risk tier", () => {
    const bad = clone(seedOntology) as any;
    bad.risk_tiers = bad.risk_tiers.filter((t: any) => t.tier !== "Critical");
    expect(ontologySchema.safeParse(bad).success).toBe(false);
  });

  it("rejects inverted scoring thresholds (PASS ≤ AWC)", () => {
    const bad = clone(seedOntology) as any;
    bad.readiness_scoring.thresholds.PASS.min_score = 50;
    bad.readiness_scoring.thresholds.APPROVE_WITH_CONDITIONS.min_score = 55;
    const r = ontologySchema.safeParse(bad);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r)).toContain("greater than");
  });

  it("rejects non-monotone severity weights", () => {
    const bad = clone(seedOntology) as any;
    bad.readiness_scoring.severity_weights.Partial = 1.0;
    expect(ontologySchema.safeParse(bad).success).toBe(false);
  });

  it("rejects malformed control ids (edge: hallucination-shaped)", () => {
    const bad = clone(seedOntology) as any;
    bad.control_catalogue[0].id = "B.99.99.99";
    expect(ontologySchema.safeParse(bad).success).toBe(false);
  });
});

describe("org profile schema validation", () => {
  it("accepts the shipped seed", () => {
    expect(orgProfileSchema.safeParse(seedOrg).success).toBe(true);
  });

  it("rejects duplicate product ids", () => {
    const bad = clone(seedOrg) as any;
    bad.products.push(clone(bad.products[0]));
    expect(orgProfileSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a control in two status buckets of one product", () => {
    const bad = clone(seedOrg) as any;
    bad.products[0].compliance_status.gap_controls.push(
      bad.products[0].compliance_status.implemented_controls[0]
    );
    expect(orgProfileSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects demo scenarios pointing at unknown products", () => {
    const bad = clone(seedOrg) as any;
    bad.demo_scenarios[0].product = "PROD-999";
    expect(orgProfileSchema.safeParse(bad).success).toBe(false);
  });
});

describe("cross-document referential integrity", () => {
  it("flags org products referencing controls missing from the ontology", () => {
    const ont = ontologySchema.parse(clone(seedOntology));
    const org = orgProfileSchema.parse(clone(seedOrg));
    ont.control_catalogue = ont.control_catalogue.filter((c) => c.id !== "A.8.4");
    // also strip A.8.4 from tiers so the ontology itself stays valid
    for (const t of ont.risk_tiers) {
      t.mandatory_controls = t.mandatory_controls.filter((c) => c !== "A.8.4");
      t.recommended_controls = t.recommended_controls.filter((c) => c !== "A.8.4");
    }
    const errors = validateCrossReferences(ont, org);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toContain("A.8.4");
  });
});

describe("ConfigService", () => {
  it("starts from seed config with version 0", () => {
    const svc = new ConfigService(new MemoryJsonBackend());
    expect(svc.get().ontologyMeta.version).toBe(0);
    expect(svc.get().ontologyMeta.source).toBe("seed");
    expect(svc.get().ontology.control_catalogue.length).toBe(28);
  });

  it("save persists, bumps version, records author", async () => {
    const svc = new ConfigService(new MemoryJsonBackend());
    const edited = clone(seedOntology) as any;
    edited.control_catalogue[0].name = "AI Policy (customised)";
    const meta = await svc.saveOntology(edited, "ravi@axiom.test");
    expect(meta.version).toBe(1);
    expect(meta.updated_by).toBe("ravi@axiom.test");
    expect(svc.get().ontology.control_catalogue[0].name).toContain("customised");
  });

  it("rejects an ontology edit that orphans org profile references", async () => {
    const svc = new ConfigService(new MemoryJsonBackend());
    const edited = clone(seedOntology) as any;
    edited.control_catalogue = edited.control_catalogue.filter(
      (c: any) => c.id !== "A.2.1"
    );
    for (const t of edited.risk_tiers) {
      t.mandatory_controls = t.mandatory_controls.filter((c: string) => c !== "A.2.1");
      t.recommended_controls = t.recommended_controls.filter((c: string) => c !== "A.2.1");
    }
    // Every product implements A.2.1 → cross-reference check must reject.
    await expect(svc.saveOntology(edited, "x")).rejects.toThrow(
      ConfigValidationError
    );
  });

  it("rejects invalid input with the full error list", async () => {
    const svc = new ConfigService(new MemoryJsonBackend());
    try {
      await svc.saveOntology({ garbage: true }, "x");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigValidationError);
      expect((err as ConfigValidationError).errors.length).toBeGreaterThan(0);
    }
  });

  it("a failed save leaves the active config untouched (atomicity)", async () => {
    const svc = new ConfigService(new MemoryJsonBackend());
    const before = svc.get().ontology.control_catalogue.length;
    await svc.saveOntology(clone(seedOntology), "x"); // v1
    await expect(svc.saveOntology({ nope: 1 }, "x")).rejects.toThrow();
    expect(svc.get().ontology.control_catalogue.length).toBe(before);
    expect(svc.get().ontologyMeta.version).toBe(1);
  });

  it("ensureFresh loads persisted config from the backend", async () => {
    const backend = new MemoryJsonBackend();
    const writer = new ConfigService(backend);
    const edited = clone(seedOntology) as any;
    edited.control_catalogue[0].name = "Persisted Name";
    await writer.saveOntology(edited, "x");

    const reader = new ConfigService(backend);
    await reader.ensureFresh(true);
    expect(reader.get().ontology.control_catalogue[0].name).toBe("Persisted Name");
  });

  it("corrupted persisted config falls back to last-known-good (edge)", async () => {
    const backend = new MemoryJsonBackend();
    await backend.write("ontology.json", "{corrupted!!!");
    const svc = new ConfigService(backend);
    await svc.ensureFresh(true);
    expect(svc.get().ontology.control_catalogue.length).toBe(28); // seed intact
  });

  it("resetToSeed restores defaults and clears persistence", async () => {
    const backend = new MemoryJsonBackend();
    const svc = new ConfigService(backend);
    const edited = clone(seedOntology) as any;
    edited.control_catalogue[0].name = "Custom";
    await svc.saveOntology(edited, "x");
    await svc.resetToSeed("admin@x");
    expect(svc.get().ontology.control_catalogue[0].name).not.toBe("Custom");
    expect(await backend.read("ontology.json")).toBeNull();
  });

  it("org profile save validates against the active ontology", async () => {
    const svc = new ConfigService(new MemoryJsonBackend());
    const org = clone(seedOrg) as any;
    org.products[0].compliance_status.implemented_controls.push("A.6.7");
    await expect(svc.saveOrgProfile(org, "x")).resolves.toBeDefined();
    const bad = clone(seedOrg) as any;
    // A control id that is well-formed but absent from the catalogue
    bad.products[0].compliance_status.implemented_controls = ["A.99.1"];
    await expect(svc.saveOrgProfile(bad, "x")).rejects.toThrow(/A\.99\.1/);
  });

  it("works with a null backend (no Azure) — in-memory only", async () => {
    const svc = new ConfigService(null);
    await svc.ensureFresh();
    const meta = await svc.saveOntology(clone(seedOntology), "x");
    expect(meta.version).toBe(1);
  });
});
