#!/usr/bin/env bash
# deploy.sh — Build Next.js standalone bundle and deploy directly to Azure App Service.
# Requires: az login + APP_NAME set (from provision-webapp.sh output).
#
# Usage:
#   APP_NAME=governiq-app-5795 bash scripts/deploy.sh
#
# Optional overrides:
#   RG=governiq-rg APP_NAME=my-app bash scripts/deploy.sh

set -euo pipefail

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; CYAN='\033[0;36m'; NC='\033[0m'
ok()   { echo -e "${GREEN}✓${NC} $*"; }
step() { echo; echo -e "${CYAN}━━${NC} $*"; }
warn() { echo -e "${YELLOW}⚠${NC}  $*"; }
fail() { echo -e "${RED}✗${NC} $*" >&2; exit 1; }

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_ROOT/.env.local"
DIST_DIR="$REPO_ROOT/.next/standalone"
ZIP_PATH="$REPO_ROOT/deploy.zip"

# ── config ─────────────────────────────────────────────────────────────────
RG="${RG:-governiq-rg}"
APP_NAME="${APP_NAME:-}"

[[ -z "$APP_NAME" ]] && fail "APP_NAME not set. Usage: APP_NAME=governiq-app-5795 bash scripts/deploy.sh"

echo
echo "  Deploying to:"
echo "    Azure App Service : $APP_NAME"
echo "    Resource group    : $RG"
echo

# ── prerequisites ──────────────────────────────────────────────────────────
step "1/5  Prerequisites"
command -v az   >/dev/null 2>&1 || fail "Azure CLI not found."
command -v node >/dev/null 2>&1 || fail "Node.js not found."
command -v npm  >/dev/null 2>&1 || fail "npm not found."
command -v zip  >/dev/null 2>&1 || fail "zip not found."
az account show >/dev/null 2>&1 || fail "Not logged in. Run: az login"

az webapp show --name "$APP_NAME" --resource-group "$RG" --output none 2>/dev/null \
    || fail "App Service '$APP_NAME' not found in resource group '$RG'. Run provision-webapp.sh first."
ok "Prerequisites OK — deploying to https://${APP_NAME}.azurewebsites.net"

# ── install deps ───────────────────────────────────────────────────────────
step "2/5  Install dependencies"
cd "$REPO_ROOT"
npm ci --cache /tmp/npm-cache-governiq 2>/dev/null || npm ci --cache /tmp/npm-cache-governiq
ok "npm ci done"

# ── build ──────────────────────────────────────────────────────────────────
step "3/5  Build (next build — standalone output)"

# Source .env.local for build-time env vars (next-auth needs them at build)
if [[ -f "$ENV_FILE" ]]; then
    set -o allexport
    # shellcheck disable=SC1090
    source <(grep -v '^[[:space:]]*#' "$ENV_FILE" | grep -v '^[[:space:]]*$' | grep '=')
    set +o allexport
    ok "Sourced .env.local for build"
else
    warn ".env.local not found — build may lack env vars"
fi

NODE_ENV=production npm run build
ok "Build complete"

# ── assemble standalone bundle ────────────────────────────────────────────
step "4/5  Assemble deployment package"
rm -rf "$DIST_DIR/public" "$DIST_DIR/.next/static"

cp -r "$REPO_ROOT/public"       "$DIST_DIR/public"
cp -r "$REPO_ROOT/.next/static" "$DIST_DIR/.next/static"
ok "Static assets copied into standalone bundle"

# Create zip (exclude source maps to keep size down)
rm -f "$ZIP_PATH"
(cd "$DIST_DIR" && zip -r "$ZIP_PATH" . -x "*.map" >/dev/null)
ZIP_SIZE=$(du -sh "$ZIP_PATH" | cut -f1)
ok "deploy.zip created ($ZIP_SIZE)"

# ── deploy ─────────────────────────────────────────────────────────────────
step "5/5  Deploying to Azure App Service"
warn "This may take 2-5 minutes on Free F1 …"

az webapp deploy \
    --name "$APP_NAME" \
    --resource-group "$RG" \
    --src-path "$ZIP_PATH" \
    --type zip \
    --async false \
    --output none

ok "Deployment complete"

# ── cleanup ────────────────────────────────────────────────────────────────
rm -f "$ZIP_PATH"

# ── done ───────────────────────────────────────────────────────────────────
echo
echo -e "${GREEN}══════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  GovernIQ deployed successfully.${NC}"
echo -e "${GREEN}══════════════════════════════════════════════════════${NC}"
echo
echo "  URL: https://${APP_NAME}.azurewebsites.net"
echo
echo "  Health check:"
echo "    curl https://${APP_NAME}.azurewebsites.net/api/health"
echo
echo "  Live logs:"
echo "    az webapp log tail --name $APP_NAME --resource-group $RG"
echo
