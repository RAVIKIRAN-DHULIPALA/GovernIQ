# GovernIQ — Azure Resource Setup & Deployment Guide

End-to-end provisioning with the Azure CLI, then deployment to **Azure App Service (Web Apps)**. Every command is copy-paste ready. Estimated cost for a 3-day hackathon window: **~$11–14 USD** (breakdown at the bottom).

Prerequisites: an Azure subscription with access to Azure OpenAI, [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) ≥ 2.60, Node 20+, and `az login` completed.

---

## 0. Variables (set once per shell)

```bash
export RG=governiq-rg
export LOC=eastus2                       # pick a region with gpt-4o availability
export AOAI=governiq-aoai-$RANDOM
export SEARCH=governiq-search-$RANDOM    # lowercase, globally unique
export STORAGE=governiqstor$RANDOM       # lowercase alphanumeric, ≤24 chars
export PLAN=governiq-plan
export APP=governiq-app-$RANDOM          # globally unique
```

## 1. Resource group

```bash
az group create --name $RG --location $LOC
```

## 2. Azure OpenAI (Foundry model deployments)

```bash
az cognitiveservices account create \
  --name $AOAI --resource-group $RG --location $LOC \
  --kind OpenAI --sku S0 --custom-domain $AOAI

# Agent 1–3 model
az cognitiveservices account deployment create \
  --name $AOAI --resource-group $RG \
  --deployment-name gpt-4o-mini \
  --model-name gpt-4o-mini --model-version "2024-07-18" --model-format OpenAI \
  --sku-name GlobalStandard --sku-capacity 50

# Agent 4 verifier model
az cognitiveservices account deployment create \
  --name $AOAI --resource-group $RG \
  --deployment-name gpt-4o \
  --model-name gpt-4o --model-version "2024-11-20" --model-format OpenAI \
  --sku-name GlobalStandard --sku-capacity 20
```

If a model version is rejected, list what your region offers:
`az cognitiveservices model list --location $LOC -o table | grep gpt-4o`

Grab endpoint + key:

```bash
export AZURE_OPENAI_ENDPOINT=$(az cognitiveservices account show -n $AOAI -g $RG --query properties.endpoint -o tsv)
export AZURE_OPENAI_API_KEY=$(az cognitiveservices account keys list -n $AOAI -g $RG --query key1 -o tsv)
```

## 3. Azure AI Search (Foundry IQ knowledge base) — Basic tier

```bash
az search service create \
  --name $SEARCH --resource-group $RG --location $LOC \
  --sku basic --partition-count 1 --replica-count 1

export AZURE_SEARCH_ENDPOINT=https://$SEARCH.search.windows.net
export AZURE_SEARCH_API_KEY=$(az search admin-key show --service-name $SEARCH -g $RG --query primaryKey -o tsv)
```

> Basic tier is ~$2.40/day. If budget is critical and your index stays under 50 MB / 3 indexes, `--sku free` works for the hackathon (one free service per subscription).

## 4. Storage account (Compliance Ledger)

```bash
az storage account create \
  --name $STORAGE --resource-group $RG --location $LOC \
  --sku Standard_LRS --kind StorageV2

export AZURE_STORAGE_CONNECTION_STRING=$(az storage account show-connection-string -n $STORAGE -g $RG -o tsv)

az storage container create --name compliance-ledger \
  --connection-string "$AZURE_STORAGE_CONNECTION_STRING"
```

## 5. Local configuration + knowledge base indexing

```bash
cat > .env.local <<EOF
AZURE_OPENAI_ENDPOINT=$AZURE_OPENAI_ENDPOINT
AZURE_OPENAI_API_KEY=$AZURE_OPENAI_API_KEY
AZURE_OPENAI_API_VERSION=2024-10-21
AZURE_OPENAI_DEPLOYMENT_MINI=gpt-4o-mini
AZURE_OPENAI_DEPLOYMENT_FULL=gpt-4o
AZURE_SEARCH_ENDPOINT=$AZURE_SEARCH_ENDPOINT
AZURE_SEARCH_API_KEY=$AZURE_SEARCH_API_KEY
AZURE_SEARCH_INDEX=governiq-iso42001
AZURE_STORAGE_CONNECTION_STRING=$AZURE_STORAGE_CONNECTION_STRING
AZURE_STORAGE_CONTAINER=compliance-ledger
EOF

npm install
npm run kb:chunk        # clause-level chunking (PRD §6)
npm run azure:index     # create the index
npm run azure:upload    # push chunks
npm run azure:smoke     # verify Search + OpenAI + Blob round-trip
```

