# GovernIQ on Microsoft Foundry Agent Service — Complete Setup Guide

This guide takes you from zero to four registered Foundry agents powering GovernIQ's reasoning, with the Risk Classifier and Evidence Drafter grounding through the **Azure AI Search tool inside the Foundry run** (the Foundry IQ pattern). Estimated time: 30–45 minutes.

> **Why this matters for the hackathon:** with `AGENT_BACKEND=foundry`, GovernIQ's reasoning genuinely runs on Foundry Agent Service — agents are visible in the Foundry portal, invocable in its playground, and grounded via Foundry's own search tool. The deterministic scoring engine stays in the app by design: Foundry agents reason, the AIMS engine decides, the ledger remembers.

> **Important — classic vs. new agents:** Foundry's older "Agents (classic)" API (threads/runs) is deprecated and retires March 31, 2027. Everything below uses the **GA Foundry Agent Service** (prompt agents + Responses API). Do not follow older tutorials that use `threads.create()` / `runs.create()`.

---

## 0. Prerequisites

- Azure subscription with Azure OpenAI access
- Azure CLI ≥ 2.67 (`az login` completed)
- The base resources from DEPLOYMENT.md §1–4 (resource group, AI Search index populated, storage)
- Node 20+ and this repo's `npm install` done

```bash
export RG=governiq-rg
export LOC=eastus2
export FOUNDRY=governiq-foundry-$RANDOM      # Foundry resource name
export PROJECT=governiq                      # Foundry project name
```

## 1. Create the Foundry resource and project

```bash
# Foundry resource (kind AIServices) with a default project
az cognitiveservices account create \
  --name $FOUNDRY --resource-group $RG --location $LOC \
  --kind AIServices --sku S0 --custom-domain $FOUNDRY

az cognitiveservices account project create \
  --name $FOUNDRY --resource-group $RG --project-name $PROJECT
```

