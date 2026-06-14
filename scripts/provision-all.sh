#!/usr/bin/env bash
# provision-all.sh — GovernIQ full Azure + Foundry setup, single command.
# Idempotent: re-running is safe; existing resources are reused.
#
# Usage:
#   cd governiq-app
#   az login
#   bash scripts/provision-all.sh
#
# Override any variable via env:
#   RG=my-rg LOC=westus2 bash scripts/provision-all.sh

set -euo pipefail

# ── colours ────────────────────────────────────────────────────────────────
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()   { echo -e "${GREEN}✓${NC} $*"; }
step() { echo; echo -e "${CYAN}━━${NC} $*"; }
warn() { echo -e "${YELLOW}⚠${NC}  $*"; }
fail() { echo -e "${RED}✗${NC} $*" >&2; exit 1; }

# Returns 0 if the az command exits 0, 1 otherwise (stderr shown on failure).
exists() { "$@" --output none 2>/dev/null; }

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_ROOT/.env.local"

# ── prerequisites ──────────────────────────────────────────────────────────
step "Checking prerequisites"
command -v az      >/dev/null 2>&1 || fail "Azure CLI not found. https://aka.ms/installazurecli"
command -v node    >/dev/null 2>&1 || fail "Node.js not found."
command -v npm     >/dev/null 2>&1 || fail "npm not found."
command -v openssl >/dev/null 2>&1 || fail "openssl not found."
az account show >/dev/null 2>&1    || fail "Not logged in. Run: az login"

SUB=$(az account show --query id -o tsv)
CALLER=$(az ad signed-in-user show --query id -o tsv)
ok "Logged in — subscription $SUB"

# ── configurable names (override via env) ──────────────────────────────────
RAND=$(( RANDOM % 9000 + 1000 ))
RG="${RG:-governiq-rg}"
LOC="${LOC:-eastus}"
FOUNDRY="${FOUNDRY:-governiq-foundry-$RAND}"
PROJECT="${PROJECT:-governiq}"
SEARCH="${SEARCH:-governiq-search-$RAND}"
STORAGE="${STORAGE:-governiqstor$RAND}"
SEARCH_INDEX="${SEARCH_INDEX:-governiq-iso42001}"
FOUNDRY_MODEL_MINI="${FOUNDRY_MODEL_MINI:-gpt-4o-mini}"
FOUNDRY_MODEL_FULL="${FOUNDRY_MODEL_FULL:-gpt-4o}"
ADMIN_USERNAME="${ADMIN_USERNAME:-admin}"
NEXTAUTH_URL="${NEXTAUTH_URL:-http://localhost:3000}"

# If existing .env.local already names the resources, reuse those exact names.
if [[ -f "$ENV_FILE" ]]; then
    _foundry=$(grep -m1 '^AZURE_FOUNDRY_PROJECT_ENDPOINT=' "$ENV_FILE" \
        | sed 's|.*https://||; s|\.services\.ai.*||' || true)
    [[ -n "$_foundry" ]] && FOUNDRY="$_foundry" \
        && warn "Re-using Foundry resource from .env.local: $FOUNDRY"

    _search=$(grep -m1 '^AZURE_SEARCH_ENDPOINT=' "$ENV_FILE" \
        | sed 's|.*https://||; s|\.search\.windows\.net.*||' || true)
    [[ -n "$_search" ]] && SEARCH="$_search" \
        && warn "Re-using Search service from .env.local: $SEARCH"

    _storage=$(grep -m1 '^AZURE_STORAGE_CONNECTION_STRING=' "$ENV_FILE" \
        | sed 's|.*AccountName=||; s|;.*||' || true)
    [[ -n "$_storage" ]] && STORAGE="$_storage" \
        && warn "Re-using Storage account from .env.local: $STORAGE"
fi

