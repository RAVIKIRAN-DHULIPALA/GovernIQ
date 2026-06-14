/**
 * Microsoft Foundry Agent Service backend (AGENT_BACKEND=foundry).
 *
 * Implements the same LlmClient interface as the direct Azure OpenAI
 * binding, but routes each completion to a registered Foundry agent and
 * invokes it through the project's Responses API with an agent_reference.
 * Agents are registered by scripts/setup-foundry-agents.ts (instructions =
 * src/lib/agents/prompts.ts; the Risk Classifier and Evidence Drafter carry
 * the Azure AI Search tool, so Foundry IQ grounding happens inside the run).
 *
 * Auth is Microsoft Entra (DefaultAzureCredential):
 *  - locally: `az login`
 *  - on Azure Web Apps: system-assigned managed identity with the
 *    "Azure AI User" role on the Foundry resource.
 *
 * Notes:
 *  - The agent's instructions live in the Foundry agent definition, so the
 *    per-call `system` text is NOT re-sent; only the user payload goes in.
 *  - JSON discipline comes from the agent instructions plus the tolerant
 *    parseLlmJson() layer — the Responses-with-agent path does not support
 *    response_format overrides.
 */
import {
  AzureServiceError,
  isTransientError,
  withRetry,
  type AgentRole,
  type LlmClient,
  type LlmCompletionOptions
} from "./interfaces";

export const AGENT_ROLES: AgentRole[] = [
  "risk_classifier",
  "gap_analyzer",
  "evidence_drafter",
  "readiness_scorer"
];

export const DEFAULT_AGENT_PREFIX = "governiq";

/** governiq + risk_classifier → "governiq-risk-classifier" */
export function agentNameForRole(
  role: AgentRole,
  prefix: string = process.env.FOUNDRY_AGENT_PREFIX ?? DEFAULT_AGENT_PREFIX
): string {
  return `${prefix}-${role.replace(/_/g, "-")}`;
}

/**
 * Fallback when a caller did not tag the role: recognise it from the
 * system prompt header ("You are Agent 1 — Risk Classifier…").
 */
export function inferRoleFromSystem(system: string): AgentRole | null {
  // Anchor on the identity header ("You are Agent N — Role"); prompt bodies
  // legitimately mention other agents (e.g. the verifier reviews "Agent 1's
  // tier"), so unanchored matching would misroute.
  const header = system.match(/You are Agent (\d)/);
  switch (header?.[1]) {
    case "1":
      return "risk_classifier";
    case "2":
      return "gap_analyzer";
    case "3":
      return "evidence_drafter";
    case "4":
      return "readiness_scorer";
  }
  if (/You are .*Risk Classifier/i.test(system)) return "risk_classifier";
  if (/You are .*Gap Analyzer/i.test(system)) return "gap_analyzer";
  if (/You are .*Evidence Drafter/i.test(system)) return "evidence_drafter";
  if (/You are .*Readiness Scorer/i.test(system)) return "readiness_scorer";
  return null;
}

/**
 * Pull the assistant text out of a Responses API result. Prefers the
 * convenience field; falls back to walking output items.
 */
export function extractOutputText(response: unknown): string {
  const r = response as any;
  if (typeof r?.output_text === "string" && r.output_text.length > 0) {
    return r.output_text;
  }
  const parts: string[] = [];
  for (const item of r?.output ?? []) {
    if (item?.type !== "message") continue;
    for (const content of item?.content ?? []) {
      if (content?.type === "output_text" && typeof content.text === "string") {
        parts.push(content.text);
      }
    }
  }
  return parts.join("\n");
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new AzureServiceError(
      `Missing required environment variable ${name} for the Foundry agent backend`,
      "foundry",
      false
    );
  }
  return v;
}

export class FoundryAgentClient implements LlmClient {
  private projectPromise: Promise<any> | null = null;

  /** Lazy SDK import keeps the dependency out of test/build paths. */
  private async getOpenAi(): Promise<any> {
    if (!this.projectPromise) {
      this.projectPromise = (async () => {
        const endpoint = requireEnv("AZURE_FOUNDRY_PROJECT_ENDPOINT");
        const { AIProjectClient } = await import("@azure/ai-projects");
        const { DefaultAzureCredential } = await import("@azure/identity");
        const project = new AIProjectClient(
          endpoint,
          new DefaultAzureCredential()
        );
        return project.getOpenAIClient();
      })();
    }
    return this.projectPromise;
  }

  async complete(opts: LlmCompletionOptions): Promise<string> {
    const role = opts.agentRole ?? inferRoleFromSystem(opts.system);
    if (!role) {
      throw new AzureServiceError(
        "Cannot route completion: no agentRole provided and the system prompt does not identify a governance agent",
        "foundry",
        false
      );
    }
    const agentName = agentNameForRole(role);

    return withRetry(async () => {
      try {
        const openai = await this.getOpenAi();
        // Instructions live in the Foundry agent definition; only the task
        // payload travels per call. agent_reference must be in the main
        // params object — the extra-body override path does not merge it.
        const response = await (openai.responses.create as Function)({
          input: opts.user,
          stream: false,
          agent_reference: { name: agentName, type: "agent_reference" }
        });
        const text = extractOutputText(response);
        if (!text) {
          throw new AzureServiceError(
            `Foundry agent '${agentName}' returned an empty response`,
            "foundry",
            true
          );
        }
        return text;
      } catch (err) {
        if (err instanceof AzureServiceError) throw err;
        const status = (err as any)?.status ?? (err as any)?.statusCode;
        const hint =
          status === 404
            ? ` (agent '${agentName}' not found — run: npm run foundry:agents)`
            : status === 401 || status === 403
              ? " (Entra auth failed — run `az login` locally, or grant the Web App's managed identity the 'Azure AI User' role on the Foundry resource)"
              : "";
        throw new AzureServiceError(
          `Foundry agent '${agentName}' call failed: ${(err as Error).message}${hint}`,
          "foundry",
          isTransientError(err),
          err
        );
      }
    });
  }
}
