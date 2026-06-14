/**
 * Azure OpenAI binding (Foundry model deployments).
 * gpt-4o-mini serves Agents 1–3; gpt-4o serves Agent 4 (verifier).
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
  }

  async complete(opts: LlmCompletionOptions): Promise<string> {
    return withRetry(async () => {
      try {
        const res = await this.client.chat.completions.create({
          model: this.deployments[opts.model],
          temperature: opts.temperature ?? 0.1,
          max_tokens: opts.maxTokens ?? 4000,
          response_format: opts.json ? { type: "json_object" } : undefined,
          messages: [
            { role: "system", content: opts.system },
            { role: "user", content: opts.user }
          ]
        });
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
