import { NextResponse } from "next/server";
import { getConfigService, ConfigValidationError } from "@/lib/config/store";
import { requireAdmin, requireUser } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await requireUser();
  if (!user.ok) return user.response;
  const svc = getConfigService();
  await svc.ensureFresh();
  const { ontology, ontologyMeta } = svc.get();
  return NextResponse.json({ meta: ontologyMeta, config: ontology });
}

export async function PUT(req: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be valid JSON" }, { status: 400 });
  }
  try {
    const svc = getConfigService();
    await svc.ensureFresh();
    const meta = await svc.saveOntology(body, admin.user.email ?? admin.user.id);
    return NextResponse.json({ meta, message: "Ontology updated" });
  } catch (err) {
    if (err instanceof ConfigValidationError) {
      return NextResponse.json(
        { error: "Validation failed", details: err.errors },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { error: `Failed to save ontology: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
