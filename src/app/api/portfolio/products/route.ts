import { NextResponse } from "next/server";
import { getConfigService, ConfigValidationError } from "@/lib/config/store";
import { requireAdmin } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

/** POST /api/portfolio/products — add a new product (admin only). */
export async function POST(req: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be valid JSON" }, { status: 400 });
  }

  const name = body.name;
  const description = body.description;
  const category = body.category;

  if (typeof name !== "string" || name.trim().length < 2) {
    return NextResponse.json({ error: "name is required (min 2 chars)" }, { status: 422 });
  }
  if (typeof description !== "string" || description.trim().length < 5) {
    return NextResponse.json({ error: "description is required (min 5 chars)" }, { status: 422 });
  }
  if (typeof category !== "string" || category.trim().length < 2) {
    return NextResponse.json({ error: "category is required (min 2 chars)" }, { status: 422 });
  }

  try {
    const svc = getConfigService();
    await svc.ensureFresh();
    const current = svc.get().orgProfile;

    // Auto-assign next PROD-NNN id.
    const maxNum = current.products.reduce((max, p) => {
      const m = p.product_id.match(/^PROD-(\d+)$/);
      return m ? Math.max(max, parseInt(m[1], 10)) : max;
    }, 0);
    const product_id = `PROD-${String(maxNum + 1).padStart(3, "0")}`;

    const newProduct = {
      product_id,
      name: (name as string).trim(),
      description: (description as string).trim(),
      category: (category as string).trim(),
      ai_components: Array.isArray(body.ai_components) ? body.ai_components : [],
      data_types: Array.isArray(body.data_types) ? body.data_types : [],
      third_party_ai: typeof body.third_party_ai === "boolean" ? body.third_party_ai : false,
      third_party_vendors: Array.isArray(body.third_party_vendors) ? body.third_party_vendors : [],
      deployment_status: typeof body.deployment_status === "string" ? body.deployment_status : "Development",
      user_count: typeof body.user_count === "number" ? body.user_count : 0,
      compliance_status: {
        overall_score: 0,
        last_assessed: "Never",
        implemented_controls: [],
        partial_controls: [],
        gap_controls: [],
        critical_gaps: []
      }
    };

    const updatedProfile = {
      ...current,
      products: [...current.products, newProduct]
    };

    const meta = await svc.saveOrgProfile(updatedProfile, admin.user.email ?? admin.user.id);
    return NextResponse.json({ product: newProduct, meta }, { status: 201 });
  } catch (err) {
    if (err instanceof ConfigValidationError) {
      return NextResponse.json({ error: "Validation failed", details: err.errors }, { status: 422 });
    }
    return NextResponse.json(
      { error: `Failed to add product: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
