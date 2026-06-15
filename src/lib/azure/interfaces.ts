/**
 * Injectable Azure client interfaces.
 *
 * Production code binds these to live Azure services (Azure OpenAI,
 * Azure AI Search, Azure Blob Storage). Tests bind them to in-memory fakes.
 * No agent or API code may import an Azure SDK directly — only these
 * interfaces — so the entire pipeline is testable without credentials.
 */
import type { LedgerRecord } from "../types";

export type ModelTier = "mini" | "full" | "reasoning";

export type AgentRole =
  | "risk_classifier"
  | "gap_analyzer"
  | "evidence_drafter"
  | "readiness_scorer";

export interface LlmCompletionOptions {
  model: ModelTier;
  system: string;
  user: string;
  temperature?: number;
  /** Ask the model for a JSON object response. */
  json?: boolean;
  maxTokens?: number;
  /**
   * Which governance agent is asking. The direct Azure OpenAI backend
   * ignores this; the Foundry Agent Service backend routes the call to the
   * matching registered Foundry agent (AGENT_BACKEND=foundry).
   */
  agentRole?: AgentRole;
}

export interface LlmClient {
  complete(opts: LlmCompletionOptions): Promise<string>;
}

export interface KnowledgeDocument {
  id: string;
  clause: string;
  title: string;
  content: string;
  source_document: string;
  score: number;
}

export interface KnowledgeClient {
  /** Foundry IQ retrieval: semantic search over the ISO 42001 knowledge base. */
  search(query: string, topK?: number): Promise<KnowledgeDocument[]>;
}

export interface LedgerStore {
  append(record: LedgerRecord): Promise<void>;
  list(): Promise<LedgerRecord[]>;
  get(assessmentId: string): Promise<LedgerRecord | null>;
  delete(assessmentId: string): Promise<boolean>;
}

export interface AzureClients {
  llm: LlmClient;
  knowledge: KnowledgeClient;
  ledger: LedgerStore;
}

/** Error with a flag distinguishing transient (retryable) failures. */
export class AzureServiceError extends Error {
  constructor(
    message: string,
    public readonly service: "openai" | "search" | "blob" | "foundry",
    public readonly retryable: boolean = false,
    public readonly cause?: unknown
  ) {
    super(message);
    this.name = "AzureServiceError";
  }
}

/**
 * Retry an async operation with exponential backoff.
 * Retries only errors marked retryable (or generic network errors).
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { attempts?: number; baseDelayMs?: number; sleeper?: (ms: number) => Promise<void> } = {}
): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const base = opts.baseDelayMs ?? 500;
  const sleep =
    opts.sleeper ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const retryable =
        err instanceof AzureServiceError
          ? err.retryable
          : isTransientError(err);
      if (!retryable || i === attempts - 1) throw err;
      await sleep(base * Math.pow(2, i));
    }
  }
  throw lastError;
}

export function isTransientError(err: unknown): boolean {
  const status = (err as any)?.status ?? (err as any)?.statusCode;
  if (typeof status === "number") {
    return status === 429 || status === 408 || (status >= 500 && status < 600);
  }
  const code = (err as any)?.code;
  return code === "ETIMEDOUT" || code === "ECONNRESET" || code === "ENOTFOUND";
}