**ISO standard text:** the repo ships only synthetic SOA/policy documents (copyright). After purchasing ISO/IEC 42001:2023, drop the PDF into `knowledge_base/` and run `npm run kb:ingest` — it auto-splits the PDF into clause-level markdown under `knowledge_base/iso/`. Spot-check the output, then re-run `kb:chunk` + `azure:upload`. Retrieval quality on clause citations improves substantially. The PDF and generated markdown are git-ignored and stay out of any repo or submission zip.

Verify locally before deploying:

```bash
npm test          # 143 tests
npm run dev       # http://localhost:3000 → run the DEMO-001 scenario
```

## 5b. Authentication setup

GovernIQ requires sign-in. Two methods, use either or both:

**Local username/password (quickest):** add to `.env.local` (and later to Web App settings):

```bash
NEXTAUTH_SECRET=$(openssl rand -base64 32)
NEXTAUTH_URL=http://localhost:3000          # in prod: https://$APP.azurewebsites.net
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<min 10 chars, letter + digit>
DEFAULT_DAILY_ASSESSMENT_LIMIT=10
```

The admin account is created automatically on first sign-in attempt while the user store is empty. Manage further users at **Settings → Users**.

**Microsoft login (Azure AD / Entra ID):**

```bash
# App registration with the NextAuth callback URL
az ad app create --display-name governiq \
  --web-redirect-uris "https://$APP.azurewebsites.net/api/auth/callback/azure-ad" \
                      "http://localhost:3000/api/auth/callback/azure-ad"

APP_ID=$(az ad app list --display-name governiq --query "[0].appId" -o tsv)
SECRET=$(az ad app credential reset --id $APP_ID --append --query password -o tsv)
TENANT=$(az account show --query tenantId -o tsv)

cat >> .env.local <<EOF
AZURE_AD_CLIENT_ID=$APP_ID
AZURE_AD_CLIENT_SECRET=$SECRET
AZURE_AD_TENANT_ID=$TENANT
ADMIN_EMAILS=you@yourcompany.com
EOF
```

Microsoft users auto-provision as `member` on first sign-in; emails listed in `ADMIN_EMAILS` (comma-separated) get `admin`. If the `AZURE_AD_*` variables are absent, the Microsoft button simply doesn't render — local login still works.

Known limitation: the login lockout counter (5 fails → 15 min) is per-instance memory; if you scale the Web App beyond one instance, lockout becomes per-instance too.

## 5c. Microsoft Foundry Agent Service backend (recommended for the hackathon)

To run the four reasoning agents on Foundry Agent Service — registered agents visible in the Foundry portal, grounded via the Azure AI Search tool inside each run — follow **FOUNDRY_AGENTS.md** (Foundry resource + project, model deployments, search connection, `npm run foundry:agents`, managed-identity setup for the Web App). Activate with `AGENT_BACKEND=foundry`; keep `AGENT_BACKEND=openai` as the demo-day fallback.

## 6. Deploy to Azure App Service (Web Apps)

