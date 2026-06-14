/**
 * Per-user daily assessment quotas.
 *
 * Limit resolution order: user.daily_assessment_limit → env
 * DEFAULT_DAILY_ASSESSMENT_LIMIT → 10. A limit of -1 means unlimited;
 * 0 means blocked.
 *
 * Counts are stored per user per UTC day. The check-then-increment pair is
 * not transactional; under concurrent requests a user can exceed the limit
 * by at most the concurrency factor — acceptable for cost control, not for
 * billing. (Fixing it would need an ETag-conditional write loop.)
 */
import {
  BlobJsonBackend,
  MemoryJsonBackend,
  blobBackendAvailable,
  type JsonBackend
} from "./azure/jsonBlob";
import type { UserRecord } from "./auth/users";

export const FALLBACK_DAILY_LIMIT = 10;

export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function resolveDailyLimit(user: Pick<UserRecord, "daily_assessment_limit"> | null): number {
  if (user?.daily_assessment_limit !== undefined && user.daily_assessment_limit !== null) {
    return user.daily_assessment_limit;
  }
  const env = Number(process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT);
  return Number.isInteger(env) && env >= -1 ? env : FALLBACK_DAILY_LIMIT;
}

export class UsageService {
  constructor(private backend: JsonBackend) {}

  private key(userId: string, day: string): string {
    // userId may contain characters illegal in blob names; sanitise.
    const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    return `usage/${safe}/${day}.json`;
  }

  async getCount(userId: string, day: string): Promise<number> {
    const raw = await this.backend.read(this.key(userId, day));
    if (!raw) return 0;
    try {
      const n = JSON.parse(raw).count;
      return Number.isInteger(n) && n >= 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  async increment(userId: string, day: string): Promise<number> {
    const next = (await this.getCount(userId, day)) + 1;
    await this.backend.write(
      this.key(userId, day),
      JSON.stringify({ count: next, updated_at: new Date().toISOString() })
    );
    return next;
  }

  async checkQuota(
    user: { id: string } & Pick<UserRecord, "daily_assessment_limit">,
    now: Date = new Date()
  ): Promise<{ allowed: boolean; used: number; limit: number; remaining: number }> {
    const limit = resolveDailyLimit(user);
    const used = await this.getCount(user.id, utcDay(now));
    if (limit === -1) {
      return { allowed: true, used, limit, remaining: -1 };
    }
    const remaining = Math.max(0, limit - used);
    return { allowed: used < limit, used, limit, remaining };
  }
}

// ── Singleton wiring ─────────────────────────────────────────────────────
let service: UsageService | null = null;

export function getUsageService(): UsageService {
  if (!service) {
    service = new UsageService(
      blobBackendAvailable()
        ? new BlobJsonBackend("governiq-usage")
        : new MemoryJsonBackend()
    );
  }
  return service;
}

export function __setUsageService(s: UsageService | null): void {
  service = s;
}
