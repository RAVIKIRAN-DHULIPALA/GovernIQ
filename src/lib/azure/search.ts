/**
 * Foundry IQ knowledge retrieval — Azure AI Search binding.
 * Index holds clause-chunked ISO 42001 markdown, the SOA, and AIMS policies
 * (see scripts/setup-search-index.ts and scripts/upload-documents.ts).
 */
import { AzureKeyCredential, SearchClient } from "@azure/search-documents";
import {
  AzureServiceError,
  isTransientError,
  withRetry,
  type KnowledgeClient,
  type KnowledgeDocument
} from "./interfaces";

interface IndexDoc {
  id: string;
  clause: string;
  title: string;
  content: string;
  source_document: string;
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new AzureServiceError(
      `Missing required environment variable ${name}`,
      "search",
      false
    );
  }
  return v;
}

export class FoundryIqSearchClient implements KnowledgeClient {
  private client: SearchClient<IndexDoc>;

  constructor() {
    this.client = new SearchClient<IndexDoc>(
      requireEnv("AZURE_SEARCH_ENDPOINT"),
      process.env.AZURE_SEARCH_INDEX ?? "governiq-iso42001",
      new AzureKeyCredential(requireEnv("AZURE_SEARCH_API_KEY"))
    );
  }

  async search(query: string, topK = 5): Promise<KnowledgeDocument[]> {
    return withRetry(async () => {
      try {
        const results = await this.client.search(query, {
          top: topK,
          queryType: "simple",
          includeTotalCount: false
        });
        const docs: KnowledgeDocument[] = [];
        for await (const r of results.results) {
          docs.push({
            id: r.document.id,
            clause: r.document.clause,
            title: r.document.title,
            content: r.document.content,
            source_document: r.document.source_document,
            score: r.score ?? 0
          });
        }
        return docs;
      } catch (err) {
        if (err instanceof AzureServiceError) throw err;
        throw new AzureServiceError(
          `Azure AI Search query failed: ${(err as Error).message}`,
          "search",
          isTransientError(err),
          err
        );
      }
    });
  }
}
