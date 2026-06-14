/**
 * Creates (or recreates) the Foundry IQ knowledge index on Azure AI Search.
 * Usage: npm run azure:index
 * Requires AZURE_SEARCH_ENDPOINT and AZURE_SEARCH_API_KEY in env (.env.local).
 */
import {
  AzureKeyCredential,
  SearchIndexClient,
  type SearchIndex
} from "@azure/search-documents";
import * as fs from "fs";
import * as path from "path";

loadEnvLocal();

const endpoint = required("AZURE_SEARCH_ENDPOINT");
const apiKey = required("AZURE_SEARCH_API_KEY");
const indexName = process.env.AZURE_SEARCH_INDEX ?? "governiq-iso42001";

const index: SearchIndex = {
  name: indexName,
  fields: [
    { name: "id", type: "Edm.String", key: true, filterable: true },
    { name: "clause", type: "Edm.String", searchable: true, filterable: true, facetable: true },
    { name: "title", type: "Edm.String", searchable: true },
    { name: "content", type: "Edm.String", searchable: true },
    { name: "source_document", type: "Edm.String", searchable: false, filterable: true }
  ]
};

async function main() {
  const client = new SearchIndexClient(endpoint, new AzureKeyCredential(apiKey));
  console.log(`Creating index '${indexName}' on ${endpoint} …`);
  await client.createOrUpdateIndex(index);
  console.log("Index ready. Next: npm run azure:upload");
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing env var ${name}. Fill .env.local first.`);
    process.exit(1);
  }
  return v;
}

/** Minimal .env.local loader so scripts run without extra deps. */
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
  console.error("Index creation failed:", e.message);
  process.exit(1);
});
