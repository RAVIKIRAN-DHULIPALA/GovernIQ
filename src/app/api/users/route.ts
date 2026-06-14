import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/guard";
import { getUserStore, UserStoreError } from "@/lib/auth/users";

export const dynamic = "force-dynamic";

function sanitize(u: any) {
  const { password_hash, password_salt, ...rest } = u;
  return rest;
}

export async function GET() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    const users = await getUserStore().list();
    return NextResponse.json({ users: users.map(sanitize) });
  } catch (err) {
    return NextResponse.json(
      { error: `Failed to list users: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}

export async function POST(req: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be valid JSON" }, { status: 400 });
  }
  try {
    const user = await getUserStore().createLocalUser({
      username: body.username,
      password: body.password,
      name: body.name,
      email: body.email,
      role: body.role === "admin" ? "admin" : "member",
      daily_assessment_limit: body.daily_assessment_limit
    });
    return NextResponse.json({ user: sanitize(user) }, { status: 201 });
  } catch (err) {
    if (err instanceof UserStoreError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json(
      { error: `Failed to create user: ${(err as Error).message}` },
      { status: 502 }
    );
  }
}
