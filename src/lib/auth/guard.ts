/**
 * Route-handler auth guards. Every protected API route calls these —
 * defence in depth alongside the middleware. Tests mock this module.
 */
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "./options";
import { getUserStore } from "./users";

export interface SessionUser {
  id: string;
  name: string;
  email?: string;
  role: "admin" | "member";
}

export type GuardResult =
  | { ok: true; user: SessionUser }
  | { ok: false; response: NextResponse };

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await getServerSession(authOptions);
  const u = session?.user as any;
  if (!u?.id) return null;
  return { id: u.id, name: u.name ?? "", email: u.email ?? undefined, role: u.role ?? "member" };
}

export async function requireUser(): Promise<GuardResult> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Authentication required" }, { status: 401 })
    };
  }
  // Disabled-while-signed-in edge: token may outlive an admin disabling the
  // account; re-check the store (best effort — store outage doesn't 500).
  try {
    const record = await getUserStore().findById(user.id);
    if (record?.disabled) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Account disabled" }, { status: 403 })
      };
    }
  } catch {
    /* keep last-known session validity */
  }
  return { ok: true, user };
}

export async function requireAdmin(): Promise<GuardResult> {
  const result = await requireUser();
  if (!result.ok) return result;
  if (result.user.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Admin role required" },
        { status: 403 }
      )
    };
  }
  return result;
}
