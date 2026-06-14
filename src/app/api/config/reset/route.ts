import { NextResponse } from "next/server";
import { getConfigService } from "@/lib/config/store";
import { requireAdmin } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export async function POST() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    await getConfigService().resetToSeed(admin.user.email ?? admin.user.id);
    return NextResponse.json({ message: "Configuration reset to shipped seed data" });
  } catch (err) {
    return NextResponse.json(
      { error: `Reset failed: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
