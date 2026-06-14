/**
 * Document ingestion service — markdown/PDF chunking, size/type/name guards,
 * duplicate handling, re-ingest replacement, deletion.
 */
import { describe, expect, it } from "vitest";
import {
  IngestService,
  IngestError,
  chunkMarkdown,
  chunkPdfText,
  sanitiseDocumentName,
  MAX_DOCUMENT_BYTES,
  type DocumentInfo,
  type DocumentStore,
  type KbChunk,
  type KnowledgeIndexAdmin
} from "@/lib/kb/ingestService";

class FakeIndex implements KnowledgeIndexAdmin {
  chunks: KbChunk[] = [];
  async uploadChunks(chunks: KbChunk[]) {
    this.chunks.push(...chunks);
  }
  async deleteBySource(source: string) {
    const before = this.chunks.length;
    this.chunks = this.chunks.filter((c) => c.source_document !== source);
    return before - this.chunks.length;
  }
}

class FakeDocs implements DocumentStore {
  saved = new Map<string, { bytes: Buffer; meta: Omit<DocumentInfo, "name"> }>();
  async save(name: string, bytes: Buffer, meta: Omit<DocumentInfo, "name">) {
    this.saved.set(name, { bytes, meta });
  }
  async list() {
    return Array.from(this.saved.entries()).map(([name, v]) => ({
      name,
      ...v.meta
    }));
  }
  async exists(name: string) {
    return this.saved.has(name);
  }
  async delete(name: string) {
    this.saved.delete(name);
  }
}

const PDF_TEXT = `
6.1.2 AI risk assessment
The organization shall define and apply an AI risk assessment process that
identifies risks related to the development and use of AI systems.

A.6.2 Data governance
The organization shall define, document and implement data management
processes for AI systems including provenance and quality.
`;

function makeService(extract = async () => PDF_TEXT) {
  const index = new FakeIndex();
  const docs = new FakeDocs();
  const svc = new IngestService(index, docs, extract);
  return { svc, index, docs };
}

const MD =
  "## A.6.2 — Data Governance Policy\n\n" +
  "This policy defines how data used by AI systems is classified, retained, and protected across the organisation's products.\n\n" +
  "## A.8.4 — Third-Party AI Policy\n\n" +
  "All third-party AI vendors must be assessed before integration and re-assessed annually under this policy.";

describe("sanitiseDocumentName", () => {
  it("strips paths and hostile characters", () => {
    expect(sanitiseDocumentName("../../etc/passwd.md")).toBe("passwd.md");
    expect(sanitiseDocumentName("my policy (v2).md")).toBe("my_policy__v2_.md");
  });
  it("rejects unsupported extensions with 415", () => {
    expect(() => sanitiseDocumentName("virus.exe")).toThrow(IngestError);
    try {
      sanitiseDocumentName("script.js");
    } catch (e) {
      expect((e as IngestError).statusCode).toBe(415);
    }
  });
  it("rejects empty and dotfile names (edge)", () => {
    expect(() => sanitiseDocumentName("")).toThrow(IngestError);
    expect(() => sanitiseDocumentName(".hidden.md")).toThrow(IngestError);
  });
});

describe("chunkMarkdown", () => {
  it("chunks per heading with clause extraction", () => {
    const { chunks, warnings } = chunkMarkdown(MD, "policies.md");
    expect(chunks).toHaveLength(2);
    expect(chunks[0].clause).toBe("A.6.2");
    expect(chunks[1].clause).toBe("A.8.4");
    expect(warnings).toEqual([]);
  });
  it("falls back to a single chunk with warning when headings are absent (edge)", () => {
    const { chunks, warnings } = chunkMarkdown(
      "Just a paragraph of policy text without any headings whatsoever, long enough to index.",
      "flat.md"
    );
    expect(chunks).toHaveLength(1);
    expect(warnings[0]).toContain("No ## / ### headings");
  });
});

