import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/guard";
import { getIngestService } from "@/lib/kb/azureBindings";
import { IngestError } from "@/lib/kb/ingestService";

export const dynamic = "force-dynamic";

/** Delete a document and all its index chunks (admin only). */
export async function DELETE(
  _req: Request,
  { params }: { params: { name: string } }
) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    const result = await getIngestService().remove(
      decodeURIComponent(params.name)
    );
    return NextResponse.json({
      message: `Document removed (${result.chunks_removed} chunks deleted from index)`
    });
  } catch (err) {
    if (err instanceof IngestError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: `Delete failed: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
