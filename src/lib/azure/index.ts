/**
 * Azure client factory — the only place live clients are constructed.
 * API routes call getAzureClients(); tests construct the orchestrator
 * directly with fakes implementing the same interfaces.
 */
import type { AzureClients, LlmClient } from "./interfaces";
import { AzureOpenAiClient } from "./openai";
import { FoundryAgentClient } from "./foundryAgents";
import { FoundryIqSearchClient } from "./search";
import { BlobLedgerStore } from "./blob";

let cached: AzureClients | null = null;

/**
 * AGENT_BACKEND selects the reasoning engine:
 *  - "foundry": registered Microsoft Foundry agents via the Responses API
 *    (Risk Classifier + Evidence Drafter ground through the Azure AI Search
 *    tool inside the run — Foundry IQ pattern)
 *  - "openai" (default): direct Azure OpenAI chat completions
 * The knowledge client stays active in both modes: it supplies the excerpt
 * payloads used for the ledger's citation records.
 */
function buildLlm(): LlmClient {
  return (process.env.AGENT_BACKEND ?? "openai").toLowerCase() === "foundry"
    ? new FoundryAgentClient()
    : new AzureOpenAiClient();
}

export function getAzureClients(): AzureClients {
  if (!cached) {
    cached = {
      llm: buildLlm(),
      knowledge: new FoundryIqSearchClient(),
      ledger: new BlobLedgerStore()
    };
  }
  return cached;
}

/** Test hook — never used in production code paths. */
export function __resetAzureClients(): void {
  cached = null;
}
