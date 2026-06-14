import { NextResponse } from "next/server";

export async function GET() {
  const required = [
    "AZURE_OPENAI_ENDPOINT",
    "AZURE_OPENAI_API_KEY",
    "AZURE_OPENAI_DEPLOYMENT_MINI",
    "AZURE_OPENAI_DEPLOYMENT_FULL",
    "AZURE_SEARCH_ENDPOINT",
    "AZURE_SEARCH_API_KEY",
    "AZURE_STORAGE_CONNECTION_STRING",
    "NEXTAUTH_SECRET"
  ];
  const missing = required.filter((k) => !process.env[k]);
  const warnings: string[] = [];
  const hasLocalAdmin = Boolean(
    process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD
  );
  const hasAzureAd = Boolean(
    process.env.AZURE_AD_CLIENT_ID &&
      process.env.AZURE_AD_CLIENT_SECRET &&
      process.env.AZURE_AD_TENANT_ID
  );
  if (!hasLocalAdmin && !hasAzureAd) {
    warnings.push(
      "No sign-in method configured: set ADMIN_USERNAME/ADMIN_PASSWORD or the AZURE_AD_* variables"
    );
  }
  return NextResponse.json({
    status: missing.length === 0 && warnings.length === 0 ? "ok" : "degraded",
    missing_configuration: missing,
    warnings,
    auth: { local_admin_bootstrap: hasLocalAdmin, azure_ad: hasAzureAd },
    version: "2.0.0"
  });
}
