import { NextResponse } from "next/server";
import { getAzureClients } from "@/lib/azure";
import { requireAdmin } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } }
) {
  try {
    const record = await getAzureClients().ledger.get(params.id);
    if (!record) {
      return NextResponse.json(
        { error: `Assessment ${params.id} not found` },
        { status: 404 }
      );
    }
    return NextResponse.json(record);
  } catch (err) {
    return NextResponse.json(
      { error: `Failed to read ledger record: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: { id: string } }
) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;

  try {
    const deleted = await getAzureClients().ledger.delete(params.id);
    if (!deleted) {
      return NextResponse.json(
        { error: `Assessment ${params.id} not found` },
        { status: 404 }
      );
    }
    return NextResponse.json({ deleted: params.id });
  } catch (err) {
    return NextResponse.json(
      { error: `Failed to delete ledger record: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
