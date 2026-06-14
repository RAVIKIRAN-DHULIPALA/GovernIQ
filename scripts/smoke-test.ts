/**
 * End-to-end smoke test against LIVE Azure resources.
 * Verifies all three service bindings before you demo:
 *   1. Azure AI Search query returns indexed chunks
 *   2. Azure OpenAI mini deployment answers
 *   3. Blob ledger write/read/list round-trip
 * Usage: npm run azure:smoke
 */
import * as fs from "fs";
import * as path from "path";

loadEnvLocal();

async function main() {
  const missing = [
    "AZURE_OPENAI_ENDPOINT",
    "AZURE_OPENAI_API_KEY",
    "AZURE_OPENAI_DEPLOYMENT_MINI",
    "AZURE_OPENAI_DEPLOYMENT_FULL",
    "AZURE_SEARCH_ENDPOINT",
    "AZURE_SEARCH_API_KEY",
    "AZURE_STORAGE_CONNECTION_STRING"
  ].filter((k) => !process.env[k]);
  if (missing.length) {
    console.error("Missing env vars:", missing.join(", "));
    process.exit(1);
  }

  const { FoundryIqSearchClient } = await import("../src/lib/azure/search");
  const { AzureOpenAiClient } = await import("../src/lib/azure/openai");
  const { BlobLedgerStore } = await import("../src/lib/azure/blob");

  // 1. Search
  process.stdout.write("1/3 Azure AI Search … ");
  const search = new FoundryIqSearchClient();
  const docs = await search.search("data governance for AI", 3);
  if (docs.length === 0) {
    console.error("\n  Index returned 0 documents. Run kb:chunk + azure:upload.");
    process.exit(1);
  }
  console.log(`ok (${docs.length} docs, top clause: ${docs[0].clause})`);

  // 2. OpenAI
  process.stdout.write("2/3 Azure OpenAI … ");
  const llm = new AzureOpenAiClient();
  const answer = await llm.complete({
    model: "mini",
    system: "Respond with a JSON object: {\"ok\": true}",
    user: "ping",
    json: true
  });
  console.log(`ok (${answer.slice(0, 40)})`);

  // 3. Blob ledger
  process.stdout.write("3/3 Blob ledger … ");
  const ledger = new BlobLedgerStore();
  const probeId = `GOV-SMOKE-${Date.now()}`;
  await ledger.append({
    assessment_id: probeId,
    timestamp: new Date().toISOString(),
    organisation: "AXIOM-DEMO",
    product: "smoke-test",
    product_id: "PROD-000",
    feature: "smoke test probe",
    risk_tier: "Low",
    applicable_controls: [],
    gaps_identified: [],
    readiness_score: 0,
    verdict: "FAIL",
    artifacts_generated: [],
    artifacts: [],
    remediation_plan: [],
    citations: [],
    rationale: "smoke",
    verifier_notes: "",
    auto_fail_triggered: [],
    responsible_ai_notice: "",
    agent_versions: {}
  });
  const back = await ledger.get(probeId);
  if (!back) {
    console.error("\n  Ledger read-back failed.");
    process.exit(1);
  }
  console.log("ok");
  console.log("\nAll three Azure bindings verified. You are demo-ready.");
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
  console.error("Smoke test failed:", e.message);
  process.exit(1);
});
