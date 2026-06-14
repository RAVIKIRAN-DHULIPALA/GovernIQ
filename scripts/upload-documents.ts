/**
 * Uploads clause-level chunks (knowledge_base/chunks/*.json) to the
 * Foundry IQ index on Azure AI Search.
 * Usage: npm run kb:chunk && npm run azure:upload
 */
import { AzureKeyCredential, SearchClient } from "@azure/search-documents";
import * as fs from "fs";
import * as path from "path";

loadEnvLocal();

const endpoint = required("AZURE_SEARCH_ENDPOINT");
const apiKey = required("AZURE_SEARCH_API_KEY");
const indexName = process.env.AZURE_SEARCH_INDEX ?? "governiq-iso42001";
const CHUNK_DIR = path.join(process.cwd(), "knowledge_base", "chunks");

interface Chunk {
  id: string;
  clause: string;
  title: string;
  content: string;
  source_document: string;
}

async function main() {
  if (!fs.existsSync(CHUNK_DIR)) {
    console.error("No chunks found. Run: npm run kb:chunk first.");
    process.exit(1);
  }
  const docs: Chunk[] = fs
    .readdirSync(CHUNK_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(CHUNK_DIR, f), "utf-8")));

  if (docs.length === 0) {
    console.error("Chunk directory is empty. Run: npm run kb:chunk first.");
    process.exit(1);
  }

  const client = new SearchClient<Chunk>(
    endpoint,
    indexName,
    new AzureKeyCredential(apiKey)
  );

  // Upload in batches of 100 (service limit is 1000 docs / 16 MB per batch).
  for (let i = 0; i < docs.length; i += 100) {
    const batch = docs.slice(i, i + 100);
    const result = await client.mergeOrUploadDocuments(batch);
    const failed = result.results.filter((r) => !r.succeeded);
    if (failed.length > 0) {
      console.error(`Batch ${i / 100}: ${failed.length} failures`, failed);
      process.exit(1);
    }
    console.log(`Uploaded ${Math.min(i + 100, docs.length)}/${docs.length}`);
  }
  console.log(`Done. ${docs.length} chunks indexed in '${indexName}'.`);
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing env var ${name}. Fill .env.local first.`);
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
  console.error("Upload failed:", e.message);
  process.exit(1);
});
