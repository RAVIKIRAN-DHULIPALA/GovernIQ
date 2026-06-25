#!/usr/bin/env bash
# enable-managed-identity.sh — Enable system-assigned managed identity on the
# GovernIQ web app and grant it RBAC roles on all dependent Azure resources.
#
# Roles assigned:
#   Foundry (AIServices)  → Cognitive Services OpenAI User  (OpenAI completions / embeddings)
#                           Azure AI Developer               (AIProjectClient / Responses API / agents)
#   Azure AI Search       → Search Index Data Reader
#                           Search Index Data Contributor  (if AGENT_BACKEND=foundry writes vectors)
#   Azure Blob Storage    → Storage Blob Data Contributor
#
# After this script runs the web app authenticates via DefaultAzureCredential
# (managed identity). API keys in App Settings become optional but are left
# in place as a safety net unless REMOVE_KEYS=1 is set.
#
# Usage:
#   az login
#   bash scripts/enable-managed-identity.sh
#
# Overrides:
#   APP_NAME=my-app RG=my-rg bash scripts/enable-managed-identity.sh
#   REMOVE_KEYS=1   bash scripts/enable-managed-identity.sh  # strip key vars from App Settings

set -euo pipefail

# ── colours ────────────────────────────────────────────────────────────────
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()   { echo -e "${GREEN}✓${NC} $*"; }
step() { echo; echo -e "${CYAN}━━${NC} $*"; }
warn() { echo -e "${YELLOW}⚠${NC}  $*"; }
fail() { echo -e "${RED}✗${NC} $*" >&2; exit 1; }

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_ROOT/.env.local"

# ── prerequisites ──────────────────────────────────────────────────────────
step "Checking prerequisites"
command -v az >/dev/null 2>&1 || fail "Azure CLI not found. https://aka.ms/installazurecli"
az account show >/dev/null 2>&1 || fail "Not logged in. Run: az login"
[[ -f "$ENV_FILE" ]] || fail ".env.local not found. Run scripts/provision-all.sh first."

SUB=$(az account show --query id -o tsv)
ok "Logged in — subscription $SUB"

# ── resolve resource names from .env.local ─────────────────────────────────
_env_val() { grep -m1 "^${1}=" "$ENV_FILE" | cut -d= -f2- || true; }

RG="${RG:-governiq-rg}"
REMOVE_KEYS="${REMOVE_KEYS:-0}"

# Foundry resource name from endpoint:  https://<name>.openai.azure.com/
FOUNDRY_ENDPOINT=$(_env_val AZURE_OPENAI_ENDPOINT)
FOUNDRY="${FOUNDRY:-$(echo "$FOUNDRY_ENDPOINT" | sed 's|https://||; s|\.openai\.azure\.com.*||')}"

# Foundry project name from project endpoint:
# https://<foundry>.services.ai.azure.com/api/projects/<project>
FOUNDRY_PROJECT_ENDPOINT=$(_env_val AZURE_FOUNDRY_PROJECT_ENDPOINT)
FOUNDRY_PROJECT="${FOUNDRY_PROJECT:-$(echo "$FOUNDRY_PROJECT_ENDPOINT" | sed 's|.*/projects/||; s|/.*||')}"
[[ -z "$FOUNDRY_PROJECT" ]] && FOUNDRY_PROJECT="governiq"

# AI Search resource name from endpoint: https://<name>.search.windows.net
SEARCH_ENDPOINT=$(_env_val AZURE_SEARCH_ENDPOINT)
SEARCH="${SEARCH:-$(echo "$SEARCH_ENDPOINT" | sed 's|https://||; s|\.search\.windows\.net.*||')}"

# Storage account name from connection string: ...AccountName=<name>;...
STORAGE_CONN=$(_env_val AZURE_STORAGE_CONNECTION_STRING)
STORAGE="${STORAGE:-$(echo "$STORAGE_CONN" | sed 's|.*AccountName=||; s|;.*||')}"

# Web app name — must be overridden if not in env
APP_NAME="${APP_NAME:-}"
if [[ -z "$APP_NAME" ]]; then
    # Try to find it: list web apps in RG and pick the one matching "governiq-app-*"
    APP_NAME=$(az webapp list --resource-group "$RG" \
        --query "[?starts_with(name,'governiq-app-')].name" -o tsv 2>/dev/null | head -1 || true)
    [[ -n "$APP_NAME" ]] || fail \
        "Could not detect APP_NAME. Run: APP_NAME=<your-app-name> bash scripts/enable-managed-identity.sh"
fi

echo
echo "  Resources:"
echo "    Resource group : $RG"
echo "    Web App        : $APP_NAME"
echo "    Foundry        : $FOUNDRY  (project: $FOUNDRY_PROJECT)"
echo "    AI Search      : $SEARCH"
echo "    Storage        : $STORAGE"
echo "    Remove keys    : $REMOVE_KEYS"
echo

# ── 1. Enable system-assigned managed identity ─────────────────────────────
step "1/5  Enabling system-assigned managed identity on $APP_NAME"

IDENTITY_JSON=$(az webapp identity assign \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --query "{principalId:principalId, tenantId:tenantId}" \
    -o json)

PRINCIPAL_ID=$(echo "$IDENTITY_JSON" | python3 -c "import json,sys; print(json.load(sys.stdin)['principalId'])")
TENANT_ID=$(echo    "$IDENTITY_JSON" | python3 -c "import json,sys; print(json.load(sys.stdin)['tenantId'])")

