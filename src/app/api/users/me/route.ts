import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/guard";
import { getUserStore } from "@/lib/auth/users";
import { getUsageService } from "@/lib/usage";

export const dynamic = "force-dynamic";

export async function GET() {
  const result = await requireUser();
  if (!result.ok) return result.response;
  try {
    const record = await getUserStore().findById(result.user.id);
    const quota = await getUsageService().checkQuota({
      id: result.user.id,
      daily_assessment_limit: record?.daily_assessment_limit
    });
    return NextResponse.json({
      user: {
        id: result.user.id,
        name: record?.name ?? result.user.name,
        email: record?.email ?? result.user.email,
        role: result.user.role,
        source: record?.source ?? "local"
      },
      usage: quota
    });
  } catch (err) {
    // Usage store outage should not block identity display.
    return NextResponse.json({
      user: result.user,
      usage: null,
      warning: `Usage unavailable: ${(err as Error).message}`
    });
  }
}
