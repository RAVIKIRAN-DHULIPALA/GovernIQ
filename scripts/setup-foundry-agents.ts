/**
 * Registers the four GovernIQ agents in Microsoft Foundry Agent Service.
 *
 * Creates a new version of each prompt agent with instructions taken from
 * src/lib/agents/prompts.ts (single source of truth — the app and the
 * Foundry definitions can never drift apart silently).
 *
 * When AZURE_FOUNDRY_SEARCH_CONNECTION is set, the Risk Classifier and
 * Evidence Drafter get the Azure AI Search tool bound to your ISO 42001
 * index — grounding then happens INSIDE the Foundry run (Foundry IQ
 * pattern), not in app code.
 *
 * Prerequisites (see FOUNDRY_AGENTS.md for the full guide):
 *  - `az login` (Entra credentials; no API key auth for this endpoint)
 *  - A Foundry project with gpt-4o-mini and gpt-4o deployed
 *  - Optional: a project connection to your Azure AI Search service
 *
 * Usage: npm run foundry:agents
 */
import * as fs from "fs";
import * as path from "path";
import { AIProjectClient } from "@azure/ai-projects";
import { DefaultAzureCredential } from "@azure/identity";
import {
  EVIDENCE_DRAFTER_SYSTEM,
  GAP_ANALYZER_SYSTEM,
  READINESS_SCORER_SYSTEM,
  RISK_CLASSIFIER_SYSTEM
} from "../src/lib/agents/prompts";
import {
  agentNameForRole,
  DEFAULT_AGENT_PREFIX
} from "../src/lib/azure/foundryAgents";
import type { AgentRole } from "../src/lib/azure/interfaces";

loadEnvLocal();

const endpoint = required("AZURE_FOUNDRY_PROJECT_ENDPOINT");
const modelMini = process.env.FOUNDRY_MODEL_MINI ?? "gpt-4o-mini";
const modelFull = process.env.FOUNDRY_MODEL_FULL ?? "gpt-4o";
// Agent 4 (Readiness Scorer/Verifier) uses o4-mini for advanced reasoning.
// Falls back to gpt-4o if FOUNDRY_MODEL_REASONING is not set.
const modelReasoning = process.env.FOUNDRY_MODEL_REASONING ?? modelFull;
// Agents with Azure AI Search tool use a separate deployment — richer
// reasoning improves grounded clause retrieval and risk mapping.
const modelSearch = process.env.FOUNDRY_MODEL_SEARCH ?? modelMini;
const searchConnectionName = process.env.AZURE_FOUNDRY_SEARCH_CONNECTION;
const searchIndexName = process.env.AZURE_SEARCH_INDEX ?? "governiq-iso42001";
const prefix = process.env.FOUNDRY_AGENT_PREFIX ?? DEFAULT_AGENT_PREFIX;

interface AgentSpec {
  role: AgentRole;
  description: string;
  model: string;
  instructions: string;
  withSearchTool: boolean;
}

const SPECS: AgentSpec[] = [
  {
    role: "risk_classifier",
    description:
      "GovernIQ Agent 1 — classifies AI feature risk tier and maps applicable ISO 42001 controls, grounded in the indexed standard.",
    model: modelSearch,
    instructions: RISK_CLASSIFIER_SYSTEM,
    withSearchTool: true
  },
  {
    role: "gap_analyzer",
    description:
      "GovernIQ Agent 2 — narrates the deterministic control-gap analysis against the organisation's AIMS register.",
    model: modelMini,
    instructions: GAP_ANALYZER_SYSTEM,
    withSearchTool: false
  },
  {
    role: "evidence_drafter",
    description:
      "GovernIQ Agent 3 — drafts pre-filled audit evidence artifacts for control gaps, grounded in clause text.",
    model: modelSearch,
    instructions: EVIDENCE_DRAFTER_SYSTEM,
    withSearchTool: true
  },
  {
    role: "readiness_scorer",
    description:
      "GovernIQ Agent 4 — o4-mini critic/verifier producing step-by-step reasoning, coherence notes, and a prioritised remediation plan.",
    model: modelReasoning,
    instructions: READINESS_SCORER_SYSTEM,
    withSearchTool: false
  }
];

async function main() {
  const project = new AIProjectClient(endpoint, new DefaultAzureCredential());

  // Resolve the AI Search project connection (optional but recommended —
  // it is what makes "Foundry IQ grounding" literal).
  let searchConnectionId: string | null = null;
  if (searchConnectionName) {
    try {
      const conn = await project.connections.get(searchConnectionName);
      searchConnectionId = (conn as any).id;
      console.log(
        `Azure AI Search connection '${searchConnectionName}' resolved (${searchConnectionId}).`
      );
    } catch (err) {
      console.error(
        `WARNING: could not resolve project connection '${searchConnectionName}': ${(err as Error).message}\n` +
          "Agents will be created WITHOUT the Azure AI Search tool. " +
          "Create the connection (see FOUNDRY_AGENTS.md §3) and re-run."
      );
    }
  } else {
    console.log(
      "AZURE_FOUNDRY_SEARCH_CONNECTION not set — agents will rely on the app-side grounding excerpts only."
    );
  }

  for (const spec of SPECS) {
    const name = agentNameForRole(spec.role, prefix);
    const tools =
      spec.withSearchTool && searchConnectionId
        ? [
            {
              type: "azure_ai_search",
              azure_ai_search: {
                indexes: [
                  {
                    project_connection_id: searchConnectionId,
                    index_name: searchIndexName,
                    // Our clause-chunked index is keyword-searchable text
                    // (no vector fields), so 'simple' is the correct mode.
                    query_type: process.env.FOUNDRY_SEARCH_QUERY_TYPE ?? "simple",
                    top_k: 6
                  }
                ]
              }
            }
          ]
        : [];

    const definition = {
      kind: "prompt" as const,
      model: spec.model,
      instructions: spec.instructions,
      tools
    };

    // Upsert: update if agent already exists, create on first run.
    let verb: string;
    try {
      await project.agents.get(name);
      await project.agents.update(name, definition);
      verb = "updated";
    } catch (e: any) {
      // Any non-404 error on `get` is a real failure — re-throw.
      const status: number | undefined = e?.statusCode ?? e?.status;
      if (status !== undefined && status !== 404) throw e;
      await project.agents.create(name, definition, { description: spec.description });
      verb = "created";
    }

    console.log(
      `✓ ${name}  ${verb} (model ${spec.model}` +
        `${tools.length ? ", Azure AI Search tool attached" : ""})`
    );
  }

  console.log(
    "\nAll four agents registered. Activate the backend with:\n" +
      "  AGENT_BACKEND=foundry\n" +
      `  AZURE_FOUNDRY_PROJECT_ENDPOINT=${endpoint}\n` +
      "Verify in the Foundry portal → Agents, or run an assessment in the app."
  );
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(
      `Missing env var ${name}.\n` +
        "Format: https://<foundry-resource>.services.ai.azure.com/api/projects/<project-name>\n" +
        "See FOUNDRY_AGENTS.md §2 for how to find it."
    );
    process.exit(1);
  }
  return v;
}

function loadEnvLocal() {
  for (const file of [".env.local", ".env"]) {
    const p = path.join(process.cwd(), file);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, "utf-8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  }
}

main().catch((e) => {
  console.error("Agent registration failed:", e.message);
  if (/401|403|credential|authentication/i.test(String(e.message))) {
    console.error(
      "Hint: this endpoint uses Microsoft Entra auth only. Run `az login` " +
        "with an account that has the 'Azure AI User' role on the Foundry resource."
    );
  }
  process.exit(1);
});
