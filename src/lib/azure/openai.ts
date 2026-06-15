/**
 * Azure OpenAI binding (Foundry model deployments).
 * gpt-4o-mini serves Agents 1–3; o4-mini (or gpt-4o fallback) serves Agent 4.
 */
import { AzureOpenAI } from "openai";
import {
  AzureServiceError,
  isTransientError,
  withRetry,
  type LlmClient,
  type LlmCompletionOptions
} from "./interfaces";

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new AzureServiceError(
      `Missing required environment variable ${name}. Copy .env.example to .env.local and fill in your Azure resource values.`,
      "openai",
      false
    );
  }
  return v;
}

export class AzureOpenAiClient implements LlmClient {
  private client: AzureOpenAI;
  private deployments: Record<"mini" | "full", string>;
  private reasoningDeployment: string | null;

  constructor() {
    this.client = new AzureOpenAI({
      endpoint: requireEnv("AZURE_OPENAI_ENDPOINT"),
      apiKey: requireEnv("AZURE_OPENAI_API_KEY"),
      apiVersion: process.env.AZURE_OPENAI_API_VERSION ?? "2024-10-21"
    });
    this.deployments = {
      mini: requireEnv("AZURE_OPENAI_DEPLOYMENT_MINI"),
      full: requireEnv("AZURE_OPENAI_DEPLOYMENT_FULL")
    };
    // Optional o4-mini / o3-mini deployment for Agent 4 advanced reasoning.
    // Falls back to "full" (gpt-4o) when not configured.
    this.reasoningDeployment = process.env.AZURE_OPENAI_DEPLOYMENT_REASONING ?? null;
  }

  async complete(opts: LlmCompletionOptions): Promise<string> {
    return withRetry(async () => {
      try {
        const isReasoning = opts.model === "reasoning" && !!this.reasoningDeployment;
        const deployment = isReasoning
          ? this.reasoningDeployment!
          : this.deployments[opts.model === "reasoning" ? "full" : opts.model];

        // o-series models: no temperature, max_completion_tokens, developer role.
        const res = await this.client.chat.completions.create(
          isReasoning
            ? ({
                model: deployment,
                max_completion_tokens: opts.maxTokens ?? 8000,
                response_format: opts.json ? { type: "json_object" } : undefined,
                messages: [
                  { role: "developer", content: opts.system },
                  { role: "user", content: opts.user }
                ]
              } as any)
            : {
                model: deployment,
                temperature: opts.temperature ?? 0.1,
                max_tokens: opts.maxTokens ?? 4000,
                response_format: opts.json ? { type: "json_object" } : undefined,
                messages: [
                  { role: "system", content: opts.system },
                  { role: "user", content: opts.user }
                ]
              }
        );
        const content = res.choices[0]?.message?.content;
        if (!content) {
          throw new AzureServiceError(
            "Azure OpenAI returned an empty completion",
            "openai",
            true
          );
        }
        return content;
      } catch (err) {
        if (err instanceof AzureServiceError) throw err;
        throw new AzureServiceError(
          `Azure OpenAI request failed: ${(err as Error).message}`,
          "openai",
          isTransientError(err),
          err
        );
      }
    });
  }
}
