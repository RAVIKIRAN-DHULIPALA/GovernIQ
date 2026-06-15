import { NextResponse } from "next/server";
import { getAzureClients } from "@/lib/azure";
import { AssessmentError, runAssessment } from "@/lib/agents/orchestrator";
import { requireUser } from "@/lib/auth/guard";
import { getUserStore } from "@/lib/auth/users";
import { getUsageService } from "@/lib/usage";
import { getConfigService } from "@/lib/config/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  // ── Authentication ───────────────────────────────────────────────────
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  // ── Quota (per-user daily limit) ─────────────────────────────────────
  let quota;
  try {
    const record = await getUserStore().findById(auth.user.id);
    quota = await getUsageService().checkQuota({
      id: auth.user.id,
      daily_assessment_limit: record?.daily_assessment_limit
    });
  } catch (err) {
    return NextResponse.json(
      { error: `Usage service unavailable: ${(err as Error).message}` },
      { status: 502 }
    );
  }
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: `Daily assessment limit reached (${quota.used}/${quota.limit}). Quota resets at 00:00 UTC.`,
        usage: quota
      },
      { status: 429 }
    );
  }

  // ── Input ────────────────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 }
    );
  }

  // ── Run chain against the freshest configuration ─────────────────────
  try {
    await getConfigService().ensureFresh();
    const record = await runAssessment(getAzureClients(), body);
    let usage = quota;
    try {
      const used = await getUsageService().increment(
        auth.user.id,
        new Date().toISOString().slice(0, 10)
      );
      usage = { ...quota, used, remaining: quota.limit === -1 ? -1 : Math.max(0, quota.limit - used) };
    } catch {
      /* usage write failure must not void a completed assessment */
    }
    return NextResponse.json({ ...record, _usage: usage }, { status: 201 });
  } catch (err) {
    if (err instanceof AssessmentError) {
      return NextResponse.json(
        { error: err.message, stage: err.stage },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      { error: "Internal error running assessment" },
      { status: 500 }
    );
  }
}
