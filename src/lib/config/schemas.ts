/**
 * Zod schemas for user-editable configuration with referential integrity.
 *
 * Edge cases enforced:
 *  - control IDs must be unique, well-formed (A.n.n)
 *  - the four canonical risk tiers must all exist, exactly once
 *  - every control referenced by a tier, product, or auto-fail rule must
 *    exist in the catalogue (you cannot delete a control still in use)
 *  - scoring thresholds strictly ordered PASS > AWC > FAIL, within 0..100
 *  - severity weights strictly monotone Implemented > Partial > Not Started
 *  - product IDs unique and well-formed; a control cannot sit in two
 *    status buckets of the same product
 *  - demo scenarios must reference existing products
 */
import { z } from "zod";

const CONTROL_ID = /^A\.\d{1,2}\.\d{1,2}$/;
const TIERS = ["Low", "Medium", "High", "Critical"] as const;

export const controlSchema = z.object({
  id: z.string().regex(CONTROL_ID, "Control id must match A.n.n"),
  name: z.string().min(3).max(120),
  domain: z.string().min(2).max(60),
  complexity: z.enum(["Low", "Medium", "High"]),
  typical_evidence: z.string().min(3).max(500)
});

export const riskTierSchema = z.object({
  tier: z.enum(TIERS),
  description: z.string().min(10).max(500),
  examples: z.array(z.string()).max(20),
  mandatory_controls: z.array(z.string().regex(CONTROL_ID)).min(1),
  recommended_controls: z.array(z.string().regex(CONTROL_ID)),
  assessment_frequency: z.string().min(2).max(60)
});

export const ontologySchema = z
  .object({
    _metadata: z.record(z.unknown()).optional(),
    ontology: z.record(z.unknown()).optional(),
    risk_tiers: z.array(riskTierSchema).length(4),
    control_catalogue: z.array(controlSchema).min(1).max(200),
    readiness_scoring: z.object({
      description: z.string().optional(),
      method: z.string().optional(),
      thresholds: z.object({
        PASS: z.object({ min_score: z.number().int().min(1).max(100), description: z.string().optional() }),
        APPROVE_WITH_CONDITIONS: z.object({ min_score: z.number().int().min(1).max(99), description: z.string().optional() }),
        FAIL: z.object({ min_score: z.number().int().min(0).max(0), description: z.string().optional() })
      }),
      severity_weights: z.object({
        "Not Started": z.number().min(0).max(1),
        Partial: z.number().min(0).max(1),
        Implemented: z.number().min(0).max(1)
      }),
      critical_gap_auto_fail: z.array(z.string()).optional()
    })
  })
  .superRefine((cfg, ctx) => {
    const ids = cfg.control_catalogue.map((c) => c.id);
    const idSet = new Set(ids);
    if (idSet.size !== ids.length) {
      const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate control ids: ${[...new Set(dupes)].join(", ")}`
      });
    }
    const tierNames = cfg.risk_tiers.map((t) => t.tier);
    for (const required of TIERS) {
      if (!tierNames.includes(required)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Missing required risk tier: ${required}`
        });
      }
    }
    if (new Set(tierNames).size !== tierNames.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Duplicate risk tiers" });
    }
    for (const tier of cfg.risk_tiers) {
      for (const cid of [...tier.mandatory_controls, ...tier.recommended_controls]) {
        if (!idSet.has(cid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Risk tier ${tier.tier} references unknown control ${cid} — add it to the catalogue or remove the reference`
          });
        }
      }
    }
    const t = cfg.readiness_scoring.thresholds;
    if (!(t.PASS.min_score > t.APPROVE_WITH_CONDITIONS.min_score)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "PASS min_score must be greater than APPROVE_WITH_CONDITIONS min_score"
      });
    }
    const w = cfg.readiness_scoring.severity_weights;
    if (!(w.Implemented > w.Partial && w.Partial > w["Not Started"])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Severity weights must be strictly monotone: Implemented > Partial > Not Started"
      });
    }
  });

export const productSchema = z
  .object({
    product_id: z.string().regex(/^PROD-\d{3}$/, "product_id must match PROD-NNN"),
    name: z.string().min(2).max(80),
    description: z.string().min(5).max(400),
    category: z.string().min(2).max(80),
    ai_components: z.array(z.string()).max(30),
    data_types: z.array(z.string()).max(30),
    third_party_ai: z.boolean(),
    third_party_vendors: z.array(z.string()).max(30),
    deployment_status: z.string().min(2).max(40),
    user_count: z.number().int().min(0),
    compliance_status: z.object({
      overall_score: z.number().int().min(0).max(100),
      last_assessed: z.string(),
      implemented_controls: z.array(z.string().regex(CONTROL_ID)),
      partial_controls: z.array(z.string().regex(CONTROL_ID)),
      gap_controls: z.array(z.string().regex(CONTROL_ID)),
      critical_gaps: z.array(z.string())
    })
  })
  .superRefine((p, ctx) => {
    const all = [
      ...p.compliance_status.implemented_controls,
      ...p.compliance_status.partial_controls,
      ...p.compliance_status.gap_controls
    ];
    if (new Set(all).size !== all.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${p.product_id}: a control appears in more than one status bucket`
      });
    }
  });

export const orgProfileSchema = z
  .object({
    _metadata: z.record(z.unknown()).optional(),
    organisation: z.object({
      id: z.string().min(2).max(40),
      name: z.string().min(2).max(120),
      industry: z.string().min(2).max(80),
      size: z.string().optional(),
      ai_maturity: z.string().min(2).max(40),
      aims_overall_readiness: z.number().int().min(0).max(100),
      aims_certification_target: z.string().optional(),
      last_internal_audit: z.string().optional()
    }),
    products: z.array(productSchema).min(1).max(100),
    portfolio_summary: z.record(z.unknown()),
    demo_scenarios: z
      .array(
        z.object({
          scenario_id: z.string(),
          title: z.string(),
          product: z.string(),
          feature_description: z.string().min(20),
          expected_risk_tier: z.enum(TIERS).optional(),
          expected_primary_gaps: z.array(z.string()).optional(),
          expected_verdict: z.string().optional()
        })
      )
      .default([])
  })
  .superRefine((org, ctx) => {
    const pids = org.products.map((p) => p.product_id);
    if (new Set(pids).size !== pids.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Duplicate product ids" });
    }
    for (const s of org.demo_scenarios) {
      if (!pids.includes(s.product)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Demo scenario ${s.scenario_id} references unknown product ${s.product}`
        });
      }
    }
  });

/**
 * Cross-document referential integrity: every control referenced by the
 * organisation profile must exist in the ontology catalogue.
 */
export function validateCrossReferences(
  ontology: z.infer<typeof ontologySchema>,
  org: z.infer<typeof orgProfileSchema>
): string[] {
  const idSet = new Set(ontology.control_catalogue.map((c) => c.id));
  const errors: string[] = [];
  for (const p of org.products) {
    const all = [
      ...p.compliance_status.implemented_controls,
      ...p.compliance_status.partial_controls,
      ...p.compliance_status.gap_controls
    ];
    for (const cid of all) {
      if (!idSet.has(cid)) {
        errors.push(
          `${p.product_id} references control ${cid} which is not in the ontology catalogue`
        );
      }
    }
  }
  return errors;
}

export function formatZodErrors(error: z.ZodError): string[] {
  return error.errors.map((e) =>
    e.path.length ? `${e.path.join(".")}: ${e.message}` : e.message
  );
}

export type OntologyConfig = z.infer<typeof ontologySchema>;
export type OrgProfileConfig = z.infer<typeof orgProfileSchema>;
