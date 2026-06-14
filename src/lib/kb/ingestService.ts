/**
 * Document ingestion service — the API-side equivalent of the CLI scripts.
 *
 * Accepts markdown or PDF bytes, chunks at clause level, uploads chunks to
 * the Foundry IQ index, and stores the original in blob storage so the
 * document list survives restarts.
 *
 * Edge cases handled:
 *  - oversized files (limit 15 MB)
 *  - unsupported types
 *  - PDFs with no recognisable clause headings (scanned/OCR-needed) → 422
 *    with guidance, nothing indexed
 *  - markdown with no headings → indexed as a single chunk with warning
 *  - duplicate name without overwrite flag → 409
 *  - re-ingestion replaces the previous chunks for that document
 *    (delete-by-source before upload) so the index never holds stale chunks
 */
import {
  sectionFilename,
  sectionToMarkdown,
  splitIntoClauses
} from "./clauseSplitter";

export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = [".md", ".pdf", ".txt"];

export interface KbChunk {
  id: string;
  clause: string;
  title: string;
  content: string;
  source_document: string;
}

export interface DocumentInfo {
  name: string;
  size_bytes: number;
  content_type: string;
  uploaded_at: string;
  uploaded_by: string;
  chunk_count: number;
  warnings: string[];
}

/** Index operations the service needs — Azure impl + test fake. */
export interface KnowledgeIndexAdmin {
  uploadChunks(chunks: KbChunk[]): Promise<void>;
  deleteBySource(sourceDocument: string): Promise<number>;
}

/** Original-document storage — blob impl + test fake. */
export interface DocumentStore {
  save(name: string, bytes: Buffer, meta: Omit<DocumentInfo, "name">): Promise<void>;
  list(): Promise<DocumentInfo[]>;
  exists(name: string): Promise<boolean>;
  delete(name: string): Promise<void>;
}

export class IngestError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = "IngestError";
  }
}

export function sanitiseDocumentName(name: string): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  if (!cleaned || cleaned.startsWith(".")) {
    throw new IngestError("Invalid document name", 400);
  }
  const ext = cleaned.slice(cleaned.lastIndexOf(".")).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    throw new IngestError(
      `Unsupported file type '${ext}'. Allowed: ${ALLOWED_EXTENSIONS.join(", ")}`,
      415
    );
  }
  return cleaned;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
}

/** Markdown → clause-level chunks (same contract as scripts/chunk-documents). */
export function chunkMarkdown(markdown: string, sourceName: string): {
  chunks: KbChunk[];
  warnings: string[];
} {
  const warnings: string[] = [];
  if (!/^#{2,3}\s/m.test(markdown)) {
    warnings.push(
      "No ## / ### headings found — indexed as a single chunk. Clause-level retrieval quality will be poor; add headings per clause."
    );
  }
  const sections = markdown.split(/\n(?=#{2,3}\s)/g).map((s) => s.trim());
  const chunks: KbChunk[] = [];
  for (const body of sections) {
    if (body.length < 80) continue;
    const headingMatch = body.match(/^#{2,3}\s+(.+)$/m);
    const title = headingMatch ? headingMatch[1].trim() : sourceName;
    const clauseMatch = body.match(/A\.\d{1,2}\.\d{1,2}/);
    chunks.push({
      id: `${slug(sourceName)}__${slug(title)}__${chunks.length}`,
      clause: clauseMatch ? clauseMatch[0] : "general",
      title,
      content: body.slice(0, 6000),
      source_document: sourceName
    });
  }
  if (chunks.length === 0 && markdown.trim().length > 0) {
    chunks.push({
      id: `${slug(sourceName)}__whole__0`,
      clause: "general",
      title: sourceName,
      content: markdown.slice(0, 6000),
      source_document: sourceName
    });
  }
  return { chunks, warnings };
}

/** PDF text → clause sections → chunks. */
export function chunkPdfText(pdfText: string, sourceName: string): {
  chunks: KbChunk[];
  warnings: string[];
} {
  const sections = splitIntoClauses(pdfText);
  if (sections.length === 0) {
    throw new IngestError(
      "No clause headings recognised in this PDF. It may be scanned images (needs OCR) or use unusual numbering. Convert it to clause-level markdown and upload that instead.",
      422
    );
  }
  const warnings: string[] = [];
  const annex = sections.filter((s) => s.kind === "annex").length;
  if (annex === 0) {
    warnings.push("No Annex A controls (A.n.n) detected — only management clauses were extracted.");
  }
  const chunks: KbChunk[] = sections.map((s, i) => ({
    id: `${slug(sourceName)}__${slug(sectionFilename(s))}__${i}`,
    clause: s.id,
    title: s.title,
    content: sectionToMarkdown(s).slice(0, 6000),
    source_document: sourceName
  }));
  return { chunks, warnings };
}

export class IngestService {
  constructor(
    private index: KnowledgeIndexAdmin,
    private docs: DocumentStore,
    private extractPdfText: (bytes: Buffer) => Promise<string>
  ) {}

  async ingest(input: {
    name: string;
    bytes: Buffer;
    contentType?: string;
    uploadedBy: string;
    overwrite?: boolean;
  }): Promise<DocumentInfo> {
    const name = sanitiseDocumentName(input.name);
    if (input.bytes.length === 0) {
      throw new IngestError("File is empty", 400);
    }
    if (input.bytes.length > MAX_DOCUMENT_BYTES) {
      throw new IngestError(
        `File exceeds the ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB limit`,
        413
      );
    }
    if (!input.overwrite && (await this.docs.exists(name))) {
      throw new IngestError(
        `Document '${name}' already exists. Re-upload with overwrite=true to replace it.`,
        409
      );
    }

    let chunks: KbChunk[];
    let warnings: string[];
    if (name.toLowerCase().endsWith(".pdf")) {
      let text: string;
      try {
        text = await this.extractPdfText(input.bytes);
      } catch (err) {
        throw new IngestError(
          `PDF text extraction failed: ${(err as Error).message}`,
          422
        );
      }
      ({ chunks, warnings } = chunkPdfText(text, name));
    } else {
      ({ chunks, warnings } = chunkMarkdown(input.bytes.toString("utf-8"), name));
      if (chunks.length === 0) {
        throw new IngestError("Document contains no indexable content", 400);
      }
    }

    // Replace-then-upload keeps the index free of stale chunks on re-ingest.
    await this.index.deleteBySource(name);
    await this.index.uploadChunks(chunks);

    const meta: Omit<DocumentInfo, "name"> = {
      size_bytes: input.bytes.length,
      content_type: input.contentType ?? "application/octet-stream",
      uploaded_at: new Date().toISOString(),
      uploaded_by: input.uploadedBy,
      chunk_count: chunks.length,
      warnings
    };
    await this.docs.save(name, input.bytes, meta);
    return { name, ...meta };
  }

  async list(): Promise<DocumentInfo[]> {
    return this.docs.list();
  }

  async remove(name: string): Promise<{ chunks_removed: number }> {
    const cleaned = sanitiseDocumentName(name);
    if (!(await this.docs.exists(cleaned))) {
      throw new IngestError(`Document '${cleaned}' not found`, 404);
    }
    const chunks_removed = await this.index.deleteBySource(cleaned);
    await this.docs.delete(cleaned);
    return { chunks_removed };
  }
}
