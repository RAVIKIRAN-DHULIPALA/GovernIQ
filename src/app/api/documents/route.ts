import { NextResponse } from "next/server";
import { requireAdmin, requireUser } from "@/lib/auth/guard";
import { getIngestService } from "@/lib/kb/azureBindings";
import { IngestError } from "@/lib/kb/ingestService";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** List knowledge base documents (any authenticated user). */
export async function GET() {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  try {
    const documents = await getIngestService().list();
    return NextResponse.json({ documents });
  } catch (err) {
    return NextResponse.json(
      { error: `Failed to list documents: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}

/**
 * Upload + ingest a document (admin only).
 * Accepts multipart/form-data with fields:
 *   file       — the document (.md, .txt, .pdf)
 *   overwrite  — "true" to replace an existing document of the same name
 */
export async function POST(req: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data with a 'file' field" },
      { status: 400 }
    );
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Missing 'file' field in form data" },
      { status: 400 }
    );
  }
  const overwrite = String(form.get("overwrite") ?? "false") === "true";

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const info = await getIngestService().ingest({
      name: file.name,
      bytes,
      contentType: file.type || undefined,
      uploadedBy: admin.user.email ?? admin.user.id,
      overwrite
    });
    return NextResponse.json({ document: info }, { status: 201 });
  } catch (err) {
    if (err instanceof IngestError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: `Ingestion failed: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
