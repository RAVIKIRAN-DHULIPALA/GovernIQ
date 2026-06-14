import { NextResponse } from "next/server";
import {
  getControlCatalogue,
  getRiskTiers,
  getScoringThresholds
} from "@/lib/ontology";
import { getConfigService } from "@/lib/config/store";

export const dynamic = "force-dynamic";

export async function GET() {
  await getConfigService().ensureFresh();
  return NextResponse.json({
    control_catalogue: getControlCatalogue(),
    risk_tiers: getRiskTiers(),
    scoring_thresholds: getScoringThresholds()
  });
}
