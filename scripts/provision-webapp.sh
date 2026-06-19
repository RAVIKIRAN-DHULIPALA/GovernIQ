#!/usr/bin/env bash
# provision-webapp.sh — GovernIQ Azure App Service (Free F1) setup.
# Assumes provision-all.sh already ran → .env.local already exists.
# Idempotent: re-running is safe; existing resources are reused.
#
# Usage:
#   az login
#   bash scripts/provision-webapp.sh
#
# Override via env:
#   APP_NAME=my-app GH_REPO=org/repo bash scripts/provision-webapp.sh

set -euo pipefail

# ── colours ────────────────────────────────────────────────────────────────
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()   { echo -e "${GREEN}✓${NC} $*"; }
step() { echo; echo -e "${CYAN}━━${NC} $*"; }
warn() { echo -e "${YELLOW}⚠${NC}  $*"; }
fail() { echo -e "${RED}✗${NC} $*" >&2; exit 1; }
exists() { "$@" --output none 2>/dev/null; }

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_ROOT/.env.local"

# ── prerequisites ──────────────────────────────────────────────────────────
step "Checking prerequisites"
command -v az >/dev/null 2>&1 || fail "Azure CLI not found. https://aka.ms/installazurecli"
az account show >/dev/null 2>&1 || fail "Not logged in. Run: az login"
[[ -f "$ENV_FILE" ]] || fail ".env.local not found. Run scripts/provision-all.sh first."

SUB=$(az account show --query id -o tsv)
TENANT=$(az account show --query tenantId -o tsv)
ok "Logged in — subscription $SUB"

# ── configurable names ─────────────────────────────────────────────────────
RAND=$(( RANDOM % 9000 + 1000 ))
RG="${RG:-governiq-rg}"
LOC="${LOC:-eastus}"
APP_NAME="${APP_NAME:-governiq-app-$RAND}"
PLAN_NAME="${PLAN_NAME:-${APP_NAME}-plan}"
SP_NAME="${SP_NAME:-governiq-github-actions}"
GH_REPO="${GH_REPO:-RAVIKIRAN-DHULIPALA/GovernIQ}"

echo
echo "  Resources:"
echo "    Resource group  : $RG  ($LOC)"
echo "    App Service Plan: $PLAN_NAME  [Free F1 — Linux]"
echo "    Web App         : $APP_NAME"
[[ -n "$GH_REPO" ]] && echo "    GitHub repo     : $GH_REPO"
echo

# ── 1. Resource group (must already exist from provision-all.sh) ───────────
step "1/5  Resource group"
if exists az group show --name "$RG"; then
    ok "$RG exists — reusing"
else
    az group create --name "$RG" --location "$LOC" --output none
    ok "$RG created in $LOC"
fi

# ── 2. App Service Plan (Free F1 Linux) ────────────────────────────────────
step "2/5  App Service Plan (Free F1 Linux)"
if exists az appservice plan show --name "$PLAN_NAME" --resource-group "$RG"; then
    ok "$PLAN_NAME already exists — reusing"
else
    az appservice plan create \
        --name "$PLAN_NAME" \
        --resource-group "$RG" \
        --location "$LOC" \
        --sku F1 \
        --is-linux \
        --output none
    ok "$PLAN_NAME created (Free F1)"
fi

# ── 3. Web App (Node.js 20-lts) ────────────────────────────────────────────
step "3/5  Web App (Node.js 22-lts)"
if exists az webapp show --name "$APP_NAME" --resource-group "$RG"; then
    ok "$APP_NAME already exists — reusing"
else
    az webapp create \
        --name "$APP_NAME" \
        --resource-group "$RG" \
        --plan "$PLAN_NAME" \
        --runtime "NODE|22-lts" \
        --output none
    ok "$APP_NAME created"
fi

# Startup command: Next.js standalone bundle entry point
az webapp config set \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --startup-file "node server.js" \
    --output none
ok "Startup command → node server.js"

# ── 4. App Settings from .env.local ────────────────────────────────────────
step "4/5  Pushing App Settings from .env.local"

APP_URL="https://${APP_NAME}.azurewebsites.net"

# Convert .env.local → JSON via Python (handles comments, blanks, special chars)
SETTINGS_JSON=$(python3 - <<PYEOF
import json, sys

d = {}
with open("$ENV_FILE") as f:
    for line in f:
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        if '=' not in line:
            continue
        k, v = line.split('=', 1)
        d[k.strip()] = v.strip()

# Web-app overrides
d['NODE_ENV']      = 'production'
d['WEBSITES_PORT'] = '3000'
d['NEXTAUTH_URL']  = '$APP_URL'

print(json.dumps(d))
PYEOF
)