# Admin password
if [[ -z "${ADMIN_PASSWORD:-}" ]]; then
    echo
    echo "  Set a GovernIQ admin password (≥10 chars, ≥1 letter, ≥1 digit):"
    read -rsp "  ADMIN_PASSWORD: " ADMIN_PASSWORD
    echo
    [[ ${#ADMIN_PASSWORD} -ge 10 ]]    || fail "Password too short (min 10 chars)."
    [[ "$ADMIN_PASSWORD" =~ [a-zA-Z] ]] || fail "Password must contain a letter."
    [[ "$ADMIN_PASSWORD" =~ [0-9] ]]    || fail "Password must contain a digit."
fi

echo
echo "  Resources:"
echo "    Resource group : $RG  ($LOC)"
echo "    Foundry        : $FOUNDRY  (project: $PROJECT)"
echo "    AI Search      : $SEARCH"
echo "    Storage        : $STORAGE"
echo

# ── 1. Resource group ──────────────────────────────────────────────────────
step "1/9  Resource group"
if exists az group show --name "$RG"; then
    RG_LOC=$(az group show --name "$RG" --query location -o tsv)
    ok "$RG already exists in $RG_LOC — reusing (resources will be placed in $LOC)"
else
    az group create --name "$RG" --location "$LOC" --output none
    ok "$RG created in $LOC"
fi

# ── 2. Foundry AIServices resource ────────────────────────────────────────
step "2/9  Foundry AIServices resource"
if exists az cognitiveservices account show --name "$FOUNDRY" --resource-group "$RG"; then
    ok "$FOUNDRY already exists — reusing"
else
    az cognitiveservices account create \
        --name "$FOUNDRY" --resource-group "$RG" --location "$LOC" \
        --kind AIServices --sku S0 --custom-domain "$FOUNDRY" \
        --output none
    ok "Created $FOUNDRY"
fi

# ── 3. Foundry project ────────────────────────────────────────────────────
step "3/9  Foundry project"
if exists az cognitiveservices account project show \
        --name "$FOUNDRY" --resource-group "$RG" --project-name "$PROJECT"; then
    ok "Project $PROJECT already exists — reusing"
else
    az cognitiveservices account project create \
        --name "$FOUNDRY" --resource-group "$RG" --project-name "$PROJECT" \
        --location "$LOC" \
        --output none
    ok "Created project $PROJECT"
fi

# Grant data-plane role (role assignment create is naturally idempotent via ||)
az role assignment create \
    --assignee "$CALLER" \
    --role "Azure AI User" \
    --scope "/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.CognitiveServices/accounts/$FOUNDRY" \
    --output none 2>/dev/null \
    && ok "Azure AI User role assigned" \
    || ok "Azure AI User role already assigned"

# ── 4. Model deployments ──────────────────────────────────────────────────
step "4/9  Model deployments"
for spec in \
    "${FOUNDRY_MODEL_MINI}:${FOUNDRY_MODEL_MINI}:2024-07-18:50" \
    "${FOUNDRY_MODEL_FULL}:${FOUNDRY_MODEL_FULL}:2024-11-20:20"; do
    IFS=: read -r deploy_name model_name model_ver capacity <<< "$spec"
    if exists az cognitiveservices account deployment show \
            --name "$FOUNDRY" --resource-group "$RG" \
            --deployment-name "$deploy_name"; then
        ok "$deploy_name already deployed — reusing"
    else
        az cognitiveservices account deployment create \
            --name "$FOUNDRY" --resource-group "$RG" \
            --deployment-name "$deploy_name" \
            --model-name "$model_name" --model-version "$model_ver" \
            --model-format OpenAI \
            --sku-name GlobalStandard --sku-capacity "$capacity" \
            --output none
        ok "$deploy_name deployed"
    fi
done

# ── 5. Azure AI Search ────────────────────────────────────────────────────
step "5/9  Azure AI Search"
if exists az search service show --name "$SEARCH" --resource-group "$RG"; then
    ok "$SEARCH already exists — reusing"
else
    az search service create \
        --name "$SEARCH" --resource-group "$RG" --location "$LOC" \
        --sku basic --partition-count 1 --replica-count 1 \
        --output none
    ok "Created $SEARCH"
fi

# ── 6. Storage account + container ───────────────────────────────────────
step "6/9  Storage account"
if exists az storage account show --name "$STORAGE" --resource-group "$RG"; then
    ok "$STORAGE already exists — reusing"
else
    az storage account create \
        --name "$STORAGE" --resource-group "$RG" --location "$LOC" \
        --sku Standard_LRS --kind StorageV2 \
        --output none
    ok "Created $STORAGE"
fi

STORAGE_CONN=$(az storage account show-connection-string -n "$STORAGE" -g "$RG" -o tsv)
az storage container create --name compliance-ledger \
    --connection-string "$STORAGE_CONN" --output none 2>/dev/null \
    && ok "Container compliance-ledger ready" \
    || ok "Container already exists"

# ── 7. Retrieve endpoints + keys → write .env.local ──────────────────────
step "7/9  Writing .env.local"

OPENAI_ENDPOINT="https://${FOUNDRY}.openai.azure.com/"
OPENAI_API_KEY=$(az cognitiveservices account keys list \
    -n "$FOUNDRY" -g "$RG" --query key1 -o tsv)
SEARCH_ENDPOINT="https://${SEARCH}.search.windows.net"
SEARCH_API_KEY=$(az search admin-key show \
    --service-name "$SEARCH" -g "$RG" --query primaryKey -o tsv)
FOUNDRY_PROJECT_ENDPOINT="https://${FOUNDRY}.services.ai.azure.com/api/projects/${PROJECT}"
NEXTAUTH_SECRET=$(openssl rand -base64 32)

[[ -f "$ENV_FILE" ]] && cp "$ENV_FILE" "${ENV_FILE}.bak" \
    && warn "Backed up .env.local → .env.local.bak"

cat > "$ENV_FILE" <<EOF
# ── Azure OpenAI / Foundry models ─────────────────────────────────────────
AZURE_OPENAI_ENDPOINT=${OPENAI_ENDPOINT}
AZURE_OPENAI_API_KEY=${OPENAI_API_KEY}
AZURE_OPENAI_API_VERSION=2024-10-21
AZURE_OPENAI_DEPLOYMENT_MINI=${FOUNDRY_MODEL_MINI}
AZURE_OPENAI_DEPLOYMENT_FULL=${FOUNDRY_MODEL_FULL}

# ── Azure AI Search (Foundry IQ knowledge base) ───────────────────────────
AZURE_SEARCH_ENDPOINT=${SEARCH_ENDPOINT}
AZURE_SEARCH_API_KEY=${SEARCH_API_KEY}
AZURE_SEARCH_INDEX=${SEARCH_INDEX}

# ── Azure Blob Storage (compliance ledger) ────────────────────────────────
AZURE_STORAGE_CONNECTION_STRING=${STORAGE_CONN}
AZURE_STORAGE_CONTAINER=compliance-ledger

# ── Foundry Agent Service ─────────────────────────────────────────────────
AGENT_BACKEND=foundry
AZURE_FOUNDRY_PROJECT_ENDPOINT=${FOUNDRY_PROJECT_ENDPOINT}
FOUNDRY_AGENT_PREFIX=governiq
FOUNDRY_MODEL_MINI=${FOUNDRY_MODEL_MINI}
FOUNDRY_MODEL_FULL=${FOUNDRY_MODEL_FULL}
AZURE_FOUNDRY_SEARCH_CONNECTION=governiq-search
FOUNDRY_SEARCH_QUERY_TYPE=simple

# ── Auth ──────────────────────────────────────────────────────────────────
NEXTAUTH_SECRET=${NEXTAUTH_SECRET}
NEXTAUTH_URL=${NEXTAUTH_URL}
ADMIN_USERNAME=${ADMIN_USERNAME}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
DEFAULT_DAILY_ASSESSMENT_LIMIT=10
EOF

ok ".env.local written"

# ── 8. Knowledge base: chunk → index → upload ────────────────────────────
step "8/9  Knowledge base"
cd "$REPO_ROOT"

if [[ ! -d node_modules ]]; then
    npm install --cache /tmp/npm-cache-governiq 2>/dev/null \
        || npm install --cache /tmp/npm-cache-governiq
    ok "npm install done"
fi

ok "Chunking documents …"
npm run kb:chunk --silent

ok "Creating search index …"
npm run azure:index --silent

ok "Uploading chunks …"
npm run azure:upload --silent

# ── 9. Search connection + Foundry agents ─────────────────────────────────
step "9/9  Foundry: search connection + agent registration"

# az cognitiveservices account project connection create has a bug with authType parsing;
# use the ARM REST API directly instead.
CONNECTION_URL="https://management.azure.com/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.CognitiveServices/accounts/$FOUNDRY/projects/$PROJECT/connections/governiq-search?api-version=2025-04-01-preview"

if az rest --method GET --url "$CONNECTION_URL" --output none 2>/dev/null; then
    ok "Search connection 'governiq-search' already exists — reusing"
else
    az rest \
        --method PUT \
        --url "$CONNECTION_URL" \
        --body "{\"properties\":{\"category\":\"CognitiveSearch\",\"target\":\"${SEARCH_ENDPOINT}\",\"authType\":\"ApiKey\",\"credentials\":{\"key\":\"${SEARCH_API_KEY}\"}}}" \
        --output none
    ok "Search connection 'governiq-search' created"
    # Wait for the data plane to propagate before agent registration reads it.
    echo "  Waiting 15s for connection to propagate …"
    sleep 15
fi

ok "Registering four Foundry agents …"
npm run foundry:agents

# ── Done ──────────────────────────────────────────────────────────────────
echo
echo -e "${GREEN}══════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  GovernIQ fully provisioned.${NC}"
echo -e "${GREEN}══════════════════════════════════════════════════════${NC}"
echo
echo "  Next steps:"
echo "    npm run dev          # http://localhost:3000"
echo "    npm run azure:smoke  # verify all three Azure bindings"
echo
echo "  Foundry portal: https://ai.azure.com → your project → Agents"
echo "  Four registered: governiq-risk-classifier, governiq-gap-analyzer,"
echo "    governiq-evidence-drafter, governiq-readiness-scorer"
echo
echo "  Teardown:"
echo "    az group delete --name $RG --yes --no-wait"
echo
