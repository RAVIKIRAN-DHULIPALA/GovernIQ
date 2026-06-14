/**
 * Azure bindings for the ingestion service: AI Search index admin ops and
 * blob storage for original documents.
 */
import {
  AzureKeyCredential,
  SearchClient
} from "@azure/search-documents";
import { BlobServiceClient, type ContainerClient } from "@azure/storage-blob";
import type {
  DocumentInfo,
  DocumentStore,
  KbChunk,
  KnowledgeIndexAdmin
} from "./ingestService";
import { IngestService } from "./ingestService";

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export class AzureSearchIndexAdmin implements KnowledgeIndexAdmin {
  private client: SearchClient<KbChunk>;

  constructor() {
    this.client = new SearchClient<KbChunk>(
      requireEnv("AZURE_SEARCH_ENDPOINT"),
      process.env.AZURE_SEARCH_INDEX ?? "governiq-iso42001",
      new AzureKeyCredential(requireEnv("AZURE_SEARCH_API_KEY"))
    );
  }

  async uploadChunks(chunks: KbChunk[]): Promise<void> {
    for (let i = 0; i < chunks.length; i += 100) {
      const batch = chunks.slice(i, i + 100);
      const result = await this.client.mergeOrUploadDocuments(batch);
      const failed = result.results.filter((r) => !r.succeeded);
      if (failed.length > 0) {
        throw new Error(`Index upload failed for ${failed.length} chunk(s)`);
      }
    }
  }

  async deleteBySource(sourceDocument: string): Promise<number> {
    const escaped = sourceDocument.replace(/'/g, "''");
    const results = await this.client.search("*", {
      filter: `source_document eq '${escaped}'`,
      select: ["id"],
      top: 1000
    });
    const ids: { id: string }[] = [];
    for await (const r of results.results) {
      ids.push({ id: (r.document as any).id });
    }
    if (ids.length > 0) {
      await this.client.deleteDocuments("id", ids.map((d) => d.id));
    }
    return ids.length;
  }
}

export class BlobDocumentStore implements DocumentStore {
  private container: ContainerClient;
  private ready: Promise<unknown> | null = null;

  constructor() {
    this.container = BlobServiceClient.fromConnectionString(
      requireEnv("AZURE_STORAGE_CONNECTION_STRING")
    ).getContainerClient(process.env.AZURE_STORAGE_KB_CONTAINER ?? "knowledge-base");
  }

  private ensure() {
    if (!this.ready) this.ready = this.container.createIfNotExists();
    return this.ready;
  }

  async save(
    name: string,
    bytes: Buffer,
    meta: Omit<DocumentInfo, "name">
  ): Promise<void> {
    await this.ensure();
    const blob = this.container.getBlockBlobClient(name);
    await blob.upload(bytes, bytes.length, {
      blobHTTPHeaders: { blobContentType: meta.content_type },
      metadata: {
        uploaded_by: encodeURIComponent(meta.uploaded_by),
        uploaded_at: meta.uploaded_at,
        chunk_count: String(meta.chunk_count),
        warnings: encodeURIComponent(JSON.stringify(meta.warnings).slice(0, 2000))
      }
    });
  }

  async list(): Promise<DocumentInfo[]> {
    await this.ensure();
    const docs: DocumentInfo[] = [];
    for await (const item of this.container.listBlobsFlat({ includeMetadata: true })) {
      const m = item.metadata ?? {};
      let warnings: string[] = [];
      try {
        warnings = JSON.parse(decodeURIComponent(m.warnings ?? "[]"));
      } catch {
        /* tolerate */
      }
      docs.push({
        name: item.name,
        size_bytes: item.properties.contentLength ?? 0,
        content_type: item.properties.contentType ?? "application/octet-stream",
        uploaded_at: m.uploaded_at ?? item.properties.createdOn?.toISOString() ?? "",
        uploaded_by: decodeURIComponent(m.uploaded_by ?? "unknown"),
        chunk_count: Number(m.chunk_count ?? 0),
        warnings
      });
    }
    return docs.sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
  }

  async exists(name: string): Promise<boolean> {
    await this.ensure();
    return this.container.getBlockBlobClient(name).exists();
  }

  async delete(name: string): Promise<void> {
    await this.ensure();
    await this.container.getBlockBlobClient(name).deleteIfExists();
  }
}

async function extractPdfText(bytes: Buffer): Promise<string> {
  const pdfParse = (await import("pdf-parse/lib/pdf-parse.js")).default;
  const result = await pdfParse(bytes);
  return result.text;
}

let service: IngestService | null = null;

export function getIngestService(): IngestService {
  if (!service) {
    service = new IngestService(
      new AzureSearchIndexAdmin(),
      new BlobDocumentStore(),
      extractPdfText
    );
  }
  return service;
}

export function __setIngestService(s: IngestService | null): void {
  service = s;
}