describe("chunkPdfText", () => {
  it("produces clause chunks from recognised headings", () => {
    const { chunks } = chunkPdfText(PDF_TEXT, "iso.pdf");
    expect(chunks.map((c) => c.clause)).toEqual(["6.1.2", "A.6.2"]);
  });
  it("throws 422 for PDFs with no recognisable structure (edge: scanned)", () => {
    try {
      chunkPdfText("blurry scanned noise with no headings", "scan.pdf");
      expect.unreachable();
    } catch (e) {
      expect((e as IngestError).statusCode).toBe(422);
      expect((e as IngestError).message).toContain("OCR");
    }
  });
});

describe("IngestService.ingest", () => {
  it("ingests markdown end-to-end: chunks indexed, original stored, meta recorded", async () => {
    const { svc, index, docs } = makeService();
    const info = await svc.ingest({
      name: "policies.md",
      bytes: Buffer.from(MD),
      uploadedBy: "admin@x",
      contentType: "text/markdown"
    });
    expect(info.chunk_count).toBe(2);
    expect(index.chunks).toHaveLength(2);
    expect(await docs.exists("policies.md")).toBe(true);
    expect(info.uploaded_by).toBe("admin@x");
  });

  it("ingests PDFs through the extractor", async () => {
    const { svc, index } = makeService();
    const info = await svc.ingest({
      name: "iso42001.pdf",
      bytes: Buffer.from("%PDF-fake"),
      uploadedBy: "admin@x"
    });
    expect(info.chunk_count).toBe(2);
    expect(index.chunks.every((c) => c.source_document === "iso42001.pdf")).toBe(true);
  });

  it("rejects oversized files with 413 (boundary)", async () => {
    const { svc } = makeService();
    await expect(
      svc.ingest({
        name: "big.md",
        bytes: Buffer.alloc(MAX_DOCUMENT_BYTES + 1),
        uploadedBy: "x"
      })
    ).rejects.toMatchObject({ statusCode: 413 });
  });

  it("rejects empty files with 400", async () => {
    const { svc } = makeService();
    await expect(
      svc.ingest({ name: "empty.md", bytes: Buffer.alloc(0), uploadedBy: "x" })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects duplicates without overwrite (409); replaces with overwrite", async () => {
    const { svc, index } = makeService();
    await svc.ingest({ name: "p.md", bytes: Buffer.from(MD), uploadedBy: "x" });
    await expect(
      svc.ingest({ name: "p.md", bytes: Buffer.from(MD), uploadedBy: "x" })
    ).rejects.toMatchObject({ statusCode: 409 });
    // Overwrite replaces previous chunks — index must not accumulate stale ones
    const shorter =
      "## A.6.2 — Replacement\n\nA single replacement section that is long enough to pass the minimum chunk length filter.";
    const info = await svc.ingest({
      name: "p.md",
      bytes: Buffer.from(shorter),
      uploadedBy: "x",
      overwrite: true
    });
    expect(info.chunk_count).toBe(1);
    expect(index.chunks.filter((c) => c.source_document === "p.md")).toHaveLength(1);
  });

  it("PDF extraction failure surfaces as 422, nothing persisted (edge)", async () => {
    const { svc, index, docs } = makeService(async () => {
      throw new Error("encrypted PDF");
    });
    await expect(
      svc.ingest({ name: "locked.pdf", bytes: Buffer.from("x"), uploadedBy: "x" })
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(index.chunks).toHaveLength(0);
    expect(await docs.exists("locked.pdf")).toBe(false);
  });
});

describe("IngestService.remove", () => {
  it("removes the document and its chunks", async () => {
    const { svc, index, docs } = makeService();
    await svc.ingest({ name: "p.md", bytes: Buffer.from(MD), uploadedBy: "x" });
    const result = await svc.remove("p.md");
    expect(result.chunks_removed).toBe(2);
    expect(index.chunks).toHaveLength(0);
    expect(await docs.exists("p.md")).toBe(false);
  });
  it("404s for unknown documents", async () => {
    const { svc } = makeService();
    await expect(svc.remove("ghost.md")).rejects.toMatchObject({ statusCode: 404 });
  });
});