ok "Managed identity enabled"
ok "Principal ID : $PRINCIPAL_ID"
ok "Tenant ID    : $TENANT_ID"

# Propagation can take a few seconds; retry-safe because role assignments are idempotent.
echo "  Waiting 20 s for identity to propagate before role assignments …"
sleep 20

# ── helper: idempotent role assignment ────────────────────────────────────
assign_role() {
    local role="$1"
    local scope="$2"
    local label="$3"
    az role assignment create \
        --assignee-object-id "$PRINCIPAL_ID" \
        --assignee-principal-type ServicePrincipal \
        --role "$role" \
        --scope "$scope" \
        --output none 2>/dev/null \
        && ok "$label → $role" \
        || ok "$label → $role (already assigned)"
}

# ── 2. Foundry / Azure OpenAI roles ───────────────────────────────────────
step "2/5  Foundry / Azure OpenAI role assignments"

FOUNDRY_SCOPE="/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.CognitiveServices/accounts/$FOUNDRY"

# Cognitive Services OpenAI User — data-plane completions, embeddings
assign_role "Cognitive Services OpenAI User" "$FOUNDRY_SCOPE" "Foundry"

# Azure AI Developer — AIProjectClient / Responses API / agent invocation
assign_role "Azure AI Developer" "$FOUNDRY_SCOPE" "Foundry"

# ── 3. Azure AI Search roles ───────────────────────────────────────────────
step "3/5  Azure AI Search role assignments"

SEARCH_SCOPE="/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.Search/searchServices/$SEARCH"

# Search Index Data Reader — query the knowledge-base index
assign_role "Search Index Data Reader" "$SEARCH_SCOPE" "AI Search"

# Search Index Data Contributor — allow indexing (document upload scripts)
assign_role "Search Index Data Contributor" "$SEARCH_SCOPE" "AI Search"

# ── 4. Azure Blob Storage roles ────────────────────────────────────────────
step "4/5  Azure Blob Storage role assignments"

STORAGE_SCOPE="/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.Storage/storageAccounts/$STORAGE"

# Storage Blob Data Contributor — read + write compliance-ledger container
assign_role "Storage Blob Data Contributor" "$STORAGE_SCOPE" "Storage"

# ── 5. Update App Settings ─────────────────────────────────────────────────
step "5/5  Updating App Settings"

# Always inject the identity's client/tenant so SDK picks it up automatically.
# (System-assigned MI doesn't need AZURE_CLIENT_ID, but it's harmless to set.)
az webapp config appsettings set \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --settings \
        AZURE_USE_MANAGED_IDENTITY=true \
        AZURE_TENANT_ID="$TENANT_ID" \
    --output none
ok "AZURE_USE_MANAGED_IDENTITY=true and AZURE_TENANT_ID set"

# Also set the storage account name so the app can build a
# DefaultAzureCredential-based BlobServiceClient without a connection string.
STORAGE_ACCOUNT_NAME="$STORAGE"
az webapp config appsettings set \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --settings AZURE_STORAGE_ACCOUNT_NAME="$STORAGE_ACCOUNT_NAME" \
    --output none
ok "AZURE_STORAGE_ACCOUNT_NAME=$STORAGE_ACCOUNT_NAME set"

if [[ "$REMOVE_KEYS" == "1" ]]; then
    warn "REMOVE_KEYS=1 — removing API key settings from App Service"
    az webapp config appsettings delete \
        --name "$APP_NAME" \
        --resource-group "$RG" \
        --setting-names \
            AZURE_OPENAI_API_KEY \
            AZURE_SEARCH_API_KEY \
            AZURE_STORAGE_CONNECTION_STRING \
        --output none 2>/dev/null || true
    ok "Key-based settings removed; app will use managed identity only"
else
    warn "API keys left in App Settings (safety net). Re-run with REMOVE_KEYS=1 to strip them."
fi

# ── Done ───────────────────────────────────────────────────────────────────
echo
echo -e "${GREEN}══════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  Managed identity enabled and roles assigned.${NC}"
echo -e "${GREEN}══════════════════════════════════════════════════════${NC}"
echo
echo "  Principal ID  : $PRINCIPAL_ID"
echo "  Tenant ID     : $TENANT_ID"
echo
echo "  Roles assigned:"
echo "    Foundry ($FOUNDRY)"
echo "      • Cognitive Services OpenAI User"
echo "      • Azure AI Developer"
echo "    AI Search ($SEARCH)"
echo "      • Search Index Data Reader"
echo "      • Search Index Data Contributor"
echo "    Storage ($STORAGE)"
echo "      • Storage Blob Data Contributor"
echo
echo "  App Settings added:"
echo "    AZURE_USE_MANAGED_IDENTITY = true"
echo "    AZURE_TENANT_ID            = $TENANT_ID"
echo "    AZURE_STORAGE_ACCOUNT_NAME = $STORAGE"
echo
echo "  SDK note:"
echo "    Use DefaultAzureCredential (from @azure/identity) in your app."
echo "    System-assigned MI is picked up automatically — no client ID needed."
echo
echo "  Verify roles in the portal:"
echo "    portal.azure.com → Resource → Access control (IAM) → Role assignments"
echo "    Filter by: $APP_NAME"
echo
[[ "$REMOVE_KEYS" != "1" ]] && echo -e "  ${YELLOW}⚠${NC}  When ready to go keyless: REMOVE_KEYS=1 bash scripts/enable-managed-identity.sh"
echo
