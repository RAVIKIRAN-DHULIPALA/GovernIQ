import { NextResponse } from "next/server";
import { getConfigService, ConfigValidationError } from "@/lib/config/store";
import { requireAdmin } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

/** DELETE /api/portfolio/products/[id] — remove a product (admin only). */
export async function DELETE(
  _req: Request,
  { params }: { params: { id: string } }
) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;

  const productId = params.id;
  if (!/^PROD-\d{3}$/.test(productId)) {
    return NextResponse.json(
      { error: `Invalid product id format: ${productId}` },
      { status: 400 }
    );
  }

  try {
    const svc = getConfigService();
    await svc.ensureFresh();
    const current = svc.get().orgProfile;

    const exists = current.products.some((p) => p.product_id === productId);
    if (!exists) {
      return NextResponse.json(
        { error: `Product ${productId} not found` },
        { status: 404 }
      );
    }

    if (current.products.length === 1) {
      return NextResponse.json(
        { error: "Cannot delete the last product — portfolio must have at least one" },
        { status: 422 }
      );
    }

    const updatedProfile = {
      ...current,
      products: current.products.filter((p) => p.product_id !== productId),
      // Remove any demo scenarios referencing the deleted product.
      demo_scenarios: current.demo_scenarios.filter((s) => s.product !== productId)
    };

    const meta = await svc.saveOrgProfile(updatedProfile, admin.user.email ?? admin.user.id);
    return NextResponse.json({ deleted: productId, meta });
  } catch (err) {
    if (err instanceof ConfigValidationError) {
      return NextResponse.json({ error: "Validation failed", details: err.errors }, { status: 422 });
    }
    return NextResponse.json(
      { error: `Failed to delete product: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
