import { NextResponse } from "next/server";
import {
  getDemoScenarios,
  getOrganisation,
  getPortfolioSummary,
  getProducts
} from "@/lib/ontology";
import { getConfigService } from "@/lib/config/store";

export const dynamic = "force-dynamic";

export async function GET() {
  await getConfigService().ensureFresh();
  return NextResponse.json({
    organisation: getOrganisation(),
    products: getProducts(),
    summary: getPortfolioSummary(),
    demo_scenarios: getDemoScenarios()
  });
}
