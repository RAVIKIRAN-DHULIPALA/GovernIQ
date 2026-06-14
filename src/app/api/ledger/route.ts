import { NextResponse } from "next/server";
import { getAzureClients } from "@/lib/azure";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const records = await getAzureClients().ledger.list();
    return NextResponse.json({ records, count: records.length });
  } catch (err) {
    return NextResponse.json(
      { error: `Failed to read compliance ledger: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
