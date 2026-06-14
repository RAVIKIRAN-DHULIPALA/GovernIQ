import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/guard";
import { getUserStore, UserStoreError } from "@/lib/auth/users";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: { id: string } }
) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be valid JSON" }, { status: 400 });
  }
  try {
    const user = await getUserStore().update(
      params.id,
      {
        role: body.role,
        disabled: body.disabled,
        daily_assessment_limit: body.daily_assessment_limit,
        name: body.name,
        password: body.password
      },
      admin.user.id
    );
    const { password_hash, password_salt, ...sanitized } = user as any;
    return NextResponse.json({ user: sanitized });
  } catch (err) {
    if (err instanceof UserStoreError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: `Failed to update user: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