Portal alternative: [ai.azure.com](https://ai.azure.com) → **Create project** → new Foundry resource → name it.

Grant yourself the data-plane role (needed even as subscription Owner):

```bash
export SUB=$(az account show --query id -o tsv)
az role assignment create \
  --assignee $(az ad signed-in-user show --query id -o tsv) \
  --role "Azure AI User" \
  --scope /subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.CognitiveServices/accounts/$FOUNDRY
```

## 2. Deploy the models into the Foundry resource

```bash
az cognitiveservices account deployment create \
  --name $FOUNDRY --resource-group $RG \
  --deployment-name gpt-4o-mini \
  --model-name gpt-4o-mini --model-version "2024-07-18" --model-format OpenAI \
  --sku-name GlobalStandard --sku-capacity 50

az cognitiveservices account deployment create \
  --name $FOUNDRY --resource-group $RG \
  --deployment-name gpt-4o \
  --model-name gpt-4o --model-version "2024-11-20" --model-format OpenAI \
  --sku-name GlobalStandard --sku-capacity 20
```

Get the **project endpoint** (note the format — it is not the OpenAI endpoint):

```bash
echo "https://$FOUNDRY.services.ai.azure.com/api/projects/$PROJECT"
```

Portal: project **Overview** → *Project endpoint*.

## 3. Connect your Azure AI Search index to the project

This is the step that makes grounding happen inside Foundry. Your existing `governiq-iso42001` index (DEPLOYMENT.md §5) is reused as-is.

Create `search-connection.json` (key-based; see note below for keyless):

```bash
cat > search-connection.json <<EOF
{
  "properties": {
    "category": "CognitiveSearch",
    "target": "https://$SEARCH.search.windows.net",
    "authType": "ApiKey",
    "credentials": { "key": "$AZURE_SEARCH_API_KEY" }
  }
}
EOF

az cognitiveservices account project connection create \
  --resource-group $RG --name $FOUNDRY --project-name $PROJECT \
  --connection-name governiq-search \
  --file search-connection.json

rm search-connection.json   # never leave keys on disk
```

Portal alternative: project → **Operate** → **Admin** → **Add connection** → **Azure AI Search** → pick your service → key auth → name it `governiq-search`.

> **Keyless (recommended for production):** set `"authType": "AAD"`, drop credentials, and assign the Foundry project's managed identity the **Search Index Data Contributor** and **Search Service Contributor** roles on the search service.

> ⚠️ Do **not** use `az ml connection create` — that targets the old Machine Learning workspaces and fails with "Workspace not found" on Foundry projects.

## 4. Configure env vars and register the agents

Append to `.env.local`:

```bash
AGENT_BACKEND=foundry
AZURE_FOUNDRY_PROJECT_ENDPOINT=https://$FOUNDRY.services.ai.azure.com/api/projects/$PROJECT
FOUNDRY_AGENT_PREFIX=governiq
FOUNDRY_MODEL_MINI=gpt-4o-mini
FOUNDRY_MODEL_FULL=gpt-4o
AZURE_FOUNDRY_SEARCH_CONNECTION=governiq-search
FOUNDRY_SEARCH_QUERY_TYPE=simple
```

Then register all four agents in one command:

```bash
npm run foundry:agents
```

Expected output:

```
Azure AI Search connection 'governiq-search' resolved (...).
✓ governiq-risk-classifier   (version 1, model gpt-4o-mini, Azure AI Search tool attached)
✓ governiq-gap-analyzer      (version 1, model gpt-4o-mini)
✓ governiq-evidence-drafter  (version 1, model gpt-4o-mini, Azure AI Search tool attached)
✓ governiq-readiness-scorer  (version 1, model gpt-4o)
```

The script reads instructions from `src/lib/agents/prompts.ts` — the same file the direct backend uses, so the two backends can never drift. Re-running creates new agent versions (safe; the app always invokes by name → latest version).

### 4b. Manual portal path (if you prefer clicking)

1. [ai.azure.com](https://ai.azure.com) → your project → **Agents** → **New agent**
2. Name: `governiq-risk-classifier` · Model: `gpt-4o-mini`
3. Instructions: paste `RISK_CLASSIFIER_SYSTEM` from `src/lib/agents/prompts.ts`
4. **Knowledge → Add → Azure AI Search** → connection `governiq-search` → index `governiq-iso42001` → search type **Keyword** (our index has no vector fields)
5. Repeat for the other three (names must match `governiq-gap-analyzer`, `governiq-evidence-drafter`, `governiq-readiness-scorer`; only 1 and 3 get the search tool; Agent 4 uses `gpt-4o`)

The script is strongly preferred: names, models, and instructions must match exactly or the app's routing 404s.

## 5. Verify

```bash
# In the Foundry portal: project → Agents → governiq-risk-classifier → Playground
# Ask: "Which ISO 42001 controls apply to a voice ordering feature in a hospital?"
# You should see a JSON answer with citations drawn from your index.

# Then end-to-end through the app:
npm run dev
# Sign in → New Assessment → DEMO-001 → Run
```

How to tell the Foundry backend is live: stop the app, set `AGENT_BACKEND=openai`, restart — same scenario still works (fallback path). Set it back to `foundry`. The ledger record is identical in shape either way, because scoring is deterministic — only the narration source changes.

## 6. Production (Azure Web Apps) — managed identity

The Foundry endpoint accepts **Microsoft Entra tokens only** (no API keys). On the Web App:

```bash
# Enable system-assigned managed identity
az webapp identity assign --name $APP --resource-group $RG

# Grant it the data-plane role on the Foundry resource
PRINCIPAL=$(az webapp identity show --name $APP --resource-group $RG --query principalId -o tsv)
az role assignment create --assignee $PRINCIPAL \
  --role "Azure AI User" \
  --scope /subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.CognitiveServices/accounts/$FOUNDRY

# App settings
az webapp config appsettings set --name $APP --resource-group $RG --settings \
  AGENT_BACKEND=foundry \
  AZURE_FOUNDRY_PROJECT_ENDPOINT=https://$FOUNDRY.services.ai.azure.com/api/projects/$PROJECT \
  FOUNDRY_AGENT_PREFIX=governiq \
  AZURE_FOUNDRY_SEARCH_CONNECTION=governiq-search
```

`DefaultAzureCredential` picks up the managed identity automatically — no secrets.

## 7. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `401/403` from setup script | Run `az login`; ensure your account has **Azure AI User** on the Foundry resource (subscription Owner is not enough for data plane) |
| `agent 'governiq-…' not found` at runtime | Names/prefix mismatch — `FOUNDRY_AGENT_PREFIX` must match what the script registered; re-run `npm run foundry:agents` |
| "Workspace not found" creating the connection | You used `az ml connection create` — use `az cognitiveservices account project connection create` |
| Search tool returns nothing | Index empty (`npm run azure:upload`), or connection points at the wrong search service |
| Tool errors about vector fields | Your index is text-only — keep `FOUNDRY_SEARCH_QUERY_TYPE=simple` (keyword). For hybrid/vector search, add a `Collection(Edm.Single)` embedding field and re-index |
| Stage `risk_classifier` 502 mentioning Entra | Web App managed identity missing the role assignment (step 6) |
| Latency jumped vs. the direct backend | Expected: agent run + in-run retrieval costs ~2–5s extra per agent. Demo-day fallback: `AGENT_BACKEND=openai` |
| Old tutorials mention threads/runs | That's Agents *classic* (deprecated, retires 2027) — this project uses GA prompt agents + Responses API |

## 8. Cost delta

Foundry Agent Service itself adds no per-agent fee — you pay for the underlying model tokens (same deployments) plus the AI Search queries the tool issues (already covered by your Basic tier). Net new cost vs. the direct backend: ≈ $0; the AIServices resource replaces the plain OpenAI resource for these calls.

---

### Architecture after this guide

```
/api/assess
   └─ Orchestrator (app)                    ── deterministic scoring, auto-fail,
        │                                      validation, ledger (unchanged)
        ├─ governiq-risk-classifier  ←─ Foundry Agent Service
        │      └─ Azure AI Search tool ←─ governiq-iso42001 index (Foundry IQ)
        ├─ governiq-gap-analyzer     ←─ Foundry Agent Service
        ├─ governiq-evidence-drafter ←─ Foundry Agent Service
        │      └─ Azure AI Search tool
        └─ governiq-readiness-scorer ←─ Foundry Agent Service (gpt-4o critic)
```
