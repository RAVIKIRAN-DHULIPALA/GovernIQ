/**
 * Agent 3 — Evidence Drafter.
 * Drafts pre-filled markdown evidence artifacts for the top gaps, grounded
 * in clause-specific knowledge base excerpts. If the LLM output is unusable,
 * deterministic template artifacts are generated so the assessment always
 * produces actionable output.
 */
import type { KnowledgeClient, LlmClient } from "../azure/interfaces";
import { getControl } from "../ontology";
import { parseLlmJson, validateControlIds } from "../validation";
import type { Artifact, EvidenceDraft, Gap, Product } from "../types";
import { EVIDENCE_DRAFTER_SYSTEM } from "./prompts";

const REVIEW_FOOTER =
  "\n\n> DRAFT — requires review by a qualified compliance professional before submission as audit evidence.";

/** Cap artifacts to the most severe gaps to bound cost and output size. */
export const MAX_ARTIFACTS = 4;

export async function runEvidenceDrafter(deps: {
  llm: LlmClient;
  knowledge: KnowledgeClient;
  product: Product;
  featureDescription: string;
  gaps: Gap[];
}): Promise<EvidenceDraft> {
  const { llm, knowledge, product, featureDescription, gaps } = deps;
  const targetGaps = gaps
    .filter((g) => g.severity === "Critical" || g.severity === "High")
    .slice(0, MAX_ARTIFACTS);
  // If nothing is Critical/High, still draft for the top gap (if any).
  if (targetGaps.length === 0 && gaps.length > 0) targetGaps.push(gaps[0]);
  if (targetGaps.length === 0) return { artifacts: [] };

  const groundingDocs = await knowledge.search(
    targetGaps.map((g) => `${g.control} ${g.control_name}`).join("; "),
    targetGaps.length * 2
  );
  const grounding = groundingDocs
    .map((d) => `[${d.clause} | ${d.source_document}]\n${d.content.slice(0, 1000)}`)
    .join("\n\n---\n\n");

  let artifacts: Artifact[] | null = null;
  try {
    const raw = await llm.complete({
      model: "mini",
      system: EVIDENCE_DRAFTER_SYSTEM,
      user: `PRODUCT: ${product.name}
FEATURE: ${featureDescription}
GAPS REQUIRING ARTIFACTS:
${JSON.stringify(
        targetGaps.map((g) => ({
          control: g.control,
          control_name: g.control_name,
          severity: g.severity,
          status: g.status,
          typical_evidence: getControl(g.control)?.typical_evidence
        })),
        null,
        2
      )}
GROUNDING EXCERPTS:
${grounding || "(none retrieved)"}`,
      json: true,
      maxTokens: 6000,
      agentRole: "evidence_drafter"
    });
    const parsed = parseLlmJson<{ artifacts?: Array<Partial<Artifact>> }>(raw);
    if (parsed?.artifacts && Array.isArray(parsed.artifacts)) {
      const cleaned = parsed.artifacts
        .filter(
          (a): a is Artifact =>
            typeof a.filename === "string" &&
            typeof a.content_markdown === "string" &&
            typeof a.control === "string" &&
            validateControlIds([a.control]).valid.length === 1
        )
        .slice(0, MAX_ARTIFACTS)
        .map((a) => ({
          filename: sanitiseFilename(a.filename),
          title: a.title ?? `Evidence artifact — ${a.control}`,
          control: a.control,
          content_markdown: ensureReviewFooter(a.content_markdown)
        }));
      if (cleaned.length > 0) artifacts = cleaned;
    }
  } catch {
    // fall through to deterministic templates
  }

  if (!artifacts) {
    artifacts = targetGaps.map((g) => templateArtifact(g, product.name, featureDescription));
  }
  return { artifacts };
}

export function sanitiseFilename(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/\.md$/, "")
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return `${base || "evidence_artifact"}.md`;
}

export function ensureReviewFooter(md: string): string {
  return md.includes("requires review by a qualified compliance professional")
    ? md
    : md + REVIEW_FOOTER;
}

export function templateArtifact(
  gap: Gap,
  productName: string,
  featureDescription: string
): Artifact {
  const control = getControl(gap.control);
  const id = gap.control.replace(/\./g, "").toLowerCase();
  return {
    filename: `${id}_${(control?.name ?? "evidence").toLowerCase().replace(/[^a-z0-9]+/g, "_")}.md`,
    title: `${gap.control} ${control?.name ?? ""} — Evidence Draft`,
    control: gap.control,
    content_markdown:
      `# ${gap.control} — ${control?.name ?? "Control"} Evidence Draft\n\n` +
      `**Product:** ${productName}\n` +
      `**Feature:** ${featureDescription}\n` +
      `**Current status:** ${gap.status}\n` +
      `**Severity:** ${gap.severity}\n\n` +
      `## Requirement\n${gap.detail}\n\n` +
      `## Evidence to produce\n${control?.typical_evidence ?? "See control requirements."}\n\n` +
      `## Sections to complete\n` +
      `1. Scope and system boundary\n` +
      `2. Responsible roles (owner, reviewer, approver)\n` +
      `3. Assessment / implementation detail\n` +
      `4. Residual risk and sign-off` +
      REVIEW_FOOTER
  };
}