az webapp config appsettings set \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --settings "$SETTINGS_JSON" \
    --output none

COUNT=$(python3 -c "import json,sys; print(len(json.loads('''$SETTINGS_JSON''')))" 2>/dev/null || echo "?")
ok "$COUNT app settings applied"
warn "NEXTAUTH_URL set to $APP_URL"

# ── 5. GitHub Actions Service Principal (OIDC) ─────────────────────────────
step "5/5  GitHub Actions Service Principal (OIDC)"

EXISTING_SP=$(az ad sp list --display-name "$SP_NAME" --query "[0].appId" -o tsv 2>/dev/null || true)

if [[ -n "$EXISTING_SP" ]]; then
    CLIENT_ID="$EXISTING_SP"
    ok "SP '$SP_NAME' already exists (appId: $CLIENT_ID) — reusing"
else
    CLIENT_ID=$(az ad sp create-for-rbac \
        --name "$SP_NAME" \
        --skip-assignment \
        --query appId -o tsv)
    ok "SP '$SP_NAME' created (appId: $CLIENT_ID)"
fi

# Least-privilege: Contributor on this Web App only
APP_RESOURCE_ID=$(az webapp show \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --query id -o tsv)

az role assignment create \
    --assignee "$CLIENT_ID" \
    --role Contributor \
    --scope "$APP_RESOURCE_ID" \
    --output none 2>/dev/null \
    && ok "Contributor role on $APP_NAME granted" \
    || ok "Role already assigned"

# Federated credential (OIDC — no stored client secret)
APP_OBJECT_ID=$(az ad app list \
    --app-id "$CLIENT_ID" \
    --query "[0].id" -o tsv)

SUBJECT="repo:${GH_REPO}:ref:refs/heads/main"

EXISTING_CRED=$(az rest \
    --method GET \
    --url "https://graph.microsoft.com/v1.0/applications/${APP_OBJECT_ID}/federatedIdentityCredentials" \
    --query "value[?name=='github-main'].id" -o tsv 2>/dev/null || true)

if [[ -n "$EXISTING_CRED" ]]; then
    ok "Federated credential 'github-main' already exists — reusing"
else
    az rest \
        --method POST \
        --url "https://graph.microsoft.com/v1.0/applications/${APP_OBJECT_ID}/federatedIdentityCredentials" \
        --body "{
          \"name\": \"github-main\",
          \"issuer\": \"https://token.actions.githubusercontent.com\",
          \"subject\": \"${SUBJECT}\",
          \"audiences\": [\"api://AzureADApplication\"]
        }" \
        --output none
    ok "Federated credential 'github-main' created (subject: $SUBJECT)"
    [[ -z "$GH_REPO" ]] && warn "GH_REPO not set — update the subject in Azure AD once you know your repo." || true
fi

# ── Done ───────────────────────────────────────────────────────────────────
echo
echo -e "${GREEN}══════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  GovernIQ App Service provisioned (Free F1).${NC}"
echo -e "${GREEN}══════════════════════════════════════════════════════${NC}"
echo
echo "  App URL: $APP_URL"
echo
echo "  ── Add these to GitHub (Settings → Secrets and variables → Actions) ──"
echo
echo "  SECRETS:"
echo "    AZURE_CLIENT_ID       = $CLIENT_ID"
echo "    AZURE_TENANT_ID       = $TENANT"
echo "    AZURE_SUBSCRIPTION_ID = $SUB"
echo "    NEXTAUTH_SECRET       = (already in App Settings from .env.local)"
echo "    NEXTAUTH_URL          = $APP_URL"
echo "    AZURE_AD_CLIENT_ID    = (your Azure AD OAuth app client ID)"
echo "    AZURE_AD_CLIENT_SECRET= (your Azure AD OAuth app client secret)"
echo "    AZURE_AD_TENANT_ID    = $TENANT"
echo
echo "  VARIABLES:"
echo "    AZURE_APP_NAME        = $APP_NAME"
echo
echo -e "${YELLOW}  ⚠  Free F1 limits:${NC}"
echo "       • 60 CPU-minutes/day"
echo "       • No Always On (app sleeps after 20 min idle)"
echo "       • 1 GB storage, shared compute"
echo "       Upgrade to B1+ for production workloads."
echo
echo "  Next:"
echo "    Push to main → GitHub Actions builds + deploys automatically."
echo "    Manual trigger: gh workflow run azure-deploy.yml"
echo
echo "  Teardown:"
echo "    az group delete --name $RG --yes --no-wait"
echo