```bash
# Linux plan, B1 (~$0.43/day; use F1 free tier for judging-only)
az appservice plan create --name $PLAN --resource-group $RG \
  --location $LOC --is-linux --sku B1

az webapp create --name $APP --resource-group $RG \
  --plan $PLAN --runtime "NODE:20-lts"

# App settings (environment)
az webapp config appsettings set --name $APP --resource-group $RG --settings \
  AZURE_OPENAI_ENDPOINT=$AZURE_OPENAI_ENDPOINT \
  AZURE_OPENAI_API_KEY=$AZURE_OPENAI_API_KEY \
  AZURE_OPENAI_API_VERSION=2024-10-21 \
  AZURE_OPENAI_DEPLOYMENT_MINI=gpt-4o-mini \
  AZURE_OPENAI_DEPLOYMENT_FULL=gpt-4o \
  AZURE_SEARCH_ENDPOINT=$AZURE_SEARCH_ENDPOINT \
  AZURE_SEARCH_API_KEY=$AZURE_SEARCH_API_KEY \
  AZURE_SEARCH_INDEX=governiq-iso42001 \
  AZURE_STORAGE_CONNECTION_STRING="$AZURE_STORAGE_CONNECTION_STRING" \
  AZURE_STORAGE_CONTAINER=compliance-ledger \
  NEXTAUTH_URL=https://$APP.azurewebsites.net \
  NEXTAUTH_SECRET="$(openssl rand -base64 32)" \
  ADMIN_USERNAME=admin \
  ADMIN_PASSWORD="<your admin password>" \
  DEFAULT_DAILY_ASSESSMENT_LIMIT=10 \
  AZURE_AD_CLIENT_ID="$APP_ID" \
  AZURE_AD_CLIENT_SECRET="$SECRET" \
  AZURE_AD_TENANT_ID="$TENANT" \
  ADMIN_EMAILS="you@yourcompany.com" \
  SCM_DO_BUILD_DURING_DEPLOYMENT=true \
  WEBSITE_NODE_DEFAULT_VERSION=~20

# Build + package + deploy (standalone output keeps the zip small)
npm run build
cp -r .next/static .next/standalone/.next/static
cp -r public .next/standalone/public 2>/dev/null || true
cd .next/standalone && zip -qr ../../deploy.zip . && cd ../..

az webapp deploy --name $APP --resource-group $RG \
  --src-path deploy.zip --type zip

# Standalone Next.js starts with server.js:
az webapp config set --name $APP --resource-group $RG \
  --startup-file "node server.js"

echo "Live at: https://$APP.azurewebsites.net"
```

Health check: `curl https://$APP.azurewebsites.net/api/health` → `{"status":"ok"}` once all settings are present.

## 7. Demo flow (PRD §9)

1. Open `/assess`, click demo scenario **DEMO-001** (hospital cafeteria) → Run. Expect: Critical tier, FAIL, A.6.2/A.8.4/A.5.1/A.9.2 gaps, generated artifacts, ledger entry.
2. Open `/ledger` — show the timestamped record.
3. Re-run after "remediation" (the contrast story): the ledger now holds both assessments — evidence the management system is *operational*.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `/api/health` → `degraded` | Listed env vars missing on the Web App — re-run step 6 settings block |
| 502 with `stage: "risk_classifier"` | Search index empty or unreachable — run `npm run azure:smoke` |
| OpenAI 429s | Raise `--sku-capacity` on the deployments or lower demo concurrency |
| OpenAI 401 | Key rotated — refresh `AZURE_OPENAI_API_KEY` app setting |
| Deployment model version error | `az cognitiveservices model list --location $LOC -o table` and pin an available version |
| Web App boots then dies | Startup file must be `node server.js` (standalone output) |
| Redirect loop on sign-in | `NEXTAUTH_URL` must exactly match the public URL (https, no trailing slash) |
| Microsoft button missing | One of the three `AZURE_AD_*` settings is absent |
| Microsoft sign-in AADSTS50011 | Redirect URI in the app registration must be `<app-url>/api/auth/callback/azure-ad` |
| Can't sign in at all | `/api/health` shows `auth` flags — set `ADMIN_USERNAME`/`ADMIN_PASSWORD` or the `AZURE_AD_*` trio |
| 429 on /api/assess | Daily quota hit — raise it in Settings → Users or `DEFAULT_DAILY_ASSESSMENT_LIMIT` |
| Config edits don't persist across restarts | `AZURE_STORAGE_CONNECTION_STRING` missing — without it config/users/usage are in-memory only |

## Cost estimate (3-day hackathon)

| Resource | Tier | ~Cost |
|---|---|---|
| Azure AI Search | Basic | ~$7.20 ($2.40/day) |
| App Service | B1 Linux | ~$1.30 (or F1 free) |
| Azure OpenAI | gpt-4o-mini + gpt-4o, ~200 assessments | ~$2–4 |
| Blob Storage | Standard LRS, KBs of JSON | <$0.10 |
| **Total** | | **~$11–13** |

## Teardown

```bash
az group delete --name $RG --yes --no-wait
```
